// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";

/// @notice Round 8 C4: a named hook is screened for swap callbacks and code, its code hash is pinned at naming and
///         copied to each feed, a dynamic-fee key on it is refused, and a feed stops sampling once the code differs.
contract NamedHookPinTest is AddonUnitBase {
    event NamedHookSet(address indexed hook, bool oldOn, bool on);
    event NamedHookPinned(address indexed hook, bytes32 codehash);

    bytes constant CODE_A = hex"00";
    bytes constant CODE_B = hex"6000";
    address constant HOOK = address(uint160(0xC000 << 14) | Hooks.BEFORE_ADD_LIQUIDITY_FLAG);

    function setUp() public override {
        super.setUp();
        vm.etch(HOOK, CODE_A);
    }

    function _hookedKey(address hook, uint24 fee) internal returns (PoolKey memory k, bytes32 id) {
        k = _keyFor(address(asset), address(usdc), hook);
        k.fee = fee;
        id = PoolId.unwrap(k.toId());
        _setPool(id, TICK_ONE_USD, 1e6);
    }

    function _named(address hook) internal {
        vm.prank(SAFE);
        rec.setNamedHook(hook, true);
    }

    function _feedOnHook() internal returns (bytes32 id) {
        PoolKey memory k;
        (k, id) = _hookedKey(HOOK, 2500);
        _named(HOOK);
        vm.prank(SAFE);
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    // ---------------------------------------------------------------- naming
    function test_setNamedHook_eachSwapCallbackRefused_unnamingThemAllowed() public {
        address before_ = address(uint160(0xC001 << 14) | Hooks.BEFORE_SWAP_FLAG);
        address after_ = address(uint160(0xC002 << 14) | Hooks.AFTER_SWAP_FLAG);
        vm.etch(before_, CODE_A);
        vm.etch(after_, CODE_A);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookGatesSwaps.selector, before_));
        rec.setNamedHook(before_, true);
        vm.expectRevert(abi.encodeWithSelector(R.HookGatesSwaps.selector, after_));
        rec.setNamedHook(after_, true);
        rec.setNamedHook(before_, false);
        rec.setNamedHook(after_, false);
        vm.stopPrank();
        assertFalse(rec.isNamedHook(before_));
        assertFalse(rec.isNamedHook(after_));
    }

    function test_setNamedHook_everyNonSwapFlagAllowed() public {
        // every permission bit but the four swap ones (two callbacks, two return deltas)
        uint160 others = Hooks.ALL_HOOK_MASK
            & ~uint160(
                Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG
                    | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
            );
        address h = address(uint160(0xC003 << 14) | others);
        vm.etch(h, CODE_A);
        _named(h);
        assertTrue(rec.isNamedHook(h));
    }

    function test_setNamedHook_noCodeRefused() public {
        address h = address(uint160(0xC004 << 14) | Hooks.BEFORE_ADD_LIQUIDITY_FLAG);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookHasNoCode.selector, h));
        rec.setNamedHook(h, true);
        vm.prank(SAFE); // un-naming an address with no code is allowed
        rec.setNamedHook(h, false);
    }

    function test_setNamedHook_pinsTheCodeHash_event_unnamingClearsIt() public {
        vm.expectEmit(true, true, true, true, address(rec));
        emit NamedHookSet(HOOK, false, true);
        vm.expectEmit(true, true, true, true, address(rec));
        emit NamedHookPinned(HOOK, keccak256(CODE_A));
        _named(HOOK);
        assertEq(rec.namedHookCodehash(HOOK), keccak256(CODE_A));
        vm.etch(HOOK, CODE_B);
        _named(HOOK); // naming again re-pins
        assertEq(rec.namedHookCodehash(HOOK), keccak256(CODE_B));
        vm.prank(SAFE);
        rec.setNamedHook(HOOK, false);
        assertEq(rec.namedHookCodehash(HOOK), bytes32(0));
    }

    // ---------------------------------------------------------------- addFeed
    function test_addFeed_pinCopiedToTheFeed() public {
        _feedOnHook();
        assertEq(rec.feedHookCodehash(address(asset)), keccak256(CODE_A));
    }

    function test_addFeed_codeChangedSinceNaming_refused() public {
        (PoolKey memory k,) = _hookedKey(HOOK, 2500);
        _named(HOOK);
        vm.etch(HOOK, CODE_B);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.HookCodeChanged.selector, HOOK, keccak256(CODE_A), keccak256(CODE_B)));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
    }

    function test_addFeed_dynamicFeeKey_namedHookRefused_launchHookAccepted() public {
        (PoolKey memory k,) = _hookedKey(HOOK, LPFeeLibrary.DYNAMIC_FEE_FLAG);
        _named(HOOK);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(R.NamedHookDynamicFee.selector, HOOK));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        // a Portal 9 launch's own hook: its key is dynamic-fee by design (the TaxHook sets the fee), and is not pinned
        address tax = address(uint160(0xA003 << 14) | 0x28EC);
        (PoolKey memory kt,) = _hookedKey(tax, LPFeeLibrary.DYNAMIC_FEE_FLAG);
        portal.setHook(address(asset), tax);
        vm.prank(SAFE);
        rec.addFeed(kt, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        assertEq(rec.feedHookCodehash(address(asset)), bytes32(0));
    }

    function test_hooklessFeed_hasNoPin() public {
        _addFeed(TICK_ONE_USD);
        assertEq(rec.feedHookCodehash(address(asset)), bytes32(0));
        _feedFor(3, TICK_ONE_USD);
    }

    // ---------------------------------------------------------------- pokeChecked
    function test_poke_refusedOnceTheCodeDiffers_readsGoStale_resumesWhenItMatches() public {
        bytes32 id = _feedOnHook();
        for (uint256 i; i < 20; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            assertTrue(_poke(address(asset), id, TICK_ONE_USD, 1e6));
        }
        vm.prank(SAFE);
        rec.setBand(address(asset), 1, type(uint128).max);
        rec.consult(address(asset), WINDOW);
        vm.etch(HOOK, CODE_B);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.HookCodeChanged.selector, HOOK, keccak256(CODE_A), keccak256(CODE_B)));
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
        rec.consult(address(asset), WINDOW); // the samples taken before still serve, up to maxAge
        vm.warp(vm.getBlockTimestamp() + MAX_AGE - SPACING + 1);
        vm.expectRevert(abi.encodeWithSelector(R.Stale.selector, MAX_AGE + 1, MAX_AGE));
        rec.consult(address(asset), WINDOW);
        vm.etch(HOOK, CODE_A);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), TICK_ONE_USD, 0));
    }

    function test_reNamingDoesNotMoveALiveFeedsPin_removeAndReAddDoes() public {
        bytes32 id = _feedOnHook();
        vm.etch(HOOK, CODE_B);
        _named(HOOK); // the Safe re-pins the hook for new feeds
        vm.warp(vm.getBlockTimestamp() + SPACING);
        vm.prank(KEEPER);
        vm.expectRevert(abi.encodeWithSelector(R.HookCodeChanged.selector, HOOK, keccak256(CODE_A), keccak256(CODE_B)));
        rec.pokeChecked(address(asset), TICK_ONE_USD, 0);
        (PoolKey memory k,) = _hookedKey(HOOK, 2500);
        vm.startPrank(SAFE);
        rec.removeFeed(address(asset));
        assertEq(rec.feedHookCodehash(address(asset)), bytes32(0));
        rec.addFeed(k, address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        vm.stopPrank();
        assertEq(rec.feedHookCodehash(address(asset)), keccak256(CODE_B));
        vm.warp(vm.getBlockTimestamp() + SPACING);
        assertTrue(_poke(address(asset), id, TICK_ONE_USD, 1e6));
    }

    function test_unnaming_leavesALiveFeedSampling() public {
        bytes32 id = _feedOnHook();
        vm.prank(SAFE);
        rec.setNamedHook(HOOK, false);
        vm.warp(vm.getBlockTimestamp() + SPACING);
        assertTrue(_poke(address(asset), id, TICK_ONE_USD, 1e6));
        assertEq(rec.feedHookCodehash(address(asset)), keccak256(CODE_A));
    }
}
