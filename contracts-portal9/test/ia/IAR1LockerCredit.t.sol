// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../src/ArgusV6Locker.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {IArgusV6LaneExecutor} from "../../src/interfaces/IArgusV6LaneExecutor.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {LaunchParams, LaunchRecord, Lane} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {P1dTrader} from "../p1d/P1dBase.sol";

/// @title IAR1LockerCredit - IA-R1 fix 1(b) for IA1-001 = IA3-001 (v2.24 §0.16), shown APART from the hook's refusal:
///        a credit reaches the locker's position WITHOUT any donation, and the locker resolves both signs.
/// @notice How the credit is produced (no `donate`, no hook involved): the pool's fee-growth accumulator
///         (`feeGrowthGlobal{0,1}X128` in the PoolManager's `Pool.State`, StateLibrary's slot layout) is raised with
///         `vm.store` by exactly `ceil(F * 2^128 / L)`, L being the position's liquidity (the pool's only liquidity,
///         R-HOOK-12), so the position has accrued exactly F of fees: the state a donation of F would have left. The
///         PoolManager is given F of that currency so it stays solvent, as the donation's settle would have made it.
///         With the ia-base locker (`SETTLE(OPEN_DELTA)` only) this state reverts every LIQUIDITY crank with
///         `DeltaNotNegative` once F exceeds the add's principal (run against ia-base's src in the IA-R1 report).
///         Full line, unit environment (`FullLineUnitBase`: every contract real except the lock vault).
///         IA-F1 (IA-V-B N2): the helpers and the three credit cases live in `IAR1LockerCreditBase`, so the cases also
///         run on a launch whose quote is currency1 (`test_IAVB_creditQuoteIsToken1`) and the inflow check runs in an
///         isolated suite (`IAR1LockerCreditIsolatedTest`).
abstract contract IAR1LockerCreditBase is FullLineUnitBase {
    using StateLibrary for IPoolManager;

    uint256 constant Q128 = 1 << 128;

    struct Out {
        bool executed;
        uint256 swapped; // quote swapped for tokens (LiquidityAdded.quoteSwapped)
        uint256 quoteAdded;
        uint256 tokensAdded;
        uint256 bought;
        uint128 liquidity;
        uint256 budgetAfter;
        uint256 drawnAfter;
        uint256 escrowQuote;
        uint256 execTokens;
        uint256 refunded; // sum of ExecutorRefund amounts on the LIQUIDITY lane
    }

    /// @dev A USDC launch with lane income and a converged reference, ready for a LIQUIDITY crank. USDC (`0x3600…`)
    ///      sorts below this launch's token: quote = currency0 (asserted, IA-F1). Delta D1: the token salt is chosen
    ///      for that ordering (as `_readyLaunchQuote1` does for the other); the default salt's token depends on the
    ///      Portal's address, which moves with the Portal's bytecode, and after D1 it sorted below USDC.
    function _readyLaunch() internal returns (address token) {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W));
        for (uint256 k;; ++k) {
            p.tokenSalt = keccak256(abi.encode("iavb.quote0", k));
            if (portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol) > USDC) break;
        }
        _finalize(p, CREATOR);
        (token,) = _launch(p, CREATOR);
        (, bool q0) = _key(token);
        assertTrue(q0, "quote = currency0");
        _ready(token);
    }

    /// @dev IA-F1 (IA-V-B N2): the same launch with the token salt chosen so the token sorts BELOW USDC: quote =
    ///      currency1.
    function _readyLaunchQuote1() internal returns (address token) {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W));
        for (uint256 k;; ++k) {
            p.tokenSalt = keccak256(abi.encode("iavb.quote1", k));
            if (portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol) < USDC) break;
        }
        _finalize(p, CREATOR);
        (token,) = _launch(p, CREATOR);
        _ready(token);
    }

    function _ready(address token) internal {
        _next(10);
        _tradeRounds(token, 4, 300e6);
        _next(ArgusV6Fees.K);
    }

    /// @dev The position accrues exactly `f0` / `f1` of fees in currency0 / currency1, with no donation (see title).
    function _credit(address token, uint256 f0, uint256 f1) internal {
        (, bool q0) = _key(token);
        if (f0 != 0) {
            _raiseFeeGrowth(token, 1, f0);
            _fundPm(token, q0, f0);
        }
        if (f1 != 0) {
            _raiseFeeGrowth(token, 2, f1);
            _fundPm(token, !q0, f1);
        }
    }

    /// @dev Raises `feeGrowthGlobal{offset-1}X128` (Pool.State offset 1 or 2) so the position accrues exactly `f`.
    function _raiseFeeGrowth(address token, uint256 offset, uint256 f) internal {
        LaunchRecord memory r = portal.launches(token);
        uint256 l = posm.getPositionLiquidity(r.positionId);
        bytes32 slot = bytes32(uint256(StateLibrary._getPoolStateSlot(PoolId.wrap(r.poolId))) + offset);
        uint256 g = uint256(vm.load(address(pm), slot));
        uint256 dg = FullMath.mulDivRoundingUp(f, Q128, l);
        vm.store(address(pm), slot, bytes32(g + dg));
        assertEq(FullMath.mulDiv(dg, l, Q128), f, "the position accrues exactly f");
    }

    /// @dev The PoolManager receives `amount` of the quote (`isQuote`) or the launch token, as a donation's settle would.
    function _fundPm(address token, bool isQuote, uint256 amount) internal {
        if (isQuote) {
            _give(USDC, address(pm), amount);
        } else {
            vm.prank(TRADER);
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            IERC20(token).transfer(address(pm), amount);
        }
    }

    /// @dev One keeper LIQUIDITY crank; never reverts the test (records whether it executed).
    function _crank(address token) internal returns (Out memory o) {
        ArgusV6Escrow e = _escrow(token);
        vm.recordLogs();
        vm.prank(KEEPER, KEEPER);
        (bool ok,) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crankLiquidity, (token)));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (!ok) return o;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == executor && logs[i].topics[0] == IArgusV6LaneExecutor.LiquidityAdded.selector) {
                o.executed = true;
                _parseAdded(o, logs[i].data);
            }
            if (
                logs[i].emitter == address(e) && logs[i].topics[0] == IArgusV6Escrow.ExecutorRefund.selector
                    && uint256(logs[i].topics[2]) == uint256(Lane.LIQUIDITY)
            ) o.refunded += abi.decode(logs[i].data, (uint256));
        }
        o.budgetAfter = e.laneBudget(Lane.LIQUIDITY);
        o.drawnAfter = e.drawn(Lane.LIQUIDITY);
        o.escrowQuote = IERC20(USDC).balanceOf(address(e));
        o.execTokens = IERC20(token).balanceOf(executor);
    }

    function _parseAdded(Out memory o, bytes memory data) internal pure {
        (uint256 s, uint256 b, uint256 qa, uint256 ta, uint128 l) =
            abi.decode(data, (uint256, uint256, uint256, uint256, uint128));
        (o.swapped, o.bought, o.quoteAdded, o.tokensAdded, o.liquidity) = (s, b, qa, ta, l);
    }

    function _holdsNothing(address token) internal view {
        address locker = portal.launches(token).locker;
        assertEq(IERC20(USDC).balanceOf(locker), 0, "the locker holds no quote");
        assertEq(IERC20(token).balanceOf(locker), 0, "the locker holds no launch token");
        assertEq(IERC20(USDC).balanceOf(executor), 0, "the executor holds no quote");
        assertEq(IERC20(USDC).balanceOf(address(posm)), 0, "the PositionManager holds no quote");
        assertEq(IERC20(token).balanceOf(address(posm)), 0, "the PositionManager holds no launch token");
    }

    // ================================================================ quote-side credit
    /// @notice A quote credit of twice the add's quote principal (the IA1-001 freeze condition) reaches the locker with
    ///         no donation. The LIQUIDITY crank executes exactly as the control does (same principal, same liquidity),
    ///         and the credit is taken and returned to the escrow's LIQUIDITY lane through `refundBudget`: the lane's
    ///         budget after is the control's plus the credit, `drawn[LIQUIDITY]` falls by it, and the locker, the
    ///         executor and the PositionManager end holding nothing.
    function _caseQuoteCredit(address token) internal {
        uint256 snap = vm.snapshotState();
        Out memory ctl = _crank(token);
        assertTrue(ctl.executed, "control executes");
        vm.revertToState(snap);

        uint256 f = 2 * ctl.quoteAdded;
        (, bool q0) = _key(token);
        _credit(token, q0 ? f : 0, q0 ? 0 : f);
        Out memory o = _crank(token);
        assertTrue(o.executed, "the LIQUIDITY crank executes despite the credit");
        assertEq(o.liquidity, ctl.liquidity, "the same liquidity is added");
        assertEq(o.quoteAdded, ctl.quoteAdded, "LiquidityAdded reports the principal actually added");
        assertEq(o.tokensAdded, ctl.tokensAdded, "and the token principal");
        assertEq(o.budgetAfter, ctl.budgetAfter + f, "the credit returns to the LIQUIDITY lane");
        assertEq(o.drawnAfter + f, ctl.drawnAfter, "through refundBudget (drawn[LIQUIDITY] falls by it)");
        assertEq(o.refunded, ctl.refunded + f, "ExecutorRefund carries it");
        _holdsNothing(token);
        assertEq(o.execTokens, ctl.execTokens, "no extra launch tokens stay in the executor");
    }

    // ================================================================ launch-token-side credit
    /// @notice A launch-token credit of twice the add's token principal: the crank executes as the control; the credit
    ///         is taken and handed to the executor, where it joins the launch's token residue (R-EX-4: the LIQUIDITY
    ///         lane's tokens, never sold, offered to the next add of this launch). The next LIQUIDITY crank pairs it.
    function _caseTokenCredit(address token) internal {
        uint256 snap = vm.snapshotState();
        Out memory ctl = _crank(token);
        assertTrue(ctl.executed, "control executes");
        vm.revertToState(snap);

        uint256 f = 2 * ctl.tokensAdded;
        (, bool q0) = _key(token);
        _credit(token, q0 ? 0 : f, q0 ? f : 0);
        Out memory o = _crank(token);
        assertTrue(o.executed, "the LIQUIDITY crank executes despite the credit");
        assertEq(o.liquidity, ctl.liquidity, "the same liquidity is added");
        assertEq(o.quoteAdded, ctl.quoteAdded, "LiquidityAdded reports the quote principal");
        assertEq(o.tokensAdded, ctl.tokensAdded, "and the token principal");
        assertEq(o.budgetAfter, ctl.budgetAfter, "the quote side is the control's");
        assertEq(o.execTokens, ctl.execTokens + f, "the token credit joins the executor's residue for this launch");
        _holdsNothing(token);

        // The residue (with the credit) is offered to the next add of this launch and conserved: after the next
        // LIQUIDITY crank, residue = residue before + tokens bought - tokens added. Nothing leaks.
        _tradeRounds(token, 2, 300e6);
        _next(ArgusV6Fees.BUCKET_WINDOW);
        Out memory n = _crank(token);
        assertTrue(n.executed, "the next LIQUIDITY crank executes");
        assertGt(n.tokensAdded, 0);
        assertEq(n.execTokens, o.execTokens + n.bought - n.tokensAdded, "the residue is conserved across the add");
        _holdsNothing(token);
    }

    // ================================================================ both sides, and a credit above everything drawn
    /// @notice Credits in both currencies at once, the quote one larger than everything the LIQUIDITY lane has ever
    ///         drawn: `refundBudget` would revert (`RefundExceedsDrawn`), so the executor refunds up to
    ///         `drawn[LIQUIDITY]` (to 0) and pays the excess to the escrow as income (R-ESC-9, as any donation). The
    ///         crank still executes and nothing stays in the locker or the executor.
    function _caseAboveDrawn(address token) internal {
        uint256 snap = vm.snapshotState();
        Out memory ctl = _crank(token);
        assertTrue(ctl.executed, "control executes");
        vm.revertToState(snap);

        uint256 fq = _escrow(token).drawn(Lane.LIQUIDITY) + 10 * ctl.quoteAdded + 1e6; // above drawn after the draw
        uint256 ft = ctl.tokensAdded / 3;
        (, bool q0) = _key(token);
        _credit(token, q0 ? fq : ft, q0 ? ft : fq);
        Out memory o = _crank(token);
        assertTrue(o.executed, "the LIQUIDITY crank executes");
        assertEq(o.liquidity, ctl.liquidity, "the same liquidity is added");
        assertEq(o.drawnAfter, 0, "refunded down to drawn[LIQUIDITY] = 0");
        assertEq(o.refunded, ctl.drawnAfter + ctl.refunded, "refundBudget took exactly what drawn allowed");
        // The escrow got the whole credit back: through refundBudget up to drawn, the rest as plain income.
        assertEq(o.escrowQuote, ctl.escrowQuote + fq, "every unit of the credit reaches the escrow");
        assertEq(o.execTokens, ctl.execTokens + ft, "the token credit joins the residue");
        _holdsNothing(token);
    }

    /// @dev I-3 at one escrow (as `invariant_I_3_escrowsSolvent`): ERC-20 + 6909 cover everything owed.
    function _assertSolvent(address token) internal view {
        ArgusV6Escrow e = _escrow(token);
        uint256 owed = e.owedTreasury() + e.poolForfeitOwed() + e.dividendSurplusOwed()
            + (e.creatorAccrued() - e.creatorDrawn()) + e.laneBudget(Lane.BURN) + e.laneBudget(Lane.LIQUIDITY)
            + e.laneBudget(Lane.LOCK) + IArgusV6Token(token).rawLiability();
        assertGe(IERC20(USDC).balanceOf(address(e)) + e.claims6909(), owed, "I-3: escrow solvent");
    }
}

contract IAR1LockerCreditTest is IAR1LockerCreditBase {
    using StateLibrary for IPoolManager;

    /// @notice See `_caseQuoteCredit` (quote = currency0).
    function test_IAR1_b_quoteCreditReturnedToLiquidityLane() public {
        _caseQuoteCredit(_readyLaunch());
    }

    /// @notice See `_caseTokenCredit` (quote = currency0).
    function test_IAR1_b_tokenCreditJoinsTheResidue() public {
        _caseTokenCredit(_readyLaunch());
    }

    /// @notice See `_caseAboveDrawn` (quote = currency0).
    function test_IAR1_b_creditAboveDrawnPaidAsIncome() public {
        _caseAboveDrawn(_readyLaunch());
    }

    // ================================================================ IA-F1 (IA-V-B N2, "Add" 1 and 2)
    /// @notice IA-V-B "Add" 2: the three credit cases on a launch whose quote is currency1 (`q0 == false`), so both
    ///         orderings of the locker's `TAKE_PAIR` and of the executor's quote orientation run.
    function test_IAVB_creditQuoteIsToken1() public {
        address token = _readyLaunchQuote1();
        (, bool q0) = _key(token);
        assertFalse(q0, "quote = currency1");
        assertTrue(portal.launches(token).tokenIsToken0, "the launch token is currency0");
        uint256 snap = vm.snapshotState();
        _caseQuoteCredit(token);
        vm.revertToState(snap);
        _caseTokenCredit(token);
        vm.revertToState(snap);
        _caseAboveDrawn(token);
    }

    /// @notice IA-V-B "Add" 1, R-ESC-1 across a quote credit. The executor returns all the quote the add gave back,
    ///         `(draw - swapped - quoteAdded) + C`, through `refundBudget` up to `drawn[LIQUIDITY]` at the refund
    ///         (`d0 + draw`), and pays only the part above as plain income. So:
    ///         (a) a credit the refund can absorb (C = 2 x quoteAdded, the IA1-001 freeze size) leaves `receipts()`
    ///             unchanged, raises only the LIQUIDITY lane's budget, by C, and draws nothing from BURN or LOCK;
    ///         (b) a credit above everything the lane drew raises `receipts()` by exactly
    ///             `C - swapped - quoteAdded - d0` (R-ESC-9 income), leaves `drawn[LIQUIDITY] = 0` and the BURN and
    ///             LOCK draws unchanged.
    ///         I-3 holds after both.
    function test_IAVB_creditPreservesReceipts() public {
        address token = _readyLaunch();
        ArgusV6Escrow e = _escrow(token);
        (, bool q0) = _key(token);
        uint256 snap = vm.snapshotState();
        uint256 r0 = e.receipts();
        uint256 d0 = e.drawn(Lane.LIQUIDITY);
        (uint256 db, uint256 dl) = (e.drawn(Lane.BURN), e.drawn(Lane.LOCK));
        Out memory ctl = _crank(token);
        assertTrue(ctl.executed, "control executes");
        assertEq(e.receipts(), r0, "control: a crank moves no receipts");
        (uint256 bb, uint256 bl) = (e.laneBudget(Lane.BURN), e.laneBudget(Lane.LOCK));
        vm.revertToState(snap);

        // (a) within drawn
        uint256 f = 2 * ctl.quoteAdded;
        _credit(token, q0 ? f : 0, q0 ? 0 : f);
        Out memory o = _crank(token);
        assertTrue(o.executed, "(a) executes");
        assertEq(e.receipts(), r0, "(a) receipts unchanged across a credit within drawn");
        assertEq(o.budgetAfter, ctl.budgetAfter + f, "(a) the LIQUIDITY lane's budget rises by the credit");
        assertEq(e.laneBudget(Lane.BURN), bb, "(a) BURN budget unchanged");
        assertEq(e.laneBudget(Lane.LOCK), bl, "(a) LOCK budget unchanged");
        assertEq(e.drawn(Lane.BURN), db, "(a) nothing drawn from BURN");
        assertEq(e.drawn(Lane.LOCK), dl, "(a) nothing drawn from LOCK");
        _assertSolvent(token);
        vm.revertToState(snap);

        // (b) above drawn
        f = d0 + 10 * ctl.quoteAdded + 1e6;
        _credit(token, q0 ? f : 0, q0 ? 0 : f);
        o = _crank(token);
        assertTrue(o.executed, "(b) executes");
        assertEq(o.swapped + o.quoteAdded, ctl.swapped + ctl.quoteAdded, "(b) the same principal as the control");
        uint256 income = f - o.swapped - o.quoteAdded - d0;
        assertGt(income, 0);
        assertEq(e.receipts(), r0 + income, "(b) receipts rise by exactly the credit above drawn");
        assertEq(o.drawnAfter, 0, "(b) refunded down to drawn[LIQUIDITY] = 0");
        assertEq(e.drawn(Lane.BURN), db, "(b) nothing drawn from BURN");
        assertEq(e.drawn(Lane.LOCK), dl, "(b) nothing drawn from LOCK");
        _assertSolvent(token);
    }

    // ================================================================ the locker alone
    /// @notice R-LCK-1 at the locker's own boundary (v2.24): with a credit in both currencies, `increaseLiquidity`
    ///         grows the SAME position by exactly the liquidity asked, returns the principal spent (not net of the
    ///         credit), sends the residue and the credit to the executor, emits `CreditReturned`, and ends empty.
    struct Leg {
        ArgusV6Locker locker;
        uint256 positionId;
        address c0;
        address c1;
        bool q0;
        uint256 qLeg;
        uint256 tLeg;
        uint128 liq;
    }

    function test_IAR1_b_lockerResolvesBothSigns() public {
        address token = _readyLaunch();
        Leg memory g = _legs(token);

        // Control on a snapshot: the add's principal with no credit.
        uint256 snap = vm.snapshotState();
        (uint128 addedCtl, uint256 u0Ctl, uint256 u1Ctl) = _lockerAdd(g);
        vm.revertToState(snap);

        uint256 f0 = 3 * u0Ctl + 7;
        uint256 f1 = 3 * u1Ctl + 11;
        _credit(token, f0, f1);
        uint256 x0 = IERC20(g.c0).balanceOf(executor);
        uint256 x1 = IERC20(g.c1).balanceOf(executor);
        uint128 before = posm.getPositionLiquidity(g.positionId);
        vm.recordLogs();
        (uint128 added, uint256 u0, uint256 u1) = _lockerAdd(g);
        _expectCreditReturned(address(g.locker), g.positionId, f0, f1);
        assertEq(added, addedCtl, "the same growth");
        assertEq(posm.getPositionLiquidity(g.positionId), before + added);
        assertEq(u0, u0Ctl, "principal 0, not net of the credit");
        assertEq(u1, u1Ctl, "principal 1, not net of the credit");
        // The executor got back everything it sent, less the principal, plus the credit.
        assertEq(IERC20(g.c0).balanceOf(executor), x0 - u0 + f0, "currency0: residue + credit to the executor");
        assertEq(IERC20(g.c1).balanceOf(executor), x1 - u1 + f1, "currency1: residue + credit to the executor");
        assertEq(IERC20(g.c0).balanceOf(address(g.locker)), 0);
        assertEq(IERC20(g.c1).balanceOf(address(g.locker)), 0);
    }

    function _expectCreditReturned(address locker, uint256 positionId, uint256 f0, uint256 f1) internal view {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != locker || logs[i].topics[0] != ArgusV6Locker.CreditReturned.selector) continue;
            ++n;
            assertEq(uint256(logs[i].topics[1]), positionId);
            assertEq(logs[i].data, abi.encode(f0, f1), "CreditReturned(positionId, credit0, credit1)");
        }
        assertEq(n, 1, "one CreditReturned");
    }

    /// @dev Legs for a modest add, held by the executor as a crank would (quote minted, tokens from TRADER), and the
    ///      liquidity they afford now.
    function _legs(address token) internal returns (Leg memory g) {
        LaunchRecord memory r = portal.launches(token);
        g.locker = ArgusV6Locker(r.locker);
        g.positionId = r.positionId;
        (, g.q0) = _key(token);
        g.c0 = g.locker.currency0();
        g.c1 = g.locker.currency1();
        g.qLeg = 50e6;
        g.tLeg = IERC20(token).balanceOf(TRADER) / 10;
        _give(USDC, executor, g.qLeg);
        vm.prank(TRADER);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(token).transfer(executor, g.tLeg);
        g.liq = _liqFor(r.poolId, g.locker, g.q0, g.qLeg, g.tLeg);
        assertGt(g.liq, 0);
    }

    function _liqFor(bytes32 poolId, ArgusV6Locker locker, bool q0, uint256 qLeg, uint256 tLeg)
        internal
        view
        returns (uint128)
    {
        (uint160 sq,,,) = pm.getSlot0(PoolId.wrap(poolId));
        (uint256 a0, uint256 a1) = q0 ? (qLeg - 1, tLeg - 1) : (tLeg - 1, qLeg - 1);
        return
            LiquidityAmounts.getLiquidityForAmounts(sq, locker.sqrtPriceLowerX96(), locker.sqrtPriceUpperX96(), a0, a1);
    }

    /// @dev As the executor: both legs to the locker, then `increaseLiquidity(liq)`.
    function _lockerAdd(Leg memory g) internal returns (uint128, uint256, uint256) {
        (uint256 a0, uint256 a1) = g.q0 ? (g.qLeg, g.tLeg) : (g.tLeg, g.qLeg);
        vm.startPrank(executor);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(g.c0).transfer(address(g.locker), a0);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(g.c1).transfer(address(g.locker), a1);
        (uint128 added, uint256 u0, uint256 u1) = g.locker.increaseLiquidity(g.liq);
        vm.stopPrank();
        return (added, u0, u1);
    }
}

/// @notice IA-F1: cranks, then reads the launch token's inflow ledger, in ONE transaction (the ledger is transient).
contract IAVBCrankReader {
    function crankThenRead(address executor, address token, address[3] calldata who)
        external
        returns (bool ok, uint256 total, uint256[3] memory each)
    {
        (ok,) = executor.call(abi.encodeCall(IArgusV6LaneExecutor.crankLiquidity, (token)));
        total = IArgusV6Token(token).inflowTotal();
        for (uint256 k; k < 3; ++k) {
            each[k] = IArgusV6Token(token).inflowOf(who[k]);
        }
    }

    /// @dev The control: a public buy into this (eligible) contract IS inflow, read in the same transaction.
    function buyThenRead(P1dTrader trader, PoolKey calldata key, SwapParams calldata sp, address quote, address token)
        external
        returns (uint256 total, uint256 mine)
    {
        IERC20(quote).approve(address(trader), type(uint256).max);
        trader.swap(key, sp);
        total = IArgusV6Token(token).inflowTotal();
        mine = IArgusV6Token(token).inflowOf(address(this));
    }
}

/// @title IAR1LockerCreditIsolatedTest - IA-F1 (IA-V-B "Add" 3, merged tree): W1's credit path against W2's transient
///        inflow ledger. Isolated: every top-level call is its own transaction, as on chain.
/// forge-config: default.isolate = true
contract IAR1LockerCreditIsolatedTest is IAR1LockerCreditBase {
    /// @notice A launch-token credit (with a quote one) resolved by a LIQUIDITY crank moves no inflow: every hop
    ///         (PoolManager -> locker -> executor, POSM -> executor) is between excluded accounts. Read inside the
    ///         crank's own transaction: `inflowTotal()` and `inflowOf(locker | executor | PositionManager)` are 0.
    ///         Control, so the 0 is not vacuous: a public buy read the same way shows inflow, and the next top-level
    ///         call sees 0 again (the suite really is isolated).
    function test_IAVB_creditMovesNoInflow() public {
        address token = _readyLaunch();
        IAVBCrankReader reader = new IAVBCrankReader();
        LaunchRecord memory r = portal.launches(token);
        (PoolKey memory key, bool q0) = _key(token);

        // Control: a public buy into the reader is inflow, seen in-transaction, and gone at the next transaction.
        _give(USDC, address(reader), 100e6);
        SwapParams memory sp;
        sp.zeroForOne = q0;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(100e6);
        sp.sqrtPriceLimitX96 = q0 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        (uint256 total, uint256 mine) = reader.buyThenRead(trader, key, sp, USDC, token);
        assertGt(mine, 0, "control: a buy is inflow in its own transaction");
        assertEq(total, mine, "control: the reader holds all of it");
        assertEq(IArgusV6Token(token).inflowTotal(), 0, "control: the next transaction starts at 0 (isolated)");
        _next(ArgusV6Fees.BUCKET_WINDOW);

        uint256 ft = IERC20(token).balanceOf(TRADER) / 50;
        _credit(token, q0 ? 1e6 : ft, q0 ? ft : 1e6);
        vm.recordLogs();
        (bool ok, uint256 total2, uint256[3] memory each) =
            reader.crankThenRead(executor, token, [r.locker, executor, address(posm)]);
        assertTrue(ok, "the crank does not revert");
        _expectCreditReturnedTo(r.locker);
        assertEq(total2, 0, "inflowTotal() inside the crank's transaction");
        assertEq(each[0], 0, "inflowOf(locker)");
        assertEq(each[1], 0, "inflowOf(executor)");
        assertEq(each[2], 0, "inflowOf(PositionManager)");
    }

    function _expectCreditReturnedTo(address locker) internal view {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == locker && logs[i].topics[0] == ArgusV6Locker.CreditReturned.selector) ++n;
        }
        assertEq(n, 1, "the crank resolved the credit (one CreditReturned)");
    }
}
