// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6QuoteRegistry} from "argus-v6/ArgusV6QuoteRegistry.sol";
import {QuoteKind, PricePoolSpec} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6V4PriceRecorder} from "../../src/ArgusV6V4PriceRecorder.sol";
import {ArgusV6V4RecordedTwapReader} from "../../src/ArgusV6V4RecordedTwapReader.sol";
import {MockPoolManager, MockPortal, MockToken} from "./AddonMocks.sol";

/// @notice The unit fixture: the REAL QuoteRegistry and the add-on's contracts, over a mock PoolManager and mock Portal.
abstract contract AddonUnitBase is Test {
    address constant SAFE = address(0x5AFE);
    address constant KEEPER = address(0x4EE9);
    address constant OTHER = address(0xBAD);
    bytes32 constant KIND_TWAP = "V4_RECORDED_TWAP";
    uint32 constant SPACING = 30;
    uint32 constant MAX_AGE = 150;
    uint32 constant MIN_SAMPLES = 10;
    uint32 constant WINDOW = 600;
    uint128 constant FLOOR = 1_000;
    // tick where 1e18 raw of an 18-decimal token0 is about 1e6 raw of a 6-decimal token1: about $1
    int24 constant TICK_ONE_USD = -276_324;

    MockPoolManager pm;
    MockPortal portal;
    ArgusV6QuoteRegistry reg;
    ArgusV6V4PriceRecorder rec;
    ArgusV6V4RecordedTwapReader reader;
    MockToken usdc;
    MockToken asset; // address(asset) > address(usdc) or not: `_keyFor` sorts
    PoolKey key;
    bytes32 poolId;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.roll(30_000_000);
        pm = new MockPoolManager();
        portal = new MockPortal();
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        portal.setQuoteRegistry(address(reg));
        usdc = new MockToken("USDC", 6);
        asset = new MockToken("ASSET", 18);
        rec = new ArgusV6V4PriceRecorder(SAFE, address(portal), IPoolManager(address(pm)), address(usdc));
        reader = new ArgusV6V4RecordedTwapReader();
        vm.startPrank(SAFE);
        reg.admitQuote(address(usdc), QuoteKind.TOKEN, true, 1e6, 0);
        reg.setPriceReader(KIND_TWAP, address(reader));
        reg.setPriceVenue(address(rec), KIND_TWAP, true);
        rec.setKeeper(KEEPER, true);
        vm.stopPrank();
        key = _keyFor(address(asset), address(usdc), address(0));
        poolId = PoolId.unwrap(key.toId());
    }

    function _keyFor(address a, address b, address hook) internal pure returns (PoolKey memory k) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        k = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 2500, 50, IHooks(hook));
    }

    function _setPool(bytes32 id, int24 tick, uint128 liq) internal {
        pm.setPool(id, TickMath.getSqrtPriceAtTick(tick), tick, liq);
    }

    /// @dev A feed on the default pool, at `tick`, with liquidity 1e6.
    function _addFeed(int24 tick) internal {
        _setPool(poolId, tick, 1e6);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function _poke(address a, bytes32 id, int24 tick, uint128 liq) internal returns (bool stored) {
        _setPool(id, tick, liq);
        vm.prank(KEEPER);
        return rec.pokeChecked(a, tick, 0);
    }

    /// @dev `n` stored samples, one every `SPACING` seconds, at `tick`.
    function _feedFor(uint256 n, int24 tick) internal {
        for (uint256 i; i < n; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            vm.roll(vm.getBlockNumber() + SPACING / 2);
            assertTrue(_poke(address(asset), poolId, tick, 1e6));
        }
    }

    /// @dev The asset's price in USD 1e18 at `tick` when the asset is `key`'s side: a band of [p/2, p*2] around it.
    function _bandAround(uint256 p) internal {
        vm.prank(SAFE);
        // forge-lint: disable-next-line(unsafe-typecast) -- test prices are far below 2^127
        rec.setBand(address(asset), uint128(p / 2), uint128(p * 2));
    }

    function _spec(address venue, address a, uint32 window, uint128 minL)
        internal
        pure
        returns (PricePoolSpec[] memory s)
    {
        s = new PricePoolSpec[](1);
        s[0].factory = venue;
        s[0].pool = a;
        s[0].twapWindow = window;
        s[0].minLiquidity = minL;
    }
}
