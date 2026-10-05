// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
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

    /// @notice IA2-001 (regression since IA-R2): `approvePayoutRequest(token, leg, expectedWallet)` names the address
    ///         the Safe reviewed. If the leg's key cancels and re-requests a different address while the Safe's
    ///         transaction is being signed (hours on a multisig, R17c Q1), the approval reverts `RequestMismatch`
    ///         and nothing moves: the leg, its undrawn balance and every future fee stay with the current wallet.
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

        // Before the Safe's transaction lands, whoever holds W's key swaps the request.
        vm.startPrank(W);
        registry.cancelPayoutRequest(token, 0);
        registry.requestPayoutChange(token, 0, ATTACKER);
        vm.stopPrank();

        // The Safe's signed call names the reviewed wallet: it no longer applies whatever is pending.
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IA2R2Surface.RequestMismatch.selector, 0, ATTACKER, NEW_WALLET));
        IA2R2Surface(address(registry)).approvePayoutRequest(token, 0, reviewed);
        assertEq(registry.configOf(token).wallet, W, "the leg did not move");
        (address stillPending,) = registry.pendingRequest(token, 0);
        assertEq(stillPending, ATTACKER, "the swapped request is still only a request");

        // The undrawn balance stays with W: a keeper's claim pays W, not ATTACKER.
        uint256 b0 = IERC20(USDC).balanceOf(W);
        vm.prank(KEEPER);
        uint256 paid = esc.claimCreator();
        assertEq(paid, owed, "the whole undrawn balance");
        assertEq(IERC20(USDC).balanceOf(W) - b0, owed, "paid to the current wallet");
        assertEq(IERC20(USDC).balanceOf(ATTACKER), 0, "the swapped address got nothing");

        // The reviewed request itself still goes through when it is what is pending.
        vm.startPrank(W);
        registry.cancelPayoutRequest(token, 0);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        vm.stopPrank();
        vm.prank(SAFE);
        IA2R2Surface(address(registry)).approvePayoutRequest(token, 0, NEW_WALLET);
        assertEq(registry.configOf(token).wallet, NEW_WALLET, "the reviewed change applies");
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

    /// @notice IA2-004 (regression since IA-R2): in a Zap sell the seller's launch tokens go from the seller straight
    ///         to the PoolManager inside the Zap's unlock, after the swap, so the seller holds them while the sell's
    ///         dividend slice accrues and keeps its pro-rata share exactly as a direct seller does. The Zap never holds
    ///         them: it has no dividend claim after the transaction (I-14), and a third party has nothing to sweep.
    function test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap() public {
        address token = _launchOne(address(basket), _wallet(W));
        ArgusV6Token tk = ArgusV6Token(token);
        ArgusV6Escrow esc = _escrow(token);
        _next(10);
        _tradeRounds(token, 2, 100e18); // TRADER holds; the quote is the line's basket
        (PoolKey memory key,) = _key(token);

        uint256 x = tk.balanceOf(TRADER) / 2;
        assertEq(tk.pendingOf(zap), 0, "the Zap starts with no claim");
        uint256 trader0 = tk.pendingOf(TRADER);
        uint256 bal0 = tk.balanceOf(TRADER);
        uint256 s0 = tk.eligibleSupply();

        // Control: the same sell made directly (no Zap), from the same state.
        uint256 snap = vm.snapshotState();
        uint256 acc0 = tk.totalAccruedRaw();
        _swap(TRADER, token, false, x);
        uint256 directSlice = tk.totalAccruedRaw() - acc0;
        uint256 direct = tk.pendingOf(TRADER) - trader0;
        vm.revertToState(snap);

        // TRADER sells half its tokens through the Zap, taking the constituents (no constituent leg needed).
        IArgusV6Zap.SellParams memory sp;
        sp.launchKey = key;
        sp.tokensIn = x;
        sp.recipient = TRADER;
        sp.deadline = vm.getBlockTimestamp();
        vm.startPrank(TRADER, TRADER);
        tk.approve(zap, x);
        ArgusV6Zap(zap).sell(sp);
        vm.stopPrank();
        uint256 zapped = tk.pendingOf(TRADER) - trader0;
        emit log_named_uint("seller's share of its own sell, direct", direct);
        emit log_named_uint("seller's share of its own sell, through the Zap", zapped);
        assertEq(tk.pendingOf(zap), 0, "FIXED (I-14): the Zap holds no dividend claim after the transaction");
        assertEq(tk.balanceOf(zap), 0, "and no tokens");
        assertEq(tk.balanceOf(TRADER), bal0 - x, "exactly x left the seller");
        assertGt(direct, 0);
        assertEq(zapped, direct, "FIXED: the seller keeps exactly what a direct seller keeps");
        assertApproxEqAbs(zapped, directSlice * bal0 / s0, 2, "its pro-rata share of its own sell's slice");

        // A third party finds nothing to collect.
        esc.claimDividendsFor(zap);
        assertEq(IERC20(address(basket)).balanceOf(zap), 0, "nothing paid to the Zap");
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

    /// @notice IA2-002 (regression since IA-R2): `FeeRouter.setBasketFactory` refuses an address with no code
    ///         (`BasketFactoryNoCode`) and one that does not answer `isBasket(address(0)) == false`
    ///         (`BasketFactoryProbeFailed`), so the one-shot value can never freeze `distribute`. The router stays
    ///         unwired, every `distribute` still works, and the real factory can still be set.
    function test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute() public {
        ArgusV6FeeRouter r2 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        address noCode = address(0xBA5CE7FAC70); // e.g. the factory's predicted address before (or without) its deploy
        assertEq(noCode.code.length, 0);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IA2R2Surface.BasketFactoryNoCode.selector, noCode));
        r2.setBasketFactory(noCode);
        // Code, but no `isBasket` (the QuoteRegistry), and a contract that answers `true` for address(0).
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IA2R2Surface.BasketFactoryProbeFailed.selector, address(reg)));
        r2.setBasketFactory(address(reg));
        IA2YesFactory yes = new IA2YesFactory();
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IA2R2Surface.BasketFactoryProbeFailed.selector, address(yes)));
        r2.setBasketFactory(address(yes));
        IA2SilentFactory silent = new IA2SilentFactory(); // answers every call with success and no data
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IA2R2Surface.BasketFactoryProbeFailed.selector, address(silent)));
        r2.setBasketFactory(address(silent));
        assertEq(r2.basketFactory(), address(0), "nothing stored");

        // Revenue still distributes (no factory: a plain split), and the real factory can still be wired.
        _give(USDC, address(r2), 1_000e6);
        r2.distribute(USDC);
        assertEq(r2.pending(RouterLeg.BUYBACK, USDC) + r2.pending(RouterLeg.TEAM, USDC), 1_000e6, "allocated");
        vm.prank(SAFE);
        r2.setBasketFactory(basketFactory);
        assertEq(r2.basketFactory(), basketFactory);
        _give(USDC, address(r2), 1e6);
        r2.distribute(USDC);
        assertEq(r2.pending(RouterLeg.BUYBACK, USDC) + r2.pending(RouterLeg.TEAM, USDC), 1_001e6, "still distributes");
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
