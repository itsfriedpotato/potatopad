// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";
import {ArgusV6QuoteRegistry} from "argus-v6/ArgusV6QuoteRegistry.sol";
import {IArgusV6Portal} from "argus-v6/interfaces/IArgusV6Portal.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6BasketFactory} from "argus-v6/factories/ArgusV6BasketFactory.sol";
import {ArgusV6PriceMath} from "argus-v6/libraries/ArgusV6PriceMath.sol";
import {
    QuoteKind,
    PricePool,
    PricePoolSpec,
    PriceRead,
    LaunchParams,
    LaunchRecord,
    PayoutMode
} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {ArgusV6V4RecordedTwapReader as Reader3} from "../../src/ArgusV6V4RecordedTwapReader.sol";
import {ArgusV6SafePriceFeed as Feed} from "../../src/ArgusV6SafePriceFeed.sol";
import {ArgusV6SafePriceReader as Reader1} from "../../src/ArgusV6SafePriceReader.sol";
import {AddonDeployBase} from "../../script/AddonDeployBase.sol";
import {AddonForkRouter} from "../helpers/AddonForkTools.sol";

interface ILineControlPause {
    function unpause() external;
    function launchesPaused() external view returns (bool);
}

/// @dev The TaxHook's two views the proof reads (its contract type would pull the whole line into this build).
interface ITaxHookViews {
    function bondTickLive() external view returns (int24, uint256);
    function bonded() external view returns (bool);
}

contract ForkUnlockedPoker is IUnlockCallback {
    IPoolManager immutable pm;
    R immutable rec;
    address immutable asset;

    constructor(IPoolManager pm_, R rec_, address asset_) {
        (pm, rec, asset) = (pm_, rec_, asset_);
    }

    function go() external {
        pm.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        rec.pokeChecked(asset, 0, type(uint24).max);
        return "";
    }
}

/// @title Run D2's fork suite: re-proves D1's cases with the PRODUCTION contracts on a deployed line.
/// @notice Same method as D1: plain anvil forked above block 27,050,844 with the line deployed by tools/portal9-rehearsal
///         (node .. check), then this suite forks that anvil's head. The add-on lands at its predicted CREATE2 addresses,
///         and is registered through the real registry by pranking the Safe, as the Safe would after deploy. Skipped
///         unless ADDON_FORK_RPC names that anvil, so `make ci` is unaffected. Feed settings are the proposed defaults
///         (ADDON_CONTRACTS.md): spacing 30 s, maxAge 150 s, minSamples 10, window 600 s.
contract AddonForkTest is Test, AddonDeployBase {
    using StateLibrary for IPoolManager;

    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address constant KEEPER = address(0x4EE9E4);
    address constant TRADER = address(0x7EADE4);
    address constant CREATOR = address(0xC4EA7004);
    address constant ATTACKER = address(0xBAD);
    address constant H_EURC = 0x7B79FD67C7bBc938340F0769bF8a64Ab9B43E1D5;
    bytes32 constant KIND3 = "V4_RECORDED_TWAP";
    bytes32 constant KIND1 = "SAFE_SET_PRICE";
    uint32 constant WINDOW = 600;
    uint32 constant SPACING = 30;
    uint32 constant MAX_AGE = 150;
    uint32 constant MIN_SAMPLES = 10;
    uint16 constant TIGHT_BPS = 3_000; // +/- 30%: the Argus-token band (design §8)
    uint16 constant WIDE_BPS = 5_000; // +/- 50%: the real-asset band

    // Real hooks and pools, read from Initialize logs on the fork (ADDON_CONTRACTS.md).
    address constant P8_HOOK = 0xc3d66C7099FC9F12Fdb918950A97a6F45c1920Cc; // bits 0x20CC; portal() = Portal 8
    address constant P7_HOOK = 0xfdA9f51656633D93055047c3cF91e43E5E572044; // bits 0x2044; portal() = Portal 7
    address constant PLAIN_HOOK = 0xBB4938C7A7091889DEc5e6eAD7b65C8Fc00560c0; // bits 0x20C0: no return-delta flag
    address constant PLAIN_HOOK_TOKEN = 0x9AD2EB50fFe065dDcB16737E9F20d0c236d05A27;
    address constant NATIVE_POOL_TOKEN = 0x3F675e9E318eE1aa75BeE5E306B2EEb4BA02D777; // VOLITION; hookless, native

    address safe;
    ArgusV6QuoteRegistry reg;
    IArgusV6Portal portal;
    address lineControl;
    address hookFactory;
    ArgusV6BasketFactory basketFactory;
    AddonForkRouter router;
    R rec;
    Reader3 reader3;
    Feed feed;
    Reader1 reader1;
    uint256 nonce;
    bool live;
    address[] fed; // assets the keeper feeds each round

    PoolKey wethKey;
    address q; // a Portal 9 launch token used as a quote: its own hooked pool against USDC
    PoolKey qKey;

    function setUp() public {
        string memory rpc = vm.envOr("ADDON_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        live = true;
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 5042);
        string memory j =
            vm.readFile(vm.envOr("ADDON_ADDRESSES", string("../docs/portal9/addon/D1-fork-addresses.json")));
        safe = vm.parseJsonAddress(j, ".safe");
        reg = ArgusV6QuoteRegistry(vm.parseJsonAddress(j, ".QuoteRegistry"));
        portal = IArgusV6Portal(vm.parseJsonAddress(j, ".Portal"));
        lineControl = vm.parseJsonAddress(j, ".LineControl");
        hookFactory = vm.parseJsonAddress(j, ".HookFactory");
        basketFactory = ArgusV6BasketFactory(vm.parseJsonAddress(j, ".BasketFactory"));
        assertEq(reg.safe(), safe, "the deployed registry's Safe");
        router = new AddonForkRouter(PM);

        // the add-on at its predicted CREATE2 addresses, through the script's own path
        AddonConfig memory c = _loadConfig();
        Item[] memory its = _items(c);
        _checkAgainstLine(c, its);
        _deployAll(its);
        _checkDeployed(c, its);
        rec = R(its[0].predicted);
        reader3 = Reader3(its[1].predicted);
        feed = Feed(its[2].predicted);
        reader1 = Reader1(its[3].predicted);
        vm.startPrank(safe);
        reg.setPriceReader(KIND3, address(reader3));
        reg.setPriceVenue(address(rec), KIND3, true);
        reg.setPriceReader(KIND1, address(reader1));
        reg.setPriceVenue(address(feed), KIND1, true);
        rec.setKeeper(KEEPER, true);
        vm.stopPrank();
        assertTrue(reg.isPriceReader(address(reader3)), "reserved line-wide");
        assertTrue(reg.isPriceReader(address(reader1)), "reserved line-wide");
        wethKey = PoolKey(Currency.wrap(WETH), Currency.wrap(USDC), 2500, 25, IHooks(address(0)));
    }

    modifier onlyLive() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    // ================================================================ (a) hookless v4 USDC pool, only pool, M3
    function test_D2_a_hooklessPool_onlyPool() public onlyLive {
        _routeWeth();
        (PricePool[] memory pw,) = reg.pricePools(WETH);
        assertEq(pw.length, 1);
        assertFalse(pw[0].currentPriceOnly, "primary: not current-price-only");
        assertEq(pw[0].pool, address(rec));
        assertEq(pw[0].poolId, PoolId.unwrap(wethKey.toId()));
        assertEq(pw[0].kind, KIND3);
        _report("a WETH/USDC hookless v4, only pool, M3", WETH);
        (uint256 p,, bool ok) = reg.priceUsd(WETH);
        assertTrue(ok);
        assertGt(p, 100e18);
        assertLt(p, 100_000e18);
    }

    // ================================================================ (b) a launch token's own hooked pool, tight band
    function test_D2_b_launchTokensOwnHookedPool_tightBand() public onlyLive {
        _routeQ(TIGHT_BPS);
        (PricePool[] memory pq,) = reg.pricePools(q);
        assertEq(pq[0].pool, address(rec));
        assertEq(pq[0].poolId, portal.launches(q).poolId);
        assertTrue(address(rec.keyOf(q).hooks) != address(0), "the feed's key carries Portal 9's TaxHook");
        assertEq(address(rec.keyOf(q).hooks), portal.launches(q).hook, "verified from the Portal");
        assertFalse(rec.isNamedHook(address(qKey.hooks)), "accepted as the launch's own hook, not by name");
        _report("b Q/USDC hooked Portal 9 pool, only pool, M3 +/-30%", q);
    }

    // ================================================================ (c) a basket with a recorded constituent
    function test_D2_c_basketWithRecordedConstituents() public onlyLive {
        _routeWeth();
        _routeQ(TIGHT_BPS);
        address b = _basket3(EURC, WETH, q);
        (uint256 pb,, bool okb) = reg.priceUsd(b);
        assertTrue(okb, "the basket prices with recorded constituents");
        emit log_named_decimal_uint("c basket [EURC, WETH, Q] priceUsd", pb, 18);
        _report("c basket [EURC (v3), WETH (M3), Q (M3)]", b);
    }

    /// @dev The brief's gas case: a three-token basket holding exactly one recorded quote, the others on the line's own
    ///      v3 routes.
    function test_D2_c_basketWithOneRecordedConstituent_gas() public onlyLive {
        _routeQ(TIGHT_BPS);
        (,, bool okA) = reg.priceUsd(ARGUS);
        (,, bool okE) = reg.priceUsd(EURC);
        assertTrue(okA && okE, "bundle 1's v3 routes price at the fork");
        address b = _basket3(EURC, ARGUS, q);
        _report("c basket [EURC (v3), ARGUS (v3), Q (M3)]", b);
    }

    // ================================================================ (d) a launch on a recorded quote: refresh and latch
    function test_D2_d_launchOnRecordedQuote_refresh_latch() public onlyLive {
        _routeQ(TIGHT_BPS);
        address l = _launchOnQ();
        LaunchRecord memory r = portal.launches(l);
        ITaxHookViews hk = ITaxHookViews(r.hook);
        (int24 lvl0, uint256 at0) = hk.bondTickLive();
        assertEq(lvl0, r.tickBond, "bound at launch");
        // the keeper's bond refresh of the shared price (R-QR-7) through the add-on
        _next(2 * SPACING);
        _pokeAll();
        _coolAll(q);
        uint256 g1 = gasleft();
        (uint256 bp, bool bok) = reg.refreshBondPrice(q);
        emit log_named_uint("d refreshBondPrice(Q) gas (cold)", g1 - gasleft());
        assertTrue(bok, "the bond path prices Q");
        emit log_named_uint("d shared bond price of Q", bp);
        // a public swap after the far interval refreshes the launch's bond level through the hook
        PoolKey memory lk = _keyOf(l, r);
        _next(10);
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 1000);
        _sampleFor(660, false); // 1,320 blocks: past the far refresh interval (1,200), samples kept fresh
        vm.recordLogs();
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 1000);
        (int24 lvl1, uint256 at1) = hk.bondTickLive();
        assertGt(at1, at0, "the hook refreshed its bond level on a public swap");
        assertTrue(_saw(keccak256("BondLevelUpdated(int24,uint256)")), "BondLevelUpdated");
        emit log_named_int("d bond level after the in-swap refresh", lvl1);
        // a buy past the level, then the next block's public swap latches (block-opening tick at or past it)
        int24 past = r.tokenIsToken0 ? lvl1 - 400 : lvl1 + 400;
        for (uint256 i; i < 6; ++i) {
            _swapTo(lk, TRADER, q, past);
            _next(1);
        }
        _next(2 * SPACING);
        _pokeAll();
        vm.recordLogs();
        _swapIn(lk, TRADER, q, 1e18);
        assertTrue(hk.bonded(), "a public swap latched bonded on the add-on's price");
        assertTrue(_saw(keccak256("Bonded(bytes32,int24,uint256,uint256)")), "Bonded");
    }

    // ================================================================ (e) staleness and out-of-band
    function test_D2_e_staleness_refusesCleanly_existingLaunchesUnaffected() public onlyLive {
        _routeQ(TIGHT_BPS);
        address basket = _basket3(EURC, ARGUS, q);
        address l = _launchOnQ();
        LaunchRecord memory r = portal.launches(l);
        (int24 lvlBefore, uint256 atBefore) = ITaxHookViews(r.hook).bondTickLive();
        // no samples for MAX_AGE + 1 seconds: the reader refuses (Stale)
        _next(2 * (MAX_AGE + 1) + 2);
        (PricePool[] memory pp,) = reg.pricePools(q);
        PriceRead memory rd = _readOf(q, pp[0]);
        vm.expectRevert(abi.encodeWithSelector(R.Stale.selector, MAX_AGE + 2, MAX_AGE)); // 304 blocks: 152 s
        reader3.read(rd);
        _assertCantPrice(q, basket);
        _assertExistingLaunchTrades(l, r, lvlBefore, atBefore);
        // recovery: samples resume; the read refuses until minSamples fall in the window, then prices again
        _next(2 * SPACING);
        _pokeAll();
        vm.expectRevert(abi.encodeWithSelector(R.TooFewSamples.selector, uint32(1), MIN_SAMPLES));
        reader3.read(rd);
        _sampleFor(660, false);
        (,, bool ok) = reg.priceUsd(q);
        assertTrue(ok, "recovered after a full window of samples");
    }

    function test_D2_e_outOfBand_refusesCleanly_existingLaunchesUnaffected() public onlyLive {
        _routeQ(TIGHT_BPS);
        address basket = _basket3(EURC, ARGUS, q);
        address l = _launchOnQ();
        LaunchRecord memory r = portal.launches(l);
        (int24 lvlBefore, uint256 atBefore) = ITaxHookViews(r.hook).bondTickLive();
        (uint256 p0,, bool ok0) = reg.priceUsd(q);
        assertTrue(ok0);
        // a band that excludes the price: the same "can't price"
        _setBandUnsafe(q, p0 * 2, p0 * 3);
        (PricePool[] memory pp,) = reg.pricePools(q);
        PriceRead memory rd = _readOf(q, pp[0]);
        vm.expectRevert();
        reader3.read(rd);
        _assertCantPrice(q, basket);
        // `_assertExistingLaunchTrades` moves far in time, so keep the feed fresh: only the band refuses
        _next(2 * SPACING);
        _pokeAll();
        _assertExistingLaunchTrades(l, r, lvlBefore, atBefore);
        // the band back around the price: it prices again, with no other Safe step
        _sampleFor(660, false);
        (int24 mean,,,,,) = rec.consult(q, WINDOW);
        _bandAroundTick(q, mean, TIGHT_BPS);
        (,, bool ok) = reg.priceUsd(q);
        assertTrue(ok, "inside the band again");
    }

    /// @dev The market itself leaves the band: a real push on Q's own pool, sampled honestly, and the read refuses.
    function test_D2_e_realPush_beyondTheBand_failsClosed() public onlyLive {
        _routeQ(TIGHT_BPS);
        (uint256 p0,,) = reg.priceUsd(q);
        emit log_named_decimal_uint("e Q price before the push", p0, 18);
        LaunchRecord memory rq = portal.launches(q);
        (, int24 t,,) = PM.getSlot0(PoolId.wrap(rq.poolId));
        int24 target = rq.tokenIsToken0 ? t + 12_000 : t - 12_000; // ~3.3x
        _fund(ATTACKER);
        for (uint256 i; i < 6; ++i) {
            _swapTo(qKey, ATTACKER, USDC, target);
            _next(1);
        }
        _sampleFor(690, false);
        (int24 mean,,,,,) = rec.consult(q, WINDOW);
        uint256 raw = _priceFromTick(q, mean);
        emit log_named_decimal_uint("e the mean, unbanded", raw, 18);
        assertGt(raw, p0 * 13 / 10, "the mean left the band");
        (PricePool[] memory pp,) = reg.pricePools(q);
        R.Feed memory f = rec.feed(q);
        PriceRead memory rd = _readOf(q, pp[0]);
        vm.expectRevert(abi.encodeWithSelector(Reader3.OutsideBand.selector, raw, f.bandLo, f.bandHi));
        reader3.read(rd);
        (,, bool ok) = reg.priceUsd(q);
        assertFalse(ok, "out of band: can't price, instead of a wrong price");
    }

    // ================================================================ (f) M1, then M3, with setPricePools (both ways)
    function test_D2_f_M1_thenSwitchToM3_withSetPricePools_andBack() public onlyLive {
        _unpauseIfPaused();
        q = _launch(USDC, "Addon Quote", "AQT");
        LaunchRecord memory rq = portal.launches(q);
        qKey = _keyOf(q, rq);
        _market(rq);
        vm.startPrank(safe);
        feed.setPrice(q, 0.0003e18, uint64(vm.getBlockTimestamp() + 1 days), false);
        reg.admitQuote(q, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(q, _specM1(q), 0);
        vm.stopPrank();
        (PricePool[] memory p1,) = reg.pricePools(q);
        assertEq(p1[0].kind, KIND1);
        assertEq(p1[0].pool, address(feed));
        assertEq(p1[0].poolId, bytes32(uint256(uint160(q))));
        (uint256 pm1,, bool ok1) = reg.priceUsd(q);
        assertTrue(ok1);
        assertEq(pm1, 0.0003e18, "M1: exactly the Safe's price");
        _report("f Q under M1", q);
        vm.prank(safe);
        reg.setMinCrankRaw(q, 1e36 / pm1 + 1);
        (bytes32 hashM1,,,, uint256 used1) = portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        assertEq(used1, pm1, "the Portal's terms read the Safe's price");
        address l = _launchOnQuote(q, "On M1", "ONM1");
        (uint256 bp1, bool bok1) = reg.refreshBondPrice(q);
        assertTrue(bok1);
        assertEq(bp1, pm1);

        // Start recording. The feed runs alongside M1 for a window, with M1 still the route.
        uint128 lf = _floor(rq.poolId);
        vm.prank(safe);
        rec.addFeed(qKey, q, SPACING, MAX_AGE, MIN_SAMPLES, lf);
        fed.push(q);
        // confirm refuses until the feed covers the window and has a band
        vm.prank(safe);
        vm.expectRevert();
        reg.setPricePools(q, _specM3(q, WINDOW, 1), 0);
        _sampleFor(660, false);
        (int24 mean,,,,,) = rec.consult(q, WINDOW);
        _bandAroundTick(q, mean, TIGHT_BPS);

        // The switch.
        vm.prank(safe);
        reg.setPricePools(q, _specM3(q, WINDOW, 1), 0);
        (PricePool[] memory p3,) = reg.pricePools(q);
        assertEq(p3[0].kind, KIND3);
        assertEq(p3[0].pool, address(rec));
        assertEq(p3[0].reader, address(reader3));
        (, uint256 at) = reg.bondPrice(q);
        assertEq(at, 0, "re-pointing cleared the shared bond price");
        (uint256 pm3,, bool ok3) = reg.priceUsd(q);
        assertTrue(ok3, "M3 prices");
        assertEq(pm3, _priceFromTick(q, mean), "and from the recorder");
        assertTrue(pm3 != pm1);
        _report("f Q switched to M3", q);
        (bytes32 hashM3,,,,) = portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        assertTrue(hashM3 != hashM1, "re-pointing changes the terms hash");
        // the launch made under M1 keeps trading, and its hook now reads the recorded price
        _sampleFor(660, false);
        LaunchRecord memory rl = portal.launches(l);
        PoolKey memory lk = _keyOf(l, rl);
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 1000);
        (uint256 bp3, bool bok3) = reg.refreshBondPrice(q);
        assertTrue(bok3);
        assertTrue(bp3 != bp1, "the bond path reads the recorded price");
        // While M3 is the route the feed can't be removed.
        vm.prank(safe);
        vm.expectRevert(abi.encodeWithSelector(R.RouteUsesFeed.selector, q));
        rec.removeFeed(q);
        // And back: the Safe can always return to M1 (design: a thin pool's stopgap), which frees the feed.
        vm.startPrank(safe);
        feed.setPrice(q, pm3, uint64(vm.getBlockTimestamp() + 1 days), false);
        reg.setPricePools(q, _specM1(q), 0);
        rec.removeFeed(q);
        vm.stopPrank();
        (uint256 back,, bool okb) = reg.priceUsd(q);
        assertTrue(okb);
        assertEq(back, pm3);
        // M1's expiry fails closed, too
        vm.warp(vm.getBlockTimestamp() + 1 days + 1);
        vm.roll(vm.getBlockNumber() + 3_000);
        (,, bool oke) = reg.priceUsd(q);
        assertFalse(oke, "M1 expired: can't price");
        (, bool bke) = reg.refreshBondPrice(q);
        assertFalse(bke);
        vm.expectRevert(IArgusV6Portal.PriceUnavailable.selector);
        portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
    }

    // ================================================================ (g) a native-USDC-counter pool
    function test_D2_g_nativeCounterPool_realPool() public onlyLive {
        PoolKey memory k =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(NATIVE_POOL_TOKEN), 2500, 50, IHooks(address(0)));
        bytes32 id = PoolId.unwrap(k.toId());
        (uint160 s0, int24 t0,,) = PM.getSlot0(PoolId.wrap(id));
        assertGt(s0, 0, "the real launchpad pool exists");
        emit log_named_int("g the real pool's tick", t0);
        // The real pool holds no in-range liquidity at this block (design §4: mostly dust). Add test liquidity around
        // its own price, so a floor of 1 passes; the pool, its key and its price are the chain's.
        _addLiquidity(k, t0, 1e18);
        vm.prank(safe);
        rec.addFeed(k, NATIVE_POOL_TOKEN, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        assertTrue(rec.feed(NATIVE_POOL_TOKEN).nativeCounter);
        fed.push(NATIVE_POOL_TOKEN);
        _sampleFor(660, false);
        (int24 mean,,,,, bool nat) = rec.consult(NATIVE_POOL_TOKEN, WINDOW);
        assertTrue(nat);
        assertEq(mean, t0, "the price did not move");
        // USD per token: native per token at 18 / 18 decimals. By hand: 1 / 1.0001^tick. No 10^12 factor left over.
        uint160 sm = TickMath.getSqrtPriceAtTick(mean);
        uint256 expected = FullMath.mulDiv(1 << 192, 1e18, uint256(sm) * sm);
        // forge-lint: disable-next-line(unsafe-typecast) -- a price far below 2^127
        vm.prank(safe);
        rec.setBand(NATIVE_POOL_TOKEN, uint128(expected / 2), uint128(expected * 2));
        vm.startPrank(safe);
        reg.admitQuote(NATIVE_POOL_TOKEN, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(NATIVE_POOL_TOKEN, _specM3(NATIVE_POOL_TOKEN, WINDOW, 1), 0);
        vm.stopPrank();
        (PricePool[] memory p,) = reg.pricePools(NATIVE_POOL_TOKEN);
        assertFalse(p[0].quoteIsToken0, "native is currency0, and the asset currency1");
        assertEq(p[0].usdDecimals, 6, "the registry thinks of USDC");
        (uint256 price,, bool ok) = reg.priceUsd(NATIVE_POOL_TOKEN);
        assertTrue(ok);
        assertEq(price, expected, "the 10^12 rescale");
        emit log_named_decimal_uint("g the native-counter token's USD price", price, 18);
        _report("g native-USDC-counter hookless pool, M3", NATIVE_POOL_TOKEN);
    }

    // ================================================================ (i) run D2b: a liquidity spike on a real pool
    /// @dev The real WETH/USDC hookless pool. The floor is set well above what the pool holds, so it reads as thin. Real
    ///      liquidity is added just before one keeper sample and removed just after it, on the real PoolManager. D2's
    ///      latest-sample floor passed this; the window's harmonic mean refuses it. Depth that stays is then accepted.
    function test_D2b_i_liquiditySpike_realHooklessPool_refused() public onlyLive {
        _routeWeth();
        bytes32 id = PoolId.unwrap(wethKey.toId());
        uint128 thin = PM.getLiquidity(PoolId.wrap(id));
        assertGt(thin, 0, "the real pool holds liquidity at this block");
        emit log_named_uint("i the real pool's in-range liquidity", thin);
        (uint256 before,, bool ok) = reg.priceUsd(WETH);
        assertTrue(ok, "priced before the floor is raised");
        uint128 floorL = thin * 4;
        uint128 spike = thin * 100;
        vm.prank(safe);
        rec.setFeedParams(WETH, SPACING, MAX_AGE, MIN_SAMPLES, floorL);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, thin, floorL));
        rec.consult(WETH, WINDOW);

        // The attack: in, sample, out, within one block.
        _next(2 * SPACING);
        (, int24 t,,) = PM.getSlot0(PoolId.wrap(id));
        _addLiquidity(wethKey, t, int256(uint256(spike)));
        assertEq(PM.getLiquidity(PoolId.wrap(id)), thin + spike, "the spike reached the real pool");
        _pokeAll();
        _addLiquidity(wethKey, t, -int256(uint256(spike)));
        assertEq(PM.getLiquidity(PoolId.wrap(id)), thin, "and left it");

        R.Observation memory latest = rec.observation(WETH, rec.feed(WETH).index);
        assertEq(latest.liq, thin + spike, "the keeper sampled the spike");
        assertGe(latest.liq, floorL, "the latest sample passes: D2's check would have priced this");
        (bool passed, bytes memory e) = address(rec).staticcall(abi.encodeCall(rec.consult, (WETH, WINDOW)));
        assertFalse(passed, "consult refuses");
        assertEq(bytes4(e), R.WindowLiquidityBelowFloor.selector, "for the window's mean");
        (,, ok) = reg.priceUsd(WETH);
        assertFalse(ok, "the registry leaves it out");

        // The spike's sample held for one interval, and the keeper's next sample sees the thin pool.
        _sampleFor(30, false);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, thin, floorL));
        rec.consult(WETH, WINDOW);

        // Real depth, kept for a full window, prices again at the unmoved tick.
        _addLiquidity(wethKey, t, int256(uint256(spike)));
        _sampleFor(660, false);
        (, uint128 h, uint128 l,,,) = rec.consult(WETH, WINDOW);
        assertEq(l, thin + spike);
        assertEq(h, thin + spike, "steady depth: the mean is that depth");
        uint256 after_;
        (after_,, ok) = reg.priceUsd(WETH);
        assertTrue(ok, "priced again");
        assertGt(after_, before / 2);
        assertLt(after_, before * 2);
        emit log_named_decimal_uint("i priced again once the depth stayed", after_, 18);
    }

    // ================================================================ (h) a Safe-named hook, and a return-delta one
    function test_D2_h_namedHook_acceptedAndPriced_returnDeltaRefused() public onlyLive {
        // Real hooks. The Portal 8 and Portal 7 launches' own: both refused, the family the design hoped to name.
        vm.startPrank(safe);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, P8_HOOK));
        rec.setNamedHook(P8_HOOK, true);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, P7_HOOK));
        rec.setNamedHook(P7_HOOK, true);
        vm.stopPrank();
        assertEq(uint160(P8_HOOK) & 0x3FFF, 0x20CC);
        assertEq(uint160(P7_HOOK) & 0x3FFF, 0x2044);

        // A real hook with no return-delta flag (bits 0x20C0; its issuer is not identified, a mechanism test only).
        PoolKey memory k =
            PoolKey(Currency.wrap(USDC), Currency.wrap(PLAIN_HOOK_TOKEN), 10_000, 200, IHooks(PLAIN_HOOK));
        (uint160 s0, int24 t0,,) = PM.getSlot0(k.toId());
        assertGt(s0, 0, "the real pool exists");
        vm.prank(safe);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, PLAIN_HOOK));
        rec.addFeed(k, PLAIN_HOOK_TOKEN, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        vm.startPrank(safe);
        rec.setNamedHook(PLAIN_HOOK, true);
        rec.addFeed(k, PLAIN_HOOK_TOKEN, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        vm.stopPrank();
        fed.push(PLAIN_HOOK_TOKEN);
        assertFalse(rec.feed(PLAIN_HOOK_TOKEN).nativeCounter);
        // The pool's in-range liquidity is 0 at this block: the floor refuses cleanly, as it would for a drained pool.
        _sampleFor(660, false);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, uint128(0), uint128(1)));
        rec.consult(PLAIN_HOOK_TOKEN, WINDOW);
        // Test liquidity at the pool's own price: it records and prices through the registry.
        _addLiquidity(k, t0, 1e12);
        _sampleFor(660, false);
        (int24 mean,,,,,) = rec.consult(PLAIN_HOOK_TOKEN, WINDOW);
        assertEq(mean, t0);
        uint256 p = _priceFromTickRaw(mean, false, 6, 6);
        // forge-lint: disable-next-line(unsafe-typecast) -- a price far below 2^127
        vm.prank(safe);
        rec.setBand(PLAIN_HOOK_TOKEN, uint128(p / 2), uint128(p * 2));
        vm.startPrank(safe);
        reg.admitQuote(PLAIN_HOOK_TOKEN, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(PLAIN_HOOK_TOKEN, _specM3(PLAIN_HOOK_TOKEN, WINDOW, 1), 0);
        vm.stopPrank();
        (uint256 got,, bool ok) = reg.priceUsd(PLAIN_HOOK_TOKEN);
        assertTrue(ok, "priced from a Safe-named hook's pool");
        assertEq(got, p);
    }

    // ================================================================ D1's manipulation checks, on the production contracts
    function test_D2_noSampleInsideAnUnlock_onTheRealPoolManager() public onlyLive {
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        ForkUnlockedPoker up = new ForkUnlockedPoker(PM, rec, WETH);
        vm.prank(safe);
        rec.setKeeper(address(up), true);
        _next(2 * SPACING);
        vm.expectRevert(R.PoolManagerUnlocked.selector);
        up.go();
    }

    function test_D2_keeperOnly_noPermissionlessPath_checkedPokeRefusesASandwich() public onlyLive {
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        _next(2 * SPACING);
        (, int24 t,,) = PM.getSlot0(wethKey.toId());
        vm.prank(ATTACKER);
        vm.expectRevert(R.NotKeeper.selector);
        rec.pokeChecked(WETH, t, 0);
        _fund(ATTACKER);
        _swapTo(wethKey, ATTACKER, USDC, t + 200);
        (, int24 moved,,) = PM.getSlot0(wethKey.toId());
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.TickMoved.selector, moved, t, uint24(20)));
        rec.pokeChecked(WETH, t, 20);
    }

    function test_D2_keeperGas_receipts() public onlyLive {
        vm.prank(safe);
        uint256 g = gasleft();
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES, 1);
        emit log_named_uint("keeper: addFeed gas", g - gasleft());
        _next(2 * SPACING);
        (, int24 t,,) = PM.getSlot0(wethKey.toId());
        vm.cool(address(rec));
        vm.cool(address(PM));
        vm.prank(KEEPER);
        g = gasleft();
        assertTrue(rec.pokeChecked(WETH, t, 0));
        emit log_named_uint("keeper: a storing pokeChecked (fresh slot)", g - gasleft());
        vm.cool(address(rec));
        vm.cool(address(PM));
        vm.prank(KEEPER);
        g = gasleft();
        assertFalse(rec.pokeChecked(WETH, t, 0));
        emit log_named_uint("keeper: a poke inside minSpacing (no store)", g - gasleft());
    }

    // ================================================================ setups
    function _routeWeth() internal {
        uint128 lf = _floor(PoolId.unwrap(wethKey.toId()));
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES, lf);
        fed.push(WETH);
        _sampleFor(660, true);
        (int24 mean,,,,,) = rec.consult(WETH, WINDOW);
        _bandAroundTick(WETH, mean, WIDE_BPS);
        vm.startPrank(safe);
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 0.0005e18, 0);
        reg.setPricePools(WETH, _specM3(WETH, WINDOW, lf), 0);
        vm.stopPrank();
    }

    /// @dev Launches Q on USDC, gives it a market, records it for a window and routes it.
    function _routeQ(uint16 bandBps) internal {
        _unpauseIfPaused();
        q = _launch(USDC, "Addon Quote", "AQT");
        LaunchRecord memory rq = portal.launches(q);
        qKey = _keyOf(q, rq);
        assertEq(PoolId.unwrap(qKey.toId()), rq.poolId, "the hooked key");
        _market(rq);
        uint128 lf = _floor(rq.poolId);
        vm.prank(safe);
        rec.addFeed(qKey, q, SPACING, MAX_AGE, MIN_SAMPLES, lf);
        fed.push(q);
        _sampleFor(660, false);
        (int24 mean,,,,,) = rec.consult(q, WINDOW);
        _bandAroundTick(q, mean, bandBps);
        vm.startPrank(safe);
        reg.admitQuote(q, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(q, _specM3(q, WINDOW, lf), 0);
        vm.stopPrank();
        (uint256 pq,, bool okq) = reg.priceUsd(q);
        assertTrue(okq, "Q prices from its own hooked pool's recorded history");
        vm.prank(safe); // minCrankRaw = $1 of Q, as for every admitted quote
        reg.setMinCrankRaw(q, 1e36 / pq + 1);
    }

    /// @dev A market: TRADER buys Q to about 100x its start, in several blocks.
    function _market(LaunchRecord memory rq) internal {
        _next(10); // past the hook's snipe window
        _fund(TRADER);
        int24 target = rq.tokenIsToken0 ? rq.tickStart + 46_054 : rq.tickStart - 46_054;
        for (uint256 i; i < 8; ++i) {
            _swapTo(qKey, TRADER, USDC, target);
            _next(1);
        }
    }

    function _launchOnQ() internal returns (address l) {
        (,,,, uint256 priceUsed) = portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        (uint256 pq,, bool ok) = reg.priceUsd(q);
        assertTrue(ok);
        assertEq(priceUsed, pq, "the Portal's terms read the add-on's price");
        l = _launchOnQuote(q, "On Addon Quote", "ONAQ");
        assertEq(portal.launches(l).quote, q);
    }

    function _launchOnQuote(address quote, string memory name, string memory sym) internal returns (address) {
        _swapIn(qKey, TRADER, USDC, 200e6); // a little more Q for the creator's seed: not a push out of the band
        _next(2 * SPACING);
        _pokeAll();
        return _launch(quote, name, sym);
    }

    function _specM3(address a, uint32 w, uint128 minL) internal view returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](1);
        s[0].factory = address(rec);
        s[0].pool = a;
        s[0].twapWindow = w;
        s[0].minLiquidity = minL == 0 ? 1 : minL;
    }

    function _specM1(address a) internal view returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](1);
        s[0].factory = address(feed);
        s[0].pool = a;
        s[0].minLiquidity = 1;
    }

    /// @dev A floor at 25% of the pool's liquidity now (D1's setting), at least 1.
    function _floor(bytes32 id) internal view returns (uint128 f) {
        f = PM.getLiquidity(PoolId.wrap(id)) / 4;
        if (f == 0) f = 1;
    }

    function _priceFromTickRaw(int24 tick, bool t0, uint8 d, uint8 usd) internal pure returns (uint256) {
        return ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(tick), t0, d, usd);
    }

    function _priceFromTick(address a, int24 tick) internal view returns (uint256) {
        return _priceFromTickRaw(tick, a == Currency.unwrap(rec.keyOf(a).currency0), 18, 6);
    }

    function _setBandUnsafe(address a, uint256 lo, uint256 hi) internal {
        // forge-lint: disable-next-line(unsafe-typecast) -- test prices are far below 2^127
        vm.prank(safe);
        rec.setBand(a, uint128(lo), uint128(hi));
    }

    function _bandAroundTick(address a, int24 mean, uint16 bps) internal {
        uint256 p = _priceFromTick(a, mean);
        _setBandUnsafe(a, p * (10_000 - bps) / 10_000, p * (10_000 + bps) / 10_000);
    }

    // ================================================================ checks
    function _readOf(address quote, PricePool memory p) internal view returns (PriceRead memory) {
        return
            PriceRead(
                p.pool, p.poolId, p.quoteIsToken0, reg.decimals(quote), p.usdDecimals, p.twapWindow, p.minLiquidity
            );
    }

    function _assertCantPrice(address quote, address basket) internal {
        (,, bool ok) = reg.priceUsd(quote);
        assertFalse(ok, "priceUsd(quote) not ok");
        (,, bool okb) = reg.priceUsd(basket);
        assertFalse(okb, "the basket holding it is not ok");
        (uint192 storedBefore, uint256 atBefore) = _bond(quote);
        (, bool bok) = reg.refreshBondPrice(quote);
        assertFalse(bok, "the bond path does not price");
        (uint192 storedAfter, uint256 atAfter) = _bond(quote);
        assertEq(storedAfter, storedBefore, "and writes nothing");
        assertEq(atAfter, atBefore);
        vm.expectRevert(IArgusV6Portal.PriceUnavailable.selector);
        portal.previewTerms(quote, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        vm.expectRevert(IArgusV6Portal.PriceUnavailable.selector);
        portal.previewTerms(basket, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
    }

    function _bond(address quote) internal view returns (uint192 p, uint256 at) {
        (uint256 pp, uint256 a) = reg.bondPrice(quote);
        // forge-lint: disable-next-line(unsafe-typecast) -- the registry stores a uint192
        return (uint192(pp), a);
    }

    /// @dev An existing launch on the quote trades both ways after its bond refresh is due; the hook's level is unchanged
    ///      while the quote can't price (the next read-capable swap retries); nothing bonded.
    function _assertExistingLaunchTrades(address l, LaunchRecord memory r, int24 lvlBefore, uint256 atBefore) internal {
        PoolKey memory lk = _keyOf(l, r);
        uint256 balQ = IERC20(q).balanceOf(TRADER);
        // TRADER needs the launch's token to sell. Buy first, far past the refresh interval.
        _next(1_300);
        (,, bool stillRefuses) = reg.priceUsd(q);
        if (stillRefuses) _rollBandOutForTrade();
        vm.recordLogs();
        _swapIn(lk, TRADER, q, balQ / 100);
        assertFalse(_saw(keccak256("BondLevelUpdated(int24,uint256)")), "no level written while it can't price");
        _next(1);
        _swapIn(lk, TRADER, l, IERC20(l).balanceOf(TRADER) / 10);
        (int24 lvlAfter, uint256 atAfter) = ITaxHookViews(r.hook).bondTickLive();
        assertEq(lvlAfter, lvlBefore, "the bond level is unchanged");
        assertEq(atAfter, atBefore, "and its refresh block too");
        assertFalse(ITaxHookViews(r.hook).bonded(), "not bonded");
        assertGt(IERC20(l).balanceOf(TRADER), 0, "the buy delivered");
    }

    /// @dev Never expected: `_assertExistingLaunchTrades` runs while the quote refuses. A loud failure if a case is wrong.
    function _rollBandOutForTrade() internal pure {
        revert("the quote still prices: the case does not test what it says");
    }

    // ================================================================ reports
    function _report(string memory label, address quote) internal {
        _coolAll(quote);
        uint256 g = gasleft();
        (uint256 p,, bool ok) = reg.priceUsd(quote);
        uint256 gPortal = g - gasleft();
        assertTrue(ok, label);
        uint256 gRead = _readerGas(quote);
        _coolAll(quote);
        g = gasleft();
        (uint256 bp, bool bok) = reg.refreshBondPrice(quote);
        uint256 gBond = g - gasleft();
        assertTrue(bok, label);
        emit log(string.concat("CASE ", label));
        emit log_named_decimal_uint("  priceUsd", p, 18);
        emit log_named_decimal_uint("  bond price", bp, 18);
        emit log_named_uint("  Portal path priceUsd gas (cold)", gPortal);
        emit log_named_uint("  bond path refreshBondPrice gas (cold)", gBond);
        emit log_named_uint("  largest single reader.read gas (cold)", gRead);
        assertLt(gRead, reg.priceReadGasCap(), "each read fits priceReadGasCap");
        assertLt(gBond, 396_000, "the hook's bond budget (600,000 less 204,000 held back)");
    }

    function _coolAll(address quote) internal {
        vm.cool(address(reg));
        vm.cool(address(rec));
        vm.cool(address(feed));
        vm.cool(address(PM));
        vm.cool(address(reader3));
        vm.cool(address(reader1));
        vm.cool(quote);
        if (reg.kind(quote) == QuoteKind.BASKET) {
            (address[] memory cs,) = reg.basketParts(quote);
            for (uint256 i; i < cs.length; ++i) {
                vm.cool(cs[i]);
                (PricePool[] memory pp,) = reg.pricePools(cs[i]);
                for (uint256 k; k < pp.length; ++k) {
                    vm.cool(pp[k].reader);
                    vm.cool(pp[k].pool);
                }
            }
        }
    }

    function _readerGas(address quote) internal returns (uint256 worst) {
        if (reg.kind(quote) == QuoteKind.BASKET) {
            (address[] memory cs,) = reg.basketParts(quote);
            for (uint256 i; i < cs.length; ++i) {
                if (!reg.isUsd(cs[i])) {
                    uint256 g = _readerGas(cs[i]);
                    if (g > worst) worst = g;
                }
            }
            return worst;
        }
        (PricePool[] memory pp,) = reg.pricePools(quote);
        for (uint256 i; i < pp.length; ++i) {
            PriceRead memory r = _readOf(quote, pp[i]);
            vm.cool(pp[i].reader);
            vm.cool(pp[i].pool);
            vm.cool(address(PM));
            uint256 g = gasleft();
            IArgusV6PriceReader(pp[i].reader).read(r);
            g -= gasleft();
            if (g > worst) worst = g;
        }
    }

    function _saw(bytes32 topic0) internal view returns (bool) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length != 0 && logs[i].topics[0] == topic0) return true;
        }
        return false;
    }

    // ================================================================ time, sampling, trading
    function _next(uint256 blocks) internal {
        vm.roll(vm.getBlockNumber() + blocks);
        vm.warp(vm.getBlockTimestamp() + (blocks + 1) / 2);
    }

    function _pokeAll() internal {
        for (uint256 i; i < fed.length; ++i) {
            bytes32 id = rec.feed(fed[i]).poolId;
            (, int24 t,,) = PM.getSlot0(PoolId.wrap(id));
            vm.prank(KEEPER);
            rec.pokeChecked(fed[i], t, 10);
        }
    }

    /// @dev `secs` seconds of keeper samples every SPACING seconds; with `trade`, small two-way trades in between on a
    ///      hookless pool. A hooked pool always wanders (as the market would).
    function _sampleFor(uint256 secs, bool trade) internal {
        for (uint256 s; s < secs; s += SPACING) {
            _next(2 * SPACING);
            for (uint256 i; i < fed.length; ++i) {
                PoolKey memory k = rec.keyOf(fed[i]);
                if (fed[i] == q || (trade && address(k.hooks) == address(0))) _wander(k, s / SPACING);
            }
            _pokeAll();
        }
    }

    function _wander(PoolKey memory k, uint256 i) internal {
        address c0 = Currency.unwrap(k.currency0);
        address c1 = Currency.unwrap(k.currency1);
        address usdSide = c0 == USDC ? c0 : c1;
        address other = usdSide == c0 ? c1 : c0;
        if (i % 2 == 0) {
            _swapIn(k, TRADER, usdSide, 200e6);
        } else if (IERC20(other).balanceOf(TRADER) != 0) {
            _swapIn(k, TRADER, other, IERC20(other).balanceOf(TRADER) / 2_000);
        }
    }

    function _fund(address who) internal {
        _give(USDC, who, 50_000_000e6);
        _give(WETH, who, 20_000e18);
    }

    function _give(address asset, address who, uint256 amount) internal {
        if (asset == USDC) {
            vm.deal(who, who.balance + amount * 1e12); // the rehearsal's USDC stand-in reads the native balance
        } else if (asset == EURC) {
            vm.prank(H_EURC); // a real holder (FiatToken packs its balances: no `deal`)
            assertTrue(IERC20(EURC).transfer(who, amount));
        } else {
            deal(asset, who, IERC20(asset).balanceOf(who) + amount);
        }
    }

    function _swapIn(PoolKey memory k, address who, address tokenIn, uint256 amountIn) internal {
        if (amountIn == 0) return;
        if (tokenIn == USDC || IERC20(tokenIn).balanceOf(who) < amountIn) {
            if (tokenIn == USDC || tokenIn == WETH) _give(tokenIn, who, amountIn);
        }
        bool zf1 = Currency.unwrap(k.currency0) == tokenIn;
        // forge-lint: disable-next-line(unsafe-typecast) -- a token amount, far below 2^255
        _doSwap(k, who, tokenIn, -int256(amountIn), zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
    }

    /// @dev Swap `tokenIn` until the pool's tick reaches `tick` (a price limit; a hooked pool gets an exact input, since
    ///      the TaxHook refuses a partial fill).
    function _swapTo(PoolKey memory k, address who, address tokenIn, int24 tick) internal {
        bool zf1 = Currency.unwrap(k.currency0) == tokenIn;
        uint160 lim = TickMath.getSqrtPriceAtTick(tick);
        (uint160 cur,,,) = PM.getSlot0(k.toId());
        if (zf1 ? lim >= cur : lim <= cur) return;
        if (address(k.hooks) == address(0)) {
            // forge-lint: disable-next-line(unsafe-typecast) -- a balance, far below 2^255
            _doSwap(k, who, tokenIn, -int256(IERC20(tokenIn).balanceOf(who)), lim);
            return;
        }
        uint256 liq = PM.getLiquidity(k.toId());
        uint256 amt =
            zf1 ? FullMath.mulDiv(liq << 96, cur - lim, uint256(cur) * lim) : FullMath.mulDiv(liq, lim - cur, 1 << 96);
        amt = amt * 112 / 100 + 1;
        if (tokenIn == USDC) _give(USDC, who, amt);
        // forge-lint: disable-next-line(unsafe-typecast) -- amt is a token amount, far below 2^255
        _doSwap(k, who, tokenIn, -int256(amt), zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
    }

    function _doSwap(PoolKey memory k, address who, address tokenIn, int256 amt, uint160 lim) internal {
        bool zf1 = Currency.unwrap(k.currency0) == tokenIn;
        vm.startPrank(who, who);
        IERC20(Currency.unwrap(k.currency0)).approve(address(router), type(uint256).max);
        IERC20(Currency.unwrap(k.currency1)).approve(address(router), type(uint256).max);
        router.swap(k, SwapParams({zeroForOne: zf1, amountSpecified: amt, sqrtPriceLimitX96: lim}));
        vm.stopPrank();
    }

    /// @dev Test liquidity straddling `tick`, from a funded address (native, or USDC by the stand-in; the token by `deal`).
    function _addLiquidity(PoolKey memory k, int24 tick, int256 liq) internal {
        address lp = address(0x1907);
        address c0 = Currency.unwrap(k.currency0);
        address c1 = Currency.unwrap(k.currency1);
        int24 ts = k.tickSpacing;
        int24 lo = (tick / ts - 10) * ts;
        int24 hi = (tick / ts + 10) * ts;
        vm.deal(address(router), 1e36);
        vm.deal(lp, 1e36);
        // The USDC stand-in reads the native balance dealt above.
        if (c1 != USDC) deal(c1, lp, 1e36);
        if (c0 != address(0) && c0 != USDC) deal(c0, lp, 1e36);
        vm.startPrank(lp);
        if (c0 != address(0)) IERC20(c0).approve(address(router), type(uint256).max);
        IERC20(c1).approve(address(router), type(uint256).max);
        router.addLiquidity(k, ModifyLiquidityParams({tickLower: lo, tickUpper: hi, liquidityDelta: liq, salt: 0}));
        vm.stopPrank();
    }

    // ================================================================ launches and baskets
    function _unpauseIfPaused() internal {
        if (ILineControlPause(lineControl).launchesPaused()) {
            vm.prank(safe);
            ILineControlPause(lineControl).unpause();
        }
    }

    function _keyOf(address token, LaunchRecord memory r) internal pure returns (PoolKey memory k) {
        bool q0 = !r.tokenIsToken0;
        k = PoolKey({
            currency0: Currency.wrap(q0 ? r.quote : token),
            currency1: Currency.wrap(q0 ? token : r.quote),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: 200,
            hooks: IHooks(r.hook)
        });
    }

    function _launch(address quote, string memory name, string memory sym) internal returns (address token) {
        LaunchParams memory p;
        ++nonce;
        p.name = name;
        p.symbol = sym;
        p.tokenSalt = keccak256(abi.encode("d2.token", nonce));
        p.partsSalt = keccak256(abi.encode("d2.parts", nonce));
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = address(0xC0FFEE);
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = vm.getBlockTimestamp() + 1 hours;
        (p.expectedTermsHash,,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        bytes32 hh = portal.hookInitCodeHash(CREATOR, p.partsSalt, quote, p.buyTaxBps, p.sellTaxBps);
        p.hookSalt = _mineHookSalt(hookFactory, hh);
        if (quote == USDC) {
            _give(USDC, CREATOR, 1_000e6);
        } else {
            uint256 have = IERC20(quote).balanceOf(TRADER);
            vm.prank(TRADER);
            assertTrue(IERC20(quote).transfer(CREATOR, have / 10));
        }
        _give(USDC, CREATOR, 100e6); // any launch fee
        vm.startPrank(CREATOR);
        IERC20(quote).approve(address(portal), type(uint256).max);
        IERC20(USDC).approve(address(portal), type(uint256).max);
        vm.stopPrank();
        vm.prank(CREATOR, CREATOR);
        token = portal.launch(p);
    }

    /// @dev script/HookSaltMiner.sol's search (importing it would pull the whole line into this build): the first salt whose
    ///      CREATE2 address carries exactly the TaxHook's permission bits 0x28EC.
    function _mineHookSalt(address factory, bytes32 initCodeHash) internal pure returns (bytes32 salt) {
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore8(m, 0xff)
            mstore(add(m, 0x01), shl(96, factory))
            mstore(add(m, 0x35), initCodeHash)
            for { let i := 0 } 1 { i := add(i, 1) } {
                mstore(add(m, 0x15), i)
                if eq(and(keccak256(m, 0x55), 0x3FFF), 0x28EC) {
                    salt := i
                    break
                }
            }
        }
    }

    /// @dev A three-constituent basket of about $0.33 each, created by the Safe through the real factory.
    function _basket3(address c0, address c1, address c2) internal returns (address b) {
        address[3] memory cs3 = [c0, c1, c2];
        address[] memory cs = new address[](3);
        uint256[] memory us = new uint256[](3);
        for (uint256 i; i < 3; ++i) {
            (uint256 p,, bool ok) = reg.priceUsd(cs3[i]);
            assertTrue(ok, "constituent priced");
            cs[i] = cs3[i];
            us[i] = 0.33e18 * 10 ** IERC20Decimals(cs3[i]).decimals() / p;
            if (cs3[i] == q) {
                vm.prank(TRADER);
                assertTrue(IERC20(q).transfer(safe, us[i]));
            } else {
                _give(cs3[i], safe, us[i]);
            }
        }
        vm.startPrank(safe);
        for (uint256 i; i < 3; ++i) {
            IERC20(cs[i]).approve(address(basketFactory), us[i]);
        }
        b = basketFactory.create(cs, us, "D2 basket", "D2B");
        vm.stopPrank();
    }
}

interface IERC20Decimals {
    function decimals() external view returns (uint8);
}
