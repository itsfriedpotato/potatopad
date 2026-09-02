// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {IArgusDividendTracker} from "../../src/interfaces/IArgusDividendTracker.sol";
import {ArgusConstants, ArgusErrors} from "../../src/types/ArgusTypes.sol";

// ---------------------------------------------------------------- fixtures --

/// @dev Stands in for ArgusTaxToken: the only address allowed to move shares, and
///      the source the tracker lazily reads `mainPool()` from.
contract MockShareCaller {
    address public mainPool;
    bool public poolReverts;

    /// @dev The tracker resolves supply lazily off this, because at initialize
    ///      time the real token has not minted yet.
    uint256 public totalSupply = 1_000_000_000e18;

    function setTotalSupply(uint256 s) external {
        totalSupply = s;
    }

    function setMainPool(address pool) external {
        mainPool = pool;
    }

    function setPoolReverts(bool v) external {
        poolReverts = v;
    }

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

/// @dev `mainPool()` that reverts, to prove {setShare} survives a token that
///      does not answer.
contract MockRevertingPoolCaller {
    function mainPool() external pure returns (address) {
        revert("no pool");
    }

    function pushShare(address tracker, address user, uint256 balance) external {
        IArgusDividendTracker(tracker).setShare(user, balance);
    }
}

/// @dev Stands in for a payout that cannot land. In production the cause is
///      Arc's NODE-level blocklist on native value transfers, which no fork
///      reproduces - so this exercises the credit-back branch faithfully without
///      claiming to be evidence about the blocklist itself.
///      (`test/utils/Fixtures.sol` now carries an equivalent; kept local so this
///      unit suite stays independent of the fork harness.)
contract RejectingHolder {
    receive() external payable {
        revert("blocked");
    }
}

/// @dev Accepts, but only if given far more than the 30k stipend.
contract GasHungryHolder {
    uint256 public sink;

    receive() external payable {
        for (uint256 i; i < 300; ++i) {
            sink = sink + i + 1;
        }
    }
}

/// @dev Tries to be paid twice out of one settle.
contract TrackerReenterer {
    ArgusDividendTracker public tracker;
    bool public tried;
    bool public reentrySucceeded;

    function arm(ArgusDividendTracker t) external {
        tracker = t;
    }

    receive() external payable {
        if (tried) return;
        tried = true;
        try tracker.withdrawDividends() returns (uint256) {
            reentrySucceeded = true;
        } catch {}
    }
}

// ------------------------------------------------------------------- tests --

contract ArgusDividendTrackerTest is Test {
    ArgusDividendTracker internal implementation;
    ArgusDividendTracker internal tracker;
    MockShareCaller internal token;

    address internal processor = address(0xBEEF);
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCAF0);
    address internal pool = address(0x9001);

    function setUp() public {
        implementation = new ArgusDividendTracker();
        token = new MockShareCaller();

        // Deployed as a real EIP-1167 clone, because that is how it ships: an
        // `immutable` or a constructor-set value would pass a direct-deploy test
        // and be silently wrong here.
        tracker = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        tracker.initialize(address(token), processor, 0);
    }

    function _share(address user, uint256 balance) internal {
        token.pushShare(address(tracker), user, balance);
    }

    function _deposit(uint256 amountNative18) internal {
        vm.deal(processor, processor.balance + amountNative18);
        vm.prank(processor);
        tracker.deposit{value: amountNative18}();
    }

    // ------------------------------------------------------------ lifecycle --

    function test_Initialize_SetsConfigAndBaseExclusions() public view {
        assertEq(tracker.token(), address(token));
        assertEq(tracker.taxProcessor(), processor);
        assertEq(tracker.minimumShareBalance(), 0);

        assertTrue(tracker.isExcluded(address(tracker)));
        assertTrue(tracker.isExcluded(address(token)));
        assertTrue(tracker.isExcluded(processor));
        assertTrue(tracker.isExcluded(ArgusConstants.DEAD));
        assertTrue(tracker.isExcluded(address(0)));
        assertFalse(tracker.isExcluded(alice));
    }

    function test_Initialize_RevertsOnReuse() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        tracker.initialize(address(token), processor, 0);
    }

    function test_Initialize_RevertsOnZeroAddress() public {
        ArgusDividendTracker fresh = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        fresh.initialize(address(0), processor, 0);
    }

    /// @dev A clone never runs the implementation's constructor, so its
    ///      ReentrancyGuard slot is 0 rather than NOT_ENTERED. OZ's check is
    ///      `== ENTERED`, which makes that safe - but only by luck of the
    ///      implementation, so pin it.
    function test_Clone_ReentrancyGuardIsNotStuck() public {
        _share(alice, 100e18);
        _deposit(100 ether);
        vm.prank(alice);
        assertEq(tracker.withdrawDividends(), 100 ether);
    }

    // ---------------------------------------------------------- share hooks --

    function test_SetShare_OnlyToken() public {
        vm.expectRevert(ArgusErrors.OnlyToken.selector);
        vm.prank(alice);
        tracker.setShare(alice, 1e18);
    }

    function test_SetShare_MaintainsTotalSharesAbsolutely() public {
        _share(alice, 100e18);
        assertEq(tracker.totalShares(), 100e18);

        _share(bob, 50e18);
        assertEq(tracker.totalShares(), 150e18);

        // The source's delta-based supply sync cannot express this: `setShare`
        // gets an absolute balance, so the denominator is `total - old + new`.
        _share(alice, 20e18);
        assertEq(tracker.totalShares(), 70e18);
        assertEq(tracker.shareOf(alice), 20e18);

        _share(alice, 0);
        assertEq(tracker.totalShares(), 50e18);
    }

    function test_SetShare_ExcludedAddressesNeverAccrue() public {
        _share(processor, 1_000e18);
        _share(ArgusConstants.DEAD, 1_000e18);
        _share(address(token), 1_000e18);

        assertEq(tracker.totalShares(), 0);
        assertEq(tracker.shareOf(processor), 0);
    }

    function test_SetShare_SurvivesATokenThatWillNotAnswer() public {
        MockRevertingPoolCaller odd = new MockRevertingPoolCaller();
        ArgusDividendTracker t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(odd), processor, 0);

        // setShare runs inside pool.swap(). If the lazy mainPool() lookup could
        // bubble, every trade on such a token would revert.
        odd.pushShare(address(t), alice, 100e18);
        assertEq(t.shareOf(alice), 100e18);
        assertEq(t.mainPool(), address(0));
    }

    // ------------------------------------------------------- the accumulator --

    /// @notice The one that catches settling against the argument instead of the
    ///         stored share.
    /// @dev Alice's balance changes BETWEEN two deposits. She must be paid on the
    ///      OLD share for the window that closed and the NEW share for the next
    ///      one. Settling against `balance` would retroactively reprice the first
    ///      deposit at her new size - no revert, just wrong numbers.
    function test_SetShare_SettlesAgainstStoredShareNotTheArgument() public {
        _share(alice, 100e18);
        _share(bob, 100e18);

        _deposit(200 ether); // 1 native per token-unit-of-100e18: 100 each

        _share(alice, 300e18); // settles alice's first window at 100e18
        assertEq(tracker.totalShares(), 400e18);

        _deposit(400 ether); // alice 300, bob 100

        // Settling against the argument would credit alice 300 for the FIRST
        // deposit as well, and she would read 600.
        assertEq(tracker.withdrawableDividendOf(alice), 400 ether);
        assertEq(tracker.withdrawableDividendOf(bob), 200 ether);
    }

    /// @dev And the same in the shrinking direction: selling down must not
    ///      retroactively shrink what was already earned.
    function test_SetShare_ShrinkingBalanceKeepsWhatWasEarned() public {
        _share(alice, 100e18);
        _share(bob, 100e18);

        _deposit(200 ether); // 100 each

        _share(alice, 0); // alice sells out entirely
        assertEq(tracker.totalShares(), 100e18);

        _deposit(100 ether); // all of it to bob

        assertEq(tracker.withdrawableDividendOf(alice), 100 ether);
        assertEq(tracker.withdrawableDividendOf(bob), 200 ether);
    }

    function test_Deposit_NoRetroactiveRewards() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        // Bob buys AFTER the deposit. The obvious snipe has no target.
        _share(bob, 100e18);
        assertEq(tracker.withdrawableDividendOf(bob), 0);

        _deposit(200 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 200 ether);
        assertEq(tracker.withdrawableDividendOf(bob), 100 ether);
    }

    /// @dev The rule carried over verbatim from PotatoRewardToken._accrue.
    function test_Deposit_WithNoEligibleHoldersIsHeldNotBurnt() public {
        // 0.1% of a 100k supply is 100e18, so alice's stake below clears the
        // bank's release floor and this test keeps measuring banking, not the
        // floor. Deposit and share stay numerically equal, so the X128 step is
        // exact and the assertions can be.
        token.setTotalSupply(100_000e18);
        _deposit(50 ether);
        _deposit(25 ether);

        assertEq(tracker.heldNative18(), 75 ether);
        assertEq(tracker.accPerShareX128(), 0, "checkpoint must not advance");
        assertEq(address(tracker).balance, 75 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 0);

        // Whoever holds next gets the bank, together with the next deposit.
        _share(alice, 100e18);
        _deposit(25 ether);

        assertEq(tracker.heldNative18(), 0);
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether);
    }

    /// @dev The X128 step truncates by up to a wei per deposit and that wei is
    ///      deliberately STRANDED rather than carried: carrying it lets the
    ///      per-holder floor recover it a second time, and the tracker ends up
    ///      promising more than it holds. `assertLe`, not `assertEq`, is the
    ///      whole point - the direction of the inequality is the safety property.
    function test_Deposit_TruncationDustIsStrandedNotOverPromised() public {
        _share(alice, 3e18);
        _share(bob, 3e18);
        _share(carol, 3e18);

        _deposit(10 ether);
        _deposit(10 ether);
        _deposit(10 ether);

        uint256 owed = tracker.withdrawableDividendOf(alice) + tracker.withdrawableDividendOf(bob)
            + tracker.withdrawableDividendOf(carol);

        assertLe(owed, 30 ether);
        assertGe(owed, 30 ether - 10); // dust is wei-scale, not a leak
        assertEq(tracker.heldNative18(), 0);
        assertLe(owed, address(tracker).balance, "promised more than held");

        // Everyone is actually payable, including the last one out.
        tracker.withdrawDividendsFor(alice);
        tracker.withdrawDividendsFor(bob);
        tracker.withdrawDividendsFor(carol);
        assertEq(alice.balance + bob.balance + carol.balance, owed);
    }

    function test_MinimumShareBalance_FiltersDustHolders() public {
        ArgusDividendTracker t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(token), processor, 10e18);

        token.pushShare(address(t), alice, 9e18); // below the floor
        token.pushShare(address(t), bob, 10e18); // exactly at it

        assertEq(t.shareOf(alice), 0);
        assertEq(t.shareOf(bob), 10e18);
        assertEq(t.totalShares(), 10e18);
        assertFalse(t.isExcluded(alice)); // filtered by balance, not excluded

        vm.deal(processor, 100 ether);
        vm.prank(processor);
        t.deposit{value: 100 ether}();

        assertEq(t.withdrawableDividendOf(alice), 0);
        assertEq(t.withdrawableDividendOf(bob), 100 ether);

        // Crossing the floor starts accrual from that point, not before.
        token.pushShare(address(t), alice, 10e18);
        assertEq(t.shareOf(alice), 10e18);
        assertEq(t.withdrawableDividendOf(alice), 0);
    }

    // ------------------------------------- the dust filter cannot be a funnel --

    /// @notice Audit item 2. An unbounded `minimumShareBalance` set just under
    ///         supply zeroes every holder but one, and that one takes every
    ///         deposit. It looks like a dust setting in the launch config.
    function test_MinimumShareBalance_CannotBeSetToFunnelEveryDeposit() public {
        // 999.9M of a 1B supply: hostile, and indistinguishable from a typo.
        ArgusDividendTracker t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(token), processor, uint96(999_900_000e18));

        token.pushShare(address(t), alice, 1_000_000e18); // 0.1% of supply
        token.pushShare(address(t), bob, 500_000_000e18); // the intended funnel

        // Clamped to 0.1% of supply, so the ordinary holder is still eligible.
        assertEq(t.shareOf(alice), 1_000_000e18, "clamp did not apply");
        assertEq(t.totalShares(), 501_000_000e18);

        vm.deal(processor, 501 ether);
        vm.prank(processor);
        t.deposit{value: 501 ether}();

        // Pro-rata, not a funnel: without the clamp alice reads 0 and bob takes
        // all 501.
        assertApproxEqAbs(t.withdrawableDividendOf(alice), 1 ether, 1);
        assertApproxEqAbs(t.withdrawableDividendOf(bob), 500 ether, 1);
    }

    function test_MinimumShareBalance_LegitimateDustFilterIsUntouched() public {
        // 1000 tokens on a 1B supply is far under the 0.1% cap, so it applies
        // exactly as configured.
        ArgusDividendTracker t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(token), processor, uint96(1_000e18));

        token.pushShare(address(t), alice, 999e18);
        token.pushShare(address(t), bob, 1_000e18);

        assertEq(t.shareOf(alice), 0, "dust filter stopped working");
        assertEq(t.shareOf(bob), 1_000e18);
    }

    /// @dev The clamp is supply-relative, so it has to track the supply it is
    ///      given rather than a hardcoded figure.
    function test_MinimumShareBalance_ClampScalesWithSupply() public {
        token.setTotalSupply(1_000e18); // a tiny-supply launch
        ArgusDividendTracker t = ArgusDividendTracker(payable(Clones.clone(address(implementation))));
        t.initialize(address(token), processor, type(uint96).max);

        // Cap is 0.1% of 1000e18 = 1e18, so a 1e18 holder is eligible.
        token.pushShare(address(t), alice, 1e18);
        assertEq(t.shareOf(alice), 1e18);
    }

    // ---------------------------------------------- the bank cannot be taken --

    /// @notice Audit item 2, second half. `heldNative18` accrues while nobody
    ///         holds; releasing it to the first one-wei share hands that address
    ///         every dividend paid before anyone held.
    function test_HeldBank_IsNotCapturedByAOneWeiShare() public {
        _deposit(100 ether); // banked: nobody eligible yet
        assertEq(tracker.heldNative18(), 100 ether);

        // A single wei arrives first and deposits again.
        _share(alice, 1);
        _deposit(1 ether);

        // The new deposit is alice's - she is the only holder - but the BANK is
        // not, because 1 wei is nowhere near the release floor.
        assertEq(tracker.heldNative18(), 100 ether, "bank was captured");
        assertEq(tracker.withdrawableDividendOf(alice), 1 ether);
    }

    function test_HeldBank_ReleasesOnceRealHoldersExist() public {
        _deposit(100 ether);
        _share(alice, 1);
        _deposit(1 ether);
        assertEq(tracker.heldNative18(), 100 ether);

        // 0.1% of the 1B supply clears the floor.
        _share(bob, 1_000_000e18);
        _deposit(0.000001 ether);

        assertEq(tracker.heldNative18(), 0, "bank never released");
        assertGt(tracker.withdrawableDividendOf(bob), 99 ether);
    }

    /// @notice The floor must not become a permanent lock. Three of this audit's
    ///         findings are "value unrecoverable with no owner"; a release rule
    ///         with no exit would be a fourth.
    function test_HeldBank_CannotBeStrandedForever() public {
        _deposit(100 ether);
        _share(alice, 1); // never reaches the floor
        _deposit(1 ether);
        assertEq(tracker.heldNative18(), 100 ether, "premise: floor not met");

        // Wait out the window.
        vm.warp(block.timestamp + 7 days);
        _deposit(1 ether);

        assertEq(tracker.heldNative18(), 0, "bank stranded past the window");
        assertGe(tracker.withdrawableDividendOf(alice), 100 ether);
    }

    function test_HeldBank_WindowRunsFromTheFirstHoldNotTheLast() public {
        _deposit(50 ether);
        vm.warp(block.timestamp + 6 days);
        _deposit(50 ether); // a later top-up must not restart the clock

        _share(alice, 1);
        vm.warp(block.timestamp + 1 days + 1);
        _deposit(1 ether);

        assertEq(tracker.heldNative18(), 0, "clock restarted on the second hold");
    }

    // ------------------------------------------------------ pool exclusion --

    /// @dev The pool holds the whole graduation LP. If it counted as a holder it
    ///      would swallow most of the first distribution into a share nobody can
    ///      claim, so the tracker learns the pool by itself rather than waiting
    ///      for someone to volunteer the gas.
    function test_Pool_IsExcludedLazilyWithoutAnyoneCallingSync() public {
        token.setMainPool(pool);

        _share(pool, 1_000_000e18);
        _share(alice, 100e18);

        assertTrue(tracker.isExcluded(pool));
        assertEq(tracker.shareOf(pool), 0);
        assertEq(tracker.totalShares(), 100e18);

        _deposit(100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether);
    }

    function test_Pool_ExcludedAfterAlreadyHoldingAShare() public {
        // Pre-graduation the token reports no pool, so the address is an
        // ordinary holder.
        _share(pool, 100e18);
        _share(alice, 100e18);
        _deposit(200 ether);
        assertEq(tracker.totalShares(), 200e18);

        token.setMainPool(pool);
        tracker.syncPool();

        assertTrue(tracker.isExcluded(pool));
        assertEq(tracker.shareOf(pool), 0);
        assertEq(tracker.totalShares(), 100e18);
        // Earned while it was still eligible, so it stays claimable rather than
        // being destroyed.
        assertEq(tracker.withdrawableDividendOf(pool), 100 ether);

        _deposit(100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 200 ether);
    }

    // ---------------------------------------------------------- withdrawals --

    function test_WithdrawDividendsFor_CallerPaysGasHolderGetsPaid() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        uint256 before = alice.balance;
        vm.prank(bob); // a stranger, or our trigger bot
        uint256 paid = tracker.withdrawDividendsFor(alice);

        assertEq(paid, 100 ether);
        assertEq(alice.balance - before, 100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 0);
        assertEq(tracker.totalPaidNative18(), 100 ether);
    }

    function test_WithdrawDividends_SelfClaim() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        vm.prank(alice);
        assertEq(tracker.withdrawDividends(), 100 ether);
        assertEq(alice.balance, 100 ether);
    }

    function test_Withdraw_FailedPayoutCreditsBackAndDoesNotRevert() public {
        RejectingHolder blocked = new RejectingHolder();
        _share(address(blocked), 100e18);
        _deposit(100 ether);

        vm.expectEmit(true, false, false, true, address(tracker));
        emit IArgusDividendTracker.ClaimFailed(address(blocked), 100 ether);
        uint256 paid = tracker.withdrawDividendsFor(address(blocked));

        assertEq(paid, 0);
        assertEq(address(blocked).balance, 0);
        // Still owed, still claimable later: the credit came back rather than
        // being consumed.
        assertEq(tracker.withdrawableDividendOf(address(blocked)), 100 ether);
        assertEq(tracker.totalPaidNative18(), 0);
        assertEq(address(tracker).balance, 100 ether);
    }

    /// @dev This used to assert only that the balance was preserved, which made
    ///      it pass while the value was permanently unreachable. Preserved is not
    ///      the property worth testing - PAYABLE is. Every automation path is
    ///      stipend-capped and cannot reach this holder; {claim} must.
    function test_Withdraw_GasHungryRecipientIsUnreachableByEveryCappedPath() public {
        GasHungryHolder greedy = new GasHungryHolder();
        _share(address(greedy), 100e18);
        _deposit(100 ether);

        // The keeper push.
        assertEq(tracker.withdrawDividendsFor(address(greedy)), 0);

        // The batch.
        address[] memory batch = new address[](1);
        batch[0] = address(greedy);
        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);
        assertEq(paid, 0);
        assertEq(skipped, 1);

        // And the holder calling for itself, with a full transaction of gas: the
        // stipend is inside the contract, so no caller can raise it.
        vm.prank(address(greedy));
        assertEq(tracker.withdrawDividends(), 0);

        assertEq(address(greedy).balance, 0);
        assertEq(tracker.withdrawableDividendOf(address(greedy)), 100 ether);
    }

    /// @notice The unreachable-dividends regression. Without {claim} the value
    ///         above is stranded forever: no owner, no sweep, non-upgradeable
    ///         clone.
    /// @dev The holders this hits are not exotic - a DAO treasury, a vault, a
    ///      4337 account - and they are exactly the addresses holding the largest
    ///      balances, so the stranded amounts would be the biggest ones.
    function test_Claim_ReachesAHolderNoCappedPathCan() public {
        GasHungryHolder greedy = new GasHungryHolder();
        _share(address(greedy), 100e18);
        _deposit(100 ether);

        assertEq(tracker.withdrawDividendsFor(address(greedy)), 0, "premise: capped path fails");

        // Permissionless, like every other claim path: a stranger pays the gas.
        vm.prank(bob);
        assertEq(tracker.claim(address(greedy)), 100 ether);

        assertEq(address(greedy).balance, 100 ether);
        assertEq(tracker.withdrawableDividendOf(address(greedy)), 0);
        assertEq(tracker.totalPaidNative18(), 100 ether);
        assertEq(address(tracker).balance, 0);
    }

    function test_Claim_RevertsWhenNothingIsOwed() public {
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.claim(alice);
    }

    function test_Claim_RevertsOnTheZeroAddress() public {
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        tracker.claim(address(0));
    }

    /// @dev A holder that cannot be paid at ANY gas limit. {claim} reverts rather
    ///      than crediting back, so the caller learns it failed; the dividends
    ///      stay owed.
    function test_Claim_RevertsWhenTheHolderCannotBePaidAtAll() public {
        RejectingHolder blocked = new RejectingHolder();
        _share(address(blocked), 100e18);
        _deposit(100 ether);

        vm.expectRevert(ArgusDividendTracker.PayoutFailed.selector);
        tracker.claim(address(blocked));

        assertEq(tracker.withdrawableDividendOf(address(blocked)), 100 ether);
        assertEq(address(tracker).balance, 100 ether);
    }

    /// @dev {claim} forwards all gas, so it is the tracker's only real reentrancy
    ///      surface.
    function test_Claim_ReentrancyIsBlocked() public {
        TrackerReenterer attacker = new TrackerReenterer();
        attacker.arm(tracker);

        _share(address(attacker), 100e18);
        _deposit(100 ether);

        assertEq(tracker.claim(address(attacker)), 100 ether);

        assertTrue(attacker.tried(), "the reentrant call was never attempted");
        assertFalse(attacker.reentrySucceeded());
        assertEq(address(attacker).balance, 100 ether, "paid exactly once");
        assertEq(tracker.withdrawableDividendOf(address(attacker)), 0);
    }

    function test_Withdraw_NothingOwedIsANoOp() public {
        assertEq(tracker.withdrawDividendsFor(alice), 0);
        assertEq(tracker.withdrawDividendsFor(address(0)), 0);
    }

    function test_Withdraw_CannotBePaidTwice() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        tracker.withdrawDividendsFor(alice);
        assertEq(tracker.withdrawDividendsFor(alice), 0);
        assertEq(alice.balance, 100 ether);
    }

    function test_Withdraw_ReentrantRecipientIsPaidExactlyOnce() public {
        TrackerReenterer attacker = new TrackerReenterer();
        attacker.arm(tracker);

        _share(address(attacker), 100e18);
        _deposit(100 ether);

        tracker.withdrawDividendsFor(address(attacker));

        assertTrue(attacker.tried());
        assertFalse(attacker.reentrySucceeded());
        assertEq(address(attacker).balance, 100 ether);
        assertEq(address(tracker).balance, 0);
        assertEq(tracker.withdrawableDividendOf(address(attacker)), 0);
    }

    // ------------------------------------------------ blocklist recovery --

    /// @notice Audit item 5. A holder that cannot RECEIVE can still SIGN, so it
    ///         rescues its own dividends to an address that can.
    /// @dev Without this the value is unrecoverable: every other path pays the
    ///      holder itself, and there is no owner, no sweep and no upgrade.
    function test_ClaimTo_RescuesDividendsForAHolderThatCannotReceive() public {
        RejectingHolder blocked = new RejectingHolder();
        _share(address(blocked), 100e18);
        _deposit(100 ether);

        // Every existing path fails: capped push parks it, full-gas pull reverts.
        assertEq(tracker.withdrawDividendsFor(address(blocked)), 0);
        vm.expectRevert(ArgusDividendTracker.PayoutFailed.selector);
        tracker.claim(address(blocked));

        // The holder signs for itself and nominates a reachable address.
        vm.prank(address(blocked));
        assertEq(tracker.claimTo(alice), 100 ether);

        assertEq(alice.balance, 100 ether);
        assertEq(tracker.withdrawableDividendOf(address(blocked)), 0);
        assertEq(address(tracker).balance, 0);
    }

    /// @dev The narrowness is the point: it moves only the caller's own value.
    function test_ClaimTo_CannotTouchAnotherHoldersDividends() public {
        _share(alice, 100e18);
        _share(bob, 100e18);
        _deposit(200 ether);

        vm.prank(bob);
        assertEq(tracker.claimTo(carol), 100 ether);

        // Bob moved bob's, not alice's.
        assertEq(carol.balance, 100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether);
    }

    /// @dev It redirects value ALREADY settled, never where future dividends
    ///      accrue - so it is repeatable, not a permanent reassignment.
    function test_ClaimTo_DoesNotRedirectFutureAccrual() public {
        _share(alice, 100e18);
        _deposit(100 ether);

        vm.prank(alice);
        tracker.claimTo(bob);
        assertEq(bob.balance, 100 ether);

        // Alice still holds her share and still earns to herself.
        _deposit(100 ether);
        assertEq(tracker.withdrawableDividendOf(alice), 100 ether);
        assertEq(bob.balance, 100 ether, "future accrual was redirected");
    }

    function test_ClaimTo_RevertsWithNothingOwed() public {
        vm.prank(alice);
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        tracker.claimTo(bob);
    }

    function test_ClaimTo_RevertsOnTheZeroDestination() public {
        _share(alice, 100e18);
        _deposit(100 ether);
        vm.prank(alice);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        tracker.claimTo(address(0));
    }

    // ---------------------------------------------------------------- batch --

    function test_Distribute_OneRevertingHolderDoesNotAbortTheRest() public {
        RejectingHolder blocked = new RejectingHolder();

        _share(alice, 100e18);
        _share(address(blocked), 100e18);
        _share(bob, 100e18);
        _deposit(300 ether);

        address[] memory batch = new address[](4);
        batch[0] = alice;
        batch[1] = address(blocked); // reverts on receive
        batch[2] = address(0); // skipped outright
        batch[3] = bob;

        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);

        assertEq(paid, 200 ether);
        assertEq(skipped, 2);
        assertEq(alice.balance, 100 ether);
        assertEq(bob.balance, 100 ether);
        assertEq(tracker.withdrawableDividendOf(address(blocked)), 100 ether);
    }

    function test_Distribute_RevertsAboveMaxBatch() public {
        address[] memory batch = new address[](201);
        vm.expectRevert(ArgusDividendTracker.BatchTooLarge.selector);
        tracker.distributeDividend(batch);
    }

    function test_Distribute_FullBatchOfTwoHundred() public {
        address[] memory batch = new address[](200);
        for (uint256 i; i < 200; ++i) {
            batch[i] = address(uint160(0x10000 + i));
            _share(batch[i], 1e18);
        }
        _deposit(200 ether);

        (uint256 paid, uint256 skipped) = tracker.distributeDividend(batch);
        assertEq(paid, 200 ether);
        assertEq(skipped, 0);
        assertEq(batch[199].balance, 1 ether);
    }

    // ----------------------------------------------------------------- fuzz --

    /// @notice No value created, no value destroyed, across arbitrary interleaved
    ///         share changes, deposits and claims.
    function testFuzz_Conservation(uint96[8] calldata amounts, uint96[8] calldata balances) public {
        address[3] memory holders = [alice, bob, carol];

        for (uint256 i; i < 8; ++i) {
            _share(holders[i % 3], uint256(balances[i]));

            uint256 amount = uint256(amounts[i]);
            if (amount != 0) _deposit(amount);

            if (i % 3 == 0) tracker.withdrawDividendsFor(holders[i % 3]);
        }

        // The contract holds exactly what came in minus what went out. Nothing
        // else is possible: there is no other way for native to move.
        assertEq(
            address(tracker).balance,
            tracker.totalDepositedNative18() - tracker.totalPaidNative18(),
            "balance drifted from deposited - paid"
        );

        // And it never promises more than it holds. `<=` rather than `==`
        // because each per-holder settle truncates a few wei, which stays in the
        // contract; the failure mode that matters is the other direction, where
        // the last claimer would revert.
        uint256 owed = tracker.withdrawableDividendOf(alice) + tracker.withdrawableDividendOf(bob)
            + tracker.withdrawableDividendOf(carol) + tracker.heldNative18();
        assertLe(owed, address(tracker).balance, "promised more than held");

        // Every holder can actually be paid out.
        tracker.withdrawDividendsFor(alice);
        tracker.withdrawDividendsFor(bob);
        tracker.withdrawDividendsFor(carol);
        assertEq(tracker.unfundedNative18(), 0);
    }
}
