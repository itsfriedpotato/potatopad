// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {SqrtPriceMath} from "v4-core/libraries/SqrtPriceMath.sol";
import {ArgusV6LaunchMath} from "../../src/libraries/ArgusV6LaunchMath.sol";

/// @notice IA-1 coverage checks ("checked, no issue" items in IA1_FINDINGS.md that needed a measurement). Not PoCs.
contract IA1CoverageTest is Test {
    /// @dev The PositionManager's rounded-up amount for `seedRange`'s liquidity (what SETTLE pulls from its balance).
    function needed(bool q0, int24 t) external pure returns (uint256) {
        (uint160 s0, int24 tl, int24 tu, uint128 liq) = ArgusV6LaunchMath.seedRange(q0, t);
        return q0
            ? SqrtPriceMath.getAmount1Delta(TickMath.getSqrtPriceAtTick(tl), s0, liq, true)
            : SqrtPriceMath.getAmount0Delta(s0, TickMath.getSqrtPriceAtTick(tu), liq, true);
    }

    /// @notice §5 step 8: for EVERY start tick on the 200 grid where `seedRange` returns (liquidity fits uint128), in both
    ///         orientations, the amount the pool asks for is <= the 1e27 supply the Portal sends, so the seed mint can
    ///         never pull more than the PositionManager holds. Measured: 8,871 ticks per orientation.
    function test_IA1_cov_seedRangeNeverExceedsSupply() public {
        uint256 checked;
        int24 maxU = TickMath.maxUsableTick(200);
        for (int24 t = TickMath.minUsableTick(200) + 200; t < maxU; t += 200) {
            for (uint256 o; o < 2; ++o) {
                try this.needed(o == 1, t) returns (uint256 a) {
                    assertLe(a, 1e27, "seed range needs more than the supply");
                    ++checked;
                } catch {}
            }
        }
        assertGt(checked, 8_000, "population");
        emit log_named_uint("start ticks checked (both orientations)", checked);
    }
}
