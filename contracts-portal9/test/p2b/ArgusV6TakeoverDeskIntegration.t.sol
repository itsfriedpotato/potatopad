// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {P2bBase} from "./P2bBase.sol";

/// @notice ArgusV6TakeoverDesk with the REAL CreatorRegistry (P2a) and the REAL P1b escrow and token: a full CTO,
///         every kind of on-chain activity blocking `approve` (R-CTO-4, R-CR-7, I-11), keeper and closed-epoch claims
///         not blocking it, contested and lapsed cases, and snapshotted parameters.
contract ArgusV6TakeoverDeskIntegrationTest is P2bBase {
    uint256 constant SHARE = 140_000; // 1,000,000 fee x (1 - 30% treasury) x 20% creator lane

    function _escrowHoldings(L memory l) internal view returns (uint256) {
        return quote.balanceOf(address(l.escrow)) + pm.balanceOf(address(l.escrow), uint256(uint160(address(quote))));
    }

    // ================================================================ the full CTO
    /// @notice R-CTO-4 / R-CR-4 / R-ESC-5: apply -> wait out inactivity -> approve moves the stream, closes the epoch,
    ///         keeps the old balance pullable, and restarts the window.
    function test_int_R_CTO_4_fullCto() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _book(l, 1_000_000);
        uint256 id = _apply(l, ALICE);
        vm.warp(vm.getBlockTimestamp() + 3 days);
        uint256 held = _escrowHoldings(l);
        _approve(l, id);
        assertEq(_escrowHoldings(l), held, "nothing is transferred inside approve");
        assertEq(l.escrow.currentEpoch(), 1, "the epoch closed");
        assertEq(registry.configOf(t).wallet, ALICE, "the stream moved");
        assertEq(registry.payeesOf(t)[0], ALICE);

        // The old balance stays pullable by the old wallet (anyone may push it; the wallet is paid).
        vm.prank(KEEPER);
        assertEq(l.escrow.claimCreator(0), SHARE);
        assertEq(quote.balanceOf(WALLET), SHARE);
        // New fees go to the winner.
        _book(l, 1_000_000);
        vm.prank(ALICE);
        assertEq(l.escrow.claimCreator(), SHARE);
        assertEq(quote.balanceOf(ALICE), SHARE);

        // The window restarted at approval: a second CTO waits a full window from then (or from Alice's claim).
        uint256 claimedAt = vm.getBlockTimestamp();
        uint256 id2 = _apply(l, BOB);
        vm.warp(claimedAt + 3 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id2);
        vm.warp(claimedAt + 3 days);
        _approve(l, id2);
        assertEq(registry.configOf(t).wallet, BOB);
        assertEq(l.escrow.currentEpoch(), 2);
    }

    /// @notice R-CTO-4 and an IDENTITY launch, after Delta D1 (I11): it cannot be taken over while IDENTITY. Once the
    ///         Safe reassigns it to WALLET (through IdentityClaims), the identity's undrawn goes to its carry
    ///         (R-ESC-5) at the reassign; a CTO then runs under the normal rules, and the carry stays claimable through
    ///         IdentityClaims; the old identity's later claim is not activity (Q-P2A-4).
    function test_int_R_CTO_4_identityLaunch() public {
        L memory l = _launch(_identity(X, 7));
        address t = address(l.token);
        _book(l, 1_000_000);
        _fund(l, ALICE);
        vm.prank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.IdentityLaunchNotTakeoverEligible.selector, t));
        desk.applyForTakeover(t, 1234, "tg:@who");
        identity.reassign(t, _wallet(address(0xD00F)));
        assertEq(l.escrow.identityCarry(_key(X, 7)), SHARE);
        vm.prank(ALICE);
        uint256 id = desk.applyForTakeover(t, 1234, "tg:@who");
        vm.warp(vm.getBlockTimestamp() + 3 days);
        _approve(l, id);
        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.WALLET));
        assertEq(registry.configOf(t).wallet, ALICE);
        assertEq(l.escrow.identityCarry(_key(X, 7)), SHARE);
        uint256 alicesWindow = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        identity.claim(t, _key(X, 7), address(0x1D));
        assertEq(quote.balanceOf(address(0x1D)), SHARE);
        assertEq(registry.lastActive(t), alicesWindow, "an old identity's claim is not activity");
    }

    // ================================================================ activity blocks approve (R-CR-7, I-11)
    /// @dev Launch, apply, then at bind + 2 days run `act`; `approve` must fail at bind + 3 days (it would pass
    ///      without the activity) and pass exactly 3 days after the activity.
    function _assertActivityBlocks(L memory l, uint256 id, function(L memory) internal act) internal {
        address t = address(l.token);
        uint256 t0 = registry.lastActive(t);
        vm.warp(t0 + 2 days);
        act(l);
        assertEq(registry.lastActive(t), t0 + 2 days, "the activity was recorded");
        vm.warp(t0 + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        vm.warp(t0 + 5 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        vm.warp(t0 + 5 days);
        _approve(l, id);
    }

    function _selfClaim(L memory l) internal {
        vm.prank(WALLET);
        l.escrow.claimCreator();
    }

    function _heartbeat(L memory l) internal {
        vm.prank(WALLET);
        registry.heartbeat(address(l.token), 0);
    }

    function _corClaim(L memory l) internal {
        vm.prank(LAUNCHER); // the creator of record, not a payee; a zero-amount claim counts
        l.escrow.claimCreator();
    }

    function _identityClaim(L memory l) internal {
        identity.claim(address(l.token), _key(X, 9), address(0x1D));
    }

    function test_int_R_CTO_4_selfClaimBlocks() public {
        L memory l = _walletLaunch();
        _book(l, 1_000_000);
        _assertActivityBlocks(l, _apply(l, ALICE), _selfClaim);
    }

    function test_int_R_CTO_4_zeroSelfClaimBlocks() public {
        L memory l = _walletLaunch();
        _assertActivityBlocks(l, _apply(l, ALICE), _selfClaim);
    }

    function test_int_R_CTO_4_heartbeatBlocks() public {
        L memory l = _walletLaunch();
        _assertActivityBlocks(l, _apply(l, ALICE), _heartbeat);
    }

    function test_int_R_CTO_4_creatorOfRecordClaimBlocks() public {
        L memory l = _walletLaunch();
        _assertActivityBlocks(l, _apply(l, ALICE), _corClaim);
    }

    /// @notice Delta D1 (I11): an identity claim no longer has an application to block - none can be made on an
    ///         IDENTITY launch (was: the claim blocked `approve` like any activity). The claim still counts as activity.
    function test_int_R_CTO_4_identityClaimBlocks() public {
        L memory l = _launch(_identity(X, 9));
        address t = address(l.token);
        _book(l, 1_000_000);
        _fund(l, ALICE);
        vm.prank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.IdentityLaunchNotTakeoverEligible.selector, t));
        desk.applyForTakeover(t, 1234, "tg:@who");
        uint256 t0 = registry.lastActive(t);
        vm.warp(t0 + 2 days);
        _identityClaim(l);
        assertEq(registry.lastActive(t), t0 + 2 days, "the identity claim is still activity");
    }

    /// @notice CTO-C: a signed heartbeat relayed by a keeper blocks too.
    function test_int_R_CTO_4_heartbeatBySigBlocks() public {
        uint256 pk = 0xA11CE5;
        address payee = vm.addr(pk);
        L memory l = _launch(_wallet(payee));
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        uint256 t0 = registry.lastActive(t);
        vm.warp(t0 + 2 days);
        uint256 deadline = vm.getBlockTimestamp() + 1 hours;
        bytes32 structHash = keccak256(abi.encode(registry.HEARTBEAT_TYPEHASH(), t, uint8(0), payee, deadline, 0));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(pk, MessageHashUtils.toTypedDataHash(registry.DOMAIN_SEPARATOR(), structHash));
        vm.prank(KEEPER);
        registry.heartbeatBySig(t, 0, deadline, abi.encodePacked(r, s, v));
        vm.warp(t0 + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        vm.warp(t0 + 5 days);
        _approve(l, id);
    }

    /// @notice CTO-A: any one SPLIT leg's activity blocks.
    function test_int_R_CTO_4_anySplitLegBlocks() public {
        address[] memory ws = new address[](3);
        ws[0] = address(0xA0);
        ws[1] = address(0xA1);
        ws[2] = address(0xA2);
        uint16[] memory bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 3_000;
        bps[2] = 2_000;
        L memory l = _launch(_split(ws, bps));
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        uint256 t0 = registry.lastActive(t);
        vm.warp(t0 + 2 days);
        vm.prank(ws[2]);
        registry.heartbeat(t, 2);
        vm.warp(t0 + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        vm.warp(t0 + 5 days);
        _approve(l, id);
        assertEq(registry.configOf(t).wallet, ALICE);
    }

    /// @notice A payout change (recovery, approved request) cancels the open applications (R-CTO-5) AND restarts
    ///         the window (CTO-B): a fresh application must wait a full window from the change.
    function test_int_R_CTO_4_payoutChangeBlocks() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, address(0xD00D));
        uint256 changedAt = vm.getBlockTimestamp();
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPending.selector, id));
        desk.approve(t, id);
        uint256 id2 = _apply(l, ALICE);
        vm.warp(changedAt + 3 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id2);

        // An approved request does the same.
        vm.warp(changedAt + 2 days);
        vm.prank(address(0xD00D));
        registry.requestPayoutChange(t, 0, address(0xD00E));
        vm.prank(SAFE);
        registry.approvePayoutRequest(t, 0, address(0xD00E));
        uint256 approvedAt = vm.getBlockTimestamp();
        assertEq(uint8(desk.applicationOf(id2).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        uint256 id3 = _apply(l, ALICE);
        vm.warp(changedAt + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id3);
        vm.warp(approvedAt + 3 days);
        _approve(l, id3);
        // Both cancelled applications are refunded in full.
        assertEq(desk.refundOf(ALICE, t), 2 * HOLD);
        assertEq(desk.refundOf(ALICE, address(usdc)), 2 * FEE);
    }

    /// @notice Not activity: a keeper's push, and (after a CTO) the old payee's closed-epoch claim and the old
    ///         creator of record's claim.
    function test_int_R_CTO_4_keeperAndOldPartiesNeverBlock() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _book(l, 1_000_000);
        uint256 id = _apply(l, ALICE);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        vm.prank(KEEPER);
        l.escrow.claimCreator(); // pays WALLET, not activity
        assertEq(quote.balanceOf(WALLET), SHARE);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        _approve(l, id);
        uint256 wonAt = vm.getBlockTimestamp();

        _book(l, 1_000_000);
        uint256 id2 = _apply(l, BOB);
        vm.warp(wonAt + 2 days);
        vm.prank(WALLET); // the old payee claims its closed epoch (nothing left) - not activity
        l.escrow.claimCreator(0);
        vm.prank(LAUNCHER); // no longer the creator of record (the CTO handed it to Alice)
        l.escrow.claimCreator();
        vm.prank(KEEPER);
        l.escrow.claimCreator();
        assertEq(registry.lastActive(t), wonAt);
        vm.warp(wonAt + 3 days);
        _approve(l, id2);
        assertEq(registry.configOf(t).wallet, BOB);
    }

    // ================================================================ contested, lapsed, snapshots
    /// @notice The Safe resolves a contest: rejects one (its deposit refunded; v2.32 AF-102: its fee to the router) and
    ///         approves the other (its fee to the router).
    ///         Cites R-CTO-5 (spec v2.32 §0.24, AF-102).
    function test_int_R_CTO_3_contestedThenResolved() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a = _apply(l, ALICE);
        uint256 b = _apply(l, BOB);
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.Contested.selector);
        desk.approve(t, a);
        vm.prank(SAFE);
        desk.reject(t, a);
        _approve(l, b);
        vm.prank(ALICE);
        desk.withdrawRefund();
        assertEq(l.token.balanceOf(ALICE), HOLD);
        assertEq(usdc.balanceOf(ALICE), 0, "AF-102: the rejected fee is not refunded");
        assertEq(l.token.balanceOf(BOB), HOLD - BURN);
        assertEq(l.token.balanceOf(address(desk)), 0);
        assertEq(desk.routerFeesOwed(), 2 * FEE, "the rejected and the approved fee");
        assertEq(usdc.balanceOf(address(desk)), 2 * FEE, "the router's credited fees only");
    }

    function test_int_R_CTO_4_lapsedThenExpired() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a = _apply(l, ALICE);
        vm.warp(vm.getBlockTimestamp() + 14 days);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.Lapsed.selector, a));
        desk.approve(t, a);
        desk.expire(a);
        vm.prank(ALICE);
        desk.withdrawRefund();
        assertEq(l.token.balanceOf(ALICE), HOLD);
        assertEq(usdc.balanceOf(ALICE), FEE);
        assertEq(registry.configOf(t).wallet, WALLET, "nothing changed");
    }

    /// @notice R-CTO-2: the inactivity window and the burn are the application's snapshot, not the current values.
    function test_int_R_CTO_2_snapshotGovernsApproval() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a = _apply(l, ALICE);
        vm.startPrank(SAFE);
        desk.setInactivityWindow(30 days);
        desk.setBurnBps(0);
        desk.setLapse(1 days);
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 3 days);
        _approve(l, a);
        assertEq(l.token.balanceOf(DEAD), BURN);
        // A later application uses the new window (and lapses after 1 day, the v2.13 floor at minAge 0).
        uint256 b = _apply(l, BOB);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.Lapsed.selector, b));
        desk.approve(t, b);
        assertEq(desk.applicationOf(b).snap.inactivityWindow, 30 days);
    }
}
