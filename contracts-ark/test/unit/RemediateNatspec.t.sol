// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

/// @title The header's own count, enforced.
///
/// @dev AUDIT FINDING F-4, case 2. The tracker's header said "PORTED ... WITH
///     FOUR DELIBERATE DEPARTURES ... each is named so a reviewer can check the
///     list against the code", and the code named FIVE. The one number in a
///     sentence inviting a reviewer to check the list was the number that did
///     not match, and the departure it hid - P-5 - is the one that DELETED A
///     GUARD.
///
///     The header now says FIVE. That correction is worth nothing on its own:
///     it is a sentence, and a sentence is what was wrong last time. This test
///     is what makes it stay true. Adding a P-6 without touching the header
///     fails the build.
contract RemediateNatspec is Test {
    string internal constant SUBJECT = "src/ArgusV4RewardTracker.sol";

    string[10] internal WORDS = [
        "ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"
    ];

    function _countDepartures(string memory src) internal pure returns (uint256 n) {
        for (uint256 i = 1; i < 10; ++i) {
            string memory tag = string.concat("P-", vm.toString(i));
            if (vm.indexOf(src, tag) != type(uint256).max) ++n;
        }
    }

    /// @notice The header's spelled number must equal the number of distinct
    ///     `P-N` departures the file actually declares.
    function test_R1_theDeparturesAreFiveAndTheHeaderSaysFive() public view {
        string memory src = vm.readFile(SUBJECT);
        uint256 n = _countDepartures(src);

        console2.log("distinct P-N departures declared in the file :", n);
        assertEq(n, 5, "the departure count changed - update the header sentence too");

        assertTrue(
            vm.indexOf(src, string.concat("WITH ", WORDS[n])) != type(uint256).max,
            "the header's spelled count does not match the departures the code declares"
        );
    }

    /// @notice 🔴 IN-RUN POSITIVE CONTROL. The scan above reports an absence
    ///     (no P-6) and a presence (P-5). Show it can distinguish the two, or
    ///     `n == 5` is not a measurement.
    function test_R2_control_theDepartureScanCanSeeBothPresenceAndAbsence() public view {
        string memory src = vm.readFile(SUBJECT);

        // PRESENCE: P-5 is the one the original header missed. If the scan
        // could not see it, F-4 case 2 would be invisible to this test.
        assertTrue(vm.indexOf(src, "P-5") != type(uint256).max, "CONTROL FAILED: cannot see P-5");
        // ABSENCE: the counter is not simply saturating at every probe.
        assertTrue(vm.indexOf(src, "P-6") == type(uint256).max, "CONTROL FAILED: P-6 found");
        // And the word-matching half discriminates: the OLD, wrong word is gone.
        assertTrue(
            vm.indexOf(src, "WITH FOUR") == type(uint256).max,
            "the header still says FOUR"
        );
    }

    /// @notice 🔴 F-4, case 1. No line number into `ArgusDividendTracker.sol` is
    ///     cited from this file any more. That file is not ours, a merge takes
    ///     its version silently, and `iRedFox/ArgusPad#6` both remediated the
    ///     defect the old citation asserted was live AND moved the two lines it
    ///     named. A citation into a file you do not own has an expiry date that
    ///     nobody is watching.
    function test_R3_noLineNumberIsCitedIntoTheV3Tracker() public view {
        string memory src = vm.readFile(SUBJECT);

        // The two that expired on merge, and the two they moved to. None of the
        // four belongs in this file, including the currently-correct ones.
        string[4] memory dead = [":724", ":737", ":599", ":988"];
        for (uint256 i; i < dead.length; ++i) {
            assertTrue(
                vm.indexOf(src, dead[i]) == type(uint256).max,
                "a line-number citation reappeared; cite the property, not the line"
            );
        }

        // CONTROL: the scan is looking at a file that really does discuss the v3
        // tracker, so the four absences are about citations and not about having
        // read the wrong file.
        assertTrue(
            vm.indexOf(src, "ArgusDividendTracker") != type(uint256).max,
            "CONTROL FAILED: this file does not mention the v3 tracker at all"
        );
        assertTrue(
            vm.indexOf(src, "9e803d8") != type(uint256).max,
            "CONTROL FAILED: the remediation commit is not named"
        );
    }
}
