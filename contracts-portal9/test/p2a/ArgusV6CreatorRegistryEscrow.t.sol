// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {P2aBase} from "./P2aBase.sol";
import {PayoutMode} from "../../src/types/ArgusV6Types.sol";

/// @notice Integration of the real CreatorRegistry with the real P1b escrow: money moves where the registry says, and
///         activity is recorded exactly for the claims R-CR-7 lists.
///         Fee arithmetic: treasury 30%, creator lane 20% of the remainder, so a 1,000,000 fee accrues 140,000 to the
///         creator lane.
contract ArgusV6CreatorRegistryEscrowTest is P2aBase {
    address constant W = address(0xD0D0);
    address constant NEW = address(0xBEEF);
    address constant KEEPER = address(0x4EE9);

    function _keeperClaimLeg(L memory l, uint256 epoch, uint256 i) internal returns (uint256) {
        vm.prank(KEEPER);
        return l.escrow.claimCreatorLeg(epoch, i);
    }

    /// @notice R-CR-3 + R-ESC-5: a recovered leg's undrawn follows it; the old address gets nothing; the other leg and
    ///         the epoch are untouched.
    function test_int_R_CR_3_recoveryMovesTheLegsUndrawn() public {
        L memory l = _launch(_splitN(2)); // 5,000 / 5,000
        _book(l, 1_000_000);
        (, , uint256 owed1) = l.escrow.legOwed(0, 1);
        assertEq(owed1, 70_000);
        vm.prank(SAFE);
        registry.recoverLeg(address(l.token), 1, NEW);
        (address payee, , uint256 owedAfter) = l.escrow.legOwed(0, 1);
        assertEq(payee, NEW);
        assertEq(owedAfter, 70_000);
        assertEq(_keeperClaimLeg(l, 0, 1), 70_000);
        assertEq(quote.balanceOf(NEW), 70_000);
        assertEq(quote.balanceOf(_legAddr(1)), 0);
        (, , uint256 owed0) = l.escrow.legOwed(0, 0);
        assertEq(owed0, 70_000, "the other leg is untouched");
        assertEq(l.escrow.currentEpoch(), 0);
    }

    /// @notice R-CR-3b: an approved change moves the undrawn exactly like a recovery.
    function test_int_R_CR_3b_approvedChangeMovesTheUndrawn() public {
        L memory l = _launch(_wallet(W));
        _book(l, 1_000_000);
        vm.prank(W);
        registry.requestPayoutChange(address(l.token), 0, NEW);
        vm.prank(SAFE);
        registry.approvePayoutRequest(address(l.token), 0, NEW);
        vm.prank(KEEPER);
        assertEq(l.escrow.claimCreator(), 140_000);
        assertEq(quote.balanceOf(NEW), 140_000);
        assertEq(quote.balanceOf(W), 0);
    }

    /// @notice R-CR-3 (v2.11) + R-ESC-5: a closed epoch's leg recovery lets the old payee's pull balance follow.
    function test_int_R_CR_3_closedEpochRecoveryLetsThePullBalanceFollow() public {
        L memory l = _launch(_splitN(2));
        _book(l, 1_000_000);
        desk.approve(address(l.token), address(0xC70)); // CTO closes epoch 0
        _book(l, 1_000_000); // accrues to the CTO winner, epoch 1
        vm.prank(SAFE);
        registry.recoverClosedLeg(address(l.token), 0, 1, NEW);
        assertEq(_keeperClaimLeg(l, 0, 1), 70_000);
        assertEq(quote.balanceOf(NEW), 70_000);
        assertEq(quote.balanceOf(_legAddr(1)), 0);
        assertEq(_keeperClaimLeg(l, 0, 0), 70_000, "the other old leg is untouched");
        assertEq(quote.balanceOf(_legAddr(0)), 70_000);
        vm.prank(KEEPER);
        assertEq(l.escrow.claimCreator(), 140_000, "the current epoch is untouched");
        assertEq(quote.balanceOf(address(0xC70)), 140_000);
    }

    /// @notice R-CR-4 + R-ESC-5: CTO closes the epoch; the old payee's balance stays pullable; the winner earns from
    ///         then on; nothing is transferred inside the approval.
    function test_int_R_CR_4_ctoClosesEpochOldBalanceStaysPullable() public {
        L memory l = _launch(_wallet(W));
        _book(l, 1_000_000);
        uint256 escrowBefore = quote.balanceOf(address(l.escrow)) + pm.balanceOf(address(l.escrow), uint256(uint160(address(quote))));
        desk.approve(address(l.token), NEW);
        assertEq(
            quote.balanceOf(address(l.escrow)) + pm.balanceOf(address(l.escrow), uint256(uint160(address(quote)))),
            escrowBefore,
            "nothing moves inside approve"
        );
        _book(l, 2_000_000);
        vm.prank(KEEPER);
        assertEq(l.escrow.claimCreator(0), 140_000);
        assertEq(quote.balanceOf(W), 140_000);
        vm.prank(KEEPER);
        assertEq(l.escrow.claimCreator(), 280_000);
        assertEq(quote.balanceOf(NEW), 280_000);
    }

    /// @notice R-CR-7 / R-CR-1b / R-ESC-5 v2.11: creator-of-record and current-payee claims mark activity (zero
    ///         amounts included); keeper claims and closed-epoch payee claims do not.
    function test_int_R_CR_7_whichClaimsCount() public {
        L memory l = _launch(_wallet(W));
        address t = address(l.token);
        _book(l, 1_000_000);
        uint64 t0 = registry.lastActive(t);

        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(KEEPER);
        l.escrow.claimCreator();
        assertEq(registry.lastActive(t), t0, "a keeper push never counts");

        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(W);
        assertEq(l.escrow.claimCreator(), 0, "nothing owed after the keeper push");
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "a zero self-claim by the current payee counts");

        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(LAUNCHER);
        l.escrow.claimCreator();
        assertEq(
            registry.lastActive(t), vm.getBlockTimestamp(), "a claim by the creator of record (not a payee) counts"
        );

        // CTO: the winner becomes payee and creator of record.
        _book(l, 1_000_000);
        desk.approve(t, NEW);
        uint64 tCto = registry.lastActive(t);
        assertEq(tCto, vm.getBlockTimestamp(), "CTO restarts the window");

        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(W);
        assertEq(l.escrow.claimCreator(0), 140_000, "the old payee is paid");
        assertEq(registry.lastActive(t), tCto, "a closed-epoch payee's claim is not activity");
        vm.prank(LAUNCHER);
        l.escrow.claimCreator();
        assertEq(registry.lastActive(t), tCto, "the old creator of record no longer counts");
        vm.prank(NEW);
        l.escrow.claimCreator();
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "the winner's claim counts");
    }

    /// @notice R-CR-7 CTO-A: in a SPLIT, a self-claim by any one current leg counts; another leg's claim made by a
    ///         third party does not.
    function test_int_R_CR_7_splitAnyOneLeg() public {
        L memory l = _launch(_splitN(10));
        address t = address(l.token);
        _book(l, 1_000_000);
        uint64 t0 = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        vm.prank(_legAddr(3)); // leg 3 claiming leg 7: pays leg 7, not leg 3's own leg
        l.escrow.claimCreatorLeg(0, 7);
        assertEq(registry.lastActive(t), t0);
        vm.prank(_legAddr(7));
        l.escrow.claimCreatorLeg(0, 7);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.SPLIT));
    }

    /// @notice R-CR-7: after a recovery, the old address's self-claim on the current epoch is no longer a payee's.
    function test_int_R_CR_7_oldAddressAfterRecoveryDoesNotCount() public {
        L memory l = _launch(_wallet(W));
        address t = address(l.token);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, NEW);
        uint64 tRec = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(W);
        l.escrow.claimCreator();
        assertEq(registry.lastActive(t), tRec);
    }
}
