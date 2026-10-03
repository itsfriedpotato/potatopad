// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";
import {P1cBase} from "./P1cBase.sol";
// The measurement harnesses, imported so their artifacts are linked for `deployCodeTo`.
import {ArgusV6TaxHookNoRef, ArgusV6TaxHookNoCheckpoint} from "./P1cHarness.sol";

/// @notice The rate-limited reference tick (R-HOOK-8): its initial value after the Portal's own swaps, the write order
///         (eff computed from the STORED refBlock before the checkpoint is written), the MAX_STEP clamp both ways, the
///         view, convergence on a quiet pool, and the per-swap gas it adds (E1e, §0 item 6: target < 5,000). P4 proves
///         it with the attack suite.
contract ArgusV6TaxHookRefTest is P1cBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    int24 constant STEP = ArgusV6Fees.MAX_STEP;

    function _cp(L memory l) internal view returns (int24 openTick, int24 refTick, uint256 tickBlock, uint256 lb) {
        return l.hook.checkpoint();
    }

    /// @dev +1 if a buy raises the pool tick (quote = currency1), -1 if it lowers it.
    function _up(L memory l) internal pure returns (int24) {
        return l.q0 ? int24(-1) : int24(1);
    }

    /// @notice R-HOOK-8 initial value: in the afterSwap of EACH Portal swap (SEED, then OPENING), keyed on
    ///         `sender == portal`, `refTick` = the post-swap tick; the last write stands, so the reference starts after
    ///         the launch's own buys. `tickBlock` = the launch block.
    function test_R_HOOK_8_initialValueAfterPortalSwaps() public {
        for (uint256 o; o < 2; ++o) {
            Cfg memory c = _cfg(6, o == 0, 100, 100);
            L memory l = _launch(c); // SEED inside
            (, int24 ref1, uint256 tb,) = _cp(l);
            assertEq(ref1, _tick(l), "after SEED: the post-seed tick");
            assertEq(tb, vm.getBlockNumber());
            _portalSwap(l, true, -int256(500e6), l.hook.OPENING(), ALICE);
            (, int24 ref2,,) = _cp(l);
            assertEq(ref2, _tick(l), "after OPENING: the post-opening tick");
            assertTrue(ref2 != ref1, "the opening moved it");
            assertEq(l.hook.effectiveRefTick(), ref2);
        }
    }

    /// @notice R-HOOK-8 write order (the required test): on the first swap of block b the hook computes eff(b) with the
    ///         STORED tickBlock as refBlock, THEN writes (openTick, refTick = eff, tickBlock = b). A pump of D ticks in
    ///         block b is invisible to the reference in b (its opening tick is the pre-pump price); in b+1 the reference
    ///         has moved exactly MAX_STEP (b+1 - refBlock = 1). Written the other way round, b - refBlock would be 0 and
    ///         the reference would never move. The view agrees with the stored value, widens by MAX_STEP per quiet block,
    ///         and a dip is clamped the same way.
    function test_R_HOOK_8_writeOrderAndClamp() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(6, o == 0, 100, 100));
            vm.warp(vm.getBlockTimestamp() + 3);
            (, int24 r0,,) = _cp(l);
            vm.roll(vm.getBlockNumber() + 5);
            uint256 b = vm.getBlockNumber();
            _swap(l, ALICE, true, -int256(3_000e6)); // first swap of b: a pump
            (int24 openB, int24 refB, uint256 tbB,) = _cp(l);
            assertEq(openB, r0, "the block-opening tick of b is the pre-pump price");
            assertEq(refB, r0, "eff(b) = clamp(open = ref) = ref");
            assertEq(tbB, b);
            int24 pumped = _tick(l);
            assertGt((pumped - r0) * _up(l), 1_000, "pumped by more than 1,000 ticks");
            assertEq(l.hook.effectiveRefTick(), r0, "same block: the stored reference");

            vm.roll(b + 1);
            assertEq(l.hook.effectiveRefTick(), r0 + STEP * _up(l), "view: MAX_STEP for 1 block");
            _swap(l, BOB, true, -int256(1e6)); // first swap of b+1
            (int24 open1, int24 ref1, uint256 tb1,) = _cp(l);
            assertEq(open1, pumped);
            assertEq(ref1, r0 + STEP * _up(l), "write order: b+1 - refBlock(b) = 1, not 0");
            assertEq(tb1, b + 1);

            // 10 quiet blocks: the window widens by MAX_STEP per block.
            vm.roll(b + 11);
            assertEq(l.hook.effectiveRefTick(), ref1 + 10 * STEP * _up(l));

            // A dip below the reference: clamped from below the same way.
            _swap(l, ALICE, false, -int256(l.token.balanceOf(ALICE)));
            _swap(l, BOB, false, -int256(l.token.balanceOf(BOB)));
            (, int24 ref11,,) = _cp(l);
            int24 dipped = _tick(l);
            assertLt((dipped - ref11) * _up(l), -int24(3) * STEP, "dipped well below the reference");
            vm.roll(b + 14);
            assertEq(l.hook.effectiveRefTick(), ref11 - 3 * STEP * _up(l), "a dip is rate-limited too");
        }
    }

    /// @notice R-HOOK-8: no staleness. On a quiet pool `b - refBlock` grows, the window widens and the reference
    ///         converges to the unmoved price: once the window covers the gap, effectiveRefTick == the current tick, and
    ///         the next swap stores it.
    function test_R_HOOK_8_quietPoolConverges() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_cfg(18, o == 0, 100, 100));
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            _swap(l, ALICE, true, -int256(5_000e18)); // a big move the reference has not accepted
            (, int24 ref,,) = _cp(l);
            int24 gap = (_tick(l) - ref) * _up(l);
            assertGt(gap, 100);
            // forge-lint: disable-next-line(unsafe-typecast)
            uint256 need = uint256(uint24(gap / STEP)) + 1;
            vm.roll(vm.getBlockNumber() + need);
            assertEq(l.hook.effectiveRefTick(), _tick(l), "converged on the unmoved price");
            _swap(l, BOB, true, -int256(1e18));
            (int24 open, int24 ref2,,) = _cp(l);
            assertEq(ref2, open);
            // A pump of D ticks is only "accepted" after D / MAX_STEP blocks.
            // casting is safe: test values are bounded by construction.
            // forge-lint: disable-next-line(unsafe-typecast)
            assertLe(need, uint256(uint24(gap)) / uint256(uint24(STEP)) + 1);
        }
    }

    /// @notice E1e / §0 item 6: the per-swap gas the reference tick adds, measured on the first swap of a block (the
    ///         only swap that writes the checkpoint), storage cooled. Three hooks on identical launches: the real hook,
    ///         the same hook with Portal 8's checkpoint only (`ArgusV6TaxHookNoRef`), and with no checkpoint at all.
    ///         Target: the reference adds < 5,000 gas.
    function test_R_HOOK_8_gasPerSwap() public {
        string[3] memory arts = [
            "ArgusV6TaxHook.sol:ArgusV6TaxHook",
            "P1cHarness.sol:ArgusV6TaxHookNoRef",
            "P1cHarness.sol:ArgusV6TaxHookNoCheckpoint"
        ];
        uint256[3] memory first;
        uint256[3] memory second;
        for (uint256 i; i < 3; ++i) {
            hookArtifact = arts[i];
            L memory l = _launch(_cfg(6, false, 100, 100));
            vm.warp(vm.getBlockTimestamp() + 3);
            _swap(l, ALICE, true, -int256(100e6)); // warm-up: a holder exists
            vm.roll(vm.getBlockNumber() + 7);
            (first[i], second[i]) = _measureTwo(l);
        }
        console2.log("first swap of a block, gas: real / Portal-8 checkpoint only / no checkpoint");
        console2.log(first[0], first[1], first[2]);
        console2.log("second swap in the same block, gas");
        console2.log(second[0], second[1], second[2]);
        console2.log("reference tick adds (first swap of a block)", first[0] - first[1]);
        console2.log("checkpoint + reference add (first swap of a block)", first[0] - first[2]);
        assertLt(first[0] - first[1], 5_000, "E1e: the reference tick adds < 5k gas");
        // Later swaps in a block pay nothing for it: both hooks take the same early return (no storage access). Under
        // via-IR (v2.13) the two overrides' early returns compile a few gas apart (5 measured), so the check is "no
        // storage operation" (< 100 gas: a warm SLOAD is 100) rather than byte-exact equality.
        console2.log("second swap: real minus Portal-8 checkpoint only", second[0] - second[1]);
        assertApproxEqAbs(second[0], second[1], 99, "later swaps in a block pay nothing for it");
        hookArtifact = arts[0];
    }

    function _measureTwo(L memory l) internal returns (uint256 g1, uint256 g2) {
        l.quote.mint(BOB, 1e30);
        vm.startPrank(BOB, BOB);
        l.quote.approve(address(trader), type(uint256).max);
        vm.cool(address(l.hook));
        vm.cool(address(pm));
        vm.cool(address(l.token));
        vm.cool(address(l.quote));
        uint256 g = gasleft();
        trader.swap(l.key, _params(l, true, -int256(10e6)), "", BOB, BOB);
        g1 = g - gasleft();
        g = gasleft();
        trader.swap(l.key, _params(l, true, -int256(10e6)), "", BOB, BOB);
        g2 = g - gasleft();
        vm.stopPrank();
    }
}
