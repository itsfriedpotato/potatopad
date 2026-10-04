// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FullMath} from "v4-core/libraries/FullMath.sol";

/// @notice D-CURVE-1 (DIFFERENTIAL_PLAN §2): V6's UNROUNDED tick, which `ArgusV6LaunchMath` keeps private.
///         `tickOf`, `floorSpacing` and `ceilSpacing` are `ArgusV6LaunchMath._tickOf`, `_floorSpacing` and `_ceilSpacing`
///         copied verbatim (src/libraries/ArgusV6LaunchMath.sol at portal9/p5-fixes 26f35bce; only `private` became
///         `public` and the leading underscore was dropped). `anchorTicks` re-composes them exactly as the library does.
///         The copy is pinned to the code that runs by `test_DCURVE_harnessIsTheLibrary`: for every fuzzed input the
///         harness's `anchorTicks` equals the deployed library's, so the unrounded ticks below are the library's own.
contract P8DiffCurveHarness {
    error PriceUnavailable();

    int24 internal constant TICK_SPACING = 200;
    uint256 internal constant TOKEN_SUPPLY = 1e27;

    function anchorTicks(uint256 startMcapUsd, uint256 bondMcapUsd, uint256 priceUsd, uint8 decimals, bool q0)
        external
        pure
        returns (int24 tickStart, int24 tickBond)
    {
        int24 up = tickOf(startMcapUsd, priceUsd, decimals, true);
        int24 down = tickOf(bondMcapUsd, priceUsd, decimals, false);
        if (q0) {
            tickStart = floorSpacing(-(up + 1));
            tickBond = ceilSpacing(-down);
        } else {
            tickStart = ceilSpacing(up + 1);
            tickBond = floorSpacing(down);
        }
    }

    function tickOf(uint256 mcap, uint256 price, uint8 dec, bool up) public pure returns (int24) {
        uint256 ratioX128 = up
            ? FullMath.mulDivRoundingUp(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price)
            : FullMath.mulDiv(mcap * 10 ** dec, 1 << 128, TOKEN_SUPPLY * price);
        uint256 root = Math.sqrt(ratioX128);
        if (up && root * root < ratioX128) ++root;
        uint256 sq = root << 32;
        if (sq < TickMath.MIN_SQRT_PRICE || sq >= TickMath.MAX_SQRT_PRICE) revert PriceUnavailable();
        // forge-lint: disable-next-line(unsafe-typecast)
        return TickMath.getTickAtSqrtPrice(uint160(sq));
    }

    function floorSpacing(int24 t) public pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING < 0) --q;
        return q * TICK_SPACING;
    }

    function ceilSpacing(int24 t) public pure returns (int24) {
        int24 q = t / TICK_SPACING;
        if (t % TICK_SPACING > 0) ++q;
        return q * TICK_SPACING;
    }
}
