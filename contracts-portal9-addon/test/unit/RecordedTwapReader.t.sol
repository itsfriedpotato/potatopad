// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {IArgusV6QuoteRegistry} from "argus-v6/interfaces/IArgusV6QuoteRegistry.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {ArgusV6V4RecordedTwapReader as Reader} from "../../src/ArgusV6V4RecordedTwapReader.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";
import {MockToken} from "../helpers/AddonMocks.sol";

/// @notice The reader: its spec shape, every refusal, the maths, and the route through the REAL QuoteRegistry.
contract RecordedTwapReaderTest is AddonUnitBase {
    function _readArgs(uint32 window, uint128 minL) internal view returns (PriceRead memory r) {
        (r.pool, r.poolId, r.quoteIsToken0, r.quoteDecimals, r.usdDecimals, r.twapWindow, r.minLiquidity) =
        (address(rec), poolId, address(asset) < address(usdc), 18, 6, window, minL);
    }

    function _ready() internal {
        _addFeed(_tick());
        _feedFor(25, _tick());
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
    }

    /// @dev About $1 per asset for the fixture's ordering.
    function _tick() internal view returns (int24) {
        return address(asset) < address(usdc) ? TICK_ONE_USD : -TICK_ONE_USD;
    }

    // ---------------------------------------------------------------- declarations
    function test_declarations() public view {
        assertEq(reader.venueKind(), bytes32("V4_RECORDED_TWAP"));
        assertEq(reader.KIND(), bytes32("V4_RECORDED_TWAP"));
        assertFalse(reader.currentPriceOnly());
        assertEq(reader.MIN_WINDOW(), 600);
    }

    // ---------------------------------------------------------------- confirm
    function _s(address a, uint32 w) internal view returns (PricePoolSpec memory s) {
        s.factory = address(rec);
        s.pool = a;
        s.twapWindow = w;
        s.minLiquidity = 1;
    }

    function test_confirm_refusesBadSpecs() public {
        _ready();
        address rc = address(rec);
        PricePoolSpec memory s = _s(address(0), WINDOW);
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s); // no asset

        s = _s(address(asset), 599);
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s); // window under the floor

        s = _s(address(asset), WINDOW);
        s.v4Key.currency0 = Currency.wrap(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s);

        s = _s(address(asset), WINDOW);
        s.v4Key.currency1 = Currency.wrap(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s);

        s = _s(address(asset), WINDOW);
        s.v4Key.fee = 1;
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s);

        s = _s(address(asset), WINDOW);
        s.v4Key.tickSpacing = 1;
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s);

        s = _s(address(asset), WINDOW);
        s.v4Key.hooks = IHooks(address(1));
        vm.expectRevert(IArgusV6PriceReader.BadPoolSpec.selector);
        reader.confirm(rc, s);
    }

    function test_confirm_unknownAsset() public {
        _ready();
        PricePoolSpec memory s = _s(address(usdc), WINDOW);
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        reader.confirm(address(rec), s);
    }

    function test_confirm_refusesUntilHistoryCoversWindow() public {
        _addFeed(_tick());
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        _feedFor(19, _tick()); // 570 s
        PricePoolSpec memory s = _s(address(asset), WINDOW);
        vm.expectRevert();
        reader.confirm(address(rec), s);
        _feedFor(1, _tick()); // exactly 600 s
        (address p, bytes32 id, address t0, address t1) = reader.confirm(address(rec), s);
        assertEq(p, address(rec));
        assertEq(id, poolId);
        assertEq(t0, Currency.unwrap(key.currency0));
        assertEq(t1, Currency.unwrap(key.currency1));
    }

    function test_confirm_refusesWithoutBand() public {
        _addFeed(_tick());
        _feedFor(25, _tick());
        PricePoolSpec memory s = _s(address(asset), WINDOW);
        vm.expectRevert(Reader.BandNotSet.selector);
        reader.confirm(address(rec), s);
    }

    function test_confirm_nativeCounter_reportsUsdcInThePoolsOrder() public {
        PoolKey memory k =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(address(asset)), 2500, 50, IHooks(address(0)));
        bytes32 id = PoolId.unwrap(k.toId());
        _setPool(id, 0, 1e6);
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), id, 0, 1e6);
        }
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        (address p, bytes32 got, address t0, address t1) = reader.confirm(address(rec), _s(address(asset), WINDOW));
        assertEq(p, address(rec));
        assertEq(got, id);
        assertEq(t0, address(usdc), "native reported as USDC, in currency0's place");
        assertEq(t1, address(asset));
    }

    // ---------------------------------------------------------------- the route through the real registry
    function test_registry_acceptsTheRoute_snapshotsIt() public {
        _ready();
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 500), 0);
        vm.stopPrank();
        (PricePool[] memory p,) = reg.pricePools(address(asset));
        assertEq(p.length, 1);
        assertEq(p[0].reader, address(reader));
        assertEq(p[0].pool, address(rec));
        assertEq(p[0].poolId, poolId);
        assertEq(p[0].kind, bytes32("V4_RECORDED_TWAP"));
        assertFalse(p[0].currentPriceOnly);
        assertEq(p[0].usdDecimals, 6);
        assertEq(p[0].quoteIsToken0, address(asset) < address(usdc));
        (uint256 price,, bool ok) = reg.priceUsd(address(asset));
        assertTrue(ok);
        assertApproxEqRel(price, 1e18, 0.001e18);
    }

    function test_registry_hookedFeed_passesBecauseKeyIsEmpty() public {
        address hook = address(uint160(0xA000 << 14) | 0x800); // BEFORE_ADD_LIQUIDITY only: no swap callback (C4)
        vm.etch(hook, hex"00");
        PoolKey memory k = _keyFor(address(asset), address(usdc), hook);
        bytes32 id = PoolId.unwrap(k.toId());
        _setPool(id, _tick(), 1e6);
        vm.startPrank(SAFE);
        rec.setNamedHook(hook, true);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        rec.setBand(address(asset), 1, type(uint128).max);
        vm.stopPrank();
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), id, _tick(), 1e6);
        }
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 1), 0);
        vm.stopPrank();
        (,, bool ok) = reg.priceUsd(address(asset));
        assertTrue(ok);
    }

    function test_registry_counterNotAdmittedRefused() public {
        // the counter USDC not admitted as USD on a second registry-less path: the registry's own check (its :585)
        _ready();
        MockToken b = new MockToken("B", 18);
        vm.startPrank(SAFE);
        reg.admitQuote(address(b), QuoteKind.TOKEN, false, 1, 0);
        vm.expectRevert(IArgusV6QuoteRegistry.QuoteNotInPool.selector);
        reg.setPricePools(address(b), _spec(address(rec), address(asset), WINDOW, 1), 0); // asset's feed for quote b
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- read: refusals
    function test_read_windowFloor() public {
        _ready();
        vm.expectRevert(IArgusV6PriceReader.BadWindow.selector);
        reader.read(_readArgs(599, 1));
        reader.read(_readArgs(600, 1));
    }

    function test_read_unknownPool() public {
        _ready();
        PriceRead memory r = _readArgs(WINDOW, 1);
        r.poolId = bytes32(uint256(1));
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        reader.read(r);
    }

    function test_read_noBand_neverPrices() public {
        _addFeed(_tick());
        _feedFor(25, _tick());
        vm.expectRevert(Reader.BandNotSet.selector);
        reader.read(_readArgs(WINDOW, 1));
    }

    function test_read_routeLiquidityFloor_boundary() public {
        _ready();
        vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.LiquidityTooLow.selector, 1e6, 1e6 + 1));
        reader.read(_readArgs(WINDOW, 1e6 + 1));
        reader.read(_readArgs(WINDOW, 1e6));
    }

    /// @dev The route's own floor holds against the window's mean, not only the latest sample: a spiked latest sample.
    function test_read_routeFloor_appliesToTheHarmonicMean_boundary() public {
        _ready();
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, _tick(), 5e6);
        // [1e6 for the whole window; the spike has held for 0 s]: mean 1e6, latest 5e6.
        reader.read(_readArgs(WINDOW, 1e6));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.LiquidityTooLow.selector, 1e6, 1e6 + 1));
        reader.read(_readArgs(WINDOW, 1e6 + 1));
    }

    /// @dev And against the latest sample when the mean is higher: a pool draining now.
    function test_read_routeFloor_appliesToTheLatestSample_boundary() public {
        _ready();
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, _tick(), 5e5);
        reader.read(_readArgs(WINDOW, 5e5));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.LiquidityTooLow.selector, 5e5, 5e5 + 1));
        reader.read(_readArgs(WINDOW, 5e5 + 1));
    }

    function test_read_and_confirm_refuseWhenTheWindowIsThinButTheLatestSampleIsNot() public {
        _ready();
        for (uint256 i; i < 20; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), poolId, _tick(), 500);
        }
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, _tick(), 1e9); // the spike, under the keeper's nose
        assertGe(rec.observation(address(asset), rec.feed(address(asset)).index).liq, FLOOR);
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, 500, FLOOR));
        reader.read(_readArgs(WINDOW, 1));
        PricePoolSpec memory s = _spec(address(rec), address(asset), WINDOW, 1)[0];
        vm.expectRevert(abi.encodeWithSelector(R.WindowLiquidityBelowFloor.selector, 500, FLOOR));
        reader.confirm(address(rec), s);
    }

    function test_read_band_inclusiveEdges() public {
        _ready();
        uint256 p = reader.read(_readArgs(WINDOW, 1));
        // forge-lint: disable-start(unsafe-typecast)
        vm.startPrank(SAFE);
        rec.setBand(address(asset), uint128(p), uint128(p + 1));
        assertEq(reader.read(_readArgs(WINDOW, 1)), p, "lo inclusive");
        rec.setBand(address(asset), uint128(p - 1), uint128(p));
        assertEq(reader.read(_readArgs(WINDOW, 1)), p, "hi inclusive");
        rec.setBand(address(asset), uint128(p + 1), uint128(p + 2));
        vm.expectRevert(abi.encodeWithSelector(Reader.OutsideBand.selector, p, uint128(p + 1), uint128(p + 2)));
        reader.read(_readArgs(WINDOW, 1));
        rec.setBand(address(asset), uint128(p - 2), uint128(p - 1));
        vm.expectRevert(abi.encodeWithSelector(Reader.OutsideBand.selector, p, uint128(p - 2), uint128(p - 1)));
        reader.read(_readArgs(WINDOW, 1));
        vm.stopPrank();
        // forge-lint: disable-end(unsafe-typecast)
    }

    function test_read_passesTheRecordersRefusalsOn() public {
        _ready();
        vm.warp(vm.getBlockTimestamp() + MAX_AGE + 1);
        vm.expectRevert(abi.encodeWithSelector(R.Stale.selector, MAX_AGE + 1, MAX_AGE));
        reader.read(_readArgs(WINDOW, 1));
    }

    function test_read_zeroPriceRefused() public {
        // the smallest representable price truncates to 0 for a tiny-price asset with few decimals
        int24 tick = address(asset) < address(usdc) ? int24(-887_272) : int24(887_272);
        _addFeed(tick);
        _feedFor(25, tick);
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        PriceRead memory r = _readArgs(WINDOW, 1);
        r.quoteDecimals = 0;
        vm.expectRevert(IArgusV6PriceReader.NoPrice.selector);
        reader.read(r);
    }

    // ---------------------------------------------------------------- read: the price
    function test_read_neverTouchesTheLivePool() public {
        _ready();
        uint256 p0 = reader.read(_readArgs(WINDOW, 1));
        _setPool(poolId, 400_000, 1);
        pm.setUnlocked(true);
        assertEq(reader.read(_readArgs(WINDOW, 1)), p0);
    }

    /// @dev The reader against the reference formula: any tick, either side, any decimals the registry admits.
    function testFuzz_read_matchesAReferencePrice(int24 tickSeed, bool assetIsToken0, uint8 dSeed) public {
        int24 tick = int24(bound(tickSeed, -400_000, 400_000));
        uint8 d = uint8(bound(dSeed, 6, 18));
        _addFeed(tick);
        _feedFor(25, tick);
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        uint256 expected = _priceAt(tick, assetIsToken0, d, 6);
        vm.assume(expected != 0 && expected <= type(uint128).max); // a band edge is 128 bits: $3.4e20 per token
        PriceRead memory r = _readArgs(WINDOW, 1);
        (r.quoteIsToken0, r.quoteDecimals) = (assetIsToken0, d);
        assertEq(reader.read(r), expected);
    }

    function _priceAt(int24 tick, bool t0, uint8 d, uint8 usd) internal pure returns (uint256) {
        uint160 s = TickMath.getSqrtPriceAtTick(tick);
        uint256 base = 10 ** (uint256(d) + 18 - usd);
        if (s <= type(uint128).max) {
            uint256 r = uint256(s) * s;
            return t0 ? FullMath.mulDiv(r, base, 1 << 192) : FullMath.mulDiv(1 << 192, base, r);
        }
        uint256 r2 = FullMath.mulDiv(s, s, 1 << 64);
        return t0 ? FullMath.mulDiv(r2, base, 1 << 128) : FullMath.mulDiv(1 << 128, base, r2);
    }

    function test_read_exactAgainstReference() public {
        _ready();
        bool t0 = address(asset) < address(usdc);
        assertEq(reader.read(_readArgs(WINDOW, 1)), _priceAt(_tick(), t0, 18, 6));
    }

    function test_read_usesTheRoutesOrientationAndDecimals() public {
        // Tick 1,000: both orientations stay inside a 128-bit band, and they differ.
        _addFeed(1_000);
        _feedFor(25, 1_000);
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        PriceRead memory r = _readArgs(WINDOW, 1);
        (r.quoteIsToken0, r.quoteDecimals) = (true, 18);
        assertEq(reader.read(r), _priceAt(1_000, true, 18, 6));
        (r.quoteIsToken0, r.quoteDecimals) = (false, 18);
        assertEq(reader.read(r), _priceAt(1_000, false, 18, 6));
        (r.quoteIsToken0, r.quoteDecimals) = (false, 12);
        assertEq(reader.read(r), _priceAt(1_000, false, 12, 6));
    }

    function test_read_usdc_oneDollarAtTheKnownTick() public {
        _ready();
        assertApproxEqRel(reader.read(_readArgs(WINDOW, 1)), 1e18, 0.001e18);
    }

    // ---------------------------------------------------------------- native counter: the 10^12 rescale
    function _nativeFeed(int24 tick) internal returns (bytes32 id) {
        PoolKey memory k =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(address(asset)), 2500, 50, IHooks(address(0)));
        id = PoolId.unwrap(k.toId());
        _setPool(id, tick, 1e6);
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            _poke(address(asset), id, tick, 1e6);
        }
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
    }

    function test_native_oneToOneIsOneDollar() public {
        // native token0 (18 decimals), 18-decimal asset token1, tick 0: 1 raw per raw, 1 native per asset: $1
        bytes32 id = _nativeFeed(0);
        PriceRead memory r = PriceRead(address(rec), id, false, 18, 6, WINDOW, 1); // the registry passes usdDecimals 6
        assertEq(reader.read(r), 1e18, "the rescale: not 1e30");
    }

    function test_native_registryRoute_pricesInUsd() public {
        _nativeFeed(0);
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 1), 0);
        vm.stopPrank();
        (PricePool[] memory p,) = reg.pricePools(address(asset));
        assertFalse(p[0].quoteIsToken0, "native is always currency0");
        assertEq(p[0].usdDecimals, 6);
        (uint256 price,, bool ok) = reg.priceUsd(address(asset));
        assertTrue(ok);
        assertEq(price, 1e18);
    }

    function testFuzz_native_isTheUsdcPriceDividedBy1e12(int24 tickSeed, uint8 dSeed) public pure {
        int24 tick = int24(bound(tickSeed, -300_000, 300_000));
        uint8 d = uint8(bound(dSeed, 6, 18));
        assertEq(_priceAt(tick, false, d, 18), _priceAt(tick, false, d, 6) / 1e12);
    }

    function testFuzz_native_read_equalsReference(int24 tickSeed) public {
        int24 tick = int24(bound(tickSeed, -300_000, 300_000));
        bytes32 id = _nativeFeed(tick);
        assertEq(reader.read(PriceRead(address(rec), id, false, 18, 6, WINDOW, 1)), _priceAt(tick, false, 18, 18));
    }

    // ---------------------------------------------------------------- the fail-closed route
    function test_stale_failsClosedOnBothPaths_writesNothing() public {
        _ready();
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 1), 0);
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + MAX_AGE + 1);
        (,, bool ok) = reg.priceUsd(address(asset));
        assertFalse(ok);
        (, bool bok) = reg.refreshBondPrice(address(asset));
        assertFalse(bok);
        (, uint256 at) = reg.bondPrice(address(asset));
        assertEq(at, 0);
    }
}
