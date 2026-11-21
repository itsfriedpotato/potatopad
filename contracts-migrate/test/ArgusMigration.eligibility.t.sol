// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MerkleHelper} from "./utils/MerkleHelper.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @notice HH3 (M, 2026-11-20; PRD v2.1), Review 10's C1. The Safe uploads balance checkpoints; a late claim is held to the
///         minimum of the snapshot balance and every checkpoint amount, less everything already deposited. An upload can only
///         lower a limit. HH5: depositNewToken needs a root, so every Claiming setup here launches on a neutral root (index 0,
///         every snapshot balance unchanged) and the test's own roots follow it; a root after launch changes no reserve, so its
///         lateTotal is the launch root's (a later root may not state more, LateTotalRises).
contract ArgusMigrationEligibilityTest is MigrationTestBase {
    uint256 internal constant RATE = 2e18;

    event EligibilityRootAdded(uint256 indexed index, bytes32 root, uint64 checkpointBlock, uint256 lateTotal);

    function setUp() public {
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _fund(alice, ALICE_SNAP * 2);
        _fund(bob, BOB_SNAP * 2);
        _fund(carol, CAROL_SNAP * 2);
        autoNeutralRoot = false;
        vm.roll(SNAPSHOT_BLOCK + 10);
    }

    /// alice deposits 400 and bob 100 on time, then Claiming at rate 2 on the neutral launch root (index 0).
    function _toClaimingNoRoot() internal {
        _open();
        _deposit(alice, 400e18);
        _deposit(bob, 100e18);
        _warpToDepositEnd();
        _withdraw();
        _addNeutralRoot(mig);
        _depositNewAtRate(RATE);
    }

    function _three(uint256 a, uint256 b, uint256 c) internal view returns (address[] memory hs, uint256[] memory amts) {
        hs = new address[](3);
        amts = new uint256[](3);
        (hs[0], hs[1], hs[2]) = (alice, bob, carol);
        (amts[0], amts[1], amts[2]) = (a, b, c);
    }

    /// A root over alice, bob and carol. Its lateTotal is what the tools would state, held to the previous root's (a root above the
    /// snapshot, which the tools never write, would otherwise state more).
    function _root(uint256 a, uint256 b, uint256 c) internal returns (uint256) {
        (address[] memory hs, uint256[] memory amts) = _three(a, b, c);
        return _rootOn(mig, hs, amts);
    }

    function _rootOn(ArgusMigration m, address[] memory hs, uint256[] memory amts) internal returns (uint256) {
        uint256 late = _lateTotalOf(m, hs, amts);
        if (m.eligibilityRootCount() != 0 && late > m.latestLateTotal()) late = m.latestLateTotal();
        return _addRootWithLate(m, hs, amts, late);
    }

    function _try(address holder, uint256 amount) internal {
        uint256 snap = _snapOf(holder);
        bytes32[] memory p = _proofOf(holder);
        ArgusMigration.EligibilityProof[] memory e = _elig(holder);
        vm.prank(holder);
        mig.lateDepositAndClaim(amount, snap, p, e);
    }

    function _limit(address holder) internal view returns (uint256 limit, uint256 already, uint256 available) {
        return mig.lateClaimLimit(holder, _snapOf(holder), _proofOf(holder), _elig(holder));
    }

    // ---- addEligibilityRoot ---------------------------------------------------------------------

    function test_HH3_tagIsTheContracts() public view {
        assertEq(mig.ELIGIBILITY_TAG(), ELIGIBILITY_TAG);
        assertEq(mig.ELIGIBILITY_TAG(), keccak256("ArgusMigration.eligibility.v1"));
        assertEq(mig.MAX_ELIGIBILITY_ROOTS(), 8);
    }

    function test_HH3_add_onlyOwner() public {
        _open();
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.addEligibilityRoot(bytes32(uint256(1)), SNAPSHOT_BLOCK, 0);
        assertEq(mig.eligibilityRootCount(), 0);
    }

    function test_HH3_add_zeroRootRefused() public {
        _open();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ZeroRoot.selector);
        mig.addEligibilityRoot(bytes32(0), SNAPSHOT_BLOCK, 0);
    }

    function test_HH3_add_emitsAndStores() public {
        _open();
        vm.expectEmit(address(mig));
        emit EligibilityRootAdded(0, bytes32(uint256(7)), SNAPSHOT_BLOCK + 1, 0);
        vm.prank(owner);
        mig.addEligibilityRoot(bytes32(uint256(7)), SNAPSHOT_BLOCK + 1, 0);
        (bytes32 r, uint64 b, uint256 late) = mig.eligibilityRoots(0);
        assertEq(late, 0);
        assertEq(r, bytes32(uint256(7)));
        assertEq(b, SNAPSHOT_BLOCK + 1);
        assertEq(mig.eligibilityRootCount(), 1);
    }

    /// Append-only: a second upload is a new index, and the first is exactly what it was. There is no other writer.
    function test_HH3_add_appendOnly() public {
        _open();
        vm.startPrank(owner);
        mig.addEligibilityRoot(bytes32(uint256(7)), SNAPSHOT_BLOCK, 0);
        mig.addEligibilityRoot(bytes32(uint256(7)), SNAPSHOT_BLOCK, 0);
        mig.addEligibilityRoot(bytes32(uint256(9)), SNAPSHOT_BLOCK + 3, 0);
        vm.stopPrank();
        assertEq(mig.eligibilityRootCount(), 3);
        (bytes32 r0, uint64 b0,) = mig.eligibilityRoots(0);
        (bytes32 r2, uint64 b2,) = mig.eligibilityRoots(2);
        assertEq(r0, bytes32(uint256(7)));
        assertEq(b0, SNAPSHOT_BLOCK);
        assertEq(r2, bytes32(uint256(9)));
        assertEq(b2, SNAPSHOT_BLOCK + 3);
        vm.expectRevert();
        mig.eligibilityRoots(3);
    }

    function test_HH3_add_capIsEight() public {
        _open();
        vm.startPrank(owner);
        for (uint256 i; i < 8; i++) {
            mig.addEligibilityRoot(bytes32(i + 1), SNAPSHOT_BLOCK, 0);
        }
        vm.expectRevert(ArgusMigration.TooManyEligibilityRoots.selector);
        mig.addEligibilityRoot(bytes32(uint256(99)), SNAPSHOT_BLOCK, 0);
        vm.stopPrank();
        assertEq(mig.eligibilityRootCount(), 8);
    }

    /// The checkpoint block is already mined: the current block is not, and neither is any later one.
    function test_HH3_add_futureBlockRefused() public {
        _open();
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.CheckpointNotPast.selector, uint64(block.number), block.number));
        mig.addEligibilityRoot(bytes32(uint256(1)), uint64(block.number), 0);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.CheckpointNotPast.selector, uint64(block.number + 1), block.number));
        mig.addEligibilityRoot(bytes32(uint256(1)), uint64(block.number + 1), 0);
        mig.addEligibilityRoot(bytes32(uint256(1)), uint64(block.number - 1), 0);
        vm.stopPrank();
    }

    function test_HH3_add_beforeSnapshotRefused() public {
        _open();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.CheckpointBeforeSnapshot.selector, SNAPSHOT_BLOCK - 1, SNAPSHOT_BLOCK));
        mig.addEligibilityRoot(bytes32(uint256(1)), SNAPSHOT_BLOCK - 1, 0);
        vm.prank(owner);
        mig.addEligibilityRoot(bytes32(uint256(1)), SNAPSHOT_BLOCK, 0);
    }

    /// From deployment: a root added in Created holds openDeposits to a snapshot at or before it.
    function test_HH3_add_inCreated_thenOpenDepositsCannotPostALaterSnapshot() public {
        vm.prank(owner);
        mig.addEligibilityRoot(bytes32(uint256(1)), SNAPSHOT_BLOCK - 1, 0);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.CheckpointBeforeSnapshot.selector, SNAPSHOT_BLOCK - 1, SNAPSHOT_BLOCK));
        mig.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.prank(owner);
        mig.openDeposits(root, SNAPSHOT_BLOCK - 1, URI);
    }

    /// Callable in Created, Open, Withdrawn and Claiming before burnAt; never at or after burnAt, Burned or Cancelled.
    function test_HH3_add_phases() public {
        vm.startPrank(owner);
        mig.addEligibilityRoot(bytes32(uint256(1)), 0, 1);
        mig.openDeposits(root, 0, URI);
        mig.addEligibilityRoot(bytes32(uint256(2)), 0, 1);
        vm.stopPrank();
        _warpToDepositEnd();
        _withdraw();
        vm.prank(owner);
        mig.addEligibilityRoot(bytes32(uint256(3)), 0, 1);
        _depositNew(1);
        vm.warp(mig.burnAt() - 1);
        vm.prank(owner);
        mig.addEligibilityRoot(bytes32(uint256(4)), 0, 1);
        uint256 burnAt = mig.burnAt();
        vm.warp(burnAt);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowClosed.selector, burnAt));
        mig.addEligibilityRoot(bytes32(uint256(5)), 0, 0);
        mig.burnAll();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Burned));
        mig.addEligibilityRoot(bytes32(uint256(5)), 0, 0);
        assertEq(mig.eligibilityRootCount(), 4);

        ArgusMigration m = _newMigration(PENALTY);
        vm.startPrank(owner);
        m.cancel();
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Cancelled));
        m.addEligibilityRoot(bytes32(uint256(1)), 0, 0);
        vm.stopPrank();
    }

    /// On-time deposits are not held to a checkpoint: only the late claim is (HH3, point 4).
    function test_HH3_onTimeDepositIgnoresCheckpoints() public {
        _open();
        _root(0, 0, 0);
        _deposit(alice, ALICE_SNAP);
        assertEq(mig.deposited(alice), ALICE_SNAP);
    }

    // ---- lateDepositAndClaim's limit ------------------------------------------------------------

    /// Before any root, the view refuses; and Claiming can't begin without one (HH5: depositNewToken reads its lateTotal).
    function test_HH3_late_noRootRefused() public {
        _open();
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory none = new ArgusMigration.EligibilityProof[](0);
        vm.expectRevert(ArgusMigration.NoEligibilityRoot.selector);
        mig.lateClaimLimit(carol, CAROL_SNAP, p, none);
        _warpToDepositEnd();
        _withdraw();
        newT.mint(owner, 1e18);
        vm.startPrank(owner);
        newT.approve(address(mig), 1e18);
        vm.expectRevert(ArgusMigration.NoEligibilityRoot.selector);
        mig.depositNewToken(address(newT), 1e18, 1);
        vm.stopPrank();
    }

    function test_HH3_late_oneRoot_limitIsTheMinimum() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 100e18); // carol held 100 of her 250 at the checkpoint
        (uint256 limit, uint256 already, uint256 available) = _limit(carol);
        assertEq(limit, 100e18);
        assertEq(already, 0);
        assertEq(available, 100e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 100e18, 0, 100e18 + 1));
        mig.lateDepositAndClaim(100e18 + 1, CAROL_SNAP, p, e);
        _try(carol, 100e18);
        assertEq(mig.lateDeposited(carol), 100e18);
    }

    /// A checkpoint above the snapshot balance can't raise the limit: the snapshot is in the minimum too.
    function test_HH3_late_checkpointAboveSnapshotDoesNotRaise() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP * 4);
        (uint256 limit,,) = _limit(carol);
        assertEq(limit, CAROL_SNAP);
    }

    function test_HH3_late_twoRoots_minimumOfBoth() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 200e18);
        _root(ALICE_SNAP, BOB_SNAP, 150e18);
        (uint256 limit,,) = _limit(carol);
        assertEq(limit, 150e18);
        // Order doesn't matter: a lower first root and a higher second still give the lower.
        ArgusMigration m2 = _newMigration(PENALTY);
        vm.startPrank(owner);
        m2.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.stopPrank();
        (address[] memory hs, uint256[] memory a1) = _three(ALICE_SNAP, BOB_SNAP, 120e18);
        (, uint256[] memory a2) = _three(ALICE_SNAP, BOB_SNAP, 240e18);
        _rootOn(m2, hs, a1);
        _rootOn(m2, hs, a2);
        vm.warp(m2.depositEnd());
        vm.prank(owner);
        m2.withdrawDeposits(owner);
        uint256 c = m2.latestLateTotal() * RATE / 1e18;
        newT.mint(owner, c);
        vm.startPrank(owner);
        newT.approve(address(m2), c);
        m2.depositNewToken(address(newT), c, RATE);
        vm.stopPrank();
        (uint256 l2,,) = m2.lateClaimLimit(carol, CAROL_SNAP, _proofOf(carol), _elig(carol));
        assertEq(l2, 120e18);
    }

    function test_HH3_late_threeRoots_minimumOfAll() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 200e18);
        _root(ALICE_SNAP, BOB_SNAP, 90e18);
        _root(ALICE_SNAP, BOB_SNAP, 180e18);
        (uint256 limit,,) = _limit(carol);
        assertEq(limit, 90e18);
        _try(carol, 90e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 90e18, 90e18, 1));
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, e);
    }

    /// A later root added after a late claim lowers what's left; it can't claw back what was already claimed.
    function test_HH3_late_laterRootOnlyLowersWhatIsLeft() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        _try(carol, 100e18);
        _root(ALICE_SNAP, BOB_SNAP, 50e18);
        (uint256 limit, uint256 already, uint256 available) = _limit(carol);
        assertEq(limit, 50e18);
        assertEq(already, 100e18);
        assertEq(available, 0, "floored at 0");
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 50e18, 100e18, 1));
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, e);
        assertEq(mig.lateDeposited(carol), 100e18);
    }

    /// An account that held nothing at the checkpoint has a leaf of 0 and can late-claim nothing.
    function test_HH3_late_zeroLeaf_claimsNothing() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 0);
        (uint256 limit,, uint256 available) = _limit(carol);
        assertEq(limit, 0);
        assertEq(available, 0);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 0, 0, 1));
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, e);
    }

    /// A partial on-time depositor late-claims exactly the rest of what it held: alice deposited 400 of 1,000 and still held
    /// 300 at the checkpoint, so the checkpoint says 700 and she may add 300.
    function test_HH3_late_partialOnTimeDepositor_getsExactlyTheRest() public {
        _toClaimingNoRoot();
        _root(400e18 + 300e18, BOB_SNAP, CAROL_SNAP);
        (uint256 limit, uint256 already, uint256 available) = _limit(alice);
        assertEq(limit, 700e18);
        assertEq(already, 400e18);
        assertEq(available, 300e18);
        bytes32[] memory p = _proofOf(alice);
        ArgusMigration.EligibilityProof[] memory e = _elig(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 700e18, 400e18, 300e18 + 1));
        mig.lateDepositAndClaim(300e18 + 1, ALICE_SNAP, p, e);
        _try(alice, 300e18);
        assertEq(mig.deposited(alice) + mig.lateDeposited(alice), 700e18);
        assertEq(mig.entitlementOf(alice), 800e18, "the on-time entitlement is unchanged");
    }

    /// Repeated late claims add up to the limit and not one base unit past it.
    function test_HH3_late_repeatedClaimsCannotExceedTheLimit() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 120e18);
        _try(carol, 50e18);
        _try(carol, 50e18);
        _try(carol, 20e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 120e18, 120e18, 1));
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, e);
        assertEq(mig.lateDeposited(carol), 120e18);
    }

    // ---- proofs ---------------------------------------------------------------------------------

    function test_HH3_late_proofCountMustMatch() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory full = _elig(carol);
        ArgusMigration.EligibilityProof[] memory one = new ArgusMigration.EligibilityProof[](1);
        one[0] = full[0];
        ArgusMigration.EligibilityProof[] memory four = new ArgusMigration.EligibilityProof[](4);
        (four[0], four[1], four[2], four[3]) = (full[0], full[1], full[2], full[2]);
        vm.startPrank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.EligibilityProofCount.selector, 1, 3));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, one);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.EligibilityProofCount.selector, 4, 3));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, four);
        vm.stopPrank();
    }

    /// A claimed amount the tree doesn't hold is refused, at the root it fails on.
    function test_HH3_late_wrongAmountRefused() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 100e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        e[1].amount = CAROL_SNAP;
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 1));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
    }

    /// Someone else's leaf is refused: the account is the caller, always.
    function test_HH3_late_someoneElsesLeafRefused() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 0);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(bob);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 0));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
    }

    /// Domain separation: even if the snapshot root itself were uploaded as a checkpoint, a snapshot proof doesn't verify as
    /// an eligibility proof, because the leaf encodings differ.
    function test_HH3_late_snapshotProofReplayedAsCheckpointRefused() public {
        _toClaimingNoRoot();
        vm.prank(owner);
        mig.addEligibilityRoot(root, SNAPSHOT_BLOCK, 0);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = new ArgusMigration.EligibilityProof[](2);
        e[0] = _elig(carol)[0];
        e[1] = ArgusMigration.EligibilityProof({amount: CAROL_SNAP, proof: p});
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 1));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, e);
    }

    /// Root-index binding: the proofs given in the wrong order fail, and so does a tree built for index 0 uploaded at index 1.
    function test_HH3_late_rootIndexSwapRefused() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, 200e18);
        _root(ALICE_SNAP, BOB_SNAP, 100e18);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        ArgusMigration.EligibilityProof[] memory swapped = new ArgusMigration.EligibilityProof[](3);
        (swapped[0], swapped[1], swapped[2]) = (e[0], e[2], e[1]);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 1));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, swapped);

        // Index 1's exact tree (leaves hash index 1) uploaded again as index 3: its proofs don't verify there.
        bytes32[] memory l1 = _eLeaves(1);
        vm.prank(owner);
        mig.addEligibilityRoot(MerkleHelper.root(l1), SNAPSHOT_BLOCK, 0);
        ArgusMigration.EligibilityProof[] memory reused = new ArgusMigration.EligibilityProof[](4);
        (reused[0], reused[1], reused[2], reused[3]) = (e[0], e[1], e[2], e[1]);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 3));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, reused);
    }

    /// The snapshot proof is still checked first, with its own error.
    function test_HH3_late_snapshotProofStillRequired() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        bytes32[] memory p = _proofOf(carol);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP + 1, p, e);
    }

    /// HH5: a claim inside the limit is paid the fixed rate less 25%, whatever the roots say beyond the limit.
    function test_HH5_late_payoutIsTheFixedRate() public {
        _toClaimingNoRoot();
        _root(ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        _try(carol, 100e18);
        assertEq(newT.balanceOf(carol), 150e18);
        assertEq(mig.totalPenaltyHeld(), 50e18);
    }

    // ---- fuzz -----------------------------------------------------------------------------------

    /// For any on-time deposit, any three checkpoint amounts and any request: the claim passes exactly when on-time + late
    /// stays within min(snapshot, checkpoints), and the view says the same.
    function testFuzz_HH3_limitIsTheMinimum(uint256 onTimeSeed, uint256 c0, uint256 c1, uint256 c2, uint256 askSeed) public {
        _open();
        uint256 onTime = bound(onTimeSeed, 0, ALICE_SNAP);
        if (onTime != 0) _deposit(alice, onTime);
        _warpToDepositEnd();
        _withdraw();
        _addNeutralRoot(mig);
        _depositNewAtRate(RATE);
        c0 = bound(c0, 0, ALICE_SNAP * 2);
        c1 = bound(c1, 0, ALICE_SNAP * 2);
        c2 = bound(c2, 0, ALICE_SNAP * 2);
        _root(c0, BOB_SNAP, CAROL_SNAP);
        _root(c1, BOB_SNAP, CAROL_SNAP);
        _root(c2, BOB_SNAP, CAROL_SNAP);
        uint256 expected = ALICE_SNAP;
        if (c0 < expected) expected = c0;
        if (c1 < expected) expected = c1;
        if (c2 < expected) expected = c2;
        (uint256 limit, uint256 already, uint256 available) = _limit(alice);
        assertEq(limit, expected);
        assertEq(already, onTime);
        assertEq(available, expected > onTime ? expected - onTime : 0);
        // HH5: at rate 2 one raw unit already pays 1 (75% of 2), so every ask is a limit question, never ZeroPayout.
        uint256 ask = bound(askSeed, 1, ALICE_SNAP);
        bytes32[] memory p = _proofOf(alice);
        ArgusMigration.EligibilityProof[] memory e = _elig(alice);
        vm.prank(alice);
        if (ask > available) vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, limit, onTime, ask));
        mig.lateDepositAndClaim(ask, ALICE_SNAP, p, e);
        assertEq(mig.lateDeposited(alice), ask > available ? 0 : ask);
    }
}
