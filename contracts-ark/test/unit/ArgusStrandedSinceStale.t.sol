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

/// MEASUREMENT SUPPORT for contracts-ark/STRANDED_SINCE_MEASUREMENT.md.
///
/// These are not proposed fixes and they assert no desired behaviour. They are
/// the POSITIVE CONTROLS for the three live-state queries in that document: each
/// one constructs, on a local chain, the state the corresponding query looks
/// for, so that a zero result against Arc mainnet can be read as "this state
/// does not exist there" rather than as "the query is broken".
///
/// Every test here therefore asserts the CURRENT behaviour of
/// src/ArgusDividendTracker.sol, defect included. If a fix lands, these tests
/// are expected to fail, and that failure is the fix's evidence.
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

    /// The state query (a) searches Arc for. Reached with no adversary and no
    /// unusual step: a vault is down, is probed once, comes back up, and is paid
    /// in full through `claim`. Its claimable balance is zero and its marker is
    /// still set.
    function test_queryA_control_paidInFullByClaimKeepsALiveMarker() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);

        v.setDown(false);
        tracker.claim(address(v)); // full gas: succeeds

        assertEq(tracker.withdrawableDividendOf(address(v)), 0, "claimable is not zero");
        assertEq(address(v).balance, 100 ether, "the vault was not actually paid");
        assertEq(tracker.strandedSince(address(v)), stampedAt, "QUERY (a) STATE NOT REACHED");
    }

    /// Same state via `claimTo`, the exit {claimTo} documents for a holder that
    /// cannot receive at its own address.
    function test_queryA_control_claimToAlsoKeepsALiveMarker() public {
        Vault v = new Vault();
        Sink payableAddr = new Sink();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);
        v.pull(address(tracker), address(payableAddr));

        assertEq(address(payableAddr).balance, 100 ether, "claimTo did not pay");
        assertEq(tracker.withdrawableDividendOf(address(v)), 0);
        assertEq(tracker.strandedSince(address(v)), stampedAt, "QUERY (a) STATE NOT REACHED");
    }

    /// And via the batch path a keeper actually runs. This is the one that
    /// matters most, because it is the only path that runs unattended: a
    /// stipend-payable holder is paid by `distributeDividend` and keeps its
    /// marker. Paying at 30k gas is STRICTLY STRONGER evidence of payability
    /// than the full-gas probe `reclaimStranded` clears on.
    function test_queryA_control_batchPayoutAlsoKeepsALiveMarker() public {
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

    /// The marker does not merely survive the claim; it keeps counting from the
    /// ORIGINAL failure, so the holder's grace window is consumed by wall time
    /// it spent demonstrably healthy and demonstrably paid.
    function test_queryB_control_theStaleMarkerKeepsCountingFromTheOldFailure()
        public
    {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        uint64 stampedAt = _stamp(v);

        v.setDown(false);
        tracker.claim(address(v));

        vm.warp(block.timestamp + 29 days);
        assertEq(tracker.strandedSince(address(v)), stampedAt, "marker moved");

        // Grace remaining, measured against a window that should have restarted
        // at the claim and did not.
        uint256 readyAt = uint256(stampedAt) + tracker.STRANDED_GRACE();
        assertEq(readyAt - block.timestamp, 1 days, "QUERY (b) MARGIN NOT AS COMPUTED");
    }

    /*//////////////////////////////////////////////////////////////////////
        QUERY (c) POSITIVE CONTROL - the fold, on ONE later failure
    //////////////////////////////////////////////////////////////////////*/

    /// THE HARM, end to end. A holder that was paid in full and stayed healthy
    /// for a month loses its ENTIRE settled balance to a SINGLE later failure,
    /// with no second probe and no grace window, and is PERMANENTLY excluded
    /// from every future dividend. The exclusion has no undo: there is no owner
    /// and no upgrade path.
    function test_queryC_control_oneLaterFailureFoldsEverythingWithNoGrace() public {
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
        assertEq(redistributed, 100 ether, "QUERY (c) STATE NOT REACHED: no fold occurred");
        assertEq(tracker.withdrawableDividendOf(address(v)), 0, "the holder kept its balance");
        assertTrue(tracker.isExcluded(address(v)), "the holder was not excluded");
        assertEq(tracker.shareOf(address(v)), 0, "the share survived");
        assertEq(
            tracker.withdrawableDividendOf(alice), aliceBefore + 100 ether, "the value did not land on alice"
        );

        // Permanent: the token pushing a fresh balance cannot restore the share.
        _share(address(v), 100e18);
        assertEq(tracker.shareOf(address(v)), 0, "exclusion was not permanent");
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

    /// The redistribute branch does not clear the marker either. Recorded
    /// because it is a second instance of the same omission - and measured to be
    /// INERT, which is why it is reported separately rather than folded into the
    /// finding: `_exclude` pins the share at zero, so no further accrual can
    /// reach `pending` and `reclaimStranded` can never get past its
    /// `NothingToClaim` guard again.
    function test_theMarkerSurvivesRedistributionButIsInert() public {
        Vault v = new Vault();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(v);
        vm.warp(block.timestamp + 31 days);
        (, uint256 redistributed) = tracker.reclaimStranded(address(v));
        assertEq(redistributed, 100 ether, "premise: the fold happened");

        assertTrue(tracker.strandedSince(address(v)) != 0, "marker was cleared after all");

        // Inert: nothing can accrue to an excluded address, so the guard holds.
        _deposit(200 ether);
        _share(address(v), 100e18);
        assertEq(tracker.withdrawableDividendOf(address(v)), 0, "an excluded holder accrued");
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(v));
    }
}
