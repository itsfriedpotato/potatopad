// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {P1dBase} from "./P1dBase.sol";
import {LaunchParams} from "../../src/types/ArgusV6Types.sol";

/// @notice Self-test of the P1d fixture (the file began as a throw-away smoke test; this session's rule forbids deleting
///         it, so it holds a real check): the wired line launches on every admitted quote of the fixture (USDC and the
///         six priced 6/8/18-decimal quotes in both orderings) with the default params and the test-side hook-salt miner.
contract P1dFixtureSelfTest is P1dBase {
    function test_fixture_launchesOnEveryQuote() public {
        LaunchParams memory p = _params(CREATOR, USDC);
        address t = _launch(p, CREATOR);
        assertTrue(portal.isPortal9Launch(t));
        for (uint256 i; i < 6; ++i) {
            p = _params(CREATOR, quotes[i]);
            t = _launch(p, CREATOR);
            assertTrue(portal.isPortal9Launch(t));
            assertEq(portal.launches(t).quote, quotes[i]);
        }
        assertEq(portal.launchCount(), 7);
    }
}
