// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {IArgusV6Portal} from "../../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6PriceReader} from "../../../src/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6BasketFactory} from "../../../src/factories/ArgusV6BasketFactory.sol";
import {
    QuoteKind,
    PricePool,
    PricePoolSpec,
    PriceRead,
    LaunchParams,
    LaunchRecord,
    PayoutMode
} from "../../../src/types/ArgusV6Types.sol";
import {HookSaltMiner} from "../../../script/HookSaltMiner.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {ProtoV4PriceRecorder} from "../ProtoV4PriceRecorder.sol";
import {ProtoV4RecordedTwapReader} from "../ProtoV4RecordedTwapReader.sol";
import {ProtoSafePriceFeed, ProtoSafePriceReader} from "../ProtoSafePriceFeed.sol";

interface ILineControlPause {
    function unpause() external;
    function launchesPaused() external view returns (bool);
}

/// @notice An attacker that tries to write a sample of the price it moved, inside its own unlock.
contract UnlockedPoker is IUnlockCallback {
    IPoolManager immutable pm;
    ProtoV4PriceRecorder immutable rec;

    constructor(IPoolManager pm_, ProtoV4PriceRecorder rec_) {
        (pm, rec) = (pm_, rec_);
    }

    function go(bytes32 id) external {
        pm.unlock(abi.encode(id));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        rec.poke(abi.decode(data, (bytes32)));
        return "";
    }
}

/// @title Run D1: the Uniswap v4 quote add-on, proved on a plain-anvil fork of Arc with the line deployed as the
///        rehearsal deploys it (tools/portal9-rehearsal node..check, then this test forks that anvil at its head).
/// @notice TEST-ONLY. Skipped unless ADDON_FORK_RPC names the loopback anvil the rehearsal deployed on; the addresses
///         come from ADDON_ADDRESSES (default ../docs/portal9/addon/D1-fork-addresses.json). Nothing under src/ is
///         changed: the add-on is registered through the QuoteRegistry's existing Safe slots (setPriceReader,
///         setPriceVenue, admitQuote, setPricePools) by pranking the Safe, as the Safe would after deploy.
contract V4QuoteAddonForkTest is Test {
    using StateLibrary for IPoolManager;

    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant KEEPER = address(0x4EE9E4);
    address constant TRADER = address(0x7EADE4);
    address constant CREATOR = address(0xC4EA7004);
    address constant ATTACKER = address(0xBAD);
    address constant H_EURC = 0x7B79FD67C7bBc938340F0769bF8a64Ab9B43E1D5;
    bytes32 constant KIND = "V4_RECORDED_TWAP";
    uint32 constant WINDOW = 600;
    uint32 constant SPACING = 12;
    uint32 constant MAX_AGE = 120;
    uint32 constant MIN_SAMPLES = 10;

    address safe;
    ArgusV6QuoteRegistry reg;
    IArgusV6Portal portal;
    address lineControl;
    address hookFactory;
    ArgusV6BasketFactory basketFactory;
    P1dTrader trader;
    ProtoV4PriceRecorder rec;
    ProtoV4RecordedTwapReader reader;
    uint256 nonce;
    bool live;
    bytes32[] feeds; // the recorder's feeds, poked each keeper round

    // feeds
    PoolKey wethKey;
    bytes32 wethId;
    address q; // the canary-style launch token used as a quote (its own hooked Portal 9 pool vs USDC)
    PoolKey qKey;
    bytes32 qId;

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
        trader = new P1dTrader(PM);
        // the add-on, as the Safe would register it after deploy (no src change: existing slots only)
        rec = new ProtoV4PriceRecorder(PM, safe);
        reader = new ProtoV4RecordedTwapReader();
        vm.startPrank(safe);
        reg.setPriceReader(KIND, address(reader));
        reg.setPriceVenue(address(rec), KIND, true);
        rec.setKeeper(KEEPER, true);
        vm.stopPrank();
        wethKey = PoolKey(Currency.wrap(WETH), Currency.wrap(USDC), 2500, 25, IHooks(address(0)));
        wethId = PoolId.unwrap(wethKey.toId());
    }

    modifier onlyLive() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    // ================================================================ the proof (cases a-e)
    function test_D1_proof() public onlyLive {
        emit log_named_uint("fork head block", block.number);
        emit log_named_uint("priceReadGasCap", reg.priceReadGasCap());
        assertTrue(reg.isPriceReader(address(reader)), "registered: isPriceReader (Portal.isReserved reads it)");
        assertTrue(portal.isReserved(address(1), address(reader)), "the reader is reserved line-wide");

        // ---------------------------------------------------------- (a) hookless WETH/USDC v4, the only pool
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES);
        feeds.push(wethId);
        _sampleFor(660, wethKey, true); // 11 minutes of keeper samples, with small two-way trades
        uint128 lw = PM.getLiquidity(PoolId.wrap(wethId));
        vm.startPrank(safe);
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 0.0005e18, 0);
        reg.setPricePools(WETH, _spec(address(rec), WETH, WINDOW, lw / 4), 0);
        vm.stopPrank();
        (PricePool[] memory pw,) = reg.pricePools(WETH);
        assertEq(pw.length, 1);
        assertFalse(pw[0].currentPriceOnly, "primary: not current-price-only");
        assertEq(pw[0].pool, address(rec));
        assertEq(pw[0].poolId, wethId);
        _report("a WETH/USDC hookless v4 (only pool)", WETH);

        // ---------------------------------------------------------- (b) a launch token's own hooked pool, only pool
        _unpauseIfPaused();
        q = _launch(USDC, "Addon Quote", "AQT");
        LaunchRecord memory rq = portal.launches(q);
        qKey = _keyOf(q, rq);
        qId = rq.poolId;
        assertEq(PoolId.unwrap(qKey.toId()), qId, "the hooked key");
        assertTrue(address(qKey.hooks) != address(0), "the pool carries Portal 9's TaxHook");
        _next(10); // past the hook's snipe window
        // a market: TRADER buys Q to ~ $250k market cap, then two-way trading while the keeper samples
        _fund(TRADER);
        int24 target = _tickForMcapMultiple(qKey, rq, 100);
        for (uint256 i; i < 8; ++i) {
            _swapTo(qKey, TRADER, USDC, target);
            _next(1);
        }
        (, int24 tq,,) = PM.getSlot0(PoolId.wrap(qId));
        emit log_named_int("b Q pool tick after the buys (target)", target);
        emit log_named_int("b Q pool tick after the buys", tq);
        vm.prank(safe);
        rec.addFeed(qKey, q, SPACING, MAX_AGE, MIN_SAMPLES);
        feeds.push(qId);
        _sampleFor(660, qKey, false);
        uint128 lq = PM.getLiquidity(PoolId.wrap(qId));
        (uint160 sq,,,) = PM.getSlot0(PoolId.wrap(qId));
        emit log_named_uint("b Q pool in-range liquidity", lq);
        emit log_named_uint("b Q pool sqrtPriceX96", sq);
        emit log_named_uint("b Q pool tokenIsToken0", rq.tokenIsToken0 ? 1 : 0);
        vm.startPrank(safe);
        reg.admitQuote(q, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(q, _spec(address(rec), q, WINDOW, lq / 4), 0);
        vm.stopPrank();
        (uint256 pq,, bool okq) = reg.priceUsd(q);
        assertTrue(okq, "Q prices from its own hooked pool's recorded history");
        vm.prank(safe); // minCrankRaw = $1 of Q, as for every admitted quote
        reg.setMinCrankRaw(q, 1e36 / pq + 1);
        _report("b Q/USDC hooked Portal 9 pool (only pool)", q);

        // ---------------------------------------------------------- (c) Q as a basket constituent (3 priced parts)
        address basket = _basket3();
        (uint256 pb,, bool okb) = reg.priceUsd(basket);
        assertTrue(okb, "the basket prices with Q inside");
        emit log_named_uint("c basket [EURC, WETH, Q] priceUsd", pb);
        _report("c basket EURC+WETH+Q", basket);

        // ---------------------------------------------------------- (d) a launch ON Q; refresh; latch
        _launchOnQ();

        // ---------------------------------------------------------- (e) staleness
        _staleness(basket);
    }

    // ================================================================ (d)
    address l; // the launch on Q

    function _launchOnQ() internal {
        (bytes32 h, uint256 seed,,, uint256 priceUsed) =
            portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        (uint256 pq,, bool ok) = reg.priceUsd(q);
        assertTrue(ok);
        assertEq(priceUsed, pq, "the Portal's terms read the add-on's price");
        emit log_named_uint("d previewTerms(Q) price used", priceUsed);
        emit log_named_uint("d seed in Q raw ($0.01)", seed);
        emit log_named_bytes32("d termsHash", h);
        uint256 g0 = gasleft();
        l = _launch(q, "On Addon Quote", "ONAQ");
        emit log_named_uint("d launch on Q gas (incl. salt-free path)", g0 - gasleft());
        LaunchRecord memory r = portal.launches(l);
        assertEq(r.quote, q);
        emit log_named_int("d tickStart", r.tickStart);
        emit log_named_int("d tickBond", r.tickBond);
        ArgusV6TaxHook hk = ArgusV6TaxHook(r.hook);
        (int24 lvl0, uint256 at0) = hk.bondTickLive();
        assertEq(lvl0, r.tickBond, "bound at launch");
        // the keeper's bond refresh of the shared price (R-QR-7) through the add-on
        _next(2 * SPACING);
        _pokeAll(qKey);
        vm.cool(address(reg));
        vm.cool(address(rec));
        vm.cool(address(PM));
        vm.cool(address(reader));
        uint256 g1 = gasleft();
        (uint256 bp, bool bok) = reg.refreshBondPrice(q);
        emit log_named_uint("d refreshBondPrice(Q) gas (cold)", g1 - gasleft());
        assertTrue(bok, "the bond path prices Q");
        emit log_named_uint("d shared bond price of Q", bp);
        // a public swap after the far interval refreshes the launch's bond level through the hook
        PoolKey memory lk = _keyOf(l, r);
        _next(10);
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 1000);
        _sampleFor(660, qKey, false); // 1,320 blocks: past the far refresh interval (1,200), samples kept fresh
        vm.recordLogs();
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 1000);
        (int24 lvl1, uint256 at1) = hk.bondTickLive();
        assertGt(at1, at0, "the hook refreshed its bond level on a public swap (BondLevelUpdated)");
        assertTrue(_saw(keccak256("BondLevelUpdated(int24,uint256)")), "BondLevelUpdated");
        emit log_named_int("d bond level after the in-swap refresh", lvl1);
        // a buy past the level, then the next block's public swap latches (block-opening tick at or past it)
        int24 past = r.tokenIsToken0 ? lvl1 - 400 : lvl1 + 400;
        for (uint256 i; i < 6; ++i) {
            _swapTo(lk, TRADER, q, past);
            _next(1);
        }
        (, int24 tl,,) = PM.getSlot0(PoolId.wrap(r.poolId));
        emit log_named_int("d launch tick after the push (level +/- 400)", tl);
        _next(2 * SPACING);
        _pokeAll(qKey);
        vm.recordLogs();
        _swapIn(lk, TRADER, q, 1e18);
        assertTrue(hk.bonded(), "a public swap latched bonded on the add-on's price");
        assertTrue(_saw(keccak256("Bonded(bytes32,int24,uint256,uint256)")), "Bonded");
    }

    // ================================================================ (e)
    function _staleness(address basket) internal {
        // a second launch on Q, unbonded, launched while Q prices: the "existing launch" of this case
        _swapIn(qKey, TRADER, USDC, 5_000e6); // more Q for the trader
        _next(2 * SPACING);
        _pokeAll(qKey);
        address l2 = _launch(q, "Second On Addon Quote", "ONAQ2");
        LaunchRecord memory r = portal.launches(l2);
        (int24 lvlBefore, uint256 atBefore) = ArgusV6TaxHook(r.hook).bondTickLive();
        // no samples for MAX_AGE + 1 seconds: the reader refuses (Stale)
        _next(2 * (MAX_AGE + 1) + 2);
        (,, bool okq) = reg.priceUsd(q);
        assertFalse(okq, "e stale: priceUsd(Q) not ok");
        (,, bool okb) = reg.priceUsd(basket);
        assertFalse(okb, "e stale: the basket with Q is not ok");
        (, bool bok) = reg.refreshBondPrice(q);
        assertFalse(bok, "e stale: the bond path writes nothing");
        // new launches on Q (and on the basket) refused: PriceUnavailable at step 1
        vm.expectRevert(IArgusV6Portal.PriceUnavailable.selector);
        portal.previewTerms(q, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        vm.expectRevert(IArgusV6Portal.PriceUnavailable.selector);
        portal.previewTerms(basket, 100, 100, [uint16(2_000), 4_000, 2_000, 2_000]);
        // existing launches on Q keep trading (buy and sell); the due bond refresh fails and writes nothing
        PoolKey memory lk = _keyOf(l2, r);
        _next(1_300);
        vm.recordLogs();
        _swapIn(lk, TRADER, q, IERC20(q).balanceOf(TRADER) / 100);
        _swapIn(lk, TRADER, l2, IERC20(l2).balanceOf(TRADER) / 10);
        assertFalse(_saw(keccak256("BondLevelUpdated(int24,uint256)")), "no level written from a stale price");
        (int24 lvlAfter, uint256 atAfter) = ArgusV6TaxHook(r.hook).bondTickLive();
        assertEq(lvlAfter, lvlBefore, "the bond level is unchanged");
        assertEq(atAfter, atBefore, "and its refresh block too (the next read-capable swap retries)");
        assertFalse(ArgusV6TaxHook(r.hook).bonded());
        // the already-bonded launch on Q trades too (it never reads the price again)
        PoolKey memory lk1 = _keyOf(l, portal.launches(l));
        _swapIn(lk1, TRADER, q, IERC20(q).balanceOf(TRADER) / 100);
        emit log("e stale: launches on Q traded both ways; nothing broke beyond 'can't price'");
        // M3: a Safe band that excludes the price makes the read refuse in the same way
        _sampleFor(660, qKey, false);
        (uint256 p0,, bool ok0) = reg.priceUsd(q);
        assertTrue(ok0, "e recovered after a full window of samples");
        vm.prank(safe);
        // forge-lint: disable-next-line(unsafe-typecast) -- p0 is a price of order 1e15, far below 2^128 / 3
        rec.setBand(qId, uint128(p0 * 2), uint128(p0 * 3));
        (,, bool ok1) = reg.priceUsd(q);
        assertFalse(ok1, "e M3: outside the Safe band -> not ok");
        vm.prank(safe);
        // forge-lint: disable-next-line(unsafe-typecast) -- as above
        rec.setBand(qId, uint128(p0 / 2), uint128(p0 * 2));
        (,, bool ok2) = reg.priceUsd(q);
        assertTrue(ok2, "e M3: inside the band -> ok");
    }

    // ================================================================ M1 (Safe-set price) and replacing a route
    function test_D1_M1_safeSetPrice_and_replaceRoute() public onlyLive {
        ProtoSafePriceFeed feed = new ProtoSafePriceFeed(safe, USDC);
        ProtoSafePriceReader r1 = new ProtoSafePriceReader();
        vm.startPrank(safe);
        reg.setPriceReader("SAFE_SET_PRICE", address(r1));
        reg.setPriceVenue(address(feed), "SAFE_SET_PRICE", true);
        feed.setPrice(WETH, 2_250e18, uint64(block.timestamp + 1 days));
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 0.0005e18, 0);
        PricePoolSpec[] memory s = new PricePoolSpec[](1);
        s[0].factory = address(feed);
        s[0].pool = WETH;
        s[0].minLiquidity = 1;
        reg.setPricePools(WETH, s, 0);
        vm.stopPrank();
        _report("M1 WETH Safe-set price", WETH);
        (uint256 p,, bool ok) = reg.priceUsd(WETH);
        assertTrue(ok);
        assertEq(p, 2_250e18);
        vm.warp(block.timestamp + 1 days + 1);
        (,, ok) = reg.priceUsd(WETH);
        assertFalse(ok, "M1: an expired Safe price is not ok");
        // replacing the route later: the Safe re-points WETH to the M2 recorder (setPricePools clears the bond price)
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES);
        _sampleFor(660, wethKey, true);
        vm.prank(safe);
        reg.setPricePools(WETH, _spec(address(rec), WETH, WINDOW, 1), 0);
        (, uint256 at) = reg.bondPrice(WETH);
        assertEq(at, 0, "re-pointing cleared the shared bond price");
        (,, ok) = reg.priceUsd(WETH);
        assertTrue(ok, "re-pointed to the recorder");
    }

    // ================================================================ manipulation surfaces (M2)
    function test_D1_M2_noSampleInsideUnlock() public onlyLive {
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES);
        vm.prank(safe);
        rec.setParams(wethId, SPACING, MAX_AGE, MIN_SAMPLES, true); // permissionless, to reach the unlock check
        UnlockedPoker up = new UnlockedPoker(PM, rec);
        _next(30);
        vm.expectRevert(ProtoV4PriceRecorder.PoolManagerUnlocked.selector);
        up.go(wethId);
    }

    function test_D1_M2_keeperOnly_and_checkedPoke() public onlyLive {
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, MIN_SAMPLES);
        _next(30);
        vm.prank(ATTACKER);
        vm.expectRevert(ProtoV4PriceRecorder.NotKeeper.selector);
        rec.poke(wethId);
        (, int24 t,,) = PM.getSlot0(PoolId.wrap(wethId));
        // a sandwich moves the price ~2% before the keeper's poke lands: the checked poke refuses
        _fund(ATTACKER);
        _swapTo(wethKey, ATTACKER, USDC, t + 200);
        vm.prank(KEEPER);
        vm.expectRevert();
        rec.pokeChecked(wethId, t, 20);
    }

    /// @notice Quantifies the weakness of PERMISSIONLESS sampling: one atomically manipulated sample (move, poke, move
    ///         back in one transaction, outside any unlock) carries `SPACING / WINDOW` of the TWAP's weight, and a
    ///         poker who takes every sample slot carries all of it, at the cost of fees only.
    function test_D1_M2_permissionlessAtomicSample() public onlyLive {
        vm.prank(safe);
        rec.addFeed(wethKey, WETH, SPACING, MAX_AGE, 1);
        vm.prank(safe);
        rec.setParams(wethId, SPACING, MAX_AGE, 1, true);
        _sampleFor(660, wethKey, false);
        (int24 honest,,,,) = rec.consult(wethId, WINDOW);
        // the attacker owns every slot for one full window, each time +1,000 ticks (~10.5%) then back
        _fund(ATTACKER);
        uint256 usdcSpent;
        for (uint256 i; i < WINDOW / SPACING; ++i) {
            _next(2 * SPACING);
            (, int24 t,,) = PM.getSlot0(PoolId.wrap(wethId));
            uint256 u0 = IERC20(USDC).balanceOf(ATTACKER) + IERC20(WETH).balanceOf(ATTACKER) * 2250 / 1e12;
            _swapTo(wethKey, ATTACKER, USDC, t + 1_000);
            vm.prank(ATTACKER);
            rec.poke(wethId);
            _swapTo(wethKey, ATTACKER, WETH, t);
            uint256 u1 = IERC20(USDC).balanceOf(ATTACKER) + IERC20(WETH).balanceOf(ATTACKER) * 2250 / 1e12;
            usdcSpent += u0 > u1 ? u0 - u1 : 0;
        }
        (int24 moved,,,,) = rec.consult(wethId, WINDOW);
        emit log_named_int("M2 permissionless: honest mean tick", honest);
        emit log_named_int("M2 permissionless: mean tick after owning every slot", moved);
        emit log_named_uint("M2 permissionless: attacker's round-trip cost, USDC raw (fees only)", usdcSpent);
        assertGt(moved - honest, 900, "the TWAP follows the attacker's samples");
    }

    // ================================================================ helpers: reporting and gas
    function _spec(address venue, address asset, uint32 window, uint128 minL)
        internal
        pure
        returns (PricePoolSpec[] memory s)
    {
        s = new PricePoolSpec[](1);
        s[0].factory = venue;
        s[0].pool = asset;
        s[0].twapWindow = window;
        s[0].minLiquidity = minL == 0 ? 1 : minL;
    }

    /// @dev Cold gas of the Portal path (priceUsd), of the reader's own read (what the registry's capped staticcall
    ///      spends; must stay under priceReadGasCap), and of the bond path (refreshBondPrice), for one quote.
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
    }

    function _coolAll(address quote) internal {
        vm.cool(address(reg));
        vm.cool(address(rec));
        vm.cool(address(PM));
        vm.cool(address(reader));
        vm.cool(quote);
    }

    /// @dev The largest cold `read` among the quote's pools (a basket: among its constituents' pools).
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
            PriceRead memory r = PriceRead(
                pp[i].pool,
                pp[i].poolId,
                pp[i].quoteIsToken0,
                reg.decimals(quote),
                pp[i].usdDecimals,
                pp[i].twapWindow,
                pp[i].minLiquidity
            );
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

    // ================================================================ helpers: time, sampling, trading
    function _next(uint256 blocks) internal {
        vm.roll(block.number + blocks);
        vm.warp(block.timestamp + (blocks + 1) / 2);
    }

    function _keeperPoke(PoolKey memory k) internal {
        bytes32 id = PoolId.unwrap(k.toId());
        (, int24 t,,) = PM.getSlot0(PoolId.wrap(id));
        vm.prank(KEEPER);
        rec.pokeChecked(id, t, 10);
    }

    /// @dev `secs` seconds of keeper samples every SPACING seconds; with `trade`, small two-way trades in between so
    ///      the price wanders (a hookless pool; the hooked Q pool trades through `_wander`).
    function _sampleFor(uint256 secs, PoolKey memory k, bool trade) internal {
        for (uint256 s; s < secs; s += SPACING) {
            _next(2 * SPACING);
            if (trade || address(k.hooks) != address(0)) _wander(k, s / SPACING);
            _pokeAll(k);
        }
    }

    /// @dev The keeper feeds every live feed each round (as the production keeper would), `k` included.
    function _pokeAll(PoolKey memory k) internal {
        _keeperPoke(k);
        for (uint256 i; i < feeds.length; ++i) {
            if (feeds[i] != PoolId.unwrap(k.toId())) _keeperPoke(keyOfFeed(feeds[i]));
        }
    }

    function keyOfFeed(bytes32 id) internal view returns (PoolKey memory k) {
        (Currency c0, Currency c1, uint24 fee, int24 ts, IHooks h) = rec.keyOf(id);
        k = PoolKey(c0, c1, fee, ts, h);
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

    /// @dev Generous USDC and WETH for price-limited swaps (`_swapTo` spends at most the balance).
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
        _doSwap(
            k,
            who,
            tokenIn,
            // forge-lint: disable-next-line(unsafe-typecast)
            -int256(amountIn),
            zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        );
    }

    /// @dev Swap `tokenIn` into the pool until its tick reaches `tick` (an exact-input swap with a price limit; the
    ///      trader is funded generously first).
    function _swapTo(PoolKey memory k, address who, address tokenIn, int24 tick) internal {
        bool zf1 = Currency.unwrap(k.currency0) == tokenIn;
        uint160 lim = TickMath.getSqrtPriceAtTick(tick);
        (uint160 cur,,,) = PM.getSlot0(k.toId());
        if (zf1 ? lim >= cur : lim <= cur) return;
        if (address(k.hooks) == address(0)) {
            _doSwap(k, who, tokenIn, -int256(IERC20(tokenIn).balanceOf(who)), lim);
            return;
        }
        // The TaxHook refuses a partial fill (PartialFill), so a hooked pool gets an exact input instead of a limit:
        // the in-range amount at the current liquidity, plus 12% for the tax legs (it may overshoot a little).
        uint256 liq = PM.getLiquidity(k.toId());
        uint256 amt =
            zf1 ? FullMath.mulDiv(liq << 96, cur - lim, uint256(cur) * lim) : FullMath.mulDiv(liq, lim - cur, 1 << 96);
        amt = amt * 112 / 100 + 1;
        // forge-lint: disable-next-line(unsafe-typecast) -- amt is a token amount, far below 2^255
        _doSwap(k, who, tokenIn, -int256(amt), zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1);
    }

    function _doSwap(PoolKey memory k, address who, address tokenIn, int256 amt, uint160 lim) internal {
        bool zf1 = Currency.unwrap(k.currency0) == tokenIn;
        vm.startPrank(who, who);
        IERC20(Currency.unwrap(k.currency0)).approve(address(trader), type(uint256).max);
        IERC20(Currency.unwrap(k.currency1)).approve(address(trader), type(uint256).max);
        trader.swap(k, SwapParams({zeroForOne: zf1, amountSpecified: amt, sqrtPriceLimitX96: lim}));
        vm.stopPrank();
    }

    // ================================================================ helpers: launches and the basket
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

    /// @dev The pool tick at which the token's market cap is `mult` x its start (R-MCAP-2: the start tick is the
    ///      start cap), in the buy direction (the quote side's price of the token rises).
    function _tickForMcapMultiple(PoolKey memory, LaunchRecord memory r, uint256 mult) internal pure returns (int24) {
        // ln(mult) / ln(1.0001), mult = 100 -> 46,054 ticks
        int24 d = mult == 100 ? int24(46_054) : int24(0);
        return r.tokenIsToken0 ? r.tickStart + d : r.tickStart - d;
    }

    function _launch(address quote, string memory name, string memory sym) internal returns (address token) {
        LaunchParams memory p;
        ++nonce;
        p.name = name;
        p.symbol = sym;
        p.tokenSalt = keccak256(abi.encode("d1.token", nonce));
        p.partsSalt = keccak256(abi.encode("d1.parts", nonce));
        p.buyTaxBps = 100;
        p.sellTaxBps = 100;
        p.alloc = [uint16(2_000), 4_000, 2_000, 2_000];
        p.quote = quote;
        p.payout.mode = PayoutMode.WALLET;
        p.payout.wallet = address(0xC0FFEE);
        p.maxSeedQuote = type(uint256).max;
        p.maxLaunchFee = type(uint256).max;
        p.deadline = block.timestamp + 1 hours;
        (p.expectedTermsHash,,,,) = portal.previewTerms(quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        bytes32 hh = portal.hookInitCodeHash(CREATOR, p.partsSalt, quote, p.buyTaxBps, p.sellTaxBps);
        (p.hookSalt,) = HookSaltMiner.mine(hookFactory, hh, 0);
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

    /// @dev A three-constituent basket [EURC, WETH, Q] (~$0.33 each), created by the Safe through the real factory:
    ///      three priced reads per basket price (the worst case the gas cap note covers).
    function _basket3() internal returns (address b) {
        (uint256 pe,, bool oke) = reg.priceUsd(EURC);
        (uint256 pw,, bool okw) = reg.priceUsd(WETH);
        (uint256 pq,, bool okq) = reg.priceUsd(q);
        assertTrue(oke && okw && okq, "constituents priced");
        address[] memory cs = new address[](3);
        uint256[] memory us = new uint256[](3);
        (cs[0], us[0]) = (EURC, 0.33e24 / pe); // 6 decimals
        (cs[1], us[1]) = (WETH, 0.33e36 / pw);
        (cs[2], us[2]) = (q, 0.33e36 / pq);
        _give(EURC, safe, us[0]);
        _give(WETH, safe, us[1]);
        vm.prank(TRADER);
        assertTrue(IERC20(q).transfer(safe, us[2]));
        vm.startPrank(safe);
        for (uint256 i; i < 3; ++i) {
            IERC20(cs[i]).approve(address(basketFactory), us[i]);
        }
        b = basketFactory.create(cs, us, "D1 basket", "D1B");
        vm.stopPrank();
    }
}
