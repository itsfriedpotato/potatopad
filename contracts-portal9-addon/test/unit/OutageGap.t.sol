// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";

/// @notice Round 8 C1: a keeper outage through a price fall. Before the fix (commit 90bf6508, this file's first version)
///         the sample held through the gap weighed 55% of the first window `consult` passed at `minSamples` 10 (21.7%
///         above the fallen price) and 30% at 15 (11.3%). The gap rule now refuses any window that starts before the
///         gap's end, so the first read holds none of it.
contract OutageGapTest is AddonUnitBase {
    /// @dev A 30% fall in the asset's USD price: ln(0.7) / ln(1.0001) = -3,566.7 ticks, rounded to a whole tick.
    int24 constant FALL_TICKS = 3_567;
    uint32 constant OUTAGE = 1_200; // 20 minutes

    event GapRecorded(address indexed asset, uint32 lastSample, uint32 gapEnd);

    int24 t0;
    int24 t1;

    function setUp() public override {
        super.setUp();
        t0 = TICK_ONE_USD;
        // The asset's USD price falls: its tick falls when it is currency0, rises when it is currency1.
        bool assetIs0 = address(asset) < address(usdc);
        t1 = assetIs0 ? t0 - FALL_TICKS : t0 + FALL_TICKS;
    }

    /// @dev A feed with a full window of history at t0, then an outage, then the keeper back at t1.
    function _historyThenOutage(uint32 minSamples) internal {
        _setPool(poolId, t0, 1e6);
        vm.prank(SAFE);
        rec.addFeed(key, address(asset), SPACING, MAX_AGE, minSamples, FLOOR);
        _feedFor(30, t0);
        vm.warp(vm.getBlockTimestamp() + OUTAGE);
    }

    /// @dev The held sample's share of the window, 1e18 = all of it, from the mean tick.
    function _heldWeight(int24 mean) internal view returns (uint256) {
        return uint256(int256(mean - t1) * 1e18 / int256(t0 - t1));
    }

    /// @dev How far the mean's USD price sits above the live one, 1e18 = 100%: 1.0001^|mean - t1| - 1.
    function _premium(int24 mean) internal view returns (uint256) {
        int24 d = mean > t1 ? mean - t1 : t1 - mean;
        uint256 s = TickMath.getSqrtPriceAtTick(d);
        return FullMath.mulDiv(FullMath.mulDiv(s, s, 1 << 64), 1e18, 1 << 128) - 1e18;
    }

    /// @dev Pokes at t1 every SPACING until `consult` passes; returns the seconds since the keeper came back and the
    ///      mean tick of that first passing read.
    function _firstPassingRead() internal returns (uint256 since, int24 mean) {
        uint256 back = vm.getBlockTimestamp();
        for (uint256 i; i < 40; ++i) {
            if (i > 0) vm.warp(vm.getBlockTimestamp() + SPACING);
            assertTrue(_poke(address(asset), poolId, t1, 1e6));
            try rec.consult(address(asset), WINDOW) returns (int24 m, uint128, uint128, uint128, uint128, bool) {
                return (vm.getBlockTimestamp() - back, m);
            } catch {}
        }
        revert("never passed");
    }

    // ---------------------------------------------------------------- after the fix
    function test_outage_minSamples10_firstReadAFullWindowAfter_holdsNoneOfTheGap() public {
        _historyThenOutage(10);
        uint32 back = uint32(vm.getBlockTimestamp());
        uint32 lastBefore = back - OUTAGE;
        _setPool(poolId, t1, 1e6);
        vm.expectEmit(true, true, true, true, address(rec));
        emit GapRecorded(address(asset), lastBefore, back);
        vm.prank(KEEPER);
        assertTrue(rec.pokeChecked(address(asset), t1, 0));
        assertEq(rec.gapEndOf(address(asset)), back);
        // the 10th new sample, where the read used to pass with 55% of the window at the old tick
        for (uint256 i; i < 9; ++i) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            assertTrue(_poke(address(asset), poolId, t1, 1e6));
        }
        assertEq(vm.getBlockTimestamp() - back, 270);
        vm.expectRevert(abi.encodeWithSelector(R.GapInWindow.selector, back, back - 330));
        rec.consult(address(asset), WINDOW);
        uint256 since = 270;
        int24 mean;
        bool passed;
        while (!passed && since < 1_200) {
            vm.warp(vm.getBlockTimestamp() + SPACING);
            since += SPACING;
            assertTrue(_poke(address(asset), poolId, t1, 1e6));
            try rec.consult(address(asset), WINDOW) returns (int24 m, uint128, uint128, uint128, uint128, bool) {
                (mean, passed) = (m, true);
            } catch {}
        }
        emit log_named_uint("first read, seconds after the keeper came back", since);
        assertEq(since, WINDOW, "one full window after the gap's end");
        assertEq(mean, t1, "none of the window at the old tick");
        assertEq(_heldWeight(mean), 0);
    }

    function test_outage_minSamples15_sameRule() public {
        _historyThenOutage(15);
        (uint256 since, int24 mean) = _firstPassingRead();
        assertEq(since, WINDOW);
        assertEq(mean, t1);
    }

    function test_gap_boundary_maxAgeIsNotAGap_onePastIs() public {
        _addFeed(t0);
        _feedFor(30, t0);
        // exactly maxAge: no gap, and the read passes at once
        vm.warp(vm.getBlockTimestamp() + MAX_AGE);
        assertTrue(_poke(address(asset), poolId, t0, 1e6));
        assertEq(rec.gapEndOf(address(asset)), 0);
        rec.consult(address(asset), WINDOW);
        // one second more: a gap, and the window must start at or after its end
        vm.warp(vm.getBlockTimestamp() + MAX_AGE + 1);
        assertTrue(_poke(address(asset), poolId, t0, 1e6));
        uint32 end = uint32(vm.getBlockTimestamp());
        assertEq(rec.gapEndOf(address(asset)), end);
        _feedFor(19, t0); // 570 s of samples after the gap's end
        vm.expectRevert(abi.encodeWithSelector(R.GapInWindow.selector, end, end - 30));
        rec.consult(address(asset), WINDOW);
        vm.warp(vm.getBlockTimestamp() + 29);
        vm.expectRevert(abi.encodeWithSelector(R.GapInWindow.selector, end, end - 1));
        rec.consult(address(asset), WINDOW);
        vm.warp(vm.getBlockTimestamp() + 1); // the window starts exactly at the gap's end
        (int24 m,,,,,) = rec.consult(address(asset), WINDOW);
        assertEq(m, t0);
    }

    function test_gap_usesTheMaxAgeInForceAtThePoke() public {
        _addFeed(t0);
        _feedFor(30, t0);
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, 300, MIN_SAMPLES, FLOOR);
        vm.warp(vm.getBlockTimestamp() + 200);
        assertTrue(_poke(address(asset), poolId, t0, 1e6));
        assertEq(rec.gapEndOf(address(asset)), 0, "200 s is not a gap at maxAge 300");
        vm.prank(SAFE);
        rec.setFeedParams(address(asset), SPACING, MAX_AGE, MIN_SAMPLES, FLOOR);
        assertEq(rec.gapEndOf(address(asset)), 0, "lowering maxAge later marks nothing");
        rec.consult(address(asset), WINDOW);
    }

    function test_gap_theFirstSampleAfterAddFeedCanEndOne_shortHistoryAnyway() public {
        _addFeed(t0);
        uint32 added = uint32(vm.getBlockTimestamp());
        vm.warp(vm.getBlockTimestamp() + MAX_AGE + 1);
        assertTrue(_poke(address(asset), poolId, t0, 1e6));
        assertEq(rec.gapEndOf(address(asset)), added + MAX_AGE + 1);
    }

    function test_removeFeed_clearsTheGap() public {
        _historyThenOutage(10);
        assertTrue(_poke(address(asset), poolId, t1, 1e6));
        assertGt(rec.gapEndOf(address(asset)), 0);
        vm.prank(SAFE);
        rec.removeFeed(address(asset));
        assertEq(rec.gapEndOf(address(asset)), 0);
    }
}
