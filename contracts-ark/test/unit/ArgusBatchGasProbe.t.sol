// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

/// @dev Down, then up, and cheap enough for the 30,000-gas stipend once up.
contract MarkedHolder {
    bool public down = true;

    function setDown(bool v) external {
        down = v;
    }

    receive() external payable {
        if (down) revert("down");
    }
}

contract ShareCaller3 {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;
    function pushShare(address t, address u, uint256 b) external {
        IArgusDividendTracker(t).setShare(u, b);
    }
}

/// MEASUREMENT SUPPORT. Turns {ArgusDividendTracker-MAX_BATCH}'s "~85k gas per
/// holder, ~17M for 200" from a source comment into a number, so that the cost
/// of adding a `strandedSince` read to {_withdrawFor} can be stated as a share
/// of something measured rather than of something quoted.
///
/// UPDATED when that read actually landed. It no longer PROJECTS the cost from
/// the EIP-2929 cold-`SLOAD` price; it MEASURES the batch with the check in it
/// and compares against the pre-fix figure, which is pinned below. The
/// projection was 6.6% low, which is worth knowing about every other
/// hand-computed gas argument in this repo: an internal call is not free, and
/// arithmetic over opcode prices systematically under-counts it.
contract ArgusBatchGasProbeTest is Test {
    /// @notice `distributeDividend(200)` over cold holders, measured on the
    ///         source at commit `f4fa945` - before the `strandedSince` fix.
    /// @dev Reproduce by checking out that commit and running this test. The
    ///      figure is stable: it was read identically in the measurement run of
    ///      2026-09-05 and again immediately before the fix landed.
    uint256 internal constant PRE_FIX_BATCH_200_GAS = 16_156_573;

    ArgusDividendTracker internal tracker;
    ShareCaller3 internal token;
    address internal processor = address(0xBEEF);

    function setUp() public {
        token = new ShareCaller3();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(new ArgusDividendTracker()))));
        tracker.initialize(address(token), processor, 0);
    }

    function test_measure_fullBatchOf200ColdHolders() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            users[i] = address(uint160(0x100000 + i));
            token.pushShare(address(tracker), users[i], 1_000_000e18);
        }
        vm.deal(processor, 200 ether);
        vm.prank(processor);
        tracker.deposit{value: 200 ether}();

        uint256 g = gasleft();
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();

        emit log_named_uint("MEASURED distributeDividend(200) gas", used);
        emit log_named_uint("  per holder", used / 200);
        emit log_named_uint("  paid wei", paid);
        emit log_named_uint("  skipped", skipped);
        assertEq(skipped, 0, "premise: every holder was paid");

        // THE FIX'S COST, measured rather than projected.
        emit log_named_uint("PRE-FIX distributeDividend(200) gas", PRE_FIX_BATCH_200_GAS);
        uint256 delta = used - PRE_FIX_BATCH_200_GAS;
        emit log_named_uint("  DELTA total", delta);
        emit log_named_uint("  DELTA per holder", delta / 200);
        emit log_named_uint("  pct increase x1000", (delta * 100000) / PRE_FIX_BATCH_200_GAS);
        // For contrast: the pure EIP-2929 arithmetic, which is what the old
        // `strandedSince` dev note's objection was going to be answered with.
        emit log_named_uint("  ARITHMETIC-ONLY estimate (200 cold SLOADs)", 200 * 2100);
        emit log_named_uint("  share of a 30M block, x1000", (used * 100000) / 30_000_000);

        assertGt(delta, 0, "the marker check is not being paid for - is it there?");
        // A band, not a point: solc's layout of the internal call can move a few
        // gas between compiler patch versions, and a test that pins an exact
        // number is a test that gets deleted the first time it is inconvenient.
        // The band is tight enough to catch the thing that matters - a clear
        // that costs an SSTORE per holder rather than an SLOAD, which would be
        // 20,000 x 200 and blow straight through it.
        assertLt(delta, 600_000, "the marker check costs far more than a cold read per holder");
        assertLt(used, 30_000_000, "a full batch no longer fits in an Arc block");
    }

    /// The cost when the marker is actually SET, which is the only case that
    /// pays an `SSTORE` and an event. Measured separately because the population
    /// is bounded and tiny: a marker can only exist on a CONTRACT that has
    /// already failed a full-gas probe ({reclaimStranded} reverts `NotAContract`
    /// on an EOA), so a batch of 200 marked holders is not a state the chain can
    /// be in, and quoting the SSTORE price times 200 would be scaremongering.
    function test_measure_theClearItselfOnAMarkedHolder() public {
        MarkedHolder h = new MarkedHolder();
        token.pushShare(address(tracker), address(h), 1_000_000e18);
        token.pushShare(address(tracker), address(0xA11CE), 1_000_000e18);
        vm.deal(processor, 200 ether);
        vm.prank(processor);
        tracker.deposit{value: 200 ether}();

        tracker.reclaimStranded(address(h)); // fails, stamps
        assertTrue(tracker.strandedSince(address(h)) != 0, "premise: not stamped");
        h.setDown(false);

        address[] memory one = new address[](1);
        one[0] = address(h);
        uint256 g = gasleft();
        tracker.distributeDividend(one);
        uint256 used = g - gasleft();

        assertEq(tracker.strandedSince(address(h)), 0, "premise: the marker did not clear");

        // CONTROL: the identical holder, identical share, identical amount, with
        // no marker. Without this the number above compares to nothing.
        MarkedHolder c = new MarkedHolder();
        c.setDown(false);
        token.pushShare(address(tracker), address(c), 1_000_000e18);
        vm.deal(processor, 200 ether);
        vm.prank(processor);
        tracker.deposit{value: 200 ether}();
        assertEq(tracker.strandedSince(address(c)), 0, "premise: the control must NOT have a marker");

        address[] memory two = new address[](1);
        two[0] = address(c);
        uint256 g2 = gasleft();
        tracker.distributeDividend(two);
        uint256 usedControl = g2 - gasleft();

        emit log_named_uint("MEASURED distributeDividend(1), MARKED holder", used);
        emit log_named_uint("MEASURED distributeDividend(1), UNMARKED control", usedControl);
        // ASSERT BEFORE SUBTRACTING. This line used to sit after the `used -
        // usedControl` below, so a mutant that DELETED the `StrandedCleared`
        // emit made the marked case cheaper than its control and this test died
        // on `panic: arithmetic underflow` - which an independent audit
        // correctly recorded as the only thing killing that mutant, and killing
        // it for a reason unrelated to what the test is named for. The event is
        // now asserted by name in ArgusStrandedSinceRemediation.t.sol; this line
        // is here so that if it ever becomes the killer again it says why.
        assertGt(used, usedControl, "clearing a live marker was free - is the clear reached?");
        emit log_named_uint("  cost of the clear itself (SSTORE + event)", used - usedControl);
    }
}
