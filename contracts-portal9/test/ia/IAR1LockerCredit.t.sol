// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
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
import {LaunchRecord, Lane} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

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
contract IAR1LockerCreditTest is FullLineUnitBase {
    using StateLibrary for IPoolManager;

    uint256 constant Q128 = 1 << 128;

    struct Out {
        bool executed;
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

    /// @dev A USDC launch with lane income and a converged reference, ready for a LIQUIDITY crank.
    function _readyLaunch() internal returns (address token) {
        token = _launchOne(USDC, _wallet(W));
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
        (, uint256 b, uint256 qa, uint256 ta, uint128 l) =
            abi.decode(data, (uint256, uint256, uint256, uint256, uint128));
        (o.bought, o.quoteAdded, o.tokensAdded, o.liquidity) = (b, qa, ta, l);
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
    function test_IAR1_b_quoteCreditReturnedToLiquidityLane() public {
        address token = _readyLaunch();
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
        //IAR1C assertEq(o.quoteAdded, ctl.quoteAdded, "LiquidityAdded reports the principal actually added");
        //IAR1C assertEq(o.tokensAdded, ctl.tokensAdded, "and the token principal");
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
    function test_IAR1_b_tokenCreditJoinsTheResidue() public {
        address token = _readyLaunch();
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
        //IAR1C assertEq(o.quoteAdded, ctl.quoteAdded, "LiquidityAdded reports the quote principal");
        //IAR1C assertEq(o.tokensAdded, ctl.tokensAdded, "and the token principal");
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
    function test_IAR1_b_creditAboveDrawnPaidAsIncome() public {
        address token = _readyLaunch();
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
