// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";

/// INDEPENDENT ADVERSARIAL AUDIT of the `strandedSince` fix (f7af48e).
/// Written from the source, not from the fix's own test file. Nothing here is
/// copied from test/unit/ArgusStrandedSinceFix.t.sol.
///
/// COMMITTED BY THE REMEDIATION, AND THE REMEDIATION CHANGED EXACTLY ONE THING
/// IN IT, disclosed here because altering evidence quietly is worse than the
/// defect it documents: `test_auditC5_measureTheBlockFitCliff` and
/// `test_auditC6_measureTheBlockFitCliffWorstCase` opened with a bare
/// `if (tracker.MAX_BATCH() <= 200) return;`, so on the shipped source they were
/// two tests that passed by doing nothing and could never fail. They now ASSERT
/// that `MAX_BATCH` is 200 - i.e. that the state they measure is unreachable by
/// construction - before returning. Nothing else was touched.
///
/// The cliff figures these two produce under a transient `MAX_BATCH` mutant are
/// in contracts-ark/STRANDED_SINCE_REMEDIATION.md, alongside an independent
/// re-measurement in {ArgusBatchGasCeilingTest}.

contract ShareSeat {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;
    function push(address t, address u, uint256 b) external {
        IArgusDividendTracker(t).setShare(u, b);
    }
}

contract PlainSink {
    receive() external payable {}
}

/// @dev A holder that is payable at the 30,000-gas STIPEND and unpayable at
///      FULL gas. The natspec added by the fix asserts the opposite direction is
///      universal: "anything payable at 30k is payable at full gas".
contract GasCliffHolder {
    uint256 public sink;
    receive() external payable {
        if (gasleft() > 60_000) revert("refuses full gas");
    }
}

/// @dev Same cliff, and burns the whole stipend on the way through. This is the
///      per-holder worst case for a batch, not the cold EOA the fix's gas probe
///      measures.
contract GasCliffBurner {
    uint256 public sink;
    receive() external payable {
        if (gasleft() > 60_000) revert("refuses full gas");
        unchecked {
            while (gasleft() > 6_000) sink += 1;
        }
    }
}

/// @dev Burns the whole stipend, always payable. No cliff, no marker.
contract StipendBurner {
    uint256 public sink;
    receive() external payable {
        unchecked {
            while (gasleft() > 6_000) sink += 1;
        }
    }
}

/// @dev No receive, no fallback, cannot call. The genuinely stranded class.
contract Deaf {
    function ping() external pure returns (bool) {return true;}
}

/// @dev A contract ANY address can drive. Cannot receive. This is a real shape
///      (a permissionless executor / relayer / multicall helper).
contract DrivableHolder {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "exec failed");
        return ret;
    }
    receive() external payable {revert("cannot receive");}
}

/// @dev Re-enters the two UNGUARDED external functions from inside a full-gas
///      payout callback. The fix's own reentrancy fixture tries only the six
///      `nonReentrant` payout entrypoints.
contract UnguardedReenterer {
    address public tracker;
    bool public down = true;
    bool public depositOk;
    bool public syncOk;
    uint256 public received;

    function arm(address t) external payable {tracker = t;}
    function setDown(bool v) external {down = v;}

    receive() external payable {
        if (down) revert("down");
        received += msg.value;
        if (tracker == address(0)) return;
        (depositOk,) = tracker.call{value: 1 ether}(abi.encodeWithSignature("deposit()"));
        (syncOk,) = tracker.call(abi.encodeWithSignature("syncPool()"));
    }
}

contract AuditStrandedSinceAdversarialTest is Test {
    ArgusDividendTracker internal tracker;
    ShareSeat internal seat;
    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);
    address internal attacker = address(0xBAD);

    function setUp() public {
        seat = new ShareSeat();
        tracker = ArgusDividendTracker(payable(Clones.clone(address(new ArgusDividendTracker()))));
        tracker.initialize(address(seat), processor, 0);
    }

    function _share(address u, uint256 b) internal {seat.push(address(tracker), u, b);}

    function _deposit(uint256 a) internal {
        vm.deal(processor, processor.balance + a);
        vm.prank(processor);
        tracker.deposit{value: a}();
    }

    function _stamp(address u) internal returns (uint64) {
        tracker.reclaimStranded(u);
        uint64 s = tracker.strandedSince(u);
        assertTrue(s != 0, "premise: marker not stamped");
        return s;
    }

    /*------------------------------------------------------------------
      A.  ORDERING
    ------------------------------------------------------------------*/

    /// A.1 -- the natspec sentence "anything payable at 30k is payable at full
    /// gas" is a FALSE UNIVERSAL. Constructed counter-example.
    function test_auditA1_payableAt30kButNotAtFullGas() public {
        GasCliffHolder h = new GasCliffHolder();
        _share(address(h), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // FULL gas fails -> a marker is stamped.
        uint64 stamped = _stamp(address(h));
        assertTrue(stamped != 0, "full-gas probe should have failed");

        // The 30k STIPEND succeeds -> the marker is cleared.
        uint256 before = address(h).balance;
        address[] memory batch = new address[](1);
        batch[0] = address(h);
        (uint256 paid,) = tracker.distributeDividend(batch);
        assertGt(paid, 0, "the stipend payout should have succeeded");
        assertGt(address(h).balance, before, "recipient balance must move");
        assertEq(tracker.strandedSince(address(h)), 0, "batch cleared the marker");

        // ...and the holder is still unpayable at full gas. The clear rested on
        // evidence the natspec says is STRICTLY STRONGER than the probe's, and
        // it is not: it is strictly WEAKER for this holder.
        _deposit(200 ether);
        vm.expectRevert(ArgusDividendTracker.PayoutFailed.selector);
        tracker.claim(address(h));
    }

    /// A.2 -- a payout that succeeds while the recipient re-enters the two
    /// UNGUARDED entrypoints. Does the clear still run, and is anything
    /// corrupted?
    function test_auditA2_reentryIntoUnguardedDepositDuringAFullGasPayout() public {
        UnguardedReenterer r = new UnguardedReenterer();
        _share(address(r), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        _stamp(address(r));                 // down == true -> full-gas probe fails
        r.setDown(false);
        vm.deal(address(r), address(r).balance + 5 ether);
        r.arm(address(tracker));

        uint256 accBefore = tracker.accPerShareX128();
        tracker.claim(address(r));

        assertTrue(r.depositOk(), "deposit() is unguarded and WAS re-entered");
        assertEq(tracker.strandedSince(address(r)), 0, "the clear still ran after re-entry");
        assertGt(tracker.accPerShareX128(), accBefore, "the re-entrant deposit landed");
        // The re-entrant depositor is credited its own pro-rata slice back.
        emit log_named_uint("re-entrant depositor re-credited", tracker.withdrawableDividendOf(address(r)));
        emit log_named_uint("syncOk (mainPool==0 path)", r.syncOk() ? 1 : 0);
    }

    /// A.3 -- ATOMICITY SWEEP. Walk the gas supplied to `distributeDividend`
    /// from far too little to just enough, and at EVERY level assert the
    /// outcome is all-or-nothing: either the payout landed AND the marker
    /// cleared, or neither happened. There is no gas level at which a send
    /// persists without its clear.
    function test_auditA3_noGasLevelPersistsASendWithoutItsClear() public {
        uint256 lowestSuccess = type(uint256).max;
        uint256 highestFailure;
        for (uint256 g = 20_000; g <= 300_000; g += 2_000) {
            uint256 snap = vm.snapshotState();
            // A GasCliffHolder is the only fixture that can be BOTH marked (its
            // full-gas probe fails) and paid by the batch (the stipend
            // succeeds), which is what this sweep needs.
            GasCliffHolder h = new GasCliffHolder();
            _share(address(h), 100e18);
            _share(alice, 100e18);
            _deposit(200 ether);
            tracker.reclaimStranded(address(h));
            uint64 mark = tracker.strandedSince(address(h));
            if (mark == 0) {vm.revertToState(snap); continue;}

            address[] memory batch = new address[](1);
            batch[0] = address(h);
            uint256 balBefore = address(h).balance;
            (bool ok,) = address(tracker).call{gas: g}(
                abi.encodeWithSignature("distributeDividend(address[])", batch)
            );
            bool moved = address(h).balance > balBefore;
            bool cleared = tracker.strandedSince(address(h)) == 0;

            // THE PROPERTY: value moving and the marker clearing are inseparable.
            assertEq(moved, cleared, "a send persisted without its clear (or vice versa)");
            if (!ok) {
                assertFalse(moved, "a reverted call moved value");
                assertEq(tracker.strandedSince(address(h)), mark, "a reverted call touched the marker");
                if (g > highestFailure) highestFailure = g;
            } else if (moved && g < lowestSuccess) {
                lowestSuccess = g;
            }
            vm.revertToState(snap);
        }
        emit log_named_uint("highest gas at which the batch still failed", highestFailure);
        emit log_named_uint("lowest gas at which the payout landed", lowestSuccess);
        assertTrue(lowestSuccess != type(uint256).max, "premise: some level succeeded");
        assertTrue(highestFailure > 0, "premise: some level failed");
    }

    /*------------------------------------------------------------------
      B.  claimTo
    ------------------------------------------------------------------*/

    /// B.1 -- can a THIRD PARTY clear another holder's marker through claimTo?
    /// The clear is keyed on msg.sender, so no: the attacker only ever clears
    /// its own (absent) marker.
    function test_auditB1_thirdPartyCannotClearAnothersMarkerViaClaimTo() public {
        Deaf d = new Deaf();
        PlainSink sink = new PlainSink();
        _share(address(d), 100e18);
        _share(attacker, 100e18);
        _deposit(200 ether);
        uint64 stamped = _stamp(address(d));

        vm.prank(attacker);
        tracker.claimTo(address(sink));

        assertEq(tracker.strandedSince(address(d)), stamped, "victim marker untouched");
    }

    /// B.2 -- a holder ANYONE can drive. The attacker makes it call claimTo and
    /// routes its dividends to itself. The marker clear that follows is
    /// CORRECT (it demonstrably can call); the value redirection is the issue,
    /// and it predates this fix.
    function test_auditB2_aDrivableHolderIsDrainableByAnyone() public {
        DrivableHolder v = new DrivableHolder();
        PlainSink attackerSink = new PlainSink();
        _share(address(v), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        uint64 stamped = _stamp(address(v));
        assertTrue(stamped != 0, "premise");

        uint256 owed = tracker.withdrawableDividendOf(address(v));
        assertGt(owed, 0, "premise: the victim is owed something");

        vm.prank(attacker);
        v.exec(address(tracker), abi.encodeWithSignature("claimTo(address)", address(attackerSink)));

        assertEq(address(attackerSink).balance, owed, "attacker took the victim's dividends");
        assertEq(tracker.strandedSince(address(v)), 0, "and cleared the victim's marker");
    }

    /// B.3 -- the fold's clear: is the "inert today" claim actually true? Try
    /// every route to put value back into `pending` after a fold.
    function test_auditB3_theFoldIsInertUnderEveryReEntryRoute() public {
        Deaf d = new Deaf();
        _share(address(d), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        _stamp(address(d));
        vm.warp(block.timestamp + 31 days);
        (, uint256 folded) = tracker.reclaimStranded(address(d));
        assertGt(folded, 0, "premise: the fold happened");
        assertEq(tracker.strandedSince(address(d)), 0, "the fold cleared");

        // Every route that could re-credit it.
        _share(address(d), 500e18);            // setShare, above the floor
        _deposit(500 ether);                   // a fresh deposit
        _share(address(d), 900e18);            // and again
        tracker.syncPool();

        assertEq(tracker.shareOf(address(d)), 0, "share pinned at zero");
        assertEq(tracker.pending(address(d)), 0, "pending pinned at zero");
        assertEq(tracker.withdrawableDividendOf(address(d)), 0, "nothing accrues");
        assertTrue(tracker.isExcluded(address(d)), "exclusion is permanent");
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(d));
    }

    /*------------------------------------------------------------------
      C.  GAS
    ------------------------------------------------------------------*/

    /// C.1 -- the fix's probe measures 200 COLD EOAs, the cheapest possible
    /// recipient. Measure the reachable worst case instead: 200 contracts that
    /// each burn the whole stipend AND carry a live marker (so each pays the
    /// SSTORE and the new event). Every touched account and slot is re-cooled
    /// with `vm.cool` immediately before the measurement, because Foundry runs a
    /// whole test body in ONE transaction context and the set-up loop would
    /// otherwise leave all 200 warm - which is exactly how a "worst case" gas
    /// probe ends up measuring the best case.
    function test_auditC1_worstCaseBatchOf200MarkedStipendBurners() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            GasCliffBurner h = new GasCliffBurner();
            users[i] = address(h);
            _share(users[i], 1_000_000e18);
        }
        _share(alice, 1_000_000e18);
        _deposit(400 ether);

        // Stamp all 200: each fails the FULL-gas probe (gas cliff), which is the
        // only way a marker is ever set.
        for (uint256 i; i < 200; ++i) tracker.reclaimStranded(users[i]);
        for (uint256 i; i < 200; ++i) {
            assertTrue(tracker.strandedSince(users[i]) != 0, "premise: all 200 marked");
            vm.cool(users[i]);
        }
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();

        assertEq(skipped, 0, "premise: every holder was paid at the stipend");
        assertGt(paid, 0, "premise");
        for (uint256 i; i < 200; ++i) {
            assertEq(tracker.strandedSince(users[i]), 0, "premise: every marker cleared");
        }

        emit log_named_uint("WORST-CASE distributeDividend(200) gas", used);
        emit log_named_uint("  per holder", used / 200);
        emit log_named_uint("  share of a 30M Arc block, x1000", (used * 100000) / 30_000_000);
        emit log_named_uint("  fix report's figure (cold EOAs)", 16_606_195);
    }

    /// C.2 -- same 200 burners, NO markers. Isolates the marker cost from the
    /// stipend-burn cost.
    function test_auditC2_worstCaseBatchOf200UnmarkedStipendBurners() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            StipendBurner h = new StipendBurner();
            users[i] = address(h);
            _share(users[i], 1_000_000e18);
            vm.cool(users[i]);
        }
        _deposit(400 ether);
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();
        assertEq(skipped, 0, "premise: every holder was paid");

        emit log_named_uint("UNMARKED burner distributeDividend(200) gas", used);
        emit log_named_uint("  per holder", used / 200);
        emit log_named_uint("  share of a 30M Arc block, x1000", (used * 100000) / 30_000_000);
    }

    /// C.2b -- the marker cost STACKED on the first-timer cost. The marker is
    /// written directly with `vm.store` and every account re-cooled, because a
    /// real prior `reclaimStranded` would ALSO have pre-written `pending` and
    /// `_debtX128`, which makes the batch CHEAPER, not dearer. This isolates the
    /// clear's `SSTORE`+`LOG2` against an otherwise cold first payout - the
    /// genuine ceiling for a 200-batch.
    function test_auditC2b_firstTimePayoutsThatAlsoCarryMarkers() public {
        address[] memory users = new address[](200);
        for (uint256 i; i < 200; ++i) {
            StipendBurner h = new StipendBurner();
            users[i] = address(h);
            _share(users[i], 1_000_000e18);
        }
        _deposit(400 ether);
        // slot 10 == strandedSince (verified by forge inspect storageLayout)
        for (uint256 i; i < 200; ++i) {
            vm.store(
                address(tracker),
                keccak256(abi.encode(users[i], uint256(10))),
                bytes32(uint256(uint64(block.timestamp)))
            );
            assertTrue(tracker.strandedSince(users[i]) != 0, "premise: marker written");
            vm.cool(users[i]);
        }
        vm.cool(address(tracker));

        uint256 g = gasleft();
        (, uint256 skipped) = tracker.distributeDividend(users);
        uint256 used = g - gasleft();
        assertEq(skipped, 0, "premise: everyone paid");
        for (uint256 i; i < 200; ++i) assertEq(tracker.strandedSince(users[i]), 0, "all cleared");

        emit log_named_uint("CEILING distributeDividend(200) gas", used);
        emit log_named_uint("  per holder", used / 200);
        emit log_named_uint("  share of a 30M Arc block, x1000", (used * 100000) / 30_000_000);
    }

    /// C.2c -- WHY THE REPORT'S "790 gas" IS NOT THE REAL-WORLD COST OF A CLEAR.
    /// Its probe stamps the marker with `reclaimStranded` and clears it in the
    /// SAME Foundry transaction, so the slot is EIP-2200 "dirty" and writing it
    /// back to its transaction-original value of zero costs ~100 gas. In
    /// production the stamp and the clear are always in different transactions,
    /// so the slot is clean and non-zero. Both measured side by side.
    function test_auditC2c_theClearCostsFarMoreOnACleanSlot() public {
        // (i) the report's shape: stamp and clear in one transaction.
        {
            GasCliffHolder h = new GasCliffHolder();
            _share(address(h), 100e18);
            _share(alice, 100e18);
            _deposit(200 ether);
            _stamp(address(h));
            address[] memory b = new address[](1);
            b[0] = address(h);
            uint256 g = gasleft();
            tracker.distributeDividend(b);
            emit log_named_uint("(i)  dirty slot, stamped in the same tx", g - gasleft());
        }
        // (ii) the same clear on a CLEAN, COLD non-zero slot - production shape.
        {
            GasCliffHolder h = new GasCliffHolder();
            _share(address(h), 100e18);
            _deposit(200 ether);
            vm.store(
                address(tracker),
                keccak256(abi.encode(address(h), uint256(10))),
                bytes32(uint256(uint64(block.timestamp)))
            );
            vm.cool(address(h));
            vm.cool(address(tracker));
            address[] memory b = new address[](1);
            b[0] = address(h);
            uint256 g = gasleft();
            tracker.distributeDividend(b);
            uint256 withMarker = g - gasleft();
            emit log_named_uint("(ii) clean cold slot, marked", withMarker);

            GasCliffHolder c = new GasCliffHolder();
            _share(address(c), 100e18);
            _deposit(200 ether);
            vm.cool(address(c));
            vm.cool(address(tracker));
            address[] memory b2 = new address[](1);
            b2[0] = address(c);
            uint256 g2 = gasleft();
            tracker.distributeDividend(b2);
            uint256 noMarker = g2 - gasleft();
            emit log_named_uint("(ii) clean cold slot, UNMARKED control", noMarker);
            emit log_named_uint("(ii) cost of the clear, production shape", withMarker - noMarker);
        }
    }

    /// C.3 -- MAX_BATCH is the bound. Prove the batch cannot be grown past it.
    function test_auditC3_theBatchIsBoundedAt200() public {
        address[] memory users = new address[](201);
        vm.expectRevert(ArgusDividendTracker.BatchTooLarge.selector);
        tracker.distributeDividend(users);
        assertEq(tracker.MAX_BATCH(), 200, "the ceiling");
    }

    /// C.4 -- is the FOLD itself ever unexecutable? It is O(1) in the holder
    /// set: one holder, one exclusion, one accumulator write. Measure it with a
    /// large holder population present.
    function test_auditC4_theFoldIsConstantCostInTheHolderSet() public {
        for (uint256 i; i < 300; ++i) _share(address(uint160(0x200000 + i)), 1_000_000e18);
        Deaf d = new Deaf();
        _share(address(d), 1_000_000e18);
        _deposit(400 ether);
        _stamp(address(d));
        vm.warp(block.timestamp + 31 days);

        uint256 g = gasleft();
        (, uint256 folded) = tracker.reclaimStranded(address(d));
        uint256 used = g - gasleft();
        assertGt(folded, 0, "premise: folded");
        emit log_named_uint("fold gas with 301 holders present", used);
        assertLt(used, 200_000, "the fold is not a function of the holder count");
    }

    /// C.5 -- THE CLIFF, MEASURED not extrapolated. Inert on the shipped source
    /// (MAX_BATCH == 200 makes the state unreachable); it runs only under the
    /// audit's transient `MAX_BATCH` mutant, which is the only way to observe
    /// the number the ceiling was chosen against.
    function test_auditC5_measureTheBlockFitCliff() public {
        if (tracker.MAX_BATCH() <= 200) {
            assertEq(tracker.MAX_BATCH(), 200, "MAX_BATCH moved; this measurement is no longer inert");
            return;
        }
        uint256 lastFit;
        uint256 firstOverflow;
        for (uint256 n = 300; n <= 900; n += 5) {
            uint256 snap = vm.snapshotState();
            address[] memory users = new address[](n);
            for (uint256 i; i < n; ++i) {
                users[i] = address(uint160(0x800000 + i));
                _share(users[i], 1_000_000e18);
                vm.cool(users[i]);
            }
            _deposit(uint256(n) * 1 ether);
            vm.cool(address(tracker));
            uint256 g = gasleft();
            (, uint256 skipped) = tracker.distributeDividend(users);
            uint256 used = g - gasleft();
            assertEq(skipped, 0, "premise: everyone paid");
            emit log_named_uint("n", n);
            emit log_named_uint("  gas", used);
            if (used <= 30_000_000) lastFit = n;
            else if (firstOverflow == 0) firstOverflow = n;
            vm.revertToState(snap);
            if (firstOverflow != 0) break;
        }
        emit log_named_uint("LARGEST batch that fits a 30M Arc block", lastFit);
        emit log_named_uint("FIRST batch that does not", firstOverflow);
    }

    /// C.6 -- the same cliff under the WORST reachable per-holder cost: first
    /// payout, contract recipient burning the whole stipend, live marker.
    function test_auditC6_measureTheBlockFitCliffWorstCase() public {
        if (tracker.MAX_BATCH() <= 200) {
            assertEq(tracker.MAX_BATCH(), 200, "MAX_BATCH moved; this measurement is no longer inert");
            return;
        }
        uint256 lastFit;
        uint256 firstOverflow;
        for (uint256 n = 315; n <= 345; n += 5) {
            uint256 snap = vm.snapshotState();
            address[] memory users = new address[](n);
            for (uint256 i; i < n; ++i) {
                StipendBurner h = new StipendBurner();
                users[i] = address(h);
                _share(users[i], 1_000_000e18);
            }
            _deposit(uint256(n) * 1 ether);
            for (uint256 i; i < n; ++i) {
                vm.store(
                    address(tracker),
                    keccak256(abi.encode(users[i], uint256(10))),
                    bytes32(uint256(uint64(block.timestamp)))
                );
                vm.cool(users[i]);
            }
            vm.cool(address(tracker));
            uint256 g = gasleft();
            (, uint256 skipped) = tracker.distributeDividend(users);
            uint256 used = g - gasleft();
            assertEq(skipped, 0, "premise: everyone paid");
            if (used <= 30_000_000) lastFit = n;
            else if (firstOverflow == 0) {firstOverflow = n; emit log_named_uint("overflow gas", used);}
            vm.revertToState(snap);
            if (firstOverflow != 0) break;
        }
        emit log_named_uint("WORST-CASE largest batch that fits 30M", lastFit);
        emit log_named_uint("WORST-CASE first batch that does not", firstOverflow);
    }

    /*------------------------------------------------------------------
      D.  THE INVARIANT SENTENCE ITSELF
    ------------------------------------------------------------------*/

    /// D.1 -- the natspec says the marker means the holder "could not be reached
    /// by ANY route". Construct a holder that IS reachable by a route the probe
    /// does not use, and carry a live marker anyway.
    function test_auditD1_aMarkedHolderThatIsReachableByAnotherRoute() public {
        GasCliffHolder h = new GasCliffHolder();
        _share(address(h), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        uint64 stamped = _stamp(address(h));

        assertTrue(stamped != 0, "marked: 'could not be reached by ANY route'");
        // But it can: withdrawDividendsFor reaches it right now.
        uint256 before = address(h).balance;
        tracker.withdrawDividendsFor(address(h));
        assertGt(address(h).balance, before, "it was reachable the whole time");
    }
}
