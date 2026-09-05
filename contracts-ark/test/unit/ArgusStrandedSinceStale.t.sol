// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

/// @dev The token's seat. Copied in shape from {ArgusStrandedValueTest}'s
///      fixture so the two suites agree on what a share push looks like.
contract ShareCaller2 {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

/// @dev A vault that is DOWN for a while and then comes back: the exact class
///      {STRANDED_GRACE} says it exists to protect. `gasFloor` additionally
///      makes it unpayable at the 30k stipend even when up, so the automated
///      paths park it and only a full-gas caller can pay it - which is the shape
///      that makes the marker reachable in the first place.
contract Vault {
    bool public down = true;
    uint256 public sink;

    function setDown(bool v) external {
        down = v;
    }

    /// @dev Lets the vault pull its own dividends to a payable address, the way
    ///      a real vault with an arbitrary-call surface would.
    function pull(address tracker, address destination) external returns (uint256) {
        return ArgusDividendTracker(payable(tracker)).claimTo(destination);
    }

    receive() external payable {
        if (down) revert("down");
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
    }
}

contract Sink {
    receive() external payable {}
}

/// MEASUREMENT SUPPORT for contracts-ark/STRANDED_SINCE_MEASUREMENT.md,
/// CONVERTED IN PLACE by the fix that document called for.
///
/// WHAT THESE WERE. Positive controls for the three live-state queries in that
/// document. Each one constructed, on a local chain, the state its query looked
/// for on Arc, so that a zero result against the chain could be read as "this
/// state does not exist there" rather than as "the query is broken". They
/// asserted the defect, and the document said so explicitly: *"If a fix lands,
/// these tests are expected to fail, and that failure is the fix's evidence."*
///
/// WHAT HAPPENED. The fix landed on `fix/stranded-since`. Five of the seven
/// failed, exactly as predicted; the transcript of that failing run is in
/// contracts-ark/STRANDED_SINCE_FIX.md and is the fix's primary evidence. Those
/// five are RENAMED and FLIPPED here rather than deleted: the state each one
/// constructs is now unreachable, so a test still named for it would be a false
/// name - which is the same class of error as the false natspec sentence this
/// fix exists to remove, and it would be poor to introduce one while removing
/// another. The other two still pass unchanged and say why below.
///
/// NAME MAP, because STRANDED_SINCE_MEASUREMENT.md is a pinned record and cites
/// the OLD names in sections 3.1, 3.2, 3.3 and 3.4. That document was not
/// edited. Its citations resolve here:
///
///   test_queryA_control_paidInFullByClaimKeepsALiveMarker
///     -> test_queryA_afterTheFix_claimClearsTheMarkerItUsedToLeaveLive
///   test_queryA_control_claimToAlsoKeepsALiveMarker
///     -> test_queryA_afterTheFix_claimToClearsTheMarkerItUsedToLeaveLive
///   test_queryA_control_batchPayoutAlsoKeepsALiveMarker
///     -> test_queryA_afterTheFix_aHolderTheBatchNeverPaidStillKeepsItsMarker
///   test_queryB_control_theStaleMarkerKeepsCountingFromTheOldFailure
///     -> test_queryB_afterTheFix_theWindowRestartsAtTheClaim
///   test_queryC_control_oneLaterFailureFoldsEverythingWithNoGrace
///     -> test_queryC_afterTheFix_aPaidHolderIsNotFoldedByOneLaterFailure
///   test_queryC_negativeControl_aCleanHolderGetsItsFullWindow  (UNCHANGED)
///   test_theMarkerSurvivesRedistributionButIsInert
///     -> test_theMarkerNoLongerSurvivesRedistribution
contract ArgusStrandedSinceStaleTest is Test {
    ArgusDividendTracker internal implementation;
    ArgusDividendTracker internal tracker;
    ShareCaller2 internal token;

    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);

    function setUp() public {
        implementation = new ArgusDividendTracker();
        token = new ShareCaller2();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        tracker.initialize(address(token), processor, 0);
    }

    function _share(address user, uint256 balance) internal {
        token.pushShare(address(tracker), user, balance);
    }

    function _deposit(uint256 amount) internal {
        vm.deal(processor, processor.balance + amount);
        vm.prank(processor);
        tracker.deposit{value: amount}();
    }

    /// @dev Drives a vault to a stamped marker: down, one full-gas probe.
    function _stamp(Vault v) internal returns (uint64 stampedAt) {
        tracker.reclaimStranded(address(v));
        stampedAt = tracker.strandedSince(address(v));
        assertTrue(stampedAt != 0, "premise: the marker was not stamped");
    }

    /*//////////////////////////////////////////////////////////////////////
        QUERY (a) POSITIVE CONTROL - zero claimable, non-zero strandedSince
    //////////////////////////////////////////////////////////////////////*/

    /// The state query (a) searched Arc for, and it is no longer reachable.
    ///
    /// BEFORE THE FIX this test ended `assertEq(strandedSince, stampedAt,
    /// "QUERY (a) STATE NOT REACHED")` and passed - a vault that was down, was
    /// probed once, came back up and was paid in full through `claim` kept a
    /// live marker. It now asserts the opposite: the marker is CLEARED. The
    /// premise lines above the last assertion are untouched, so the sequence
    /// being driven is the identical one.
    function test_queryA_afterTheFix_claimClearsTheMarkerItUsedToLeaveLive() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);

        v.setDown(false);
        tracker.claim(address(v)); // full gas: succeeds

        assertEq(tracker.withdrawableDividendOf(address(v)), 0, "claimable is not zero");
        assertEq(address(v).balance, 100 ether, "the vault was not actually paid");
        assertTrue(stampedAt != 0, "premise: there was a marker to clear");
        assertEq(tracker.strandedSince(address(v)), 0, "claim did not clear the marker");
    }

    /// Same, via `claimTo`. BEFORE THE FIX this asserted the marker survived
    /// (`assertEq(strandedSince, stampedAt)`) and passed.
    ///
    /// Note what the clear here does and does NOT mean, because this fixture is
    /// the population section 4.1 warns about: `Vault` here is UP, so it can
    /// receive. The clear is justified by the caller having made an outbound
    /// call, not by the payout landing. A holder that can call is not in the
    /// class {reclaimStranded} serves, whether or not it can receive - and the
    /// can-call-but-never-receive case is pinned separately in
    /// `test_hazard41_theClearMeansCouldCall_notCouldReceive`.
    function test_queryA_afterTheFix_claimToClearsTheMarkerItUsedToLeaveLive() public {
        Vault v = new Vault();
        Sink payableAddr = new Sink();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);
        v.pull(address(tracker), address(payableAddr));

        assertEq(address(payableAddr).balance, 100 ether, "claimTo did not pay");
        assertEq(tracker.withdrawableDividendOf(address(v)), 0);
        assertTrue(stampedAt != 0, "premise: there was a marker to clear");
        assertEq(tracker.strandedSince(address(v)), 0, "claimTo did not clear the caller's marker");
    }

    /// STILL PASSES, UNCHANGED, and its own honesty note is why - which makes it
    /// the most useful of the seven to have written down.
    ///
    /// It was always keeping its marker for a reason INDEPENDENT of the defect:
    /// `Vault`'s `receive()` costs more than the 30,000-gas stipend, so
    /// `distributeDividend` PARKS it rather than paying it, and a payout that
    /// never happened clears nothing. That was recorded in the test at the time
    /// so the control would not be read as proving more than it did, and the fix
    /// has now confirmed it from the other side: this is the one query-(a)
    /// control the fix does not touch.
    ///
    /// The claim the original name made - that the batch path pays a holder and
    /// keeps its marker - is now asserted properly, against a holder the stipend
    /// CAN reach, in `test_fix_batchPayoutClearsTheMarker`.
    function test_queryA_afterTheFix_aHolderTheBatchNeverPaidStillKeepsItsMarker() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);

        // A cheap payable holder: a plain Sink standing in for the same vault
        // after it removes its expensive receive(). Modelled by warping the
        // vault up and paying it through the batch at full gas is not available,
        // so drive the batch against a holder the stipend can reach.
        v.setDown(false);
        vm.deal(address(this), 0);
        address[] memory batch = new address[](1);
        batch[0] = address(v);
        (uint256 paid,) = tracker.distributeDividend(batch);

        // The vault's receive() costs more than the stipend, so the batch parks
        // it. That is the documented behaviour and is why the marker is still
        // live here for a reason INDEPENDENT of the defect - recorded so the
        // control is not read as proving more than it does.
        assertEq(paid, 0, "premise: the stipend reached an expensive receive()");
        assertEq(tracker.strandedSince(address(v)), stampedAt);
    }

    /*//////////////////////////////////////////////////////////////////////
        QUERY (b) POSITIVE CONTROL - a stale timestamp after a good claim
    //////////////////////////////////////////////////////////////////////*/

    /// BEFORE THE FIX the marker did not merely survive the claim; it kept
    /// counting from the ORIGINAL failure, so the holder's grace window was
    /// consumed by wall time it spent demonstrably healthy and demonstrably
    /// paid. This asserted `strandedSince == stampedAt` 29 days later and that
    /// the REMAINING grace was 1 day rather than 30.
    ///
    /// It now asserts the window restarts at the claim. The 29-day warp is kept
    /// because it is the margin that made the old behaviour costly: it is the
    /// point at which the stale window was one day from firing.
    function test_queryB_afterTheFix_theWindowRestartsAtTheClaim() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);

        v.setDown(false);
        tracker.claim(address(v));

        vm.warp(block.timestamp + 29 days);
        assertTrue(stampedAt != 0, "premise: there was a marker to clear");
        assertEq(tracker.strandedSince(address(v)), 0, "the marker survived the claim");

        // ...and the holder is not one day from a fold. It is 30 days from one,
        // measured from the NEXT failure rather than from a failure it recovered
        // from a month ago: the probe below stamps fresh.
        v.setDown(true);
        _deposit(200 ether);
        (, uint256 redistributed) = tracker.reclaimStranded(address(v));
        assertEq(redistributed, 0, "a healthy, paid holder was folded");
        assertEq(
            uint256(tracker.strandedSince(address(v))) + tracker.STRANDED_GRACE() - block.timestamp,
            30 days,
            "the window did not restart at the claim"
        );
    }

    /*//////////////////////////////////////////////////////////////////////
        QUERY (c) POSITIVE CONTROL - the fold, on ONE later failure
    //////////////////////////////////////////////////////////////////////*/

    /// THE HARM, end to end - INVERTED. Before the fix, a holder that was paid in
    /// full and stayed healthy for a month lost its ENTIRE settled balance to a
    /// SINGLE later failure, with no second probe and no grace window, and was
    /// PERMANENTLY excluded from every future dividend with no owner and no
    /// upgrade path to undo it. The original assertions were
    /// `redistributed == 100 ether`, `isExcluded == true`, `shareOf == 0` and
    /// alice credited with the balance.
    ///
    /// The driving sequence below is the one that produced that, down to the
    /// 31-day warp, with ONE difference: the original ended with a trailing
    /// `_share(v, 100e18); assertEq(shareOf, 0, "exclusion was not permanent")`
    /// pair, which is meaningless once the holder is not folded, and it was
    /// removed. So "byte-for-byte unchanged" is not true of this test and the
    /// fix report should not have said it of all five - see
    /// contracts-ark/STRANDED_SINCE_REMEDIATION.md, F-7. The deleted assertion
    /// is not orphaned coverage: `test_theMarkerNoLongerSurvivesRedistribution`
    /// in this file pushes a fresh share after a fold and asserts
    /// `withdrawableDividendOf == 0`, which is non-zero if the share is
    /// restored.
    function test_queryC_afterTheFix_aPaidHolderIsNotFoldedByOneLaterFailure() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(v);

        // Recovers and is paid in full. Nothing is owed; nothing is wrong.
        v.setDown(false);
        tracker.claim(address(v));
        assertEq(tracker.withdrawableDividendOf(address(v)), 0);

        // A month of healthy operation and a fresh dividend.
        vm.warp(block.timestamp + 31 days);
        _deposit(200 ether);
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "premise: fresh accrual");

        uint256 aliceBefore = tracker.withdrawableDividendOf(alice);

        // One outage - an hour, a guardian pause, a migration.
        v.setDown(true);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(v));

        assertEq(paid, 0);
        assertEq(redistributed, 0, "a paid, healthy holder was still folded");
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "the holder lost its balance");
        assertFalse(tracker.isExcluded(address(v)), "the holder was excluded");
        assertEq(tracker.shareOf(address(v)), 100e18, "the share was taken");
        assertEq(tracker.withdrawableDividendOf(alice), aliceBefore, "another holder was credited");

        // What it gets instead is an honest first probe and a full window.
        assertEq(
            uint256(tracker.strandedSince(address(v))) + tracker.STRANDED_GRACE() - block.timestamp,
            30 days,
            "the outage did not open a fresh window"
        );
    }

    /// NEGATIVE CONTROL for (c). The identical outage against a holder whose
    /// marker was never set costs it NOTHING today: it is probed and stamped,
    /// and keeps every wei for a further {STRANDED_GRACE}. The difference
    /// between this test and the one above is the stale marker and nothing else.
    function test_queryC_negativeControl_aCleanHolderGetsItsFullWindow() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        assertEq(tracker.strandedSince(address(v)), 0, "premise: no marker");

        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(v));

        assertEq(paid, 0);
        assertEq(redistributed, 0, "a clean holder was folded on the first failure");
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "a clean holder lost value");
        assertFalse(tracker.isExcluded(address(v)));
        assertEq(
            uint256(tracker.strandedSince(address(v))) + tracker.STRANDED_GRACE() - block.timestamp,
            30 days,
            "a clean holder did not get the full window"
        );
    }

    /*//////////////////////////////////////////////////////////////////////
                    the marker after a REDISTRIBUTION is also stale
    //////////////////////////////////////////////////////////////////////*/

    /// The second instance of the same omission, section 3.4 of the measurement.
    /// BEFORE THE FIX the redistribute branch did not clear the marker either,
    /// and this asserted `strandedSince != 0` after a fold.
    ///
    /// That staleness was measured INERT and was reported as an observation
    /// rather than a finding, which is still the honest reading: `_exclude` pins
    /// the share at zero, `setShare` short-circuits on `_excluded`, so nothing
    /// can accrue to `pending` again and `reclaimStranded` can never get past
    /// its `NothingToClaim` guard for that address. Nothing about it was
    /// exploitable. It was cleared anyway, because it arms the day anybody makes
    /// exclusion reversible, and because the inertness assertion below is the
    /// only thing that was keeping it harmless - a property of a DIFFERENT
    /// function, holding by luck rather than by design.
    ///
    /// The inertness assertions are kept: they are what makes this a fix of a
    /// latent hazard rather than of a live one, and if exclusion ever does
    /// become reversible this test is where that will show up first.
    function test_theMarkerNoLongerSurvivesRedistribution() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(v);
        vm.warp(block.timestamp + 31 days);
        (, uint256 redistributed) = tracker.reclaimStranded(address(v));
        assertEq(redistributed, 100 ether, "premise: the fold happened");

        assertEq(tracker.strandedSince(address(v)), 0, "the fold left a stale marker behind");

        // Inert: nothing can accrue to an excluded address, so the guard holds.
        _deposit(200 ether);
        _share(address(v), 100e18);
        assertEq(tracker.withdrawableDividendOf(address(v)), 0, "an excluded holder accrued");
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(v));
    }
}
