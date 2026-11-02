// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockNoReturnERC20} from "./mocks/MockNoReturnERC20.sol";
import {MockReentrantERC20} from "./mocks/MockReentrantERC20.sol";
import {MockWallet} from "./mocks/MockWallet.sol";
import {MerkleHelper} from "./utils/MerkleHelper.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

contract ArgusMigrationUnitTest is MigrationTestBase {
    event DepositsOpened(bytes32 root, uint64 snapshotBlock, string uri, uint256 depositEnd);
    event Deposited(address indexed holder, uint256 credited, uint256 cumulative);
    event DepositsWithdrawn(address indexed to, uint256 amount);
    event MigrationCancelled(address indexed by, bool stale);
    event Refunded(address indexed holder, uint256 amount);
    event NewTokenDeposited(address indexed newToken, uint256 credited, uint256 rateWad, uint256 burnAt);
    event ToppedUp(address indexed from, uint256 credited);
    event Claimed(address indexed holder, uint256 amount);
    event LateClaimed(address indexed holder, uint256 oldIn, uint256 newOut);
    event Burned(uint256 oldAmount, uint256 newAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    uint256 internal constant RATE = 2e18;

    function setUp() public {
        vm.warp(1_000_000);
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _fund(alice, 2_000e18);
        _fund(bob, 2_000e18);
        _fund(carol, 2_000e18);
        _fund(mallory, 2_000e18);
    }

    /// Open -> deposits by alice (400) and bob (100) -> withdrawn -> Claiming with `surplus` above coverage.
    function _toClaiming(uint256 surplus) internal {
        _open();
        _deposit(alice, 400e18);
        _deposit(bob, 100e18);
        _warpToDepositEnd();
        _withdraw();
        _depositNew(1_000e18 + surplus, RATE);
    }

    function _expectPhase(ArgusMigration.Phase current) internal {
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, current));
    }

    // ---- constructor ---------------------------------------------------------------------------

    function test_constructor_setsImmutables() public view {
        assertEq(address(mig.oldToken()), address(oldT));
        assertEq(mig.owner(), owner);
        assertEq(mig.depositDuration(), DEPOSIT_DURATION);
        assertEq(mig.claimDuration(), CLAIM_DURATION);
        assertEq(mig.latePenaltyBps(), PENALTY);
        assertEq(mig.cancelGrace(), CANCEL_GRACE);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Created));
    }

    function test_constructor_refusesZeroOldToken() public {
        vm.expectRevert(ArgusMigration.ZeroAddress.selector);
        new ArgusMigration(address(0), owner, 1, 1, 0, 1);
    }

    function test_constructor_refusesZeroOwner() public {
        vm.expectRevert(ArgusMigration.ZeroAddress.selector);
        new ArgusMigration(address(oldT), address(0), 1, 1, 0, 1);
    }

    function test_constructor_refusesZeroDepositDuration() public {
        vm.expectRevert(ArgusMigration.ZeroDuration.selector);
        new ArgusMigration(address(oldT), owner, 0, 1, 0, 1);
    }

    function test_constructor_refusesZeroClaimDuration() public {
        vm.expectRevert(ArgusMigration.ZeroDuration.selector);
        new ArgusMigration(address(oldT), owner, 1, 0, 0, 1);
    }

    function test_constructor_refusesZeroCancelGrace() public {
        vm.expectRevert(ArgusMigration.ZeroDuration.selector);
        new ArgusMigration(address(oldT), owner, 1, 1, 0, 0);
    }

    function test_constructor_refusesPenaltyAboveMax() public {
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.PenaltyTooHigh.selector, 5_001));
        new ArgusMigration(address(oldT), owner, 1, 1, 5_001, 1);
    }

    function test_constructor_acceptsPenaltyBounds() public {
        assertEq(new ArgusMigration(address(oldT), owner, 1, 1, 5_000, 1).latePenaltyBps(), 5_000);
        assertEq(new ArgusMigration(address(oldT), owner, 1, 1, 0, 1).latePenaltyBps(), 0);
    }

    // ---- R-1 openDeposits ----------------------------------------------------------------------

    function test_R1_open_setsStateAndEmits() public {
        vm.expectEmit(address(mig));
        emit DepositsOpened(root, SNAPSHOT_BLOCK, URI, block.timestamp + DEPOSIT_DURATION);
        _open();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Open));
        assertEq(mig.merkleRoot(), root);
        assertEq(mig.snapshotBlock(), SNAPSHOT_BLOCK);
        assertEq(mig.snapshotUri(), URI);
        assertEq(mig.depositEnd(), block.timestamp + DEPOSIT_DURATION);
    }

    function test_R1_revert_notOwner() public {
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.openDeposits(root, SNAPSHOT_BLOCK, URI);
    }

    function test_R1_revert_secondCall() public {
        _open();
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Open);
        mig.openDeposits(root, SNAPSHOT_BLOCK, URI);
    }

    function test_R1_revert_zeroRoot() public {
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ZeroRoot.selector);
        mig.openDeposits(bytes32(0), SNAPSHOT_BLOCK, URI);
    }

    function test_R1_revert_afterCancel() public {
        vm.prank(owner);
        mig.cancel();
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Cancelled);
        mig.openDeposits(root, SNAPSHOT_BLOCK, URI);
    }

    // ---- R-2 deposit ---------------------------------------------------------------------------

    function test_R2_deposit_creditsAndEmits() public {
        _open();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectEmit(address(mig));
        emit Deposited(alice, 300e18, 300e18);
        mig.deposit(300e18, ALICE_SNAP, p);
        assertEq(mig.deposited(alice), 300e18);
        assertEq(mig.totalDeposited(), 300e18);
        assertEq(oldT.balanceOf(address(mig)), 300e18);
    }

    function test_R2_deposit_accumulatesUpToSnapshot() public {
        _open();
        _deposit(alice, 300e18);
        _deposit(alice, ALICE_SNAP - 300e18);
        assertEq(mig.deposited(alice), ALICE_SNAP);
        assertEq(mig.totalDeposited(), ALICE_SNAP);
    }

    function test_R2_deposit_lastSecondOfWindow() public {
        _open();
        vm.warp(mig.depositEnd() - 1);
        _deposit(alice, 1e18);
        assertEq(mig.deposited(alice), 1e18);
    }

    function test_R2_revert_atDepositEnd() public {
        _open();
        _warpToDepositEnd();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.DepositWindowClosed.selector, mig.depositEnd()));
        mig.deposit(1e18, ALICE_SNAP, p);
    }

    function test_R2_revert_beforeOpen() public {
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        _expectPhase(ArgusMigration.Phase.Created);
        mig.deposit(1e18, ALICE_SNAP, p);
    }

    function test_R2_revert_cumulativeAboveSnapshot() public {
        _open();
        _deposit(alice, ALICE_SNAP);
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ArgusMigration.ExceedsSnapshotBalance.selector, ALICE_SNAP + 1, ALICE_SNAP)
        );
        mig.deposit(1, ALICE_SNAP, p);
    }

    function test_R2_revert_forgedBalance() public {
        _open();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.deposit(1e18, ALICE_SNAP + 1, p);
    }

    function test_R2_revert_someoneElsesProof() public {
        _open();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.deposit(1e18, ALICE_SNAP, p);
    }

    function test_R2_revert_emptyProof() public {
        _open();
        vm.prank(alice);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.deposit(1e18, ALICE_SNAP, new bytes32[](0));
    }

    function test_R2_revert_singleHashedLeafIsNotAccepted() public {
        // A tree of one leaf hashed once, the classic wrong encoding: must not verify against a double hash.
        bytes32 single = keccak256(abi.encode(alice, ALICE_SNAP));
        vm.prank(owner);
        mig.openDeposits(single, SNAPSHOT_BLOCK, URI);
        vm.prank(alice);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.deposit(1e18, ALICE_SNAP, new bytes32[](0));
    }

    function test_R2_revert_zeroAmount() public {
        _open();
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.deposit(0, ALICE_SNAP, p);
    }

    function test_R2_revert_noAllowance() public {
        _open();
        vm.prank(alice);
        oldT.approve(address(mig), 0);
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(mig), 0, 1e18)
        );
        mig.deposit(1e18, ALICE_SNAP, p);
    }

    function test_R2_noExitForDepositors() public {
        // D1: there is simply no function for it. Refund is the only path and it needs Cancelled.
        _open();
        _deposit(alice, 1e18);
        vm.prank(alice);
        _expectPhase(ArgusMigration.Phase.Open);
        mig.refund();
    }

    // ---- R-3 withdrawDeposits ------------------------------------------------------------------

    function test_R3_withdraw_movesEntireBalanceIncludingDonations() public {
        _open();
        _deposit(alice, 100e18);
        oldT.mint(address(mig), 7e18);
        _warpToDepositEnd();
        vm.prank(owner);
        vm.expectEmit(address(mig));
        emit DepositsWithdrawn(treasury, 107e18);
        mig.withdrawDeposits(treasury);
        assertEq(oldT.balanceOf(treasury), 107e18);
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(mig.withdrawnAmount(), 107e18);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Withdrawn));
    }

    function test_R3_withdraw_zeroDepositsAllowed_D2() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        assertEq(mig.withdrawnAmount(), 0);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Withdrawn));
    }

    function test_R3_revert_notOwner() public {
        _open();
        _warpToDepositEnd();
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.withdrawDeposits(mallory);
    }

    function test_R3_revert_beforeDepositEnd() public {
        _open();
        uint256 end = mig.depositEnd();
        vm.warp(end - 1);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.DepositWindowStillOpen.selector, end));
        mig.withdrawDeposits(owner);
    }

    function test_R3_revert_createdPhase() public {
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Created);
        mig.withdrawDeposits(owner);
    }

    function test_R3_revert_twice() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Withdrawn);
        mig.withdrawDeposits(owner);
    }

    function test_R3_revert_zeroRecipient() public {
        _open();
        _warpToDepositEnd();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.InvalidRecipient.selector);
        mig.withdrawDeposits(address(0));
    }

    function test_R3_revert_selfRecipient() public {
        _open();
        _warpToDepositEnd();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.InvalidRecipient.selector);
        mig.withdrawDeposits(address(mig));
    }

    // ---- R-4 cancel, cancelStale, refund -------------------------------------------------------

    function test_R4_cancel_fromCreated() public {
        vm.prank(owner);
        vm.expectEmit(address(mig));
        emit MigrationCancelled(owner, false);
        mig.cancel();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Cancelled));
    }

    function test_R4_cancel_fromOpenBeforeAndAfterDeadline() public {
        _open();
        _warpToDepositEnd();
        vm.warp(block.timestamp + 365 days);
        vm.prank(owner);
        mig.cancel();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Cancelled));
    }

    function test_R4_cancel_revert_notOwner() public {
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.cancel();
    }

    function test_R4_cancel_revert_afterWithdraw() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Withdrawn);
        mig.cancel();
    }

    function test_R4_cancel_revert_inClaiming() public {
        _toClaiming(0);
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Claiming);
        mig.cancel();
    }

    function test_R4_cancel_revert_twice() public {
        vm.startPrank(owner);
        mig.cancel();
        _expectPhase(ArgusMigration.Phase.Cancelled);
        mig.cancel();
        vm.stopPrank();
    }

    function test_R4_cancelStale_anyoneAfterGrace() public {
        _open();
        vm.warp(mig.depositEnd() + CANCEL_GRACE);
        vm.prank(mallory);
        vm.expectEmit(address(mig));
        emit MigrationCancelled(mallory, true);
        mig.cancelStale();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Cancelled));
    }

    function test_R4_cancelStale_revert_oneSecondEarly() public {
        _open();
        uint256 at = mig.depositEnd() + CANCEL_GRACE;
        vm.warp(at - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.CancelGraceNotOver.selector, at));
        mig.cancelStale();
    }

    function test_R4_cancelStale_revert_createdPhase() public {
        _expectPhase(ArgusMigration.Phase.Created);
        mig.cancelStale();
    }

    function test_R4_cancelStale_revert_afterWithdraw() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        vm.warp(block.timestamp + CANCEL_GRACE);
        _expectPhase(ArgusMigration.Phase.Withdrawn);
        mig.cancelStale();
    }

    function test_R4_refund_paysEachDepositorOnce() public {
        _open();
        _deposit(alice, 100e18);
        _deposit(bob, 50e18);
        vm.prank(owner);
        mig.cancel();
        uint256 aliceBefore = oldT.balanceOf(alice);

        vm.prank(alice);
        vm.expectEmit(address(mig));
        emit Refunded(alice, 100e18);
        mig.refund();
        assertEq(oldT.balanceOf(alice), aliceBefore + 100e18);
        assertTrue(mig.refunded(alice));
        assertEq(mig.totalRefunded(), 100e18);

        vm.prank(alice);
        vm.expectRevert(ArgusMigration.AlreadyRefunded.selector);
        mig.refund();

        vm.prank(bob);
        mig.refund();
        assertEq(oldT.balanceOf(address(mig)), 0);
    }

    function test_R4_refund_afterCancelStale() public {
        _open();
        _deposit(alice, 100e18);
        vm.warp(mig.depositEnd() + CANCEL_GRACE);
        mig.cancelStale();
        vm.prank(alice);
        mig.refund();
        assertEq(mig.totalRefunded(), 100e18);
    }

    function test_R4_refund_revert_nonDepositor() public {
        vm.prank(owner);
        mig.cancel();
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.NothingToRefund.selector);
        mig.refund();
    }

    function test_R4_refund_revert_notCancelled() public {
        _toClaiming(0);
        vm.prank(alice);
        _expectPhase(ArgusMigration.Phase.Claiming);
        mig.refund();
    }

    // ---- R-5 depositNewToken, topUp ------------------------------------------------------------

    function test_R5_depositNewToken_setsEverything() public {
        _open();
        _deposit(alice, 400e18);
        _deposit(bob, 100e18);
        _warpToDepositEnd();
        _withdraw();
        newT.mint(owner, 1_200e18);
        vm.startPrank(owner);
        newT.approve(address(mig), 1_200e18);
        vm.expectEmit(address(mig));
        emit NewTokenDeposited(address(newT), 1_200e18, RATE, block.timestamp + CLAIM_DURATION);
        mig.depositNewToken(address(newT), 1_200e18, RATE);
        vm.stopPrank();
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Claiming));
        assertEq(mig.newToken(), address(newT));
        assertEq(mig.rateWad(), RATE);
        assertEq(mig.newTokenDeposited(), 1_200e18);
        assertEq(mig.outstanding(), 1_000e18);
        assertEq(mig.claimStart(), block.timestamp);
        assertEq(mig.burnAt(), block.timestamp + CLAIM_DURATION);
        assertEq(mig.lateReserve(), 200e18);
    }

    function _toWithdrawn() internal {
        _open();
        _deposit(alice, 400e18);
        _warpToDepositEnd();
        _withdraw();
        newT.mint(owner, 10_000e18);
        vm.prank(owner);
        newT.approve(address(mig), type(uint256).max);
    }

    function test_R5_revert_notOwner() public {
        _toWithdrawn();
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.depositNewToken(address(newT), 800e18, RATE);
    }

    function test_R5_revert_zeroToken() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.InvalidNewToken.selector);
        mig.depositNewToken(address(0), 800e18, RATE);
    }

    function test_R5_revert_oldTokenAsNew() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.InvalidNewToken.selector);
        mig.depositNewToken(address(oldT), 800e18, RATE);
    }

    function test_R5_revert_zeroRate() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ZeroRate.selector);
        mig.depositNewToken(address(newT), 800e18, 0);
    }

    function test_R5_revert_oneWeiBelowCoverage() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InsufficientCoverage.selector, 800e18 - 1, 800e18));
        mig.depositNewToken(address(newT), 800e18 - 1, RATE);
    }

    function test_R5_coverageRoundsUp() public {
        // 3 * 0.5 = 1.5 base units: the floor is 1 and the requirement is 2.
        address[] memory hs = new address[](1);
        uint256[] memory bs = new uint256[](1);
        (hs[0], bs[0]) = (alice, 3);
        _setTree(hs, bs);
        _open();
        _deposit(alice, 3);
        _warpToDepositEnd();
        _withdraw();
        newT.mint(owner, 2);
        vm.startPrank(owner);
        newT.approve(address(mig), 2);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InsufficientCoverage.selector, 1, 2));
        mig.depositNewToken(address(newT), 1, 0.5e18);
        mig.depositNewToken(address(newT), 2, 0.5e18);
        vm.stopPrank();
        assertEq(mig.outstanding(), 1);
    }

    function test_R5_revert_wrongPhases() public {
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Created);
        mig.depositNewToken(address(newT), 1, RATE);
        _open();
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Open);
        mig.depositNewToken(address(newT), 1, RATE);
    }

    function test_R5_revert_secondDeposit() public {
        _toClaiming(0);
        vm.prank(owner);
        _expectPhase(ArgusMigration.Phase.Claiming);
        mig.depositNewToken(address(newT), 1, RATE);
    }

    function test_R5_revert_rateTypedTooLow_auditM1() public {
        // PRD example shape: the rate should be 2 but a units slip makes it 0.002. Coverage alone passes this.
        _toWithdrawn();
        uint256 required = 800e15;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExcessiveSurplus.selector, 800e18, required));
        mig.depositNewToken(address(newT), 800e18, 2e15);
    }

    function test_R5_surplusBoundary_exactlyTwentyPercent() public {
        _toWithdrawn();
        // required 800: credited 1000 is exactly 20% surplus and passes; one wei more is over the floor.
        uint256 credited = 1_000e18 + 1;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExcessiveSurplus.selector, credited, 800e18));
        mig.depositNewToken(address(newT), credited, RATE);
        vm.prank(owner);
        mig.depositNewToken(address(newT), 1_000e18, RATE);
        assertEq(mig.lateReserve(), 200e18);
    }

    /// Audit round 2, M-2. A rate exactly half the right one passed the old 50% bound, and paid depositors half.
    function test_R5_rateExactlyHalf_isRefused() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExcessiveSurplus.selector, 1_600e18, 800e18));
        mig.depositNewToken(address(newT), 1_600e18, RATE);
    }

    /// Audit round 2, M-2. The rate worked out over the wrong denominator (holdings over the snapshot, not over
    /// totalDeposited): required 800 of 1,400 held. Under the old bound 600 new tokens went to the burn or late claimers.
    function test_R5_wrongDenominatorRate_isRefused() public {
        _toWithdrawn();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExcessiveSurplus.selector, 1_400e18, 800e18));
        mig.depositNewToken(address(newT), 1_400e18, RATE);
    }

    function test_R5_largerReserve_stillPossibleThroughTopUp() public {
        _toClaiming(0);
        newT.mint(owner, 5_000e18);
        vm.startPrank(owner);
        newT.approve(address(mig), 5_000e18);
        mig.topUp(5_000e18);
        vm.stopPrank();
        assertEq(mig.lateReserve(), 5_000e18);
    }

    function test_R5_zeroDeposits_goesLiveWithLateReserveOnly_D2() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        _depositNew(100e18, RATE);
        assertEq(mig.outstanding(), 0);
        assertEq(mig.lateReserve(), 100e18);
    }

    function test_R5_revert_zeroCredit() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.depositNewToken(address(newT), 0, RATE);
    }

    function test_R5_topUp_anyoneAddsToLateReserve() public {
        _toClaiming(0);
        assertEq(mig.lateReserve(), 0);
        newT.mint(mallory, 5e18);
        vm.startPrank(mallory);
        newT.approve(address(mig), 5e18);
        vm.expectEmit(address(mig));
        emit ToppedUp(mallory, 5e18);
        mig.topUp(5e18);
        vm.stopPrank();
        assertEq(mig.lateReserve(), 5e18);
        assertEq(mig.totalToppedUp(), 5e18);
        assertEq(mig.outstanding(), 1_000e18);
    }

    function test_R5_topUp_revert_notClaiming() public {
        _expectPhase(ArgusMigration.Phase.Created);
        mig.topUp(1);
    }

    function test_R5_topUp_revert_zero() public {
        _toClaiming(0);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.topUp(0);
    }

    // ---- R-6 claim -----------------------------------------------------------------------------

    function test_R6_claim_paysFloorOnce() public {
        _toClaiming(0);
        assertEq(mig.entitlementOf(alice), 800e18);
        vm.prank(alice);
        vm.expectEmit(address(mig));
        emit Claimed(alice, 800e18);
        mig.claim();
        assertEq(newT.balanceOf(alice), 800e18);
        assertEq(mig.outstanding(), 200e18);
        assertEq(mig.totalClaimed(), 800e18);
        assertTrue(mig.claimed(alice));
        assertEq(mig.entitlementOf(alice), 0);

        vm.prank(alice);
        vm.expectRevert(ArgusMigration.AlreadyClaimed.selector);
        mig.claim();
    }

    function test_R6_claim_lastSecond() public {
        _toClaiming(0);
        vm.warp(mig.burnAt() - 1);
        vm.prank(alice);
        mig.claim();
        assertEq(newT.balanceOf(alice), 800e18);
    }

    function test_R6_claim_revert_atBurnAt() public {
        _toClaiming(0);
        vm.warp(mig.burnAt());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowClosed.selector, mig.burnAt()));
        mig.claim();
        assertEq(mig.entitlementOf(alice), 0);
    }

    function test_R6_claim_revert_nonDepositor() public {
        _toClaiming(0);
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.NothingToClaim.selector);
        mig.claim();
    }

    function test_R6_claim_revert_notClaiming() public {
        _open();
        vm.prank(alice);
        _expectPhase(ArgusMigration.Phase.Open);
        mig.claim();
    }

    function test_R6_claim_byContractHolder() public {
        MockWallet wallet = new MockWallet();
        address[] memory hs = new address[](2);
        uint256[] memory bs = new uint256[](2);
        (hs[0], bs[0]) = (address(wallet), 100e18);
        (hs[1], bs[1]) = (alice, 100e18);
        _setTree(hs, bs);
        _open();
        oldT.mint(address(wallet), 100e18);
        wallet.exec(address(oldT), abi.encodeCall(oldT.approve, (address(mig), 100e18)));
        wallet.exec(address(mig), abi.encodeCall(mig.deposit, (100e18, 100e18, _proofOf(address(wallet)))));
        _warpToDepositEnd();
        _withdraw();
        _depositNew(200e18, RATE);
        wallet.exec(address(mig), abi.encodeCall(mig.claim, ()));
        assertEq(newT.balanceOf(address(wallet)), 200e18);
    }

    function test_R6_claim_allDepositorsLeaveOnlyDustReserved() public {
        // Total 9 at rate 0.5: outstanding = floor(4.5) = 4, coverage = ceil(4.5) = 5, each pays floor(1.5) = 1.
        address[] memory hs = new address[](3);
        uint256[] memory bs = new uint256[](3);
        (hs[0], bs[0]) = (alice, 3);
        (hs[1], bs[1]) = (bob, 3);
        (hs[2], bs[2]) = (carol, 3);
        _setTree(hs, bs);
        _open();
        _deposit(alice, 3);
        _deposit(bob, 3);
        _deposit(carol, 3);
        _warpToDepositEnd();
        _withdraw();
        _depositNew(5, 0.5e18);
        assertEq(mig.outstanding(), 4);
        for (uint256 i; i < 3; i++) {
            vm.prank(hs[i]);
            mig.claim();
        }
        assertEq(mig.outstanding(), 1, "one base unit of dust stays reserved");
        assertEq(newT.balanceOf(address(mig)), 2);
        assertEq(mig.lateReserve(), 1);
    }

    // ---- R-7 lateDepositAndClaim ---------------------------------------------------------------

    function test_R7_late_paysPenalisedRateFromSurplus() public {
        _toClaiming(300e18);
        bytes32[] memory p = _proofOf(carol);
        assertEq(mig.lateQuote(100e18), 150e18);
        vm.prank(carol);
        vm.expectEmit(address(mig));
        emit LateClaimed(carol, 100e18, 150e18);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p);
        assertEq(newT.balanceOf(carol), 150e18);
        assertEq(mig.lateDeposited(carol), 100e18);
        assertEq(mig.totalLateDeposited(), 100e18);
        assertEq(mig.totalLatePaid(), 150e18);
        assertEq(oldT.balanceOf(address(mig)), 100e18, "late old tokens stay");
        assertEq(mig.outstanding(), 1_000e18, "on-time reserve untouched");
        assertEq(mig.lateReserve(), 150e18);
    }

    function test_R7_late_onTimeDepositorMayDepositTheRest() public {
        _toClaiming(1_000e18);
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        mig.lateDepositAndClaim(ALICE_SNAP - 400e18, ALICE_SNAP, p);
        assertEq(mig.lateDeposited(alice), 600e18);
        // on-time entitlement remains claimable, computed from `deposited` only
        assertEq(mig.entitlementOf(alice), 800e18);
    }

    function test_R7_revert_cumulativeCountsDepositedAndLate() public {
        _toClaiming(1_000e18);
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        mig.lateDepositAndClaim(600e18, ALICE_SNAP, p);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ArgusMigration.ExceedsSnapshotBalance.selector, ALICE_SNAP + 1, ALICE_SNAP)
        );
        mig.lateDepositAndClaim(1, ALICE_SNAP, p);
    }

    function test_R7_revert_reserveExhausted_exactBoundary() public {
        _toClaiming(150e18);
        bytes32[] memory p = _proofOf(carol);
        // 100 pays exactly the 150 surplus: allowed. One more wei of old token needs more than remains.
        vm.prank(carol);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p);
        assertEq(mig.lateReserve(), 0);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.LateReserveExhausted.selector, 0, 15e18));
        mig.lateDepositAndClaim(10e18, CAROL_SNAP, p);
    }

    function test_R7_revert_exhaustedLeavesNoStateAndNoPull() public {
        _toClaiming(0);
        bytes32[] memory p = _proofOf(carol);
        uint256 before = oldT.balanceOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.LateReserveExhausted.selector, 0, 150e18));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p);
        assertEq(oldT.balanceOf(carol), before);
        assertEq(mig.lateDeposited(carol), 0);
    }

    function test_R7_onTimeClaimStillPaidAfterReserveDrained() public {
        _toClaiming(150e18);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(newT.balanceOf(alice), 800e18);
        assertEq(newT.balanceOf(bob), 200e18);
    }

    function test_R7_revert_invalidProof() public {
        _toClaiming(100e18);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p);
    }

    function test_R7_revert_atBurnAt() public {
        _toClaiming(100e18);
        vm.warp(mig.burnAt());
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowClosed.selector, mig.burnAt()));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p);
        assertEq(mig.lateQuote(1e18), 0);
    }

    function test_R7_revert_wrongPhase() public {
        _open();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        _expectPhase(ArgusMigration.Phase.Open);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p);
    }

    function test_R7_revert_zeroAmount() public {
        _toClaiming(100e18);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.lateDepositAndClaim(0, CAROL_SNAP, p);
    }

    function test_R7_revert_zeroPayoutProtectsDust() public {
        _toClaiming(100e18);
        bytes32[] memory p = _proofOf(carol);
        // 1 wei at rate 2 is 2 wei, penalised to floor(1.5) = 1: paid. Rate-below-one dust is the zero case.
        vm.prank(carol);
        mig.lateDepositAndClaim(1, CAROL_SNAP, p);
        assertEq(newT.balanceOf(carol), 1);

        ArgusMigration m2 = new ArgusMigration(address(oldT), owner, 1, 1, 5_000, 1);
        vm.prank(owner);
        m2.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.warp(block.timestamp + 1);
        vm.prank(owner);
        m2.withdrawDeposits(owner);
        newT.mint(owner, 10);
        vm.startPrank(owner);
        newT.approve(address(m2), 10);
        m2.depositNewToken(address(newT), 10, 1e18);
        vm.stopPrank();
        vm.startPrank(carol);
        oldT.approve(address(m2), 1);
        vm.expectRevert(ArgusMigration.ZeroPayout.selector);
        m2.lateDepositAndClaim(1, CAROL_SNAP, p); // floor(1 * 0.5) = 0
        vm.stopPrank();
    }

    // ---- R-8 burnAll ---------------------------------------------------------------------------

    function test_R8_burn_sendsEverythingToDead() public {
        _toClaiming(300e18);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p);
        vm.prank(alice);
        mig.claim();
        vm.warp(mig.burnAt());
        uint256 expectNew = newT.balanceOf(address(mig));
        vm.prank(mallory);
        vm.expectEmit(address(mig));
        emit Burned(100e18, expectNew);
        mig.burnAll();
        assertEq(oldT.balanceOf(DEAD), 100e18);
        assertEq(newT.balanceOf(DEAD), expectNew);
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(newT.balanceOf(address(mig)), 0);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Burned));
        assertEq(mig.outstanding(), 0);
        assertEq(mig.lateReserve(), 0);
    }

    function test_R8_burn_includesUnclaimedOnTime_AR6() public {
        _toClaiming(0);
        vm.warp(mig.burnAt());
        mig.burnAll();
        assertEq(newT.balanceOf(DEAD), 1_000e18);
        vm.prank(alice);
        _expectPhase(ArgusMigration.Phase.Burned);
        mig.claim();
    }

    function test_R8_burn_withNothingLeft() public {
        _toClaiming(0);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        vm.warp(mig.burnAt());
        vm.expectEmit(address(mig));
        emit Burned(0, 0);
        mig.burnAll();
    }

    function test_R8_revert_oneSecondEarly() public {
        _toClaiming(0);
        vm.warp(mig.burnAt() - 1);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowStillOpen.selector, mig.burnAt()));
        mig.burnAll();
    }

    function test_R8_revert_notClaiming() public {
        _expectPhase(ArgusMigration.Phase.Created);
        mig.burnAll();
    }

    function test_R8_revert_twice() public {
        _toClaiming(0);
        vm.warp(mig.burnAt());
        mig.burnAll();
        _expectPhase(ArgusMigration.Phase.Burned);
        mig.burnAll();
    }

    // ---- R-9 rescue ----------------------------------------------------------------------------

    function test_R9_rescue_foreignInEveryPhase() public {
        MockERC20 foreign = new MockERC20(18, 0);
        foreign.mint(address(mig), 3);
        vm.prank(owner);
        vm.expectEmit(address(mig));
        emit Rescued(address(foreign), treasury, 3);
        mig.rescue(address(foreign), treasury);
        assertEq(foreign.balanceOf(treasury), 3);

        _toClaiming(0);
        foreign.mint(address(mig), 4);
        vm.prank(owner);
        mig.rescue(address(foreign), treasury);
        assertEq(foreign.balanceOf(treasury), 7);

        vm.warp(mig.burnAt());
        mig.burnAll();
        foreign.mint(address(mig), 5);
        vm.prank(owner);
        mig.rescue(address(foreign), treasury);
        assertEq(foreign.balanceOf(treasury), 12);
    }

    function test_R9_rescue_inCancelled() public {
        MockERC20 foreign = new MockERC20(18, 0);
        foreign.mint(address(mig), 3);
        vm.startPrank(owner);
        mig.cancel();
        mig.rescue(address(foreign), treasury);
        vm.stopPrank();
        assertEq(foreign.balanceOf(treasury), 3);
    }

    function test_R9_revert_oldToken() public {
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ProtectedToken.selector);
        mig.rescue(address(oldT), owner);
    }

    function test_R9_revert_newTokenOnceSet() public {
        _toClaiming(0);
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ProtectedToken.selector);
        mig.rescue(address(newT), owner);
    }

    function test_R9_futureNewToken_isForeignUntilDesignated() public {
        // R-10 protects newToken from the moment it is set. A pre-designation donation is a stray token.
        newT.mint(address(mig), 9);
        vm.prank(owner);
        mig.rescue(address(newT), treasury);
        assertEq(newT.balanceOf(treasury), 9);
    }

    function test_R9_revert_notOwner() public {
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.rescue(address(newT), mallory);
    }

    function test_R9_revert_badRecipient() public {
        vm.startPrank(owner);
        vm.expectRevert(ArgusMigration.InvalidRecipient.selector);
        mig.rescue(address(newT), address(0));
        vm.expectRevert(ArgusMigration.InvalidRecipient.selector);
        mig.rescue(address(newT), address(mig));
        vm.stopPrank();
    }

    // ---- R-11 ownership ------------------------------------------------------------------------

    function test_R11_renounce_reverts() public {
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.RenounceDisabled.selector);
        mig.renounceOwnership();
        assertEq(mig.owner(), owner);
    }

    function test_R11_renounce_revert_notOwner() public {
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.renounceOwnership();
    }

    function test_R11_ownership_isTwoStep() public {
        vm.prank(owner);
        mig.transferOwnership(treasury);
        assertEq(mig.owner(), owner, "unchanged until accepted");
        assertEq(mig.pendingOwner(), treasury);
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, mallory));
        mig.acceptOwnership();
        vm.prank(treasury);
        mig.acceptOwnership();
        assertEq(mig.owner(), treasury);
    }

    // ---- R-12 views ----------------------------------------------------------------------------

    function test_R12_views_zeroBeforeClaiming() public {
        assertEq(mig.entitlementOf(alice), 0);
        assertEq(mig.lateQuote(1e18), 0);
        assertEq(mig.lateReserve(), 0);
        _open();
        _deposit(alice, 1e18);
        assertEq(mig.entitlementOf(alice), 0);
        assertEq(mig.lateQuote(1e18), 0);
    }

    function test_R12_lateReserve_zeroPastBurnAt_withARealSurplus() public {
        // Needs a surplus: with none the view reads zero anyway and this would prove nothing (a mutant survived that).
        _toClaiming(300e18);
        vm.warp(mig.burnAt() - 1);
        assertEq(mig.lateReserve(), 300e18);
        vm.warp(mig.burnAt());
        assertEq(mig.lateReserve(), 0, "no late claim can run past burnAt");
        assertEq(newT.balanceOf(address(mig)), 1_300e18, "the tokens are still here until burnAll");
    }

    function test_R12_lateReserve_saturatesWhenBalanceBelowOutstanding() public {
        _toClaiming(0);
        // A rebase or a privileged burn on a new token could do this. Must not panic.
        vm.prank(address(mig));
        newT.transfer(treasury, 1);
        assertEq(mig.lateReserve(), 0);
    }

    // ---- non-standard and hostile tokens -------------------------------------------------------

    function test_noReturnTokens_fullLifecycle() public {
        MockNoReturnERC20 oldNR = new MockNoReturnERC20();
        MockNoReturnERC20 newNR = new MockNoReturnERC20();
        ArgusMigration m = new ArgusMigration(address(oldNR), owner, 1 days, 1 days, 2_500, 1 days);
        vm.prank(owner);
        m.openDeposits(root, SNAPSHOT_BLOCK, URI);
        oldNR.mint(alice, ALICE_SNAP);
        oldNR.mint(carol, CAROL_SNAP);
        vm.startPrank(alice);
        oldNR.approve(address(m), type(uint256).max);
        m.deposit(100e18, ALICE_SNAP, _proofOf(alice));
        vm.stopPrank();
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        m.withdrawDeposits(owner);
        assertEq(oldNR.balanceOf(owner), 100e18);
        newNR.mint(owner, 300e18);
        vm.startPrank(owner);
        newNR.approve(address(m), 300e18);
        m.depositNewToken(address(newNR), 200e18, RATE);
        m.topUp(100e18);
        vm.stopPrank();
        vm.prank(alice);
        m.claim();
        assertEq(newNR.balanceOf(alice), 200e18);
        vm.startPrank(carol);
        oldNR.approve(address(m), type(uint256).max);
        m.lateDepositAndClaim(10e18, CAROL_SNAP, _proofOf(carol));
        vm.stopPrank();
        assertEq(newNR.balanceOf(carol), 15e18);
        vm.warp(block.timestamp + 1 days);
        m.burnAll();
        assertEq(newNR.balanceOf(DEAD), 85e18);
        assertEq(oldNR.balanceOf(DEAD), 10e18);
    }

    function _assertGuardFired(MockReentrantERC20 token) internal view {
        assertTrue(token.attempted(), "callback ran");
        assertFalse(token.callbackSucceeded(), "re-entry must fail");
        assertEq(
            bytes4(token.callbackResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector, "failed on the guard"
        );
    }

    function test_reentrancy_claim_blockedByGuard() public {
        MockReentrantERC20 evil = new MockReentrantERC20();
        _open();
        _deposit(alice, 100e18);
        _warpToDepositEnd();
        _withdraw();
        evil.mint(owner, 300e18);
        vm.startPrank(owner);
        evil.approve(address(mig), 300e18);
        mig.depositNewToken(address(evil), 200e18, RATE);
        mig.topUp(100e18);
        vm.stopPrank();
        evil.arm(address(mig), abi.encodeCall(mig.claim, ()));
        vm.prank(alice);
        mig.claim();
        _assertGuardFired(evil);
        assertEq(evil.balanceOf(alice), 200e18);
    }

    function test_reentrancy_depositAndRefund_blockedByGuard() public {
        MockReentrantERC20 evil = new MockReentrantERC20();
        ArgusMigration m = new ArgusMigration(address(evil), owner, 1 days, 1 days, 0, 1 days);
        vm.prank(owner);
        m.openDeposits(root, SNAPSHOT_BLOCK, URI);
        evil.mint(alice, ALICE_SNAP);
        vm.prank(alice);
        evil.approve(address(m), type(uint256).max);

        evil.arm(address(m), abi.encodeCall(m.deposit, (1, ALICE_SNAP, _proofOf(alice))));
        vm.startPrank(alice);
        m.deposit(100e18, ALICE_SNAP, _proofOf(alice));
        vm.stopPrank();
        _assertGuardFired(evil);
        assertEq(m.deposited(alice), 100e18);

        vm.prank(owner);
        m.cancel();
        evil.arm(address(m), abi.encodeCall(m.refund, ()));
        vm.prank(alice);
        m.refund();
        _assertGuardFired(evil);
        assertEq(evil.balanceOf(address(m)), 0);
    }

    function test_reentrancy_lateAndBurn_blockedByGuard() public {
        MockReentrantERC20 evil = new MockReentrantERC20();
        _open();
        _warpToDepositEnd();
        _withdraw();
        evil.mint(owner, 1_000e18);
        vm.startPrank(owner);
        evil.approve(address(mig), 1_000e18);
        mig.depositNewToken(address(evil), 1_000e18, RATE);
        vm.stopPrank();
        bytes32[] memory p = _proofOf(carol);
        evil.arm(address(mig), abi.encodeCall(mig.lateDepositAndClaim, (1e18, CAROL_SNAP, p)));
        vm.prank(carol);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p);
        _assertGuardFired(evil);
        assertEq(mig.lateDeposited(carol), 1e18);

        vm.warp(mig.burnAt());
        evil.arm(address(mig), abi.encodeCall(mig.burnAll, ()));
        mig.burnAll();
        _assertGuardFired(evil);
        assertEq(evil.balanceOf(address(mig)), 0);
    }

    function test_lookalikeToken_isNeverCredited() public {
        // A different token sent straight to the contract credits nobody and can leave only through rescue.
        MockERC20 lookalike = new MockERC20(18, 0);
        _open();
        lookalike.mint(address(mig), 100e18);
        assertEq(mig.totalDeposited(), 0);
        // alice holds only the lookalike: deposit pulls oldToken and fails.
        address noOld = makeAddr("noOld");
        address[] memory hs = new address[](1);
        uint256[] memory bs = new uint256[](1);
        (hs[0], bs[0]) = (noOld, 5e18);
        bytes32 singleRoot = MerkleHelper.leaf(hs[0], bs[0]);
        ArgusMigration m = new ArgusMigration(address(oldT), owner, 1 days, 1 days, 0, 1 days);
        vm.prank(owner);
        m.openDeposits(singleRoot, SNAPSHOT_BLOCK, URI);
        lookalike.mint(noOld, 5e18);
        vm.startPrank(noOld);
        lookalike.approve(address(m), 5e18);
        oldT.approve(address(m), 5e18);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, noOld, 0, 5e18));
        m.deposit(5e18, 5e18, new bytes32[](0));
        vm.stopPrank();
        assertEq(m.totalDeposited(), 0);
    }
}
