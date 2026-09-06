// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

// ---------------------------------------------------------------- fixtures --

contract ShareCallerRem {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

contract SinkRem {
    receive() external payable {}
}

/// @dev Down, then up, and cheap enough for the 30,000-gas stipend once up.
contract TogglerRem {
    bool public down = true;

    function setDown(bool v) external {
        down = v;
    }

    function withdrawSelf(address tracker) external returns (uint256) {
        return ArgusDividendTracker(payable(tracker)).withdrawDividends();
    }

    function pullTo(address tracker, address dest) external returns (uint256) {
        return ArgusDividendTracker(payable(tracker)).claimTo(dest);
    }

    receive() external payable {
        if (down) revert("down");
    }
}

/// @dev Down-then-up, payable ONLY at full gas.
contract GasHungryRem {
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

/// @dev No `receive()`, no outbound call. The genuinely stranded class.
contract DeafRem {
    function iAmAContract() external pure returns (bool) {
        return true;
    }
}

/// @dev THE F-6 COUNTER-EXAMPLE. Payable at the 30,000-gas stipend and UNPAYABLE
///      at full gas, because its `receive()` refuses any budget above a
///      threshold. The shape the removed natspec sentence said cannot exist.
///      Not exotic: "revert unless I am being called in a way I recognise" is an
///      ordinary guard, and gas is one of the things a guard can look at.
contract GasCeilingHolder {
    uint256 public constant CEILING = 60_000;

    receive() external payable {
        if (gasleft() > CEILING) revert("refuses full gas");
    }
}

/// @dev Re-enters ONE named function from inside its payout callback and records
///      the raw revert data, so a test can assert WHICH guard rejected it rather
///      than merely that something did.
contract SelectorCapturingReenterer {
    address public tracker;
    bool public down = true;
    bytes public lastRevert;
    bool public reentryReverted;

    function arm(address t) external {
        tracker = t;
    }

    function setDown(bool v) external {
        down = v;
    }

    bytes internal _payload;

    function setPayload(bytes calldata p) external {
        _payload = p;
    }

    receive() external payable {
        if (down) revert("down");
        if (tracker == address(0) || _payload.length == 0) return;
        (bool ok, bytes memory ret) = tracker.call(_payload);
        reentryReverted = !ok;
        lastRevert = ret;
    }
}

// ------------------------------------------------------------------- tests --

/// REMEDIATION of the independent adversarial audit of `f7af48e`
/// (contracts-ark/AUDIT_STRANDED_SINCE_FIX.md). Three findings are answered
/// here; the rest are answered in source comments or in the report.
///
///   F-2  the {ArgusDividendTracker-StrandedCleared} event and its three reason
///        codes - the change's only off-chain-visible artefact - had ZERO test
///        coverage, and a mutant that SWAPS the reason codes survived all 419
///        tests.
///   F-5  five sibling mutants in the two classes the fix report calls
///        "load-bearing" survived all 419 tests. Four of them are killed here;
///        the fifth (a reason swap) is killed by the F-2 group.
///   F-6  "anything payable at 30k is payable at full gas" was a false
///        universal. The counter-example is constructed and run.
///
/// Every test here was shown RED against a deliberately wrong version of the
/// source before it was banked; the mutants and their transcripts are in
/// contracts-ark/STRANDED_SINCE_REMEDIATION.md.
contract ArgusStrandedSinceRemediationTest is Test {
    ArgusDividendTracker internal tracker;
    ShareCallerRem internal token;

    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);

    event StrandedCleared(address indexed user, uint8 reason);

    function setUp() public {
        token = new ShareCallerRem();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(new ArgusDividendTracker()))));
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

    function _stamp(address holder) internal returns (uint64 stampedAt) {
        tracker.reclaimStranded(holder);
        stampedAt = tracker.strandedSince(holder);
        assertTrue(stampedAt != 0, "premise: the marker was not stamped");
    }

    /*//////////////////////////////////////////////////////////////////////
        F-2.  THE EVENT AND ITS REASON CODES.

        The reason is emitted rather than inferred because the three carry
        DIFFERENT evidence: 1 says the holder RECEIVED at its own address, 2
        says only that it CALLED - which is compatible with never being able to
        receive - and 3 says the balance is gone. An indexer that treats them
        alike repeats this contract's own mistake, and until these tests existed
        nothing anywhere asserted which one any site emits.
    //////////////////////////////////////////////////////////////////////*/

    function test_f2_theThreeReasonCodesArePinnedAndDistinct() public view {
        assertEq(tracker.CLEAR_PAID_OWN_ADDRESS(), 1, "reason 1 moved");
        assertEq(tracker.CLEAR_CALLER_COULD_CALL(), 2, "reason 2 moved");
        assertEq(tracker.CLEAR_REDISTRIBUTED(), 3, "reason 3 moved");
        assertTrue(
            tracker.CLEAR_PAID_OWN_ADDRESS() != tracker.CLEAR_CALLER_COULD_CALL()
                && tracker.CLEAR_CALLER_COULD_CALL() != tracker.CLEAR_REDISTRIBUTED()
                && tracker.CLEAR_PAID_OWN_ADDRESS() != tracker.CLEAR_REDISTRIBUTED(),
            "two reason codes collided"
        );
    }

    /// {claim}: a full-gas payout to the holder's own address landed.
    function test_f2_claimEmitsPaidOwnAddress() public {
        GasHungryRem v = new GasHungryRem();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(v));
        v.setDown(false);

        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(v), 1);
        tracker.claim(address(v));
    }

    /// {claimTo}: the holder CALLED. It says nothing about receiving - this
    /// fixture can never receive at its own address - which is the whole reason
    /// this site does not emit reason 1.
    function test_f2_claimToEmitsCallerCouldCall() public {
        TogglerRem v = new TogglerRem();
        SinkRem dest = new SinkRem();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(v));

        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(v), 2);
        v.pullTo(address(tracker), address(dest));
    }

    /// {_withdrawFor}, reached through all three of its entrypoints. This is the
    /// only path that runs unattended, so it is the one an indexer sees most.
    function test_f2_everyWithdrawEntrypointEmitsPaidOwnAddress() public {
        address[] memory one = new address[](1);

        TogglerRem a = new TogglerRem();
        _share(address(a), 100e18);
        _deposit(200 ether);
        _stamp(address(a));
        a.setDown(false);
        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(a), 1);
        a.withdrawSelf(address(tracker));

        TogglerRem b = new TogglerRem();
        _share(address(b), 100e18);
        _deposit(200 ether);
        _stamp(address(b));
        b.setDown(false);
        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(b), 1);
        tracker.withdrawDividendsFor(address(b));

        TogglerRem c = new TogglerRem();
        _share(address(c), 100e18);
        _deposit(200 ether);
        _stamp(address(c));
        c.setDown(false);
        one[0] = address(c);
        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(c), 1);
        tracker.distributeDividend(one);
    }

    /// {reclaimStranded}, PAYOUT branch: reason 1. The site that was the only
    /// clear in the contract before the fix.
    function test_f2_theReclaimPayoutBranchEmitsPaidOwnAddress() public {
        GasHungryRem v = new GasHungryRem();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(v));
        v.setDown(false);

        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(v), 1);
        tracker.reclaimStranded(address(v));
    }

    /// {reclaimStranded}, FOLD branch: reason 3. The balance is gone; this is
    /// NOT evidence the holder became payable, and an indexer that read it as
    /// reason 1 would mark a permanently deaf contract healthy.
    function test_f2_theFoldEmitsRedistributed() public {
        DeafRem d = new DeafRem();
        _share(address(d), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(d));
        vm.warp(block.timestamp + 31 days);

        vm.expectEmit(true, false, false, true, address(tracker));
        emit StrandedCleared(address(d), 3);
        tracker.reclaimStranded(address(d));
    }

    /// THE READ-BEFORE-WRITE HALF: a holder that never had a marker produces no
    /// event at all. Without this, an implementation that emitted
    /// unconditionally would satisfy every test above and flood an indexer with
    /// one `StrandedCleared` per holder per batch.
    function test_f2_noEventIsEmittedForAHolderThatHadNoMarker() public {
        TogglerRem v = new TogglerRem();
        v.setDown(false);
        _share(address(v), 100e18);
        _deposit(200 ether);
        assertEq(tracker.strandedSince(address(v)), 0, "premise: no marker");

        vm.recordLogs();
        v.withdrawSelf(address(tracker));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 topic = keccak256("StrandedCleared(address,uint8)");
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].topics[0] != topic, "StrandedCleared was emitted for an unmarked holder");
        }
    }

    /*//////////////////////////////////////////////////////////////////////
        F-5.  THE FOUR SURVIVING SIBLING MUTANTS.

        The fix report calls M2 (a cross-address `claimTo` clear) and M5 (a
        dropped `nonReentrant`) "the load-bearing ones" because each is caught by
        exactly one test. That is true of those two MUTANTS and was false of
        their CLASSES: two sibling cross-address clears and two sibling dropped
        guards survived all 419 tests.
    //////////////////////////////////////////////////////////////////////*/

    /// A-M3. {claim} takes the holder as a PARAMETER, so `msg.sender` and the
    /// cleared address are different addresses and nothing stopped a clear
    /// landing on the caller. A keeper with its own live marker must not have it
    /// cleared by paying somebody else.
    function test_f5_claimClearsOnlyTheHolderNotTheCaller() public {
        GasHungryRem victim = new GasHungryRem();
        TogglerRem keeper = new TogglerRem();
        _share(address(victim), 100e18);
        _share(address(keeper), 100e18);
        _deposit(200 ether);

        _stamp(address(victim));
        uint64 keeperMark = _stamp(address(keeper));
        victim.setDown(false);

        vm.prank(address(keeper));
        tracker.claim(address(victim));

        assertEq(tracker.strandedSince(address(victim)), 0, "premise: the holder's marker did not clear");
        assertEq(tracker.strandedSince(address(keeper)), keeperMark, "claim cleared the CALLER's marker");
    }

    /// A-M4. The same seam in {_withdrawFor}, reached through the permissionless
    /// batch - the path a stranger drives, which is where it matters most.
    function test_f5_theBatchClearsOnlyTheHolderNotTheCaller() public {
        TogglerRem victim = new TogglerRem();
        TogglerRem keeper = new TogglerRem();
        _share(address(victim), 100e18);
        _share(address(keeper), 100e18);
        _deposit(200 ether);

        _stamp(address(victim));
        uint64 keeperMark = _stamp(address(keeper));
        victim.setDown(false);

        address[] memory batch = new address[](1);
        batch[0] = address(victim);
        vm.prank(address(keeper));
        tracker.distributeDividend(batch);

        assertEq(tracker.strandedSince(address(victim)), 0, "premise: the holder's marker did not clear");
        assertEq(tracker.strandedSince(address(keeper)), keeperMark, "the batch cleared the CALLER's marker");
    }

    /// A-M6, and it is here because VERIFY_STRANDED_SINCE.md V-2 refuted the
    /// claim that killing A-M3 and A-M4 closed this CLASS. It did not. The FOLD
    /// branch of {reclaimStranded} clears too - `_clearStranded(user,
    /// CLEAR_REDISTRIBUTED)` - it is the THIRD cross-address site, and the
    /// verification's sixth mutant (`_clearStranded(msg.sender,
    /// CLEAR_REDISTRIBUTED)` beside it) survived all 455 tests. Two of the three
    /// sites were covered and the third was not, which is what "the class is
    /// closed" is supposed to mean and did not.
    ///
    /// The caller's marker matters MORE here than at the other two sites, not
    /// less. The fold is the branch that consumes a whole {STRANDED_GRACE}
    /// window, so a keeper whose own marker is silently reset can never reach
    /// its own fold - and it is reset by driving a fold against an address that
    /// has already twice proven unpayable, which anyone may do, permissionlessly,
    /// as often as there are stranded holders.
    function test_f5_theFoldClearsOnlyTheHolderNotTheCaller() public {
        DeafRem victim = new DeafRem();
        TogglerRem keeper = new TogglerRem();
        _share(address(victim), 100e18);
        _share(address(keeper), 100e18);
        _deposit(200 ether);

        _stamp(address(victim));
        uint64 keeperMark = _stamp(address(keeper));
        vm.warp(block.timestamp + 31 days);

        vm.prank(address(keeper));
        (, uint256 redistributedNative18) = tracker.reclaimStranded(address(victim));

        assertGt(redistributedNative18, 0, "premise: the fold branch was not reached");
        assertEq(tracker.strandedSince(address(victim)), 0, "premise: the fold did not clear the holder's marker");
        assertEq(tracker.strandedSince(address(keeper)), keeperMark, "the fold cleared the CALLER's marker");
    }

    /// A-M7, and it closes the class by EXHAUSTION rather than by sampling,
    /// which is the only honest way to say a class is closed. `_clearStranded`
    /// has exactly FIVE call sites - {claim}, {claimTo}, both branches of
    /// {reclaimStranded}, and {_withdrawFor} - and that count is itself asserted,
    /// in `test_fix_docstring_everyValueBearingCallSiteAlsoClears`. Four of the
    /// five now have a cross-address test above, or - for {claimTo}, whose clear
    /// is aimed at `msg.sender` by design - in
    /// `test_hazard41_claimToDoesNotTouchTheDestinationsMarker` in
    /// ArgusStrandedSinceFix.t.sol. This is the fifth: the
    /// SUCCESSFUL-PAYOUT branch of {reclaimStranded}, reached when a holder that
    /// was marked has since become payable and a stranger probes it.
    ///
    /// Its sibling mutant survived 456 tests until this existed. The remediation
    /// said killing five mutants made the original sentence "true of the
    /// classes"; five mutants is a sample. Five SITES is the class.
    function test_f5_theSuccessfulProbeClearsOnlyTheHolderNotTheCaller() public {
        TogglerRem victim = new TogglerRem();
        TogglerRem keeper = new TogglerRem();
        _share(address(victim), 100e18);
        _share(address(keeper), 100e18);
        _deposit(200 ether);

        _stamp(address(victim));
        uint64 keeperMark = _stamp(address(keeper));
        victim.setDown(false);

        vm.prank(address(keeper));
        (uint256 paidNative18,) = tracker.reclaimStranded(address(victim));

        assertGt(paidNative18, 0, "premise: the successful-payout branch was not reached");
        assertEq(tracker.strandedSince(address(victim)), 0, "premise: the probe did not clear the holder's marker");
        assertEq(
            tracker.strandedSince(address(keeper)), keeperMark, "the successful probe cleared the CALLER's marker"
        );
    }

    /// @dev Re-enter `data` from inside a full-gas {claim} payout and return the
    ///      selector the re-entry reverted with.
    function _reentryRevertSelector(bytes memory data) internal returns (bytes4) {
        SelectorCapturingReenterer r = new SelectorCapturingReenterer();
        r.arm(address(tracker));
        r.setPayload(data);
        _share(address(r), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(r));
        r.setDown(false);

        tracker.claim(address(r));

        assertTrue(r.reentryReverted(), "premise: the re-entry did not revert at all");
        bytes memory ret = r.lastRevert();
        assertGe(ret.length, 4, "premise: the re-entry reverted with no selector");
        return bytes4(ret[0]) | (bytes4(ret[1]) >> 8) | (bytes4(ret[2]) >> 16) | (bytes4(ret[3]) >> 24);
    }

    /// A-M5. `test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback`
    /// counts REJECTIONS, and {claimTo} re-entered from a payout callback
    /// reverts `NothingToClaim` whether or not the guard is there - `pending` is
    /// zeroed before the send - so it reads as rejected either way and the
    /// dropped guard survives. Assert WHICH error rejected it, not that one did.
    function test_f5_claimToIsRejectedByTheGuardItselfNotByAnEmptyBalance() public {
        bytes4 sel = _reentryRevertSelector(abi.encodeWithSignature("claimTo(address)", address(0xDEAD)));
        assertEq(
            sel,
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
            "claimTo's re-entry was refused by something other than the reentrancy guard"
        );
    }

    /// A-M8. Same for {reclaimStranded}, which also reverts `NothingToClaim`
    /// with or without its guard.
    function test_f5_reclaimStrandedIsRejectedByTheGuardItselfNotByAnEmptyBalance() public {
        bytes4 sel = _reentryRevertSelector(abi.encodeWithSignature("reclaimStranded(address)", address(this)));
        assertEq(
            sel,
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector,
            "reclaimStranded's re-entry was refused by something other than the reentrancy guard"
        );
    }

    /*//////////////////////////////////////////////////////////////////////
        F-6.  THE FALSE UNIVERSAL.
    //////////////////////////////////////////////////////////////////////*/

    /// The source comment at {_withdrawFor}'s clear used to justify itself with
    /// "anything payable at 30k is payable at full gas", making the stipend
    /// payout STRICTLY STRONGER evidence than the full-gas probe. It is not a
    /// universal: a `receive()` that reverts above a gas threshold is payable at
    /// the stipend and unpayable at full gas, so for THIS holder the stipend is
    /// strictly WEAKER evidence. The clear is still correct, on the narrower
    /// ground now written at the site: the marker asserts unreachability by ANY
    /// route, and a route worked.
    function test_f6_aHolderPayableAtTheStipendCanBeUnpayableAtFullGas() public {
        GasCeilingHolder h = new GasCeilingHolder();
        _share(address(h), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // Full gas fails -> this is how the marker is set in the first place.
        uint64 stamped = _stamp(address(h));
        assertTrue(stamped != 0, "premise: the full-gas probe should have failed");

        // The 30,000-gas stipend succeeds, and clears.
        uint256 before = address(h).balance;
        address[] memory batch = new address[](1);
        batch[0] = address(h);
        (uint256 paid,) = tracker.distributeDividend(batch);
        assertGt(paid, 0, "premise: the stipend payout did not land");
        assertGt(address(h).balance, before, "premise: the recipient balance did not move");
        assertEq(tracker.strandedSince(address(h)), 0, "the stipend payout did not clear the marker");

        // ...and the holder is STILL unpayable at full gas. The direction the
        // deleted sentence asserted does not hold for it.
        _deposit(200 ether);
        vm.expectRevert(ArgusDividendTracker.PayoutFailed.selector);
        tracker.claim(address(h));
    }
}
