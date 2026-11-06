// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6LaunchMath} from "../../../src/libraries/ArgusV6LaunchMath.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec} from "../../../src/types/ArgusV6Types.sol";
import {P8, IP8Curve, IP8RouteRegistry, P8QuoteEconomics} from "../P8DiffPortal8.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R16b D-CURVE-4 (DIFFERENTIAL_PLAN §2, live, REPORT-ONLY): for each Portal 8 quote, Portal 8's registry start
///         (`economicsFor(q).startFdvQuote` at 23,926,200, through the deployed `tickForFdv`) against V6's start for
///         the same quote (`anchorTicks($2,500, $45,000, priceUsd(q))` with the V6 QuoteRegistry pricing it through the
///         R-QR-4 routes of `test/p1a/fork/ArgusV6PricingFork.t.sol`). It documents how far a Portal 9 launch opens
///         from a Portal 8 one; the only assertions are that both lines produce a start and that V6's is the USD
///         target to within one spacing (R-MCAP-2).
contract P8DiffCurveLiveForkTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address constant XAUM = 0x178b01f61CBeA1D2a5581Fe1621Be607835EC349;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address constant GBPA = 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b;
    address constant WETH_AERO = 0x6F302dECb49fB30B2D2c609BDD16e04e7Dd096FC;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;
    address constant CIRBTC_V3 = 0x82916bee18fCEF517B26C72d7Cb5F13694E1dB41;
    address constant CIRBTC_AERO = 0xd945cAEe4635BcD7FB8A9fA74dC1D0c4C1472782;
    address constant ARGUS_V3 = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    address constant XAUM_V3 = 0x5E82892d361A6C680027A97da2280064B8FC8A52;
    address constant GBPA_AERO = 0x5e9331bf2731887556F7064CEBCA00BA6d0b02AE;

    /// @dev `ArgusV6Portal.sol:96-97` (R-MCAP-1, hard-coded).
    uint256 constant START_MCAP_USD = 2_500e18;
    uint256 constant BOND_MCAP_USD = 45_000e18;

    ArgusV6QuoteRegistry reg;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), P8.FORK_BLOCK);
        assertEq(block.chainid, 5042);
        reg = new ArgusV6QuoteRegistry(SAFE, ARGUS);
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(new ArgusV6UniV3TwapReader()));
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(new ArgusV6AeroLiteTwapReader()));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(new ArgusV6UniV4SpotReader()));
        reg.setPriceVenue(UNI_V3_FACTORY, Kinds.UNI_V3_TWAP, true);
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(PM, Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        reg.admitQuote(CIRBTC, QuoteKind.TOKEN, false, 1_000, 0);
        reg.admitQuote(XAUM, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(WETH, QuoteKind.TOKEN, false, 3e14, 0);
        reg.admitQuote(ARGUS, QuoteKind.TOKEN, false, 1e18, reg.FLAG_FEE_ON_TRANSFER());
        reg.admitQuote(GBPA, QuoteKind.TOKEN, false, 0.75e6, 0);
        reg.setPricePools(WETH, _one(_twap(AERO_LITE_FACTORY, WETH_AERO)), 0);
        reg.setPricePools(
            EURC,
            _two(
                _twap(AERO_LITE_FACTORY, EURC_AERO),
                _v4(PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0))))
            ),
            25
        );
        reg.setPricePools(CIRBTC, _two(_twap(UNI_V3_FACTORY, CIRBTC_V3), _twap(AERO_LITE_FACTORY, CIRBTC_AERO)), 25);
        reg.setPricePools(
            ARGUS,
            _two(
                _twap(UNI_V3_FACTORY, ARGUS_V3),
                _v4(PoolKey(Currency.wrap(USDC), Currency.wrap(ARGUS), 9_850, 99, IHooks(address(0))))
            ),
            500
        );
        reg.setPricePools(XAUM, _one(_twap(UNI_V3_FACTORY, XAUM_V3)), 0);
        reg.setPricePools(GBPA, _one(_twap(AERO_LITE_FACTORY, GBPA_AERO)), 0);
        vm.stopPrank();
    }

    function _twap(address factory, address pool) internal pure returns (PricePoolSpec memory s) {
        s.factory = factory;
        s.pool = pool;
        s.twapWindow = 600;
        s.minLiquidity = 1;
    }

    function _v4(PoolKey memory key) internal pure returns (PricePoolSpec memory s) {
        s.factory = PM;
        s.v4Key = key;
        s.minLiquidity = 1;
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

    /// @dev USD (1e18) market cap of the whole supply opening at pool tick `t` (quote = currency1 orientation).
    function _mcapAtTick(int24 t, uint256 price, uint8 dec) internal pure returns (uint256) {
        uint256 s = TickMath.getSqrtPriceAtTick(t);
        // quote-raw per token-raw = s^2 / 2^192; mcap = that * 1e27 / 10^dec * price.
        uint256 pX96 = (s * s) >> 96; // fits: s < 2^160 at these ticks (start ticks are far below MAX)
        return FullMath.mulDiv(pX96 * 1e27 / 10 ** dec, price, 1 << 96);
    }

    /// @notice D-CURVE-4: report Portal 8's and V6's start tick and opening USD market cap per quote (quote =
    ///         currency1 orientation; the other is its negation on both lines up to D-CURVE-1's boundary tick).
    function test_DCURVE4_liveStartReport() public view {
        address[7] memory qs = [USDC, EURC, CIRBTC, XAUM, WETH, ARGUS, GBPA];
        string[7] memory names = ["USDC", "EURC", "cirBTC", "XAUM", "WETH", "ARGUS", "GBPA"];
        uint256 compared;
        for (uint256 i; i < qs.length; ++i) {
            P8QuoteEconomics memory e = IP8RouteRegistry(P8.ROUTE_REGISTRY).economicsFor(qs[i]);
            (uint256 price,, bool ok) = reg.priceUsd(qs[i]);
            uint8 dec = reg.decimals(qs[i]);
            if (e.startFdvQuote == 0 || !ok) {
                console2.log(names[i], "skipped: Portal 8 economics or V6 price missing", e.startFdvQuote, ok ? 1 : 0);
                continue;
            }
            assertEq(e.decimals, dec, "both lines see the same decimals");
            int24 v5s = IP8Curve(P8.CURVE).tickForFdv(true, P8.SUPPLY, e.startFdvQuote, P8.SPACING);
            int24 v5b = IP8Curve(P8.CURVE).tickForFdv(true, P8.SUPPLY, e.bondFdvQuote, P8.SPACING);
            (int24 v6s, int24 v6b) = ArgusV6LaunchMath.anchorTicks(
                START_MCAP_USD, BOND_MCAP_USD, price, dec, false
            );
            uint256 usd5 = _mcapAtTick(v5s, price, dec);
            uint256 usd6 = _mcapAtTick(v6s, price, dec);
            console2.log(string.concat("D-CURVE-4 ", names[i]), "price USD e18", price);
            console2.log("  Portal 8 start/bond tick", vm.toString(v5s), vm.toString(v5b));
            console2.log("  V6       start/bond tick", vm.toString(v6s), vm.toString(v6b));
            console2.log("  start tick V6 - P8", vm.toString(int256(v6s) - int256(v5s)));
            console2.log("  opening mcap USD e18: P8, V6", usd5, usd6);
            // R-MCAP-2: V6 opens at or above $2,500 and within one spacing (1.0001^200 ~ 2.02%) of it.
            assertGe(usd6 * 10_000, 2_500e18 * 9_999, "V6 opens at (to rounding) or above $2,500");
            assertLe(usd6, 2_500e18 * 10_203 / 10_000, "and within one spacing");
            ++compared;
        }
        console2.log("D-CURVE-4 quotes compared", compared);
        assertGt(compared, 0, "n > 0");
    }
}
