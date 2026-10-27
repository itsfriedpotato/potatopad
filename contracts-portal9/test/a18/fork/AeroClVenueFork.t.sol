// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6QuoteRegistry} from "../../../src/ArgusV6QuoteRegistry.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {IArgusV6PriceReader} from "../../../src/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6PriceMath} from "../../../src/libraries/ArgusV6PriceMath.sol";
import {IAeroLitePoolLike, ITwapPoolLike} from "../../../src/interfaces/external/IPriceVenues.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead} from "../../../src/types/ArgusV6Types.sol";
import {Portal9ArcConstants as ArcK} from "../../../script/Portal9ArcConstants.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice Run A18 item 5(a) (M's run-A18 brief, 2026-10-27; runbook 6.7): Aero's full-launch CL factory 0x7F83 as a
///         POST-DEPLOY price venue, proven on an Arc fork at block 28,173,121 (after Aero's full launch and run A16b's
///         head 28,070,266; the block run A18's venue pins were read at; not the rehearsal pin). Test files only: no
///         `src/` change. (1) The venue's pins (`Portal9ArcConstants.postDeployVenues()`) are what the chain holds: the
///         factory's code hash, its `poolImplementation()` and that code hash, and every pool's code (the EIP-1167
///         clone). (2) The deployed `ArgusV6AeroLiteTwapReader` confirms 0x7F83's EURC, cirBTC, WETH and GBPA pools
///         against the factory, and its TWAP read equals the price computed here from each pool's own `observe()`
///         (the arithmetic-mean tick, floored, through TickMath and `usdPerWholeToken`) and refuses a floor above the
///         window's harmonic-mean liquidity computed here. (3) A QuoteRegistry built from the committed config's
///         constructor arguments (its Safe is null in the committed config: a stand-in Safe, as every fork test) with
///         0x7F83 approved by `setPriceVenue(0x7F83, AERO_LITE_TWAP, true)` from its owner, as the runbook 6.7 batch
///         does, then the planned route changes (runbook 6.5, "After 6.7"): EURC [v3 primary, 0x7F83's EURC pool],
///         band 25; cirBTC [v3 primary, 0x7F83's pool], band 25; both price and refresh their bond; the registry
///         refuses GBPA's pool when it fails the floor. Read-only: nothing is broadcast. RPC: ARC_RPC_URL only.
contract AeroClVenueForkTest is Test {
    uint256 constant FORK_BLOCK = 28_173_121;
    address constant SAFE = address(0x5AFE); // the committed config's addresses.safe is null until Potato supplies it
    string constant CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";

    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    address constant USDC = 0x3600000000000000000000000000000000000000;
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address constant WETH = 0x128cC466B61f542da60c70e3aA11c10e19B84EDB;
    address constant GBPA = 0xbBe6aAB0Ed76e90AeA0d1cd978EC231c8AdCDF8b;

    // 0x7F83's QUOTE/USDC pools (run A16b; getPool at FORK_BLOCK, run A18)
    address constant NEW_EURC = 0x6F57B4C22155ceF09F17184c954f227FF0493742;
    address constant NEW_CIRBTC = 0x86A68d86465bCf19779454e1b4d31368740503c7;
    address constant NEW_WETH = 0xAd5eea00214715cce97cdc4D0D13E9Ee2B57EacE;
    address constant NEW_GBPA = 0xF343caBe8bF938a7E413824CAea37bFD7aFA9708;
    uint32 constant NEW_WINDOW = 600; // the deploy floor (MIN_TWAP_WINDOW_S); every pool's cardinality is 900

    ArcK.KnownVenue venue;
    ArgusV6QuoteRegistry reg;
    ArgusV6UniV3TwapReader v3Reader;
    ArgusV6AeroLiteTwapReader aeroReader;
    string json;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(block.chainid, 5042);
        ArcK.KnownVenue[] memory post = ArcK.postDeployVenues();
        assertEq(post.length, 1);
        venue = post[0];
        json = vm.readFile(string.concat(vm.projectRoot(), CONFIG));
        // The committed config's constructor arguments (Portal9DeployBase `_lineSpec`: QuoteRegistry(safe, the ARGUS
        // fee-on-transfer exception)).
        reg = new ArgusV6QuoteRegistry(SAFE, vm.parseJsonAddress(json, ".addresses.argusFeeOnTransferException"));
        v3Reader = new ArgusV6UniV3TwapReader();
        aeroReader = new ArgusV6AeroLiteTwapReader();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3Reader));
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aeroReader));
        reg.setPriceVenue(UNI_V3_FACTORY, Kinds.UNI_V3_TWAP, true); // bundle 1's deploy venue
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, _uint(".quotes.USDC.minCrankRaw"), 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, _uint(".quotes.EURC.minCrankRaw"), 0);
        reg.admitQuote(CIRBTC, QuoteKind.TOKEN, false, _uint(".quotes.cirBTC.minCrankRaw"), 0);
        reg.admitQuote(GBPA, QuoteKind.TOKEN, false, _uint(".quotes.GBPA.minCrankRaw"), 0); // runbook 6.4, later
        vm.stopPrank();
    }

    // ================================================================ helpers
    function _uint(string memory path) internal view returns (uint256) {
        return vm.parseUint(vm.parseJsonString(json, path));
    }

    /// @dev The committed config's pool `i` of `sym` as a spec (the v3 primaries keep their committed window and floor).
    function _committed(string memory sym, uint256 i) internal view returns (PricePoolSpec memory s) {
        string memory p = string.concat(".quotes.", sym, ".pricePools[", vm.toString(i), "]");
        s.factory = vm.parseJsonAddress(json, string.concat(p, ".factory"));
        s.pool = vm.parseJsonAddress(json, string.concat(p, ".pool"));
        s.twapWindow = uint32(vm.parseJsonUint(json, string.concat(p, ".twapWindow")));
        s.minLiquidity = uint128(vm.parseUint(vm.parseJsonString(json, string.concat(p, ".minLiquidity"))));
    }

    function _new(address pool, uint128 minLiquidity) internal view returns (PricePoolSpec memory s) {
        s.factory = venue.factory;
        s.pool = pool;
        s.twapWindow = NEW_WINDOW;
        s.minLiquidity = minLiquidity;
    }

    /// @dev The pool's own TWAP maths at `window`: (the floored arithmetic-mean tick, the harmonic-mean liquidity), as
    ///      OracleLibrary.consult computes them from `observe([window, 0])`.
    function _observed(address pool, uint32 window) internal view returns (int24 meanTick, uint256 harmonic) {
        uint32[] memory ago = new uint32[](2);
        ago[0] = window;
        (int56[] memory tc, uint160[] memory spl) = ITwapPoolLike(pool).observe(ago);
        int56 d = tc[1] - tc[0];
        // casting is safe: a mean tick over the window is within the pool's tick range (|t| <= 887,272).
        // forge-lint: disable-next-line(unsafe-typecast)
        meanTick = int24(d / int56(uint56(window)));
        if (d < 0 && d % int56(uint56(window)) != 0) meanTick--;
        uint160 sd;
        unchecked {
            sd = spl[1] - spl[0];
        }
        harmonic = sd == 0 ? type(uint256).max : (uint256(window) * type(uint160).max) / (uint256(sd) << 32);
    }

    function _decimals(address t) internal view returns (uint8) {
        (bool ok, bytes memory r) = t.staticcall(abi.encodeWithSignature("decimals()"));
        require(ok && r.length == 32, "decimals");
        return abi.decode(r, (uint8));
    }

    function _two(PricePoolSpec memory a, PricePoolSpec memory b) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](2);
        (s[0], s[1]) = (a, b);
    }

    function _one(PricePoolSpec memory a) internal pure returns (PricePoolSpec[] memory s) {
        s = new PricePoolSpec[](1);
        s[0] = a;
    }

    // ================================================================ (1) the pins are the chain's
    /// @notice The factory's code, its pool implementation and its code, and each of the four pools' code (the EIP-1167
    ///         clone of the implementation) equal the pins arc_constants.py KNOWN_VENUES measured (block 28,173,121).
    function test_A18_theVenuePinsAreWhatTheChainHolds() public view {
        assertEq(venue.factory, 0x7F83235643181E440433400a027618Cd50879751);
        assertEq(venue.kind, "AERO_LITE_TWAP");
        assertEq(venue.factory.codehash, venue.factoryCodeHash, "factory code");
        (bool ok, bytes memory r) = venue.factory.staticcall(abi.encodeWithSignature("poolImplementation()"));
        assertTrue(ok);
        assertEq(abi.decode(r, (address)), venue.poolImplementation, "poolImplementation()");
        assertEq(venue.poolImplementation.codehash, venue.poolImplementationCodeHash, "implementation code");
        bytes memory clone =
            abi.encodePacked(hex"363d3d373d3d3d363d73", venue.poolImplementation, hex"5af43d82803e903d91602b57fd5bf3");
        assertEq(keccak256(clone), venue.poolCodeHash, "the clone's code hash");
        address[4] memory pools = [NEW_EURC, NEW_CIRBTC, NEW_WETH, NEW_GBPA];
        for (uint256 i; i < 4; ++i) {
            assertEq(pools[i].codehash, venue.poolCodeHash, vm.toString(pools[i]));
        }
    }

    // ================================================================ (2) the reader on the new venue
    /// @notice `confirm` accepts each of 0x7F83's four QUOTE/USDC pools against 0x7F83 (and refuses it against Aero
    ///         Lite's factory); `read` equals the price from each pool's own observe() maths and refuses a floor above
    ///         the window's harmonic-mean liquidity. Also decodes 0x7F83's slot0 with the reader's six-field shape.
    function test_A18_theAeroReaderConfirmsAndReadsTheNewVenuesPools() public {
        address[4] memory pools = [NEW_EURC, NEW_CIRBTC, NEW_WETH, NEW_GBPA];
        address[4] memory quotes = [EURC, CIRBTC, WETH, GBPA];
        for (uint256 i; i < 4; ++i) {
            PricePoolSpec memory s = _new(pools[i], 1);
            (address pool, bytes32 id, address t0, address t1) = aeroReader.confirm(venue.factory, s);
            assertEq(pool, pools[i]);
            assertEq(id, bytes32(0));
            assertTrue((t0 == quotes[i] && t1 == USDC) || (t0 == USDC && t1 == quotes[i]), "a QUOTE/USDC pool");
            vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector); // not Aero Lite's pool
            aeroReader.confirm(0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03, s);
            (,,, uint16 card,,) = IAeroLitePoolLike(pools[i]).slot0();
            assertGe(card, NEW_WINDOW + 1, "cardinality");

            (int24 meanTick, uint256 harmonic) = _observed(pools[i], NEW_WINDOW);
            bool q0 = t0 == quotes[i];
            uint8 qd = _decimals(quotes[i]);
            uint256 want = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(meanTick), q0, qd, 6);
            uint256 got = aeroReader.read(PriceRead(pool, bytes32(0), q0, qd, 6, NEW_WINDOW, 1));
            assertEq(got, want, vm.toString(pools[i]));
            console2.log("0x7F83 pool", pools[i]);
            console2.log("  TWAP USD 1e18 over 600 s", got);
            console2.log("  harmonic-mean L over 600 s", harmonic);
            if (harmonic < type(uint128).max) {
                // casting is safe: harmonic < type(uint128).max on the line above.
                // forge-lint: disable-next-line(unsafe-typecast)
                uint128 h = uint128(harmonic);
                assertEq(aeroReader.read(PriceRead(pool, bytes32(0), q0, qd, 6, NEW_WINDOW, h)), want); // at the floor
                vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.LiquidityTooLow.selector, harmonic, h + 1));
                aeroReader.read(PriceRead(pool, bytes32(0), q0, qd, 6, NEW_WINDOW, h + 1));
            }
        }
    }

    // ================================================================ (3) the registry, the venue approved, the planned routes
    /// @notice Before the venue batch, the registry refuses a pool on 0x7F83 (VenueNotApproved); after
    ///         setPriceVenue(0x7F83, AERO_LITE_TWAP, true) from its owner, EURC [v3 primary, 0x7F83's EURC pool] and
    ///         cirBTC [v3 primary, 0x7F83's cirBTC pool], each band 25, price and refresh their bond.
    function test_A18_theRegistryPricesTheTwoPoolRoutesAfterTheVenueApproval() public {
        PricePoolSpec memory eurcV3 = _committed("EURC", 0); // the v3 fee-500 pool, window 960, its committed floor
        PricePoolSpec memory cirbtcV3 = _committed("cirBTC", 0); // the v3 primary, window 600, its committed floor
        assertEq(eurcV3.factory, UNI_V3_FACTORY);
        assertEq(cirbtcV3.factory, UNI_V3_FACTORY);
        (, uint256 hE) = _observed(NEW_EURC, NEW_WINDOW);
        (, uint256 hC) = _observed(NEW_CIRBTC, NEW_WINDOW);
        require(hE < type(uint128).max && hC < type(uint128).max, "an empty window");
        // casting is safe: both are under type(uint128).max (the line above); a floor a quarter of the pool's harmonic L.
        // forge-lint: disable-next-line(unsafe-typecast)
        PricePoolSpec memory eurcNew = _new(NEW_EURC, uint128(hE / 4));
        // forge-lint: disable-next-line(unsafe-typecast)
        PricePoolSpec memory cirbtcNew = _new(NEW_CIRBTC, uint128(hC / 4));

        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.VenueNotApproved.selector, venue.factory));
        reg.setPricePools(EURC, _two(eurcV3, eurcNew), 25);

        vm.prank(SAFE); // runbook 6.7: the one call of the venue batch
        reg.setPriceVenue(venue.factory, Kinds.AERO_LITE_TWAP, true);
        (bool approved, bytes32 kind) = reg.priceVenues(venue.factory);
        assertTrue(approved);
        assertEq(kind, Kinds.AERO_LITE_TWAP);
        // the batch's argument, bytes32(bytes("AERO_LITE_TWAP")) (venues.py, verify_batch.py b32)
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(kind, bytes32("AERO_LITE_TWAP"));

        vm.startPrank(SAFE);
        reg.setPricePools(EURC, _two(eurcV3, eurcNew), 25);
        reg.setPricePools(CIRBTC, _two(cirbtcV3, cirbtcNew), 25);
        vm.stopPrank();
        (PricePool[] memory ep, uint16 eb) = reg.pricePools(EURC);
        assertEq(ep.length, 2);
        assertEq(ep[0].pool, eurcV3.pool); // the v3 pool stays primary (the bond rule, runbook 6.5)
        assertEq(ep[1].pool, NEW_EURC);
        assertEq(ep[1].reader, address(aeroReader));
        assertEq(eb, 25);

        // the two legs of each route, as the registry reads them (logged: the band is 25 bps)
        uint256 eV3 = v3Reader.read(PriceRead(ep[0].pool, bytes32(0), ep[0].quoteIsToken0, _decimals(EURC), 6, ep[0].twapWindow, 1));
        uint256 eNew = aeroReader.read(PriceRead(ep[1].pool, bytes32(0), ep[1].quoteIsToken0, _decimals(EURC), 6, ep[1].twapWindow, 1));
        console2.log("EURC v3 leg / 0x7F83 leg (USD 1e18)", eV3, eNew);
        (uint256 pE,, bool okE) = reg.priceUsd(EURC);
        assertTrue(okE, "priceUsd(EURC)");
        (uint256 pC,, bool okC) = reg.priceUsd(CIRBTC);
        assertTrue(okC, "priceUsd(cirBTC)");
        (uint256 bE, bool bokE) = reg.refreshBondPrice(EURC);
        (uint256 bC, bool bokC) = reg.refreshBondPrice(CIRBTC);
        assertTrue(bokE && bokC, "refreshBondPrice");
        assertGt(bE, 0);
        assertGt(bC, 0);
        console2.log("EURC USD 1e18 (mean of v3 and 0x7F83)", pE);
        console2.log("EURC bond price (v3 primary)", bE);
        console2.log("cirBTC USD 1e18 (mean of v3 and 0x7F83)", pC);
        console2.log("cirBTC bond price (v3 primary)", bC);
    }

    /// @notice GBPA on its 0x7F83 pool (runbook 6.4, once it passes run A18's rules): registered after the venue
    ///         approval, the registry refuses its price and its bond while the pool fails the floor, and prices it when
    ///         the floor is under the pool's harmonic-mean liquidity. With GBPA's committed floor, the outcome follows
    ///         the pool's own harmonic L at this block (logged).
    function test_A18_theRegistryRefusesGbpasPoolWhenItFailsTheFloor() public {
        vm.prank(SAFE);
        reg.setPriceVenue(venue.factory, Kinds.AERO_LITE_TWAP, true);
        (, uint256 h) = _observed(NEW_GBPA, NEW_WINDOW);
        uint128 committedFloor = uint128(vm.parseUint(vm.parseJsonString(json, ".quotes.GBPA.pricePools[0].minLiquidity")));
        console2.log("GBPA 0x7F83 pool harmonic-mean L over 600 s", h);
        console2.log("GBPA committed floor (its Aero Lite pool)", committedFloor);

        vm.prank(SAFE);
        reg.setPricePools(GBPA, _one(_new(NEW_GBPA, committedFloor)), 0); // registration checks no liquidity
        (, , bool ok) = reg.priceUsd(GBPA);
        (, bool bok) = reg.refreshBondPrice(GBPA);
        assertEq(ok, h >= committedFloor, "priceUsd follows the floor");
        assertEq(bok, h >= committedFloor, "refreshBondPrice follows the floor");

        require(h < type(uint128).max - 1, "an empty window");
        vm.prank(SAFE);
        // casting is safe: h < type(uint128).max - 1 (the require above).
        // forge-lint: disable-next-line(unsafe-typecast)
        reg.setPricePools(GBPA, _one(_new(NEW_GBPA, uint128(h) + 1)), 0); // just above: refused
        (, , ok) = reg.priceUsd(GBPA);
        (, bok) = reg.refreshBondPrice(GBPA);
        assertFalse(ok, "a floor above the window's harmonic L refuses the price");
        assertFalse(bok, "and the bond");
        vm.prank(SAFE);
        // forge-lint: disable-next-line(unsafe-typecast)
        reg.setPricePools(GBPA, _one(_new(NEW_GBPA, uint128(h))), 0); // at it: priced
        (, , ok) = reg.priceUsd(GBPA);
        assertTrue(ok, "a floor at the window's harmonic L prices");
    }
}
