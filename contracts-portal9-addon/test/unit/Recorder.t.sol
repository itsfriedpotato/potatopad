// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {ArgusV6SafeOwned} from "argus-v6/base/ArgusV6SafeOwned.sol";
import {QuoteKind, PricePoolSpec} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {ArgusV6SafePriceFeed} from "../../src/ArgusV6SafePriceFeed.sol";
import {ArgusV6SafePriceReader} from "../../src/ArgusV6SafePriceReader.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";
import {MockToken} from "../helpers/AddonMocks.sol";

/// @notice Every refusal and every role of the recorder.
contract RecorderTest is AddonUnitBase {
    event KeeperSet(address indexed keeper, bool oldOn, bool on);
    event NamedHookSet(address indexed hook, bool oldOn, bool on);
    event BandSet(address indexed asset, uint128 oldLo, uint128 oldHi, uint128 lo, uint128 hi);
    event FeedRemoved(address indexed asset, bytes32 indexed poolId);
    event Sampled(address indexed asset, int24 tick, uint128 liquidity, uint32 n);
    event FeedAdded(
        address indexed asset,
        bytes32 indexed poolId,
        address hooks,
        bool nativeCounter,
        uint32 minSpacing,
        uint32 maxAge,
        uint32 minSamples,
        uint128 minLiquidity
    );
    event FeedParamsSet(
        address indexed asset,
        uint32 oldMinSpacing,
        uint32 oldMaxAge,
        uint32 oldMinSamples,
        uint128 oldMinLiquidity,
        uint32 minSpacing,
        uint32 maxAge,
        uint32 minSamples,
        uint128 minLiquidity
    );

    // A hook address with only BEFORE_ADD_LIQUIDITY set (allowed when named, with code: setUp gives it some), and
    // each return-delta flag. Round 8 C4: a swap callback (BEFORE_SWAP or AFTER_SWAP) is refused at naming.
    address constant HOOK_PLAIN = address(uint160(0xA000 << 14) | Hooks.BEFORE_ADD_LIQUIDITY_FLAG);
    address constant HOOK_BEFORE_RD =
        address(uint160(0xA001 << 14) | Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG);
    address constant HOOK_AFTER_RD =
        address(uint160(0xA002 << 14) | Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG);

    function setUp() public override {
        super.setUp();
        vm.etch(HOOK_PLAIN, hex"00");
    }

    // ---------------------------------------------------------------- constructor
    function test_constructor_refusesZeros() public {
        IPoolManager p = IPoolManager(address(pm));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new R(address(0), address(portal), p, address(usdc));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new R(SAFE, address(0), p, address(usdc));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new R(SAFE, address(portal), IPoolManager(address(0)), address(usdc));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new R(SAFE, address(portal), p, address(0));
    }

    function test_constructor_setsImmutables() public view {
        assertEq(rec.safe(), SAFE);
        assertEq(rec.portal(), address(portal));
        assertEq(address(rec.poolManager()), address(pm));
        assertEq(rec.usdc(), address(usdc));
        assertEq(rec.CARDINALITY(), 256);
    }

    // ---------------------------------------------------------------- roles
    function test_safeOnly_everySetter() public {
        _addFeed(TICK_ONE_USD);
        vm.startPrank(OTHER);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.setKeeper(OTHER, true);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.setNamedHook(HOOK_PLAIN, true);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.setBand(address(asset), 1, 2);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        rec.removeFeed(address(asset));
        vm.stopPrank();
    }

    function test_keeperOnly_safeIsNotAKeeper() public {
        _addFeed(TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(OTHER);
        vm.expectRevert(R.NotKeeper.selector);
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
        vm.prank(SAFE);
        vm.expectRevert(R.NotKeeper.selector);
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
    }

    function test_setKeeper_onOff_events_zero() public {
        vm.expectEmit(true, true, true, true);
        emit KeeperSet(OTHER, false, true);
        vm.prank(SAFE);
        rec.setKeeper(OTHER, true);
        assertTrue(rec.isKeeper(OTHER));
        vm.expectEmit(true, true, true, true);
        emit KeeperSet(OTHER, true, false);
        vm.prank(SAFE);
        rec.setKeeper(OTHER, false);
        assertFalse(rec.isKeeper(OTHER));
        _addFeed(TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(OTHER);
        vm.expectRevert(R.NotKeeper.selector);
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
        vm.prank(SAFE);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        rec.setKeeper(address(0), true);
    }

    // ---------------------------------------------------------------- the hook allowlist
    function test_setNamedHook_refusesReturnDeltaFlags() public {
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, HOOK_BEFORE_RD));
        rec.setNamedHook(HOOK_BEFORE_RD, true);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, HOOK_AFTER_RD));
        rec.setNamedHook(HOOK_AFTER_RD, true);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        rec.setNamedHook(address(0), true);
        vm.stopPrank();
        assertFalse(rec.isNamedHook(HOOK_BEFORE_RD));
    }

    function test_setNamedHook_onOff_andRemovingFlaggedIsAllowed() public {
        vm.expectEmit(true, true, true, true);
        emit NamedHookSet(HOOK_PLAIN, false, true);
        vm.prank(SAFE);
        rec.setNamedHook(HOOK_PLAIN, true);
        assertTrue(rec.isNamedHook(HOOK_PLAIN));
        vm.expectEmit(true, true, true, true);
        emit NamedHookSet(HOOK_PLAIN, true, false);
        vm.prank(SAFE);
        rec.setNamedHook(HOOK_PLAIN, false);
        assertFalse(rec.isNamedHook(HOOK_PLAIN));
        vm.prank(SAFE); // an un-name never needs the flags check
        rec.setNamedHook(HOOK_AFTER_RD, false);
    }

    function test_portal78HookFamilyBits_areRefusedByTheNamedRule() public {
        // Design §4's measured permission bits: Portal 7 hooks 0x2044, Portal 8 hooks 0x20CC. Both carry a return-delta
        // flag, so the Safe-named rule (design §6.1) refuses both families. See ADDON_CONTRACTS.md.
        address p7 = address(uint160(0xB00 << 14) | 0x2044);
        address p8 = address(uint160(0xB01 << 14) | 0x20CC);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, p7));
        rec.setNamedHook(p7, true);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, p8));
        rec.setNamedHook(p8, true);
        vm.stopPrank();
    }

    function _hookedKey(address hook) internal returns (PoolKey memory k, bytes32 id) {
        k = _keyFor(address(asset), address(usdc), hook);
        id = PoolId.unwrap(k.toId());
        _setPool(id, TICK_ONE_USD, 1e6);
    }

    function test_addFeed_unknownHookRefused() public {
        (PoolKey memory k,) = _hookedKey(HOOK_PLAIN);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, HOOK_PLAIN));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_namedHookAccepted() public {
        (PoolKey memory k, bytes32 id) = _hookedKey(HOOK_PLAIN);
        vm.startPrank(SAFE);
        rec.setNamedHook(HOOK_PLAIN, true);
        assertEq(rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR), id);
        vm.stopPrank();
    }

    function test_addFeed_unnamedAfterwards_refusesNewFeed_keepsLiveFeedSampling() public {
        (PoolKey memory k,) = _hookedKey(HOOK_PLAIN);
        vm.startPrank(SAFE);
        rec.setNamedHook(HOOK_PLAIN, true);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        rec.setNamedHook(HOOK_PLAIN, false);
        vm.stopPrank();
        MockToken b = new MockToken("B", 18);
        (PoolKey memory k2) = _keyFor(address(b), address(usdc), HOOK_PLAIN);
        _setPool(PoolId.unwrap(k2.toId()), TICK_ONE_USD, 1e6);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, HOOK_PLAIN));
        rec.addFeed(k2, address(b), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), TICK_ONE_USD, 0));
    }

    function test_addFeed_portal9TaxHook_verifiedOnChain() public {
        // A Portal 9 TaxHook carries the return-delta flags: it passes as the launch's own hook, never as a named one.
        address tax = address(uint160(0xA003 << 14) | 0x28EC);
        (PoolKey memory k, bytes32 id) = _hookedKey(tax);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, tax));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        portal.setHook(address(asset), tax);
        vm.prank(SAFE);
        assertEq(rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR), id);
    }

    function test_addFeed_anotherLaunchsHook_refused() public {
        address tax = address(uint160(0xA003 << 14) | 0x28EC);
        MockToken b = new MockToken("B", 18);
        portal.setHook(address(b), tax); // the hook belongs to b, not to asset
        (PoolKey memory k,) = _hookedKey(tax);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, tax));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_assetsOwnLaunchHook_butTheKeyNamesAnother_refused() public {
        // The asset has a launch hook; the key carries a different one. Having a launch is not enough.
        address own = address(uint160(0xA003 << 14) | 0x28EC);
        address other = address(uint160(0xA004 << 14) | 0x28EC);
        portal.setHook(address(asset), own);
        (PoolKey memory k,) = _hookedKey(other);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, other));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    // ---------------------------------------------------------------- addFeed: counter, key, params
    function test_addFeed_assetNotInKey() public {
        MockToken b = new MockToken("B", 18);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.AssetNotInKey.selector, address(b)));
        rec.addFeed(key, address(b), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.expectRevert(abi.encodeWithSelector(R.AssetNotInKey.selector, address(0)));
        rec.addFeed(key, address(0), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.stopPrank();
    }

    function test_addFeed_counterMustBeUsdcOrNative() public {
        MockToken eur = new MockToken("EUR", 6);
        PoolKey memory k = _keyFor(address(asset), address(eur), address(0));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.BadCounter.selector, address(eur)));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_usdcItselfIsNotAnAsset() public {
        PoolKey memory k = PoolKey(Currency.wrap(address(0)), Currency.wrap(address(usdc)), 500, 10, IHooks(address(0)));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.BadCounter.selector, address(0)));
        rec.addFeed(k, address(usdc), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.BadCounter.selector, address(asset)));
        rec.addFeed(key, address(usdc), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_nativeAssetRefused() public {
        PoolKey memory k = PoolKey(Currency.wrap(address(0)), Currency.wrap(address(usdc)), 500, 10, IHooks(address(0)));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.AssetNotInKey.selector, address(0)));
        rec.addFeed(k, address(0), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_nativeCounter_flagged() public {
        PoolKey memory k =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(address(asset)), 2500, 50, IHooks(address(0)));
        bytes32 id = PoolId.unwrap(k.toId());
        _setPool(id, 276_324, 1e6);
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        assertTrue(rec.feed(address(asset)).nativeCounter);
    }

    function test_addFeed_usdcCounter_notFlagged() public {
        _addFeed(TICK_ONE_USD);
        assertFalse(rec.feed(address(asset)).nativeCounter);
    }

    function test_addFeed_params_boundaries() public {
        _setPool(poolId, TICK_ONE_USD, 1e6);
        vm.startPrank(SAFE);
        // [minSpacing, maxAge, minSamples, minLiquidity]
        uint32 big = rec.MAX_MIN_SPACING();
        _badParams(0, 10, 1, 1); // zero spacing
        _badParams(0, 0, 1, 1); // zero spacing, with the only maxAge its cap would allow
        _badParams(big + 1, big + 1, 1, 1); // spacing above the maximum
        _badParams(30, 29, 1, 1); // maxAge below spacing
        _badParams(30, 301, 1, 1); // maxAge above 10 x spacing
        _badParams(30, 300, 0, 1); // no samples
        _badParams(30, 300, 256, 1); // minSamples can never be met
        _badParams(30, 300, 255, 0); // no floor
        rec.addFeed(key, address(asset), big, big * 10, 255, 1); // every upper bound accepted
        vm.stopPrank();
    }

    function test_setFeedParams_lowerBoundsAccepted() public {
        _addFeed(TICK_ONE_USD);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), 1, 1, 1, 1);
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.minSpacing, 1);
        assertEq(f.maxAge, 1);
        assertEq(f.minSamples, 1);
        assertEq(f.minLiquidity, 1);
    }

    function _badParams(uint32 a, uint32 b, uint32 c, uint128 d) internal {
        vm.expectRevert(R.BadFeedParams.selector);
        rec.addFeed(key, address(asset), a, b, c, d);
    }

    function test_addFeed_oneFeedPerAsset_onePerPool() public {
        _addFeed(TICK_ONE_USD);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.FeedExists.selector, address(asset)));
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        assertEq(rec.assetOfPool(poolId), address(asset));
    }

    function test_addFeed_poolAlreadyFed_refused() public {
        // Unreachable through the public functions (USDC is refused as an asset, so a pool has one possible asset): a
        // defence in depth. Forget the feed record alone, and the pool's own guard still refuses.
        _addFeed(TICK_ONE_USD);
        bytes32 feedSlot = keccak256(abi.encode(address(asset), uint256(0)));
        vm.store(address(rec), feedSlot, bytes32(0)); // poolId of asset's feed: forget it, keep assetOfPool
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.PoolFeedExists.selector, poolId));
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_uninitializedPool() public {
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.PoolNotInitialized.selector, poolId));
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_refusedInsideUnlock() public {
        _setPool(poolId, TICK_ONE_USD, 1e6);
        pm.setUnlocked(true);
        vm.prank(SAFE);
        vm.expectRevert(R.PoolManagerUnlocked.selector);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_state_firstSample_events() public {
        _setPool(poolId, TICK_ONE_USD, 777_777);
        vm.expectEmit(true, true, true, true);
        emit FeedAdded(address(asset), poolId, address(0), false, SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.expectEmit(true, true, true, true);
        emit Sampled(address(asset), TICK_ONE_USD, 777_777, 1);
        vm.prank(SAFE);
        assertEq(rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR), poolId);
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.poolId, poolId);
        assertEq(f.minSpacing, SPACING);
        assertEq(f.maxAge, MAX_AGE);
        assertEq(f.minSamples, MIN_SAMPLES);
        assertEq(f.minLiquidity, FLOOR);
        assertEq(f.index, 0);
        assertEq(f.card, 1);
        assertEq(f.lastTick, TICK_ONE_USD);
        assertEq(f.bandLo, 0);
        assertEq(f.bandHi, 0);
        assertEq(rec.assetOfPool(poolId), address(asset));
        PoolKey memory k = rec.keyOf(address(asset));
        assertEq(PoolId.unwrap(k.toId()), poolId);
        R.Observation memory o = rec.observation(address(asset), 0);
        assertEq(o.ts, vm.getBlockTimestamp());
        assertEq(o.tickCum, 0);
        assertEq(o.n, 1);
        assertEq(o.liq, 777_777);
    }

    // ---------------------------------------------------------------- setFeedParams, setBand
    function test_setters_unknownFeed() public {
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.setBand(address(asset), 1, 2);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.removeFeed(address(asset));
        vm.stopPrank();
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.pokeChecked(address(asset), 0, 0);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.consult(address(asset), WINDOW);
    }

    function test_setFeedParams_refusesBad_setsGood_event() public {
        _addFeed(TICK_ONE_USD);
        vm.startPrank(SAFE);
        vm.expectRevert(R.BadFeedParams.selector);
        rec.setFeedParams(address(asset), SPACING, SPACING - 1, MIN_SAMPLES, FLOOR);
        vm.expectEmit(true, true, true, true);
        emit FeedParamsSet(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR, 12, 120, 25, 5);
        rec.setFeedParams(address(asset), 12, 120, 25, 5);
        vm.stopPrank();
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.minSpacing, 12);
        assertEq(f.maxAge, 120);
        assertEq(f.minSamples, 25);
        assertEq(f.minLiquidity, 5);
    }

    function test_setBand_refusals_cannotBeCleared() public {
        _addFeed(TICK_ONE_USD);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.BadBand.selector, 0, 0));
        rec.setBand(address(asset), 0, 0); // M2 is not offered: a band can never be cleared
        vm.expectRevert(abi.encodeWithSelector(R.BadBand.selector, 0, 5));
        rec.setBand(address(asset), 0, 5);
        vm.expectRevert(abi.encodeWithSelector(R.BadBand.selector, 5, 5));
        rec.setBand(address(asset), 5, 5);
        vm.expectRevert(abi.encodeWithSelector(R.BadBand.selector, 6, 5));
        rec.setBand(address(asset), 6, 5);
        vm.expectEmit(true, true, true, true);
        emit BandSet(address(asset), 0, 0, 5, 6);
        rec.setBand(address(asset), 5, 6);
        vm.expectEmit(true, true, true, true);
        emit BandSet(address(asset), 5, 6, 7, 9);
        rec.setBand(address(asset), 7, 9);
        vm.stopPrank();
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.bandLo, 7);
        assertEq(f.bandHi, 9);
    }

    // ---------------------------------------------------------------- removeFeed
    function test_removeFeed_clears_andCanBeReAddedWithAFreshHistory() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(30, TICK_ONE_USD);
        vm.expectEmit(true, true, true, true);
        emit FeedRemoved(address(asset), poolId);
        vm.prank(SAFE);
        rec.removeFeed(address(asset));
        assertEq(rec.feed(address(asset)).poolId, bytes32(0));
        assertEq(rec.assetOfPool(poolId), address(0));
        assertEq(Currency.unwrap(rec.keyOf(address(asset)).currency0), address(0));
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.UnknownFeed.selector, address(asset)));
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
        // re-added: the old ring is unreachable; the history starts again
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.card, 1);
        assertEq(f.index, 0);
        uint32 t0 = uint32(vm.getBlockTimestamp());
        vm.expectRevert(abi.encodeWithSelector(R.ShortHistory.selector, t0, t0 - WINDOW));
        rec.consult(address(asset), WINDOW); // never the removed feed's old samples
    }

    function test_removeFeed_afterRemoval_oldRingNotRead() public {
        // the old ring's samples sit at a far tick; a re-added feed must average only the new one
        _addFeed(100);
        _feedFor(40, 100);
        vm.prank(SAFE);
        rec.removeFeed(address(asset));
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _setPool(poolId, TICK_ONE_USD, 1e6);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        _feedFor(25, TICK_ONE_USD);
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, TICK_ONE_USD);
    }

    function test_removeFeed_refusedWhileLiveRouteUsesIt_thenAllowedAfterRepoint() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.startPrank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec), address(asset), WINDOW, 1), 0);
        vm.expectRevert(abi.encodeWithSelector(R.RouteUsesFeed.selector, address(asset)));
        rec.removeFeed(address(asset));
        vm.stopPrank();
        // re-point to a second recorder, then removal goes through
        R rec2 = new R(SAFE, address(portal), IPoolManager(address(pm)), address(usdc));
        vm.startPrank(SAFE);
        reg.setPriceVenue(address(rec2), KIND_TWAP, true);
        rec2.setKeeper(KEEPER, true);
        rec2.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        rec2.setBand(address(asset), 1, type(uint128).max);
        vm.stopPrank();
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            vm.prank(KEEPER);
            rec2.pokeChecked(address(asset), TICK_ONE_USD, 0);
        }
        vm.startPrank(SAFE);
        reg.setPricePools(address(asset), _spec(address(rec2), address(asset), WINDOW, 1), 0);
        rec.removeFeed(address(asset));
        vm.stopPrank();
        assertEq(rec.feed(address(asset)).poolId, bytes32(0));
    }

    function test_removeFeed_refusedWhenTheRecorderIsTheSecondPoolOfARoute() public {
        // The route's primary is a Safe price; the recorder sits second: the check walks the whole route.
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        ArgusV6SafePriceFeed sf = new ArgusV6SafePriceFeed(SAFE, address(usdc), 7 days);
        ArgusV6SafePriceReader sr = new ArgusV6SafePriceReader();
        PricePoolSpec[] memory s = new PricePoolSpec[](2);
        s[0].factory = address(sf);
        s[0].pool = address(asset);
        s[0].minLiquidity = 1;
        s[1].factory = address(rec);
        s[1].pool = address(asset);
        s[1].twapWindow = WINDOW;
        s[1].minLiquidity = 1;
        vm.startPrank(SAFE);
        reg.setPriceReader("SAFE_SET_PRICE", address(sr));
        reg.setPriceVenue(address(sf), "SAFE_SET_PRICE", true);
        sf.setPrice(address(asset), 1e18, uint64(vm.getBlockTimestamp() + 1 days), false);
        rec.setBand(address(asset), 1, type(uint128).max);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), s, 1_000);
        vm.expectRevert(abi.encodeWithSelector(R.RouteUsesFeed.selector, address(asset)));
        rec.removeFeed(address(asset));
        vm.stopPrank();
    }

    function test_removeFeed_anotherRecordersRouteDoesNotBlock() public {
        // The asset's route is on a second recorder: this recorder's feed is free to go.
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        R rec2 = new R(SAFE, address(portal), IPoolManager(address(pm)), address(usdc));
        vm.startPrank(SAFE);
        reg.setPriceVenue(address(rec2), KIND_TWAP, true);
        rec2.setKeeper(KEEPER, true);
        rec2.addFeed(key, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        rec2.setBand(address(asset), 1, type(uint128).max);
        vm.stopPrank();
        for (uint256 i; i < 25; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            vm.prank(KEEPER);
            rec2.pokeChecked(address(asset), TICK_ONE_USD, 0);
        }
        vm.startPrank(SAFE);
        reg.admitQuote(address(asset), QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(address(asset), _spec(address(rec2), address(asset), WINDOW, 1), 0);
        rec.removeFeed(address(asset));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- pokeChecked
    function test_poke_refusedInsideUnlock() public {
        _addFeed(TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        pm.setUnlocked(true);
        vm.prank(KEEPER);
        vm.expectRevert(R.PoolManagerUnlocked.selector);
        rec.pokeChecked(address(asset), TICK_ONE_USD, 100);
    }

    function test_poke_tickMoved_bothWays_boundaryInclusive() public {
        _addFeed(1000);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.startPrank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.TickMoved.selector, int24(1000), int24(1021), uint24(20)));
        rec.pokeChecked(address(asset), 1021, 20); // live 21 below the read
        vm.expectRevert(abi.encodeWithSelector(R.TickMoved.selector, int24(1000), int24(979), uint24(20)));
        rec.pokeChecked(address(asset), 979, 20); // live 21 above the read
        assertTrue(rec.pokeChecked(address(asset), 1020, 20));
        vm.warp(vm.getBlockTimestamp() + SPACING);
        assertTrue(rec.pokeChecked(address(asset), 980, 20));
        vm.stopPrank();
    }

    function test_poke_extremeTicks_noOverflowInDeviation() public {
        _addFeed(887_272);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.TickMoved.selector, int24(887_272), int24(-887_272), uint24(0)));
        rec.pokeChecked(address(asset), -887_272, 0);
    }

    function test_poke_insideSpacing_changesNothing_noEvent() public {
        _addFeed(TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + SPACING - 1);
        _setPool(poolId, TICK_ONE_USD + 500, 5);
        vm.recordLogs();
        vm.prank(KEEPER);
        assertFalse(rec.pokeChecked(address(asset), TICK_ONE_USD + 500, 0));
        assertEq(vm.getRecordedLogs().length, 0, "no event without a state change");
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.index, 0);
        assertEq(f.card, 1);
        assertEq(f.lastTick, TICK_ONE_USD);
    }

    function test_poke_atSpacing_stores_foldsThePreviousTick() public {
        _addFeed(100);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _setPool(poolId, 200, 42);
        vm.expectEmit(true, true, true, true);
        emit Sampled(address(asset), 200, 42, 2);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), 200, 0));
        R.Observation memory o = rec.observation(address(asset), 1);
        assertEq(o.ts, vm.getBlockTimestamp());
        assertEq(o.tickCum, int56(100) * int56(uint56(SPACING)), "the OLD tick held for the elapsed time");
        assertEq(o.n, 2);
        assertEq(o.liq, 42);
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.index, 1);
        assertEq(f.card, 2);
        assertEq(f.lastTick, 200);
    }

    function test_poke_timestampPast2106_storesNothing_readsRevert() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.warp(uint256(type(uint32).max) + 100);
        vm.prank(KEEPER);
        assertFalse(rec.pokeChecked(address(asset), TICK_ONE_USD, 0));
        vm.expectRevert();
        rec.consult(address(asset), WINDOW);
    }

    function test_poke_cardStopsAt256_indexWraps() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(255, TICK_ONE_USD);
        R.Feed memory f = rec.feed(address(asset));
        assertEq(f.card, 256);
        assertEq(f.index, 255);
        _feedFor(1, TICK_ONE_USD);
        f = rec.feed(address(asset));
        assertEq(f.card, 256);
        assertEq(f.index, 0);
        assertEq(rec.observation(address(asset), 0).n, 257);
    }

    // ---------------------------------------------------------------- consult
    function test_consult_zeroWindow() public {
        _addFeed(TICK_ONE_USD);
        vm.expectRevert(R.ZeroWindow.selector);
        rec.consult(address(asset), 0);
    }

    function test_consult_windowTooThin_boundary() public {
        _addFeed(TICK_ONE_USD);
        // minSamples 10, spacing 30: at most window 600 (10 x 2 x 30)
        vm.expectRevert(abi.encodeWithSelector(R.WindowTooThin.selector, uint32(601), MIN_SAMPLES, SPACING));
        rec.consult(address(asset), 601);
        vm.expectRevert(
            abi.encodeWithSelector(
                R.ShortHistory.selector, uint32(vm.getBlockTimestamp()), uint32(vm.getBlockTimestamp()) - 600
            )
        );
        rec.consult(address(asset), 600); // past the thinness check
    }

    function test_consult_shortHistory() public {
        _addFeed(TICK_ONE_USD);
        uint32 t0 = uint32(vm.getBlockTimestamp());
        _feedFor(19, TICK_ONE_USD); // 570 s of history
        vm.expectRevert(abi.encodeWithSelector(R.ShortHistory.selector, t0, uint32(vm.getBlockTimestamp()) - WINDOW));
        rec.consult(address(asset), WINDOW);
    }

    function test_consult_ringOverwrite_shortHistoryAgain() public {
        // spacing 30 x 256 slots: a 7,680-s span. A longer window refuses once the ring has wrapped.
        _setPool(poolId, TICK_ONE_USD, 1e6);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, 255, FLOOR);
        _feedFor(300, TICK_ONE_USD);
        uint32 oldest = rec.observation(address(asset), 45).ts; // index 44 is latest (300 % 256), 45 the oldest
        uint32 target = uint32(vm.getBlockTimestamp()) - 7_680;
        vm.expectRevert(abi.encodeWithSelector(R.ShortHistory.selector, oldest, target));
        rec.consult(address(asset), 7_680);
        rec.consult(address(asset), 7_650); // the whole ring's span: exactly the oldest slot; 255 samples
    }

    function test_consult_tooFewSamples_boundary() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 21, FLOOR);
        vm.warp(vm.getBlockTimestamp() + 1);
        // [now - 600, now]: 20 samples are strictly after the target
        vm.expectRevert(abi.encodeWithSelector(R.TooFewSamples.selector, 20, 21));
        rec.consult(address(asset), WINDOW);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 20, FLOOR);
        rec.consult(address(asset), WINDOW);
    }

    function test_consult_stale_justPast() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(40, TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + MAX_AGE + 1);
        vm.expectRevert(abi.encodeWithSelector(R.Stale.selector, MAX_AGE + 1, MAX_AGE));
        rec.consult(address(asset), WINDOW);
    }

    function test_consult_atMaxAge_passes() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(40, TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + MAX_AGE);
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, TICK_ONE_USD);
    }

    function test_consult_liquidityFloor_boundary() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, TICK_ONE_USD, FLOOR - 1);
        vm.expectRevert(abi.encodeWithSelector(R.LiquidityBelowFloor.selector, FLOOR - 1, FLOOR));
        rec.consult(address(asset), WINDOW);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _poke(address(asset), poolId, TICK_ONE_USD, FLOOR);
        (,, uint128 l,,,) = rec.consult(address(asset), WINDOW);
        assertEq(l, FLOOR);
    }

    function test_consult_returnsFeedFields() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.prank(SAFE);
        rec.setBand(address(asset), 11, 22);
        (int24 m, uint128 hm, uint128 l, uint128 lo, uint128 hi, bool nat) = rec.consult(address(asset), WINDOW);
        assertEq(m, TICK_ONE_USD);
        assertEq(hm, 1e6);
        assertEq(l, 1e6);
        assertEq(lo, 11);
        assertEq(hi, 22);
        assertFalse(nat);
    }

    function test_consult_windowStartExactlyAtTheLatestSample_noSampleInside() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 3, FLOOR);
        vm.warp(vm.getBlockTimestamp() + 150);
        vm.expectRevert(abi.encodeWithSelector(R.TooFewSamples.selector, 0, 3));
        rec.consult(address(asset), 150);
    }

    function test_consult_wholeWindowAfterTheLatestSample_noSampleInside() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.warp(vm.getBlockTimestamp() + 100);
        vm.expectRevert(abi.encodeWithSelector(R.TooFewSamples.selector, 0, MIN_SAMPLES));
        rec.consult(address(asset), 50);
    }

    function test_consult_windowStartExactlyOnASample_thatSampleIsNotInside() public {
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 21, FLOOR);
        // the target falls exactly on a stored sample: 20 samples are strictly after it
        vm.expectRevert(abi.encodeWithSelector(R.TooFewSamples.selector, 20, 21));
        rec.consult(address(asset), 600);
    }

    function test_consult_afterTheRingWraps_interpolatesByHand() public {
        // 300 samples at tick 100 (the ring has wrapped), then 10 at 200. The latest interval starts folding 100 first.
        _addFeed(100);
        _feedFor(300, 100);
        _setPool(poolId, 200, 1e6);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), 200, 0);
        _feedFor(10, 200);
        // from now: 300 s at 200, before that at 100. Window 415: 300 x 200 + 115 x 100 = 71,500; / 415 = 172.28
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 7, FLOOR);
        (int24 m,,,,,) = rec.consult(address(asset), 415);
        assertEq(m, 172);
    }

    function test_consult_noLivePoolRead() public {
        // the pool moves after the last sample: consult is unchanged (it reads recorded samples only, design §6.2)
        _addFeed(TICK_ONE_USD);
        _feedFor(25, TICK_ONE_USD);
        (int24 m0,,,,,) = rec.consult(address(asset), WINDOW);
        _setPool(poolId, 500_000, 1);
        pm.setUnlocked(true); // and it works inside an unlock: the bond path's read happens there
        (int24 m1,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m1, m0);
    }

    function test_consult_interpolatesAtTheWindowStart() public {
        // tick 100 for 300 s then 200 for 300 s, window start inside a 30-s interval: exact value by hand
        _addFeed(100);
        _feedFor(10, 100); // 300 s at 100
        _setPool(poolId, 200, 1e6);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), 200, 0); // the last interval still folds 100
        _feedFor(10, 200); // 300 more s at 200
        // from now: 300 s at 200; before that 330 s at 100. Window 415: 300 x 200 + 115 x 100 = 71,500; / 415 = 172.28
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, 7, FLOOR);
        (int24 m,,,,,) = rec.consult(address(asset), 415);
        assertEq(m, 172);
    }

    function test_consult_negativeMeanRoundsDown() public {
        _addFeed(-100);
        _feedFor(20, -100);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _setPool(poolId, -101, 1e6);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), -101, 0);
        vm.warp(vm.getBlockTimestamp() + SPACING); // 30 s at -101, then all at -100: mean -100.05 floors to -101
        _setPool(poolId, -100, 1e6);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), -100, 0);
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, -101);
    }

    function test_consult_negativeExactMeanNotRoundedFurther() public {
        _addFeed(-100);
        _feedFor(25, -100);
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, -100);
    }

    function test_consult_positiveMeanRoundsDown() public {
        _addFeed(100);
        _feedFor(20, 100);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        _setPool(poolId, 101, 1e6);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), 101, 0);
        vm.warp(vm.getBlockTimestamp() + SPACING); // 30 s at 101, the rest at 100
        _setPool(poolId, 100, 1e6);
        vm.prank(KEEPER);
        rec.pokeChecked(address(asset), 100, 0);
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, 100);
    }

    function test_overflow_extremeTickForTheWholeUint32Range() public {
        // MAX_TICK held for 2^32 - 1 - t0 seconds does not overflow int56; the review's bound, exercised
        _addFeed(887_272);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), 1, 10, 1, 1);
        vm.warp(type(uint32).max - 1);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), 887_272, 0));
        // that sample ends a gap (the gap rule): one more second, and a 1-s window starts at the gap's end
        vm.warp(type(uint32).max);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), 887_272, 0));
        (int24 m,,,,,) = rec.consult(address(asset), 1);
        assertEq(m, 887_272);
    }

    function test_overflow_minTick() public {
        _addFeed(-887_272);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), 1, 10, 1, 1);
        vm.warp(type(uint32).max - 1);
        _poke(address(asset), poolId, -887_272, 1e6);
        vm.warp(type(uint32).max); // as above: past the gap's end
        _poke(address(asset), poolId, -887_272, 1e6);
        (int24 m,,,,,) = rec.consult(address(asset), 1);
        assertEq(m, -887_272);
    }
}
