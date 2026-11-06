// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {MockPortal, MockToken} from "../helpers/AddonMocks.sol";

contract UnlockedPoker is IUnlockCallback {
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

/// @notice The recorder on a REAL v4 PoolManager: its slot layout, its unlock slot, and hook addresses it validates.
contract RealPoolManagerTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant KEEPER = address(0x4EE9);
    PoolManager pm;
    R rec;
    MockToken usdc;
    MockToken asset;
    MockPortal portal;

    function setUp() public {
        vm.warp(1_800_000_000);
        pm = new PoolManager(address(this));
        portal = new MockPortal();
        usdc = new MockToken("USDC", 6);
        asset = new MockToken("A", 18);
        rec = new R(SAFE, address(portal), IPoolManager(address(pm)), address(usdc));
        vm.prank(SAFE);
        rec.setKeeper(KEEPER, true);
    }

    function _key(address hook) internal view returns (PoolKey memory) {
        (address c0, address c1) =
            address(asset) < address(usdc) ? (address(asset), address(usdc)) : (address(usdc), address(asset));
        return PoolKey(Currency.wrap(c0), Currency.wrap(c1), 2500, 50, IHooks(hook));
    }

    function test_real_addFeed_readsTheInitializedTick_uninitializedRefused() public {
        PoolKey memory k = _key(address(0));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.PoolNotInitialized.selector, PoolId.unwrap(k.toId())));
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        pm.initialize(k, TickMath.getSqrtPriceAtTick(-200_000));
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        assertEq(rec.feed(address(asset)).lastTick, -200_000);
        assertEq(rec.observation(address(asset), 0).liq, 0);
    }

    function test_real_noSampleInsideAnUnlock_outsideOneIsFine() public {
        PoolKey memory k = _key(address(0));
        pm.initialize(k, TickMath.getSqrtPriceAtTick(100));
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        vm.warp(vm.getBlockTimestamp() + 30);
        UnlockedPoker up = new UnlockedPoker(IPoolManager(address(pm)), rec, address(asset));
        vm.prank(SAFE);
        rec.setKeeper(address(up), true);
        vm.expectRevert(R.PoolManagerUnlocked.selector);
        up.go();
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), 100, 0));
    }

    function test_real_namedHook_acceptedOnARealPool_flaggedOneRefused() public {
        address plain = address(uint160(0x7777 << 14) | Hooks.AFTER_SWAP_FLAG);
        vm.etch(plain, hex"00");
        PoolKey memory k = _key(plain);
        pm.initialize(k, TickMath.getSqrtPriceAtTick(0));
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookNotAllowed.selector, plain));
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        rec.setNamedHook(plain, true);
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        address rd = address(uint160(0x7778 << 14) | Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasReturnDelta.selector, rd));
        rec.setNamedHook(rd, true);
        vm.stopPrank();
    }

    function test_real_nativeCounterPool() public {
        PoolKey memory k =
            PoolKey(Currency.wrap(address(0)), Currency.wrap(address(asset)), 2500, 50, IHooks(address(0)));
        pm.initialize(k, TickMath.getSqrtPriceAtTick(0));
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), 30, 150, 10, 1);
        assertTrue(rec.feed(address(asset)).nativeCounter);
    }
}
