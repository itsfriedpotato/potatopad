// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {RouterLeg} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6Token} from "../../src/ArgusV6Token.sol";
import {ArgusV6Zap} from "../../src/ArgusV6Zap.sol";
import {IArgusV6Zap} from "../../src/interfaces/IArgusV6Baskets.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-2 (internal audit, money path) proofs of concept, FLIPPED in IA-R2 (v2.24 §0.16): each test keeps its
///         IA-2 name and now asserts the FIXED behaviour, so it is a regression test (it fails on `portal9/ia-base`,
///         where the finding exists). Fixture: the full line in the unit environment (`FullLineUnitBase`, R14): every
///         contract is real except the lock vault (R-LV-1) and the unit environment's price venue (no Uniswap v3 on a
///         unit EVM). Findings: docs/portal9/audit/IA2_FINDINGS.md; fixes: docs/portal9/audit/IA_R2_REPORT.md.
///         The suite runs ISOLATED (each top-level call is its own transaction, as on chain): IA2-003's fix makes
///         PoolManager inflow ineligible until its transaction ends, and a non-isolated Forge test is one transaction.
/// @notice IA2-003's attacker: an ordinary contract trader that, inside its own PoolManager unlock, borrows `flash` launch
///         tokens from the PoolManager (`take`, v4 flash accounting: no fee, settled before the unlock ends), makes one
///         exact-input swap on the launch pool, and returns the borrowed tokens. Nothing privileged: any EOA can deploy it.
contract IA2FlashTrader is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function trade(PoolKey calldata key, address token, bool zeroForOne, uint256 amountIn, uint256 flash) external {
        pm.unlock(abi.encode(key, token, zeroForOne, amountIn, flash));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, address token, bool zeroForOne, uint256 amountIn, uint256 flash) =
            abi.decode(data, (PoolKey, address, bool, uint256, uint256));
        if (flash != 0) pm.take(Currency.wrap(token), address(this), flash); // borrowed: an eligible balance here
        SwapParams memory sp;
        sp.zeroForOne = zeroForOne;
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(amountIn);
        sp.sqrtPriceLimitX96 = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = pm.swap(key, sp, ""); // the hook accrues the dividend slice in afterSwap, right here
        bool t0 = Currency.unwrap(key.currency0) == token;
        // casting is safe: `flash` is bounded by the PoolManager's balance of a 1e27-supply token.
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 n0 = int256(d.amount0()) - (t0 ? int256(flash) : int256(0));
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 n1 = int256(d.amount1()) - (t0 ? int256(0) : int256(flash));
        _settle(key.currency0, n0);
        _settle(key.currency1, n1);
        return "";
    }

    function _settle(Currency c, int256 amt) internal {
        if (amt < 0) {
            pm.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(pm), uint256(-amt));
            pm.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            pm.take(c, address(this), uint256(amt));
        }
    }
}

/// @notice IA-R2 surface named locally, so this file also compiles against `portal9/ia-base` (where the flipped tests
///         must fail: §0.16 "a flipped PoC must fail on ia-base"). Identical to the declarations in
///         `ArgusV6CreatorRegistry` (`RequestMismatch`, the 3-argument `approvePayoutRequest`) and `IArgusV6FeeRouter`
///         (`BasketFactoryNoCode`, `BasketFactoryProbeFailed`).
interface IA2R2Surface {
    error RequestMismatch(uint8 leg, address pending, address expected);
    error BasketFactoryNoCode(address factory);
    error BasketFactoryProbeFailed(address factory);

    function approvePayoutRequest(address token, uint8 legIndex, address expectedWallet) external;
}

/// forge-config: default.isolate = true
contract IA2FindingsTest is FullLineUnitBase {
    address constant NEW_WALLET = address(0x0E3A11E7);
    address constant ATTACKER = address(0xBADBAD);

    /// @notice IA2-001: `approvePayoutRequest(token, leg)` does not name the address it approves. Between the moment
    ///         the Safe's owners review the pending request and the moment their transaction executes (hours on a
    ///         multisig, R17c Q1), the leg's key can `cancelPayoutRequest` and re-request a different address; the
    ///         Safe's transaction then moves the leg, its undrawn balance and (here) nothing else to the swapped
    ///         address. With a compromised payee key (§15.10's case, the reason a change is requested at all) the
    ///         attacker keeps the stream through the very approval meant to end it.
    function test_IA2_001_approvePayoutRequestAppliesASwappedAddress() public {
        address token = _launchOne(USDC, _wallet(W));
        ArgusV6Escrow esc = _escrow(token);
        _next(10); // past the snipe window
        _tradeRounds(token, 2, 1_000e6);
        uint256 owed;
        (,, owed) = esc.legOwed(0, 0);
        assertGt(owed, 0, "the WALLET leg has undrawn creator fees");

        // The owner of W asks the Safe to move leg 0 to its fresh wallet. This is what the Safe's owners review and sign.
        vm.prank(W);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        (address reviewed,) = registry.pendingRequest(token, 0);
        assertEq(reviewed, NEW_WALLET, "the request the Safe reviewed");

        // Before the Safe's transaction lands, whoever holds W's key swaps the request. No waiting period, no check.
        vm.startPrank(W);
        registry.cancelPayoutRequest(token, 0);
        registry.requestPayoutChange(token, 0, ATTACKER);
        vm.stopPrank();

        // The Safe's signed call carries only (token, leg): it applies whatever is pending at execution.
        vm.prank(SAFE);
        registry.approvePayoutRequest(token, 0);
        assertEq(registry.configOf(token).wallet, ATTACKER, "the leg moved to an address the Safe never reviewed");
        assertTrue(registry.configOf(token).wallet != reviewed);

        // The leg's undrawn balance followed it (R-ESC-5), and so does every future fee: a keeper's claim pays ATTACKER.
        uint256 b0 = IERC20(USDC).balanceOf(ATTACKER);
        vm.prank(KEEPER);
        uint256 paid = esc.claimCreator();
        assertEq(paid, owed, "the whole undrawn balance");
        assertEq(IERC20(USDC).balanceOf(ATTACKER) - b0, owed, "paid to the swapped address");
        assertEq(IERC20(USDC).balanceOf(NEW_WALLET), 0, "the reviewed wallet got nothing");
    }

    /// @notice IA2-003 (regression since IA-R2): a trader that flash-borrows launch tokens from the PoolManager inside
    ///         its own unlock keeps NOTHING of its own trade's dividend slice beyond what its real balance earns, and
    ///         the holders get their full share. The borrowed tokens are transferred OUT of the PoolManager, so they
    ///         are this transaction's inflow: the accrual divides by `eligibleSupply - inflowTotal` and the trader is
    ///         settled at `balance - inflow` (v2.24 §0.16). Shown for a buy and for a sell, against the same trade
    ///         without the flash (state snapshots), on the real line.
    function test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice() public {
        address token = _launchOne(USDC, _wallet(W));
        ArgusV6Token tk = ArgusV6Token(token);
        _next(10);
        _tradeRounds(token, 2, 1_000e6); // TRADER (and the opening-buy RECIPIENT) are the holders
        (PoolKey memory key, bool q0) = _key(token);
        IA2FlashTrader ft = new IA2FlashTrader(pm);
        _give(USDC, address(ft), 10_000e6);
        // Borrow 99% of the launch tokens the PoolManager holds (the launch pool's own reserve: here ~66% of supply).
        uint256 flash = tk.balanceOf(address(pm)) * 99 / 100;
        uint256 s0 = tk.eligibleSupply();
        uint256 trader0 = tk.balanceOf(TRADER);
        emit log_named_uint("eligible supply before (1e18)", s0 / 1e18);
        emit log_named_uint("flash-borrowed from the PoolManager (1e18)", flash / 1e18);

        // ---- BUY 1,000 USDC: without and with the flash.
        uint256 snap = vm.snapshotState();
        (uint256 sliceA, uint256 capA, uint256 holdersA) = _flashTrade(ft, tk, key, q0, 1_000e6, 0);
        uint256 boughtA = tk.balanceOf(address(ft));
        vm.revertToState(snap);
        (uint256 sliceB, uint256 capB, uint256 holdersB) = _flashTrade(ft, tk, key, q0, 1_000e6, flash);
        emit log_named_uint("buy: dividend slice of the trade's fee", sliceB);
        emit log_named_uint("buy: kept by the trader, no flash", capA);
        emit log_named_uint("buy: kept by the trader, flash", capB);
        emit log_named_uint("buy: to TRADER (a holder), no flash", holdersA);
        emit log_named_uint("buy: to TRADER (a holder), flash", holdersB);
        assertEq(sliceA, sliceB, "the same trade books the same slice");
        assertGt(sliceB, 0);
        assertEq(capA, 0, "a buyer never earns on its own buy (tokens arrive after afterSwap)");
        assertEq(capB, 0, "FIXED: the flash-held tokens earn nothing either");
        assertApproxEqAbs(holdersB, holdersA, 2, "FIXED: TRADER gets its full share, flash or not");
        assertApproxEqAbs(holdersB, sliceB * trader0 / s0, 2, "TRADER's pro-rata share of the whole slice");
        assertEq(tk.balanceOf(address(ft)), boughtA, "the flash was repaid in full: only the bought tokens remain");

        // ---- SELL half of what was bought: without and with the flash (re-sized to what the PoolManager holds now).
        flash = tk.balanceOf(address(pm)) * 99 / 100;
        uint256 s1 = tk.eligibleSupply();
        snap = vm.snapshotState();
        (sliceA, capA, holdersA) = _flashTrade(ft, tk, key, !q0, boughtA / 2, 0);
        vm.revertToState(snap);
        (sliceB, capB, holdersB) = _flashTrade(ft, tk, key, !q0, boughtA / 2, flash);
        emit log_named_uint("sell: dividend slice of the trade's fee", sliceB);
        emit log_named_uint("sell: kept by the seller, no flash (its pro-rata share)", capA);
        emit log_named_uint("sell: kept by the seller, flash", capB);
        assertEq(sliceA, sliceB);
        // A seller still holds its tokens in afterSwap (they are settled after), so it keeps its pro-rata share (as
        // Portal 8). The flash adds nothing to it any more.
        assertApproxEqAbs(capA, sliceA * boughtA / s1, 2, "without the flash: the seller's pro-rata share");
        assertApproxEqAbs(capB, capA, 2, "FIXED: with the flash, the same pro-rata share and no more");
        assertApproxEqAbs(holdersB, holdersA, 2, "FIXED: TRADER's share is untouched by the flash");

        // The trader claims only what its real balance earned (pull, in the quote).
        uint256 b0 = IERC20(USDC).balanceOf(address(ft));
        ArgusV6Escrow esc = _escrow(token);
        uint256 owedFt = tk.pendingOf(address(ft));
        vm.prank(address(ft));
        uint256 paid = esc.claimDividends();
        assertEq(paid, owedFt);
        assertApproxEqAbs(paid, capB, 2, "its own sell's pro-rata share only (its buy earned nothing)");
        assertEq(IERC20(USDC).balanceOf(address(ft)) - b0, paid);
    }

    /// @notice IA2-004: the Zap is not excluded from dividends (§5 step 6 lists every other line contract that holds
    ///         launch tokens; the Portal's `ex[10]` follows it). In `sell` the Zap holds the seller's `tokensIn` while the
    ///         launch swap's `afterSwap` accrues the sell's dividend slice, so the seller's pro-rata share of it (which a
    ///         direct seller keeps, IA2-003's control) is booked to the ZAP. After the transaction the Zap holds a
    ///         dividend claim (I-14: "the zap holds nothing after a tx"), and anyone collects it: `claimDividendsFor(zap)`
    ///         pays the Zap in basket tokens and the next zap's `_refund(basket, msg.sender)` hands them to its caller.
    function test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap() public {
        address token = _launchOne(address(basket), _wallet(W));
        ArgusV6Token tk = ArgusV6Token(token);
        ArgusV6Escrow esc = _escrow(token);
        _next(10);
        _tradeRounds(token, 2, 100e18); // TRADER holds; the quote is the line's basket
        (PoolKey memory key,) = _key(token);

        // TRADER sells half its tokens through the Zap, taking the constituents (no constituent leg needed).
        uint256 x = tk.balanceOf(TRADER) / 2;
        assertEq(tk.pendingOf(zap), 0, "the Zap starts with no claim");
        uint256 trader0 = tk.pendingOf(TRADER);
        IArgusV6Zap.SellParams memory sp;
        sp.launchKey = key;
        sp.tokensIn = x;
        sp.recipient = TRADER;
        sp.deadline = vm.getBlockTimestamp();
        vm.startPrank(TRADER, TRADER);
        tk.approve(zap, x);
        ArgusV6Zap(zap).sell(sp);
        vm.stopPrank();
        uint256 zapClaim = tk.pendingOf(zap);
        emit log_named_uint("dividend claim left at the Zap after one zap sell (basket wei)", zapClaim);
        assertGt(zapClaim, 0, "I-14: the Zap holds a dividend claim after the transaction");
        assertEq(tk.balanceOf(zap), 0, "(it holds no tokens: only the ledger claim)");
        assertGt(tk.pendingOf(TRADER), trader0, "TRADER still earns on the half it kept");

        // A third party collects it: push the claim to the Zap, then sweep it with any zap of its own.
        address third = address(0x7111D);
        esc.claimDividendsFor(zap);
        assertEq(IERC20(address(basket)).balanceOf(zap), zapClaim, "the claim, paid to the Zap in basket tokens");
        _swap(third, token, true, 1e18);
        uint256 own = tk.balanceOf(third);
        IArgusV6Zap.SellParams memory s2;
        s2.launchKey = key;
        s2.tokensIn = own;
        s2.recipient = third;
        s2.deadline = vm.getBlockTimestamp();
        uint256 b0 = IERC20(address(basket)).balanceOf(third);
        vm.startPrank(third, third);
        tk.approve(zap, own);
        ArgusV6Zap(zap).sell(s2);
        vm.stopPrank();
        assertEq(IERC20(address(basket)).balanceOf(third) - b0, zapClaim, "the third party took the seller's share");
        assertEq(IERC20(address(basket)).balanceOf(zap), 0);
    }

    /// @dev One `ft.trade`; returns the slice accrued on the ledger, the trader's and TRADER's pending increases.
    function _flashTrade(
        IA2FlashTrader ft,
        ArgusV6Token tk,
        PoolKey memory key,
        bool zeroForOne,
        uint256 amt,
        uint256 fl
    ) internal returns (uint256 slice, uint256 cap, uint256 holders) {
        uint256 acc0 = tk.totalAccruedRaw();
        uint256 me0 = tk.pendingOf(address(ft));
        uint256 tr0 = tk.pendingOf(TRADER);
        ft.trade(key, address(tk), zeroForOne, amt, fl);
        slice = tk.totalAccruedRaw() - acc0;
        cap = tk.pendingOf(address(ft)) - me0;
        holders = tk.pendingOf(TRADER) - tr0;
    }

    /// @notice IA2-002: `FeeRouter.setBasketFactory` is one-shot and unvalidated, and `distribute` calls
    ///         `isBasket(token)` on it unguarded for EVERY token. A value that does not answer `isBasket` (no code yet: a
    ///         mispredicted or not-yet-deployed CREATE2 address; or any contract without the function) makes every
    ///         `distribute` revert, forever: there is no second `setBasketFactory` and no other path out of the router.
    ///         All platform revenue (every quote's treasury share, CTO fees, forwarded Portal 1-8 funds) is frozen.
    ///         A fresh router is used because the fixture's router is already wired to the real factory.
    function test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute() public {
        ArgusV6FeeRouter r2 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        address noCode = address(0xBA5CE7FAC70); // e.g. the factory's predicted address before (or without) its deploy
        assertEq(noCode.code.length, 0);
        vm.prank(SAFE);
        r2.setBasketFactory(noCode); // accepted: only `!= 0` is checked
        _give(USDC, address(r2), 1_000e6); // revenue arrives (6909 redeemed, CTO fee, forwarded funds: all the same)

        vm.expectRevert(); // `isBasket` on an address with no code: empty return data, ABI decode fails
        r2.distribute(USDC);
        vm.expectRevert();
        r2.distribute(Q18);

        // Not repairable: the setter is one-shot, and nothing else moves unallocated funds.
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6FeeRouter.BasketFactoryAlreadySet.selector);
        r2.setBasketFactory(basketFactory);
        assertEq(r2.pending(RouterLeg.BUYBACK, USDC) + r2.pending(RouterLeg.TEAM, USDC), 0, "nothing ever allocated");
        assertEq(IERC20(USDC).balanceOf(address(r2)), 1_000e6, "frozen in the router");

        // The same with a contract that has code but no `isBasket` (e.g. the wrong one of two predicted addresses).
        ArgusV6FeeRouter r3 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        vm.prank(SAFE);
        r3.setBasketFactory(address(reg)); // the QuoteRegistry: code, no `isBasket`
        _give(USDC, address(r3), 1e6);
        vm.expectRevert();
        r3.distribute(USDC);
    }
}

/// @notice A "factory" that answers `isBasket(anything) == true`: refused by the IA-R2 probe (IA2-002).
contract IA2YesFactory {
    function isBasket(address) external pure returns (bool) {
        return true;
    }
}

/// @notice A "factory" whose fallback succeeds with no return data: refused by the IA-R2 probe (exactly one word).
contract IA2SilentFactory {
    fallback() external {}
}
