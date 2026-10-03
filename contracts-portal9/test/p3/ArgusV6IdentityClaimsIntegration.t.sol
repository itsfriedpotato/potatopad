// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {P3Base} from "./P3Base.sol";

/// @notice IdentityClaims against the REAL registry, desk, token and escrow: identity claims as CTO activity
///         (R-CR-7, R-CTO-4), identity write paths cancelling CTO applications (R-CR-5, R-CTO-5), a CTO of an identity
///         launch and the identity's carry afterwards (R-ESC-5), and the escrow's solvency through it all.
contract ArgusV6IdentityClaimsIntegrationTest is P3Base {
    uint256 constant S = 31_337;

    function _applyFor(L memory l, address who) internal returns (uint256 id) {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(who, HOLD);
        usdc.mint(who, FEE);
        vm.startPrank(who);
        l.token.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        id = desk.applyForTakeover(address(l.token), 1, "x");
        vm.stopPrank();
    }

    /// @notice R-CR-7 / R-CTO-4: a real identity claim (zero-amount included) restarts the CTO window; the desk refuses
    ///         `approve` until `lastActive + 3 days`.
    function test_int_R_ID_4_identityClaimBlocksCto() public {
        L memory l = _idLaunch(X, S);
        uint256 t0 = vm.getBlockTimestamp();
        uint256 id = _applyFor(l, BOB);
        vm.warp(t0 + 2 days);
        _claim(X, S, ALICE, _one(address(l.token))); // nothing owed: still activity
        vm.warp(t0 + 3 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(address(l.token), id);
        vm.warp(t0 + 5 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(address(l.token), id);
        vm.warp(t0 + 5 days);
        vm.prank(SAFE);
        desk.approve(address(l.token), id);
        assertEq(uint8(registry.configOf(address(l.token)).mode), uint8(PayoutMode.WALLET));
    }

    /// @notice R-ID-7 / R-ID-8 via R-CR-5: reassign and migrate (remap) each cancel the token's open CTO applications;
    ///         both refunds are pull balances, in full.
    function test_int_R_ID_7_R_ID_8_writePathsCancelCto() public {
        L memory a = _idLaunch(X, S);
        L memory b = _idLaunch(X, S);
        uint256 ia = _applyFor(a, BOB);
        uint256 ib = _applyFor(b, ALICE);
        vm.prank(SAFE);
        ic.reassign(address(a.token), _wallet(WALLET));
        assertEq(uint8(desk.applicationOf(ia).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, S, GITHUB, S);
        assertEq(uint8(desk.applicationOf(ib).status), uint8(IArgusV6TakeoverDesk.Status.PENDING), "O(1) record");
        ic.migrateTokens(_key(X, S), _one(address(b.token)));
        vm.stopPrank();
        assertEq(uint8(desk.applicationOf(ib).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        assertEq(desk.refundOf(BOB, address(a.token)), HOLD);
        assertEq(desk.refundOf(ALICE, address(usdc)), FEE);
        // The remap restarted the window (v2.12, Q-P2A-1).
        assertEq(registry.lastActive(address(b.token)), vm.getBlockTimestamp());
    }

    /// @notice R-CR-4 / R-ESC-5: a CTO of an identity launch moves the identity's undrawn to its carry; the identity
    ///         claims it afterwards (paid, not activity); the winner's fees never reach the identity.
    function test_int_R_ID_4_ctoThenCarryClaim() public {
        L memory l = _idLaunch(X, S);
        _book(l, 1_000e6);
        _cto(l, BOB);
        _book(l, 2_000e6); // the winner's 280e6
        assertEq(ic.owedTo(_key(X, S), address(l.token)), 140e6);
        uint64 la = registry.lastActive(address(l.token));
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        _claim(X, S, ALICE, _one(address(l.token)));
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertEq(registry.lastActive(address(l.token)), la, "an old identity's claim is not activity");
        assertFalse(ic.claimedFrom(address(l.token)));
        vm.prank(BOB);
        assertEq(l.escrow.claimCreator(), 280e6, "the winner's stream is untouched");
    }

    /// @notice R-CR-1 v2.14 (Q-P3-3) with the REAL IdentityClaims: after a chain X:S -> GITHUB:S -> X:T, binding a
    ///         launch to the old key or to the intermediate key is refused (`IdentityMigrated(key)`); the final key
    ///         and a never-migrated key bind, and the final key claims there.
    function test_int_R_CR_1_bindRefusesMigratedKey() public {
        uint256 t2 = S + 1;
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, S, GITHUB, S);
        ic.migrateIdentity(GITHUB, S, X, t2);
        vm.stopPrank();
        L memory l = _deploy();
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.IdentityMigrated.selector, _key(X, S)));
        portal.recordLaunch(address(l.token), _identity(X, S), LAUNCHER);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.IdentityMigrated.selector, _key(GITHUB, S)));
        portal.recordLaunch(address(l.token), _identity(GITHUB, S), LAUNCHER);
        assertFalse(portal.isPortal9Launch(address(l.token)));
        assertEq(registry.escrowOf(address(l.token)), address(0));

        portal.recordLaunch(address(l.token), _identity(X, t2), LAUNCHER);
        assertEq(registry.identityKeyOf(address(l.token)), _key(X, t2));
        L memory fresh = _idLaunch(GITHUB, S + 2);
        assertEq(registry.identityKeyOf(address(fresh.token)), _key(GITHUB, S + 2), "never migrated");

        _book(l, 1_000e6);
        _claim(X, t2, ALICE, _one(address(l.token)));
        assertEq(quote.balanceOf(ALICE), 140e6);
        assertTrue(ic.claimedFrom(address(l.token)));
    }

    /// @notice I-3 through identity flows: after claims, a reassign, a CTO and a migrate, the escrow holds at least
    ///         every owed lane; everything the identity lane accrued is either paid or still owed to exactly one live key.
    function test_int_carryConservationAcrossFlows() public {
        bytes32 kx = _key(X, S);
        bytes32 kg = _key(GITHUB, S);
        L memory l = _idLaunch(X, S);
        _book(l, 1_000e6); // X: 140
        _claim(X, S, ALICE, _one(address(l.token))); // paid 140, claimed
        _book(l, 2_000e6); // X: 280
        _cto(l, BOB); // X carry 280; WALLET(BOB)
        _book(l, 3_000e6); // BOB: 420
        vm.prank(SAFE);
        ic.migrateIdentity(X, S, GITHUB, S);
        assertEq(ic.owedTo(kx, address(l.token)), 0);
        assertEq(ic.owedTo(kg, address(l.token)), 280e6);
        _claim(GITHUB, S, ALICE, _one(address(l.token)));
        assertEq(quote.balanceOf(ALICE), 420e6, "140 + 280: every identity wei paid once");
        assertEq(l.escrow.identityCarryTotal(), 0);
        vm.prank(BOB);
        l.escrow.claimCreator();
        assertEq(quote.balanceOf(BOB), 420e6);
        assertEq(l.escrow.creatorAccrued(), 840e6, "accrued = paid to the identity + paid to the winner");
    }
}
