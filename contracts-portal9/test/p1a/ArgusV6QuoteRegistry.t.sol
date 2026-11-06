// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {stdStorage, StdStorage} from "forge-std/StdStorage.sol";
import {Vm} from "forge-std/Vm.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6PriceReader} from "../../src/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {ArgusV6UniV3TwapReader} from "../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6AeroLiteTwapReader} from "../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceMath} from "../../src/libraries/ArgusV6PriceMath.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePool, PricePoolSpec, PriceRead} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "./mocks/MockTokens.sol";
import {
    MockTwapPoolBase,
    MockUniV3Pool,
    MockAeroLitePool,
    MockUniV3Factory,
    MockAeroLiteFactory,
    MockKindReader
} from "./mocks/PriceVenueMocks.sol";

/// @notice Unit tests for ArgusV6QuoteRegistry and the three readers: R-QR-1 ... R-QR-7 (the liquidity monitor is off-chain and not tested here).
///         Venues are mocks shaped like Arc's (v3 slot0 7 fields, Aero Lite 6); v4 is a fresh v4-core PoolManager.
contract ArgusV6QuoteRegistryTest is Test {
    using StateLibrary for IPoolManager;

    address constant SAFE = address(0x5AFE);
    address constant EVE = address(0xE7E);
    // Fixed addresses so both token orderings are exercised: QLO < USDC < QHI.
    address constant QLO = address(0x1000); // 8 decimals, token0 against USDC
    address constant USDC = address(0x5000); // 6 decimals, the $1 quote
    address constant QHI = address(0x9000); // 18 decimals, token1 against USDC
    address constant Q6 = address(0x9100); // 6 decimals, token1 against USDC
    address constant ARGUS_LIKE = address(0x9200); // the fee-on-transfer exception

    ArgusV6QuoteRegistry reg;
    ArgusV6UniV3TwapReader v3Reader;
    ArgusV6AeroLiteTwapReader aeroReader;
    ArgusV6UniV4SpotReader v4Reader;
    MockUniV3Factory v3f;
    MockAeroLiteFactory aerof;
    PoolManager pm;

    MockUniV3Pool v3Lo; // QLO/USDC
    MockAeroLitePool aeroLo; // QLO/USDC
    MockUniV3Pool v3Hi; // USDC/QHI
    MockAeroLitePool aeroHi; // USDC/QHI
    MockUniV3Pool v3Hi2; // USDC/QHI, a third pool (fee 3000)
    MockUniV3Pool v3Q6; // USDC/Q6
    PoolKey v4KeyHi; // USDC/QHI, hookless

    function setUp() public {
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Low", "QLO", uint8(8)), QLO);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("High", "QHI", uint8(18)), QHI);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Six", "Q6", uint8(6)), Q6);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Argus", "ARGUS", uint8(18)), ARGUS_LIKE);

        reg = new ArgusV6QuoteRegistry(SAFE, ARGUS_LIKE);
        v3Reader = new ArgusV6UniV3TwapReader();
        aeroReader = new ArgusV6AeroLiteTwapReader();
        v4Reader = new ArgusV6UniV4SpotReader();
        v3f = new MockUniV3Factory();
        aerof = new MockAeroLiteFactory();
        pm = new PoolManager(address(this));

        v3Lo = new MockUniV3Pool(QLO, USDC, 500);
        aeroLo = new MockAeroLitePool(QLO, USDC, 50);
        v3Hi = new MockUniV3Pool(USDC, QHI, 500);
        aeroHi = new MockAeroLitePool(USDC, QHI, 1);
        v3Hi2 = new MockUniV3Pool(USDC, QHI, 3_000);
        v3Q6 = new MockUniV3Pool(USDC, Q6, 100);
        v3f.register(v3Lo);
        v3f.register(v3Hi);
        v3f.register(v3Hi2);
        v3f.register(v3Q6);
        aerof.register(aeroLo);
        aerof.register(aeroHi);

        v4KeyHi = PoolKey({
            currency0: Currency.wrap(USDC),
            currency1: Currency.wrap(QHI),
            fee: 3_000,
            tickSpacing: 60,
            hooks: IHooks(address(0))
        });
        pm.initialize(v4KeyHi, TickMath.getSqrtPriceAtTick(0));
        _setV4Liquidity(v4KeyHi, 1e18);

        vm.startPrank(SAFE);
        // v2.10: the three day-1 kinds are simply the first registered (kind + reader), then their factories approved.
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3Reader));
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aeroReader));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4Reader));
        reg.setPriceVenue(address(v3f), Kinds.UNI_V3_TWAP, true);
        reg.setPriceVenue(address(aerof), Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(pm), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(QLO, QuoteKind.TOKEN, false, 1e3, 0);
        reg.admitQuote(QHI, QuoteKind.TOKEN, false, 1e18, 0);
        reg.admitQuote(Q6, QuoteKind.TOKEN, false, 1e6, 0);
        vm.stopPrank();
    }

    // ================================================================ helpers
    function _twap(address factory, address pool, uint32 window, uint128 minLiq)
        internal
        pure
        returns (PricePoolSpec memory s)
    {
        s.factory = factory;
        s.pool = pool;
        s.twapWindow = window;
        s.minLiquidity = minLiq;
    }

    function _v4(PoolKey memory key, uint128 minLiq) internal view returns (PricePoolSpec memory s) {
        s.factory = address(pm);
        s.v4Key = key;
        s.minLiquidity = minLiq;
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

    function _three(PricePoolSpec memory a, PricePoolSpec memory b, PricePoolSpec memory c)
        internal
        pure
        returns (PricePoolSpec[] memory s)
    {
        s = new PricePoolSpec[](3);
        s[0] = a;
        s[1] = b;
        s[2] = c;
    }

    function _set(address quote, PricePoolSpec[] memory specs, uint16 band) internal {
        vm.prank(SAFE);
        reg.setPricePools(quote, specs, band);
    }

    function _stateSlot(PoolKey memory key) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(PoolId.unwrap(key.toId()), StateLibrary.POOLS_SLOT));
    }

    function _setV4Liquidity(PoolKey memory key, uint128 liq) internal {
        vm.store(address(pm), bytes32(uint256(_stateSlot(key)) + StateLibrary.LIQUIDITY_OFFSET), bytes32(uint256(liq)));
    }

    function _setV4Tick(PoolKey memory key, int24 tick) internal {
        vm.store(address(pm), _stateSlot(key), bytes32(uint256(TickMath.getSqrtPriceAtTick(tick))));
    }

    /// @dev The registry's price for a pool at `tick`, computed independently of the reader.
    function _expected(int24 tick, bool quoteIsToken0, uint8 qd, uint8 ud) internal pure returns (uint256) {
        return ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(tick), quoteIsToken0, qd, ud);
    }

    function _price(address quote) internal view returns (uint256 p, bool ok) {
        (p,, ok) = reg.priceUsd(quote);
    }

    // ================================================================ R-QR-1 admission and fields
    /// @notice R-QR-1: admission reads decimals and symbol from the token; fields read back; symbol registered.
    function test_R_QR_1_admitReadsTokenFields() public view {
        assertTrue(reg.admitted(QLO));
        assertFalse(reg.revoked(QLO));
        assertEq(reg.decimals(QLO), 8);
        assertEq(reg.decimals(QHI), 18);
        assertEq(reg.decimals(USDC), 6);
        assertEq(uint8(reg.kind(QLO)), uint8(QuoteKind.TOKEN));
        assertEq(reg.symbolHash(QLO), keccak256("QLO"));
        assertTrue(reg.isQuoteSymbol(keccak256("USDC")));
        assertTrue(reg.isQuoteSymbol(keccak256("QHI")));
        assertFalse(reg.isQuoteSymbol(keccak256("NOPE")));
        assertTrue(reg.isUsd(USDC));
        assertFalse(reg.isUsd(QLO));
        assertEq(reg.minCrankRaw(QHI), 1e18);
        assertEq(reg.flags(QLO), 0);
        assertEq(reg.priceSourceHash(QLO), bytes32(0)); // no pools yet
    }

    /// @notice R-QR-1: the event carries every admitted field.
    function test_R_QR_1_admitEvent() public {
        address t = address(0xA000);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("T", "TTT", uint8(18)), t);
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.QuoteAdmitted(t, QuoteKind.TOKEN, false, 18, keccak256("TTT"), 5, 0);
        vm.prank(SAFE);
        reg.admitQuote(t, QuoteKind.TOKEN, false, 5, 0);
    }

    /// @notice R-QR-1: refusals - twice, no code, zero address, zero minCrankRaw, >18 decimals.
    function test_R_QR_1_admitRefusals() public {
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.AlreadyAdmitted.selector, QLO));
        reg.admitQuote(QLO, QuoteKind.TOKEN, false, 1, 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NoCode.selector, address(0xDEAD1)));
        reg.admitQuote(address(0xDEAD1), QuoteKind.TOKEN, false, 1, 0);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        reg.admitQuote(address(0), QuoteKind.TOKEN, false, 1, 0);
        address t = address(0xA001);
        vm.stopPrank();
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("T", "T19", uint8(19)), t);
        vm.startPrank(SAFE);
        vm.expectRevert(IArgusV6QuoteRegistry.ZeroMinCrankRaw.selector);
        reg.admitQuote(t, QuoteKind.TOKEN, false, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.UnsupportedDecimals.selector, uint8(19)));
        reg.admitQuote(t, QuoteKind.TOKEN, false, 1, 0);
        vm.stopPrank();
    }

    /// @notice R-QR-1 / R-BSK-2 (P2b): kind BASKET is never admitted through `admitQuote`; only the BasketFactory's
    ///         `create` admits a basket (test/p2b).
    function test_R_QR_1_basketKindOnlyViaFactory() public {
        address t = address(0xA002);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("B", "BSK", uint8(18)), t);
        vm.expectRevert(IArgusV6QuoteRegistry.BasketViaFactoryOnly.selector);
        vm.prank(SAFE);
        reg.admitQuote(t, QuoteKind.BASKET, false, 1, 0);
    }

    // ================================================================ R-QR-6 admission rules
    /// @notice R-QR-6: REBASING is never admitted; FEE_ON_TRANSFER only for the quote named at deploy (ARGUS).
    function test_R_QR_6_flags() public {
        address t = address(0xA003);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("R", "RBS", uint8(18)), t);
        uint8 rebasing = reg.FLAG_REBASING();
        uint8 fot = reg.FLAG_FEE_ON_TRANSFER();
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmissible.selector, t, rebasing));
        reg.admitQuote(t, QuoteKind.TOKEN, false, 1, rebasing);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmissible.selector, t, fot));
        reg.admitQuote(t, QuoteKind.TOKEN, false, 1, fot);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.UnknownFlags.selector, uint8(4)));
        reg.admitQuote(t, QuoteKind.TOKEN, false, 1, 4);
        // The ARGUS exception: admitted by name with FEE_ON_TRANSFER declared...
        reg.admitQuote(ARGUS_LIKE, QuoteKind.TOKEN, false, 1, fot);
        assertEq(reg.flags(ARGUS_LIKE), fot);
        assertEq(reg.feeOnTransferException(), ARGUS_LIKE);
        // ...but never if it also rebases.
        vm.stopPrank();
        ArgusV6QuoteRegistry reg2 = new ArgusV6QuoteRegistry(SAFE, ARGUS_LIKE);
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmissible.selector, ARGUS_LIKE, uint8(fot | rebasing))
        );
        vm.prank(SAFE);
        reg2.admitQuote(ARGUS_LIKE, QuoteKind.TOKEN, false, 1, fot | rebasing);
    }

    /// @notice R-QR-1 / §5 step 3 (v2.10, M): the symbol check is EXACT BYTES, case-sensitive. Only the exact ticker of
    ///         an admitted quote is refused; lookalikes (case, suffix, whitespace, unicode) are allowed, as memes.
    function test_R_QR_1_symbolCheckExactBytes() public view {
        assertTrue(reg.isQuoteSymbol(keccak256(bytes("USDC"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes("usdc"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes("Usdc"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes("USDC.e"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes("USDC "))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes(unicode"ᑌSᗪᑕ"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes(unicode"ƆᗡS∩"))));
        assertFalse(reg.isQuoteSymbol(keccak256(bytes("ARGUS"))), "ARGUS_LIKE is not admitted in setUp");
    }

    /// @notice R-QR-3 (v2.10): the counter-asset is an admitted `isUsd` quote (USDC `0x3600` on Arc). A v4 pool keyed on
    ///         native currency (`address(0)`) is refused even when hookless and initialised: `address(0)` can never be
    ///         admitted. Also: the gas cap default and overhead are the v2.11 numbers.
    function test_R_QR_3_nativeCounterRefusedAndCap() public {
        PoolKey memory nativeKey = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(QHI),
            fee: 3_000,
            tickSpacing: 60,
            hooks: IHooks(address(0))
        });
        pm.initialize(nativeKey, TickMath.getSqrtPriceAtTick(0));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.CounterNotUsd.selector, address(0)));
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _v4(nativeKey, 1)), 30);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        vm.prank(SAFE);
        reg.admitQuote(address(0), QuoteKind.TOKEN, true, 1, 0);
        assertEq(reg.priceReadGasCap(), 150_000, "v2.11 default");
        assertEq(reg.PRICE_READ_GAS_OVERHEAD(), 10_000);
    }

    // ================================================================ R-QR-2 Safe-only setters with old/new events
    /// @notice R-QR-2: every setter is Safe-only.
    function test_R_QR_2_everySetterSafeOnly() public {
        PricePoolSpec[] memory specs = _one(_twap(address(v3f), address(v3Lo), 600, 1));
        vm.startPrank(EVE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.admitQuote(QLO, QuoteKind.TOKEN, false, 1, 0);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setRevoked(QLO, true);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setRevoked(QLO, false);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setMinCrankRaw(QLO, 1);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setPriceVenue(address(v3f), Kinds.UNI_V3_TWAP, false);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3Reader));
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setPricePools(QLO, specs, 0);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setPriceReadGasCap(150_000);
        vm.stopPrank();
    }

    /// @notice R-QR-3 (v2.11, dev review C23; §7 row "Set the price-read gas cap"): default 150,000 + 10,000 overhead;
    ///         `setPriceReadGasCap` is Safe-only, instant, bounded to [150,000, 500,000] inclusive (Delta D1, I5: the
    ///         floor was 120,000), and emits the old and new values. A repeat of the current value is allowed and emits.
    function test_R_QR_3_priceReadGasCapSetter() public {
        assertEq(reg.priceReadGasCap(), 150_000);
        assertEq(reg.DEFAULT_PRICE_READ_GAS_CAP(), 150_000);
        assertEq(reg.MIN_PRICE_READ_GAS_CAP(), 150_000);
        assertEq(reg.MAX_PRICE_READ_GAS_CAP(), 500_000);
        assertEq(reg.PRICE_READ_GAS_OVERHEAD(), 10_000);

        vm.prank(EVE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        reg.setPriceReadGasCap(200_000);

        uint256[5] memory bad = [uint256(0), 120_000, 149_999, 500_001, type(uint256).max];
        for (uint256 i; i < 5; ++i) {
            vm.prank(SAFE);
            vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.PriceReadGasCapOutOfRange.selector, bad[i]));
            reg.setPriceReadGasCap(bad[i]);
        }
        assertEq(reg.priceReadGasCap(), 150_000, "a refused value changes nothing");

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceReadGasCapSet(150_000, 150_000);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(150_000);
        assertEq(reg.priceReadGasCap(), 150_000);

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceReadGasCapSet(150_000, 500_000);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(500_000);
        assertEq(reg.priceReadGasCap(), 500_000);

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceReadGasCapSet(500_000, 500_000);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(500_000);
    }

    /// @notice Delta D1 (I5, owner ruling 2026-10-08): the floor is 150,000. 149,999 reverts, 150,000 passes, and the
    ///         default (also the deploy config's `priceReadGasCap`, 150,000) is at or above the floor.
    ///         Cites R-QR-7 as amended in spec v2.29 (the 150,000 floor on chain: the 120,000 band can no longer
    ///         be set).
    function test_DeltaD1_I5_priceReadGasCapFloor150k() public {
        assertEq(reg.MIN_PRICE_READ_GAS_CAP(), 150_000);
        assertGe(reg.DEFAULT_PRICE_READ_GAS_CAP(), reg.MIN_PRICE_READ_GAS_CAP(), "the default passes the floor");
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.PriceReadGasCapOutOfRange.selector, 149_999));
        reg.setPriceReadGasCap(149_999);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(150_000);
        assertEq(reg.priceReadGasCap(), 150_000);
        uint256 dflt = reg.DEFAULT_PRICE_READ_GAS_CAP();
        vm.prank(SAFE);
        reg.setPriceReadGasCap(dflt);
        assertEq(reg.priceReadGasCap(), dflt);
    }

    /// @notice R-QR-2 (v2.10): `setRevoked(quote, true)` stops new launches (the flag the Portal checks) and
    ///         `setRevoked(quote, false)` allows them again; Safe-only, instant, old/new event each way. Neither direction
    ///         touches existing launches: the registry holds no per-launch state, and a revoked quote's pricing (the
    ///         bond path of its existing launches) keeps working in both states.
    function test_R_QR_2_setRevokedBothDirections() public {
        _set(QLO, _one(_twap(address(v3f), address(v3Lo), 600, 1)), 0);
        bytes32 h = reg.priceSourceHash(QLO);
        (uint256 p0,, bool ok0) = reg.priceUsd(QLO);
        assertTrue(ok0);

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.QuoteRevokedSet(QLO, false, true);
        vm.prank(SAFE);
        reg.setRevoked(QLO, true);
        assertTrue(reg.revoked(QLO));
        assertTrue(reg.admitted(QLO));
        (, bool ok) = reg.refreshBondPrice(QLO);
        assertTrue(ok, "existing launches keep their bond price source while revoked");
        (uint256 p1,, bool ok1) = reg.priceUsd(QLO);
        assertTrue(ok1);
        assertEq(p1, p0);
        assertEq(reg.priceSourceHash(QLO), h, "revocation changes no economics");
        assertEq(reg.minCrankRaw(QLO), 1e3);

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.QuoteRevokedSet(QLO, true, false);
        vm.prank(SAFE);
        reg.setRevoked(QLO, false);
        assertFalse(reg.revoked(QLO), "false allows new launches again");
        assertTrue(reg.admitted(QLO));
        assertEq(reg.priceSourceHash(QLO), h);
        (, ok) = reg.refreshBondPrice(QLO);
        assertTrue(ok);

        // Re-revoke after un-revoke works (not final), and a repeat in the same state is an instant no-op with an event.
        vm.startPrank(SAFE);
        reg.setRevoked(QLO, true);
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.QuoteRevokedSet(QLO, true, true);
        reg.setRevoked(QLO, true);
        assertTrue(reg.revoked(QLO));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmitted.selector, address(0xA004)));
        reg.setRevoked(address(0xA004), true);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmitted.selector, address(0xA004)));
        reg.setRevoked(address(0xA004), false);
        vm.stopPrank();
    }

    /// @notice R-QR-2: `minCrankRaw` setter, old/new event, non-zero, admitted quotes only.
    function test_R_QR_2_setMinCrankRaw() public {
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.MinCrankRawSet(QLO, 1e3, 2e3);
        vm.prank(SAFE);
        reg.setMinCrankRaw(QLO, 2e3);
        assertEq(reg.minCrankRaw(QLO), 2e3);
        vm.startPrank(SAFE);
        vm.expectRevert(IArgusV6QuoteRegistry.ZeroMinCrankRaw.selector);
        reg.setMinCrankRaw(QLO, 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmitted.selector, address(0xA004)));
        reg.setMinCrankRaw(address(0xA004), 1);
        vm.stopPrank();
    }

    /// @notice R-QR-2 / R-QR-3: venue approval by address with a stored kind, old/new event. v2.10: withdrawing a venue
    ///         stops NEW registrations on it only; a quote already registered on it keeps pricing until re-pointed.
    ///         Approving needs a registered kind.
    function test_R_QR_2_setPriceVenue() public {
        _set(QLO, _one(_twap(address(v3f), address(v3Lo), 600, 1)), 0);
        (uint256 before,, bool okBefore) = reg.priceUsd(QLO);
        assertTrue(okBefore);

        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceVenueSet(address(v3f), true, Kinds.UNI_V3_TWAP, false, Kinds.UNI_V3_TWAP);
        vm.prank(SAFE);
        reg.setPriceVenue(address(v3f), Kinds.UNI_V3_TWAP, false);
        (bool approved, bytes32 kind) = reg.priceVenues(address(v3f));
        assertFalse(approved);
        assertEq(kind, Kinds.UNI_V3_TWAP);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.VenueNotApproved.selector, address(v3f)));
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        (uint256 afterW,, bool okAfter) = reg.priceUsd(QLO);
        assertTrue(okAfter, "pools already registered keep pricing (v2.10)");
        assertEq(afterW, before);
        (, bool bondOk) = reg.refreshBondPrice(QLO);
        assertTrue(bondOk);

        vm.startPrank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        reg.setPriceVenue(address(0), Kinds.UNI_V3_TWAP, true);
        bytes32 unknown = "NOT_REGISTERED";
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.VenueKindNotRegistered.selector, unknown));
        reg.setPriceVenue(address(0xFAC7), unknown, true);
        reg.setPriceVenue(address(0xFAC7), unknown, false); // withdrawing needs no registered kind
        vm.stopPrank();
    }

    /// @notice R-QR-2 / R-QR-4 (v2.10): registering a kind with its reader / replacing the reader, old/new event with the
    ///         reader's current-price-only declaration; the reader must declare the kind; a replacement must declare the
    ///         same current-price-only status.
    function test_R_QR_2_setPriceReader() public {
        ArgusV6UniV3TwapReader next = new ArgusV6UniV3TwapReader();
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceReaderSet(Kinds.UNI_V3_TWAP, address(v3Reader), address(next), false);
        vm.prank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(next));
        assertEq(reg.priceReader(Kinds.UNI_V3_TWAP), address(next));
        assertFalse(reg.isCurrentPriceOnly(Kinds.UNI_V3_TWAP));
        assertTrue(reg.isCurrentPriceOnly(Kinds.UNI_V4_SPOT));
        vm.startPrank(SAFE);
        vm.expectRevert(
            abi.encodeWithSelector(
                IArgusV6QuoteRegistry.ReaderKindMismatch.selector, address(aeroReader), Kinds.UNI_V3_TWAP
            )
        );
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(aeroReader));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NoCode.selector, address(0xA005)));
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(0xA005));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(0));
        vm.expectRevert(IArgusV6QuoteRegistry.ZeroVenueKind.selector);
        reg.setPriceReader(bytes32(0), address(next));
        MockKindReader flips = new MockKindReader(Kinds.UNI_V3_TWAP, true);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.CurrentPriceOnlyChanged.selector, Kinds.UNI_V3_TWAP));
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(flips));
        vm.stopPrank();
    }

    /// @notice R-QR-3 / R-QR-4 (v2.10): price venue kinds are OPEN. The Safe registers a fourth kind (here a TWAP-style
    ///         venue the registry has never heard of) with its reader; the reader confirms the pool against the kind's
    ///         approved factory and reads it; the quote prices from it with no registry change.
    function test_R_QR_3_newVenueKindRegisteredBySafe() public {
        bytes32 kindX = "STOCK_VENUE_TWAP";
        MockKindReader rx = new MockKindReader(kindX, false);
        address factoryX = address(0xFAC1);
        MockUniV3Pool poolX = new MockUniV3Pool(USDC, QHI, 77); // any contract exposing token0/token1
        rx.setConfirmed(factoryX, address(poolX), true);
        rx.setPrice(address(poolX), 3e18);

        vm.startPrank(SAFE);
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.PriceReaderSet(kindX, address(0), address(rx), false);
        reg.setPriceReader(kindX, address(rx));
        reg.setPriceVenue(factoryX, kindX, true);
        vm.stopPrank();

        // The reader refuses a pool its factory does not confirm: the registration reverts with the reader's error.
        MockUniV3Pool other = new MockUniV3Pool(USDC, QHI, 78);
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        _set(QHI, _one(_twap(factoryX, address(other), 600, 1)), 0);

        _set(QHI, _one(_twap(factoryX, address(poolX), 600, 1)), 0);
        (PricePool[] memory pools,) = reg.pricePools(QHI);
        assertEq(pools[0].kind, kindX);
        assertEq(pools[0].reader, address(rx));
        assertFalse(pools[0].currentPriceOnly);
        (uint256 p,, bool ok) = reg.priceUsd(QHI);
        assertTrue(ok);
        assertEq(p, 3e18);
        // Mixed with a day-1 kind: two TWAPs that agree -> their mean (v2.10).
        uint256 v3Only = v3Reader.read(PriceRead(address(v3Hi), 0, false, 18, 6, 600, 1));
        rx.setPrice(address(poolX), v3Only + v3Only / 100);
        _set(QHI, _two(_twap(factoryX, address(poolX), 600, 1), _twap(address(v3f), address(v3Hi), 600, 1)), 200);
        (uint256 mixed,, bool mixedOk) = reg.priceUsd(QHI);
        assertTrue(mixedOk);
        assertEq(mixed, (v3Only + v3Only / 100 + v3Only) / 2);
    }

    /// @notice R-QR-3 (v2.10): a new kind whose reader declares itself current-price-only is enforced by the registry
    ///         from that declaration: never primary, never alone, window must be 0; with a TWAP it only cross-checks.
    function test_R_QR_3_newCurrentPriceKindNeverPrimaryNeverAlone() public {
        bytes32 kindS = "OTHER_SPOT";
        MockKindReader rs = new MockKindReader(kindS, true);
        address factoryS = address(0xFAC2);
        MockUniV3Pool poolS = new MockUniV3Pool(USDC, QHI, 99);
        rs.setConfirmed(factoryS, address(poolS), true);
        vm.startPrank(SAFE);
        reg.setPriceReader(kindS, address(rs));
        reg.setPriceVenue(factoryS, kindS, true);
        vm.stopPrank();
        assertTrue(reg.isCurrentPriceOnly(kindS));

        PricePoolSpec memory spot = _twap(factoryS, address(poolS), 0, 1);
        vm.expectRevert(IArgusV6QuoteRegistry.PrimaryMustBeTwap.selector);
        _set(QHI, _one(spot), 0);
        vm.expectRevert(IArgusV6QuoteRegistry.PrimaryMustBeTwap.selector);
        _set(QHI, _two(spot, _twap(address(v3f), address(v3Hi), 600, 1)), 100);
        PricePoolSpec memory windowed = _twap(factoryS, address(poolS), 60, 1);
        vm.expectRevert(IArgusV6QuoteRegistry.BadPoolSpec.selector);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), windowed), 100);

        v3Hi.setMeanTick(0);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), spot), 100);
        (PricePool[] memory pools,) = reg.pricePools(QHI);
        assertTrue(pools[1].currentPriceOnly);
        uint256 twapP = v3Reader.read(PriceRead(pools[0].pool, 0, false, 18, 6, 600, 1));
        rs.setPrice(address(poolS), twapP + twapP / 200); // +0.5%, inside the 1% band
        (uint256 p,, bool ok) = reg.priceUsd(QHI);
        assertTrue(ok);
        assertEq(p, twapP, "TWAP + current-price cross-check -> the TWAP's own value");
        rs.setPrice(address(poolS), twapP * 2); // out of band
        (,, ok) = reg.priceUsd(QHI);
        assertFalse(ok);
        // The TWAP fails: the current-price pool is left alone and never prices.
        rs.setPrice(address(poolS), twapP);
        v3Hi.setRevertObserve(true);
        (,, ok) = reg.priceUsd(QHI);
        assertFalse(ok, "never alone");
    }

    /// @notice R-QR-4 (v2.9/v2.10): whatever the kind, the registry itself refuses a hooked v4 key, derives a key's id and
    ///         requires the reader's id to match - a reader cannot smuggle in a different pool.
    function test_R_QR_4_registryChecksKeyForEveryKind() public {
        bytes32 kindK = "KEYED_SPOT";
        MockKindReader rk = new MockKindReader(kindK, true);
        address factoryK = address(0xFAC3);
        rk.setConfirmed(factoryK, address(0), true);
        vm.startPrank(SAFE);
        reg.setPriceReader(kindK, address(rk));
        reg.setPriceVenue(factoryK, kindK, true);
        vm.stopPrank();
        PricePoolSpec memory s = _v4(v4KeyHi, 1);
        s.factory = factoryK;
        rk.setKeyed(v4KeyHi, bytes32(uint256(1))); // a wrong id
        vm.expectRevert(IArgusV6QuoteRegistry.PoolIdMismatch.selector);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), s), 100);
        rk.setKeyed(v4KeyHi, PoolId.unwrap(v4KeyHi.toId()));
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), s), 100);
        PoolKey memory hooked = v4KeyHi;
        hooked.hooks = IHooks(address(0x28CC));
        s.v4Key = hooked;
        rk.setKeyed(hooked, PoolId.unwrap(hooked.toId()));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.V4PoolHasHook.selector, address(0x28CC)));
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), s), 100);
    }

    /// @notice R-QR-2 / R-QR-4: `setPricePools` emits the old and new sets, bands and hashes.
    function test_R_QR_2_setPricePoolsEventOldNew() public {
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        (PricePool[] memory oldPools, uint16 oldBand) = reg.pricePools(QHI);
        bytes32 oldHash = reg.priceSourceHash(QHI);

        PricePoolSpec[] memory specs = _two(_twap(address(aerof), address(aeroHi), 300, 2), _v4(v4KeyHi, 3));
        vm.recordLogs();
        _set(QHI, specs, 25);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        (PricePool[] memory o, uint16 ob, bytes32 oh, PricePool[] memory n, uint16 nb, bytes32 nh) =
            abi.decode(logs[0].data, (PricePool[], uint16, bytes32, PricePool[], uint16, bytes32));
        assertEq(keccak256(abi.encode(o)), keccak256(abi.encode(oldPools)));
        assertEq(ob, oldBand);
        assertEq(oh, oldHash);
        (PricePool[] memory stored, uint16 band) = reg.pricePools(QHI);
        assertEq(keccak256(abi.encode(n)), keccak256(abi.encode(stored)));
        assertEq(nb, band);
        assertEq(nb, 25);
        assertEq(nh, reg.priceSourceHash(QHI));
    }

    // ================================================================ R-QR-4 registration (venues, readers, PoolKey)
    /// @notice R-QR-1 / R-QR-4: `priceSourceHash` = keccak of the stored set and band; it changes with every change.
    function test_R_QR_4_priceSourceHash() public {
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        (PricePool[] memory pools, uint16 band) = reg.pricePools(QHI);
        bytes32 h1 = reg.priceSourceHash(QHI);
        assertEq(h1, keccak256(abi.encode(pools, band)));
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 601, 1)), 0);
        assertTrue(reg.priceSourceHash(QHI) != h1, "window change");
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 601, 1), _v4(v4KeyHi, 1)), 30);
        bytes32 h3 = reg.priceSourceHash(QHI);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 601, 1), _v4(v4KeyHi, 1)), 31);
        assertTrue(reg.priceSourceHash(QHI) != h3, "band change");
    }

    /// @notice R-QR-4 (v2.9): a v4 pool is registered by its full PoolKey; the registry derives the id itself and
    ///         stores the PoolManager as the pool.
    function test_R_QR_4_v4RegisteredByPoolKeyDerivesId() public {
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _v4(v4KeyHi, 1)), 30);
        (PricePool[] memory pools,) = reg.pricePools(QHI);
        assertEq(pools[1].poolId, PoolId.unwrap(v4KeyHi.toId()));
        assertEq(pools[1].pool, address(pm));
        assertEq(pools[1].kind, Kinds.UNI_V4_SPOT);
        assertTrue(pools[1].currentPriceOnly);
        assertEq(pools[1].reader, address(v4Reader));
        assertFalse(pools[1].quoteIsToken0);
        assertEq(pools[1].usdDecimals, 6);
    }

    /// @notice R-QR-4 (v2.9): a v4 pool with a non-zero hook is refused.
    function test_R_QR_4_v4NonZeroHookRefused() public {
        PoolKey memory k = v4KeyHi;
        k.hooks = IHooks(address(0x20CC));
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.V4PoolHasHook.selector, address(0x20CC)));
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _v4(k, 1)), 30);
    }

    /// @notice R-QR-4: v4 key validation - the quote must be a currency, the pool must exist, no window, no address.
    function test_R_QR_4_v4KeyValidation() public {
        PricePoolSpec memory primary = _twap(address(v3f), address(v3Hi), 600, 1);
        PoolKey memory k = v4KeyHi;
        k.fee = 500; // not initialised in the PoolManager
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        _set(QHI, _two(primary, _v4(k, 1)), 30);

        vm.expectRevert(IArgusV6QuoteRegistry.QuoteNotInPool.selector);
        _set(QLO, _two(_twap(address(v3f), address(v3Lo), 600, 1), _v4(v4KeyHi, 1)), 30);

        PricePoolSpec memory bad = _v4(v4KeyHi, 1);
        bad.twapWindow = 60;
        vm.expectRevert(IArgusV6QuoteRegistry.BadPoolSpec.selector);
        _set(QHI, _two(primary, bad), 30);
        bad = _v4(v4KeyHi, 1);
        bad.pool = address(v3Hi);
        vm.expectRevert(IArgusV6QuoteRegistry.BadPoolSpec.selector);
        _set(QHI, _two(primary, bad), 30);
    }

    /// @notice R-QR-3 / R-QR-4: TWAP pools must be confirmed by the venue's factory, by the lookup its kind fixes.
    function test_R_QR_4_factoryMustConfirmPool() public {
        MockUniV3Pool rogue = new MockUniV3Pool(USDC, QHI, 500); // same tokens and fee, not the factory's pool
        vm.expectRevert(IArgusV6PriceReader.PoolNotConfirmed.selector);
        _set(QHI, _one(_twap(address(v3f), address(rogue), 600, 1)), 0);
        // An Aero Lite pool registered under the v3 venue cannot be confirmed (and is read with the wrong shape).
        vm.expectRevert();
        _set(QHI, _one(_twap(address(v3f), address(aeroHi), 600, 1)), 0);
    }

    /// @notice R-QR-3 / R-QR-4: registration refusals.
    function test_R_QR_4_registrationRefusals() public {
        PricePoolSpec memory a = _twap(address(v3f), address(v3Hi), 600, 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadPoolCount.selector, uint256(0)));
        _set(QHI, new PricePoolSpec[](0), 0);
        PricePoolSpec[] memory four = new PricePoolSpec[](4);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadPoolCount.selector, uint256(4)));
        _set(QHI, four, 30);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadMaxDeviation.selector, uint16(5)));
        _set(QHI, _one(a), 5);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadMaxDeviation.selector, uint16(0)));
        _set(QHI, _two(a, _twap(address(aerof), address(aeroHi), 600, 1)), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.BadMaxDeviation.selector, uint16(10_001)));
        _set(QHI, _two(a, _twap(address(aerof), address(aeroHi), 600, 1)), 10_001);
        vm.expectRevert(IArgusV6QuoteRegistry.DuplicatePool.selector);
        _set(QHI, _two(a, a), 30);
        vm.expectRevert(IArgusV6QuoteRegistry.ZeroMinLiquidity.selector);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 0)), 0);
        vm.expectRevert(IArgusV6QuoteRegistry.BadPoolSpec.selector);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 0, 1)), 0);
        PricePoolSpec memory withKey = a;
        withKey.v4Key = v4KeyHi;
        vm.expectRevert(IArgusV6QuoteRegistry.BadPoolSpec.selector);
        _set(QHI, _one(withKey), 0);
        vm.expectRevert(IArgusV6QuoteRegistry.QuoteNotInPool.selector);
        _set(QHI, _one(_twap(address(v3f), address(v3Lo), 600, 1)), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.UsdQuoteHasNoPools.selector, USDC));
        _set(USDC, _one(a), 0);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.NotAdmitted.selector, address(0xA006)));
        _set(address(0xA006), _one(a), 0);
    }

    /// @notice R-QR-3: the pool's other side must be an admitted $1 quote, so the pool price is a USD price.
    function test_R_QR_3_counterMustBeUsd() public {
        MockUniV3Pool cross = new MockUniV3Pool(QLO, QHI, 500);
        v3f.register(cross);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6QuoteRegistry.CounterNotUsd.selector, QLO));
        _set(QHI, _one(_twap(address(v3f), address(cross), 600, 1)), 0);
    }

    /// @notice R-QR-4: the reader is snapshotted at registration; replacing a kind's reader never changes an existing
    ///         quote's source (or its `priceSourceHash`) until the Safe re-points it.
    function test_R_QR_4_readerSnapshottedAtRegistration() public {
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        bytes32 h = reg.priceSourceHash(QHI);
        ArgusV6UniV3TwapReader next = new ArgusV6UniV3TwapReader();
        vm.prank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(next));
        (PricePool[] memory pools,) = reg.pricePools(QHI);
        assertEq(pools[0].reader, address(v3Reader));
        assertEq(reg.priceSourceHash(QHI), h);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        (pools,) = reg.pricePools(QHI);
        assertEq(pools[0].reader, address(next));
        assertTrue(reg.priceSourceHash(QHI) != h);
    }

    // ================================================================ R-QR-3 the pricing rule
    /// @notice R-QR-3: USDC (`isUsd`) is $1 without any pool; an unadmitted quote is not priced.
    function test_R_QR_3_usdAndUnadmitted() public view {
        (uint256 p, uint256 at, bool ok) = reg.priceUsd(USDC);
        assertTrue(ok);
        assertEq(p, 1e18);
        assertEq(at, vm.getBlockNumber());
        (p,, ok) = reg.priceUsd(address(0xA007));
        assertFalse(ok);
        assertEq(p, 0);
        (p,, ok) = reg.priceUsd(QHI); // admitted, no pools yet
        assertFalse(ok);
    }

    /// @notice R-QR-3: one pool prices with its TWAP, in USD per whole token 1e18, both orderings and 6/8/18 decimals.
    function test_R_QR_3_singlePoolBothOrderingsAndDecimals() public {
        // QLO (8 dec) is token0; USDC token1. Mean tick -1,000 over the window.
        v3Lo.setMeanTick(-1_000);
        _set(QLO, _one(_twap(address(v3f), address(v3Lo), 600, 1)), 0);
        (uint256 p, bool ok) = _price(QLO);
        assertTrue(ok);
        assertEq(p, _expected(-1_000, true, 8, 6));

        // QHI (18 dec) is token1. Tick 0 => 1 raw USDC per raw QHI => 1e12 USD per whole QHI.
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        (p, ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, 1e30, "1 raw:1 raw at tick 0, 18 vs 6 decimals");

        // Q6 (6 dec) is token1, tick 0 => exactly $1.
        _set(Q6, _one(_twap(address(v3f), address(v3Q6), 600, 1)), 0);
        (p, ok) = _price(Q6);
        assertTrue(ok);
        assertEq(p, 1e18);
    }

    /// @notice R-QR-3: price math - exact at tick 0, orientation symmetry, monotone in the tick, rounds down.
    function test_R_QR_3_priceMath() public pure {
        assertEq(ArgusV6PriceMath.usdPerWholeToken(uint160(1 << 96), true, 8, 6), 100e18); // 1e8 raw -> 1e8 raw USD
        assertEq(ArgusV6PriceMath.usdPerWholeToken(uint160(1 << 96), false, 18, 6), 1e30);
        // ETH-like: 18-dec token0 vs USDC 6-dec token1 at tick -196,000 = 1.0001^-196000 x 1e12 = $3,077.8945.
        uint256 eth = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(-196_000), true, 18, 6);
        assertApproxEqRel(eth, 3_077.8945e18, 0.000001e18);
        // Mirror: same pool with the token order flipped prices identically (within rounding).
        uint256 ethFlipped = ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(196_000), false, 18, 6);
        assertApproxEqRel(eth, ethFlipped, 1e10);
        // Extreme sqrt prices take the X128 branch without overflow.
        ArgusV6PriceMath.usdPerWholeToken(TickMath.MAX_SQRT_PRICE - 1, false, 18, 6);
        ArgusV6PriceMath.usdPerWholeToken(TickMath.MIN_SQRT_PRICE, true, 0, 18);
    }

    /// @notice R-QR-3: the mean tick rounds toward negative infinity (Uniswap OracleLibrary.consult).
    function test_R_QR_3_meanTickRoundsDown() public {
        // tickCumulative delta -1,001 over 2 s = -500.5 -> -501.
        MockUniV3Pool p = new MockUniV3Pool(USDC, Q6, 3_000);
        v3f.register(p);
        p.setMeanTick(-500);
        PriceRead memory r = PriceRead({
            pool: address(p),
            poolId: 0,
            quoteIsToken0: false,
            quoteDecimals: 6,
            usdDecimals: 6,
            twapWindow: 2,
            minLiquidity: 1
        });
        uint256 exact = v3Reader.read(r);
        assertEq(exact, _expected(-500, false, 6, 6));
        vm.mockCall(
            address(p),
            abi.encodeWithSelector(MockTwapPoolBase.observe.selector),
            abi.encode(_i56(0, -1_001), _u160(1, 1 + (uint256(2) << 128) / 1e18))
        );
        assertEq(v3Reader.read(r), _expected(-501, false, 6, 6));
    }

    /// @notice R-QR-3: two TWAP pools that agree within the band price at their mean; out of band, refused.
    function test_R_QR_3_twoPoolsBand() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(20); // +0.2002%
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _twap(address(aerof), address(aeroHi), 600, 1)), 25);
        (uint256 p, bool ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, (_expected(0, false, 18, 6) + _expected(20, false, 18, 6)) / 2);
        aeroHi.setMeanTick(30); // +0.30% > 0.25%
        (p, ok) = _price(QHI);
        assertFalse(ok, "two pools out of band are refused");
        assertEq(p, 0);
        // R16a (mutant Q1): the band is measured against the LOWER price. 1.0001^25 is 25.03 bps above the lower price
        // (out of a 25 bps band) but only 24.97 bps below the higher one; 1.0001^24 is inside either way.
        aeroHi.setMeanTick(25);
        (, ok) = _price(QHI);
        assertFalse(ok, "25 ticks: just out of band, relative to the lower price");
        aeroHi.setMeanTick(24);
        (, ok) = _price(QHI);
        assertTrue(ok, "24 ticks: in band");
    }

    /// @notice R-QR-3 (v2.10 two-pool rule): a TWAP + a current-price pool price at the TWAP's value, also when the
    ///         primary failed and the two left are [current-price, TWAP] in that order (R16a, mutant Q3).
    function test_R_QR_3_twapPlusCurrentPricesAtTheTwapWhenPrimaryFails() public {
        v3Hi.setMeanTick(0);
        _setV4Tick(v4KeyHi, 10);
        aeroHi.setMeanTick(0);
        _set(
            QHI,
            _three(
                _twap(address(v3f), address(v3Hi), 600, 1),
                _v4(v4KeyHi, 1),
                _twap(address(aerof), address(aeroHi), 600, 1)
            ),
            25
        );
        v3Hi.setRevertObserve(true); // the primary fails and is left out
        (uint256 p, bool ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, _expected(0, false, 18, 6), "the TWAP prices; the v4 spot only checks");
    }

    /// @notice R-QR-3: TWAP + v4 cross-check - the TWAP prices, the v4 spot only checks; out of band, refused.
    function test_R_QR_3_v4CrossCheckOnly() public {
        v3Hi.setMeanTick(0);
        _setV4Tick(v4KeyHi, 10);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _v4(v4KeyHi, 1)), 25);
        (uint256 p, bool ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, _expected(0, false, 18, 6), "the v4 value never moves the price");
        _setV4Tick(v4KeyHi, 2_000); // the v4 spot was pushed ~20% inside a transaction
        (p, ok) = _price(QHI);
        assertFalse(ok);
    }

    /// @notice R-QR-3: a v4 current-price pool never prices alone - not as a primary, not as a fallback.
    function test_R_QR_3_v4NeverPricesAlone() public {
        vm.expectRevert(IArgusV6QuoteRegistry.PrimaryMustBeTwap.selector);
        _set(QHI, _one(_v4(v4KeyHi, 1)), 0);
        vm.expectRevert(IArgusV6QuoteRegistry.PrimaryMustBeTwap.selector);
        _set(QHI, _two(_v4(v4KeyHi, 1), _twap(address(v3f), address(v3Hi), 600, 1)), 25);
        // Fallback: the TWAP primary fails, only the v4 pool is left -> not priced.
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _v4(v4KeyHi, 1)), 25);
        v3Hi.setRevertObserve(true);
        (, bool ok) = _price(QHI);
        assertFalse(ok, "v4 left alone must not price");
    }

    /// @notice R-QR-3: three pools price at the median, whatever the order and even with one wild pool.
    function test_R_QR_3_threePoolsMedian() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(15);
        v3Hi2.setMeanTick(9_000); // wild
        _set(
            QHI,
            _three(
                _twap(address(v3f), address(v3Hi), 600, 1),
                _twap(address(aerof), address(aeroHi), 600, 1),
                _twap(address(v3f), address(v3Hi2), 600, 1)
            ),
            25
        );
        (uint256 p, bool ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, _expected(15, false, 18, 6));
        // A v4 member takes part in the median of three.
        _setV4Tick(v4KeyHi, 5);
        _set(
            QHI,
            _three(_twap(address(v3f), address(v3Hi), 600, 1), _twap(address(aerof), address(aeroHi), 600, 1), _v4(v4KeyHi, 1)),
            25
        );
        (p, ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, _expected(5, false, 18, 6));
    }

    /// @notice R-QR-3: a pool whose read fails (revert, drained, low cardinality, out of gas) is left out; with three
    ///         registered and one left out, the remaining two follow the band rule; none left -> ok = false.
    function test_R_QR_3_failedPoolsLeftOut() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(10);
        v3Hi2.setMeanTick(5);
        _set(
            QHI,
            _three(
                _twap(address(v3f), address(v3Hi), 600, 1e12),
                _twap(address(aerof), address(aeroHi), 600, 1e12),
                _twap(address(v3f), address(v3Hi2), 600, 1e12)
            ),
            25
        );
        // Drained: harmonic-mean liquidity under minLiquidity.
        v3Hi2.setLiquidity(1e11);
        (uint256 p, bool ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, (_expected(0, false, 18, 6) + _expected(10, false, 18, 6)) / 2, "two left, band rule");
        // Low cardinality: < twapWindow + 1.
        aeroHi.setCardinality(600);
        (p, ok) = _price(QHI);
        assertTrue(ok);
        assertEq(p, _expected(0, false, 18, 6), "one left, its TWAP");
        // Out of gas inside the cap.
        v3Hi.setGasBurn(200_000);
        (p, ok) = _price(QHI);
        assertFalse(ok, "none left");
    }

    /// @notice R-QR-3 per-read checks on each reader directly (named errors).
    function test_R_QR_3_readerChecks() public {
        PriceRead memory r = PriceRead({
            pool: address(v3Hi),
            poolId: 0,
            quoteIsToken0: false,
            quoteDecimals: 18,
            usdDecimals: 6,
            twapWindow: 600,
            minLiquidity: 2e18
        });
        vm.expectRevert(); // LiquidityTooLow(~1e18, 2e18)
        v3Reader.read(r);
        r.minLiquidity = 1;
        v3Hi.setCardinality(600);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.CardinalityTooLow.selector, 600, 601));
        v3Reader.read(r);
        v3Hi.setCardinality(601);
        assertGt(v3Reader.read(r), 0);
        r.twapWindow = 0;
        vm.expectRevert(IArgusV6PriceReader.BadWindow.selector);
        v3Reader.read(r);

        PriceRead memory r4 = PriceRead({
            pool: address(pm),
            poolId: PoolId.unwrap(v4KeyHi.toId()),
            quoteIsToken0: false,
            quoteDecimals: 18,
            usdDecimals: 6,
            twapWindow: 0,
            minLiquidity: 1e18 + 1
        });
        vm.expectRevert(abi.encodeWithSelector(IArgusV6PriceReader.LiquidityTooLow.selector, 1e18, 1e18 + 1));
        v4Reader.read(r4);
        r4.minLiquidity = 1e18;
        assertEq(v4Reader.read(r4), _expected(0, false, 18, 6));
        r4.twapWindow = 1;
        vm.expectRevert(IArgusV6PriceReader.BadWindow.selector);
        v4Reader.read(r4);
        r4.twapWindow = 0;
        r4.poolId = bytes32(uint256(1)); // uninitialised
        vm.expectRevert(IArgusV6PriceReader.NoPrice.selector);
        v4Reader.read(r4);
    }

    /// @notice R-QR-3 venue table: Aero Lite's slot0 has SIX fields. The v3 reader (7-field decode) fails on it; the
    ///         Aero Lite reader reads it.
    function test_R_QR_3_aeroLiteSixFieldSlot0() public {
        PriceRead memory r = PriceRead({
            pool: address(aeroHi),
            poolId: 0,
            quoteIsToken0: false,
            quoteDecimals: 18,
            usdDecimals: 6,
            twapWindow: 600,
            minLiquidity: 1
        });
        vm.expectRevert();
        v3Reader.read(r);
        assertGt(aeroReader.read(r), 0);
        assertEq(aeroReader.venueKind(), Kinds.AERO_LITE_TWAP);
        assertEq(v3Reader.venueKind(), Kinds.UNI_V3_TWAP);
        assertEq(v4Reader.venueKind(), Kinds.UNI_V4_SPOT);
        assertFalse(aeroReader.currentPriceOnly());
        assertFalse(v3Reader.currentPriceOnly());
        assertTrue(v4Reader.currentPriceOnly(), "v4 declares itself current-price-only (v2.10)");
    }

    /// @notice R-QR-3 gas-starvation guard (Portal path): for EVERY gas limit, `priceUsd` either reverts or returns
    ///         exactly the full-gas answer. A caller can never make a read fail on purpose (63/64 rule).
    function test_R_QR_3_gasStarvedCallerCannotForceFailedRead() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(10);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _twap(address(aerof), address(aeroHi), 600, 1)), 25);
        bytes memory call_ = abi.encodeCall(reg.priceUsd, (QHI));
        (bool s, bytes memory full) = address(reg).staticcall(call_);
        assertTrue(s);
        uint256 reverted;
        uint256 matched;
        for (uint256 g = 20_000; g < 400_000; g += 1_000) {
            (bool ok, bytes memory ret) = address(reg).staticcall{gas: g}(call_);
            if (!ok) {
                ++reverted;
                continue;
            }
            assertEq(keccak256(ret), keccak256(full), "a gas-limited call returned a different answer");
            ++matched;
        }
        assertGt(reverted, 0);
        assertGt(matched, 0);
        // And the guard itself is the named revert just below the threshold.
        uint256 threshold = reg.priceReadGasCap() * 64 / 63 + reg.PRICE_READ_GAS_OVERHEAD();
        (bool ok2, bytes memory ret2) = address(reg).staticcall{gas: threshold}(call_);
        assertFalse(ok2);
        // casting is safe: values are bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(bytes4(ret2), IArgusV6QuoteRegistry.InsufficientGasForPriceRead.selector);
    }

    /// @notice R-QR-3: a read that needs more than the per-pool cap fails on its own (left out); it can't consume the
    ///         caller's whole gas.
    function test_R_QR_3_gasCapPerPool() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(0);
        aeroHi.setGasBurn(1_000_000);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _twap(address(aerof), address(aeroHi), 600, 1)), 25);
        uint256 g0 = gasleft();
        (uint256 p, bool ok) = _price(QHI);
        uint256 used = g0 - gasleft();
        assertTrue(ok);
        assertEq(p, _expected(0, false, 18, 6));
        assertLt(used, 2 * reg.priceReadGasCap() + 60_000);
    }

    // ================================================================ R-QR-5 nothing from Portal 7/8 route config
    /// @notice R-QR-5: none of the Portal 7/8 routes, tiers, keep, keeper-offline or forwarder surface exists. Every
    ///         selector below is from Portal 8's deployed ArgusQuoteRouteRegistry (portal8-baseline).
    function test_R_QR_5_noPortal7RouteSurface() public {
        bytes[] memory calls = new bytes[](10);
        calls[0] = abi.encodeWithSignature("queueRoute(address,(uint8,address,uint24,int24,bytes32))", QHI, 0, 0, 0, 0, 0);
        calls[1] = abi.encodeWithSignature("executeRoute(address,bytes32)", QHI, bytes32(0));
        calls[2] = abi.encodeWithSignature("cancelRoute(address)", QHI);
        calls[3] = abi.encodeWithSignature("routeOf(address)", QHI);
        calls[4] = abi.encodeWithSignature("queueTier(uint8,uint24,uint32)", 0, 0, 0);
        calls[5] = abi.encodeWithSignature("setKeep(address,bool)", QHI, true);
        calls[6] = abi.encodeWithSignature("setKeeperOffline(bool)", true);
        calls[7] = abi.encodeWithSignature("queueSlipstreamFactory(address)", address(1));
        calls[8] = abi.encodeWithSignature("setQuoteEconomics(address,uint256,uint256)", QHI, 1, 2);
        calls[9] = abi.encodeWithSignature("payoutAssetFor(address)", QHI);
        vm.startPrank(SAFE);
        for (uint256 i; i < calls.length; ++i) {
            (bool success,) = address(reg).call(calls[i]);
            assertFalse(success);
        }
        vm.stopPrank();
    }

    // ================================================================ R-QR-7 shared bond price
    /// @notice R-QR-7: within `maxAge` blocks the stored price is returned with NO pool read; two launches on one quote
    ///         in one interval cause one read. Stale -> one read, stored, `BondPriceUpdated` (updatedAt = block number).
    function test_R_QR_7_sharedReadOncePerInterval() public {
        v3Hi.setMeanTick(0);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        vm.roll(1_000);
        vm.expectCall(address(v3Hi), abi.encodeWithSelector(MockTwapPoolBase.observe.selector), 1);
        vm.expectEmit(address(reg));
        emit IArgusV6QuoteRegistry.BondPriceUpdated(QHI, 1e30, 1_000);
        (uint256 p1, bool ok1) = reg.bondPriceUsd(QHI, 120); // launch A
        vm.roll(1_120);
        (uint256 p2, bool ok2) = reg.bondPriceUsd(QHI, 120); // launch B, same interval: no read
        assertTrue(ok1 && ok2);
        assertEq(p1, 1e30);
        assertEq(p2, p1);
        (uint256 sp, uint256 at) = reg.bondPrice(QHI);
        assertEq(sp, 1e30);
        assertEq(at, 1_000);
    }

    /// @notice R-QR-7: older than `maxAge` blocks -> re-read; the primary pool (`pricePools[0]`) is the only source.
    function test_R_QR_7_staleRereadsPrimaryOnly() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(10);
        _set(QHI, _two(_twap(address(v3f), address(v3Hi), 600, 1), _twap(address(aerof), address(aeroHi), 600, 1)), 25);
        vm.roll(500);
        reg.bondPriceUsd(QHI, 120);
        v3Hi.setMeanTick(5);
        vm.roll(621);
        (uint256 p, bool ok) = reg.bondPriceUsd(QHI, 120);
        assertTrue(ok);
        assertEq(p, _expected(5, false, 18, 6), "primary pool only, no median/band on the bond path");
        (, uint256 at) = reg.bondPrice(QHI);
        assertEq(at, 621);
    }

    /// @notice R-QR-7: a failed read writes nothing, emits nothing and returns ok = false; the stored price survives.
    function test_R_QR_7_failedReadWritesNothing() public {
        v3Hi.setMeanTick(0);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        vm.roll(100);
        reg.refreshBondPrice(QHI);
        (uint256 p0, uint256 at0) = reg.bondPrice(QHI);
        v3Hi.setRevertObserve(true);
        vm.roll(10_000);
        vm.recordLogs();
        (uint256 p, bool ok) = reg.bondPriceUsd(QHI, 120);
        assertFalse(ok);
        assertEq(p, 0);
        (p, ok) = reg.refreshBondPrice(QHI);
        assertFalse(ok);
        assertEq(vm.getRecordedLogs().length, 0);
        (uint256 p1, uint256 at1) = reg.bondPrice(QHI);
        assertEq(p1, p0);
        assertEq(at1, at0);
    }

    /// @notice R-QR-7: the bond path never reverts for gas: for every gas limit it either reverts as a whole (no state
    ///         change), or returns ok = false having written nothing, or stores and returns the full-gas price.
    function test_R_QR_7_gasStarvedBondPathSkipsWithoutSideEffects() public {
        v3Hi.setMeanTick(0);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        vm.roll(50);
        uint256 skipped;
        uint256 stored;
        for (uint256 g = 20_000; g < 300_000; g += 2_000) {
            uint256 snap = vm.snapshotState();
            vm.recordLogs();
            (bool s, bytes memory ret) = address(reg).call{gas: g}(abi.encodeCall(reg.refreshBondPrice, (QHI)));
            (uint256 sp, uint256 at) = reg.bondPrice(QHI);
            if (s) {
                (uint256 p, bool ok) = abi.decode(ret, (uint256, bool));
                if (ok) {
                    assertEq(p, 1e30);
                    assertEq(sp, 1e30);
                    assertEq(at, 50);
                    ++stored;
                } else {
                    assertEq(sp, 0);
                    assertEq(at, 0);
                    assertEq(vm.getRecordedLogs().length, 0);
                    ++skipped;
                }
            } else {
                assertEq(at, 0);
            }
            vm.revertToState(snap);
        }
        assertGt(skipped, 0, "the guard skipped at some gas limits");
        assertGt(stored, 0);
    }

    /// @notice R-QR-7 / DEC-8: `setPricePools` clears the quote's shared bond price, so the next refresh reads the new
    ///         primary pool.
    function test_R_QR_7_setPricePoolsClears() public {
        v3Hi.setMeanTick(0);
        aeroHi.setMeanTick(40);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        vm.roll(10);
        reg.refreshBondPrice(QHI);
        _set(QHI, _one(_twap(address(aerof), address(aeroHi), 600, 1)), 0);
        (uint256 sp, uint256 at) = reg.bondPrice(QHI);
        assertEq(sp, 0);
        assertEq(at, 0);
        (uint256 p, bool ok) = reg.bondPriceUsd(QHI, type(uint256).max);
        assertTrue(ok);
        assertEq(p, _expected(40, false, 18, 6));
    }

    /// @notice R-QR-7: a v4 current-price pool can never be primary, so it can never be the bond source.
    function test_R_QR_7_v4NeverPrimary() public {
        vm.expectRevert(IArgusV6QuoteRegistry.PrimaryMustBeTwap.selector);
        _set(QHI, _two(_v4(v4KeyHi, 1), _twap(address(v3f), address(v3Hi), 600, 1)), 25);
    }

    /// @notice R-QR-7: `refreshBondPrice` is permissionless; `$1` quotes and unadmitted quotes never read a pool.
    function test_R_QR_7_refreshPermissionlessAndUsd() public {
        v3Hi.setMeanTick(0);
        _set(QHI, _one(_twap(address(v3f), address(v3Hi), 600, 1)), 0);
        vm.roll(7);
        vm.prank(EVE);
        (uint256 p, bool ok) = reg.refreshBondPrice(QHI);
        assertTrue(ok);
        assertEq(p, 1e30);
        (p, ok) = reg.bondPriceUsd(USDC, 0);
        assertTrue(ok);
        assertEq(p, 1e18);
        (p, ok) = reg.bondPriceUsd(address(0xA008), 0);
        assertFalse(ok);
        (, ok) = reg.refreshBondPrice(Q6); // admitted, no pools
        assertFalse(ok);
    }

    // ================================================================ helpers
    function _i56(int56 a, int56 b) internal pure returns (int56[] memory r) {
        r = new int56[](2);
        r[0] = a;
        r[1] = b;
    }

    function _u160(uint256 a, uint256 b) internal pure returns (uint160[] memory r) {
        r = new uint160[](2);
        // casting is safe: values are bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        r[0] = uint160(a);
        // casting is safe: values are bounded by construction in this test.
        // forge-lint: disable-next-line(unsafe-typecast)
        r[1] = uint160(b);
    }
}

/// @notice R-QR-3: the gas-starvation guard is EXACT at the cap boundary, under realistic cold access. Separate contract
///         so that everything is deployed and registered in `setUp`: accounts and slots are then cold in the test, and
///         each call is replayed from one snapshot so it stays cold (forge's `vm.cool` cools slots, not accounts).
contract ArgusV6QuoteRegistryGuardTest is Test {
    using stdStorage for StdStorage;

    address constant SAFE = address(0x5AFE);
    address constant USDC = address(0x5000);
    address constant QHI = address(0x9000);

    ArgusV6QuoteRegistry reg;
    ArgusV6UniV3TwapReader reader;
    MockUniV3Pool pool;
    bytes32 minGasSlot;

    function setUp() public {
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("High", "QHI", uint8(18)), QHI);
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        reader = new ArgusV6UniV3TwapReader();
        MockUniV3Factory f = new MockUniV3Factory();
        pool = new MockUniV3Pool(USDC, QHI, 500);
        f.register(pool);
        minGasSlot = bytes32(stdstore.target(address(pool)).sig("minGasLeft()").find());
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = address(f);
        specs[0].pool = address(pool);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(reader));
        reg.setPriceVenue(address(f), Kinds.UNI_V3_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1, 0);
        reg.admitQuote(QHI, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(QHI, specs, 0);
        vm.stopPrank();
    }

    /// @notice The pool's read is calibrated (cold) to need all but ~100 gas of the cap, and to fail CHEAPLY when short,
    ///         so a registry that handed it less than the cap would keep its gas and return ok = false. For every caller
    ///         gas limit around the threshold (50-gas steps), each from the same all-cold snapshot, `priceUsd` either
    ///         reverts or returns the full-gas answer. Mutation-checked: with the guard placed before the pool entry's
    ///         storage loads and encoding (the first P1a draft), this test fails.
    function test_R_QR_3_guardExactAtCapBoundary() public {
        _assertGuardExactAt(reg.priceReadGasCap());
    }

    /// @notice R-QR-3 (v2.11, C23): the `gasleft()` guard uses the CURRENT cap. After `setPriceReadGasCap`, the
    ///         boundary sweep above holds exactly at the new cap, at the floor (150,000) and the ceiling (500,000).
    ///         Raised to 300,000: a caller with gas for the OLD default's threshold now reverts the Portal path, and a
    ///         read that needs ~200,000 gas, left out under the default, now prices. Lowered back to the floor, the
    ///         guard follows it down. Delta D1 (I5): the floor is now the default (150,000), so "lowered to the floor"
    ///         returns exactly to the default's threshold (it was 120,000, below the default, before D1).
    function test_R_QR_3_guardFollowsNewCap() public {
        uint256 oldThreshold = reg.DEFAULT_PRICE_READ_GAS_CAP() * 64 / 63 + reg.PRICE_READ_GAS_OVERHEAD();
        bytes memory call_ = abi.encodeCall(reg.priceUsd, (QHI));
        uint256 s0 = vm.snapshotState();

        // A read that needs ~200,000 gas: left out under the default cap, priced under 300,000.
        vm.store(address(pool), minGasSlot, bytes32(uint256(200_000)));
        (,, bool okDefault) = reg.priceUsd(QHI);
        assertFalse(okDefault, "a read over the default cap is left out");
        vm.prank(SAFE);
        reg.setPriceReadGasCap(300_000);
        (,, bool okRaised) = reg.priceUsd(QHI);
        assertTrue(okRaised, "the same read fits the raised cap");
        // The old default's threshold is now below the guard: the Portal path reverts, the bond path skips.
        (bool ok, bytes memory ret) = address(reg).staticcall{gas: oldThreshold + 5_000}(call_);
        assertFalse(ok);
        // casting is safe: the revert data is a 4-byte custom error selector.
        // forge-lint: disable-next-line(unsafe-typecast)
        assertEq(bytes4(ret), IArgusV6QuoteRegistry.InsufficientGasForPriceRead.selector);
        (bool okBond, bytes memory retBond) =
            address(reg).call{gas: oldThreshold + 20_000}(abi.encodeCall(reg.refreshBondPrice, (QHI)));
        assertTrue(okBond);
        (, bool bondOk) = abi.decode(retBond, (uint256, bool));
        assertFalse(bondOk, "bond path skips, no revert");
        (, uint256 at) = reg.bondPrice(QHI);
        assertEq(at, 0, "a skipped bond read writes nothing");

        // Raised, then lowered back to the floor (= the default since Delta D1): the guard follows it down. A caller
        // refused under 300,000 but above the floor's threshold is served again.
        vm.revertToState(s0);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(300_000);
        uint256 s1 = vm.snapshotState();
        uint256 minRaised = _minGasServed(call_, s1);
        vm.revertToState(s0);
        vm.prank(SAFE);
        reg.setPriceReadGasCap(300_000);
        uint256 floor = reg.MIN_PRICE_READ_GAS_CAP();
        vm.prank(SAFE);
        reg.setPriceReadGasCap(floor);
        uint256 s2 = vm.snapshotState();
        uint256 minOk = _minGasServed(call_, s2);
        assertLt(minOk, minRaised, "the guard follows the lowered cap: served below the raised cap's threshold");
        assertGt(minOk, uint256(150_000) * 64 / 63 + reg.PRICE_READ_GAS_OVERHEAD(), "never below the floor's");

        // The exact boundary holds at the floor, a middle value and the ceiling.
        uint256[3] memory caps = [uint256(150_000), 300_000, 500_000];
        for (uint256 i; i < 3; ++i) {
            vm.revertToState(s0);
            vm.prank(SAFE);
            reg.setPriceReadGasCap(caps[i]);
            assertEq(reg.priceReadGasCap(), caps[i]);
            _assertGuardExactAt(caps[i]);
        }
    }

    /// @dev The smallest caller gas limit (to 100 gas) at which `call_` succeeds, each probe from snapshot `snap`.
    function _minGasServed(bytes memory call_, uint256 snap) internal returns (uint256) {
        uint256 lo = 20_000;
        uint256 hi = 2_000_000;
        while (hi - lo > 100) {
            uint256 mid = (lo + hi) / 2;
            vm.revertToState(snap);
            (bool ok,) = address(reg).staticcall{gas: mid}(call_);
            if (ok) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    function _assertGuardExactAt(uint256 cap) internal {
        uint256 threshold = cap * 64 / 63 + reg.PRICE_READ_GAS_OVERHEAD();
        bytes memory readCall = abi.encodeCall(reader.read, (PriceRead(address(pool), 0, false, 18, 6, 600, 1)));
        bytes memory call_ = abi.encodeCall(reg.priceUsd, (QHI));
        uint256 s0 = vm.snapshotState();

        uint256 lo;
        uint256 hi = cap;
        while (hi - lo > 10) {
            uint256 mid = (lo + hi) / 2;
            vm.revertToState(s0);
            vm.store(address(pool), minGasSlot, bytes32(mid));
            (bool ok,) = address(reader).staticcall{gas: cap}(readCall);
            if (ok) lo = mid;
            else hi = mid;
        }
        assertGt(lo, cap * 80 / 100, "calibrated need is close to the cap");

        vm.revertToState(s0);
        vm.store(address(pool), minGasSlot, bytes32(lo - 100));
        uint256 s1 = vm.snapshotState();
        (bool okFull, bytes memory full) = address(reg).staticcall(call_);
        assertTrue(okFull);
        (,, bool priced) = abi.decode(full, (uint256, uint256, bool));
        assertTrue(priced, "with ample gas the pool is counted");

        uint256 matched;
        for (uint256 g = threshold - 2_000; g < threshold + 30_000; g += 50) {
            vm.revertToState(s1);
            (bool ok, bytes memory ret) = address(reg).staticcall{gas: g}(call_);
            if (!ok) continue;
            assertEq(keccak256(ret), keccak256(full), "a starved caller made the read fail");
            ++matched;
        }
        assertGt(matched, 0);
    }
}
