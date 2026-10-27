// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {ArgusV6LineControl} from "../../../src/ArgusV6LineControl.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6FeeRouter} from "../../../src/ArgusV6FeeRouter.sol";
import {ArgusV6BasketFactory} from "../../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Zap} from "../../../src/ArgusV6Zap.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6PriceReader} from "../../../src/interfaces/IArgusV6PriceReader.sol";
import {IArgusV6BasketFactory} from "../../../src/interfaces/IArgusV6Baskets.sol";
import {QuoteKind, PricePoolSpec, PricePool, PriceRead, VenueKind} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Spec v2.18 §0 item 10b / §0.10 / §10 steps 3-4: the approved deploy config, applied exactly, on an Arc
///         mainnet fork at the block it was measured at (23,926,200, the line's pin). Only the quotes with
///         `admitAtDeploy` true are admitted: five since run A17 (M, 2026-10-27): Tooling D1 I2 admitted all seven, run
///         A12 takes WETH out (its pool under its floor at run A11's head; admitted later by the Safe, runbook 6.4),
///         run A17 takes GBPA out (its Aero Lite pool drained to Aero's new factory, run A16b; runbook 6.4 too).
///         Reads docs/portal9/deploy/portal9-deploy-config.json (written by tools/deploy-config/measure.py), deploys
///         LineControl + QuoteRegistry + the three readers + FeeRouter + BasketFactory + Zap, applies every value in the
///         file, and checks: every quote prices ok (and every registered pool reads on its own, so a two-pool quote
///         cannot hide a broken pool), every standard basket creates and prices within 0.5% of its expected USD value,
///         and a cold bond refresh on every quote stays under the price-read gas cap (R-QR-3, R-QR-4, R-QR-7, R-BSK-2,
///         R-BSK-3, R-BSK-5, R-LC-2, R-LC-3, R-LC-5).
///         The Safe, pauser and router wallets are null in the file (the Safe's to fill before P7); placeholders here.
contract ArgusV6DeployConfigTest is Test {
    uint256 constant PIN = 23_926_200;
    uint256 constant TOLERANCE_BPS = 50; // 0.5%
    address constant SAFE = address(0x5AFE);
    address constant PAUSER = address(0x9A05E);
    address constant BUYBACK = address(0xB0B0);
    address constant TEAM = address(0x7EA0);
    address constant USDC = 0x3600000000000000000000000000000000000000;

    string json;
    ArgusV6LineControl lineControl;
    ArgusV6QuoteRegistry reg;
    ArgusV6FeeRouter router;
    ArgusV6BasketFactory basketFactory;
    ArgusV6Zap zap;
    string[] quoteOrder;
    address[] baskets;

    function setUp() public {
        json = vm.readFile(string.concat(vm.projectRoot(), "/../docs/portal9/deploy/portal9-deploy-config.json"));
        assertEq(vm.parseJsonUint(json, ".measuredAtBlock"), PIN, "config measured at the pin");
        vm.createSelectFork(ArcForkRpc.url(), PIN);
        assertEq(block.chainid, vm.parseJsonUint(json, ".chainId"));
        ArcUsdc.install();
        quoteOrder = vm.parseJsonStringArray(json, ".quoteOrder");
        _deploy();
        _applyLine();
        _applyRegistry();
        _applyBaskets();
    }

    // ================================================================ deploy + apply (the JSON, exactly)
    function _deploy() internal {
        IPoolManager pm = IPoolManager(vm.parseJsonAddress(json, ".addresses.poolManager"));
        lineControl = new ArgusV6LineControl(SAFE, PAUSER);
        reg = new ArgusV6QuoteRegistry(SAFE, vm.parseJsonAddress(json, ".addresses.argusFeeOnTransferException"));
        router = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        basketFactory = new ArgusV6BasketFactory(SAFE, IArgusV6QuoteRegistry(address(reg)));
        zap = new ArgusV6Zap(SAFE, pm, IArgusV6BasketFactory(address(basketFactory)));
        vm.startPrank(SAFE);
        reg.setBasketFactory(address(basketFactory));
        router.setBasketFactory(address(basketFactory));
        vm.stopPrank();
    }

    function _applyLine() internal {
        vm.startPrank(SAFE);
        lineControl.setLaunchFee(vm.parseJsonUint(json, ".line.launchFee"));
        lineControl.setTreasuryBps(uint16(vm.parseJsonUint(json, ".line.treasuryBps")));
        uint256 n = _len(".line.dexFactories");
        for (uint256 i; i < n; ++i) {
            string memory p = string.concat(".line.dexFactories[", vm.toString(i), "]");
            lineControl.addDexFactory(
                vm.parseJsonAddress(json, string.concat(p, ".factory")),
                VenueKind(vm.parseJsonUint(json, string.concat(p, ".kindId")))
            );
        }
        address[] memory wl = vm.parseJsonAddressArray(json, ".zapPoolWhitelist");
        for (uint256 i; i < wl.length; ++i) {
            zap.setPoolWhitelisted(wl[i], true);
        }
        vm.stopPrank();
    }

    function _applyRegistry() internal {
        vm.startPrank(SAFE);
        uint256 nv = _len(".priceVenues");
        for (uint256 i; i < nv; ++i) {
            string memory kind = vm.parseJsonString(json, string.concat(".priceVenues[", vm.toString(i), "].kind"));
            assertLe(bytes(kind).length, 32, kind);
            // casting to 'bytes32' is safe because the kind ids are <= 32-byte string literals (checked above).
            // forge-lint: disable-next-line(unsafe-typecast)
            bytes32 k = bytes32(bytes(kind));
            address reader = k == Kinds.UNI_V3_TWAP
                ? address(new ArgusV6UniV3TwapReader())
                : k == Kinds.AERO_LITE_TWAP
                    ? address(new ArgusV6AeroLiteTwapReader())
                    : address(new ArgusV6UniV4SpotReader());
            assertTrue(k == Kinds.UNI_V3_TWAP || k == Kinds.AERO_LITE_TWAP || k == Kinds.UNI_V4_SPOT, kind);
            reg.setPriceReader(k, reader);
            reg.setPriceVenue(
                vm.parseJsonAddress(json, string.concat(".priceVenues[", vm.toString(i), "].factory")), k, true
            );
        }
        reg.setPriceReadGasCap(vm.parseJsonUint(json, ".priceReadGasCap"));
        for (uint256 i; i < quoteOrder.length; ++i) {
            if (!_atDeploy(i)) continue;
            string memory q = string.concat(".quotes.", quoteOrder[i]);
            reg.admitQuote(
                vm.parseJsonAddress(json, string.concat(q, ".address")),
                QuoteKind.TOKEN,
                vm.parseJsonBool(json, string.concat(q, ".isUsd")),
                vm.parseJsonUint(json, string.concat(q, ".minCrankRaw")),
                uint8(vm.parseJsonUint(json, string.concat(q, ".flags")))
            );
        }
        for (uint256 i; i < quoteOrder.length; ++i) {
            if (!_atDeploy(i)) continue;
            string memory q = string.concat(".quotes.", quoteOrder[i]);
            if (vm.parseJsonBool(json, string.concat(q, ".isUsd"))) continue;
            reg.setPricePools(
                vm.parseJsonAddress(json, string.concat(q, ".address")),
                _specs(q),
                uint16(vm.parseJsonUint(json, string.concat(q, ".maxDeviationBps")))
            );
        }
        vm.stopPrank();
    }

    /// @dev v2.18 §0.10: whether `quoteOrder[i]` is admitted at deploy.
    function _atDeploy(uint256 i) internal view returns (bool) {
        return vm.parseJsonBool(json, string.concat(".quotes.", quoteOrder[i], ".admitAtDeploy"));
    }

    /// @dev Length of the JSON array at `path`.
    function _len(string memory path) internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(path, "[", vm.toString(n), "]"))) {
            ++n;
        }
    }

    function _specs(string memory q) internal view returns (PricePoolSpec[] memory s) {
        uint256 n = _len(string.concat(q, ".pricePools"));
        s = new PricePoolSpec[](n);
        for (uint256 j; j < n; ++j) {
            string memory p = string.concat(q, ".pricePools[", vm.toString(j), "]");
            s[j].factory = vm.parseJsonAddress(json, string.concat(p, ".factory"));
            s[j].pool = vm.parseJsonAddress(json, string.concat(p, ".pool"));
            s[j].twapWindow = uint32(vm.parseJsonUint(json, string.concat(p, ".twapWindow")));
            s[j].minLiquidity = uint128(vm.parseJsonUint(json, string.concat(p, ".minLiquidity")));
            s[j].v4Key = PoolKey(
                Currency.wrap(vm.parseJsonAddress(json, string.concat(p, ".v4Key.currency0"))),
                Currency.wrap(vm.parseJsonAddress(json, string.concat(p, ".v4Key.currency1"))),
                uint24(vm.parseJsonUint(json, string.concat(p, ".v4Key.fee"))),
                int24(vm.parseJsonInt(json, string.concat(p, ".v4Key.tickSpacing"))),
                IHooks(vm.parseJsonAddress(json, string.concat(p, ".v4Key.hooks")))
            );
        }
    }

    /// @dev R-BSK-2 through the real factory: the Safe holds and approves one basket's worth for the test transfer.
    function _applyBaskets() internal {
        uint256 n = _len(".baskets");
        for (uint256 i; i < n; ++i) {
            string memory b = string.concat(".baskets[", vm.toString(i), "]");
            address[] memory cs = vm.parseJsonAddressArray(json, string.concat(b, ".constituentAddresses"));
            uint256[] memory us = vm.parseJsonUintArray(json, string.concat(b, ".unitAmounts"));
            for (uint256 j; j < cs.length; ++j) {
                if (cs[j] == USDC) ArcUsdc.give6(SAFE, us[j]);
                else deal(cs[j], SAFE, us[j]);
                vm.prank(SAFE);
                IERC20(cs[j]).approve(address(basketFactory), us[j]);
            }
            vm.prank(SAFE);
            baskets.push(
                basketFactory.create(
                    cs,
                    us,
                    vm.parseJsonString(json, string.concat(b, ".name")),
                    vm.parseJsonString(json, string.concat(b, ".symbol"))
                )
            );
        }
    }

    // ================================================================ checks
    /// @notice R-LC-2 / R-LC-3 / R-LC-5 and the Zap whitelist, as in the file.
    function test_deployConfig_lineValues() public view {
        assertEq(lineControl.launchFee(), 0, "launchFee 0 (R-LC-5)");
        assertEq(lineControl.treasuryBps(), 3_000, "treasuryBps 3000 (R-LC-2)");
        (bool okV3, VenueKind kV3) = lineControl.dexFactories(0xf0db7b58379503491d857dB50AC9ece64c653918);
        (bool okAero, VenueKind kAero) = lineControl.dexFactories(0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03);
        (bool okV2, VenueKind kV2) = lineControl.dexFactories(0x89e5DB8B5aA49aA85AC63f691524311AEB649eba);
        assertTrue(okV3 && okAero && okV2, "R-LC-3 initial set");
        assertEq(uint8(kV3), uint8(VenueKind.V3_FEE));
        assertEq(uint8(kAero), uint8(VenueKind.CL_TICKSPACING));
        assertEq(uint8(kV2), uint8(VenueKind.V2));
        assertEq(reg.priceReadGasCap(), 150_000, "R-QR-3 default cap");
        assertEq(router.buybackBps(), vm.parseJsonUint(json, ".line.buybackBps"), "R-FR-2 default 8,000");
        // Every non-USD constituent of every standard basket has its primary (Uniswap-v3-style) pool whitelisted, and
        // nothing else is (v2.16 Q6: no v4 legs).
        address[] memory wl = vm.parseJsonAddressArray(json, ".zapPoolWhitelist");
        uint256 legs;
        for (uint256 i; i < baskets.length; ++i) {
            (address[] memory cs,) = reg.basketParts(baskets[i]);
            for (uint256 j; j < cs.length; ++j) {
                if (reg.isUsd(cs[j])) continue;
                (PricePool[] memory pools,) = reg.pricePools(cs[j]);
                assertTrue(zap.isWhitelisted(pools[0].pool), "constituent leg whitelisted");
                ++legs;
            }
        }
        for (uint256 i; i < wl.length; ++i) {
            assertTrue(zap.isWhitelisted(wl[i]));
        }
        assertEq(wl.length, legs, "whitelist = the constituent legs, nothing more");
    }

    /// @notice R-QR-3 / R-QR-4: every quote prices ok at the pin, at the price the file recorded, and every registered
    ///         pool reads on its own under the cap (a two-pool quote would otherwise price from one pool and hide the
    ///         other). The stored pools are exactly the file's.
    function test_deployConfig_everyQuotePricesOk() public {
        uint256 cap = reg.priceReadGasCap();
        for (uint256 i; i < quoteOrder.length; ++i) {
            if (!_atDeploy(i)) continue;
            string memory q = string.concat(".quotes.", quoteOrder[i]);
            address quote = vm.parseJsonAddress(json, string.concat(q, ".address"));
            assertEq(reg.decimals(quote), vm.parseJsonUint(json, string.concat(q, ".decimals")), quoteOrder[i]);
            assertEq(reg.minCrankRaw(quote), vm.parseJsonUint(json, string.concat(q, ".minCrankRaw")), quoteOrder[i]);
            (uint256 price,, bool ok) = reg.priceUsd(quote);
            assertTrue(ok, string.concat(quoteOrder[i], " prices ok"));
            uint256 recorded = vm.parseJsonUint(json, string.concat(q, ".priceUsd1e18AtPin"));
            assertApproxEqRel(price, recorded, 1e14, string.concat(quoteOrder[i], " price = the file's (0.01%)"));
            // minCrankRaw is $1 of the quote at that price, rounded up (R-QR-1, §0 item 12).
            uint8 dec = reg.decimals(quote);
            assertEq(
                reg.minCrankRaw(quote), (10 ** (uint256(dec) + 18) + recorded - 1) / recorded, "minCrankRaw = ceil($1)"
            );
            emit log_named_decimal_uint(string.concat(quoteOrder[i], " priceUsd"), price, 18);

            (PricePool[] memory pools,) = reg.pricePools(quote);
            PricePoolSpec[] memory specs = reg.isUsd(quote) ? new PricePoolSpec[](0) : _specs(q);
            assertEq(pools.length, specs.length);
            for (uint256 j; j < pools.length; ++j) {
                assertEq(pools[j].twapWindow, specs[j].twapWindow);
                assertEq(pools[j].minLiquidity, specs[j].minLiquidity);
                PriceRead memory r = PriceRead(
                    pools[j].pool,
                    pools[j].poolId,
                    pools[j].quoteIsToken0,
                    dec,
                    pools[j].usdDecimals,
                    pools[j].twapWindow,
                    pools[j].minLiquidity
                );
                vm.cool(pools[j].pool);
                vm.cool(pools[j].reader);
                uint256 g = gasleft();
                uint256 p = IArgusV6PriceReader(pools[j].reader).read(r);
                g -= gasleft();
                assertGt(p, 0);
                assertLt(g, cap, "one cold pool read under the cap");
                emit log_named_uint(string.concat(quoteOrder[i], " pool ", vm.toString(j), " cold read gas"), g);
            }
        }
    }

    /// @notice Tooling D1 I2 (M, 2026-10-07): all seven quotes were admitted at deploy. XAUM and GBPA (v2.18 Q2 / Q3's
    ///         exclusions, the $10k window and trade-count tests) are `admitAtDeploy` true with no `notAdmittedReason`,
    ///         one TWAP pool each, and the registry admits them like the others. Run A12 (M, 2026-10-25): WETH is NOT
    ///         admitted at deploy (`admitAtDeploy` false, a `notAdmittedReason`, its route still measured: one pool), so
    ///         six quotes are admitted and the registry does not admit WETH; EURC prices from two TWAP pools, band 25.
    ///         Run A17 (M, 2026-10-27): GBPA is NOT admitted at deploy either (the same shape as WETH's), so five are;
    ///         EURC prices from its Uniswap v3 fee-500 pool alone, band 0 (the Aero Lite pool drained, run A16b).
    ///         (The function keeps its indexed name; the count it pins is the config's.)
    function test_deployConfig_allSevenAdmitted() public view {
        address xaum = 0x178b01f61CBeA1D2a5581Fe1621Be607835EC349;
        address gbpa = 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b;
        address weth = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
        assertEq(vm.parseJsonAddress(json, ".quotes.WETH.address"), weth);
        assertFalse(vm.parseJsonBool(json, ".quotes.WETH.admitAtDeploy"), "WETH not at deploy (run A12)");
        assertTrue(vm.keyExistsJson(json, ".quotes.WETH.notAdmittedReason"), "WETH carries its reason (run A12)");
        assertFalse(reg.admitted(weth), "WETH not admitted (run A12)");
        assertEq(_len(".quotes.WETH.pricePools"), 1, "WETH's route is still measured (one pool)");
        assertEq(_len(".quotes.EURC.pricePools"), 1, "EURC: its v3 pool alone (run A17; two in run A12)");
        assertEq(
            vm.parseJsonAddress(json, ".quotes.EURC.pricePools[0].pool"),
            0x6fd5F2fb831940DcD61A98c5B3aCB7D8C6f3bFc1,
            "EURC's pool: Uniswap v3 fee 500 (run A17)"
        );
        assertEq(vm.parseJsonUint(json, ".quotes.EURC.maxDeviationBps"), 0, "EURC band 0: one pool (run A17)");
        assertEq(vm.parseJsonAddress(json, ".quotes.XAUM.address"), xaum);
        assertEq(vm.parseJsonAddress(json, ".quotes.GBPA.address"), gbpa);
        assertTrue(vm.parseJsonBool(json, ".quotes.XAUM.admitAtDeploy"), "XAUM at deploy (Tooling D1 I2)");
        assertFalse(vm.parseJsonBool(json, ".quotes.GBPA.admitAtDeploy"), "GBPA not at deploy (run A17)");
        assertFalse(vm.keyExistsJson(json, ".quotes.XAUM.notAdmittedReason"));
        assertTrue(vm.keyExistsJson(json, ".quotes.GBPA.notAdmittedReason"), "GBPA carries its reason (run A17)");
        assertTrue(reg.admitted(xaum), "XAUM admitted");
        assertFalse(reg.admitted(gbpa), "GBPA not admitted (run A17)");
        assertEq(_len(".quotes.XAUM.pricePools"), 1);
        assertEq(_len(".quotes.GBPA.pricePools"), 1, "GBPA's route is still measured (one pool)");
        uint256 admittedCount;
        for (uint256 i; i < quoteOrder.length; ++i) {
            address quote = vm.parseJsonAddress(json, string.concat(".quotes.", quoteOrder[i], ".address"));
            assertEq(_atDeploy(i), quote != weth && quote != gbpa, quoteOrder[i]); // every quote but WETH, GBPA (A17)
            assertEq(reg.admitted(quote), _atDeploy(i), quoteOrder[i]);
            if (_atDeploy(i)) ++admittedCount;
        }
        assertEq(admittedCount, 5, "five quotes at deploy (Tooling D1 I2 minus WETH, run A12, and GBPA, run A17)");
    }

    /// @notice R-BSK-2 / R-BSK-3: every standard basket creates through the Safe-only factory and prices within 0.5% of
    ///         its expected USD value; its admission `minCrankRaw` is $1 of basket (v2.16 Q3).
    function test_deployConfig_basketsCreateAndPrice() public {
        uint256 n = _len(".baskets");
        assertEq(baskets.length, n);
        assertGt(n, 0);
        for (uint256 i; i < n; ++i) {
            string memory b = string.concat(".baskets[", vm.toString(i), "]");
            assertTrue(basketFactory.isBasket(baskets[i]));
            assertEq(uint8(reg.kind(baskets[i])), uint8(QuoteKind.BASKET));
            (uint256 price,, bool ok) = reg.priceUsd(baskets[i]);
            assertTrue(ok, "basket prices ok");
            uint256 expected = vm.parseJsonUint(json, string.concat(b, ".expectedUsd1e18"));
            assertApproxEqRel(price, expected, TOLERANCE_BPS * 1e14, "basket within 0.5% of its expected USD value");
            assertApproxEqRel(
                reg.minCrankRaw(baskets[i]),
                vm.parseJsonUint(json, string.concat(b, ".expectedMinCrankRaw")),
                TOLERANCE_BPS * 1e14,
                "basket minCrankRaw = $1 of basket"
            );
            emit log_named_decimal_uint(
                string.concat(vm.parseJsonString(json, string.concat(b, ".name")), " priceUsd"), price, 18
            );
        }
    }

    /// @notice R-QR-7 / R-QR-3: a cold, forced bond refresh on every quote (and every basket) succeeds and stays under
    ///         the price-read gas cap per pool it reads.
    function test_deployConfig_bondRefreshUnderGasCap() public {
        uint256 cap = reg.priceReadGasCap();
        for (uint256 i; i < quoteOrder.length; ++i) {
            if (!_atDeploy(i)) continue;
            address quote = vm.parseJsonAddress(json, string.concat(".quotes.", quoteOrder[i], ".address"));
            uint256 g = _coldRefresh(quote);
            assertLt(g, cap, string.concat(quoteOrder[i], " bond refresh under the cap"));
            emit log_named_uint(string.concat(quoteOrder[i], " cold bond refresh gas"), g);
        }
        for (uint256 i; i < baskets.length; ++i) {
            (address[] memory cs,) = reg.basketParts(baskets[i]);
            uint256 reads;
            for (uint256 j; j < cs.length; ++j) {
                if (!reg.isUsd(cs[j])) ++reads;
            }
            uint256 g = _coldRefresh(baskets[i]);
            assertLt(g, cap * reads, "basket bond refresh under the cap per constituent read");
            emit log_named_uint(string.concat(IERC20Sym(baskets[i]).symbol(), " cold bond refresh gas"), g);
        }
    }

    /// @dev From the clean post-setup state each time (no shared price stored yet: the worst case, zero-to-nonzero
    ///      writes), with every account the refresh touches cooled.
    function _coldRefresh(address quote) internal returns (uint256 g) {
        uint256 snap = vm.snapshotState();
        vm.cool(address(reg));
        vm.cool(quote);
        address[] memory parts = new address[](1);
        parts[0] = quote;
        if (reg.kind(quote) == QuoteKind.BASKET) (parts,) = reg.basketParts(quote);
        for (uint256 j; j < parts.length; ++j) {
            vm.cool(parts[j]);
            if (reg.isUsd(parts[j])) continue;
            (PricePool[] memory pools,) = reg.pricePools(parts[j]);
            vm.cool(pools[0].pool);
            vm.cool(pools[0].reader);
        }
        g = gasleft();
        (uint256 price, bool ok) = reg.refreshBondPrice(quote);
        g -= gasleft();
        assertTrue(ok, "bond refresh ok");
        assertGt(price, 0);
        vm.revertToState(snap);
    }
}

interface IERC20Sym {
    function symbol() external view returns (string memory);
}
