// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

// ---------------------------------------------------------------- fixtures --

/// @dev The token's seat. Same shape as the other two suites' fixtures so all
///      three agree on what a share push looks like.
contract ShareCallerFix {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

contract Sink {
    receive() external payable {}
}

/// @dev A holder that is DOWN for a while and then comes back, and whose
///      `receive()` is cheap enough for the 30,000-gas stipend once it is up.
///      This is the shape the AUTOMATED paths can pay, which is what makes it
///      the fixture for every `_withdrawFor` assertion below.
contract TogglingHolder {
    bool public down = true;

    function setDown(bool v) external {
        down = v;
    }

    function withdrawSelf(address tracker) external returns (uint256) {
        return ArgusDividendTracker(payable(tracker)).withdrawDividends();
    }

    receive() external payable {
        if (down) revert("down");
    }
}

/// @dev Down-then-up, but payable ONLY at full gas: its `receive()` costs far
///      more than the stipend. The class {claim} exists for, and the same shape
///      the measurement's `Vault` used.
contract GasHungryTogglingHolder {
    bool public down = true;
    uint256 public sink;

    function setDown(bool v) external {
        down = v;
    }

    receive() external payable {
        if (down) revert("down");
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
    }
}

/// @dev THE section 4.1 POPULATION, exactly. It can never receive at its own
///      address - `receive()` always reverts - but it CAN make an outbound call,
///      so {claimTo} is a real exit for it and {reclaimStranded} was never meant
///      to reach it. Every claim about what a `claimTo` clear may and may not
///      conclude is tested against this contract.
contract CallingButUnreceivableHolder {
    function pull(address tracker, address destination) external returns (uint256) {
        return ArgusDividendTracker(payable(tracker)).claimTo(destination);
    }

    receive() external payable {
        revert("cannot receive, ever");
    }
}

/// @dev THE STUCK CLASS. No `receive()`, no `fallback()`, and no way to make an
///      outbound call of any kind - so no `claimTo` anywhere on the chain can be
///      attributed to it. This is the population {reclaimStranded} serves and
///      the population a marker fix must leave completely alone.
contract DeafHolderFix {
    function iAmAContract() external pure returns (bool) {
        return true;
    }
}

/// @dev Re-enters every payout path from inside its own `receive()` and records
///      how many were rejected. Present so the post-call placement of the clear
///      (section 4.5) is tested against re-entry rather than assumed safe by
///      reading the modifier list.
contract ReenteringHolder {
    address public tracker;
    bool public down = true;
    uint256 public attempts;
    uint256 public rejections;

    function arm(address t) external {
        tracker = t;
    }

    function setDown(bool v) external {
        down = v;
    }

    function _try(bytes memory data) private {
        ++attempts;
        (bool ok,) = tracker.call(data);
        if (!ok) ++rejections;
    }

    receive() external payable {
        if (down) revert("down");
        if (tracker == address(0)) return;

        address[] memory batch = new address[](1);
        batch[0] = address(this);

        _try(abi.encodeWithSignature("claim(address)", address(this)));
        _try(abi.encodeWithSignature("claimTo(address)", address(0xDEAD)));
        _try(abi.encodeWithSignature("withdrawDividends()"));
        _try(abi.encodeWithSignature("withdrawDividendsFor(address)", address(this)));
        _try(abi.encodeWithSignature("distributeDividend(address[])", batch));
        _try(abi.encodeWithSignature("reclaimStranded(address)", address(this)));
    }
}

// ------------------------------------------------------------------- tests --

/// THE FIX for `strandedSince`, and the four hazards from section 4 of
/// contracts-ark/STRANDED_SINCE_MEASUREMENT.md.
///
/// Read this file as two halves, because they are two different instruments and
/// conflating them is how a green suite stops meaning anything:
///
///   GROUP 1 - THE DEFECT. Red against the source as it stood at `f4fa945`,
///   green after the fix. These tests are the fix's evidence.
///
///   GROUPS 2-5 - THE HAZARDS. Green BOTH before and after, because they guard
///   against damage a careless fix would do rather than against the defect. A
///   test that is green on both sides proves nothing on its own, so every one of
///   them is additionally proven by a MUTANT: a deliberately wrong version of
///   the fix that makes it fail. The mutants, the tests each one turns red, and
///   the transcripts are in contracts-ark/STRANDED_SINCE_FIX.md.
///
/// Nothing here is a fork test and nothing here needs an RPC.
contract ArgusStrandedSinceFixTest is Test {
    ArgusDividendTracker internal implementation;
    ArgusDividendTracker internal tracker;
    ShareCallerFix internal token;

    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);

    function setUp() public {
        implementation = new ArgusDividendTracker();
        token = new ShareCallerFix();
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

    /// @dev One failed full-gas probe, which is the only way a marker is ever set.
    function _stamp(address holder) internal returns (uint64 stampedAt) {
        tracker.reclaimStranded(holder);
        stampedAt = tracker.strandedSince(holder);
        assertTrue(stampedAt != 0, "premise: the marker was not stamped");
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 1 - THE DEFECT.  RED before the fix, GREEN after.
    //////////////////////////////////////////////////////////////////////*/

    /// A full-gas payout to the holder's OWN address succeeded. That is the
    /// identical probe {reclaimStranded} clears on, at the same gas, to the same
    /// address. It must clear the marker here too.
    function test_fix_claimClearsTheMarker() public {
        GasHungryTogglingHolder v = new GasHungryTogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));

        v.setDown(false);
        tracker.claim(address(v));

        assertEq(address(v).balance, 100 ether, "premise: the holder was not actually paid");
        assertEq(tracker.strandedSince(address(v)), 0, "claim did not clear the marker");
    }

    /// THE HARM, INVERTED. The exact sequence of section 3.3 - probe, recover,
    /// get paid in full, stay healthy for a month, then have one outage - must
    /// now cost the holder nothing but a fresh window.
    function test_fix_aPaidHolderGetsItsFullWindowBackAndIsNotFolded() public {
        GasHungryTogglingHolder v = new GasHungryTogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));

        v.setDown(false);
        tracker.claim(address(v));

        // A month of healthy operation and a fresh dividend.
        vm.warp(block.timestamp + 31 days);
        _deposit(200 ether);
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "premise: fresh accrual");

        uint256 aliceBefore = tracker.withdrawableDividendOf(alice);

        // One outage.
        v.setDown(true);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(v));

        assertEq(paid, 0);
        assertEq(redistributed, 0, "a paid, healthy holder was folded on a single later failure");
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "the holder lost its balance");
        assertFalse(tracker.isExcluded(address(v)), "the holder was excluded");
        assertEq(tracker.withdrawableDividendOf(alice), aliceBefore, "another holder was credited");
        assertEq(
            uint256(tracker.strandedSince(address(v))) + tracker.STRANDED_GRACE() - block.timestamp,
            30 days,
            "the window did not restart at the claim"
        );
    }

    /// {claimTo}, on the section 4.1 population. See group 2 for what this clear
    /// may and may not be read as concluding.
    function test_fix_claimToClearsTheCallersMarker() public {
        CallingButUnreceivableHolder v = new CallingButUnreceivableHolder();
        Sink dest = new Sink();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));
        v.pull(address(tracker), address(dest));

        assertEq(address(dest).balance, 100 ether, "premise: claimTo did not pay");
        assertEq(tracker.strandedSince(address(v)), 0, "claimTo did not clear the caller's marker");
    }

    /// The batch path a keeper actually runs. Paying at a 30,000-gas stipend is
    /// STRICTLY STRONGER evidence of payability than the full-gas probe the
    /// marker is set by, so this is the path whose silence was least defensible.
    function test_fix_batchPayoutClearsTheMarker() public {
        TogglingHolder v = new TogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));

        v.setDown(false);
        address[] memory batch = new address[](1);
        batch[0] = address(v);
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);

        assertEq(skipped, 0, "premise: the stipend could not reach this holder");
        assertEq(paid, 100 ether, "premise: the batch did not pay");
        assertEq(address(v).balance, 100 ether, "premise: the recipient's balance did not move");
        assertEq(tracker.strandedSince(address(v)), 0, "distributeDividend did not clear the marker");
    }

    function test_fix_withdrawDividendsForClearsTheMarker() public {
        TogglingHolder v = new TogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));

        v.setDown(false);
        assertEq(tracker.withdrawDividendsFor(address(v)), 100 ether, "premise: not paid");
        assertEq(tracker.strandedSince(address(v)), 0, "withdrawDividendsFor did not clear the marker");
    }

    function test_fix_withdrawDividendsClearsTheMarker() public {
        TogglingHolder v = new TogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(v));

        v.setDown(false);
        assertEq(v.withdrawSelf(address(tracker)), 100 ether, "premise: not paid");
        assertEq(tracker.strandedSince(address(v)), 0, "withdrawDividends did not clear the marker");
    }

    /// Section 3.4's second stale state. Measured INERT today, so this is not a
    /// live finding - it is a latent one, and it arms the moment anybody makes
    /// exclusion reversible. The fold branch clears for that reason and for no
    /// other; see the source comment, which says so rather than leaning on
    /// "pending reached zero".
    function test_fix_theFoldClearsTheMarkerToo() public {
        DeafHolderFix d = new DeafHolderFix();
        _share(address(d), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(d));
        vm.warp(block.timestamp + 31 days);
        (, uint256 redistributed) = tracker.reclaimStranded(address(d));

        assertEq(redistributed, 100 ether, "premise: the fold did not happen");
        assertEq(tracker.strandedSince(address(d)), 0, "the fold left a stale marker behind");
    }

    /// THE DOCSTRING'S OWN PROOF, and the reason the natspec on `strandedSince`
    /// names this test by name. It enumerates EVERY path in the contract that
    /// can end the condition the marker asserts - the five payout exits plus the
    /// fold - and asserts each one clears. A path added later without a clear
    /// fails here, which is the only thing that stops the sentence going stale
    /// again.
    function test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker() public {
        // 1. claim
        {
            GasHungryTogglingHolder v = new GasHungryTogglingHolder();
            _share(address(v), 100e18);
            _share(alice, 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.setDown(false);
            tracker.claim(address(v));
            assertEq(tracker.strandedSince(address(v)), 0, "path 1 claim");
        }
        // 2. claimTo
        {
            CallingButUnreceivableHolder v = new CallingButUnreceivableHolder();
            Sink dest = new Sink();
            _share(address(v), 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.pull(address(tracker), address(dest));
            assertEq(tracker.strandedSince(address(v)), 0, "path 2 claimTo");
        }
        // 3. withdrawDividends
        {
            TogglingHolder v = new TogglingHolder();
            _share(address(v), 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.setDown(false);
            v.withdrawSelf(address(tracker));
            assertEq(tracker.strandedSince(address(v)), 0, "path 3 withdrawDividends");
        }
        // 4. withdrawDividendsFor
        {
            TogglingHolder v = new TogglingHolder();
            _share(address(v), 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.setDown(false);
            tracker.withdrawDividendsFor(address(v));
            assertEq(tracker.strandedSince(address(v)), 0, "path 4 withdrawDividendsFor");
        }
        // 5. distributeDividend
        {
            TogglingHolder v = new TogglingHolder();
            _share(address(v), 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.setDown(false);
            address[] memory batch = new address[](1);
            batch[0] = address(v);
            tracker.distributeDividend(batch);
            assertEq(tracker.strandedSince(address(v)), 0, "path 5 distributeDividend");
        }
        // 6. reclaimStranded, payout branch  (already true before the fix)
        {
            GasHungryTogglingHolder v = new GasHungryTogglingHolder();
            _share(address(v), 100e18);
            _deposit(200 ether);
            _stamp(address(v));
            v.setDown(false);
            tracker.reclaimStranded(address(v));
            assertEq(tracker.strandedSince(address(v)), 0, "path 6 reclaimStranded ok");
        }
        // 7. reclaimStranded, fold branch
        {
            DeafHolderFix d = new DeafHolderFix();
            _share(address(d), 100e18);
            _share(alice, 100e18);
            _deposit(200 ether);
            _stamp(address(d));
            vm.warp(block.timestamp + 31 days);
            tracker.reclaimStranded(address(d));
            assertEq(tracker.strandedSince(address(d)), 0, "path 7 reclaimStranded fold");
        }
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 2 - HAZARD 4.1.  claimTo pays `destination`, not the holder.
        Green before AND after; proven by mutants M2 and M7.
    //////////////////////////////////////////////////////////////////////*/

    /// The load-bearing distinction. The `claimTo` clear rests on "the caller
    /// demonstrably made an outbound call, so it is not in the class
    /// {reclaimStranded} serves" - NOT on "the payout succeeded, so the holder
    /// is payable". The second reading is false of this exact holder, and this
    /// test pins that: after the clear, the holder is STILL unreceivable, so the
    /// next probe fails and stamps a FRESH marker rather than paying it.
    ///
    /// If someone ever adds a relayed or signature-authorised `claimTo`, the
    /// evidence this clear rests on evaporates while the clearing line stays.
    /// That is the failure this test is positioned to catch and the reason the
    /// source comment names it.
    function test_hazard41_theClearMeansCouldCall_notCouldReceive() public {
        CallingButUnreceivableHolder v = new CallingButUnreceivableHolder();
        Sink dest = new Sink();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 firstStamp = _stamp(address(v));
        vm.warp(block.timestamp + 10 days);
        v.pull(address(tracker), address(dest));
        assertEq(tracker.strandedSince(address(v)), 0, "premise: the caller's marker was not cleared");

        // Still cannot receive. A fresh accrual and a fresh probe must fail and
        // re-stamp - the clear asserted nothing about payability.
        _deposit(200 ether);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(v));

        assertEq(paid, 0, "the holder was treated as payable");
        assertEq(redistributed, 0, "the fresh probe folded instead of stamping");
        uint64 second = tracker.strandedSince(address(v));
        assertTrue(second != 0, "the fresh probe did not stamp");
        assertTrue(second > firstStamp, "the marker did not restart");
        assertEq(second, uint64(block.timestamp), "the marker is not the current probe's stamp");
    }

    /// A `claimTo` clears the CALLER's marker and nobody else's. `destination`
    /// did not call anything - it was named by someone else - so no conclusion
    /// about `destination` may be drawn from it, and none is.
    function test_hazard41_claimToDoesNotTouchTheDestinationsMarker() public {
        CallingButUnreceivableHolder v = new CallingButUnreceivableHolder();
        GasHungryTogglingHolder dest = new GasHungryTogglingHolder();
        _share(address(v), 100e18);
        _share(address(dest), 100e18);
        _deposit(200 ether);

        // `dest` earns its own marker, honestly, while it is down.
        uint64 destStamp = _stamp(address(dest));
        _stamp(address(v));

        // Now `dest` can receive, and `v` names it. `v`'s marker clears; `dest`'s
        // must not - it is a different address's condition and a different
        // address's window.
        dest.setDown(false);
        v.pull(address(tracker), address(dest));

        assertEq(tracker.strandedSince(address(v)), 0, "premise: the caller's marker was not cleared");
        assertEq(tracker.strandedSince(address(dest)), destStamp, "claimTo cleared a third party's marker");
    }

    /// THE POPULATION THE MARKER IS TRUE FOR. A holder that can neither call nor
    /// receive is the class {reclaimStranded} exists to serve, and no `claimTo`
    /// by anybody else may be attributed to it. It keeps its marker through
    /// every other holder's activity and is still folded on schedule.
    function test_hazard41_theTrulyStuckClassIsUnreachableByAnyoneElsesClaimTo() public {
        DeafHolderFix d = new DeafHolderFix();
        CallingButUnreceivableHolder other = new CallingButUnreceivableHolder();
        Sink dest = new Sink();
        _share(address(d), 100e18);
        _share(address(other), 100e18);
        _deposit(200 ether);

        uint64 deafStamp = _stamp(address(d));
        _stamp(address(other));

        // Everyone else gets on with their lives.
        other.pull(address(tracker), address(dest));
        assertEq(tracker.strandedSince(address(d)), deafStamp, "the stuck holder's marker moved");

        // ...and the stuck holder is still folded when its window lapses.
        vm.warp(block.timestamp + 31 days);
        (, uint256 redistributed) = tracker.reclaimStranded(address(d));
        assertEq(redistributed, 100 ether, "the stuck holder stopped being reclaimable");
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 3 - HAZARD 4.5 / 4.3 / 4.4.  Clear AFTER the call, on the EVENT.
        Green before AND after; proven by mutants M1, M3 and M6.
    //////////////////////////////////////////////////////////////////////*/

    /// {_withdrawFor} does not revert on failure: it restores `pending` and
    /// returns 0. A clear placed BEFORE the send therefore survives a failed
    /// payout. It must not.
    function test_hazard45_aFailedBatchPayoutLeavesTheMarkerExactlyWhereItWas() public {
        TogglingHolder v = new TogglingHolder(); // stays down
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(address(v));

        address[] memory batch = new address[](1);
        batch[0] = address(v);
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);

        assertEq(paid, 0, "premise: the payout did not fail");
        assertEq(skipped, 1, "premise: the entry was not skipped");
        assertEq(tracker.withdrawableDividendOf(address(v)), 100 ether, "pending was not restored");
        assertEq(tracker.strandedSince(address(v)), stampedAt, "a failed payout cleared the marker");
    }

    /// THE SELF-SUSTAINING SEQUENCE, end to end - the one that re-opens finding
    /// M-2 under a patch whose stated purpose was to make the marker more
    /// accurate. A keeper batching daily against a genuinely unpayable holder
    /// must not be able to hold the grace window open forever.
    function test_hazard45_aDailyKeeperCannotHoldTheWindowOpenForever() public {
        TogglingHolder v = new TogglingHolder(); // never comes back up
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(address(v));

        address[] memory batch = new address[](1);
        batch[0] = address(v);
        for (uint256 d; d < 31; ++d) {
            vm.warp(block.timestamp + 1 days);
            tracker.distributeDividend(batch);
        }

        assertEq(tracker.strandedSince(address(v)), stampedAt, "31 daily batches moved the marker");

        (, uint256 redistributed) = tracker.reclaimStranded(address(v));
        assertEq(redistributed, 100 ether, "the window never lapsed: reclaimStranded could not fold");
    }

    /// HAZARD 4.3, and the attack it names. A stipend failure is routine for any
    /// contract with a non-trivial `receive()` and is evidence of NOTHING, so
    /// the batch path must not STAMP either. Otherwise a permissionless batch,
    /// run twice a month apart, folds the balance of a holder {claim} would pay
    /// without complaint.
    function test_hazard43_aFailedBatchPayoutDoesNotStampAMarkerEither() public {
        GasHungryTogglingHolder greedy = new GasHungryTogglingHolder();
        greedy.setDown(false); // payable at full gas, never at 30k
        _share(address(greedy), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        address[] memory batch = new address[](1);
        batch[0] = address(greedy);

        (, uint256 skipped) = tracker.distributeDividend(batch);
        assertEq(skipped, 1, "premise: the stipend paid an expensive receive()");
        assertEq(tracker.strandedSince(address(greedy)), 0, "the batch stamped a marker");

        vm.warp(block.timestamp + 31 days);
        tracker.distributeDividend(batch);
        assertEq(tracker.strandedSince(address(greedy)), 0, "the batch stamped a marker");

        // And the holder is PAID by the full-gas probe rather than reclaimed from.
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(greedy));
        assertEq(redistributed, 0, "a payable holder was folded");
        assertEq(paid, 100 ether, "a payable holder was not paid");
    }

    /// HAZARD 4.4 - the clear is keyed on the EVENT, not on the balance. There
    /// is no partial-withdrawal path today, so "cleared on full payment" and
    /// "cleared whenever `pending` hits zero" are currently the same rule for
    /// every path EXCEPT this one: {_withdrawFor} zeroes `pending` BEFORE the
    /// send and restores it afterwards, so a state-shaped clear fires on a
    /// payout that failed. This is the same instrument as 4.5 above, aimed at
    /// the intermediate state rather than at the ordering, and it is recorded as
    /// one instrument rather than dressed up as two.
    function test_hazard44_theZeroedPendingInsideAFailedPayoutIsNotAClearingEvent() public {
        TogglingHolder v = new TogglingHolder(); // down
        _share(address(v), 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(address(v));
        assertEq(tracker.withdrawDividendsFor(address(v)), 0, "premise: the payout did not fail");

        assertEq(tracker.pending(address(v)), 200 ether, "premise: pending was not restored");
        assertEq(tracker.strandedSince(address(v)), stampedAt, "a transiently zeroed pending cleared it");
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 4 - HAZARD 4.6.  A marker fix writes no accounting field.
        Green before AND after; proven by mutant M4.
    //////////////////////////////////////////////////////////////////////*/

    /// The fold counts the value as neither deposited nor paid, because it
    /// arrived as a deposit and nothing left the contract. Touching either field
    /// makes {unfundedNative18} report a shortfall that does not exist.
    function test_hazard46_theFoldWritesNoAccountingField() public {
        DeafHolderFix d = new DeafHolderFix();
        _share(address(d), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(d));
        vm.warp(block.timestamp + 31 days);

        uint256 depositedBefore = tracker.totalDepositedNative18();
        uint256 paidBefore = tracker.totalPaidNative18();
        uint256 balanceBefore = address(tracker).balance;

        (, uint256 redistributed) = tracker.reclaimStranded(address(d));
        assertEq(redistributed, 100 ether, "premise: no fold");

        assertEq(tracker.totalDepositedNative18(), depositedBefore, "the fold wrote totalDeposited");
        assertEq(tracker.totalPaidNative18(), paidBefore, "the fold wrote totalPaid");
        assertEq(address(tracker).balance, balanceBefore, "value left the contract");
        assertEq(tracker.unfundedNative18(), 0, "the fold invented a shortfall");
    }

    /// Conservation across the WHOLE fixed lifecycle - probe, clear, deposit,
    /// fold - because the fix touches three payout sites and a marker change
    /// that moved a wei would be worse than the defect.
    function test_hazard46_conservationAcrossTheFixedLifecycle() public {
        GasHungryTogglingHolder v = new GasHungryTogglingHolder();
        DeafHolderFix d = new DeafHolderFix();
        _share(address(v), 100e18);
        _share(address(d), 100e18);
        _share(alice, 100e18);
        _deposit(300 ether);

        _stamp(address(v));
        _stamp(address(d));

        v.setDown(false);
        tracker.claim(address(v));

        vm.warp(block.timestamp + 31 days);
        _deposit(300 ether);
        tracker.reclaimStranded(address(d));

        uint256 outstanding = tracker.withdrawableDividendOf(alice)
            + tracker.withdrawableDividendOf(address(v)) + tracker.withdrawableDividendOf(address(d));

        assertEq(
            address(tracker).balance + address(v).balance,
            600 ether,
            "value was created or destroyed across the lifecycle"
        );
        assertEq(outstanding + tracker.heldNative18(), address(tracker).balance, "claims do not match funds");
        assertEq(tracker.unfundedNative18(), 0, "a shortfall appeared");
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 5 - retry, and re-entrancy against the post-call clear.
        The retry half is RED before the fix; the re-entrancy half is green
        both sides and is proven by mutant M5.
    //////////////////////////////////////////////////////////////////////*/

    /// RETRY. A failed transfer parks the balance; the holder recovers; the next
    /// attempt pays it and clears. Nothing about the failed attempt may survive
    /// into the successful one.
    function test_retry_aFailedPayoutThenASuccessfulOnePaysAndClears() public {
        TogglingHolder v = new TogglingHolder();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(address(v));

        address[] memory batch = new address[](1);
        batch[0] = address(v);
        tracker.distributeDividend(batch); // fails, parks
        assertEq(tracker.strandedSince(address(v)), stampedAt, "the failed attempt moved the marker");

        v.setDown(false);
        vm.warp(block.timestamp + 3 days);
        (uint256 paid,) = tracker.distributeDividend(batch); // succeeds

        assertEq(paid, 100 ether, "premise: the retry did not pay");
        assertEq(address(v).balance, 100 ether, "premise: the recipient's balance did not move");
        assertEq(tracker.strandedSince(address(v)), 0, "the retry did not clear the marker");
    }

    /// RE-ENTRANCY. The clear sits AFTER an external call, which is only safe
    /// because every entry point that can reach it is `nonReentrant`. Tested by
    /// re-entering all six from inside the recipient's `receive()`, not by
    /// reading the modifier list.
    function test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback() public {
        ReenteringHolder r = new ReenteringHolder();
        r.arm(address(tracker));
        _share(address(r), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(r));

        r.setDown(false);
        tracker.claim(address(r));

        assertEq(r.attempts(), 6, "premise: the callback did not run");
        assertEq(r.rejections(), 6, "a re-entrant payout path was accepted");
        assertEq(address(r).balance, 100 ether, "the outer payout did not land");
        assertEq(tracker.withdrawableDividendOf(address(r)), 0, "the holder was paid twice");
    }

    /// ...and the marker is cleared exactly once even when the recipient spends
    /// its callback attacking the contract.
    function test_reentrancy_theMarkerStillClearsExactlyOnce() public {
        ReenteringHolder r = new ReenteringHolder();
        r.arm(address(tracker));
        _share(address(r), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(r));
        r.setDown(false);
        tracker.claim(address(r));

        assertEq(tracker.strandedSince(address(r)), 0, "the marker survived a re-entrant claim");
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether, "another holder was touched");
    }

    /*//////////////////////////////////////////////////////////////////////
        GROUP 1b - THE ENUMERATION.

        The test above is a HARDCODED LIST. It fails when a listed path
        regresses and it has no mechanism by which an EIGHTH path could enter
        its field of view - an independent audit of this commit constructed a
        `claimAll` shaped exactly like {claim} with its clear omitted and got
        419/419 green with the original defect fully restored. The two tests
        below are what make the completeness sentence in the `strandedSince`
        natspec true rather than aspirational: they fail on an ADDITION.
    //////////////////////////////////////////////////////////////////////*/

    /// @dev THE PINNED EXTERNAL SURFACE. Every externally callable signature of
    ///      {ArgusDividendTracker}, with `true` where the function can END the
    ///      condition `strandedSince` asserts - i.e. it can move value to the
    ///      holder's OWN address, or it can demonstrate the holder made an
    ///      outbound call. The six `true` rows are exactly the six payout exits
    ///      the behavioural test above drives (paths 1-6; path 7, the fold,
    ///      shares `reclaimStranded`'s selector).
    function _pinnedSurface() internal pure returns (string[] memory sigs, bool[] memory endsCondition) {
        sigs = new string[](37);
        endsCondition = new bool[](37);
        uint256 i;
        // -- can end the condition -------------------------------------------
        sigs[i] = "claim(address)";                       endsCondition[i++] = true;
        sigs[i] = "claimTo(address)";                     endsCondition[i++] = true;
        sigs[i] = "withdrawDividends()";                  endsCondition[i++] = true;
        sigs[i] = "withdrawDividendsFor(address)";        endsCondition[i++] = true;
        sigs[i] = "distributeDividend(address[])";        endsCondition[i++] = true;
        sigs[i] = "reclaimStranded(address)";             endsCondition[i++] = true;
        // -- cannot: moves no value to a holder's own address ------------------
        sigs[i] = "deposit()";                            endsCondition[i++] = false;
        sigs[i] = "flushBank()";                          endsCondition[i++] = false;
        sigs[i] = "initialize(address,address,uint96)";   endsCondition[i++] = false;
        sigs[i] = "setShare(address,uint256)";            endsCondition[i++] = false;
        sigs[i] = "syncPool()";                           endsCondition[i++] = false;
        // -- views and constants ----------------------------------------------
        sigs[i] = "CLEAR_CALLER_COULD_CALL()";            endsCondition[i++] = false;
        sigs[i] = "CLEAR_PAID_OWN_ADDRESS()";             endsCondition[i++] = false;
        sigs[i] = "CLEAR_REDISTRIBUTED()";                endsCondition[i++] = false;
        sigs[i] = "HELD_FLUSH_MAX_WAIT()";                endsCondition[i++] = false;
        sigs[i] = "HELD_FLUSH_MIN_SHARE_BPS()";           endsCondition[i++] = false;
        sigs[i] = "MAX_BATCH()";                          endsCondition[i++] = false;
        sigs[i] = "MAX_MINIMUM_SHARE_BPS()";              endsCondition[i++] = false;
        sigs[i] = "STRANDED_GRACE()";                     endsCondition[i++] = false;
        sigs[i] = "accPerShareX128()";                    endsCondition[i++] = false;
        sigs[i] = "heldNative18()";                       endsCondition[i++] = false;
        sigs[i] = "heldSince()";                          endsCondition[i++] = false;
        sigs[i] = "isExcluded(address)";                  endsCondition[i++] = false;
        sigs[i] = "mainPool()";                           endsCondition[i++] = false;
        sigs[i] = "minimumShareBalance()";                endsCondition[i++] = false;
        sigs[i] = "pending(address)";                     endsCondition[i++] = false;
        sigs[i] = "rewardDebtX128Of(address)";            endsCondition[i++] = false;
        sigs[i] = "shareOf(address)";                     endsCondition[i++] = false;
        sigs[i] = "strandedSince(address)";               endsCondition[i++] = false;
        sigs[i] = "taxProcessor()";                       endsCondition[i++] = false;
        sigs[i] = "token()";                              endsCondition[i++] = false;
        sigs[i] = "totalDepositedNative18()";             endsCondition[i++] = false;
        sigs[i] = "totalPaidNative18()";                  endsCondition[i++] = false;
        sigs[i] = "totalShares()";                        endsCondition[i++] = false;
        sigs[i] = "totalSupplyCache()";                   endsCondition[i++] = false;
        sigs[i] = "unfundedNative18()";                   endsCondition[i++] = false;
        sigs[i] = "withdrawableDividendOf(address)";      endsCondition[i++] = false;
        assertEqUint(i, 37);
    }

    function _eq(string memory a, string memory b) private pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _has(string[] memory hay, string memory needle) private pure returns (bool) {
        for (uint256 i; i < hay.length; ++i) if (_eq(hay[i], needle)) return true;
        return false;
    }

    /// THE FIRST HALF OF THE COMPLETENESS CLAIM. Reads the COMPILED ARTIFACT -
    /// not the source, not a name list maintained by hand alongside one - and
    /// asserts the set of externally callable signatures is exactly the pinned
    /// table above. A function ADDED to this contract fails here, whether or not
    /// it pays anybody, until somebody classifies it. That is the point: the
    /// question "can this new function end the stranded condition?" is asked
    /// mechanically at the moment the function appears, rather than trusted to a
    /// comment nobody re-reads.
    ///
    /// It fires on additions that are harmless (a new view). That noise is the
    /// price of firing on the one that is not, and it is a one-line entry to
    /// clear.
    function test_fix_docstring_theExternalSurfaceIsCensused() public view {
        string memory artifact = vm.readFile("out/ArgusDividendTracker.sol/ArgusDividendTracker.json");
        string[] memory live = vm.parseJsonKeys(artifact, ".methodIdentifiers");
        (string[] memory pinned, bool[] memory ends) = _pinnedSurface();

        for (uint256 i; i < live.length; ++i) {
            assertTrue(
                _has(pinned, live[i]),
                string.concat(
                    "an EXTERNAL FUNCTION WAS ADDED and is not classified: ",
                    live[i],
                    " - add it to _pinnedSurface() and say whether it can end the stranded condition"
                )
            );
        }
        for (uint256 i; i < pinned.length; ++i) {
            assertTrue(
                _has(live, pinned[i]),
                string.concat("a pinned external function has been removed or renamed: ", pinned[i])
            );
        }
        assertEq(live.length, pinned.length, "external surface size changed");

        // The `true` rows are exactly the six the behavioural test drives.
        uint256 payoutExits;
        for (uint256 i; i < ends.length; ++i) if (ends[i]) ++payoutExits;
        assertEq(payoutExits, 6, "the payout-exit classification moved without the enumeration moving");
    }

    /// THE SECOND HALF. The census above is blind to a payout added INSIDE an
    /// existing function, because that changes no selector. This reads
    /// `src/ArgusDividendTracker.sol` and asserts a property of the file: every
    /// function that makes an OUTBOUND VALUE CALL also calls {_clearStranded}.
    /// Four call sites, in `claim`, `claimTo`, `reclaimStranded` and
    /// `_withdrawFor` - two high-level, two in assembly.
    ///
    /// IT MATCHES THE CALL OPCODE, NOT A BINDING FORM, AND THAT IS THE WHOLE
    /// LESSON OF THIS FILE'S HISTORY. Until `close/stranded-since` it matched
    /// the literal `.call{value:` and the literal `:= call(`, and {strandedSince}'s
    /// natspec claimed on that basis that an eighth payout path added without a
    /// clear FAILS here. It did not. Of EIGHT spellings of one identical defect -
    /// a payout helper reached from `syncPool()` that never clears - the old
    /// matcher caught TWO. Six took 455 of 455 green with the marker never
    /// cleared, and TWO OF THE SIX CONTAINED NO ASSEMBLY AT ALL:
    /// `user.call{gas: gasleft(), value: v}("")`, which is what an author who
    /// wants to bound a payout's gas actually writes, and the same options spread
    /// over three lines. The battery is committed as
    /// `tools/mutate/mutants/payout_shape.py` - run it rather than trusting this
    /// paragraph, which is the only reason it is allowed to make a claim at all.
    ///
    /// THE RULES, so a porter can check them against the code below:
    ///   * ASSEMBLY - `call(` or `callcode(` wherever it appears as an OPCODE
    ///     TOKEN, whatever consumes the result (`:=`, `if iszero`, `pop`, a bare
    ///     statement, a comparison). "Opcode token" means the preceding character
    ///     is not an identifier character or a dot, which is what keeps
    ///     `staticcall(` and `delegatecall(` out. The two `staticcall(` lines in
    ///     shipped source are that rule's live negative control: it must not fire
    ///     on them, and it is exercised on every run of this suite.
    ///   * HIGH LEVEL - a line carrying both `.call{` and `value:`, in either
    ///     option order.
    ///   * TOKENISATION - the two shapes a LINE-BASED matcher structurally cannot
    ///     see are REFUSED rather than missed: a `.call{` whose option block does
    ///     not close on the same line, and a space between an opcode and its
    ///     paren. Same technique as the four absence assertions below. Without
    ///     these two a widened matcher just moves its blind spot somewhere
    ///     quieter, which is the failure this whole branch exists to stop.
    ///   * THE BASE LIST - this reads ONE file, so a payout could arrive in a
    ///     base contract instead. The inheritance line is pinned; adding a base
    ///     fails here until somebody scans it too.
    ///
    /// WHAT IT STILL DOES NOT CATCH, named so a porter reads it as a LIVE GAP and
    /// not as a closed one: a payout inside a base contract or an internal
    /// library function, once somebody re-pins the base line without scanning
    /// what they added; a `create`/`create2` carrying value, which is unmodelled
    /// - its recipient is a fresh address, which makes it an implausible payout
    /// route, not an impossible one; a real code line whose first non-blank
    /// character is `*`, which `_isCommentLine` skips; and a contrived edit that
    /// adds one value site while deleting another, holding the count at four.
    ///
    /// A SECOND VALUE CALL INSIDE A FUNCTION THAT ALREADY CLEARS - which the
    /// natspec used to name as the one thing NOTHING caught - IS caught, by the
    /// site-count tripwire rather than by the property: the count goes 4 -> 5 and
    /// this test fails "the number of outbound value-call sites in this file
    /// changed". Demonstrated red, same battery.
    function test_fix_docstring_everyValueBearingCallSiteAlsoClears() public view {
        string memory src = vm.readFile("src/ArgusDividendTracker.sol");
        string[] memory lines = vm.split(src, "\n");

        string[] memory fnWithValueCall = new string[](16);
        uint256 nValueFns;
        uint256 nValueSites;
        string[] memory fnWithClear = new string[](16);
        uint256 nClearFns;
        string memory current = "<file scope>";

        for (uint256 i; i < lines.length; ++i) {
            string memory line = lines[i];
            if (_isCommentLine(line)) continue;
            if (vm.contains(line, "function ")) current = _functionName(line);

            // No other value-moving form may appear at all.
            assertFalse(vm.contains(line, ".transfer("), "a `.transfer(` appeared - this scan does not model it");
            assertFalse(vm.contains(line, ".send("), "a `.send(` appeared - this scan does not model it");
            assertFalse(vm.contains(line, "delegatecall"), "a delegatecall appeared - this scan does not model it");
            assertFalse(vm.contains(line, "selfdestruct"), "a selfdestruct appeared - this scan does not model it");

            // TOKENISATION PRECONDITIONS - the shapes this scan cannot model are
            // refused here rather than passing through it unseen.
            if (vm.contains(line, ".call{")) {
                assertTrue(
                    vm.contains(line, "}("),
                    "a high-level call's option block does not close on its own line - this scan is line-based"
                );
            }
            assertFalse(
                vm.contains(line, "call ("),
                "a call opcode is written with a space before its paren - this scan matches the opcode token"
            );
            assertFalse(
                vm.contains(line, "callcode ("),
                "a callcode opcode is written with a space before its paren - this scan matches the opcode token"
            );

            bool highLevelValue = vm.contains(line, ".call{") && vm.contains(line, "value:");
            bool assemblyValue = _hasOpcodeToken(line, "call(") || _hasOpcodeToken(line, "callcode(");
            if (highLevelValue || assemblyValue) {
                ++nValueSites;
                if (!_has(fnWithValueCall, current)) fnWithValueCall[nValueFns++] = current;
            }
            if (vm.contains(line, "_clearStranded(") && !vm.contains(line, "function _clearStranded")) {
                if (!_has(fnWithClear, current)) fnWithClear[nClearFns++] = current;
            }
        }

        // THE PROPERTY FIRST, the counts second: the counts are a tripwire, the
        // property is the thing being asserted, and a failure should say which.
        for (uint256 i; i < nValueFns; ++i) {
            assertTrue(
                _has(fnWithClear, fnWithValueCall[i]),
                string.concat(
                    "`", fnWithValueCall[i], "` makes an outbound VALUE CALL and never calls _clearStranded"
                )
            );
        }
        // AND THE REVERSE DIRECTION, which is what kills a PATH-INSENSITIVE dead
        // clear. A helper carrying a value call AND a `_clearStranded(` token
        // parked on a branch the payout never reaches satisfies the property
        // above while never clearing anything - measured, 455 of 455 green. It
        // cannot satisfy this: it puts a clear in a function whose set membership
        // then has to be justified. The two sets are equal today and the equality
        // is the assertion, not a coincidence worth noting.
        for (uint256 i; i < nClearFns; ++i) {
            assertTrue(
                _has(fnWithValueCall, fnWithClear[i]),
                string.concat(
                    "`",
                    fnWithClear[i],
                    "` calls _clearStranded but makes no outbound value call - the clear is dead, or the"
                    " payout it belongs to is in a form this scan cannot see. Classify it."
                )
            );
        }
        assertEq(nValueSites, 4, "the number of outbound value-call sites in this file changed");
        assertEq(nValueFns, 4, "the number of functions making an outbound value call changed");
        assertEq(nClearFns, 4, "the number of functions calling _clearStranded changed");

        // THIS SCAN READS ONE FILE. Pin the bases so a payout cannot arrive in
        // another one unnoticed.
        assertTrue(
            vm.contains(src, "contract ArgusDividendTracker is IArgusDividendTracker, ReentrancyGuard {"),
            "the inheritance list moved - a base contract is outside this scan's field of view; scan it, then re-pin this line"
        );
    }

    /// @dev True if `op` appears in `line` as an OPCODE TOKEN: present, and not
    ///      preceded by an identifier character or a dot. That boundary is the
    ///      whole discrimination - it is what separates the Yul opcode `call(`
    ///      from the `call(` inside `staticcall(`, `delegatecall(` and
    ///      `someContract.call(`. The two `staticcall(` lines in shipped
    ///      `src/ArgusDividendTracker.sol` are its standing negative control.
    function _hasOpcodeToken(string memory line, string memory op) private pure returns (bool) {
        bytes memory b = bytes(line);
        bytes memory n = bytes(op);
        if (n.length == 0 || b.length < n.length) return false;
        for (uint256 i; i + n.length <= b.length; ++i) {
            bool hit = true;
            for (uint256 j; j < n.length; ++j) {
                if (b[i + j] != n[j]) {
                    hit = false;
                    break;
                }
            }
            if (!hit) continue;
            if (i == 0) return true;
            uint8 prev = uint8(b[i - 1]);
            bool ident = (prev >= 0x30 && prev <= 0x39) // 0-9
                || (prev >= 0x41 && prev <= 0x5A) // A-Z
                || (prev >= 0x61 && prev <= 0x7A) // a-z
                || prev == 0x5F // _
                || prev == 0x24 // $
                || prev == 0x2E; // .
            if (!ident) return true;
        }
        return false;
    }

    function _isCommentLine(string memory line) private pure returns (bool) {
        bytes memory b = bytes(line);
        uint256 i;
        while (i < b.length && (b[i] == 0x20 || b[i] == 0x09)) ++i;
        if (i + 1 >= b.length) return false;
        if (b[i] == "/" && (b[i + 1] == "/" || b[i + 1] == "*")) return true;
        if (b[i] == "*") return true;
        return false;
    }

    /// @dev The identifier between `function ` and the following `(`.
    function _functionName(string memory line) private pure returns (string memory) {
        uint256 start = vm.indexOf(line, "function ") + 9;
        bytes memory b = bytes(line);
        uint256 end = start;
        while (end < b.length && b[end] != "(") ++end;
        bytes memory out = new bytes(end - start);
        for (uint256 i; i < out.length; ++i) out[i] = b[start + i];
        return string(out);
    }
}
