// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {stdStorage, StdStorage} from "forge-std/StdStorage.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {TaxHookConfig, Lane} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {MockERC20D, MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {P1cBase, SwapHelper, OutsideLp, DirectLocker} from "./P1cBase.sol";

/// @notice ArgusV6TaxHook unit tests on a fresh v4-core PoolManager, wired to the real P1a/P1b contracts (token, escrow,
///         QuoteRegistry, LineControl, FeeRouter). Fee machine: R-HOOK-1 ... R-HOOK-6, R-HOOK-9 ... R-HOOK-12. Both token
///         orderings and 6/8/18-decimal quotes throughout. Invariants served: I-1 (exact tax), I-2 (no fee-delivery
///         revert), I-17 (outside liquidity refused).
/// forge-config: default.isolate = true
contract ArgusV6TaxHookTest is P1cBase {
    using StateLibrary for IPoolManager;
    using stdStorage for StdStorage;

    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant SNIPER = address(0x5419E);
    address constant CAROL = address(0xCA201);

    struct M {
        int256 dQuote; // trader's quote balance change
        int256 dToken; // trader's token balance change
        uint256 toEscrow; // escrow 6909 change
        uint256 toRouter; // router 6909 change
    }

    /// @dev A public swap by `who`, measured.
    function _measure(L memory l, address who, bool isBuy, int256 amt) internal returns (M memory m) {
        uint256 q0 = l.quote.balanceOf(who);
        uint256 t0 = l.token.balanceOf(who);
        uint256 e0 = _claims(l, address(l.escrow));
        uint256 r0 = _claims(l, address(router));
        _swap(l, who, isBuy, amt); // mints the trader 1e40 quote first
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        m.dQuote = int256(l.quote.balanceOf(who)) - int256(q0) - 1e40;
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        m.dToken = int256(l.token.balanceOf(who)) - int256(t0);
        m.toEscrow = _claims(l, address(l.escrow)) - e0;
        m.toRouter = _claims(l, address(router)) - r0;
    }

    function _wrapped(address hook, bytes4 fn, bytes memory reason) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector, hook, fn, reason, abi.encodePacked(Hooks.HookCallFailed.selector)
        );
    }

    function _hc(L memory l, uint16 b, uint16 s) internal view returns (TaxHookConfig memory) {
        return TaxHookConfig(
            address(pm),
            address(this),
            address(l.escrow),
            address(l.locker),
            address(0x9050),
            address(router),
            address(executor),
            address(reg),
            address(l.quote),
            b,
            s
        );
    }

    // ================================================================ R-HOOK-1
    /// @notice R-HOOK-1: the permission bits are exactly 0x28EC (Portal 8's 0x20CC + BEFORE_ADD_LIQUIDITY + BEFORE_DONATE, v2.24), the
    ///         constructor refuses an address without them, the pool must be dynamic-fee at spacing 200 and initialised
    ///         by the Portal, once; every callback is PoolManager-only (R-HOOK-12).
    function test_R_HOOK_1_permissionBitsPoolShapeAndCallers() public {
        L memory l = _launch(_cfg(6, true, 100, 100));
        assertEq(l.hook.HOOK_FLAGS(), 0x28EC);
        assertEq(uint160(address(l.hook)) & Hooks.ALL_HOOK_MASK, 0x28EC);
        assertEq(l.hook.poolId(), PoolId_unwrap(l.key));
        // Not mined for the bits: refused.
        TaxHookConfig memory hc = _hc(l, 100, 100);
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TaxHook.HookAddressNotValid.selector, predicted));
        new ArgusV6TaxHook(hc);
        // A second pool on the same hook, a static-fee pool, a non-Portal initialiser: refused.
        PoolKey memory k2 = l.key;
        k2.tickSpacing = 60;
        vm.expectRevert(
            _wrapped(
                address(l.hook), IHooks.beforeInitialize.selector, abi.encodeWithSelector(IArgusV6TaxHook.AlreadyBound.selector)
            )
        );
        pm.initialize(k2, TickMath.getSqrtPriceAtTick(0));
        L memory l2 = _launchUninitialised();
        PoolKey memory st = l2.key;
        st.fee = 3_000;
        vm.expectRevert(
            _wrapped(
                address(l2.hook),
                IHooks.beforeInitialize.selector,
                abi.encodeWithSelector(IArgusV6TaxHook.PoolShapeRejected.selector)
            )
        );
        pm.initialize(st, TickMath.getSqrtPriceAtTick(0));
        vm.prank(ALICE);
        vm.expectRevert(
            _wrapped(address(l2.hook), IHooks.beforeInitialize.selector, abi.encodeWithSelector(IArgusV6TaxHook.NotPortal.selector))
        );
        pm.initialize(l2.key, TickMath.getSqrtPriceAtTick(0));
        // Direct callback calls are refused.
        SwapParams memory sp;
        vm.expectRevert(IArgusV6TaxHook.NotPoolManager.selector);
        l.hook.beforeSwap(ALICE, l.key, sp, "");
        vm.expectRevert(IArgusV6TaxHook.NotPoolManager.selector);
        l.hook.afterSwap(ALICE, l.key, sp, BalanceDelta.wrap(0), "");
    }

    function PoolId_unwrap(PoolKey memory k) internal pure returns (bytes32) {
        return keccak256(abi.encode(k));
    }

    /// @dev A hook + token + escrow whose pool is not initialised yet (for the init refusals).
    function _launchUninitialised() internal returns (L memory l) {
        Cfg memory c = _cfg(6, true, 100, 100);
        ++launches;
        l.token = factory.deploy("U", "U");
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        address qa = address(uint160(0x2000_0000 + launches));
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Q", "Q", uint8(6)), qa);
        l.quote = MockERC20D(qa);
        l.escrow = new ArgusV6Escrow(address(this), IPoolManager(address(pm)));
        l.locker = new DirectLocker(IPoolManager(address(pm)));
        l.hook = _deployHook(l, c);
        l.key = PoolKey(
            Currency.wrap(qa), Currency.wrap(address(l.token)), LPFeeLibrary.DYNAMIC_FEE_FLAG, 200, IHooks(address(l.hook))
        );
    }

    /// @notice R-HOOK-1: the LP fee is overridden to 0 on every swap (fee growth stays 0 on both currencies), and
    ///         exactly ONE callback carries the fee: the before-delta on the quote-specified shapes, the after-delta on
    ///         the others (the trader's measured payment equals the booked fee once, never twice).
    function test_R_HOOK_1_lpFeeZeroOneCallbackCarriesFee() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 300, 700));
            vm.warp(vm.getBlockTimestamp() + 3);
            M memory a = _measure(l, ALICE, true, -int256(1_000e6)); // before cell
            assertEq(a.toEscrow + a.toRouter, 30e6, "exactly 3% once");
            M memory b = _measure(l, ALICE, false, -int256(uint256(a.dToken) / 2)); // after cell
            assertEq(b.toEscrow + b.toRouter, _ceilDiv(uint256(b.dQuote + int256(b.toEscrow + b.toRouter)) * 700, 10_000));
            (uint256 g0, uint256 g1) = IPoolManager(address(pm)).getFeeGrowthGlobals(l.key.toId());
            assertEq(g0, 0, "no LP fee");
            assertEq(g1, 0, "no LP fee");
        }
    }

    // ================================================================ R-HOOK-2 / R-HOOK-2b
    /// @notice R-HOOK-2 / R-HOOK-2b (the exact Portal 8 failure, both ways): the TOTAL fee per leg is the creator's tax
    ///         exactly - 1.00% at 1%/1%, 10.00% at 10%/10%, and 1%/10% mixed - as `ceil(tax x gross)` on the trader's gross
    ///         quote in ALL FOUR swap shapes, BOTH token orderings, and 6/8/18-decimal quotes (I-1). `totalFeeBps()` is
    ///         exactly the two taxes. No LP fee anywhere.
    function test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals() public {
        uint8[3] memory decs = [uint8(6), 8, 18];
        uint16[2][3] memory taxes = [[uint16(100), 100], [uint16(1_000), 1_000], [uint16(100), 1_000]];
        uint256 checked;
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                for (uint256 t; t < 3; ++t) {
                    L memory l = _launch(_cfg(decs[d], o == 0, taxes[t][0], taxes[t][1]));
                    (uint16 bt, uint16 st) = l.hook.totalFeeBps();
                    assertEq(bt, taxes[t][0]);
                    assertEq(st, taxes[t][1]);
                    vm.warp(vm.getBlockTimestamp() + 3);
                    checked += _fourShapes(l, decs[d], taxes[t][0], taxes[t][1]);
                    (uint256 g0, uint256 g1) = IPoolManager(address(pm)).getFeeGrowthGlobals(l.key.toId());
                    assertEq(g0 + g1, 0);
                }
            }
        }
        assertEq(checked, 3 * 2 * 3 * 4);
    }

    function _fourShapes(L memory l, uint8 dec, uint16 b, uint16 s) internal returns (uint256 n) {
        uint256 unit = 10 ** dec;
        // exact-in BUY: the trader pays exactly G; fee = ceil(G x b).
        uint256 g = 1_000 * unit + 7;
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        M memory m = _measure(l, ALICE, true, -int256(g));
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(m.dQuote, -int256(g), "exact-in buy: pays the named gross");
        assertEq(m.toEscrow + m.toRouter, _ceilDiv(g * b, 10_000), "exact-in buy fee");
        ++n;
        // exact-in SELL: the trader names the tokens; fee = ceil(gross x s), gross = received + fee.
        m = _measure(l, ALICE, false, -int256(uint256(l.token.balanceOf(ALICE)) / 3));
        uint256 fee = m.toEscrow + m.toRouter;
        assertEq(fee, _ceilDiv((uint256(m.dQuote) + fee) * s, 10_000), "exact-in sell fee");
        ++n;
        // exact-out BUY: the trader receives exactly N tokens and pays P; fee = ceil(P x b).
        m = _measure(l, BOB, true, int256(1e25 + 3));
        assertEq(m.dToken, int256(1e25 + 3), "exact-out buy: receives the named tokens");
        assertEq(m.toEscrow + m.toRouter, _ceilDiv(uint256(-m.dQuote) * b, 10_000), "exact-out buy fee");
        ++n;
        // exact-out SELL: the trader receives exactly Q quote; fee = ceil((Q + fee) x s).
        uint256 q = unit + 3;
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        m = _measure(l, BOB, false, int256(q));
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(m.dQuote, int256(q), "exact-out sell: receives the named quote");
        fee = m.toEscrow + m.toRouter;
        assertEq(fee, _ceilDiv((q + fee) * s, 10_000), "exact-out sell fee");
        ++n;
    }

    /// @notice R-HOOK-2b: 0.99% and 10.01% (99 / 1,001 bps) are refused by the hook constructor (the bounds come only
    ///         from ArgusV6Fees); 1% and 10% are accepted.
    function test_R_HOOK_2b_constructorBounds() public {
        L memory l = _launch(_cfg(6, true, 100, 100));
        uint16[4][2] memory bad = [[uint16(99), 100, 100, 1_001], [uint16(100), 99, 1_001, 100]];
        for (uint256 i; i < 4; ++i) {
            TaxHookConfig memory hc = _hc(l, bad[0][i], bad[1][i]);
            address at = _hookAddr(900 + i);
            vm.expectRevert(); // deployCodeTo wraps the constructor revert; the selector is checked below via `new`
            this.deployHookAt(hc, at);
        }
        // The selector, from a direct deploy whose address check is bypassed by deploying at a 0x28EC address.
        (bool ok, bytes memory ret) = address(this).call(abi.encodeCall(this.constructAt, (_hc(l, 99, 100), _hookAddr(990))));
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(IArgusV6TaxHook.TaxOutOfBounds.selector, uint16(99), uint16(100)));
        assertEq(ArgusV6Fees.MIN_FEE_BPS, 100);
        assertEq(ArgusV6Fees.MAX_FEE_BPS, 1_000);
        this.deployHookAt(_hc(l, 100, 1_000), _hookAddr(995)); // the bounds themselves are allowed
    }

    function deployHookAt(TaxHookConfig memory hc, address at) external {
        deployCodeTo("ArgusV6TaxHook.sol:ArgusV6TaxHook", abi.encode(hc), at);
    }

    /// @dev Runs the constructor at `at` and returns its raw revert data (the selector check above).
    function constructAt(TaxHookConfig memory hc, address at) external {
        vm.etch(at, abi.encodePacked(vm.getCode("ArgusV6TaxHook.sol:ArgusV6TaxHook"), abi.encode(hc)));
        (bool ok, bytes memory ret) = at.call("");
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    // ================================================================ R-HOOK-3, R-HOOK-9
    /// @notice R-HOOK-3: fees are booked by ERC-6909 MINT at every fee site, never `take`: `mint(escrow, fee -
    ///         reclassified)` and `mint(router, surcharge + reclassified)`; nothing reaches the escrow or router as ERC-20,
    ///         and the hook holds nothing. R-HOOK-9: `FeeBooked` carries every term.
    function test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(18, o == 0, 500, 500));
            vm.warp(vm.getBlockTimestamp() + 3);
            _swap(l, ALICE, true, -int256(10e18)); // Alice becomes the only holder
            // A buy by Bob: Alice is eligible, so nothing is reclassified and the whole fee is minted to the escrow.
            uint256 fee = _ceilDiv(10e18 * 500, 10_000);
            uint256 e0 = _claims(l, address(l.escrow));
            l.quote.mint(BOB, 1e30);
            vm.startPrank(BOB, BOB);
            l.quote.approve(address(trader), type(uint256).max);
            bytes32 pid = l.hook.poolId();
            vm.expectEmit(address(l.hook));
            emit IArgusV6TaxHook.FeeBooked(pid, true, true, fee, fee, 0, 0, 0);
            trader.swap(l.key, _params(l, true, -int256(10e18)), "", BOB, BOB);
            vm.stopPrank();
            assertEq(_claims(l, address(l.escrow)) - e0, fee, "minted as 6909 claims");
            assertEq(l.quote.balanceOf(address(l.escrow)), 0, "no ERC-20 to the escrow");
            assertEq(l.quote.balanceOf(address(router)), 0, "no ERC-20 to the router");
            assertEq(l.quote.balanceOf(address(l.hook)), 0);
            assertEq(_claims(l, address(l.hook)), 0);
            // A sell by Alice (after cell): the fee rides the after-delta, still minted, never taken as ERC-20.
            e0 = _claims(l, address(l.escrow));
            uint256 r0 = _claims(l, address(router));
            _swap(l, ALICE, false, -int256(l.token.balanceOf(ALICE) / 2));
            assertGt(_claims(l, address(l.escrow)) + _claims(l, address(router)), e0 + r0);
            assertEq(l.quote.balanceOf(address(l.escrow)), 0);
            assertEq(l.quote.balanceOf(address(router)), 0);
            assertEq(l.quote.balanceOf(address(l.hook)), 0);
        }
    }

    // ================================================================ R-HOOK-4
    /// @notice R-HOOK-4 FULL class: the escrow, the lane executor, the FeeRouter and the Portal with `SEED` pay no tax,
    ///         no surcharge and accrue nothing (no `FeeBooked`, no 6909, no accrual call), in-window and after.
    function test_R_HOOK_4_fullClass() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            _swap(l, ALICE, true, -int256(100e6)); // a holder exists (so accrual WOULD happen)
            uint256 e0 = _claims(l, address(l.escrow));
            uint256 r0 = _claims(l, address(router));
            vm.expectCall(address(l.token), abi.encodeWithSelector(IArgusV6Token.accrueQuoteReward.selector), 0);
            // The lane executor (in-window: no surcharge, no exact-out refusal either).
            _swapVia(executor, l, ALICE, true, -int256(50e6), "");
            _swapVia(executor, l, ALICE, true, int256(1e21), "");
            // The Portal with SEED.
            _portalSwap(l, true, -int256(50e6), l.hook.SEED(), DEAD);
            // The escrow and the router as senders (a stateless router etched at their addresses for the swap).
            SwapHelper code = new SwapHelper(IPoolManager(address(pm)));
            bytes memory escrowCode = address(l.escrow).code;
            vm.etch(address(l.escrow), address(code).code);
            _swapVia(SwapHelper(address(l.escrow)), l, ALICE, true, -int256(50e6), "");
            vm.etch(address(l.escrow), escrowCode);
            bytes memory routerCode = address(router).code;
            vm.etch(address(router), address(code).code);
            _swapVia(SwapHelper(address(router)), l, ALICE, true, -int256(50e6), "");
            vm.etch(address(router), routerCode);
            assertEq(_claims(l, address(l.escrow)), e0, "FULL: nothing booked");
            assertEq(_claims(l, address(router)), r0, "FULL: nothing booked");
        }
    }

    /// @notice R-HOOK-4 SURCHARGE-ONLY: the Portal with `OPENING`, and a snipe-listed `tx.origin` from `launchBlock + 1`,
    ///         pay the tax in full but no surcharge. In the launch block the snipe list does NOT apply (AR-2). `hookData`
    ///         is honoured only from the Portal (R-POR-7): `SEED` from anyone else pays tax + surcharge.
    function test_R_HOOK_4_surchargeOnlyClassAndHookDataFromPortalOnly() public {
        for (uint256 o; o < 2; ++o) {
            Cfg memory c = _cfg(6, o == 0, 500, 500);
            c.snipe = new address[](1);
            c.snipe[0] = SNIPER;
            L memory l = _launch(c);
            uint256 g = 100e6;
            uint256 fee = _ceilDiv(g * 500, 10_000);
            // Second 0. The Portal's OPENING buy: tax only.
            uint256 r0 = _claims(l, address(router));
            uint256 e0 = _claims(l, address(l.escrow));
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            _portalSwap(l, true, -int256(g), l.hook.OPENING(), ALICE);
            assertEq(_claims(l, address(router)) + _claims(l, address(l.escrow)) - r0 - e0, fee, "OPENING: tax only");
            // The sniper in the launch block: pays the surcharge too.
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            M memory m = _measure(l, SNIPER, true, -int256(g));
            uint256 sur = g * (9_900 - 500) / 10_000;
            assertEq(m.toEscrow + m.toRouter, fee + sur, "launch block: no snipe exemption");
            // From launchBlock + 1, still second 0: tax only.
            vm.roll(vm.getBlockNumber() + 1);
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            m = _measure(l, SNIPER, true, -int256(g));
            assertEq(m.toEscrow + m.toRouter, fee, "snipe-listed origin: tax, no surcharge");
            // SEED from a non-Portal sender is ignored: tax + surcharge.
            bytes memory seedTag = abi.encode(l.hook.SEED());
            r0 = _claims(l, address(router));
            e0 = _claims(l, address(l.escrow));
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            _swapVia(trader, l, BOB, true, -int256(g), seedTag);
            assertEq(_claims(l, address(router)) + _claims(l, address(l.escrow)) - r0 - e0, fee + sur, "hookData ignored");
        }
    }

    // ================================================================ R-HOOK-5, R-HOOK-10
    /// @notice R-HOOK-5: the surcharge schedule is Portal 8's, unchanged: 9,900 bps at second 0, 618 at 1, 19 at 2, 0
    ///         from 3, capped so tax + surcharge <= 9,900 bps of the gross, floored, 100% to the router (never the
    ///         escrow). R-HOOK-10: `currentSurchargeBps(origin, isBuy)` returns the same capped rate; 0 for a
    ///         snipe-listed origin from `launchBlock + 1`.
    function test_R_HOOK_5_R_HOOK_10_surchargeSchedule() public {
        for (uint256 o; o < 2; ++o) {
            Cfg memory c = _cfg(8, o == 0, 100, 1_000);
            c.snipe = new address[](1);
            c.snipe[0] = SNIPER;
            L memory l = _launch(c);
            uint256 t0 = vm.getBlockTimestamp();
            uint256[4] memory sched = [uint256(9_900), 618, 19, 0];
            for (uint256 sec; sec < 4; ++sec) {
                vm.warp(t0 + sec);
                uint256 capBuy = sched[sec] + 100 > 9_900 ? 9_800 : sched[sec];
                uint256 capSell = sched[sec] + 1_000 > 9_900 ? 8_900 : sched[sec];
                assertEq(l.hook.currentSurchargeBps(ALICE, true), capBuy);
                assertEq(l.hook.currentSurchargeBps(ALICE, false), capSell);
                assertEq(l.hook.currentSurchargeBps(SNIPER, true), sec < 3 && vm.getBlockNumber() == _launchBlock(l) ? capBuy : 0);
                uint256 g = 1_000e8 + 11;
                // casting is safe: test values are bounded by construction.
                // forge-lint: disable-next-line(unsafe-typecast)
                M memory m = _measure(l, ALICE, true, -int256(g));
                uint256 fee = _ceilDiv(g * 100, 10_000);
                uint256 sur = g * capBuy / 10_000;
                assertEq(m.toEscrow + m.toRouter, fee + sur);
                // casting is safe: test values are bounded by construction.
                // forge-lint: disable-next-line(unsafe-typecast)
                assertEq(m.dQuote, -int256(g), "the trader pays exactly the named gross");
                // The router holds at least the whole surcharge; the escrow at most the fee.
                assertGe(m.toRouter, sur);
                assertLe(m.toEscrow, fee);
            }
            vm.roll(vm.getBlockNumber() + 1);
            vm.warp(t0);
            assertEq(l.hook.currentSurchargeBps(SNIPER, true), 0, "snipe-listed from launchBlock + 1");
        }
    }

    function _launchBlock(L memory l) internal view returns (uint256 lb) {
        (,,, lb) = l.hook.checkpoint();
    }

    // ================================================================ R-HOOK-6
    /// @notice R-HOOK-6: per-swap accrual of `fee x dividendShareBps / 10,000` on the token's ledger. With no eligible
    ///         holder (the opening buy) the slice is reclassified and minted to the router; once a holder exists it
    ///         accrues to the holder. v2.11: NO accrual call on a zero fee (FULL class) or a dust fee whose slice floors
    ///         to 0, so a retired carry can never exceed the fee it is routed against.
    function test_R_HOOK_6_accrualReclassifiedAndNoDustAccrual() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            vm.warp(vm.getBlockTimestamp() + 3);
            assertEq(l.hook.dividendShareBps(), 1_400);
            // Nobody eligible: the whole slice (14% of the fee) is reclassified to the router.
            M memory m = _measure(l, ALICE, true, -int256(100e6));
            assertEq(m.toRouter, 1.4e6, "slice reclassified to the router");
            assertEq(m.toEscrow, 10e6 - 1.4e6);
            // Alice holds now: Bob's buy accrues its slice to her.
            uint256 p0 = l.token.pendingOf(ALICE);
            m = _measure(l, BOB, true, -int256(100e6));
            assertEq(m.toRouter, 0);
            assertEq(m.toEscrow, 10e6);
            assertApproxEqAbs(l.token.pendingOf(ALICE) - p0, 1.4e6, 1);
            // A dust fee: gross 70 -> fee 7 -> slice 0.98 -> 0: no accrual call at all (a call would carry 0).
            vm.expectCall(address(l.token), abi.encodeCall(IArgusV6Token.accrueQuoteReward, (uint256(0))), 0);
            m = _measure(l, BOB, true, -int256(70));
            assertEq(m.toEscrow, 7);
            // A FULL-class swap (fee 0): no accrual call either.
            _swapVia(executor, l, BOB, true, -int256(70), "");
            // A fee whose slice is 1 wei: accrued.
            vm.expectCall(address(l.token), abi.encodeCall(IArgusV6Token.accrueQuoteReward, (uint256(1))), 1);
            _swap(l, BOB, true, -int256(72)); // fee 8 -> slice 1.12 -> 1
        }
    }

    // ================================================================ R-HOOK-11
    /// @notice R-HOOK-11: `PartialFill` (an exact-input swap stopped by its own price limit) in both orientations; the
    ///         lane executor is exempt (its crank stops at its limit by design); a dust sell that cannot pay its fee is
    ///         refused with `InvalidAmount`; an exact-output swap inside the window is refused, except for exempt
    ///         senders, and allowed from second 3.
    function test_R_HOOK_11_partialFillDustAndExactOutInWindow() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 200, 200));
            // Exact-out in the window: refused for the public (both legs), fine for the lane executor.
            l.quote.mint(ALICE, 1e30);
            vm.startPrank(ALICE, ALICE);
            l.quote.approve(address(trader), type(uint256).max);
            vm.expectRevert(
                _wrapped(
                    address(l.hook),
                    IHooks.beforeSwap.selector,
                    abi.encodeWithSelector(IArgusV6TaxHook.ExactOutputInSnipeWindow.selector)
                )
            );
            trader.swap(l.key, _params(l, true, int256(1e21)), "", ALICE, ALICE);
            vm.stopPrank();
            _swapVia(executor, l, BOB, true, int256(1e21), "");
            vm.warp(vm.getBlockTimestamp() + 3);
            _swap(l, ALICE, true, int256(1e21)); // allowed from second 3
            _swap(l, ALICE, true, -int256(1_000e6));

            // PartialFill: an exact-in buy with a price limit 5 ticks away cannot fill.
            int24 t = _tick(l);
            SwapParams memory sp = _params(l, true, -int256(1_000e6));
            sp.sqrtPriceLimitX96 = TickMath.getSqrtPriceAtTick(l.q0 ? t - 5 : t + 5);
            vm.startPrank(ALICE, ALICE);
            vm.expectRevert(
                _wrapped(
                    address(l.hook), IHooks.afterSwap.selector, abi.encodeWithSelector(IArgusV6TaxHook.PartialFill.selector)
                )
            );
            trader.swap(l.key, sp, "", ALICE, ALICE);
            // ... and an exact-in SELL with a tight limit.
            l.token.approve(address(trader), type(uint256).max);
            SwapParams memory ss = _params(l, false, -int256(l.token.balanceOf(ALICE) / 2));
            ss.sqrtPriceLimitX96 = TickMath.getSqrtPriceAtTick(l.q0 ? t + 5 : t - 5);
            vm.expectRevert(
                _wrapped(
                    address(l.hook), IHooks.afterSwap.selector, abi.encodeWithSelector(IArgusV6TaxHook.PartialFill.selector)
                )
            );
            trader.swap(l.key, ss, "", ALICE, ALICE);
            vm.stopPrank();
            // The lane executor's identical limited buy settles at its limit.
            l.quote.mint(BOB, 1e30);
            vm.startPrank(BOB, BOB);
            l.quote.approve(address(executor), type(uint256).max);
            BalanceDelta d = executor.swap(l.key, sp, "", BOB, BOB);
            vm.stopPrank();
            assertLt(uint256(uint128(l.q0 ? -d.amount0() : -d.amount1())), 1_000e6, "stopped at its limit");

            // Dust sell: 1 wei of token -> quote output 0 -> cannot pay its fee.
            vm.startPrank(ALICE, ALICE);
            vm.expectRevert(
                _wrapped(
                    address(l.hook), IHooks.afterSwap.selector, abi.encodeWithSelector(IArgusV6TaxHook.InvalidAmount.selector)
                )
            );
            trader.swap(l.key, _params(l, false, -int256(1)), "", ALICE, ALICE);
            vm.stopPrank();
        }
    }

    // ================================================================ I-2
    /// @notice I-2 / G2 / R-HOOK-3: no swap reverts because of fee delivery, whatever the recipients' state. With the
    ///         escrow AND the router blocklisted by the quote's issuer, buys and sells (both fee cells, and the surcharge
    ///         lane in-window) still settle: the fee is a 6909 mint inside the PoolManager, never a transfer.
    function test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps() public {
        for (uint256 o; o < 2; ++o) {
            Cfg memory c = _cfg(6, o == 0, 500, 500);
            c.blocklist = true;
            L memory l = _launch(c);
            MockBlocklistToken(address(l.quote)).setBlocked(address(l.escrow), true);
            MockBlocklistToken(address(l.quote)).setBlocked(address(router), true);
            M memory m = _measure(l, ALICE, true, -int256(100e6)); // second 0: tax + surcharge
            assertGt(m.toRouter, 90e6, "surcharge booked to a blocklisted router");
            vm.warp(vm.getBlockTimestamp() + 3);
            m = _measure(l, BOB, true, -int256(100e6));
            assertEq(m.toEscrow + m.toRouter, 5e6);
            m = _measure(l, ALICE, false, -int256(l.token.balanceOf(ALICE) / 2));
            assertGt(m.toEscrow + m.toRouter, 0);
        }
    }

    // ================================================================ R-HOOK-12 (unit; the PositionManager path is a fork test)
    /// @notice R-HOOK-12 / I-17: `beforeAddLiquidity` allows the locker; anyone else adding directly through the
    ///         PoolManager is refused with `OutsideLiquidity`, wrapped by v4.
    function test_R_HOOK_12_gateLockerOnly() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 100, 100));
            OutsideLp lp = new OutsideLp(IPoolManager(address(pm)));
            vm.expectRevert(
                _wrapped(
                    address(l.hook),
                    IHooks.beforeAddLiquidity.selector,
                    abi.encodeWithSelector(IArgusV6TaxHook.OutsideLiquidity.selector, address(lp), address(0))
                )
            );
            lp.add(l.key, -887_200, 887_200);
            // The locker adds (its own direct position, the unit stand-in): allowed. A quote-only range beside the price.
            l.quote.mint(address(l.locker), 1e30);
            int24 s0 = l.tickStart;
            (int24 tl, int24 tu) = l.q0 ? (s0 + 400, s0 + 2_000) : (s0 - 2_000, s0 - 400);
            l.locker.add(l.key, tl, tu, 1e9);
        }
    }

    /// @notice R-HOOK-11 (R15b, kills mutant F2): an exact-input gross of 1 wei pays a rounded-up fee of 1, equal to the
    ///         gross, and is refused with `InvalidAmount`. The guard is `fee >= gross`: with pips <= 100,000 the fee can
    ///         equal the gross only at 1 wei and can never exceed it, so `fee > gross` would refuse nothing. (The 1-wei
    ///         dust SELL above is refused earlier, by the zero-output check.) A gross of 2 pays a fee of 1 and trades.
    function test_R_HOOK_11_exactInGrossOfOneRefused() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            vm.warp(vm.getBlockTimestamp() + 3);
            l.quote.mint(ALICE, 10);
            vm.startPrank(ALICE, ALICE);
            l.quote.approve(address(trader), type(uint256).max);
            vm.expectRevert(
                _wrapped(
                    address(l.hook), IHooks.beforeSwap.selector, abi.encodeWithSelector(IArgusV6TaxHook.InvalidAmount.selector)
                )
            );
            trader.swap(l.key, _params(l, true, -int256(1)), "", ALICE, ALICE);
            vm.stopPrank();
            M memory m = _measure(l, ALICE, true, -int256(2));
            assertEq(m.dQuote, -2);
            assertEq(m.toEscrow + m.toRouter, 1, "fee 1 of gross 2");
        }
    }

    // ================================================================ P5 regressions (R15b, AUDIT_REGRESSION_MAP §3)
    struct Booked {
        uint256 fee;
        uint256 toEscrow;
        uint256 toRouter;
        uint256 reclassified;
        uint256 surcharge;
    }

    /// @dev Every `FeeBooked` the hook emitted in `logs`, in order.
    function _booked(L memory l, Vm.Log[] memory logs) internal pure returns (Booked[] memory out) {
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(l.hook) && logs[i].topics[0] == IArgusV6TaxHook.FeeBooked.selector) ++n;
        }
        out = new Booked[](n);
        n = 0;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(l.hook) || logs[i].topics[0] != IArgusV6TaxHook.FeeBooked.selector) continue;
            Booked memory b;
            (,, b.fee, b.toEscrow, b.toRouter, b.reclassified, b.surcharge) =
                abi.decode(logs[i].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
            out[n++] = b;
        }
    }

    /// @dev The one `FeeBooked` of a single measured swap.
    function _onlyBooked(L memory l, Vm.Log[] memory logs) internal pure returns (Booked memory) {
        Booked[] memory b = _booked(l, logs);
        require(b.length == 1, "one FeeBooked");
        return b[0];
    }

    /// @dev The HOOK-11 launch: treasuryBps 0 and the whole remainder to dividends, so the slice is the whole fee.
    function _allDividendsCfg(bool quoteLow) internal pure returns (Cfg memory c) {
        c = _cfg(6, quoteLow, 1_000, 1_000);
        c.split = true;
        c.treasuryBps = 0;
        c.alloc = [uint16(0), 0, 10_000, 0, 0];
    }

    /// @notice HOOK-07 / R-HOOK-9 (AUDIT_REGRESSION_MAP §3.1): `FeeBooked` is exact when part of the fee is
    ///         reclassified. With no eligible holder the dividend slice goes to the router, and the event reports it as
    ///         router income, never as escrow income (Portal 8's `QuoteFeeTaken` counted it as escrow income). Asserted
    ///         with `reclassified > 0`, after the window and in second 0 (router = surcharge + reclassified), both
    ///         orderings, every term equal to the measured 6909 deltas.
    function test_R_HOOK_9_feeBookedExactWithReclassified() public {
        for (uint256 o; o < 2; ++o) {
            // A: after the window, no holder (the seed buy's tokens went to dEaD).
            L memory l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            assertEq(l.token.eligibleSupply(), 0, "no eligible holder");
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.recordLogs();
            M memory m = _measure(l, ALICE, true, -int256(100e6));
            Booked memory b = _onlyBooked(l, vm.getRecordedLogs());
            assertEq(b.fee, 10e6);
            assertEq(b.reclassified, 1.4e6, "the dividend slice: fee x (1 - 30%) x 20%");
            assertGt(b.reclassified, 0);
            assertEq(b.surcharge, 0);
            assertEq(b.toEscrow, b.fee - b.reclassified, "escrow income excludes the reclassified slice");
            assertEq(b.toRouter, b.reclassified);
            assertEq(m.toEscrow, b.toEscrow, "event == escrow 6909 delta");
            assertEq(m.toRouter, b.toRouter, "event == router 6909 delta");

            // B: second 0 of a fresh launch, also with no holder.
            l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            vm.recordLogs();
            m = _measure(l, BOB, true, -int256(100e6));
            b = _onlyBooked(l, vm.getRecordedLogs());
            assertGt(b.surcharge, 0, "in the window");
            assertGt(b.reclassified, 0);
            assertEq(b.reclassified, (b.fee * l.hook.dividendShareBps()) / 10_000);
            assertEq(b.toEscrow, b.fee - b.reclassified);
            assertEq(b.toRouter, b.surcharge + b.reclassified);
            assertEq(m.toEscrow, b.toEscrow, "event == escrow 6909 delta");
            assertEq(m.toRouter, b.toRouter, "event == router 6909 delta");
        }
    }

    /// @notice HOOK-11 (AUDIT_REGRESSION_MAP §3.3): treasuryBps 0 and 100% dividends, so every slice is the whole fee
    ///         (reachable only now that `P1cBase` takes a per-test split). Two holders buy, both sell out (eligible
    ///         supply 0, a carry retired), then a new buyer and a dust buy. No swap reverts; every booking has
    ///         `reclassified <= fee`, `toEscrow == fee - reclassified` and `toEscrow + toRouter == fee`; the escrow's
    ///         6909 receipts are exactly what was booked to it, and the ledger never owes holders more than that. The
    ///         dust floor is 2: a gross of 1 pays a 1-wei fee >= gross and is refused by design (R-HOOK-11).
    function testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry(uint256 dust) public {
        dust = bound(dust, 2, 200);
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_allDividendsCfg(o == 0));
            assertEq(l.hook.dividendShareBps(), 10_000, "the slice is the whole fee");
            vm.warp(vm.getBlockTimestamp() + 3);
            uint256 e0 = _claims(l, address(l.escrow));
            vm.recordLogs();
            _swap(l, ALICE, true, -int256(100e6));
            _swap(l, BOB, true, -int256(1e6));
            _swap(l, ALICE, false, -int256(l.token.balanceOf(ALICE)));
            _swap(l, BOB, false, -int256(l.token.balanceOf(BOB)));
            assertEq(l.token.eligibleSupply(), 0, "everyone sold out");
            (uint256 active, uint256 retired) = l.token.carryScaled();
            assertEq(active, 0, "the active carry was retired");
            assertGt(retired, 0, "a carry was retired");
            _swap(l, CAROL, true, -int256(100e6));
            // casting is safe: dust is bounded to [2, 200] above.
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(l, CAROL, true, -int256(dust));
            Booked[] memory bs = _booked(l, vm.getRecordedLogs());
            assertEq(bs.length, 6);
            uint256 toEscrow;
            for (uint256 i; i < bs.length; ++i) {
                assertLe(bs[i].reclassified, bs[i].fee);
                assertEq(bs[i].toEscrow, bs[i].fee - bs[i].reclassified);
                assertEq(bs[i].surcharge, 0);
                assertEq(bs[i].toEscrow + bs[i].toRouter, bs[i].fee);
                toEscrow += bs[i].toEscrow;
            }
            assertEq(_claims(l, address(l.escrow)) - e0, toEscrow, "escrow receipts == booked to it");
            assertLe(l.token.rawLiability(), toEscrow, "the ledger owes no more than the escrow received");
        }
    }

    /// @notice HOOK-11, the clamp itself: a retired carry of more whole quote-wei than a dust fee. Reaching
    ///         `retiredCarryScaled >= 2**128` naturally takes ~1e11 carry retirements (each is < the eligible supply,
    ///         <= 1e27), so the ledger slot is written directly (`_rewards.retiredCarryScaled`, storage slot 8, read back
    ///         through `carryScaled()`). The accrual returns 5 + 1 = 6 > fee 1; the hook clamps `reclassified` to the
    ///         fee, so the swap does not revert, `toEscrow == 0` and `toRouter == fee`. Without the clamp
    ///         `fee - reclassified` underflows and the swap reverts: Portal 8's HOOK-11.
    function test_HOOK11_retiredCarryAboveFeeClamped() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_allDividendsCfg(o == 0));
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.store(address(l.token), bytes32(uint256(8)), bytes32(uint256(5) << 128));
            (, uint256 retired) = l.token.carryScaled();
            assertEq(retired, uint256(5) << 128, "the slot is the retired carry");
            vm.recordLogs();
            M memory m = _measure(l, CAROL, true, -int256(10)); // fee ceil(10 x 10%) = 1, slice 1
            Booked memory b = _onlyBooked(l, vm.getRecordedLogs());
            assertEq(b.fee, 1);
            assertEq(b.reclassified, 1, "clamped to the fee");
            assertEq(b.toEscrow, 0);
            assertEq(b.toRouter, 1);
            assertEq(m.toEscrow, 0);
            assertEq(m.toRouter, 1);
            (, uint256 reclassifiedInLedger,,) = l.token.ledgerTotals();
            assertEq(reclassifiedInLedger, 6, "the ledger reclassified 5 retired + 1 slice");
        }
    }

    /// @notice HOOK-11 clamp BOUND (spec v2.20 §15 "HOOK-11 clamp edge", R15b Q4; R-ESC-1, R-HOOK-6, I-3). When the
    ///         accrual returns more than the fee, the hook books `min(reclassified, fee)` to the router while the ledger
    ///         counts the whole amount in `totalReclassifiedRaw`, which `receipts()` adds as an already-drawn term.
    ///
    ///         The state is the one ~1e11 real carry retirements would reach, written directly: `retired` whole wei of
    ///         carry in `_rewards.retiredCarryScaled` (slot 8), the SAME wei in `_rewards.totalAcceptedRaw` (slot 9;
    ///         every carried wei was part of an accepted slice) and in the escrow's 6909 claims (every accepted slice was
    ///         booked to the escrow inside its fee), backed by quote in the PoolManager. A dust buy whose fee `k` is below
    ///         `retired`, with or without an eligible holder, then drives the clamp. Asserted, both orderings:
    ///         1. before the clamp `receipts()` equals every fee booked to the launch plus the written history, exactly;
    ///         2. the clamped excess is `(ledger reclassified delta) - (booked reclassified)`: `retired - k` with a holder,
    ///            `retired` without one (the slice itself is reclassified too); `receipts()` grows by `k + excess`, so it
    ///            over-counts by exactly the excess;
    ///         3. and no more: a later unclamped buy grows `receipts()` by exactly its fee;
    ///         4. solvency: the obligations the escrow reports (treasury, three executor lanes, creator lane, ledger
    ///            liability, dividend surplus, pool forfeits) stay within its holdings, i.e. within holdings + excess
    ///            (the §15 bound) and, measured, within holdings outright. The over-count surfaces in exactly one place:
    ///            `dividendSurplusOwed()` equals the excess (this launch's slice is the whole fee, so there is no slice
    ///            flooring), `pushTreasury` pays exactly that to the router, which is where the excess wei (still in the
    ///            escrow) belonged; every holder's claim then succeeds and the ledger's residue (flooring dust) is
    ///            covered by what is left.
    function testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess(uint256 retired, uint256 k, bool holder)
        public
    {
        retired = bound(retired, 2, 1e9);
        k = bound(k, 1, retired - 1 > 1_000 ? 1_000 : retired - 1); // dust fee k < retired
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_allDividendsCfg(o == 0));
            vm.warp(vm.getBlockTimestamp() + 3);
            uint256 fees;
            vm.recordLogs();
            if (holder) _swap(l, ALICE, true, -int256(100e6)); // an eligible holder, so the slice really accrues
            Booked[] memory bs = _booked(l, vm.getRecordedLogs());
            for (uint256 i; i < bs.length; ++i) {
                fees += bs[i].fee;
            }
            assertEq(l.escrow.receipts(), fees, "no over-count before the clamp");

            // The written history: `retired` whole carried wei, accepted by the ledger and held by the escrow.
            (, uint256 r0) = l.token.carryScaled();
            vm.store(address(l.token), bytes32(uint256(8)), bytes32(r0 + (retired << 128)));
            (uint256 acc0,,,) = l.token.ledgerTotals();
            vm.store(address(l.token), bytes32(uint256(9)), bytes32(acc0 + retired));
            (uint256 acc1,,,) = l.token.ledgerTotals();
            assertEq(acc1, acc0 + retired, "slot 9 is totalAcceptedRaw");
            _give6909(l, address(l.escrow), retired);
            fees += retired;
            assertEq(l.escrow.receipts(), fees, "the written history is consistent: still no over-count");
            assertLe(_obligations(l), _holdings(l), "I-3 before the clamp");

            // 2. The clamp.
            (, uint256 rec0,,) = l.token.ledgerTotals();
            vm.recordLogs();
            // casting is safe: k <= 1,000.
            // forge-lint: disable-next-line(unsafe-typecast)
            _swap(l, CAROL, true, -int256(10 * k)); // fee ceil(10k x 10%) = k
            Booked memory b = _onlyBooked(l, vm.getRecordedLogs());
            (, uint256 rec1,,) = l.token.ledgerTotals();
            assertEq(b.fee, k);
            assertEq(b.reclassified, k, "clamped to the fee");
            assertEq(b.toEscrow, 0);
            uint256 unclamped = rec1 - rec0;
            assertEq(unclamped, holder ? retired : retired + k, "the ledger reclassified the whole retired carry");
            uint256 excess = unclamped - b.reclassified;
            assertEq(excess, holder ? retired - k : retired, "the clamped excess");
            fees += b.fee;
            assertEq(l.escrow.receipts(), fees + excess, "receipts() over-counts by exactly the clamped excess");

            // 3. And no more: an unclamped buy adds exactly its fee.
            vm.recordLogs();
            _swap(l, BOB, true, -int256(7e6));
            b = _onlyBooked(l, vm.getRecordedLogs());
            assertLe(b.reclassified, b.fee);
            fees += b.fee;
            assertEq(l.escrow.receipts(), fees + excess, "the over-count stays the excess");

            // 4. Solvency within it (and, measured, outright).
            uint256 ob = _obligations(l);
            assertLe(ob, _holdings(l) + excess, "obligations <= holdings + the excess (the s15 bound)");
            assertLe(ob, _holdings(l), "obligations <= holdings");
            uint256 surplus = l.escrow.dividendSurplusOwed();
            assertEq(surplus, excess, "the over-count surfaces as dividend surplus, exactly");
            uint256 rt0 = _claims(l, address(router)) + l.quote.balanceOf(address(router));
            l.escrow.pushTreasury();
            assertEq(_claims(l, address(router)) + l.quote.balanceOf(address(router)) - rt0, surplus, "paid to the router");
            l.escrow.claimDividendsFor(ALICE);
            l.escrow.claimDividendsFor(BOB);
            l.escrow.claimDividendsFor(CAROL);
            assertEq(l.escrow.dividendSurplusOwed(), 0);
            assertEq(l.escrow.owedTreasury(), 0);
            assertLe(l.token.rawLiability(), _holdings(l), "the ledger residue (flooring dust) is covered");
        }
    }

    /// @dev What the escrow holds: 6909 claims and ERC-20.
    function _holdings(L memory l) internal view returns (uint256) {
        return _claims(l, address(l.escrow)) + l.quote.balanceOf(address(l.escrow));
    }

    /// @dev Everything the escrow reports as owed (R-ESC-1): treasury, the three executor lanes, the creator lane, the
    ///      ledger's liability, the dividend surplus and pool forfeits.
    function _obligations(L memory l) internal view returns (uint256) {
        return l.escrow.owedTreasury() + l.escrow.laneBudget(Lane.BURN)
            + l.escrow.laneBudget(Lane.LIQUIDITY) + l.escrow.laneBudget(Lane.LOCK)
            + (l.escrow.creatorAccrued() - l.escrow.creatorDrawn()) + l.token.rawLiability()
            + l.escrow.dividendSurplusOwed() + l.escrow.poolForfeitOwed();
    }

    /// @dev Credit `who` with `amount` 6909 claims on the quote, backed by quote in the PoolManager (the slot of
    ///      `balanceOf[who][id]` found by StdStorage, not assumed).
    function _give6909(L memory l, address who, uint256 amount) internal {
        uint256 id = uint256(uint160(address(l.quote)));
        uint256 have = pm.balanceOf(who, id);
        stdstore.target(address(pm)).sig("balanceOf(address,uint256)").with_key(who).with_key(id).checked_write(
            have + amount
        );
        l.quote.mint(address(pm), amount);
        assertEq(pm.balanceOf(who, id), have + amount);
    }

    /// @notice HOOK-02 (AUDIT_REGRESSION_MAP §3.5; I-2's float clause): fees are booked by 6909 mint, so a buy never
    ///         needs quote float in the PoolManager. A fresh PoolManager holding only the launch's seed-buy quote; a
    ///         router that settles after the swap (as the Universal Router does). A large first taxed buy succeeds; then
    ///         the FeeRouter, a 6909 holder, burns and takes its whole claim, and a second large buy succeeds too. Each
    ///         time the fee arrives as 6909 (nothing as ERC-20 to the escrow or router) and the PoolManager's quote
    ///         balance grows by exactly the trader's settled input.
    function test_HOOK02_emptyFloatLargeFirstBuyNeverReverts() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 1_000, 1_000));
            assertLe(l.quote.balanceOf(address(pm)), 10 ** 6 / 100 + 1, "only the seed buy's quote is in the PoolManager");
            vm.warp(vm.getBlockTimestamp() + 3);
            for (uint256 k; k < 2; ++k) {
                if (k == 1) {
                    uint256 r6909 = _claims(l, address(router));
                    assertGt(r6909, 0, "the router holds 6909 claims");
                    router.redeem(address(l.quote)); // burn + take: the float leaves the PoolManager
                    assertEq(_claims(l, address(router)), 0);
                    assertEq(l.quote.balanceOf(address(router)), r6909);
                }
                uint256 pm0 = l.quote.balanceOf(address(pm));
                M memory m = _measure(l, k == 0 ? ALICE : BOB, true, -int256(5_000e6));
                assertEq(m.dQuote, -int256(5_000e6), "the trader paid exactly the gross");
                assertGt(m.dToken, 0);
                assertEq(m.toEscrow + m.toRouter, 500e6, "the fee, as 6909");
                assertEq(l.quote.balanceOf(address(pm)) - pm0, 5_000e6, "the PoolManager's ERC-20 grew by the input");
                assertEq(l.quote.balanceOf(address(l.escrow)), 0, "no ERC-20 to the escrow");
            }
        }
    }
}
