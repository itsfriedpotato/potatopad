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

    /// @dev Every Solidity file this branch adds relative to `arc-chain`. Listed
    ///     rather than discovered because `vm.readDir` is not permitted and the
    ///     set is fixed by the PR: if the branch grows a file, this list has to
    ///     grow with it, and a reviewer editing it is the point.
    string[10] internal OWNED = [
        "src/ArgusV4LaunchConfig.sol",
        "src/ArgusV4LaunchToken.sol",
        "src/ArgusV4RewardTracker.sol",
        "test/fork/ArgusV4LaunchTokenFork.t.sol",
        "test/fork/AuditV4LaunchTokenFork.t.sol",
        "test/unit/ArgusV4LaunchToken.t.sol",
        "test/unit/AuditV4LaunchToken.t.sol",
        "test/unit/RemediateExternalSurface.t.sol",
        "test/unit/RemediateFindings.t.sol",
        "test/unit/RemediateNatspec.t.sol"
    ];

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

    /// @notice 🔴 F-4, case 1, MADE UNIVERSAL. No line-number citation of ANY
    ///     kind appears in the tracker source.
    ///
    /// @dev THIS TEST USED TO BE A FOUR-LITERAL BLACKLIST WEARING A UNIVERSAL
    ///     NAME. It checked for `:724`, `:737`, `:599` and `:988` - the two
    ///     citations that expired on merge and the two they had moved to - while
    ///     the record beside it claimed "no line number into
    ///     {ArgusDividendTracker} appears in this file any more". An independent
    ///     close pass walked `:803` straight past it: a real, current
    ///     `_clearStranded` call site in that file, cited into this one, left the
    ///     test GREEN. The claim was universal and the instrument was four
    ///     strings, and the margin between them was the finding.
    ///
    ///     So the instrument is now the claim: scan for a `:` immediately
    ///     followed by a digit, anywhere in the file, and require ZERO. That
    ///     subsumes the four literals, `:803`, and every line number in every
    ///     file - including this repository's own, which is the half F-4 did not
    ///     cover. Measured on the shipped tracker before the rule was written:
    ///     the count is already 0, so this pins a property the file has rather
    ///     than demanding a change.
    function test_R3_theTrackerCitesNoLineNumberAtAll() public view {
        string memory src = vm.readFile(SUBJECT);
        uint256 n = _countLineCitations(src);

        console2.log("line-number citations found in the tracker :", n);
        assertEq(n, 0, "a line-number citation appeared; cite the property, not the line");

        // CONTROL: the scan is looking at a file that really does discuss the v3
        // tracker, so the absence is about citations and not about having read
        // the wrong file.
        assertTrue(
            vm.indexOf(src, "ArgusDividendTracker") != type(uint256).max,
            "CONTROL FAILED: this file does not mention the v3 tracker at all"
        );
        assertTrue(
            vm.indexOf(src, "9e803d8") != type(uint256).max,
            "CONTROL FAILED: the remediation commit is not named"
        );
    }

    /// @notice 🔴 THE SAME CLASS, POINTED AT THE FILES THIS BRANCH OWNS.
    ///
    /// @dev The close pass found the stale-citation class reappearing inside the
    ///     remediation's OWN new work: `AuditV4LaunchToken.t.sol` cited a line
    ///     in the tracker for `_exclude`'s single call site and attached the
    ///     word "measured" to it. At the shipped commit that line is a comment;
    ///     the call site and the definition are both elsewhere. The numbers
    ///     drifted when the natspec grew in the commits that followed - which is
    ///     the point: A CITATION INTO A FILE YOU OWN HAS AN EXPIRY DATE TOO,
    ///     BECAUSE YOU KEEP EDITING IT. The offending line numbers are not
    ///     repeated here, for the reason this test exists.
    ///
    ///     `test_R3` could not see it: it is scoped to the v3 tracker, so a
    ///     citation into the file this branch DOES own was structurally outside
    ///     it. This is that hole. The needle is assembled from two pieces at run
    ///     time deliberately - written as one literal it would appear in this
    ///     file's own source and the test would fail on itself.
    function test_R4_noBranchOwnedFileCitesALineNumberIntoTheTracker() public view {
        string memory needle = string.concat("ArgusV4RewardTracker", ".sol:");

        for (uint256 i; i < OWNED.length; ++i) {
            string memory src = vm.readFile(OWNED[i]);
            assertEq(
                _count(src, needle),
                0,
                string.concat(
                    "a line-number citation into the tracker appeared in ",
                    OWNED[i],
                    " - state the property instead; the line will move"
                )
            );
        }
    }

    /// @notice 🔴 IN-RUN POSITIVE CONTROL FOR BOTH DETECTORS. Two zeroes are not
    ///     a measurement until the things producing them are shown firing.
    ///
    /// @dev Both scans above report an absence. Each is run here against a
    ///     string that DOES contain what it is looking for - including `:803`
    ///     itself, the exact citation the old four-literal version let through -
    ///     and must return a non-zero count.
    function test_R5_control_bothCitationDetectorsFireOnAPlantedCitation() public pure {
        // The one the blacklist missed.
        assertEq(_countLineCitations("cleared inside `reclaimStranded`, at `:803`."), 1,
            "CONTROL FAILED: the universal scan cannot see :803");
        // And one of the four it did know, so the new scan is a superset.
        assertEq(_countLineCitations("the only writes are `:724` and `:737`"), 2,
            "CONTROL FAILED: the universal scan lost the literals it replaced");
        // A colon that is not a citation must NOT count, or the scan saturates.
        assertEq(_countLineCitations("ratio a:b, mapping(address => uint256), 1 : 2"), 0,
            "CONTROL FAILED: the scan counts colons that are not line numbers");

        // And the owned-file detector.
        // Assembled from pieces on BOTH sides. Written as one literal, the
        // planted citation would be a real citation in this file and `test_R4`
        // would fail on the control for its own detector. The remediation
        // recorded exactly this trap for `:724`; this is its second instance,
        // in the test written to replace that one.
        string memory planted =
            string.concat("measured: one call site, `ArgusV4RewardTracker", ".sol:", "765`");
        assertEq(
            _count(planted, string.concat("ArgusV4RewardTracker", ".sol:")),
            1,
            "CONTROL FAILED: the owned-file scan cannot see the citation that shipped"
        );
    }

    // ---------------------------------------------------------------- scan --

    /// @dev A line-number citation is a `:` immediately followed by an ASCII
    ///     digit. That is the whole rule, and it is deliberately blunt: a blunt
    ///     rule that is the same shape as the claim beats a precise one that is
    ///     narrower than it. A false positive here is a build failure with the
    ///     offending file named, which is the cheap direction to be wrong in.
    function _countLineCitations(string memory s) internal pure returns (uint256 n) {
        bytes memory b = bytes(s);
        if (b.length < 2) return 0;
        for (uint256 i; i + 1 < b.length; ++i) {
            if (b[i] == ":" && b[i + 1] >= "0" && b[i + 1] <= "9") ++n;
        }
    }

    /// @dev Occurrences of `needle` in `hay`. `vm.indexOf` finds the first only,
    ///     and "the first one is absent" is not the claim being made.
    function _count(string memory hay, string memory needle) internal pure returns (uint256 n) {
        bytes memory h = bytes(hay);
        bytes memory k = bytes(needle);
        if (k.length == 0 || h.length < k.length) return 0;
        for (uint256 i; i + k.length <= h.length; ++i) {
            bool hit = true;
            for (uint256 j; j < k.length; ++j) {
                if (h[i + j] != k[j]) { hit = false; break; }
            }
            if (hit) ++n;
        }
    }
}
