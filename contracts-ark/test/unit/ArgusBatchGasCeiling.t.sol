// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

contract ShareCallerCeil {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function pushShare(address t, address u, uint256 b) external {
        IArgusDividendTracker(t).setShare(u, b);
    }
}

/// @dev Consumes the whole 30,000-gas stipend and still returns success. The
///      most expensive recipient {_withdrawFor} can have, and an ordinary shape:
///      any `receive()` that writes one slot and emits is already most of it.
contract StipendEater {
    uint256 public sink;

    receive() external payable {
        unchecked {
            while (gasleft() > 6_000) sink += 1;
        }
    }
}

/// WHAT A FULL BATCH ACTUALLY COSTS, AND WHERE THE 30M BLOCK LIMIT IS.
///
/// {ArgusBatchGasProbeTest} measures 200 COLD, CODE-LESS EOAs. That is the
/// CHEAPEST recipient `distributeDividend` can have: an EOA consumes none of the
/// 30,000-gas stipend, and Foundry runs a whole test body in ONE transaction
/// context, so the shares that probe's set-up loop wrote are still WARM when it
/// measures. Both effects push the same way, and an independent audit of the
/// `strandedSince` fix showed the headline understates the reachable ceiling by
/// ~9%.
///
/// This file measures the ceiling instead. Every touched account and the tracker
/// itself are re-cooled with `vm.cool` immediately before each measurement,
/// which is the state a real transaction starts in.
///
/// NOTHING HERE IS A REGRESSION GATE ON A POINT VALUE. Gas numbers move with a
/// solc patch release; the assertions are bands, and the figures are printed so
/// the report can quote a measurement instead of an estimate.
contract ArgusBatchGasCeilingTest is Test {
    /// @notice `strandedSince` occupies slot 10. Asserted, not assumed, by
    ///         {test_ceiling_theMarkerSlotIsWhereThisFileThinksItIs} below,
    ///         because every marked measurement here writes it with `vm.store`.
    uint256 internal constant STRANDED_SINCE_SLOT = 10;

    uint256 internal constant ARC_BLOCK_GAS_LIMIT = 30_000_000;

    ArgusDividendTracker internal tracker;
    ShareCallerCeil internal token;
    address internal processor = address(0xBEEF);

    function setUp() public {
        token = new ShareCallerCeil();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(new ArgusDividendTracker()))));
        tracker.initialize(address(token), processor, 0);
    }

    function _deposit(uint256 amount) internal {
        vm.deal(processor, processor.balance + amount);
        vm.prank(processor);
        tracker.deposit{value: amount}();
    }

    function _mark(address u) internal {
        vm.store(
            address(tracker),
            keccak256(abi.encode(u, STRANDED_SINCE_SLOT)),
            bytes32(uint256(uint64(block.timestamp)))
        );
    }

    /// THE PREMISE OF EVERY `vm.store` IN THIS FILE. If the layout moves, the
    /// marked measurements below silently become unmarked ones and every
    /// "ceiling" number quietly collapses onto its own control.
    function test_ceiling_theMarkerSlotIsWhereThisFileThinksItIs() public {
        address u = address(0xC0FFEE);
        assertEq(tracker.strandedSince(u), 0, "premise: clean");
        _mark(u);
        assertEq(uint256(tracker.strandedSince(u)), block.timestamp, "slot 10 is not `strandedSince`");
    }

    function _report(string memory label, uint256 used, uint256 n) internal {
        emit log_named_uint(label, used);
        emit log_named_uint("  per holder", used / n);
        emit log_named_uint("  share of a 30M block, x1000", (used * 100_000) / ARC_BLOCK_GAS_LIMIT);
    }

    /// (a) The fix report's own shape - 200 cold EOAs - but with the set-up
    ///     loop's warmth removed. The gap between this and the report's figure
    ///     is measurement artefact, not contract cost.
    function test_ceiling_a_coldEoasRecooled() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            users[i] = address(uint160(0x100000 + i));
            token.pushShare(address(tracker), users[i], 1_000_000e18);
        }
        _deposit(200 ether);
        for (uint256 i; i < 200; ++i) vm.cool(users[i]);
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();
        assertEq(skipped, 0, "premise: everyone paid");
        _report("(a) 200 cold EOAs, re-cooled", used, 200);
        assertLt(used, ARC_BLOCK_GAS_LIMIT, "a full batch of the CHEAPEST recipient no longer fits a block");
    }

    /// (b) 200 contracts that each burn the whole stipend, no markers. The
    ///     control for (c).
    function test_ceiling_b_stipendEatersUnmarked() public {
        address[] memory users = _seedEaters(200);
        for (uint256 i; i < 200; ++i) vm.cool(users[i]);
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();
        assertEq(skipped, 0, "premise: everyone paid");
        _report("(b) 200 stipend-eating contracts, UNMARKED", used, 200);
    }

    /// (c) THE CEILING. The same 200, each carrying a live marker, so every one
    ///     of them pays the `SSTORE` and the `LOG2` the fix added.
    ///
    ///     The marker is written with `vm.store` rather than by a real
    ///     `reclaimStranded`, and that is the point: a real prior probe would
    ///     ALSO have pre-written `pending` and `_debtX128`, which makes the
    ///     later batch CHEAPER. Forcing the two costs to stack is what makes
    ///     this an upper bound rather than a typical case.
    function test_ceiling_c_stipendEatersMarked() public {
        address[] memory users = _seedEaters(200);
        for (uint256 i; i < 200; ++i) {
            _mark(users[i]);
            assertTrue(tracker.strandedSince(users[i]) != 0, "premise: marker written");
            vm.cool(users[i]);
        }
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();
        assertEq(skipped, 0, "premise: everyone paid");
        for (uint256 i; i < 200; ++i) assertEq(tracker.strandedSince(users[i]), 0, "premise: every marker cleared");
        _report("(c) 200 stipend-eating contracts, MARKED  <-- CEILING", used, 200);
        assertLt(used, ARC_BLOCK_GAS_LIMIT, "the reachable worst case no longer fits an Arc block");
    }

    function _seedEaters(uint256 n) internal returns (address[] memory users) {
        users = new address[](n);
        for (uint256 i; i < n; ++i) {
            users[i] = address(new StipendEater());
            token.pushShare(address(tracker), users[i], 1_000_000e18);
        }
        _deposit(n * 2 ether);
    }

    /// (d) WHAT THE CLEAR COSTS IN PRODUCTION.
    ///     {ArgusBatchGasProbeTest-test_measure_theClearItselfOnAMarkedHolder}
    ///     stamps the marker and clears it in the SAME Foundry transaction. The
    ///     slot is then EIP-2200 *dirty*, and writing it back to its
    ///     transaction-original value of zero is priced at ~100 gas. In
    ///     production the stamp and the clear are ALWAYS in different
    ///     transactions, so the slot is clean, cold and non-zero. That is the
    ///     only shape measured here. The same-transaction figure is NOT
    ///     re-derived: the existing probe already produces it (36,428 marked vs
    ///     35,638 control = 790), and a second attempt at it inside one test
    ///     body cannot be made fair - whichever measurement runs first leaves
    ///     the tracker's own slots warm for the other.
    function test_ceiling_d_theClearOnACleanColdSlot() public {
        // WARM-UP FIRST, AND THIS IS NOT OPTIONAL. Without it the MARKED
        // measurement runs before any payout has ever happened, so it pays every
        // one-time zero -> non-zero write in the contract (`totalPaidNative18`
        // and friends, 20,000 gas each) and the control - running second - does
        // not. Measured: that mistake reports the clear at 55,840 gas instead of
        // ~4,500, a 12x overstatement, and it looks exactly like a real result.
        // It is the same class of artefact as the dirty-slot one this test
        // exists to correct, pointing the other way.
        {
            StipendEater w = new StipendEater();
            token.pushShare(address(tracker), address(w), 1_000_000e18);
            token.pushShare(address(tracker), address(0xA11CE), 1_000_000e18);
            _deposit(200 ether);
            address[] memory b = new address[](1);
            b[0] = address(w);
            tracker.distributeDividend(b);
        }

        // Clean, cold, non-zero marker slot.
        StipendEater m = new StipendEater();
        token.pushShare(address(tracker), address(m), 1_000_000e18);
        _deposit(200 ether);
        _mark(address(m));
        vm.cool(address(m));
        vm.cool(address(tracker));
        address[] memory one = new address[](1);
        one[0] = address(m);
        uint256 g1 = gasleft();
        tracker.distributeDividend(one);
        uint256 marked = g1 - gasleft();
        assertEq(tracker.strandedSince(address(m)), 0, "premise: the marker did not clear");

        // The identical holder shape with no marker.
        StipendEater c = new StipendEater();
        token.pushShare(address(tracker), address(c), 1_000_000e18);
        _deposit(200 ether);
        assertEq(tracker.strandedSince(address(c)), 0, "premise: the control must NOT have a marker");
        vm.cool(address(c));
        vm.cool(address(tracker));
        address[] memory two = new address[](1);
        two[0] = address(c);
        uint256 g2 = gasleft();
        tracker.distributeDividend(two);
        uint256 unmarked = g2 - gasleft();

        emit log_named_uint("(d) clean cold slot, MARKED", marked);
        emit log_named_uint("(d) clean cold slot, UNMARKED control", unmarked);
        assertGt(marked, unmarked, "clearing a live marker was free - is the clear reached?");
        uint256 delta = marked - unmarked;
        emit log_named_uint("(d) COST OF THE CLEAR, production shape", delta);

        // A BAND ON THE INSTRUMENT, not on the contract. One warm non-zero ->
        // zero `SSTORE` plus a two-topic `LOG2` is a few thousand gas. A figure
        // outside this band means the two measurements are no longer starting
        // from the same state - which is the failure mode this whole test is
        // about - and it should fail rather than print.
        //
        // THE FLOOR WAS 2,000 AND IT WAS TOOLCHAIN-DEPENDENT, which is the one
        // thing an instrument check must not be. This file's own header, and
        // VERIFY_STRANDED_SINCE.md:349, already say why: it is a `gasleft()`
        // delta that does not model refunds. Refunds are exactly what moves
        // here - the clear's `SSTORE` goes non-zero to zero and earns one -
        // and how much of that shows up in `gasleft()` is a property of the
        // revm build, not of this contract.
        //
        // Measured on the same commit and the same pinned solc 0.8.24:
        //
        //   forge (author's)  MARKED 86,892  UNMARKED 82,351  delta 4,541
        //   forge 1.5.1       MARKED 75,692  UNMARKED 73,951  delta 1,741
        //
        // Every absolute figure moved, so the floor was never measuring
        // comparability; it was measuring which forge ran it, and on 1.5.1 it
        // failed a suite whose subject was fine.
        //
        // 500 keeps the check doing its actual job. The failure it exists to
        // catch is a control that started from a DIFFERENT state - a warm slot
        // against a cold one, an account that already existed against one being
        // created - and those are worth thousands to tens of thousands of gas,
        // not hundreds. A delta under 500 cannot be a cleared storage slot plus
        // a two-topic log under any accounting.
        //
        // The assertion above this one is the substantive check and needs no
        // band at all: if the clear were not reached, `marked` and `unmarked`
        // would be equal.
        assertGt(delta, 500, "the clear measured implausibly cheap - are the two runs comparable?");
        assertLt(delta, 12_000, "the clear measured implausibly dear - the control is not warmed the same way");
    }

    /// (e) THE CLIFF. Where a batch stops fitting a 30M Arc block.
    ///
    ///     INERT ON THE SHIPPED SOURCE, BY CONSTRUCTION, AND THIS ASSERTS THAT
    ///     RATHER THAN SILENTLY RETURNING: `MAX_BATCH` is 200, so
    ///     `distributeDividend` reverts `BatchTooLarge` long before the cliff and
    ///     the state below cannot be reached by any route. The number exists so
    ///     that the margin `MAX_BATCH` buys is a measurement rather than a
    ///     recollection; it is measured by transiently raising `MAX_BATCH`, and
    ///     the transcript is in contracts-ark/STRANDED_SINCE_REMEDIATION.md.
    function test_ceiling_e_theBlockFitCliff() public {
        if (tracker.MAX_BATCH() <= 200) {
            assertEq(tracker.MAX_BATCH(), 200, "MAX_BATCH moved; re-read the cliff before trusting the docs");
            address[] memory tooMany = new address[](201);
            vm.expectRevert(ArgusDividendTracker.BatchTooLarge.selector);
            tracker.distributeDividend(tooMany);
            return;
        }
        uint256 lastFit;
        uint256 firstOverflow;
        for (uint256 n = 300; n <= 600; n += 5) {
            uint256 snap = vm.snapshotState();
            address[] memory users = new address[](n);
            for (uint256 i; i < n; ++i) {
                users[i] = address(uint160(0x800000 + i));
                token.pushShare(address(tracker), users[i], 1_000_000e18);
            }
            _deposit(n * 1 ether);
            for (uint256 i; i < n; ++i) vm.cool(users[i]);
            vm.cool(address(tracker));
            uint256 g = gasleft();
            (, uint256 skipped) = tracker.distributeDividend(users);
            uint256 used = g - gasleft();
            assertEq(skipped, 0, "premise: everyone paid");
            if (used <= ARC_BLOCK_GAS_LIMIT) lastFit = n;
            else if (firstOverflow == 0) {
                firstOverflow = n;
                emit log_named_uint("  first overflowing gas", used);
            }
            vm.revertToState(snap);
            if (firstOverflow != 0) break;
        }
        emit log_named_uint("(e) TYPICAL: largest batch that fits 30M", lastFit);
        emit log_named_uint("(e) TYPICAL: first that does not", firstOverflow);
    }

    /// (f) The same cliff at the reachable worst case: contract recipients that
    ///     burn the whole stipend, each carrying a live marker.
    function test_ceiling_f_theBlockFitCliffWorstCase() public {
        if (tracker.MAX_BATCH() <= 200) {
            assertEq(tracker.MAX_BATCH(), 200, "MAX_BATCH moved; re-read the cliff before trusting the docs");
            return;
        }
        uint256 lastFit;
        uint256 firstOverflow;
        for (uint256 n = 300; n <= 600; n += 5) {
            uint256 snap = vm.snapshotState();
            address[] memory users = _seedEaters(n);
            for (uint256 i; i < n; ++i) {
                _mark(users[i]);
                vm.cool(users[i]);
            }
            vm.cool(address(tracker));
            uint256 g = gasleft();
            (, uint256 skipped) = tracker.distributeDividend(users);
            uint256 used = g - gasleft();
            assertEq(skipped, 0, "premise: everyone paid");
            if (used <= ARC_BLOCK_GAS_LIMIT) lastFit = n;
            else if (firstOverflow == 0) {
                firstOverflow = n;
                emit log_named_uint("  first overflowing gas", used);
            }
            vm.revertToState(snap);
            if (firstOverflow != 0) break;
        }
        emit log_named_uint("(f) WORST CASE: largest batch that fits 30M", lastFit);
        emit log_named_uint("(f) WORST CASE: first that does not", firstOverflow);
    }
}
