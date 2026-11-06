// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {AddonUnitBase} from "../helpers/AddonUnitBase.sol";

/// @notice Round 8 C1: a keeper outage through a price fall. Before the fix the sample held through the gap could weigh
///         most of the first window `consult` passes; this file measures that weight and the price error it gives.
contract OutageGapTest is AddonUnitBase {
    /// @dev A 30% fall in the asset's USD price: ln(0.7) / ln(1.0001) = -3,566.7 ticks, rounded to a whole tick.
    int24 constant FALL_TICKS = 3_567;
    uint32 constant OUTAGE = 1_200; // 20 minutes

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

    // ---------------------------------------------------------------- before the fix (round 8's figures)
    function test_outage_minSamples10_heldSampleWeighsMostOfTheFirstWindow() public {
        _historyThenOutage(10);
        (uint256 since, int24 mean) = _firstPassingRead();
        emit log_named_uint("first read, seconds after the keeper came back", since);
        emit log_named_decimal_uint("held sample's weight", _heldWeight(mean), 18);
        emit log_named_decimal_uint("premium over the live price", _premium(mean), 18);
        assertEq(since, 270, "the 10th new sample");
        assertApproxEqAbs(_heldWeight(mean), 0.55e18, 0.001e18, "330 of 600 s held at the old tick");
        assertApproxEqAbs(_premium(mean), 0.2167e18, 0.0005e18, "21.7% above the fallen price");
    }

    function test_outage_minSamples15_configOnly() public {
        _historyThenOutage(15);
        (uint256 since, int24 mean) = _firstPassingRead();
        emit log_named_decimal_uint("held sample's weight", _heldWeight(mean), 18);
        emit log_named_decimal_uint("premium over the live price", _premium(mean), 18);
        assertEq(since, 420, "the 15th new sample");
        assertApproxEqAbs(_heldWeight(mean), 0.3e18, 0.001e18, "180 of 600 s held at the old tick");
        assertApproxEqAbs(_premium(mean), 0.1129e18, 0.0005e18, "11.3% above the fallen price");
    }
}
