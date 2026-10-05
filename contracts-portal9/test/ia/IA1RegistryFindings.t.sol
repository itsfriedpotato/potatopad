// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6UniV3TwapReader} from "../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceMath} from "../../src/libraries/ArgusV6PriceMath.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockUniV3Pool, MockUniV3Factory} from "../p1a/mocks/PriceVenueMocks.sol";

/// @notice IA-1 QuoteRegistry PoCs (IA1_FINDINGS.md). Fixture: the REAL registry and REAL v3 TWAP / v4 spot readers;
///         the v3 venue is P1a's mock (a unit EVM has no Uniswap v3), the v4 venue a fresh v4-core PoolManager whose
///         pool price is written with `vm.store`, as P1a's registry tests do: that stands for any trader's swap in the
///         same transaction, the property R-QR-3 states for a v4 current price ("can be moved and restored inside one
///         transaction").
contract IA1RegistryFindingsTest is Test {
    using StateLibrary for IPoolManager;

    address constant SAFE = address(0x5AFE);
    address constant USDC = address(0x5000); // 6 decimals, $1
    address constant QHI = address(0x9000); // 18 decimals, token1 against USDC

    ArgusV6QuoteRegistry reg;
    PoolManager pm;
    MockUniV3Factory v3f;
    MockUniV3Pool v3Hi;
    PoolKey keyA;
    PoolKey keyB;

    function setUp() public {
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("High", "QHI", uint8(18)), QHI);
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        pm = new PoolManager(address(this));
        v3f = new MockUniV3Factory();
        v3Hi = new MockUniV3Pool(USDC, QHI, 500);
        v3f.register(v3Hi);
        keyA = PoolKey(Currency.wrap(USDC), Currency.wrap(QHI), 3_000, 60, IHooks(address(0)));
        keyB = PoolKey(Currency.wrap(USDC), Currency.wrap(QHI), 500, 10, IHooks(address(0)));
        pm.initialize(keyA, TickMath.getSqrtPriceAtTick(0));
        pm.initialize(keyB, TickMath.getSqrtPriceAtTick(0));
        _v4Liquidity(keyA, 1e18);
        _v4Liquidity(keyB, 1e18);
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(new ArgusV6UniV3TwapReader()));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(new ArgusV6UniV4SpotReader()));
        reg.setPriceVenue(address(v3f), Kinds.UNI_V3_TWAP, true);
        reg.setPriceVenue(address(pm), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(QHI, QuoteKind.TOKEN, false, 1e18, 0);
        vm.stopPrank();
    }

    function _slot(PoolKey memory key) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(PoolId.unwrap(key.toId()), StateLibrary.POOLS_SLOT));
    }

    function _v4Liquidity(PoolKey memory key, uint128 liq) internal {
        vm.store(address(pm), bytes32(uint256(_slot(key)) + StateLibrary.LIQUIDITY_OFFSET), bytes32(uint256(liq)));
    }

    function _v4Tick(PoolKey memory key, int24 tick) internal {
        vm.store(address(pm), _slot(key), bytes32(uint256(TickMath.getSqrtPriceAtTick(tick))));
    }

    function _twap() internal view returns (PricePoolSpec memory s) {
        (s.factory, s.pool, s.twapWindow, s.minLiquidity) = (address(v3f), address(v3Hi), 600, 1);
    }

    function _v4(PoolKey memory key) internal view returns (PricePoolSpec memory s) {
        (s.factory, s.v4Key, s.minLiquidity) = (address(pm), key, 1);
    }

    function _usd(int24 tick) internal pure returns (uint256) {
        return ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(tick), false, 18, 6);
    }

    // ================================================================ IA1-002
    /// @notice IA1-002: `setPricePools` accepts ONE TWAP plus TWO current-price-only (v4) pools. The median of three is
    ///         then always one of the two v4 prices whenever both sit on the same side of the TWAP, so a trader who moves
    ///         both v4 pools inside the launch transaction sets the launch price outright, with the TWAP present but
    ///         outvoted. R-QR-3: "A v4 current-price pool is a cross-check only. It never prices alone".
    ///         Control: the same move against ONE TWAP + ONE v4 (band 25 bps) refuses the price.
    function test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap() public {
        v3Hi.setMeanTick(0); // the TWAP: tick 0
        PricePoolSpec[] memory three = new PricePoolSpec[](3);
        (three[0], three[1], three[2]) = (_twap(), _v4(keyA), _v4(keyB));
        vm.prank(SAFE);
        reg.setPricePools(QHI, three, 25); // accepted: entries[0] is a TWAP, nothing else is checked
        (uint256 p0,, bool ok0) = reg.priceUsd(QHI);
        assertTrue(ok0);
        assertEq(p0, _usd(0), "undisturbed: the TWAP's price");

        // In-transaction: both v4 pools pushed ~22% (2,000 ticks; QHI is token1, so its USD price falls).
        _v4Tick(keyA, 2_000);
        _v4Tick(keyB, 2_100);
        (uint256 p1,, bool ok1) = reg.priceUsd(QHI);
        assertTrue(ok1, "the launch-time price is accepted");
        assertEq(p1, _usd(2_000), "the median is a v4 current price: the TWAP is outvoted");
        assertLt(p1 * 100, p0 * 85, "more than 15% away from the TWAP");

        // Control: with one TWAP and one v4 cross-check (the routes the P7 config uses), the same move is refused.
        PricePoolSpec[] memory two = new PricePoolSpec[](2);
        (two[0], two[1]) = (_twap(), _v4(keyA));
        vm.prank(SAFE);
        reg.setPricePools(QHI, two, 25);
        (,, bool ok2) = reg.priceUsd(QHI);
        assertFalse(ok2, "TWAP + one v4 out of band: refused");
    }
}
