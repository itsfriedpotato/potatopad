// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VmSafe} from "forge-std/Vm.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6SafeOwned} from "../../src/base/ArgusV6SafeOwned.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {P2bBase} from "./P2bBase.sol";

/// @notice Unit tests of ArgusV6TakeoverDesk (PRD §6.11): every R-CTO rule, revert, event and auth check. The desk
///         runs against the real CreatorRegistry, token and escrow (P2bBase); the Portal and IdentityClaims are mocks.
contract ArgusV6TakeoverDeskTest is P2bBase {
    // ================================================================ wiring and construction (§10 step 2)
    function test_constructorAndWire() public {
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6TakeoverDesk(address(0), address(usdc), address(registry), ROUTER);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6TakeoverDesk(SAFE, address(0), address(registry), ROUTER);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6TakeoverDesk(SAFE, address(usdc), address(0), ROUTER);
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        new ArgusV6TakeoverDesk(SAFE, address(usdc), address(registry), address(0));

        ArgusV6TakeoverDesk d = new ArgusV6TakeoverDesk(SAFE, address(usdc), address(registry), ROUTER);
        assertEq(d.safe(), SAFE);
        assertEq(address(d.usdc()), address(usdc));
        assertEq(address(d.registry()), address(registry));
        assertEq(d.router(), ROUTER);
        assertEq(d.deployer(), address(this));
        assertEq(d.nextAppId(), 1);
        // Before `wire` nobody can apply.
        L memory l = _walletLaunch();
        vm.expectRevert(IArgusV6TakeoverDesk.NotWired.selector);
        d.applyForTakeover(address(l.token), 1, "x");
        // Deployer-only, non-zero, once, with its event.
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.NotDeployer.selector);
        d.wire(address(portal));
        vm.expectRevert(ArgusV6SafeOwned.ZeroAddress.selector);
        d.wire(address(0));
        vm.expectEmit(address(d));
        emit IArgusV6TakeoverDesk.Wired(address(portal));
        d.wire(address(portal));
        assertEq(address(d.portal()), address(portal));
        vm.expectRevert(IArgusV6TakeoverDesk.AlreadyWired.selector);
        d.wire(address(1));
    }

    // ================================================================ R-CTO-2 parameters
    function test_R_CTO_2_defaults() public view {
        IArgusV6TakeoverDesk.Params memory p = desk.params();
        assertEq(p.holdBps, 1_000);
        assertEq(p.burnBps, 500);
        assertEq(p.fee, 250e6, "250 USDC (6 decimals)");
        assertEq(p.lapse, 14 days);
        assertEq(p.minAge, 0);
        assertEq(p.inactivityWindow, 3 days);
    }

    function test_R_CTO_2_settersSafeOnlyWithOldNewEvents() public {
        bytes[6] memory calls = [
            abi.encodeCall(desk.setHoldBps, (2_000)),
            abi.encodeCall(desk.setBurnBps, (100)),
            abi.encodeCall(desk.setFee, (1e6)),
            abi.encodeCall(desk.setLapse, (7 days)),
            abi.encodeCall(desk.setMinAge, (1 days)),
            abi.encodeCall(desk.setInactivityWindow, (5 days))
        ];
        for (uint256 i; i < calls.length; ++i) {
            vm.prank(LAUNCHER);
            (bool ok, bytes memory ret) = address(desk).call(calls[i]);
            assertFalse(ok);
            // forge-lint: disable-next-line(unsafe-typecast) -- the revert selector
            assertEq(bytes4(ret), ArgusV6SafeOwned.NotSafe.selector);
        }
        vm.startPrank(SAFE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.HoldBpsSet(1_000, 2_000);
        desk.setHoldBps(2_000);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.BurnBpsSet(500, 100);
        desk.setBurnBps(100);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.FeeSet(250e6, 1e6);
        desk.setFee(1e6);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.LapseSet(14 days, 7 days);
        desk.setLapse(7 days);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.MinAgeSet(0, 1 days);
        desk.setMinAge(1 days);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.InactivityWindowSet(3 days, 5 days);
        desk.setInactivityWindow(5 days);
        vm.stopPrank();
        IArgusV6TakeoverDesk.Params memory p = desk.params();
        assertEq(p.holdBps, 2_000);
        assertEq(p.burnBps, 100);
        assertEq(p.fee, 1e6);
        assertEq(p.lapse, 7 days);
        assertEq(p.minAge, 1 days);
        assertEq(p.inactivityWindow, 5 days);
    }

    /// @notice The only bounds: holdBps <= 10,000 (a deposit can't exceed supply) and burnBps <= holdBps (the burn
    ///         comes out of the deposit).
    function test_R_CTO_2_setterBounds() public {
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.HoldBpsTooHigh.selector, uint16(10_001)));
        desk.setHoldBps(10_001);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.BurnAboveHold.selector, uint16(1_001), uint16(1_000)));
        desk.setBurnBps(1_001);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.BurnAboveHold.selector, uint16(500), uint16(499)));
        desk.setHoldBps(499);
        desk.setHoldBps(10_000);
        desk.setBurnBps(10_000);
        desk.setBurnBps(0);
        desk.setHoldBps(0);
        vm.stopPrank();
    }

    /// @notice R-CTO-2: every parameter is snapshotted into the application when it is made; later changes never
    ///         reach it.
    function test_R_CTO_2_snapshottedPerApplication() public {
        L memory l = _walletLaunch();
        uint256 a1 = _apply(l, ALICE);
        vm.startPrank(SAFE);
        desk.setHoldBps(3_000);
        desk.setBurnBps(2_000);
        desk.setFee(1);
        desk.setLapse(1 days);
        desk.setMinAge(10 days);
        desk.setInactivityWindow(30 days);
        vm.stopPrank();
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(a1);
        assertEq(a.snap.holdBps, 1_000);
        assertEq(a.snap.burnBps, 500);
        assertEq(a.snap.fee, FEE);
        assertEq(a.snap.lapse, 14 days);
        assertEq(a.snap.minAge, 0);
        assertEq(a.snap.inactivityWindow, 3 days);
        assertEq(a.deposit, HOLD);
        // The snapshot governs approval: inactivity 3 days (not 30), minAge 0 (not 10 days), lapse 14 days (not 1).
        vm.warp(block.timestamp + 3 days);
        _approve(l, a1);
        assertEq(l.token.balanceOf(DEAD), BURN, "burnBps 500 from the snapshot");
        assertEq(l.token.balanceOf(ALICE), HOLD - BURN);
        assertEq(desk.routerFeesOwed(), FEE, "the snapshotted fee");

        // A new application takes the new values.
        L memory l2 = _walletLaunch();
        _fund(l2, BOB, 300_000_000e18, 1);
        vm.prank(BOB);
        uint256 a2 = desk.applyForTakeover(address(l2.token), 2, "b");
        a = desk.applicationOf(a2);
        assertEq(a.deposit, 300_000_000e18);
        assertEq(a.snap.fee, 1);
        assertEq(a.snap.minAge, 10 days);
    }

    // ================================================================ R-CTO-3 apply
    function test_R_CTO_3_apply() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _fund(l, ALICE);
        uint256 tokBefore = l.token.balanceOf(ALICE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Applied(t, ALICE, 1, 777, "tg:@alice");
        vm.prank(ALICE);
        uint256 id = desk.applyForTakeover(t, 777, "tg:@alice");
        assertEq(id, 1);
        assertEq(desk.nextAppId(), 2);
        assertEq(tokBefore - l.token.balanceOf(ALICE), 100_000_000e18, "holdBps x totalSupply / 10,000 = 10%");
        assertEq(l.token.balanceOf(address(desk)), HOLD);
        assertEq(usdc.balanceOf(address(desk)), 250e6, "250 USDC");
        assertEq(usdc.balanceOf(ALICE), 0);
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        assertEq(a.token, t);
        assertEq(a.applicant, ALICE);
        assertEq(a.appliedAt, block.timestamp);
        assertEq(uint8(a.status), uint8(IArgusV6TakeoverDesk.Status.PENDING));
        assertEq(desk.openCount(t), 1);
        assertFalse(desk.isContested(t));
        uint256[] memory p = desk.pendingOf(t);
        assertEq(p.length, 1);
        assertEq(p[0], id);
    }

    function test_R_CTO_3_applyRefusals() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        // Not a Portal 9 launch (deployed, but no launch record).
        L memory stray = _deploy();
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPortal9Launch.selector, address(stray.token)));
        vm.prank(ALICE);
        desk.applyForTakeover(address(stray.token), 1, "x");
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPortal9Launch.selector, address(0xBEEF)));
        desk.applyForTakeover(address(0xBEEF), 1, "x");
        // Reserved applicants (the Portal mock's reserved set): the router, the launch's own escrow, the registry.
        address[3] memory rs = [ROUTER, address(l.escrow), address(registry)];
        for (uint256 i; i < rs.length; ++i) {
            vm.prank(rs[i]);
            vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.ReservedApplicant.selector, rs[i]));
            desk.applyForTakeover(t, 1, "x");
        }
        // Not enough tokens, or no USDC: the pull fails and nothing is recorded.
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l.token.transfer(BOB, HOLD - 1);
        usdc.mint(BOB, FEE);
        vm.startPrank(BOB);
        l.token.approve(address(desk), type(uint256).max);
        usdc.approve(address(desk), type(uint256).max);
        vm.expectRevert();
        desk.applyForTakeover(t, 1, "x");
        vm.stopPrank();
        _fund(l, CAROL, HOLD, FEE - 1);
        vm.prank(CAROL);
        vm.expectRevert();
        desk.applyForTakeover(t, 1, "x");
        assertEq(desk.nextAppId(), 1);
        assertEq(desk.pendingOf(t).length, 0);
    }

    /// @notice R-CTO-3: identity launches are eligible.
    function test_R_CTO_3_identityLaunchEligible() public {
        L memory l = _launch(_identity(X, 1));
        uint256 id = _apply(l, ALICE);
        assertEq(desk.openCount(address(l.token)), 1);
        vm.warp(block.timestamp + 3 days);
        _approve(l, id);
        PayoutConfig memory c = registry.configOf(address(l.token));
        assertEq(uint8(c.mode), uint8(PayoutMode.WALLET));
        assertEq(c.wallet, ALICE);
    }

    /// @notice R-CTO-3: several applications are allowed and make the token contested.
    function test_R_CTO_3_contested() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a1 = _apply(l, ALICE);
        assertFalse(desk.isContested(t));
        uint256 a2 = _apply(l, BOB);
        assertTrue(desk.isContested(t));
        assertEq(desk.openCount(t), 2);
        vm.warp(block.timestamp + 3 days);
        vm.startPrank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.Contested.selector);
        desk.approve(t, a1);
        vm.expectRevert(IArgusV6TakeoverDesk.Contested.selector);
        desk.approve(t, a2);
        // Resolving one makes the other approvable.
        desk.reject(t, a2);
        assertFalse(desk.isContested(t));
        desk.approve(t, a1);
        vm.stopPrank();
    }

    /// @notice Bounded pending set: `cancelAll` runs inside the registry's recovery, so its loop is capped. At the
    ///         default holdBps the supply allows no more anyway; the cap binds only if the Safe lowers holdBps.
    function test_pendingCapPerToken() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        vm.prank(SAFE);
        desk.setHoldBps(600);
        uint256 cap = desk.MAX_PENDING_PER_TOKEN();
        assertEq(cap, 10);
        for (uint256 i; i < cap; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            address who = address(uint160(0xE000 + i));
            _fund(l, who, 60_000_000e18, FEE);
            vm.prank(who);
            desk.applyForTakeover(t, i, "x");
        }
        _fund(l, ALICE, 60_000_000e18, FEE);
        vm.prank(ALICE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.TooManyApplications.selector, t));
        desk.applyForTakeover(t, 1, "x");
        // A lapsed application still holds its slot until `expire`; then the slot frees.
        vm.warp(block.timestamp + 14 days);
        desk.expire(1);
        vm.prank(ALICE);
        desk.applyForTakeover(t, 1, "x");
        // The recovery path clears all ten in one call (gas measured in the report).
        vm.prank(SAFE);
        uint256 g = gasleft();
        registry.recoverLeg(t, 0, address(0xD00D));
        emit log_named_uint("recoverLeg incl. cancelAll of 10 pending applications, gas", g - gasleft());
        assertEq(desk.pendingOf(t).length, 0);
    }

    // ================================================================ R-CTO-4 approve
    function test_R_CTO_4_approveAtomically() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _book(l, 1_000_000);
        uint256 id = _apply(l, ALICE);
        vm.warp(block.timestamp + 3 days);
        uint256 deadBefore = l.token.balanceOf(DEAD);
        address[] memory old = registry.payeesOf(t);
        bytes32 oldHash = keccak256(abi.encode(old, bytes32(0)));

        vm.startStateDiffRecording();
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorOfRecordChanged(t, LAUNCHER, ALICE);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CtoApplied(t, oldHash, ALICE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Approved(t, id, ALICE, 50_000_000e18, 50_000_000e18, 250e6);
        _approve(l, id);
        VmSafe.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();
        assertEq(_writeSurfaceViolations(acc), 0, "R-CTO-1 write surface");

        // 1. ctoApply: WALLET(applicant), creator of record, lastActive, epoch closed.
        PayoutConfig memory c = registry.configOf(t);
        assertEq(uint8(c.mode), uint8(PayoutMode.WALLET));
        assertEq(c.wallet, ALICE);
        assertEq(registry.creatorOfRecord(t), ALICE);
        assertEq(registry.lastActive(t), block.timestamp, "CTO-B: the winner starts fresh");
        assertEq(l.escrow.currentEpoch(), 1, "settleCreator closed epoch 0");
        // 2. burn 5% of supply to 0x...dEaD; 3. return the rest of the deposit.
        assertEq(l.token.balanceOf(DEAD) - deadBefore, 50_000_000e18);
        assertEq(l.token.balanceOf(ALICE), 50_000_000e18);
        assertEq(l.token.balanceOf(address(desk)), 0);
        // 4. the fee is a pull balance of the router: no USDC moved.
        assertEq(desk.routerFeesOwed(), 250e6);
        assertEq(usdc.balanceOf(address(desk)), 250e6);
        assertEq(usdc.balanceOf(ROUTER), 0);
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        assertEq(uint8(a.status), uint8(IArgusV6TakeoverDesk.Status.APPROVED));
        assertEq(desk.pendingOf(t).length, 0);
        assertEq(desk.refundOf(ALICE, t), 0, "an approval credits no refund");

        // The router's balance is paid by anyone, once.
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RouterFeesWithdrawn(ROUTER, 250e6);
        vm.prank(KEEPER);
        desk.withdrawRouterFees();
        assertEq(usdc.balanceOf(ROUTER), 250e6);
        assertEq(desk.routerFeesOwed(), 0);
        desk.withdrawRouterFees(); // nothing owed: a no-op
        assertEq(usdc.balanceOf(ROUTER), 250e6);
    }

    function test_R_CTO_4_approveRefusals() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        L memory other = _walletLaunch();
        uint256 id = _apply(l, ALICE);
        vm.warp(block.timestamp + 3 days);
        // Safe-only.
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        desk.approve(t, id);
        vm.startPrank(SAFE);
        // Unknown id, or the id of another token.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.UnknownApplication.selector, 99));
        desk.approve(t, 99);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.UnknownApplication.selector, id));
        desk.approve(address(other.token), id);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.UnknownApplication.selector, 0));
        desk.approve(address(0), 0);
        // Resolved.
        desk.approve(t, id);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPending.selector, id));
        desk.approve(t, id);
        vm.stopPrank();
    }

    /// @notice R-CTO-4: `now >= appliedAt + minAge` (boundary second).
    function test_R_CTO_4_minAge() public {
        vm.prank(SAFE);
        desk.setMinAge(5 days);
        L memory l = _walletLaunch();
        uint256 id = _apply(l, ALICE);
        uint256 t0 = block.timestamp;
        vm.warp(t0 + 5 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.TooEarly.selector, id));
        desk.approve(address(l.token), id);
        vm.warp(t0 + 5 days);
        _approve(l, id);
    }

    /// @notice R-CTO-4: `now < appliedAt + lapse` (boundary second); a lapsed application can only be expired or
    ///         rejected.
    function test_R_CTO_4_lapse() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        uint256 t0 = block.timestamp;
        vm.warp(t0 + 14 days);
        assertEq(desk.openCount(t), 0, "lapsed: not open");
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.Lapsed.selector, id));
        desk.approve(t, id);
        vm.warp(t0 + 14 days - 1);
        assertEq(desk.openCount(t), 1);
        _approve(l, id);
    }

    /// @notice R-CTO-4: "a lapsed application never counts toward exactly one".
    function test_R_CTO_4_lapsedApplicationDoesNotContest() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _apply(l, ALICE);
        vm.warp(block.timestamp + 13 days);
        uint256 bob = _apply(l, BOB);
        assertTrue(desk.isContested(t));
        vm.warp(block.timestamp + 1 days); // Alice's application lapses (not expired: still pending)
        assertEq(desk.pendingOf(t).length, 2);
        assertEq(desk.openCount(t), 1);
        assertFalse(desk.isContested(t));
        _approve(l, bob);
        assertEq(registry.configOf(t).wallet, BOB);
        // Alice's lapsed application is still refundable by `expire`.
        desk.expire(1);
        assertEq(desk.refundOf(ALICE, t), HOLD);
    }

    /// @notice R-CTO-4: `now >= registry.lastActive(token) + snap.inactivityWindow`, else `PayeeStillActive`
    ///         (boundary second). Even the Safe can't override it.
    function test_R_CTO_4_payeeStillActiveBoundary() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 bound0 = registry.lastActive(t);
        uint256 id = _apply(l, ALICE);
        vm.warp(bound0 + 3 days - 1);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        vm.warp(bound0 + 3 days);
        _approve(l, id);
    }

    // ================================================================ R-CTO-5 refunds (never pushed)
    function test_R_CTO_5_reject() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        desk.reject(t, id);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, t, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, address(usdc), FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Rejected(t, id);
        vm.prank(SAFE);
        desk.reject(t, id);
        // Nothing was pushed.
        assertEq(l.token.balanceOf(ALICE), 0);
        assertEq(usdc.balanceOf(ALICE), 0);
        assertEq(desk.refundOf(ALICE, t), HOLD);
        assertEq(desk.refundOf(ALICE, address(usdc)), FEE);
        assertEq(uint8(desk.applicationOf(id).status), uint8(IArgusV6TakeoverDesk.Status.REJECTED));
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPending.selector, id));
        desk.reject(t, id);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.UnknownApplication.selector, id));
        desk.reject(address(1), id);
        // Pull: both assets in one call, with their events.
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundWithdrawn(ALICE, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetWithdrawn(ALICE, t, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundWithdrawn(ALICE, FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetWithdrawn(ALICE, address(usdc), FEE);
        vm.prank(ALICE);
        desk.withdrawRefund();
        assertEq(l.token.balanceOf(ALICE), HOLD, "deposit returned in full");
        assertEq(usdc.balanceOf(ALICE), FEE, "fee returned in full");
        assertEq(desk.refundAssetsOf(ALICE).length, 0);
        vm.prank(ALICE);
        desk.withdrawRefund(); // nothing owed: a no-op
    }

    function test_R_CTO_5_rejectAll() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a1 = _apply(l, ALICE);
        uint256 a2 = _apply(l, BOB);
        vm.warp(block.timestamp + 15 days); // lapsed ones are rejected too
        uint256 a3 = _apply(l, CAROL);
        vm.prank(ALICE);
        vm.expectRevert(ArgusV6SafeOwned.NotSafe.selector);
        desk.rejectAll(t);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Rejected(t, a3);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Rejected(t, a2);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Rejected(t, a1);
        vm.prank(SAFE);
        desk.rejectAll(t);
        assertEq(desk.pendingOf(t).length, 0);
        assertEq(desk.refundOf(ALICE, t) + desk.refundOf(BOB, t) + desk.refundOf(CAROL, t), 3 * HOLD);
        assertEq(desk.refundOf(BOB, address(usdc)), FEE);
        vm.prank(SAFE);
        desk.rejectAll(t); // empty: a no-op
    }

    function test_R_CTO_5_expire() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        uint256 t0 = block.timestamp;
        vm.warp(t0 + 14 days - 1);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotLapsed.selector, id));
        desk.expire(id);
        vm.warp(t0 + 14 days);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Expired(id);
        vm.prank(KEEPER); // permissionless
        desk.expire(id);
        assertEq(uint8(desk.applicationOf(id).status), uint8(IArgusV6TakeoverDesk.Status.EXPIRED));
        assertEq(desk.refundOf(ALICE, t), HOLD);
        assertEq(desk.refundOf(ALICE, address(usdc)), FEE);
        assertEq(l.token.balanceOf(ALICE), 0, "never pushed");
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPending.selector, id));
        desk.expire(id);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotPending.selector, 42));
        desk.expire(42);
    }

    /// @notice R-CTO-5: `cancelAll` is registry-only; every registry path that must cancel does (R-CR-3, R-CR-3b,
    ///         R-CR-5), and the CTO itself does not (Q-P2A-6).
    function test_R_CTO_5_cancelAllRegistryOnly() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.NotRegistry.selector);
        desk.cancelAll(t);
        vm.expectRevert(IArgusV6TakeoverDesk.NotRegistry.selector);
        desk.cancelAll(t);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, t, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, address(usdc), FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Cancelled(t, id);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, address(0xD00D));
        assertEq(uint8(desk.applicationOf(id).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        assertEq(l.token.balanceOf(ALICE), 0, "never pushed");

        // An approved payout change cancels.
        uint256 id2 = _apply(l, BOB);
        vm.prank(address(0xD00D));
        registry.requestPayoutChange(t, 0, address(0xD00E));
        vm.prank(SAFE);
        registry.approvePayoutRequest(t, 0);
        assertEq(uint8(desk.applicationOf(id2).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));

        // Reassign and migrate cancel (IDENTITY launches).
        L memory li = _launch(_identity(X, 1));
        uint256 id3 = _apply(li, CAROL);
        identity.migrate(address(li.token), GITHUB, 2);
        assertEq(uint8(desk.applicationOf(id3).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        uint256 id4 = _apply(li, CAROL);
        identity.reassign(address(li.token), _wallet(address(0xD00F)));
        assertEq(uint8(desk.applicationOf(id4).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        assertEq(desk.refundOf(CAROL, address(li.token)), 2 * HOLD);
        assertEq(desk.refundOf(CAROL, address(usdc)), 2 * FEE);

        // A closed-leg recovery cancels nothing (R-CR-3 v2.11).
        L memory l3 = _walletLaunch();
        uint256 id5 = _apply(l3, ALICE);
        vm.warp(block.timestamp + 3 days);
        _approve(l3, id5);
        uint256 id6 = _apply(l3, BOB);
        vm.prank(SAFE);
        registry.recoverClosedLeg(address(l3.token), 0, 0, address(0xD010));
        assertEq(uint8(desk.applicationOf(id6).status), uint8(IArgusV6TakeoverDesk.Status.PENDING));
    }

    /// @notice R-CTO-5: per-asset withdrawal, so an asset that cannot be paid never strands the other.
    function test_R_CTO_5_withdrawRefundToken() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        vm.prank(SAFE);
        desk.reject(t, id);
        vm.prank(ALICE);
        desk.withdrawRefundToken(t);
        assertEq(l.token.balanceOf(ALICE), HOLD);
        assertEq(desk.refundOf(ALICE, t), 0);
        assertEq(desk.refundOf(ALICE, address(usdc)), FEE);
        vm.prank(ALICE);
        desk.withdrawRefundToken(t); // nothing owed: a no-op
        // The listed assets survive until `withdrawRefund`, which pays the rest and clears the list.
        assertEq(desk.refundAssetsOf(ALICE).length, 2);
        vm.prank(ALICE);
        desk.withdrawRefund();
        assertEq(usdc.balanceOf(ALICE), FEE);
        assertEq(desk.refundAssetsOf(ALICE).length, 0);
        // A second refund re-lists the asset once.
        id = _apply(l, ALICE);
        vm.prank(SAFE);
        desk.reject(t, id);
        assertEq(desk.refundAssetsOf(ALICE).length, 2);
    }

    // ================================================================ R-CTO-6 no early withdrawal
    function test_R_CTO_6_noEarlyWithdrawal() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _apply(l, ALICE);
        assertEq(desk.refundOf(ALICE, t), 0);
        assertEq(desk.refundOf(ALICE, address(usdc)), 0);
        vm.startPrank(ALICE);
        desk.withdrawRefund();
        desk.withdrawRefundToken(t);
        desk.withdrawRefundToken(address(usdc));
        vm.stopPrank();
        assertEq(l.token.balanceOf(ALICE), 0, "the deposit stays in the desk");
        assertEq(usdc.balanceOf(ALICE), 0);
        assertEq(l.token.balanceOf(address(desk)), HOLD);
        // No cancel / withdraw-by-application entry point exists.
        bytes[5] memory absent = [
            abi.encodeWithSignature("cancel(uint256)", 1),
            abi.encodeWithSignature("withdraw(uint256)", 1),
            abi.encodeWithSignature("withdrawApplication(uint256)", 1),
            abi.encodeWithSignature("cancelApplication(address,uint256)", t, 1),
            abi.encodeWithSignature("withdrawDeposit(uint256)", 1)
        ];
        for (uint256 i; i < absent.length; ++i) {
            vm.prank(ALICE);
            (bool ok,) = address(desk).call(absent[i]);
            assertFalse(ok);
        }
        // The applicant can't expire early either.
        vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.NotLapsed.selector, 1));
        vm.prank(ALICE);
        desk.expire(1);
    }

    // ================================================================ blocklists (R-CTO-4 I-11, R-CTO-5, AR-5)
    /// @notice A USDC-blocklisted applicant, router or desk never makes reject / rejectAll / expire / cancelAll /
    ///         approve revert. Only the blocked party's own withdrawal fails.
    function test_R_CTO_5_blocklistedApplicantNeverBlocks() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 a1 = _apply(l, ALICE);
        usdc.setBlocked(ALICE, true);
        vm.prank(SAFE);
        desk.reject(t, a1);
        uint256 a2 = _apply_unblocked(l, ALICE);
        vm.warp(block.timestamp + 14 days);
        desk.expire(a2);
        uint256 a3 = _apply_unblocked(l, ALICE);
        vm.prank(SAFE);
        desk.rejectAll(t);
        uint256 a4 = _apply_unblocked(l, ALICE);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, address(0xD00D)); // cancelAll inside a recovery
        assertEq(uint8(desk.applicationOf(a3).status), uint8(IArgusV6TakeoverDesk.Status.REJECTED));
        assertEq(uint8(desk.applicationOf(a4).status), uint8(IArgusV6TakeoverDesk.Status.CANCELLED));
        // Her USDC refund can't be paid to her; her tokens still can.
        vm.prank(ALICE);
        vm.expectRevert(bytes("blocklisted"));
        desk.withdrawRefund();
        vm.prank(ALICE);
        desk.withdrawRefundToken(t);
        assertEq(l.token.balanceOf(ALICE), 4 * HOLD);
        assertEq(desk.refundOf(ALICE, address(usdc)), 4 * FEE);
        // A blocklisted winner is approved too: approve moves no USDC.
        uint256 a5 = _apply_unblocked(l, ALICE);
        vm.warp(block.timestamp + 3 days);
        _approve(l, a5);
        assertEq(registry.configOf(t).wallet, ALICE);
    }

    function test_R_CTO_4_blocklistedRouterOrDeskNeverBlocksApprove() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        uint256 id = _apply(l, ALICE);
        vm.warp(block.timestamp + 3 days);
        usdc.setBlocked(ROUTER, true);
        usdc.setBlocked(address(desk), true);
        _approve(l, id);
        assertEq(desk.routerFeesOwed(), FEE);
        // Only the router's own payout stalls, and it is retried later.
        vm.expectRevert(bytes("blocklisted"));
        desk.withdrawRouterFees();
        // Rejections and cancellations also move no USDC.
        uint256 id2 = _apply_unblocked(l, BOB);
        vm.prank(SAFE);
        desk.reject(t, id2);
        usdc.setBlocked(ROUTER, false);
        usdc.setBlocked(address(desk), false);
        desk.withdrawRouterFees();
        assertEq(usdc.balanceOf(ROUTER), FEE);
    }

    /// @dev Apply while USDC blocks `who` or the desk: lift the block for the pull only.
    function _apply_unblocked(L memory l, address who) internal returns (uint256 id) {
        bool bw = usdc.blocked(who);
        bool bd = usdc.blocked(address(desk));
        usdc.setBlocked(who, false);
        usdc.setBlocked(address(desk), false);
        id = _apply(l, who);
        usdc.setBlocked(who, bw);
        usdc.setBlocked(address(desk), bd);
    }

    // ================================================================ R-CTO-1 write surface
    /// @notice Every desk entry point, recorded: the desk's own state-changing calls are only `ctoApply` and token /
    ///         USDC transfers (the invariant test repeats this over random sequences).
    function test_R_CTO_1_writeSurface() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _fund(l, ALICE);
        _fund(l, BOB);
        vm.startStateDiffRecording();
        vm.prank(ALICE);
        uint256 a1 = desk.applyForTakeover(t, 1, "a");
        vm.prank(BOB);
        uint256 a2 = desk.applyForTakeover(t, 2, "b");
        vm.prank(SAFE);
        desk.reject(t, a2);
        vm.warp(block.timestamp + 3 days);
        vm.prank(SAFE);
        desk.approve(t, a1);
        vm.prank(BOB);
        desk.withdrawRefund();
        desk.withdrawRouterFees();
        VmSafe.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();
        assertEq(_writeSurfaceViolations(acc), 0);
        // The desk holds no allowances and never approves anyone.
        assertEq(l.token.allowance(address(desk), address(registry)), 0);
        assertEq(usdc.allowance(address(desk), ROUTER), 0);
    }

    /// @notice R-CTO-1: the desk is excluded from dividends (§5 step 6), so deposits earn none (R-CTO-8 copy).
    function test_R_CTO_1_excludedFromDividends() public {
        L memory l = _walletLaunch();
        _apply(l, ALICE);
        assertTrue(l.token.isExcluded(address(desk)));
        _book(l, 1_000_000);
        assertEq(l.token.pendingOf(address(desk)), 0);
    }

    // ================================================================ R-CTO-6b events
    /// @notice R-CTO-6b: `Applied`, `Approved`, `Rejected`, `Expired`, `RefundCredited`, `RefundWithdrawn`, and the
    ///         registry's `CtoApplied`, each with its exact arguments (the P2b companions and `Cancelled` too).
    function test_R_CTO_6b_everyEvent() public {
        L memory l = _walletLaunch();
        address t = address(l.token);
        _fund(l, ALICE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Applied(t, ALICE, 1, 42, "x:@alice");
        vm.prank(ALICE);
        desk.applyForTakeover(t, 42, "x:@alice");
        vm.warp(block.timestamp + 14 days);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, t, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundCredited(ALICE, FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetCredited(ALICE, address(usdc), FEE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Expired(1);
        desk.expire(1);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundWithdrawn(ALICE, HOLD);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.RefundAssetWithdrawn(ALICE, t, HOLD);
        vm.prank(ALICE);
        desk.withdrawRefundToken(t);
        uint256 b = _apply(l, BOB);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Rejected(t, b);
        vm.prank(SAFE);
        desk.reject(t, b);
        uint256 c = _apply(l, CAROL);
        address[] memory old = registry.payeesOf(t);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CtoApplied(t, keccak256(abi.encode(old, bytes32(0))), CAROL);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Approved(t, c, CAROL, BURN, HOLD - BURN, FEE);
        _approve(l, c);
        uint256 d = _apply(l, ALICE);
        vm.expectEmit(address(desk));
        emit IArgusV6TakeoverDesk.Cancelled(t, d);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, address(0xD00D));
    }
}
