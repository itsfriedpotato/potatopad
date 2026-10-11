// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {ActionConstants} from "v4-periphery/src/libraries/ActionConstants.sol";
import {LiquidityAmounts} from "v4-periphery/src/libraries/LiquidityAmounts.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6Token} from "../../../src/ArgusV6Token.sol";
import {ArgusV6Escrow} from "../../../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../../../src/ArgusV6Locker.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {ArgusV6PriceMath} from "../../../src/libraries/ArgusV6PriceMath.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {
    EscrowBinding, TaxHookConfig, QuoteKind, PricePoolSpec, RouterLeg
} from "../../../src/types/ArgusV6Types.sol";
import {MockVestingVault} from "../../mocks/MockVestingVault.sol";
import {
    MockTokenFactory, MockCreatorRegistry, MockIdentityClaims, MockLaneExecutor
} from "../../p1b/mocks/P1bMocks.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {SwapHelper} from "../P1cBase.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice An outsider minting its own position in a Portal 9 pool through the PositionManager (R-HOOK-12).
contract PosmOutsider {
    function mint(IPositionManager posm, PoolKey calldata key, address quote, int24 tl, int24 tu) external {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        IERC20(quote).transfer(address(posm), IERC20(quote).balanceOf(address(this)));
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(key, tl, tu, uint256(1e9), type(uint128).max, type(uint128).max, address(this), bytes(""));
        params[1] = abi.encode(Currency.wrap(quote), ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(Currency.wrap(quote), address(this));
        posm.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }
}

/// @notice Arc mainnet fork, block 23,926,200 (the P1a/P1b pin): `ArgusV6TaxHook` on Arc's REAL PoolManager `0x8366…0951`
///         and PositionManager `0x6049…f82b`, on a launch wired from the real P1a/P1b contracts (token, escrow,
///         locker, QuoteRegistry with Arc's real EURC price pools, LineControl, FeeRouter). The test contract plays the
///         Portal (P1d); CreatorRegistry / IdentityClaims / lane executor / lock vault are mocks. USDC runs through the
///         Arc precompile mocks (P1b; gas numbers on the USDC path are not Arc's). Real swaps: fee booking by 6909 mint,
///         dividend accrual, the router's 80/20 split, the surcharge window, the bond latch against the shared bond
///         price, and the gate refusing an outside add while allowing the locker's.
/// forge-config: default.isolate = true
contract ArgusV6P1cForkTest is Test {
    using StateLibrary for IPoolManager;

    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant SAFE = address(0x5AFE);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    uint256 public constant BOND_MCAP_USD = 45_000e18; // the Portal's constant, read by the hook at bindBond
    uint256 constant START_MCAP_USD = 2_500e18;

    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    ArgusV6LineControl lineControl;
    MockTokenFactory factory;
    MockCreatorRegistry creatorRegistry;
    MockIdentityClaims identity;
    MockLaneExecutor executor;
    MockVestingVault vault;
    SwapHelper trader;
    uint256 n;

    struct L {
        ArgusV6TaxHook hook;
        ArgusV6Token token;
        ArgusV6Escrow escrow;
        ArgusV6Locker locker;
        address quote;
        uint8 dec;
        PoolKey key;
        bool q0;
        int24 tickStart;
        int24 tickBond;
        uint256 positionId;
        int24 tl;
        int24 tu;
        uint256 priceUsd;
    }

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        ArcUsdc.install();
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        ArgusV6AeroLiteTwapReader aero = new ArgusV6AeroLiteTwapReader();
        ArgusV6UniV4SpotReader v4r = new ArgusV6UniV4SpotReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4r));
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        PricePoolSpec[] memory specs = new PricePoolSpec[](2);
        specs[0].factory = AERO_LITE_FACTORY;
        specs[0].pool = EURC_AERO;
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        specs[1].factory = address(PM);
        specs[1].v4Key = PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0)));
        specs[1].minLiquidity = 1;
        reg.setPricePools(EURC, specs, 25); // the R-QR-4 route (Aero Lite TWAP + v4 cross-check, 0.25% band)
        vm.stopPrank();
        router = new ArgusV6FeeRouter(SAFE, PM, BUYBACK, TEAM);
        lineControl = new ArgusV6LineControl(SAFE, address(0));
        factory = new MockTokenFactory(address(this));
        creatorRegistry = new MockCreatorRegistry();
        identity = new MockIdentityClaims(PM);
        executor = new MockLaneExecutor();
        vault = new MockVestingVault();
        trader = new SwapHelper(PM);
    }

    // ================================================================ the launch (the Portal's §5 steps, P1d stand-in)
    function _launch(address quote) internal returns (L memory l) {
        ++n;
        l.quote = quote;
        l.dec = reg.decimals(quote);
        (l.priceUsd,, ) = reg.priceUsd(quote);
        l.token = factory.deploy("Fork", "FRK");
        l.escrow = new ArgusV6Escrow(address(this), PM);
        l.locker = new ArgusV6Locker(address(this), POSM, address(executor));
        TaxHookConfig memory hc = TaxHookConfig({
            poolManager: address(PM),
            portal: address(this),
            escrow: address(l.escrow),
            locker: address(l.locker),
            positionManager: address(POSM),
            router: address(router),
            laneExecutor: address(executor),
            quoteRegistry: address(reg),
            quote: quote,
            buyTaxBps: 300,
            sellTaxBps: 500
        });
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        address at = address(uint160(0x5555000000000000000000000000000000000000) | (uint160(n) << 16) | uint160(0x28EC));
        deployCodeTo("ArgusV6TaxHook.sol:ArgusV6TaxHook", abi.encode(hc), at);
        l.hook = ArgusV6TaxHook(at);
        // §5 step 6: exclusions, then the binds (step 7).
        address[9] memory ex = [
            address(PM),
            address(POSM),
            address(l.escrow),
            address(l.locker),
            address(l.hook),
            address(executor),
            address(vault),
            address(router),
            address(identity)
        ];
        for (uint256 i; i < ex.length; ++i) {
            l.token.exclude(ex[i]);
        }
        l.token.bindHook(address(l.hook), address(l.escrow), address(l.locker), address(vault), address(lineControl));
        EscrowBinding memory b;
        b.token = address(l.token);
        b.quote = quote;
        b.router = address(router);
        b.laneExecutor = address(executor);
        b.creatorRegistry = address(creatorRegistry);
        b.identityClaims = address(identity);
        b.treasuryBps = 3_000;
        b.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        b.minCrankRaw = 1e6;
        l.escrow.bind(b);
        creatorRegistry.setWallet(address(l.token), address(0xC0FFEE));
        l.hook.bindSnipeList(new address[](0));
        // §5 steps 7b, 8: USD-anchored ticks; the pool; the whole supply single-sided to the locker via the POSM.
        l.q0 = quote < address(l.token);
        l.key = PoolKey(
            Currency.wrap(l.q0 ? quote : address(l.token)),
            Currency.wrap(l.q0 ? address(l.token) : quote),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            200,
            IHooks(address(l.hook))
        );
        l.tickStart = _startTick(l);
        l.tickBond = _tickForMcap(BOND_MCAP_USD, l.priceUsd, l.dec, l.q0);
        PM.initialize(l.key, TickMath.getSqrtPriceAtTick(l.tickStart));
        _seed(l);
        l.locker.bindPosition(l.positionId, l.tl, l.tu);
        l.hook.bindBond(l.tickBond); // step 10
        // Step 11: the seed buy (SEED, fully exempt), 1 cent of quote, to dEaD.
        _portalSwap(l, -int256(10 ** l.dec / 100 + 1), l.hook.SEED(), DEAD);
    }

    function _seed(L memory l) internal {
        uint160 s0 = TickMath.getSqrtPriceAtTick(l.tickStart);
        uint256 liq;
        if (!l.q0) {
            (l.tl, l.tu) = (l.tickStart, TickMath.maxUsableTick(200));
            liq = LiquidityAmounts.getLiquidityForAmount0(s0, TickMath.getSqrtPriceAtTick(l.tu), 1e27);
        } else {
            (l.tl, l.tu) = (TickMath.minUsableTick(200), l.tickStart);
            liq = LiquidityAmounts.getLiquidityForAmount1(TickMath.getSqrtPriceAtTick(l.tl), s0, 1e27);
        }
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(address(POSM), 1e27);
        Currency tok = Currency.wrap(address(l.token));
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE), uint8(Actions.SWEEP));
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            l.key, l.tl, l.tu, liq, type(uint128).max, type(uint128).max, address(l.locker), bytes("")
        );
        params[1] = abi.encode(tok, ActionConstants.OPEN_DELTA, false);
        params[2] = abi.encode(tok, address(this));
        l.positionId = POSM.nextTokenId();
        // The Portal is the PositionManager's direct caller: msgSender() == portal, so the gate allows it (R-HOOK-12).
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    function _tickForMcap(uint256 mcapUsd, uint256 priceUsd, uint8 dec, bool q0) internal pure returns (int24) {
        uint256 ratioX128 = FullMath.mulDiv(mcapUsd * 10 ** dec, 1 << 128, 1e27 * priceUsd);
        // forge-lint: disable-next-line(unsafe-typecast)
        int24 t = TickMath.getTickAtSqrtPrice(uint160(Math.sqrt(ratioX128) << 32));
        return q0 ? -t : t;
    }

    function _startTick(L memory l) internal pure returns (int24) {
        int24 t = _tickForMcap(START_MCAP_USD, l.priceUsd, l.dec, l.q0);
        // test arithmetic: the order is intended (it mirrors the code under test).
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 down = (t / 200) * 200;
        if (down > t) down -= 200;
        if (!l.q0) return down == t ? t : down + 200;
        return down;
    }

    // ================================================================ swaps and funds
    function _fund(address quote, address who, uint256 amount) internal {
        if (quote == USDC) ArcUsdc.deal6(who, amount);
        else deal(quote, who, IERC20(quote).balanceOf(who) + amount);
    }

    function _params(L memory l, bool isBuy, int256 amt) internal pure returns (SwapParams memory p) {
        p.zeroForOne = isBuy == l.q0;
        p.amountSpecified = amt;
        p.sqrtPriceLimitX96 = p.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
    }

    function _swap(L memory l, address who, bool isBuy, int256 amt) internal {
        if (isBuy) _fund(l.quote, who, uint256(amt < 0 ? -amt : amt) * 2 + 1e9);
        vm.startPrank(who, who);
        IERC20(l.quote).approve(address(trader), type(uint256).max);
        l.token.approve(address(trader), type(uint256).max);
        trader.swap(l.key, _params(l, isBuy, amt), "", who, who);
        vm.stopPrank();
    }

    function _portalSwap(L memory l, int256 amt, bytes32 tag, address to) internal {
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        _fund(l.quote, address(this), uint256(-amt) + 1e6);
        PM.unlock(abi.encode(l.key, _params(l, true, amt), abi.encode(tag), to));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, SwapParams memory params, bytes memory hookData, address to) =
            abi.decode(data, (PoolKey, SwapParams, bytes, address));
        BalanceDelta d = PM.swap(key, params, hookData);
        _settle(key.currency0, d.amount0(), to);
        _settle(key.currency1, d.amount1(), to);
        return "";
    }

    function _settle(Currency c, int128 amt, address to) internal {
        if (amt < 0) {
            PM.sync(c);
            // forge-lint: disable-next-line(erc20-unchecked-transfer, unsafe-typecast)
            IERC20(Currency.unwrap(c)).transfer(address(PM), uint256(uint128(-amt)));
            PM.settle();
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            PM.take(c, to, uint256(uint128(amt)));
        }
    }

    function _claims(L memory l, address who) internal view returns (uint256) {
        return PM.balanceOf(who, uint256(uint160(l.quote)));
    }

    function _tick(L memory l) internal view returns (int24 t) {
        (, t,,) = PM.getSlot0(l.key.toId());
    }

    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2); // ~0.508 s blocks
    }

    // ================================================================ fee booking, accrual, router split
    /// @notice R-HOOK-3, R-HOOK-6, R-HOOK-9, R-FR-2 on Arc's PoolManager: a public buy and sell book the fee by 6909
    ///         mint (3% buy / 5% sell, exactly `ceil(tax x gross)`); with a holder present the dividend slice (14% of
    ///         the fee) accrues to the holder's ledger; the escrow pushes the treasury lane to the router as a 6909
    ///         transfer; the router redeems and splits 80/20. The pool's LP fee stays 0.
    function test_fork_feeBookingAccrualRouterSplit_EURC() public {
        _feeBookingAccrualRouterSplit(EURC);
    }

    function test_fork_feeBookingAccrualRouterSplit_USDC() public {
        _feeBookingAccrualRouterSplit(USDC);
    }

    function _feeBookingAccrualRouterSplit(address quote) internal {
        L memory l = _launch(quote);
        // The opening buy (OPENING: taxed, surcharge-exempt) makes Alice a holder.
        _portalSwap(l, -int256(200e6), l.hook.OPENING(), ALICE);
        assertGt(l.token.balanceOf(ALICE), 0);
        assertEq(_claims(l, address(l.escrow)), 6e6 - 0.84e6, "opening: 3% booked, the slice reclassified (no holder yet)");
        assertEq(_claims(l, address(router)), 0.84e6);
        _next(10); // past the surcharge window

        uint256 e0 = _claims(l, address(l.escrow));
        uint256 p0 = l.token.pendingOf(ALICE);
        uint256 bobBefore = IERC20(quote).balanceOf(BOB);
        _swap(l, BOB, true, -int256(1_000e6 + 7));
        uint256 paid = bobBefore + (1_000e6 + 7) * 2 + 1e9 - IERC20(quote).balanceOf(BOB);
        assertEq(paid, 1_000e6 + 7, "the trader pays exactly the named gross");
        uint256 fee = (uint256(1_000e6 + 7) * 300 + 9_999) / 10_000;
        assertEq(_claims(l, address(l.escrow)) - e0, fee, "the whole fee to the escrow by 6909 mint (Alice is eligible)");
        assertApproxEqAbs(l.token.pendingOf(ALICE) - p0, fee * 1_400 / 10_000, 1, "the dividend slice accrued");
        assertEq(IERC20(quote).balanceOf(address(l.escrow)), 0, "never `take`n to the escrow");

        // Bob sells half (after cell, 5%).
        e0 = _claims(l, address(l.escrow));
        _swap(l, BOB, false, -int256(l.token.balanceOf(BOB) / 2));
        assertGt(_claims(l, address(l.escrow)), e0);
        (uint256 g0, uint256 g1) = PM.getFeeGrowthGlobals(l.key.toId());
        assertEq(g0 + g1, 0, "LP fee 0 (R-HOOK-1)");

        _routerSplitAndDividends(l);
    }

    /// @dev Treasury lane to the router (6909, no unlock), the router redeems and splits 80/20; Alice claims.
    function _routerSplitAndDividends(L memory l) internal {
        address quote = l.quote;
        uint256 owed = l.escrow.owedTreasury();
        uint256 r0 = _claims(l, address(router));
        l.escrow.pushTreasury();
        uint256 routerClaims = _claims(l, address(router));
        assertEq(routerClaims - r0, owed + l.escrow.dividendSurplusPaid());
        router.redeem(quote);
        assertEq(_claims(l, address(router)), 0);
        uint256 bal = IERC20(quote).balanceOf(address(router));
        assertEq(bal, routerClaims);
        router.distribute(quote);
        assertEq(router.pending(RouterLeg.BUYBACK, quote), bal * 8_000 / 10_000);
        assertEq(router.pending(RouterLeg.TEAM, quote), bal - bal * 8_000 / 10_000);
        // Alice collects her dividends from the escrow (6909 redeemed through the escrow's own unlock).
        vm.prank(ALICE);
        uint256 got = l.escrow.claimDividends();
        assertGt(got, 0);
        assertEq(IERC20(quote).balanceOf(ALICE), got);
    }

    // ================================================================ the surcharge window
    /// @notice R-HOOK-5 on Arc: in second 0 a public buy pays 3% tax + a 96% surcharge (9,900 capped by the tax), all of
    ///         the surcharge to the router; from second 3 the same buy pays only the tax.
    function test_fork_surchargeWindow_EURC() public {
        _surchargeWindow(EURC);
    }

    function test_fork_surchargeWindow_USDC() public {
        _surchargeWindow(USDC);
    }

    function _surchargeWindow(address quote) internal {
        L memory l = _launch(quote);
        vm.roll(vm.getBlockNumber() + 1); // a later block, still second 0 of the launch
        uint256 t0 = vm.getBlockTimestamp();
        uint256 g = 100e6;
        uint256 r0 = _claims(l, address(router));
        uint256 e0 = _claims(l, address(l.escrow));
        assertEq(l.hook.currentSurchargeBps(BOB, true), 9_600);
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        _swap(l, BOB, true, -int256(g));
        uint256 fee = g * 300 / 10_000;
        uint256 sur = g * 9_600 / 10_000;
        assertEq(_claims(l, address(router)) + _claims(l, address(l.escrow)) - r0 - e0, fee + sur);
        assertGe(_claims(l, address(router)) - r0, sur, "the surcharge goes 100% to the router");
        vm.warp(t0 + 3);
        assertEq(l.hook.currentSurchargeBps(BOB, true), 0);
        r0 = _claims(l, address(router));
        e0 = _claims(l, address(l.escrow));
        // casting is safe: test values are bounded by construction.
        // forge-lint: disable-next-line(unsafe-typecast)
        _swap(l, BOB, true, -int256(g));
        assertEq(_claims(l, address(router)) + _claims(l, address(l.escrow)) - r0 - e0, fee, "from second 3: tax only");
    }

    // ================================================================ the bond latch
    /// @notice R-HOOK-7 / R-MCAP-7 / R-QR-7 on Arc, EURC: the bond level is the $45,000 tick at EURC's launch-time price
    ///         (Arc's Aero Lite EURC pool + the v4 cross-check). A pump past it does not bond in its own block; the first
    ///         public swap of the next block confirms against the SHARED bond price - one real TWAP read of the primary
    ///         pool, stored in the registry - and latches with mcap >= $45,000.
    function test_fork_bondLatchAgainstSharedBondPrice_EURC() public {
        L memory l = _launch(EURC);
        _next(10);
        _swap(l, ALICE, true, -int256(30_000e6));
        int24 open = _tick(l);
        assertTrue(l.q0 ? open <= l.tickBond : open >= l.tickBond, "past the bond");
        _swap(l, BOB, true, -int256(1e6));
        assertFalse(l.hook.bonded(), "not in the pump's block");
        (, uint256 upd0) = reg.bondPrice(EURC);
        assertEq(upd0, 0, "no shared price stored yet");
        _next(1);
        vm.expectCall(EURC_AERO, abi.encodeWithSignature("observe(uint32[])"), 1);
        vm.recordLogs();
        _swap(l, BOB, true, -int256(1e6));
        assertTrue(l.hook.bonded(), "latched");
        (uint256 shared, uint256 upd) = reg.bondPrice(EURC);
        assertEq(upd, vm.getBlockNumber(), "confirmed against a fresh shared bond price");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(l.hook) && logs[i].topics[0] == IArgusV6TaxHook.Bonded.selector) {
                (, uint256 mcap, uint256 price) = abi.decode(logs[i].data, (int24, uint256, uint256));
                assertEq(price, shared);
                assertGe(mcap, BOND_MCAP_USD);
                console2.log("EURC bond: mcap USD (1e18), EURC USD price (1e18)", mcap, price);
                found = true;
            }
        }
        assertTrue(found);
    }

    /// @notice R-MCAP-7 on Arc, USDC: the level is fixed at launch and NO oracle is ever read, through the latch.
    function test_fork_bondLatchNoOracle_USDC() public {
        L memory l = _launch(USDC);
        vm.expectCall(address(reg), abi.encodeWithSelector(IArgusV6QuoteRegistry.bondPriceUsd.selector), 0);
        _next(10);
        _swap(l, ALICE, true, -int256(30_000e6));
        _next(1);
        _swap(l, BOB, true, -int256(1e6));
        assertTrue(l.hook.bonded());
    }

    // ================================================================ the gate
    /// @notice R-HOOK-12 / I-17 on Arc's PositionManager: an outsider's mint through the PositionManager is refused
    ///         (`OutsideLiquidity(POSM, outsider)` inside v4's WrappedError); the locker's add (driven by the lane
    ///         executor, `msgSender() == locker`) is allowed and grows the same position.
    function test_fork_gateRefusesOutsideAllowsLocker_EURC() public {
        _gate(EURC);
    }

    function test_fork_gateRefusesOutsideAllowsLocker_USDC() public {
        _gate(USDC);
    }

    function _gate(address quote) internal {
        L memory l = _launch(quote);
        _next(10);
        _swap(l, ALICE, true, -int256(500e6)); // so the price sits inside the locker's range
        _gateOutside(l);
        _gateLocker(l);
    }

    function _gateOutside(L memory l) internal {
        PosmOutsider o = new PosmOutsider();
        _fund(l.quote, address(o), 1_000e6);
        // test arithmetic: the order is intended (it mirrors the code under test).
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 base = (_tick(l) / 200) * 200;
        (int24 otl, int24 otu) = l.q0 ? (base + 400, base + 2_000) : (base - 2_000, base - 400); // quote-only range
        (bool ok, bytes memory ret) = address(o).call(abi.encodeCall(o.mint, (POSM, l.key, l.quote, otl, otu)));
        assertFalse(ok, "outside add refused");
        bytes memory inner = abi.encodeWithSelector(IArgusV6TaxHook.OutsideLiquidity.selector, address(POSM), address(o));
        assertTrue(_contains(ret, inner), "it is the gate's OutsideLiquidity, not an incidental revert");
    }

    /// @dev The locker's own add, via the lane executor (both legs transferred to the locker first, R-LCK-1 v2.11).
    function _gateLocker(L memory l) internal {
        uint128 before = POSM.getPositionLiquidity(l.positionId);
        _fund(l.quote, address(executor), 1_000e6);
        uint256 aliceTokens = l.token.balanceOf(ALICE); // read BEFORE the prank (a call would consume it)
        vm.prank(ALICE);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(address(executor), aliceTokens);
        address c0 = Currency.unwrap(l.key.currency0);
        address c1 = Currency.unwrap(l.key.currency1);
        (uint128 added,,) = executor.addLiquidity(
            l.locker, c0, IERC20(c0).balanceOf(address(executor)), c1, IERC20(c1).balanceOf(address(executor)), 1e10
        );
        assertEq(added, 1e10);
        assertEq(POSM.getPositionLiquidity(l.positionId), before + 1e10, "the same position grew");
    }

    function _contains(bytes memory hay, bytes memory needle) internal pure returns (bool) {
        if (needle.length > hay.length) return false;
        for (uint256 i; i <= hay.length - needle.length; ++i) {
            bool m = true;
            for (uint256 j; j < needle.length; ++j) {
                if (hay[i + j] != needle[j]) {
                    m = false;
                    break;
                }
            }
            if (m) return true;
        }
        return false;
    }
}
