// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

/// @title The external surface of the three v4 contracts, PINNED.
///
/// @dev AUDIT FINDING F-5. `EV5` - a new external `sweepTo` that pays and
///     clears nothing - survived all 454 tests on the subject branch, because
///     nothing on it censused the value-moving external surface. The sibling
///     has `test_fix_docstring_theExternalSurfaceIsCensused`; there was no
///     counterpart here.
///
///     This is the counterpart, and it is deliberately NOT a scan of the
///     source: the surface is read from `methodIdentifiers` in the COMPILED
///     ARTIFACT, which is what the chain will actually expose. A function added
///     behind a modifier, by inheritance, or through a differently-spelled
///     declaration still appears here, because solc computed it.
///
///     Two layers, not one. This test makes a WIDENED surface loud. The
///     ordering census (`tools/remediate-v4-token/ordering-census.mjs`) is what
///     makes a MISBEHAVING one loud - its M3 case adds exactly EV5's shape and
///     goes red on RULE 1 and RULE 2. Neither subsumes the other: a new payout
///     that restores correctly is invisible to the census and visible here.
contract RemediateExternalSurface is Test {
    function _keys(string memory contractName) internal view returns (string[] memory) {
        string memory path =
            string.concat("out/", contractName, ".sol/", contractName, ".json");
        string memory json = vm.readFile(path);
        return vm.parseJsonKeys(json, ".methodIdentifiers");
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _contains(string[] memory hay, string memory needle) internal pure returns (bool) {
        for (uint256 i; i < hay.length; ++i) if (_eq(hay[i], needle)) return true;
        return false;
    }

    /// @dev Set equality both ways. Returns the first discrepancy rather than a
    ///     bare bool so a failure names the function that appeared or vanished.
    function _diff(string[] memory actual, string[] memory expected)
        internal
        pure
        returns (string memory added, string memory removed)
    {
        for (uint256 i; i < actual.length; ++i) {
            if (!_contains(expected, actual[i])) return (actual[i], "");
        }
        for (uint256 i; i < expected.length; ++i) {
            if (!_contains(actual, expected[i])) return ("", expected[i]);
        }
        return ("", "");
    }

    function _assertSurface(string memory name, string[] memory expected) internal view {
        string[] memory actual = _keys(name);
        (string memory added, string memory removed) = _diff(actual, expected);
        if (bytes(added).length != 0) {
            console2.log("ADDED to the external surface of", name);
            console2.log("   ", added);
        }
        if (bytes(removed).length != 0) {
            console2.log("REMOVED from the external surface of", name);
            console2.log("   ", removed);
        }
        assertEq(bytes(added).length, 0, "the external surface WIDENED - see the log above");
        assertEq(bytes(removed).length, 0, "the external surface NARROWED - see the log above");
        assertEq(actual.length, expected.length, "external surface size changed");
    }

    /// @notice 🔴 IN-RUN POSITIVE CONTROL. An absence is only a finding if the
    ///     measurement could detect a presence. Before trusting three green
    ///     surface assertions, show the comparator can actually see a
    ///     difference - in both directions, in the same run.
    function test_S0_control_theComparatorDetectsBothDirections() public view {
        string[] memory actual = _keys("ArgusV4LaunchConfig");
        assertEq(actual.length, 3, "control: the artifact read returned the wrong shape");

        // A surface with one function MISSING from the expectation: `added` fires.
        string[] memory tooSmall = new string[](2);
        tooSmall[0] = "configFor(address)";
        tooSmall[1] = "configOf(address)";
        (string memory a1, string memory r1) = _diff(actual, tooSmall);
        assertEq(a1, "setConfig((uint8,uint96))", "CONTROL FAILED: an added function was not seen");
        assertEq(bytes(r1).length, 0, "control: spurious removal");

        // A surface with one function INVENTED: `removed` fires.
        string[] memory tooBig = new string[](4);
        tooBig[0] = "configFor(address)";
        tooBig[1] = "configOf(address)";
        tooBig[2] = "setConfig((uint8,uint96))";
        tooBig[3] = "sweepTo(address,address)";
        (string memory a2, string memory r2) = _diff(actual, tooBig);
        assertEq(bytes(a2).length, 0, "control: spurious addition");
        assertEq(r2, "sweepTo(address,address)", "CONTROL FAILED: a removed function was not seen");
    }

    function test_S1_rewardTrackerSurfaceIsPinned() public view {
        string[] memory e = new string[](35);
        e[0] = "HELD_FLUSH_MAX_WAIT()";
        e[1] = "HELD_FLUSH_MIN_SHARE_BPS()";
        e[2] = "MAX_BATCH()";
        e[3] = "MAX_MINIMUM_SHARE_BPS()";
        e[4] = "STRANDED_GRACE()";
        e[5] = "accPerShareX128()";
        e[6] = "accountedBalance()";
        e[7] = "claim()";
        e[8] = "claimTo(address)";
        e[9] = "deposit(uint256)";
        e[10] = "distribute(address[])";
        e[11] = "flushBank()";
        e[12] = "heldPayout()";
        e[13] = "heldSince()";
        e[14] = "initialize(address,address,address,uint8,uint96,address[])";
        e[15] = "isExcluded(address)";
        e[16] = "minimumShareBalance()";
        e[17] = "mode()";
        e[18] = "payoutAsset()";
        e[19] = "payoutDecimals()";
        e[20] = "pending(address)";
        e[21] = "reclaimStranded(address)";
        e[22] = "setShare(address,uint256)";
        e[23] = "shareOf(address)";
        e[24] = "strandedSince(address)";
        e[25] = "syncDeposit()";
        e[26] = "token()";
        e[27] = "totalDeposited()";
        e[28] = "totalPaid()";
        e[29] = "totalShares()";
        e[30] = "totalSupplyCache()";
        e[31] = "venue()";
        e[32] = "withdraw()";
        e[33] = "withdrawFor(address)";
        e[34] = "withdrawableOf(address)";
        _assertSurface("ArgusV4RewardTracker", e);
    }

    /// @dev SIX of the thirty-five move value: `claim`, `claimTo`, `distribute`,
    ///     `withdraw`, `withdrawFor` and `reclaimStranded`. That count is
    ///     asserted separately from the surface itself, because it is the number
    ///     the ordering census has to have an opinion about - and a seventh
    ///     appearing is the thing F-5 is actually worried about.
    function test_S2_theValueMovingSurfaceIsSixFunctions() public view {
        string[] memory actual = _keys("ArgusV4RewardTracker");
        string[] memory movers = new string[](6);
        movers[0] = "claim()";
        movers[1] = "claimTo(address)";
        movers[2] = "distribute(address[])";
        movers[3] = "withdraw()";
        movers[4] = "withdrawFor(address)";
        movers[5] = "reclaimStranded(address)";
        for (uint256 i; i < movers.length; ++i) {
            assertTrue(_contains(actual, movers[i]), "a known value-moving function vanished");
        }
        // The pointed assertion FIRST, so a widened surface fails on the
        // sentence that says what happened rather than on an arithmetic one.
        assertFalse(_contains(actual, "sweepTo(address,address)"), "a new payout surface appeared");
        // CONTROL: the surface is not simply "everything", so the six are a
        // selection rather than a tautology.
        assertEq(actual.length, 35, "surface size moved; re-derive the six movers");
    }

    function test_S3_launchTokenSurfaceIsPinned() public view {
        string[] memory e = new string[](20);
        e[0] = "allowance(address,address)";
        e[1] = "approve(address,uint256)";
        e[2] = "balanceOf(address)";
        e[3] = "decimals()";
        e[4] = "initialize(string,string,string,uint256,address,address,address,address[])";
        e[5] = "isExempt(address)";
        e[6] = "launchConfig()";
        e[7] = "logo()";
        e[8] = "name()";
        e[9] = "owner()";
        e[10] = "poolManager()";
        e[11] = "portal()";
        e[12] = "quoteAsset()";
        e[13] = "rewardMode()";
        e[14] = "rewardTracker()";
        e[15] = "symbol()";
        e[16] = "totalSupply()";
        e[17] = "trackerImpl()";
        e[18] = "transfer(address,uint256)";
        e[19] = "transferFrom(address,address,uint256)";
        _assertSurface("ArgusV4LaunchToken", e);
    }

    function test_S4_launchConfigSurfaceIsPinned() public view {
        string[] memory e = new string[](3);
        e[0] = "configFor(address)";
        e[1] = "configOf(address)";
        e[2] = "setConfig((uint8,uint96))";
        _assertSurface("ArgusV4LaunchConfig", e);
    }
}
