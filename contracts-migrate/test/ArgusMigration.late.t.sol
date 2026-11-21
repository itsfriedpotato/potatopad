// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockReentrantERC20} from "./mocks/MockReentrantERC20.sol";
import {MockSourcePool} from "./mocks/MockSwapVenues.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @notice HH5 (PRD v2.2): late claims are paid from a reserve bought at launch, at the on-time rate less the 25% penalty.
///         rate = floor(C * 1e18 / (D + L)); on-time claims draw D * rate, late claims L * rate, neither the other's.
///         test/fork/Portal9Migration.fork.t.sol runs the same flow on Arc's real pools.
contract ArgusMigrationLateTest is MigrationTestBase {
    uint256 internal constant RATE = 2e18;
    /// The default tree: alice 1,000, bob 500, carol 250; alice deposits 400 and bob 100 on time. The neutral root (every snapshot
    /// balance unchanged) then has L = 600 + 400 + 250 = 1,250, and at rate 2 the launch must deliver C = 2 * (500 + 1,250) = 3,500.
    uint256 internal constant D = 500e18;
    uint256 internal constant L = 1_250e18;
    uint256 internal constant C = 3_500e18;

    event LateClaimed(address indexed holder, uint256 oldIn, uint256 gross, uint256 payout, uint256 penalty);
    event NewTokenDeposited(address indexed newToken, uint256 credited, uint256 rateWad, uint256 burnAt);
    event EligibilityRootAdded(uint256 indexed index, bytes32 root, uint64 checkpointBlock, uint256 lateTotal);

    function setUp() public {
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _fund(alice, ALICE_SNAP * 2);
        _fund(bob, BOB_SNAP * 2);
        _fund(carol, CAROL_SNAP * 2);
        _fund(mallory, 1_000e18);
    }

    function _toWithdrawn() internal {
        _open();
        _deposit(alice, 400e18);
        _deposit(bob, 100e18);
        _warpToDepositEnd();
        _withdraw();
    }

    function _toClaiming() internal {
        _toWithdrawn();
        assertEq(_depositNewAtRate(RATE), C);
    }

    // ---- the rate and the two ring-fences ------------------------------------------------------

    function test_HH5_rateIsCOverDPlusL_andBothShareAreRingFenced() public {
        _toWithdrawn();
        _addNeutralRoot(mig);
        assertEq(mig.latestLateTotal(), L);
        newT.mint(owner, C);
        vm.startPrank(owner);
        newT.approve(address(mig), C);
        vm.expectEmit(address(mig));
        emit NewTokenDeposited(address(newT), C, RATE, block.timestamp + CLAIM_DURATION);
        mig.depositNewToken(address(newT), C, RATE);
        vm.stopPrank();
        assertEq(mig.rateWad(), RATE);
        assertEq(mig.lateTotal(), L);
        assertEq(mig.outstanding(), D * RATE / 1e18, "on-time: D * rate");
        assertEq(mig.lateReserveInitial(), L * RATE / 1e18, "late: L * rate");
        assertEq(mig.lateReserve(), 2_500e18);
        assertEq(mig.newTokenDeposited(), mig.outstanding() + mig.lateReserve(), "no dust at an exact rate");
    }

    function test_HH5_rateIsTheFloor_andTheDustStaysForTheBurn() public {
        _toWithdrawn();
        // C = 1,000 over D + L = 1,750: the rate is floor(1e21 * 1e18 / 1.75e21) = 571428571428571428.
        uint256 rate = uint256(1_000e18) * 1e18 / (D + L);
        assertEq(rate, 571428571428571428);
        _depositNew(1_000e18);
        assertEq(mig.rateWad(), rate);
        uint256 dust = 1_000e18 - mig.outstanding() - mig.lateReserve();
        assertLe(dust, (D + L) / 1e18 + 2, "dust is at most (D + L) / 1e18 + 2 base units");
        assertEq(newT.balanceOf(address(mig)), mig.outstanding() + mig.lateReserve() + dust);
    }

    function test_HH5_rateMismatch_eitherWay_isRefused() public {
        _toWithdrawn();
        _addNeutralRoot(mig);
        newT.mint(owner, C);
        vm.startPrank(owner);
        newT.approve(address(mig), C);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.RateMismatch.selector, RATE + 1, RATE));
        mig.depositNewToken(address(newT), C, RATE + 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.RateMismatch.selector, RATE - 1, RATE));
        mig.depositNewToken(address(newT), C, RATE - 1);
        // A signer who typed the amount one token short gets the other side of the same refusal.
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.RateMismatch.selector, RATE, (C - 1e18) * 1e18 / (D + L)));
        mig.depositNewToken(address(newT), C - 1e18, RATE);
        mig.depositNewToken(address(newT), C, RATE);
        vm.stopPrank();
    }

    function test_HH5_depositNewToken_needsARoot() public {
        autoNeutralRoot = false;
        _toWithdrawn();
        newT.mint(owner, C);
        vm.startPrank(owner);
        newT.approve(address(mig), C);
        vm.expectRevert(ArgusMigration.NoEligibilityRoot.selector);
        mig.depositNewToken(address(newT), C, RATE);
        vm.stopPrank();
        vm.expectRevert(ArgusMigration.NoEligibilityRoot.selector);
        mig.latestLateTotal();
    }

    function test_HH5_usesTheLatestRootsLateTotal() public {
        _toWithdrawn();
        _addNeutralRoot(mig);
        // A second root lowers carol to 50: L drops by 200.
        address[] memory hs = new address[](3);
        uint256[] memory as_ = new uint256[](3);
        (hs[0], hs[1], hs[2]) = (alice, bob, carol);
        (as_[0], as_[1], as_[2]) = (ALICE_SNAP, BOB_SNAP, 50e18);
        _addRoot(mig, hs, as_);
        assertEq(mig.latestLateTotal(), L - 200e18);
        autoNeutralRoot = false;
        _depositNewAtRate(RATE);
        assertEq(mig.lateTotal(), L - 200e18);
        assertEq(mig.lateReserve(), (L - 200e18) * 2);
    }

    function test_HH5_nothingToMigrate_isRefused() public {
        // Nobody deposited and the root says nobody held through the sale: D + L = 0.
        _open();
        _warpToDepositEnd();
        _withdraw();
        address[] memory hs = new address[](3);
        uint256[] memory zeros = new uint256[](3);
        (hs[0], hs[1], hs[2]) = (alice, bob, carol);
        _addRoot(mig, hs, zeros);
        newT.mint(owner, 1e18);
        vm.startPrank(owner);
        newT.approve(address(mig), 1e18);
        vm.expectRevert(ArgusMigration.NothingToMigrate.selector);
        mig.depositNewToken(address(newT), 1e18, 1);
        vm.stopPrank();
    }

    function test_HH5_zeroRate_isRefused() public {
        _toWithdrawn();
        _addNeutralRoot(mig);
        newT.mint(owner, 1);
        vm.startPrank(owner);
        newT.approve(address(mig), 1);
        vm.expectRevert(ArgusMigration.ZeroRate.selector);
        mig.depositNewToken(address(newT), 1, 0);
        vm.stopPrank();
    }

    function test_HH5_noOnTimeDeposits_everythingIsTheLateReserve() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        _depositNewAtRate(RATE);
        assertEq(mig.outstanding(), 0);
        assertEq(mig.lateTotal(), ALICE_SNAP + BOB_SNAP + CAROL_SNAP);
        assertEq(mig.lateReserve(), (ALICE_SNAP + BOB_SNAP + CAROL_SNAP) * 2);
        _late(carol, CAROL_SNAP);
        assertEq(newT.balanceOf(carol), CAROL_SNAP * 2 * 3 / 4);
    }

    // ---- the late claim ------------------------------------------------------------------------

    function test_HH5_lateClaim_paysExactly75PercentOfTheOnTimeRate() public {
        _toClaiming();
        vm.expectEmit(address(mig));
        emit LateClaimed(carol, 100e18, 200e18, 150e18, 50e18);
        _late(carol, 100e18);
        assertEq(newT.balanceOf(carol), 150e18, "0.75 * 2 new per old");
        assertEq(oldT.balanceOf(DEAD), 100e18, "the late claimer's old tokens went to 0x...dEaD");
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(mig.lateDeposited(carol), 100e18);
        assertEq(mig.totalLateDeposited(), 100e18);
        assertEq(mig.totalLatePaid(), 150e18);
        assertEq(mig.totalPenaltyHeld(), 50e18);
        assertEq(mig.lateReserve(), 2_500e18 - 200e18, "the reserve lost the full credited * rate");
        assertEq(mig.outstanding(), 1_000e18, "on-time untouched");
        (uint256 g, uint256 pay, uint256 pen) = mig.latePayoutOf(100e18);
        assertEq(g, 200e18);
        assertEq(pay, 150e18);
        assertEq(pen, 50e18);
    }

    function test_HH5_lateClaim_touchesNoPoolAndNoUsdc() public {
        _toClaiming();
        uint256 poolOld = oldT.balanceOf(address(pool));
        uint256 poolUsdc = usdc.balanceOf(address(pool));
        _late(carol, CAROL_SNAP);
        assertEq(oldT.balanceOf(address(pool)), poolOld);
        assertEq(usdc.balanceOf(address(pool)), poolUsdc);
        assertEq(usdc.balanceOf(address(mig)), 0);
    }

    function test_HH5_onTimeAndLateRatesAreTheSameRateLessThePenalty_atEveryTurnout() public {
        // A depositor's 1 old token pays rate; a late claimer's pays 0.75 * rate, whoever claims first.
        _toClaiming();
        _late(carol, 1e18);
        vm.prank(alice);
        mig.claim();
        assertEq(newT.balanceOf(alice), 400e18 * RATE / 1e18);
        assertEq(newT.balanceOf(carol) * 4, RATE * 3);
    }

    function test_HH5_everyQuotaFitsTheReserve_andOnlyRoundingIsLeft() public {
        _toClaiming();
        // Every non-deposited old token held through the sale is claimed late, in odd sizes.
        _late(carol, 1);
        _late(carol, CAROL_SNAP - 1);
        _late(alice, 333e18 + 7);
        _late(alice, ALICE_SNAP - 400e18 - (333e18 + 7));
        _late(bob, BOB_SNAP - 100e18);
        assertEq(mig.totalLateDeposited(), L);
        assertLe(mig.lateReserve(), 5, "at most one base unit per claim is left: the sum of floors is at most the floor of the sum");
        assertEq(mig.outstanding(), 1_000e18);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(mig.outstanding(), 0);
        assertEq(newT.balanceOf(address(mig)), mig.lateReserve() + mig.totalPenaltyHeld());
    }

    function test_HH5_onTimeClaimsNeverDrawTheReserve() public {
        _toClaiming();
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(mig.lateReserve(), 2_500e18);
        _late(carol, CAROL_SNAP);
        _late(alice, 600e18);
        _late(bob, 400e18);
        assertEq(mig.lateReserve(), 0);
    }

    function test_HH5_lateClaimsNeverDrawOnTimeTokens() public {
        _toClaiming();
        _late(carol, CAROL_SNAP);
        _late(alice, 600e18);
        _late(bob, 400e18);
        assertEq(mig.outstanding(), 1_000e18);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(newT.balanceOf(alice), 800e18 + 900e18);
        assertEq(newT.balanceOf(bob), 200e18 + 600e18);
    }

    /// The reserve can never be overdrawn. If the Safe states an L below the real quotas, the late claim that would overdraw it is
    /// refused (no first come, first served into anyone else's tokens), and on-time claims are untouched.
    function test_HH5_aReserveTooSmall_refusesTheClaimThatWouldOverdrawIt() public {
        _toWithdrawn();
        _addRootWithLate(mig, holders, snaps, 100e18);
        autoNeutralRoot = false;
        _depositNewAtRate(RATE);
        assertEq(mig.lateReserve(), 200e18);
        _late(carol, 60e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.LateReserveExhausted.selector, 80e18, 82e18));
        mig.lateDepositAndClaim(41e18, CAROL_SNAP, p, e);
        _late(carol, 40e18);
        assertEq(mig.lateReserve(), 0);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(mig.outstanding(), 0);
    }

    function test_HH5_aFullyClaimedReserve_refusesTheNextLateClaim() public {
        _toClaiming();
        _late(carol, CAROL_SNAP);
        _late(alice, 600e18);
        _late(bob, 400e18);
        assertEq(mig.lateReserve(), 0);
        // mallory isn't in the snapshot: the proof refuses first. A holder with no quota left is refused by the limit.
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, CAROL_SNAP, CAROL_SNAP, 1e18));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
    }

    function test_HH5_lastSecond_andAtBurnAt() public {
        _toClaiming();
        vm.warp(mig.burnAt() - 1);
        _late(carol, 1e18);
        vm.warp(mig.burnAt());
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowClosed.selector, mig.burnAt()));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
    }

    function test_HH5_revert_wrongPhases() public {
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory none = new ArgusMigration.EligibilityProof[](0);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Created));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, none);
        _toWithdrawn();
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Withdrawn));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, none);
    }

    function test_HH5_revert_invalidProof_and_zeroAmount() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.lateDepositAndClaim(0, CAROL_SNAP, p, e);
    }

    /// 1 raw old token at rate 2 draws 2 raw, and 75% of 2 floors to 1: paid. At a rate of 1 it floors to 0: refused, and the holder
    /// keeps the token.
    function test_HH5_revert_zeroPayout() public {
        _toWithdrawn();
        _depositNew(D + L);
        assertEq(mig.rateWad(), 1e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroPayout.selector);
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, e);
        assertEq(mig.lateDeposited(carol), 0);
        _late(carol, 2);
        assertEq(newT.balanceOf(carol), 1);
    }

    // ---- the HH3 limit is unchanged and runs first ---------------------------------------------

    function test_HH5_cap_onTimeDepositorMayLateDepositTheRest() public {
        _toClaiming();
        _late(alice, ALICE_SNAP - 400e18);
        assertEq(mig.lateDeposited(alice), 600e18);
        assertEq(mig.entitlementOf(alice), 800e18, "the on-time entitlement counts only the on-time deposit");
    }

    function test_HH5_cap_onePastIt_countingOnTimeAndEarlierLate() public {
        _toClaiming();
        _late(alice, 500e18);
        _late(alice, 100e18);
        bytes32[] memory p = _proofOf(alice);
        ArgusMigration.EligibilityProof[] memory e = _elig(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, ALICE_SNAP, ALICE_SNAP, 1));
        mig.lateDepositAndClaim(1, ALICE_SNAP, p, e);
    }

    function testFuzz_HH5_capAcrossOnTimeAndLate(uint256 onTimeSeed, uint256 firstSeed) public {
        _open();
        uint256 onTime = bound(onTimeSeed, 1e6, ALICE_SNAP - 1);
        _deposit(alice, onTime);
        _warpToDepositEnd();
        _withdraw();
        _depositNewAtRate(RATE);
        uint256 room = ALICE_SNAP - onTime;
        uint256 first = bound(firstSeed, 0, room);
        if (first > 0) _late(alice, first);
        uint256 rest = room - first;
        bytes32[] memory p = _proofOf(alice);
        ArgusMigration.EligibilityProof[] memory e = _elig(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, ALICE_SNAP, onTime + first, rest + 1));
        mig.lateDepositAndClaim(rest + 1, ALICE_SNAP, p, e);
        if (rest > 0) _late(alice, rest);
        assertEq(mig.deposited(alice) + mig.lateDeposited(alice), ALICE_SNAP);
    }

    // ---- lateTotal on the roots ----------------------------------------------------------------

    function test_HH5_lateTotalRises_isRefused_equalAndLowerAreNot() public {
        _toWithdrawn();
        _addRootWithLate(mig, holders, snaps, 1_000e18);
        bytes32 r = keccak256("any root");
        vm.roll(block.number + 1);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.LateTotalRises.selector, 1_000e18, 1_000e18 + 1));
        mig.addEligibilityRoot(r, uint64(block.number - 1), 1_000e18 + 1);
        vm.prank(owner);
        vm.expectEmit(address(mig));
        emit EligibilityRootAdded(1, r, uint64(block.number - 1), 1_000e18);
        mig.addEligibilityRoot(r, uint64(block.number - 1), 1_000e18);
        vm.prank(owner);
        mig.addEligibilityRoot(r, uint64(block.number - 1), 999e18);
        (,, uint256 late) = mig.eligibilityRoots(2);
        assertEq(late, 999e18);
        assertEq(mig.latestLateTotal(), 999e18);
    }

    function test_HH5_aRootAfterLaunch_lowersLimits_andChangesNothingReserved() public {
        _toClaiming();
        address[] memory hs = new address[](3);
        uint256[] memory as_ = new uint256[](3);
        (hs[0], hs[1], hs[2]) = (alice, bob, carol);
        (as_[0], as_[1], as_[2]) = (ALICE_SNAP, BOB_SNAP, 10e18);
        _addRoot(mig, hs, as_);
        assertEq(mig.lateReserve(), 2_500e18);
        assertEq(mig.lateTotal(), L);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 10e18, 0, 11e18));
        mig.lateDepositAndClaim(11e18, CAROL_SNAP, p, e);
        _late(carol, 10e18);
    }

    // ---- burnAll at day 90 ---------------------------------------------------------------------

    function test_HH5_burnAll_burnsTheUnclaimedReserve_thePenalties_andTheDust_exactly() public {
        _toWithdrawn();
        _depositNew(1_000e18); // a rate with dust
        uint256 rate = mig.rateWad();
        vm.prank(alice);
        mig.claim();
        _late(carol, 100e18);
        (uint256 gross, uint256 payout, uint256 penalty) = _expectLate(100e18, PENALTY);
        assertEq(newT.balanceOf(carol), payout);
        vm.warp(mig.burnAt());
        uint256 left = newT.balanceOf(address(mig));
        uint256 bobOwed = 100e18 * rate / 1e18;
        uint256 dust = 1_000e18 - (D * rate / 1e18) - (L * rate / 1e18);
        assertEq(left, (mig.outstanding()) + mig.lateReserve() + penalty + dust);
        assertEq(mig.lateReserve(), L * rate / 1e18 - gross);
        assertEq(mig.outstanding(), D * rate / 1e18 - 400e18 * rate / 1e18);
        assertGe(mig.outstanding(), bobOwed);
        mig.burnAll();
        assertEq(newT.balanceOf(DEAD), left);
        assertEq(newT.balanceOf(address(mig)), 0);
        assertEq(mig.lateReserve(), 0);
        assertEq(mig.totalPenaltyHeld(), 0);
        assertEq(mig.outstanding(), 0);
        // Every new token is accounted for: claimed + paid late + burned.
        assertEq(mig.totalClaimed() + mig.totalLatePaid() + newT.balanceOf(DEAD), 1_000e18);
        assertEq(oldT.balanceOf(DEAD), 100e18, "the late claimer's old tokens, burned at the claim");
    }

    // ---- reentrancy ----------------------------------------------------------------------------

    /// A reentrant old token tries a second late claim on the pull, and again on the transfer to 0x...dEaD.
    function test_HH5_reentrantOldToken_blockedByGuard_onBothTransfers() public {
        for (uint256 which; which < 2; which++) {
            MockReentrantERC20 evil = new MockReentrantERC20();
            MockSourcePool evilPool = new MockSourcePool(address(evil), address(usdc), 1e6);
            ArgusMigration m = new ArgusMigration(address(evil), address(usdc), address(evilPool), address(portal), owner, 1 days, 90 days, 2_500, 1 days);
            vm.prank(owner);
            m.openDeposits(root, SNAPSHOT_BLOCK, URI);
            vm.warp(block.timestamp + 1 days);
            vm.prank(owner);
            m.withdrawDeposits(owner);
            _addNeutralRoot(m);
            uint256 amount = (ALICE_SNAP + BOB_SNAP + CAROL_SNAP) * RATE / 1e18;
            newT.mint(owner, amount);
            vm.startPrank(owner);
            newT.approve(address(m), amount);
            m.depositNewToken(address(newT), amount, RATE);
            vm.stopPrank();

            evil.mint(carol, CAROL_SNAP);
            vm.prank(carol);
            evil.approve(address(m), type(uint256).max);
            bytes32[] memory p = _proofOf(carol);
            ArgusMigration.EligibilityProof[] memory e = _elig(carol);
            bytes memory reenter = abi.encodeCall(m.lateDepositAndClaim, (1e18, CAROL_SNAP, p, e));
            // MockReentrantERC20 fires once per arm, on the next transfer. which == 0: that is the pull. which == 1: the pull's trigger
            // only re-arms the token (a call to itself), so the re-entry fires on the next transfer, the forward to 0x...dEaD.
            if (which == 0) evil.arm(address(m), reenter);
            else evil.arm(address(evil), abi.encodeCall(evil.arm, (address(m), reenter)));
            vm.prank(carol);
            m.lateDepositAndClaim(10e18, CAROL_SNAP, p, e);
            assertTrue(evil.attempted());
            assertFalse(evil.callbackSucceeded());
            assertEq(bytes4(evil.callbackResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
            assertEq(m.lateDeposited(carol), 10e18, "only the outer call counted");
            assertEq(evil.balanceOf(DEAD), 10e18);
            assertEq(evil.balanceOf(address(m)), 0);
            assertEq(newT.balanceOf(carol), 15e18 * (which + 1), "15 paid by the outer call each round");
        }
    }

    /// A reentrant new token re-enters on the payout transfer: the guard holds, and the books match.
    function test_HH5_reentrantNewToken_onThePayout_blockedByGuard() public {
        MockReentrantERC20 evilNew = new MockReentrantERC20();
        portal.setLaunch(address(evilNew), address(usdc), HOOK);
        _toWithdrawn();
        _addNeutralRoot(mig);
        evilNew.mint(owner, C);
        vm.startPrank(owner);
        evilNew.approve(address(mig), C);
        mig.depositNewToken(address(evilNew), C, RATE);
        vm.stopPrank();
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        evilNew.arm(address(mig), abi.encodeCall(mig.lateDepositAndClaim, (1e18, CAROL_SNAP, p, e)));
        vm.prank(carol);
        mig.lateDepositAndClaim(10e18, CAROL_SNAP, p, e);
        assertTrue(evilNew.attempted());
        assertFalse(evilNew.callbackSucceeded());
        assertEq(bytes4(evilNew.callbackResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(mig.lateDeposited(carol), 10e18);
        assertEq(evilNew.balanceOf(carol), 15e18);
    }

    // ---- other old-token shapes and penalties --------------------------------------------------

    /// A fee-on-transfer old token: the claim is credited with what arrived, and that is what goes to 0x...dEaD (less the token's own
    /// fee on the way). The payout follows the credit.
    function test_HH5_feeOnTransferOldToken_isCreditedWhatArrived() public {
        _deployBase(18, 100, 18, PENALTY); // 1% fee on every transfer
        _defaultTree();
        _fund(carol, CAROL_SNAP * 2);
        _open();
        _warpToDepositEnd();
        _withdraw();
        _depositNewAtRate(RATE);
        _late(carol, 100e18);
        assertEq(mig.lateDeposited(carol), 99e18);
        assertEq(newT.balanceOf(carol), 99e18 * 2 * 3 / 4);
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(oldT.balanceOf(DEAD), 99e18 - 99e18 / 100);
    }

    function testFuzz_HH5_exactSplit(uint256 amountSeed, uint256 cSeed, uint16 penaltySeed) public {
        uint16 penalty = uint16(bound(penaltySeed, 0, 5_000));
        _deployBase(18, 0, 18, penalty);
        _defaultTree();
        _fund(carol, CAROL_SNAP);
        _open();
        _warpToDepositEnd();
        _withdraw();
        uint256 c = bound(cSeed, 1_750e18 / 1e9, 1e30);
        _depositNew(c);
        uint256 rate = mig.rateWad();
        uint256 amount = bound(amountSeed, 1, CAROL_SNAP);
        uint256 gross = amount * rate / 1e18;
        uint256 payout = gross * (10_000 - penalty) / 10_000;
        if (payout == 0) {
            bytes32[] memory p = _proofOf(carol);
            ArgusMigration.EligibilityProof[] memory e = _elig(carol);
            vm.prank(carol);
            vm.expectRevert(ArgusMigration.ZeroPayout.selector);
            mig.lateDepositAndClaim(amount, CAROL_SNAP, p, e);
            return;
        }
        _late(carol, amount);
        assertEq(newT.balanceOf(carol), payout);
        assertEq(mig.totalPenaltyHeld(), gross - payout);
        assertEq(mig.lateReserve(), mig.lateReserveInitial() - gross);
        assertEq(newT.balanceOf(address(mig)), c - payout);
    }
}
