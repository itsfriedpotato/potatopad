// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "v4-core/libraries/TickMath.sol";
import {P1cBase} from "./P1cBase.sol";

/// @notice Self-test of the P1c unit fixture (`P1cBase`), not of a requirement: in both orderings and 6/8/18 decimals,
///         the launch stand-in opens on a 200-spacing tick, puts the whole 1B supply in the pool, binds the hook to its
///         pool, and its seed buy (SEED) moves the price by at most a few ticks.
contract P1cFixtureSelfTest is P1cBase {
    function test_fixture_launchStandIn() public {
        uint8[3] memory decs = [uint8(6), 8, 18];
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_cfg(decs[d], o == 0, 100, 100));
                assertEq(l.q0, o == 0, "ordering as configured");
                assertEq(l.tickStart % 200, 0, "spacing 200");
                uint256 residue = l.token.balanceOf(address(l.locker)); // liquidity-from-amount rounds down
                assertEq(l.token.balanceOf(address(pm)) + l.token.balanceOf(DEAD) + residue, 1e27, "the whole supply");
                assertLt(residue, 1e12, "all but dust is in the pool");
                assertEq(l.hook.poolId(), keccak256(abi.encode(l.key)));
                assertEq(l.hook.token(), address(l.token));
                int24 moved = _tick(l) - l.tickStart;
                assertLe(moved < 0 ? -moved : moved, 5, "the 1-cent seed barely moves the price");
                assertTrue(l.tickBond > TickMath.MIN_TICK && l.tickBond < TickMath.MAX_TICK);
            }
        }
    }
}
