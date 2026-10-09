// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {P3Base} from "./P3Base.sol";

/// @notice IdentityClaims against the REAL registry, desk, token and escrow: identity claims as activity (R-CR-7),
///         identity write paths running the desk's cancel (R-CR-5, R-CTO-5), a reassign then a CTO of the former
///         identity launch and the identity's carry afterwards (R-ESC-5), and the escrow's solvency through it all.
///         Delta D1 (I11): an IDENTITY launch can never be taken over (`applyForTakeover` reverts
///         `IdentityLaunchNotTakeoverEligible`); only one reassigned away from IDENTITY can.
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

    function _expectNotEligible(L memory l, address who) internal {
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(who, HOLD);
        usdc.mint(who, FEE);
        vm.startPrank(who);
        l.token.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        vm.expectRevert(
            abi.encodeWithSelector(IArgusV6TakeoverDesk.IdentityLaunchNotTakeoverEligible.selector, address(l.token))
        );
        desk.applyForTakeover(address(l.token), 1, "x");
        vm.stopPrank();
    }

    /// @notice R-CR-7: a real identity claim (zero-amount included) is activity: it restarts the inactivity window.
    ///         Delta D1 (I11): it no longer has a CTO application to block - none can be made on an IDENTITY launch
    ///         (was: the claim held `approve` off until `lastActive + 3 days`).
    function test_int_R_ID_4_identityClaimBlocksCto() public {
        L memory l = _idLaunch(X, S);
        uint256 t0 = vm.getBlockTimestamp();
        _expectNotEligible(l, BOB);
        vm.warp(t0 + 2 days);
        _claim(X, S, ALICE, _one(address(l.token))); // nothing owed: still activity
        assertEq(registry.lastActive(address(l.token)), t0 + 2 days, "the claim is activity");
        _expectNotEligible(l, BOB);
    }

    /// @notice R-ID-7 / R-ID-8 via R-CR-5: reassign and migrate (remap) each still run the desk's `cancelAll` and the
    ///         remap restarts the window. Delta D1 (I11): an IDENTITY launch holds no application to cancel (apply
    ///         reverts); after the reassign to WALLET the launch is eligible under the normal rules.
    function test_int_R_ID_7_R_ID_8_writePathsCancelCto() public {
        L memory a = _idLaunch(X, S);
        L memory b = _idLaunch(X, S);
        _expectNotEligible(a, BOB);
        _expectNotEligible(b, ALICE);
        vm.expectCall(address(desk), abi.encodeCall(desk.cancelAll, (address(a.token))), 1);
        vm.prank(SAFE);
        ic.reassign(address(a.token), _wallet(WALLET));
        uint256 ia = _applyFor(a, BOB);
        assertEq(uint8(desk.applicationOf(ia).status), uint8(IArgusV6TakeoverDesk.Status.PENDING), "eligible now");
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, S, GITHUB, S);
        vm.expectCall(address(desk), abi.encodeCall(desk.cancelAll, (address(b.token))), 1);
        ic.migrateTokens(_key(X, S), _one(address(b.token)));
        vm.stopPrank();
        _expectNotEligible(b, ALICE); // still IDENTITY (the new key)
        // The remap restarted the window (v2.12, Q-P2A-1).
        assertEq(registry.lastActive(address(b.token)), vm.getBlockTimestamp());
    }

    /// @notice R-CR-4 / R-ESC-5 after Delta D1 (I11): an identity launch is reassigned to WALLET by the Safe (the
    ///         identity's undrawn moves to its carry), then taken over under the normal rules; the identity claims its
    ///         carry afterwards (paid, not activity); the winner's fees never reach the identity.
    function test_int_R_ID_4_ctoThenCarryClaim() public {
        L memory l = _idLaunch(X, S);
        _book(l, 1_000e6);
        _expectNotEligible(l, BOB);
        vm.prank(SAFE);
        ic.reassign(address(l.token), _wallet(WALLET));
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

    /// @notice I-3 through identity flows: after claims, a migrate and more claims, the escrow holds at least every
    ///         owed lane; everything the identity lane accrued is either paid or still owed to exactly one live key.
    ///         Delta D1 (I11): once the identity has claimed, the launch can leave IDENTITY by no path (a CTO is
    ///         refused at apply, a reassign `AlreadyClaimed`), so the flow keeps the identity (was: claim -> CTO).
    function test_int_carryConservationAcrossFlows() public {
        bytes32 kx = _key(X, S);
        bytes32 kg = _key(GITHUB, S);
        L memory l = _idLaunch(X, S);
        _book(l, 1_000e6); // X: 140
        _claim(X, S, ALICE, _one(address(l.token))); // paid 140, claimed
        _book(l, 2_000e6); // X: 280
        _expectNotEligible(l, BOB);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSignature("AlreadyClaimed(address)", address(l.token)));
        ic.reassign(address(l.token), _wallet(WALLET));
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, S, GITHUB, S);
        ic.migrateTokens(kx, _one(address(l.token)));
        vm.stopPrank();
        assertEq(ic.owedTo(kx, address(l.token)), 0);
        assertEq(ic.owedTo(kg, address(l.token)), 280e6);
        _book(l, 3_000e6); // GITHUB: 420
        _claim(GITHUB, S, ALICE, _one(address(l.token)));
        assertEq(quote.balanceOf(ALICE), 840e6, "140 + 280 + 420: every identity wei paid once");
        assertEq(l.escrow.identityCarryTotal(), 0);
        assertEq(l.escrow.creatorAccrued(), 840e6, "accrued = paid to the identity");
    }
}
