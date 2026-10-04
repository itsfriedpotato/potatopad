// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {stdStorage, StdStorage} from "forge-std/StdStorage.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {IArgusV6PriceReader} from "../../../src/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6PriceMath} from "../../../src/libraries/ArgusV6PriceMath.sol";
import {IUniV3PoolLike, IAeroLitePoolLike, ITwapPoolLike} from "../../../src/interfaces/external/IPriceVenues.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead, RouterLeg} from "../../../src/types/ArgusV6Types.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Pushes a v4 pool's CURRENT price inside one transaction (the manipulation R-QR-3 guards against). Pays the
///         input in EURC and takes the USDC output as 6909 claims, so no `0x3600` transfer is needed on the fork.
contract V4Pusher is IUnlockCallback {
    IPoolManager immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    function push(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit) external {
        pm.unlock(abi.encode(key, zeroForOne, amountSpecified, limit));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));
        BalanceDelta d = pm.swap(
            key, SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}), ""
        );
        (Currency cin, Currency cout) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        int128 owed = zeroForOne ? d.amount0() : d.amount1();
        int128 got = zeroForOne ? d.amount1() : d.amount0();
        pm.sync(cin);
        // casting is safe: the swap owes a negative int128 amount of the input currency.
        // forge-lint: disable-next-line(unsafe-typecast)
        require(IERC20(Currency.unwrap(cin)).transfer(address(pm), uint256(uint128(-owed))));
        pm.settle();
        // casting is safe: values are bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        pm.mint(address(this), cout.toId(), uint256(uint128(got)));
        return "";
    }
}

/// @notice Arc mainnet fork, pinned at block 23,926,200 (2026-10-02). Every R-QR-4 route priced through the real
///         pools; v4 cross-check pools registered by full PoolKey; the per-read checks, the band and the gas guard on
///         live state; gas measured per route pool. RPC: ARC_RPC_URL only (no public
///         fallback, v2.22 R16a Q3; `ArcForkRpc`). Read-only: nothing is broadcast.
contract ArgusV6PricingForkTest is Test, IUnlockCallback {
    using stdStorage for StdStorage;
    using StateLibrary for IPoolManager;

    uint256 constant FORK_BLOCK = 23_926_200;
    address constant SAFE = address(0x5AFE);

    // Venues (R-QR-3 table)
    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);

    // Quotes (§3; addresses read from the route pools' token0/token1 at FORK_BLOCK)
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address constant XAUM = 0x178b01f61CBeA1D2a5581Fe1621Be607835EC349;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address constant GBPA = 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b;

    // R-QR-4 initial routes
    address constant WETH_AERO = 0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant CIRBTC_V3 = 0x82916bee18fCEF517B26C72d7Cb5F13694E1dB41;
    address constant CIRBTC_AERO = 0xd945cAEe4635BcD7FB8A9fA74dC1D0c4C1472782;
    address constant ARGUS_V3 = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    address constant XAUM_V3 = 0x5E82892d361A6C680027A97da2280064B8FC8A52;
    address constant GBPA_AERO = 0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE;
    bytes32 constant EURC_V4_ID = 0xeb0fd02fb8044d5514fb6e165ee134fd547eff0378bb33b76f4b81d8b03bd1ae;
    bytes32 constant ARGUS_V4_ID = 0xb3f441e8871840ecfcb284e5cbb5b9c21a50e961e1c50109bdced25e429f00cc;

    // Portal 8 sample launch (P0 baseline): a hooked v4 pool - the hook is the Portal 8 tax hook.
    address constant P8_TOKEN = 0xEDf569700fE57704f3A6d4AD3210366CFB33081A;
    address constant P8_HOOK = 0xa41f7DCB21f5Fb956bEE95b8efc633b307aC60Cc;

    uint32 constant WINDOW = 600; // seconds; every route pool's cardinality is >= 900 at FORK_BLOCK
    uint16 constant BAND_TIGHT = 25; // 0.25% (EURC, cirBTC; R-QR-3 default bands)
    uint16 constant BAND_ARGUS = 500; // 5%

    ArgusV6QuoteRegistry reg;
    ArgusV6UniV3TwapReader v3Reader;
    ArgusV6AeroLiteTwapReader aeroReader;
    ArgusV6UniV4SpotReader v4Reader;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        reg = new ArgusV6QuoteRegistry(SAFE, ARGUS);
        v3Reader = new ArgusV6UniV3TwapReader();
        aeroReader = new ArgusV6AeroLiteTwapReader();
        v4Reader = new ArgusV6UniV4SpotReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3Reader));
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aeroReader));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4Reader));
        reg.setPriceVenue(UNI_V3_FACTORY, Kinds.UNI_V3_TWAP, true);
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        // R-QR-1 / R-QR-6. minCrankRaw ~ $1 at FORK_BLOCK prices (Safe config, not under test here).
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        reg.admitQuote(CIRBTC, QuoteKind.TOKEN, false, 1_000, 0);
        reg.admitQuote(XAUM, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(ARGUS, QuoteKind.TOKEN, false, 1e18, reg.FLAG_FEE_ON_TRANSFER()); // R-QR-6 by name
        reg.admitQuote(GBPA, QuoteKind.TOKEN, false, 0.75e6, 0);
        vm.stopPrank();
    }

    // ================================================================ helpers
    function _twap(address factory, address pool) internal pure returns (PricePoolSpec memory s) {
        s.factory = factory;
        s.pool = pool;
        s.twapWindow = WINDOW;
        s.minLiquidity = 1;
    }

    function _v4(PoolKey memory key) internal pure returns (PricePoolSpec memory s) {
        s.factory = address(PM);
        s.v4Key = key;
        s.minLiquidity = 1;
    }

    function _eurcKey() internal pure returns (PoolKey memory) {
        return PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0)));
    }

    function _argusKey() internal pure returns (PoolKey memory) {
        return PoolKey(Currency.wrap(USDC), Currency.wrap(ARGUS), 9_850, 99, IHooks(address(0)));
    }

    function _one(PricePoolSpec memory a) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](1);
        s[0] = a;
    }

    function _two(PricePoolSpec memory a, PricePoolSpec memory b) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](2);
        s[0] = a;
        s[1] = b;
    }

    /// @dev The R-QR-4 route table, as registered at deploy (§10 step 4).
    function _registerRoutes() internal {
        vm.startPrank(SAFE);
        reg.setPricePools(WETH, _one(_twap(AERO_LITE_FACTORY, WETH_AERO)), 0);
        reg.setPricePools(EURC, _two(_twap(AERO_LITE_FACTORY, EURC_AERO), _v4(_eurcKey())), BAND_TIGHT);
        reg.setPricePools(
            CIRBTC, _two(_twap(UNI_V3_FACTORY, CIRBTC_V3), _twap(AERO_LITE_FACTORY, CIRBTC_AERO)), BAND_TIGHT
        );
        reg.setPricePools(ARGUS, _two(_twap(UNI_V3_FACTORY, ARGUS_V3), _v4(_argusKey())), BAND_ARGUS);
        reg.setPricePools(XAUM, _one(_twap(UNI_V3_FACTORY, XAUM_V3)), 0);
        reg.setPricePools(GBPA, _one(_twap(AERO_LITE_FACTORY, GBPA_AERO)), 0);
        vm.stopPrank();
    }

    function _spot(address pool, bool v3, address quote) internal view returns (uint256) {
        uint160 sqrtP;
        if (v3) (sqrtP,,,,,,) = IUniV3PoolLike(pool).slot0();
        else (sqrtP,,,,,) = IAeroLitePoolLike(pool).slot0();
        bool q0 = ITwapPoolLike(pool).token0() == quote;
        return ArgusV6PriceMath.usdPerWholeToken(sqrtP, q0, reg.decimals(quote), 6);
    }

    function _v4Spot(bytes32 id, address quote) internal view returns (uint256) {
        (uint160 sqrtP,,,) = PM.getSlot0(PoolId.wrap(id));
        return ArgusV6PriceMath.usdPerWholeToken(sqrtP, false, reg.decimals(quote), 6); // USDC is currency0 in both
    }

    function _read(address reader, PricePool memory pp, address quote) internal view returns (uint256) {
        return IArgusV6PriceReader(reader).read(
            PriceRead(pp.pool, pp.poolId, pp.quoteIsToken0, reg.decimals(quote), pp.usdDecimals, pp.twapWindow, 1)
        );
    }

    function _harmonicLiquidity(address pool, uint32 window) internal view returns (uint256) {
        uint32[] memory ago = new uint32[](2);
        ago[0] = window;
        (, uint160[] memory spl) = ITwapPoolLike(pool).observe(ago);
        uint160 d;
        unchecked {
            d = spl[1] - spl[0];
        }
        return (uint256(window) * type(uint160).max) / (uint256(d) << 32);
    }

    function _bps(uint256 a, uint256 b) internal pure returns (uint256) {
        (uint256 lo, uint256 hi) = a < b ? (a, b) : (b, a);
        return (hi - lo) * 10_000 / lo;
    }

    // ================================================================ R-QR-4 routes
    /// @notice R-QR-4 / R-QR-3: all seven quotes price through the initial routes at the pinned block (both token
    ///         orderings; 6, 8 and 18 decimals). Each TWAP is within 3% of its pool's spot.
    function test_fork_R_QR_4_priceAllSevenQuotes() public {
        _registerRoutes();
        address[7] memory quotes = [USDC, EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        string[7] memory names = ["USDC", "EURC", "cirBTC", "XAUM", "WETH", "ARGUS", "GBPA"];
        for (uint256 i; i < 7; ++i) {
            (uint256 p, uint256 at, bool ok) = reg.priceUsd(quotes[i]);
            assertTrue(ok, names[i]);
            assertEq(at, vm.getBlockNumber());
            console2.log(names[i], p);
        }
        (uint256 eurc,,) = reg.priceUsd(EURC);
        (uint256 btc,,) = reg.priceUsd(CIRBTC);
        (uint256 xaum,,) = reg.priceUsd(XAUM);
        (uint256 weth,,) = reg.priceUsd(WETH);
        (uint256 gbpa,,) = reg.priceUsd(GBPA);
        (uint256 argus,,) = reg.priceUsd(ARGUS);
        // Sanity ranges (USD per whole token).
        assertGt(eurc, 1e18);
        assertLt(eurc, 1.5e18);
        assertGt(gbpa, 1e18);
        assertLt(gbpa, 1.7e18);
        assertGt(btc, 20_000e18);
        assertLt(btc, 500_000e18);
        assertGt(weth, 500e18);
        assertLt(weth, 20_000e18);
        assertGt(xaum, 1_000e18);
        assertLt(xaum, 10_000e18);
        assertGt(argus, 0);
        // TWAP vs spot of the primary pool.
        assertLt(_bps(weth, _spot(WETH_AERO, false, WETH)), 300);
        assertLt(_bps(eurc, _spot(EURC_AERO, false, EURC)), 300);
        assertLt(_bps(xaum, _spot(XAUM_V3, true, XAUM)), 300);
        assertLt(_bps(gbpa, _spot(GBPA_AERO, false, GBPA)), 300);
        assertLt(_bps(argus, _spot(ARGUS_V3, true, ARGUS)), 300);
    }

    /// @notice Measurement log for the report: each route pool's TWAP, spot, harmonic-mean liquidity, cardinality, and
    ///         the deviation of every two-pool pair against its band.
    function test_fork_report_routeData() public {
        _registerRoutes();
        address[6] memory quotes = [EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        for (uint256 i; i < 6; ++i) {
            (PricePool[] memory pools, uint16 band) = reg.pricePools(quotes[i]);
            console2.log("== quote", quotes[i], "band bps", band);
            for (uint256 j; j < pools.length; ++j) {
                uint256 p = _read(pools[j].reader, pools[j], quotes[i]);
                if (pools[j].kind == Kinds.UNI_V4_SPOT) {
                    console2.log("   v4 spot", p, "liquidity", PM.getLiquidity(PoolId.wrap(pools[j].poolId)));
                } else {
                    bool v3 = pools[j].kind == Kinds.UNI_V3_TWAP;
                    uint256 card;
                    if (v3) (,,, card,,,) = IUniV3PoolLike(pools[j].pool).slot0();
                    else (,,, card,,) = IAeroLitePoolLike(pools[j].pool).slot0();
                    console2.log("   twap", pools[j].pool, p);
                    console2.log("     harmonic L", _harmonicLiquidity(pools[j].pool, WINDOW), "cardinality", card);
                    console2.log("     spot", _spot(pools[j].pool, v3, quotes[i]));
                }
            }
            if (pools.length == 2) {
                uint256 a = _read(pools[0].reader, pools[0], quotes[i]);
                uint256 b = _read(pools[1].reader, pools[1], quotes[i]);
                console2.log("   pair deviation ppm", (a > b ? a - b : b - a) * 1e6 / (a < b ? a : b));
            }
        }
    }

    /// @notice R-QR-4 (v2.9): each v4 cross-check pool is registered by its full PoolKey and the derived id equals the
    ///         route table's id.
    function test_fork_R_QR_4_v4PoolKeyIdMatchesRouteTable() public {
        _registerRoutes();
        (PricePool[] memory e,) = reg.pricePools(EURC);
        assertEq(e[1].poolId, EURC_V4_ID);
        assertEq(PoolId.unwrap(_eurcKey().toId()), EURC_V4_ID);
        (PricePool[] memory a,) = reg.pricePools(ARGUS);
        assertEq(a[1].poolId, ARGUS_V4_ID);
        assertEq(PoolId.unwrap(_argusKey().toId()), ARGUS_V4_ID);
        assertEq(e[1].pool, address(PM));
    }

    /// @notice R-QR-4 (v2.9): a v4 pool with a non-zero hook is refused - here a real Portal 8 launch pool.
    function test_fork_R_QR_4_rejectsHookedV4Pool() public {
        PoolKey memory k = PoolKey(Currency.wrap(USDC), Currency.wrap(P8_TOKEN), 0x800000, 200, IHooks(P8_HOOK));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.V4PoolHasHook.selector, P8_HOOK));
        vm.prank(SAFE);
        reg.setPricePools(EURC, _two(_twap(AERO_LITE_FACTORY, EURC_AERO), _v4(k)), BAND_TIGHT);
    }

    /// @notice R-QR-3 / R-QR-4: Aero Lite's 6-field slot0 - the v3 reader cannot read an Aero Lite pool and the venue's
    ///         factory refuses the cross-registration; the Aero Lite reader reads it.
    function test_fork_R_QR_3_aeroLiteSixFieldSlot0() public {
        PriceRead memory r = PriceRead(WETH_AERO, 0, true, 18, 6, WINDOW, 1);
        vm.expectRevert();
        v3Reader.read(r);
        assertGt(aeroReader.read(r), 0);
        vm.expectRevert();
        vm.prank(SAFE);
        reg.setPricePools(WETH, _one(_twap(UNI_V3_FACTORY, WETH_AERO)), 0);
    }

    // ================================================================ R-QR-3 per-read checks on live pools
    /// @notice R-QR-3: a drained pool (harmonic-mean liquidity under its `minLiquidity`) and a low-cardinality pool
    ///         (cardinality < window + 1) are left out; the quote then prices from the remaining TWAP alone.
    function test_fork_R_QR_3_drainedAndLowCardinalityLeftOut() public {
        uint256 hl = _harmonicLiquidity(CIRBTC_AERO, WINDOW);
        PricePoolSpec memory v3 = _twap(UNI_V3_FACTORY, CIRBTC_V3);
        PricePoolSpec memory drained = _twap(AERO_LITE_FACTORY, CIRBTC_AERO);
        // casting is safe: a pool's harmonic-mean liquidity is a uint128 quantity (OracleLibrary.consult).
        // forge-lint: disable-next-line(unsafe-typecast)
        drained.minLiquidity = uint128(hl + 1);
        vm.prank(SAFE);
        reg.setPricePools(CIRBTC, _two(v3, drained), BAND_TIGHT);
        (uint256 p,, bool ok) = reg.priceUsd(CIRBTC);
        assertTrue(ok);
        (PricePool[] memory pools,) = reg.pricePools(CIRBTC);
        assertEq(p, _read(address(v3Reader), pools[0], CIRBTC), "priced from the v3 pool alone");

        (,,, uint16 card,,) = IAeroLitePoolLike(CIRBTC_AERO).slot0();
        PricePoolSpec memory lowCard = _twap(AERO_LITE_FACTORY, CIRBTC_AERO);
        lowCard.twapWindow = card; // needs card + 1
        vm.prank(SAFE);
        reg.setPricePools(CIRBTC, _two(v3, lowCard), BAND_TIGHT);
        (uint256 p2,, bool ok2) = reg.priceUsd(CIRBTC);
        assertTrue(ok2);
        assertEq(p2, p);

        // Both left out -> no price.
        PricePoolSpec memory v3Drained = _twap(UNI_V3_FACTORY, CIRBTC_V3);
        v3Drained.minLiquidity = type(uint128).max;
        vm.prank(SAFE);
        reg.setPricePools(CIRBTC, _two(v3Drained, lowCard), BAND_TIGHT);
        (,, bool ok3) = reg.priceUsd(CIRBTC);
        assertFalse(ok3);
    }

    /// @notice R-QR-3: two pools out of band are refused - the realistic attack: the EURC v4 cross-check pool's CURRENT
    ///         price is pushed ~2% inside a transaction; the 0.25% band refuses the launch price. (The two cirBTC TWAPs
    ///         agree to 0 ppm at FORK_BLOCK, so a live out-of-band pair does not exist there; the unit suite covers a
    ///         TWAP pair out of band.)
    function test_fork_R_QR_3_twoPoolsOutOfBandRefused() public {
        _registerRoutes();
        (,, bool okBefore) = reg.priceUsd(EURC);
        assertTrue(okBefore);
        V4Pusher pusher = new V4Pusher(PM);
        deal(EURC, address(pusher), 5_000_000e6);
        (uint160 sqrtP,,,) = PM.getSlot0(PoolId.wrap(EURC_V4_ID));
        pusher.push(_eurcKey(), false, -int256(5_000_000e6), uint160(uint256(sqrtP) * 101 / 100));
        uint256 v4After = _v4Spot(EURC_V4_ID, EURC);
        uint256 twapNow = _read(address(aeroReader), _eurcPools()[0], EURC);
        console2.log("EURC v4 spot after push", v4After, "aero TWAP", twapNow);
        assertGt(_bps(v4After, twapNow), BAND_TIGHT);
        (uint256 p,, bool ok) = reg.priceUsd(EURC);
        assertFalse(ok, "a v4 spot pushed out of band refuses the launch price");
        assertEq(p, 0);
    }

    function _eurcPools() internal view returns (PricePool[] memory pools) {
        (pools,) = reg.pricePools(EURC);
    }

    // ================================================================ R-QR-3 gas guard
    /// @notice R-QR-3 gas-starvation guard on live pools: for every gas limit, `priceUsd` either reverts or returns the
    ///         full-gas answer (cirBTC: two TWAPs; EURC: TWAP + v4; ARGUS: TWAP + v4).
    function test_fork_R_QR_3_gasStarvedCallerCannotForceFailedRead() public {
        _registerRoutes();
        address[3] memory qs = [CIRBTC, EURC, ARGUS];
        for (uint256 k; k < 3; ++k) {
            bytes memory call_ = abi.encodeCall(reg.priceUsd, (qs[k]));
            (bool s, bytes memory full) = address(reg).staticcall(call_);
            assertTrue(s);
            (,, bool fullOk) = abi.decode(full, (uint256, uint256, bool));
            assertTrue(fullOk);
            uint256 reverted;
            uint256 matched;
            for (uint256 g = 30_000; g < 500_000; g += 1_500) {
                (bool ok, bytes memory ret) = address(reg).staticcall{gas: g}(call_);
                if (!ok) {
                    ++reverted;
                    continue;
                }
                assertEq(keccak256(ret), keccak256(full), "gas-limited call returned a different answer");
                ++matched;
            }
            assertGt(reverted, 0);
            assertGt(matched, 0);
        }
    }

    // ================================================================ R-QR-7 shared bond price on live pools
    /// @notice R-QR-7: a failed bond-path read writes nothing: no storage change, no event, ok = false.
    function test_fork_R_QR_7_failedBondReadWritesNothing() public {
        _registerRoutes();
        (uint256 p0, bool ok0) = reg.refreshBondPrice(CIRBTC);
        assertTrue(ok0);
        (uint256 sp, uint256 at) = reg.bondPrice(CIRBTC);
        assertEq(sp, p0);
        assertEq(at, vm.getBlockNumber());
        vm.roll(vm.getBlockNumber() + 2_000);
        vm.mockCallRevert(CIRBTC_V3, abi.encodeWithSelector(ITwapPoolLike.observe.selector), "OLD");
        vm.recordLogs();
        (uint256 p, bool ok) = reg.bondPriceUsd(CIRBTC, 1_200);
        assertFalse(ok);
        assertEq(p, 0);
        assertEq(vm.getRecordedLogs().length, 0);
        (uint256 sp2, uint256 at2) = reg.bondPrice(CIRBTC);
        assertEq(sp2, sp);
        assertEq(at2, at);
    }

    /// @notice R-QR-7: a gas-starved bond-path read never stores anything wrong: for every gas limit it reverts, skips
    ///         with nothing written, or stores the full-gas price.
    function test_fork_R_QR_7_gasStarvedBondPath() public {
        _registerRoutes();
        uint256 snap0 = vm.snapshotState();
        (uint256 fullP, bool fullOk) = reg.refreshBondPrice(ARGUS);
        assertTrue(fullOk);
        vm.revertToState(snap0);
        uint256 skipped;
        uint256 stored;
        for (uint256 g = 30_000; g < 300_000; g += 3_000) {
            uint256 snap = vm.snapshotState();
            (bool s, bytes memory ret) = address(reg).call{gas: g}(abi.encodeCall(reg.refreshBondPrice, (ARGUS)));
            (uint256 sp, uint256 at) = reg.bondPrice(ARGUS);
            if (s) {
                (uint256 p, bool ok) = abi.decode(ret, (uint256, bool));
                if (ok) {
                    assertEq(p, fullP);
                    assertEq(sp, fullP);
                    ++stored;
                } else {
                    assertEq(at, 0);
                    ++skipped;
                }
            } else {
                assertEq(at, 0);
            }
            vm.revertToState(snap);
        }
        assertGt(skipped, 0);
        assertGt(stored, 0);
    }

    /// @notice R-QR-7: two launches on one quote within the interval cause ONE pool read.
    function test_fork_R_QR_7_oneReadPerInterval() public {
        _registerRoutes();
        vm.expectCall(WETH_AERO, abi.encodeWithSelector(ITwapPoolLike.observe.selector), 1);
        (uint256 a, bool okA) = reg.bondPriceUsd(WETH, 120);
        vm.roll(vm.getBlockNumber() + 120);
        (uint256 b, bool okB) = reg.bondPriceUsd(WETH, 120);
        assertTrue(okA && okB);
        assertEq(a, b);
    }

    // ================================================================ gas per pool read (§0 item 7)
    /// @notice R-QR-3 / §0 item 7: gas per pool read, COLD, on every route pool, at the 600 s window and at the
    ///         largest window its cardinality allows (worst-case binary search). Every read must fit the cap.
    function test_fork_R_QR_3_gasPerPoolRead() public {
        _registerRoutes();
        address[6] memory quotes = [EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        uint256 cap = reg.priceReadGasCap();
        uint256 worst;
        for (uint256 i; i < 6; ++i) {
            (PricePool[] memory pools,) = reg.pricePools(quotes[i]);
            for (uint256 j; j < pools.length; ++j) {
                uint256 g600 = _coldReadGas(pools[j], quotes[i], pools[j].twapWindow);
                uint256 gMax = g600;
                if (pools[j].kind != Kinds.UNI_V4_SPOT) {
                    uint256 card;
                    if (pools[j].kind == Kinds.UNI_V3_TWAP) (,,, card,,,) = IUniV3PoolLike(pools[j].pool).slot0();
                    else (,,, card,,) = IAeroLitePoolLike(pools[j].pool).slot0();
                    // casting is safe: values are bounded by construction in this test.
                    // forge-lint: disable-next-line(unsafe-typecast)
                    gMax = _coldReadGas(pools[j], quotes[i], uint32(card - 1));
                }
                console2.log(pools[j].kind == Kinds.UNI_V4_SPOT ? "v4 " : "twap", pools[j].pool);
                console2.log("   gas @600s / @max window", g600, gMax);
                if (gMax > worst) worst = gMax;
                if (g600 > worst) worst = g600;
                assertLt(g600, cap);
                assertLt(gMax, cap);
            }
        }
        console2.log("worst cold read gas", worst, "cap", cap);
        console2.log("margin under the default cap (gas)", cap - worst);
    }

    /// @notice R-QR-3 / §0 item 7, worst case: ANYONE can raise a pool's observation cardinality (up to 65,535), which
    ///         deepens `observe`'s binary search. Each TWAP route pool is re-measured with its cardinality forced to
    ///         65,535 (slot0 field written directly; the unwritten observations read as uninitialised, as after a
    ///         real `increaseObservationCardinalityNext`). The cap must hold here too, or a griefer could push a
    ///         quote's only pool over the cap and stop its pricing.
    function test_fork_R_QR_3_gasAtMaxCardinality() public {
        _registerRoutes();
        address[6] memory quotes = [EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        uint256 cap = reg.priceReadGasCap();
        uint256 worst;
        for (uint256 i; i < 6; ++i) {
            (PricePool[] memory pools,) = reg.pricePools(quotes[i]);
            for (uint256 j; j < pools.length; ++j) {
                if (pools[j].kind == Kinds.UNI_V4_SPOT) continue;
                uint256 snap = vm.snapshotState();
                _forceCardinality(pools[j].pool, pools[j].kind == Kinds.UNI_V3_TWAP);
                uint256 g600 = _coldReadGasOrMax(pools[j], quotes[i], WINDOW);
                uint256 g3600 = _coldReadGasOrMax(pools[j], quotes[i], 3_600);
                console2.log("max-cardinality twap", pools[j].pool);
                console2.log("   gas @600s / @3600s", g600, g3600);
                if (g600 != type(uint256).max && g600 > worst) worst = g600;
                if (g3600 != type(uint256).max && g3600 > worst) worst = g3600;
                vm.revertToState(snap);
            }
        }
        console2.log("worst cold read gas at cardinality 65,535", worst, "cap", cap);
        // v2.11 (C23): passes under the DEFAULT cap, with the margin reported.
        assertEq(cap, reg.DEFAULT_PRICE_READ_GAS_CAP(), "measured under the v2.11 default");
        console2.log("margin under the default cap (gas)", cap - worst);
        console2.log("margin under the default cap (bps of cap)", (cap - worst) * 10_000 / cap);
        assertLt(worst, cap);
    }

    /// @dev Finds slot0 (the storage word whose low 160 bits are the live sqrtPriceX96) and sets observationCardinality
    ///      (bits 200-215, after sqrtPrice 160 | tick 24 | index 16) to 65,535.
    function _forceCardinality(address pool, bool v3) internal {
        uint160 sqrtP;
        if (v3) (sqrtP,,,,,,) = IUniV3PoolLike(pool).slot0();
        else (sqrtP,,,,,) = IAeroLitePoolLike(pool).slot0();
        for (uint256 slot; slot < 64; ++slot) {
            uint256 w = uint256(vm.load(pool, bytes32(slot)));
            // casting is intended: compare the low 160 bits of the word (slot0's sqrtPriceX96 field).
            // forge-lint: disable-next-line(unsafe-typecast)
            if (uint160(w) == sqrtP) {
                w = (w & ~(uint256(0xffff) << 200)) | (uint256(0xffff) << 200);
                vm.store(pool, bytes32(slot), bytes32(w));
                uint256 card;
                if (v3) (,,, card,,,) = IUniV3PoolLike(pool).slot0();
                else (,,, card,,) = IAeroLitePoolLike(pool).slot0();
                assertEq(card, 65_535);
                return;
            }
        }
        revert("slot0 not found");
    }

    /// @dev Like `_coldReadGas`, but a read that reverts (e.g. `observe` 'OLD') returns type(uint256).max.
    function _coldReadGasOrMax(PricePool memory pp, address quote, uint32 window) internal returns (uint256 used) {
        PriceRead memory r =
            PriceRead(pp.pool, pp.poolId, pp.quoteIsToken0, reg.decimals(quote), pp.usdDecimals, window, 1);
        vm.cool(pp.reader);
        vm.cool(pp.pool);
        uint256 g0 = gasleft();
        try IArgusV6PriceReader(pp.reader).read(r) returns (uint256) {
            used = g0 - gasleft();
        } catch {
            used = type(uint256).max;
        }
    }

    function _coldReadGas(PricePool memory pp, address quote, uint32 window) internal returns (uint256 used) {
        PriceRead memory r = PriceRead(
            pp.pool, pp.poolId, pp.quoteIsToken0, reg.decimals(quote), pp.usdDecimals,
            pp.kind == Kinds.UNI_V4_SPOT ? 0 : window, 1
        );
        vm.cool(pp.reader);
        vm.cool(pp.pool);
        uint256 g0 = gasleft();
        IArgusV6PriceReader(pp.reader).read(r);
        used = g0 - gasleft();
    }

    /// @notice Measured end-to-end `priceUsd` gas per quote (cold), for the report.
    function test_fork_report_priceUsdGas() public {
        _registerRoutes();
        address[7] memory quotes = [USDC, EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        for (uint256 i; i < 7; ++i) {
            (PricePool[] memory pools,) = reg.pricePools(quotes[i]);
            vm.cool(address(reg));
            for (uint256 j; j < pools.length; ++j) {
                vm.cool(pools[j].pool);
                vm.cool(pools[j].reader);
            }
            uint256 g0 = gasleft();
            reg.priceUsd(quotes[i]);
            console2.log(quotes[i], "priceUsd gas", g0 - gasleft());
        }
    }

    // ================================================================ R-FR-1 / R-FR-2 on Arc's PoolManager
    /// @notice R-FR-1 / R-FR-2 on the real PoolManager: the router holds EURC 6909 claims, `redeem` burns them and
    ///         takes the ERC-20 out of the PoolManager's reserves, then the 80/20 split and both withdrawals.
    ///         (EURC, because `0x3600` transfers need Arc's USDC precompiles, which a local fork does not have.)
    function test_fork_R_FR_2_redeemOnArcPoolManager() public {
        ArgusV6FeeRouter router = new ArgusV6FeeRouter(SAFE, PM, address(0xB0B), address(0x7EA));
        uint256 id = Currency.wrap(EURC).toId();
        stdstore.target(address(PM)).sig("balanceOf(address,uint256)").with_key(address(router)).with_key(id)
            .checked_write(uint256(1_000e6));
        uint256 pmBefore = IERC20(EURC).balanceOf(address(PM));
        router.redeem(EURC);
        assertEq(PM.balanceOf(address(router), id), 0);
        assertEq(IERC20(EURC).balanceOf(address(router)), 1_000e6);
        assertEq(IERC20(EURC).balanceOf(address(PM)), pmBefore - 1_000e6);
        router.distribute(EURC);
        router.withdraw(RouterLeg.BUYBACK, EURC);
        router.withdraw(RouterLeg.TEAM, EURC);
        assertEq(IERC20(EURC).balanceOf(address(0xB0B)), 800e6);
        assertEq(IERC20(EURC).balanceOf(address(0x7EA)), 200e6);
    }

    function unlockCallback(bytes calldata) external pure returns (bytes memory) {
        return "";
    }
}
