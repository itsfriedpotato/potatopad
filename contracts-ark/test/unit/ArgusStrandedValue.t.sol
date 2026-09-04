// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

// ---------------------------------------------------------------- fixtures --

/// @dev The token's seat: the only address allowed to move shares, and the
///      source the tracker lazily reads `totalSupply()` and `mainPool()` from.
contract ShareCaller {
    address public mainPool;
    uint256 public totalSupply = 1_000_000_000e18;

    function setTotalSupply(uint256 s) external {
        totalSupply = s;
    }

    function setMainPool(address pool) external {
        mainPool = pool;
    }

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

/// @notice THE STUCK CLASS, and the reason M-2 is not exotic.
///
/// @dev No `receive()`, no `fallback()`, and no way to make an outbound call of
///      any kind. That is not a contrived shape: it is a secondary Uniswap v3
///      pool at a non-canonical fee tier, which holds the token, earns dividends
///      like any other holder, and is excluded from nothing because only
///      `mainPool` is. It is also an old escrow, a receiverless vault, a
///      marketplace that only ever expected ERC-20s.
///
///      The distinction that matters for the design: a contract that CAN call
///      arbitrary targets - a vault, a bridge, a 4337 account - was never stuck,
///      because it can call `claimTo` itself and name a payable address. This
///      one cannot call `claimTo`, and no test can honestly stand in for that
///      with `vm.prank`, because pranking an address is exactly the capability
///      the class is defined by lacking.
contract DeafHolder {
    /// @dev Present only so the address carries code, which is what
    ///      {reclaimStranded} checks.
    function iAmAContract() external pure returns (bool) {
        return true;
    }
}

/// @dev A contract that is TEMPORARILY unable to receive: a vault mid-migration,
///      an escrow its guardian has paused. The negative control for the whole
///      M-2 design - this holder must never lose its dividends to whoever calls
///      first while it happens to be down.
contract PausableHolder {
    bool public paused = true;

    function setPaused(bool v) external {
        paused = v;
    }

    receive() external payable {
        if (paused) revert("paused");
    }
}

/// @dev Payable, but only well above the 30k stipend. Fails every automated
///      path and is perfectly reachable at full gas, so it must be PAID by
///      {reclaimStranded} rather than reclaimed from.
contract GasHungryHolder {
    uint256 public sink;

    receive() external payable {
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
    }
}

// ------------------------------------------------------------------- tests --

/// Audit findings M-3, M-2 and L-3, 2026-09-03.
///
/// All three are the same bug in three places: value that a holder is owed, or
/// that a bank is holding, has no path out of an ownerless non-upgradeable
/// clone. There is no owner, no sweep and no migration, and there must not be -
/// their absence is this system's entire security argument - so every exit added
/// here is permissionless, pays its caller nothing as caller, and is gated on a
/// condition an attacker cannot manufacture.
///
/// A note on what these tests can and cannot demonstrate. `flushBank` and
/// `reclaimStranded` did not exist before this change, so the "fails on the old
/// source" property is a COMPILE failure rather than a red test; nothing here
/// pretends otherwise. What is asserted instead is the property each fix was
/// supposed to establish, plus - for every path that moves money - a control
/// proving it cannot be turned on a holder who did not need rescuing.
contract ArgusStrandedValueTest is Test {
    ArgusDividendTracker internal implementation;
    ArgusDividendTracker internal tracker;
    ShareCaller internal token;

    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCAF0);
    address internal stranger = address(0x57A);

    uint256 internal constant SUPPLY = 1_000_000_000e18;
    /// @dev HELD_FLUSH_MIN_SHARE_BPS of SUPPLY: the aggregate eligible share the
    ///      bank's floor branch requires.
    uint256 internal constant FLOOR = SUPPLY / 1_000;

    function setUp() public {
        implementation = new ArgusDividendTracker();
        token = new ShareCaller();
        tracker = _clone(0);
    }

    /// @dev A real EIP-1167 clone, because that is how it ships.
    function _clone(uint96 minimumShareBalance) internal returns (ArgusDividendTracker t) {
        t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(token), processor, minimumShareBalance);
    }

    function _share(ArgusDividendTracker t, address user, uint256 balance) internal {
        token.pushShare(address(t), user, balance);
    }

    function _share(address user, uint256 balance) internal {
        _share(tracker, user, balance);
    }

    function _deposit(ArgusDividendTracker t, uint256 amountNative18) internal {
        vm.deal(processor, processor.balance + amountNative18);
        vm.prank(processor);
        t.deposit{value: amountNative18}();
    }

    function _deposit(uint256 amountNative18) internal {
        _deposit(tracker, amountNative18);
    }

    /*//////////////////////////////////////////////////////////////////////
                     M-3 - the bank had one exit, and it was
                            a deposit that need never arrive
    //////////////////////////////////////////////////////////////////////*/

    /// THE FINDING, and the test the fix exists for.
    ///
    /// A creator sets a dust filter every holder sits under, so `totalShares` is
    /// permanently zero and every deposit banks. `_deposit` returns on its
    /// `supply == 0` branch BEFORE `_bankReleasable`, so the 7-day expiry cannot
    /// fire however long it runs - the premise asserted below rather than
    /// assumed. Then one holder crosses the filter but not the 0.1% floor, and
    /// the bank's only remaining exit is a FURTHER deposit, which a token whose
    /// tax flow has stopped will never produce.
    ///
    /// `flushBank()` removes the dependency on that deposit. Nothing else about
    /// the release changes: the same rule, evaluated on demand.
    function test_flushBank_releasesABankNoFurtherDepositWouldEverRelease() public {
        // A legitimate dust filter, far under the 0.1%-of-supply clamp.
        ArgusDividendTracker t = _clone(1_000e18);

        // Fifty holders, every one a wei under the filter. Aggregate share: zero.
        for (uint256 i; i < 50; ++i) {
            _share(t, address(uint160(0x20000 + i)), 1_000e18 - 1);
        }
        assertEq(t.totalShares(), 0, "premise: nobody clears the dust filter");

        uint256 start = block.timestamp;
        _deposit(t, 100 ether);
        vm.warp(start + 3 days);
        _deposit(t, 100 ether);

        // PREMISE, and the mechanical heart of M-3: the window has long lapsed
        // and a deposit still banks, because with no eligible supply the clock
        // is never consulted at all.
        vm.warp(start + 8 days);
        _deposit(t, 100 ether);
        assertEq(t.heldNative18(), 300 ether, "the expiry fired with nobody eligible");
        assertEq(t.accPerShareX128(), 0, "checkpoint advanced against a zero supply");

        // One holder crosses the filter. It is nowhere near the 0.1% floor, so
        // the floor branch cannot release either.
        _share(t, alice, 1_000e18);
        assertEq(t.totalShares(), 1_000e18);
        assertLt(t.totalShares(), FLOOR, "premise: still below the release floor");
        assertEq(t.heldNative18(), 300 ether, "premise: nothing has been deposited since");

        // No further deposit. A stranger with no share cranks it.
        vm.prank(stranger);
        uint256 released = t.flushBank();

        assertEq(released, 300 ether, "the bank did not come out");
        assertEq(t.heldNative18(), 0);
        assertEq(t.heldSince(), 0, "the clock was left running on an empty bank");

        // Approximate by design, not by laziness: the X128 step truncates by up
        // to a wei and that wei deliberately STAYS in the contract, so an exact
        // assertion here would be asserting the accumulator is exact - which it
        // is documented not to be, in the direction that keeps the last claimer
        // payable.
        uint256 owed = t.withdrawableDividendOf(alice);
        assertApproxEqAbs(owed, 300 ether, 2, "the bank did not reach the holder");
        assertLe(owed, address(t).balance, "promised more than held");

        // And it is really payable, not merely promised.
        t.withdrawDividendsFor(alice);
        assertEq(alice.balance, owed);
    }

    /// THE MONEY CONTROL. `flushBank` is permissionless, so the first question
    /// to ask of it is whether calling it is worth anything to the caller.
    ///
    /// It is not: the bank goes into the accumulator for the shareholders, which
    /// is exactly where a deposit would have put it. A caller holding no share
    /// gets nothing, and asserting the CALLER'S BALANCE rather than a return
    /// value is what discriminates that.
    function test_flushBank_paysItsCallerNothing() public {
        ArgusDividendTracker t = _clone(0);

        _deposit(t, 100 ether);
        _share(t, alice, FLOOR); // clears the floor, so no waiting needed
        _share(t, bob, FLOOR);

        uint256 callerBefore = stranger.balance;
        vm.prank(stranger);
        t.flushBank();

        assertEq(stranger.balance, callerBefore, "the caller was paid for calling");
        assertEq(t.withdrawableDividendOf(stranger), 0, "the caller was credited a share");
        assertApproxEqAbs(t.withdrawableDividendOf(alice), 50 ether, 2);
        assertApproxEqAbs(t.withdrawableDividendOf(bob), 50 ether, 2);
    }

    /// The floor branch needs no wait: enough of the supply is in eligible hands
    /// for the bank to be a proportionate payout rather than a windfall.
    function test_flushBank_releasesImmediatelyOnceTheFloorIsMet() public {
        _deposit(100 ether);
        _share(alice, FLOOR);

        assertEq(tracker.flushBank(), 100 ether);
        assertApproxEqAbs(tracker.withdrawableDividendOf(alice), 100 ether, 2);
    }

    /// Below the floor and inside the window, the bank stays put. This is the
    /// property `flushBank` must NOT weaken - it is the same rule `_deposit`
    /// applies, evaluated on demand, not a second and softer rule.
    function test_flushBank_refusesBelowTheFloorAndInsideTheWindow() public {
        _deposit(100 ether);
        _share(alice, 1); // a one-wei share, nowhere near the floor

        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();

        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();

        assertEq(tracker.heldNative18(), 100 ether, "the bank leaked early");
    }

    /// With nobody eligible there is no denominator to divide the bank by, and
    /// refusing costs nothing: the clock keeps running while the bank waits, so
    /// the first eligible holder to appear can flush immediately.
    ///
    /// AND THIS IS L-1, executed rather than described, so nobody has to take
    /// the argument on trust. Alice holds ONE WEI of share and walks off with
    /// the entire hundred-ether bank, and `flushBank` is what lets her trigger
    /// that herself instead of waiting for a depositor to do it for her. That is
    /// the documented residual of {HELD_FLUSH_MAX_WAIT} and it is deliberate:
    /// the bank is value nobody holds a claim on, because every wei of it
    /// accrued while no address was eligible to earn, so a lock destroys it and
    /// a cheap release merely hands it to an arbitrary real holder. The 0.1%
    /// floor was never a fairness rule either - it is measured on the AGGREGATE
    /// share, so the first address to reach 0.1% while nobody else is eligible
    /// already takes the whole bank through the floor branch with no waiting at
    /// all. The expiry lowers the price of a capture that exists without it.
    function test_flushBank_theExpiryWindfallIsRealAndIsTheAcceptedTrade() public {
        _deposit(100 ether);
        vm.warp(block.timestamp + 30 days);

        assertEq(tracker.totalShares(), 0, "premise");
        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();

        // One wei of share, and the moment it exists the bank comes straight
        // out - no deposit needed, and no proportionality required.
        _share(alice, 1);
        assertEq(tracker.flushBank(), 100 ether);
        assertApproxEqAbs(tracker.withdrawableDividendOf(alice), 100 ether, 2, "the residual is not what it says");
    }

    function test_flushBank_refusesAnEmptyBank() public {
        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();

        _share(alice, FLOOR);
        _deposit(100 ether); // distributed, never banked
        assertEq(tracker.heldNative18(), 0, "premise");

        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();
    }

    /// A released bank must not be releasable twice: the second call finds
    /// nothing, rather than crediting the accumulator again out of a balance
    /// that is already spoken for.
    function test_flushBank_cannotReleaseTheSameBankTwice() public {
        _deposit(100 ether);
        _share(alice, FLOOR);

        assertEq(tracker.flushBank(), 100 ether);

        vm.expectRevert(ArgusDividendTracker.BankNotReleasable.selector);
        tracker.flushBank();

        assertApproxEqAbs(tracker.withdrawableDividendOf(alice), 100 ether, 2, "credited twice");
        assertLe(tracker.withdrawableDividendOf(alice), address(tracker).balance, "promised more than held");
    }

    /// Conservation across the new path. `flushBank` moves no native and mints
    /// no claim: the contract still holds exactly what came in less what went
    /// out, and never promises more than it holds.
    function test_flushBank_createsNoValueAndDestroysNone() public {
        _deposit(100 ether); // banked: nobody eligible yet
        _share(alice, FLOOR);
        tracker.flushBank(); // released without any further deposit
        _share(bob, FLOOR * 2);
        _deposit(50 ether); // and ordinary deposits still behave

        assertEq(
            address(tracker).balance,
            tracker.totalDepositedNative18() - tracker.totalPaidNative18(),
            "balance drifted from deposited - paid"
        );
        uint256 owed =
            tracker.withdrawableDividendOf(alice) + tracker.withdrawableDividendOf(bob) + tracker.heldNative18();
        assertLe(owed, address(tracker).balance, "promised more than held");

        tracker.withdrawDividendsFor(alice);
        tracker.withdrawDividendsFor(bob);
        assertEq(tracker.unfundedNative18(), 0);
    }

    /*//////////////////////////////////////////////////////////////////////
                    M-2 - dividends owed to a contract that can
                         neither receive native nor call anything
    //////////////////////////////////////////////////////////////////////*/

    /// THE PREMISE, asserted rather than asserted-about. Every pre-existing exit
    /// fails for this holder, which is what makes the value stranded rather than
    /// merely awkward to reach.
    function test_reclaim_premiseEveryOlderExitFailsForADeafContract() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // The keeper push parks it.
        assertEq(tracker.withdrawDividendsFor(address(deaf)), 0);
        // The batch skips it.
        address[] memory batch = new address[](1);
        batch[0] = address(deaf);
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);
        assertEq(paid, 0);
        assertEq(skipped, 1);
        // The full-gas pull reverts.
        vm.expectRevert(ArgusDividendTracker.PayoutFailed.selector);
        tracker.claim(address(deaf));

        // {claimTo} is the fourth exit and it is `msg.sender`-only. It is not
        // asserted here because it cannot be: this holder's defining property is
        // that it originates no calls, and `vm.prank` would hand it exactly the
        // capability the finding says it lacks.

        assertEq(tracker.withdrawableDividendOf(address(deaf)), 100 ether, "still owed, still unreachable");
    }

    /// THE FIX. Two full-gas probes a grace window apart, then the value folds
    /// back to the holders who remain - and the stranded address leaves the
    /// denominator, which is the compounding half of the finding.
    function test_reclaim_recoversStrandedValueToTheRemainingHolders() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        assertEq(tracker.withdrawableDividendOf(address(deaf)), 100 ether, "premise");

        // Probe one: proves unpayable at full gas, and starts the clock.
        vm.prank(stranger);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(deaf));
        assertEq(paid, 0);
        assertEq(redistributed, 0, "one probe was enough to take the money");
        assertEq(tracker.strandedSince(address(deaf)), block.timestamp);
        assertEq(tracker.withdrawableDividendOf(address(deaf)), 100 ether, "a probe consumed the balance");

        vm.warp(block.timestamp + tracker.STRANDED_GRACE());

        uint256 callerBefore = stranger.balance;
        uint256 contractBefore = address(tracker).balance;

        // Probe two: still unpayable, a month later.
        vm.prank(stranger);
        (paid, redistributed) = tracker.reclaimStranded(address(deaf));

        assertEq(paid, 0);
        assertEq(redistributed, 100 ether);

        // The value reached the other holders...
        assertEq(tracker.withdrawableDividendOf(alice), 200 ether, "the fold did not land pro-rata");
        assertEq(tracker.withdrawableDividendOf(address(deaf)), 0);
        // ...and the stranded address is out of the denominator, so it cannot
        // strand a slice of every future deposit.
        assertTrue(tracker.isExcluded(address(deaf)));
        assertEq(tracker.shareOf(address(deaf)), 0);
        assertEq(tracker.totalShares(), 100e18, "the denominator did not shrink by exactly the stranded share");

        // THE CONTROL THAT MATTERS: nothing moved to the caller, and nothing
        // left the contract. This is a re-credit, not a payout.
        assertEq(stranger.balance, callerBefore, "the caller took the stranded holder's money");
        assertEq(tracker.withdrawableDividendOf(stranger), 0, "the caller credited itself a share");
        assertEq(address(tracker).balance, contractBefore, "value left the contract");
        assertEq(tracker.totalDepositedNative18(), 200 ether, "reclaim double-counted a deposit");
        assertEq(tracker.totalPaidNative18(), 0, "reclaim counted an unmade payment");

        // The recovered value is really payable to the holder who inherited it.
        tracker.withdrawDividendsFor(alice);
        assertEq(alice.balance, 200 ether);
        assertEq(tracker.unfundedNative18(), 0);
    }

    /// Once folded back, there is nothing left to fold: a second run cannot bill
    /// the same stranded balance to the accumulator again.
    function test_reclaim_cannotBeRunTwiceAgainstTheSameBalance() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());
        tracker.reclaimStranded(address(deaf));

        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(deaf));

        assertEq(tracker.withdrawableDividendOf(alice), 200 ether, "credited a second time");
        assertLe(tracker.withdrawableDividendOf(alice), address(tracker).balance, "promised more than held");
    }

    /// NEGATIVE CONTROL 0, and the one that discriminates a fold written wrong.
    ///
    /// The earlier control proves a caller holding NO share gains nothing, which
    /// a fold that credited `pending[msg.sender]` would also pass whenever the
    /// caller happened to hold nothing. This one puts the caller inside the
    /// share set holding two thirds of it, and asserts it receives two thirds of
    /// the reclaimed value and not a wei more - the identical treatment an
    /// ordinary deposit would give it. Calling is worth nothing; holding is what
    /// pays.
    function test_reclaim_aShareholderCallerGetsProRataAndNoMore() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(bob, 600e18); // the caller
        _share(carol, 300e18);
        _deposit(1_000 ether);

        assertEq(tracker.withdrawableDividendOf(bob), 600 ether, "premise");
        assertEq(tracker.withdrawableDividendOf(carol), 300 ether, "premise");

        vm.prank(bob);
        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());

        uint256 bobBalanceBefore = bob.balance;
        vm.prank(bob);
        (, uint256 redistributed) = tracker.reclaimStranded(address(deaf));
        assertEq(redistributed, 100 ether, "premise: the fold happened");

        // 100 ether over the 900e18 of share that remains: bob's 600 takes two
        // thirds of it, carol's 300 takes one third, and being the caller buys
        // bob nothing on top.
        uint256 bobGain = tracker.withdrawableDividendOf(bob) - 600 ether;
        uint256 carolGain = tracker.withdrawableDividendOf(carol) - 300 ether;

        uint256 folded = uint256(100 ether);
        assertApproxEqAbs(bobGain, (folded * 6) / 9, 10, "the caller's slice is not its pro-rata share");
        assertApproxEqAbs(carolGain, (folded * 3) / 9, 10, "a non-calling holder was short-changed");
        assertLe(bobGain + carolGain, 100 ether, "the fold created value");
        assertEq(bob.balance, bobBalanceBefore, "the caller was paid out for calling");
    }

    /// NEGATIVE CONTROL 1 - an EOA is never eligible. It can always sign, so
    /// {claimTo} is its exit, and keeping this function away from EOAs is what
    /// keeps it away from ordinary holders entirely.
    function test_reclaim_refusesAnEOA() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        vm.expectRevert(ArgusDividendTracker.NotAContract.selector);
        tracker.reclaimStranded(alice);

        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        tracker.reclaimStranded(address(0));

        assertEq(tracker.withdrawableDividendOf(alice), 100 ether, "an EOA's dividends were touched");
    }

    /// NEGATIVE CONTROL 2 - a contract that is merely EXPENSIVE is paid, not
    /// reclaimed from.
    ///
    /// This is the case that kills the audit's "after K failed attempts"
    /// formulation: every automated path forwards a 30k stipend, so this holder
    /// fails all of them, and a counter could be run to any K against it inside
    /// a single transaction. The gate here is a live full-gas attempt instead,
    /// so the holder simply gets paid and there is nothing to reclaim.
    function test_reclaim_paysAContractThatIsOnlyTooExpensiveForTheStipend() public {
        GasHungryHolder greedy = new GasHungryHolder();
        _share(address(greedy), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // Premise: every stipend-capped path fails, repeatedly and for free.
        assertEq(tracker.withdrawDividendsFor(address(greedy)), 0);
        assertEq(tracker.withdrawDividendsFor(address(greedy)), 0);
        assertEq(tracker.withdrawDividendsFor(address(greedy)), 0);

        vm.prank(stranger);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(greedy));

        assertEq(paid, 100 ether, "a payable holder was not paid");
        assertEq(redistributed, 0, "a payable holder was reclaimed from");
        assertEq(address(greedy).balance, 100 ether, "the money did not move");
        assertEq(tracker.strandedSince(address(greedy)), 0, "a payable holder was marked stranded");
        assertFalse(tracker.isExcluded(address(greedy)), "a payable holder was excluded");
        assertEq(tracker.shareOf(address(greedy)), 100e18, "a payable holder lost its share");
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether, "another holder was touched");
    }

    /// NEGATIVE CONTROL 3 - a holder that is TEMPORARILY down keeps its money.
    ///
    /// The grace window is not a formality between two probes; it is the whole
    /// defence for a vault mid-migration or an escrow its guardian paused. A
    /// recovery inside the window clears the marker rather than being punished
    /// for the outage.
    function test_reclaim_aHolderThatRecoversInsideTheWindowIsPaidNotRobbed() public {
        PausableHolder vault = new PausableHolder();
        _share(address(vault), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // Down. Probe one stamps it.
        tracker.reclaimStranded(address(vault));
        assertEq(tracker.strandedSince(address(vault)), block.timestamp, "premise: marked");

        // Back up, a fortnight later - well inside the window.
        vm.warp(block.timestamp + 14 days);
        vault.setPaused(false);

        // ...and a month after the FIRST failure, when a naive counter would
        // have redistributed, it is paid instead.
        vm.warp(block.timestamp + 30 days);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(vault));

        assertEq(paid, 100 ether, "a recovered holder was not paid");
        assertEq(redistributed, 0, "a recovered holder was reclaimed from");
        assertEq(address(vault).balance, 100 ether);
        assertEq(tracker.strandedSince(address(vault)), 0, "the stale marker was not cleared");
        assertFalse(tracker.isExcluded(address(vault)));
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether, "another holder was touched");
    }

    /// ...and clearing the marker really does restart the window, so a later
    /// outage gets a fresh month rather than being redistributed on sight.
    function test_reclaim_aClearedMarkerRestartsTheWindow() public {
        PausableHolder vault = new PausableHolder();
        _share(address(vault), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        tracker.reclaimStranded(address(vault)); // stamped while down
        vault.setPaused(false);
        vm.warp(block.timestamp + 60 days);
        tracker.reclaimStranded(address(vault)); // paid, marker cleared

        // A second outage, long after the first stamp would have expired.
        vault.setPaused(true);
        _deposit(200 ether);
        (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(vault));

        assertEq(paid, 0);
        assertEq(redistributed, 0, "the old marker was still counting");
        assertEq(tracker.strandedSince(address(vault)), block.timestamp, "the window did not restart");
        assertEq(tracker.withdrawableDividendOf(address(vault)), 100 ether, "the holder lost its balance");
    }

    /// One probe is not a proof, and neither is a probe plus impatience.
    function test_reclaim_cannotRedistributeBeforeTheWindowLapses() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        tracker.reclaimStranded(address(deaf));
        uint64 stampedAt = tracker.strandedSince(address(deaf));

        // Hammering it changes nothing, and must not re-stamp the clock either.
        for (uint256 i; i < 5; ++i) {
            (uint256 paid, uint256 redistributed) = tracker.reclaimStranded(address(deaf));
            assertEq(paid, 0);
            assertEq(redistributed, 0);
        }
        assertEq(tracker.strandedSince(address(deaf)), stampedAt, "the marker moved");

        vm.warp(block.timestamp + tracker.STRANDED_GRACE() - 1);
        (uint256 p, uint256 r) = tracker.reclaimStranded(address(deaf));
        assertEq(r, 0, "redistributed one second early");
        assertEq(p, 0);
        assertEq(tracker.withdrawableDividendOf(address(deaf)), 100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether, "alice was credited early");

        vm.warp(block.timestamp + 1);
        (, r) = tracker.reclaimStranded(address(deaf));
        assertEq(r, 100 ether, "the window never opened");
    }

    function test_reclaim_revertsWhenNothingIsOwed() public {
        DeafHolder deaf = new DeafHolder();

        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(deaf));

        // Holding a share is not the same as being owed something.
        _share(address(deaf), 100e18);
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.reclaimStranded(address(deaf));
    }

    /// With no shareholder left to fold the value into, it banks under the
    /// ordinary rules rather than into a second holding place - so it leaves by
    /// {flushBank} or the next deposit like any other banked value.
    function test_reclaim_banksTheValueWhenNoShareholderRemains() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _deposit(100 ether);

        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());
        (, uint256 redistributed) = tracker.reclaimStranded(address(deaf));

        assertEq(redistributed, 100 ether);
        assertEq(tracker.totalShares(), 0, "premise: nobody left");
        assertEq(tracker.heldNative18(), 100 ether, "the value was not banked");
        assertEq(tracker.heldSince(), block.timestamp, "banked with no clock running");

        // And the bank behaves like any other bank from there.
        _share(alice, FLOOR);
        assertEq(tracker.flushBank(), 100 ether);
        assertApproxEqAbs(tracker.withdrawableDividendOf(alice), 100 ether, 2);
    }

    /// The excluded-but-owed case, which is L-8's latent finding and the exact
    /// shape a secondary pool ends up in: it earned while eligible, was excluded
    /// afterwards, and its settled balance has nowhere to go.
    function test_reclaim_reachesAHolderThatWasExcludedAfterEarning() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);

        // The token names it as the main pool, so the tracker excludes it - the
        // share goes, the settled balance stays.
        token.setMainPool(address(deaf));
        tracker.syncPool();
        assertTrue(tracker.isExcluded(address(deaf)), "premise: excluded");
        assertEq(tracker.withdrawableDividendOf(address(deaf)), 100 ether, "premise: still owed");

        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());
        (, uint256 redistributed) = tracker.reclaimStranded(address(deaf));

        assertEq(redistributed, 100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 200 ether);
        assertEq(tracker.totalShares(), 100e18);
    }

    /// Conservation across the reclaim path, the invariant the whole suite hangs
    /// on: the contract holds exactly what came in less what went out, and never
    /// promises more than it holds.
    function test_reclaim_createsNoValueAndDestroysNone() public {
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), 100e18);
        _share(alice, 100e18);
        _share(bob, 300e18);
        _deposit(500 ether);

        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());
        tracker.reclaimStranded(address(deaf));

        assertEq(
            address(tracker).balance,
            tracker.totalDepositedNative18() - tracker.totalPaidNative18(),
            "balance drifted from deposited - paid"
        );
        uint256 owed = tracker.withdrawableDividendOf(alice) + tracker.withdrawableDividendOf(bob)
            + tracker.withdrawableDividendOf(address(deaf)) + tracker.heldNative18();
        assertLe(owed, address(tracker).balance, "promised more than held");

        tracker.withdrawDividendsFor(alice);
        tracker.withdrawDividendsFor(bob);
        assertEq(tracker.unfundedNative18(), 0);
    }

    /*//////////////////////////////////////////////////////////////////////
                            the event contract, which is how
                              anything off-chain sees any of this
    //////////////////////////////////////////////////////////////////////*/

    /// {Deposited}'s second field is `accPerShareX128`, and {_deposit} emits it
    /// on every branch - including the one where the accumulator does not move -
    /// so an indexer rebuilding holder entitlements from logs treats that event
    /// as the accumulator's sole publisher. Both new paths advance the
    /// accumulator, and an advance the indexer never sees is an entitlement it
    /// never credits: every holder silently under-reported from that block on,
    /// with correct on-chain state and a wrong UI, which is the failure mode
    /// nobody debugs quickly.
    ///
    /// Asserted by reading the logs rather than by `expectEmit` on a
    /// precomputed value, so the test cannot pass by agreeing with the same
    /// arithmetic error twice.
    function test_events_bothNewPathsPublishTheAccumulatorTheyAdvanced() public {
        // flushBank.
        _deposit(100 ether);
        _share(alice, FLOOR);

        vm.recordLogs();
        tracker.flushBank();
        assertEq(
            _lastPublishedAccumulator(vm.getRecordedLogs()),
            tracker.accPerShareX128(),
            "flushBank advanced the accumulator without publishing it"
        );

        // reclaimStranded's redistribute branch.
        DeafHolder deaf = new DeafHolder();
        _share(address(deaf), FLOOR);
        _deposit(100 ether);
        tracker.reclaimStranded(address(deaf));
        vm.warp(block.timestamp + tracker.STRANDED_GRACE());

        vm.recordLogs();
        tracker.reclaimStranded(address(deaf));
        assertEq(
            _lastPublishedAccumulator(vm.getRecordedLogs()),
            tracker.accPerShareX128(),
            "reclaimStranded advanced the accumulator without publishing it"
        );
    }

    /// @dev The `accPerShareX128` field of the last {Deposited} in the batch.
    ///      Reverts the assertion rather than returning a default when none was
    ///      emitted, so "published nothing" cannot read as "published a match".
    function _lastPublishedAccumulator(Vm.Log[] memory logs) internal pure returns (uint256 acc) {
        bytes32 sig = keccak256("Deposited(uint256,uint256)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length != 0 && logs[i].topics[0] == sig) {
                (, acc) = abi.decode(logs[i].data, (uint256, uint256));
                found = true;
            }
        }
        assertTrue(found, "no Deposited event was emitted at all");
    }

    /*//////////////////////////////////////////////////////////////////////
                       L-3 - the interface hid the exits that
                             actually work for a contract holder
    //////////////////////////////////////////////////////////////////////*/

    /// `IArgusDividendTracker` listed only the four stipend-capped paths, so an
    /// integrator coded against it concludes a contract holder's dividends are
    /// unreachable and writes off the balance. Every exit is now on the
    /// interface, and this exercises each of them THROUGH the interface type -
    /// against the old interface this file does not compile, which is the
    /// regression it is here to catch.
    function test_interface_exposesEveryExitAContractHolderCanUse() public {
        IArgusDividendTracker api = IArgusDividendTracker(address(tracker));

        // claim: the full-gas pull that reaches a holder no capped path can.
        GasHungryHolder greedy = new GasHungryHolder();
        _share(address(greedy), 100e18);
        _deposit(100 ether);
        assertEq(api.claim(address(greedy)), 100 ether);
        assertEq(address(greedy).balance, 100 ether);

        // claimTo: the holder's own rescue to an address that can receive.
        _deposit(100 ether);
        vm.prank(address(greedy));
        assertEq(api.claimTo(alice), 100 ether);
        assertEq(alice.balance, 100 ether);

        // flushBank: the banked-deposit exit that needs no further deposit.
        ArgusDividendTracker t = _clone(0);
        _deposit(t, 100 ether);
        _share(t, bob, FLOOR);
        assertEq(IArgusDividendTracker(address(t)).flushBank(), 100 ether);

        // reclaimStranded: the exit for a holder that can neither receive nor
        // call.
        DeafHolder deaf = new DeafHolder();
        _share(t, address(deaf), FLOOR);
        _deposit(t, 100 ether);
        (uint256 paid, uint256 redistributed) = IArgusDividendTracker(address(t)).reclaimStranded(address(deaf));
        assertEq(paid, 0, "a deaf holder was paid");
        assertEq(redistributed, 0, "one probe redistributed");
        assertGt(t.strandedSince(address(deaf)), 0, "the probe left no marker");
    }
}
