// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {Claim, LaunchParams, LaunchRecord, PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {IntegrationUnitBase} from "./IntegrationUnitBase.sol";

/// @notice R11c part B: end to end through the REAL Portal (P1) and the REAL CreatorRegistry (P2a), TakeoverDesk (P2b)
///         and IdentityClaims (P3), on the real per-launch token / hook / escrow / locker and a fresh v4 stack. Lane
///         executor and lock vault are mocks (W3). Every launch is a real §5 launch; every fee is booked by the real
///         hook from a real public swap; every payout is a real escrow payment.
contract ArgusV6IntegrationTest is IntegrationUnitBase {
    uint256 constant SIGNER_PK = 0xA11CE5161;
    address constant TRADER = address(0x7AADE);
    address constant W = address(0xC0FFEE);
    address constant W2 = address(0xC0FFEE2);
    address constant W3 = address(0xC0FFEE3);
    address constant KEEPER = address(0x4EE9);
    address constant APPLICANT = address(0xA991);
    address constant APPLICANT2 = address(0xA992);
    address constant ID_RECIPIENT = address(0x1D1D);
    uint256 constant SUBJECT = 42;

    /// @dev After the 3-second snipe-surcharge window (R-HOOK-4), with a day's gap so activity is observable.
    function _afterWindow() internal {
        vm.warp(vm.getBlockTimestamp() + 1 days);
    }

    function _usdc(address who) internal view returns (uint256) {
        return IERC20(USDC).balanceOf(who);
    }

    // ================================================================ 1. launch modes, both entry points, gas
    /// @notice WALLET, SPLIT (10 legs) and IDENTITY through plain `launch` and through `launchWithPermit` (USDC,
    ///         EIP-3009): the REAL registry binds each (R-CR-1), records the launcher / permit signer as creator of
    ///         record (R-CR-1b), starts the window, and agrees with the Portal's record. Gas per launch is logged
    ///         (via-IR) and held to §9.2 (typical <= 12M, worst <= 15M).
    function test_e2e_launchModesBothEntryPoints() public {
        address signer = vm.addr(SIGNER_PK);
        PayoutConfig[3] memory modes = [_wallet(W), _split(10, 0), _identity(X, SUBJECT)];
        string[3] memory names = ["WALLET", "SPLIT(10)", "IDENTITY"];
        for (uint256 m; m < 3; ++m) {
            for (uint256 e; e < 2; ++e) {
                address creator = e == 0 ? CREATOR : signer;
                LaunchParams memory p = _params(creator, USDC, modes[m]);
                (address token, uint256 g) = e == 0 ? _launch(p, CREATOR) : _launchWithPermit3009(p, SIGNER_PK);
                emit log_named_uint(
                    string.concat("launch gas, ", names[m], e == 0 ? ", launch" : ", launchWithPermit (EIP-3009)"), g
                );
                assertLe(g, 12_000_000, "typical launch <= 12M (9.2)");
                _assertBound(token, p.payout, creator);
            }
        }
    }

    /// @notice §9.2 (v2.13 Q-D7): the worst case the Portal allows (64/16-byte name/symbol, 25 snipes, 10-leg split,
    ///         opening buy, the maximum launch fee) with the REAL registry storing ten legs: <= 15M, both entry points.
    function test_e2e_launchGasWorstCase() public {
        vm.prank(SAFE);
        lineControl.setLaunchFee(50e6);
        address signer = vm.addr(SIGNER_PK);
        for (uint256 e; e < 2; ++e) {
            address creator = e == 0 ? CREATOR : signer;
            LaunchParams memory p = _params(creator, USDC, _split(10, e == 0 ? 0 : 0x100));
            p.name = "Sixty-four bytes of token name, the longest the Portal accepts!!";
            p.symbol = "SIXTEENBYTESYMBL";
            p.snipeList = new address[](25);
            for (uint256 i; i < 25; ++i) {
                // forge-lint: disable-next-line(unsafe-typecast)
                p.snipeList[i] = address(uint160(0x5100 + i));
            }
            p.tokenSalt = keccak256(abi.encode("worst", e));
            _finalize(p, creator);
            assertEq(bytes(p.name).length, 64);
            (address token, uint256 g) = e == 0 ? _launch(p, CREATOR) : _launchWithPermit3009(p, SIGNER_PK);
            emit log_named_uint(
                e == 0 ? "launch gas, worst case, launch" : "launch gas, worst case, launchWithPermit", g
            );
            assertLe(g, 15_000_000, "worst case <= 15M (9.2, Q-D7)");
            assertEq(registry.configOf(token).split.length, 10);
        }
    }

    // ================================================================ 2. WALLET: trade, claims, heartbeat, recovery, change
    /// @notice R-CR-7 / R-CR-3 / R-CR-3b end to end on a WALLET launch: a public swap books the creator lane (real hook);
    ///         the payee's self-claim pays it and counts; a keeper's claim pays the payee and does not count; the
    ///         creator of record's claim counts; heartbeat counts and is payee-only; the Safe's recovery moves the
    ///         leg (undrawn follows, window restarts); a payee-requested change approved by the Safe moves it again.
    function test_e2e_walletTradeClaimHeartbeatRecoveryChange() public {
        (address t,) = _launch(_params(CREATOR, USDC, _wallet(W)), CREATOR);
        ArgusV6Escrow esc = _escrow(t);
        _afterWindow();
        _trade(t, TRADER, 1_000e6);
        uint256 accrued = esc.creatorAccrued();
        assertGt(accrued, 0, "the hook booked the creator lane");

        // Keeper claim: pays W, not activity.
        uint64 la = registry.lastActive(t);
        uint256 before = _usdc(W);
        vm.prank(KEEPER);
        uint256 paid = esc.claimCreator();
        assertEq(_usdc(W) - before, paid);
        assertEq(paid, accrued, "everything accrued so far");
        assertEq(registry.lastActive(t), la, "a keeper's claim never counts");

        // Payee self-claim (zero amount) counts.
        _afterWindow();
        vm.prank(W);
        assertEq(esc.claimCreator(), 0);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "self-claim counts");

        // Creator of record (the launcher) claims for the payee: counts.
        _afterWindow();
        _trade(t, TRADER, 500e6);
        before = _usdc(W);
        vm.prank(CREATOR);
        paid = esc.claimCreator();
        assertGt(paid, 0);
        assertEq(_usdc(W) - before, paid);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "creator-of-record claim counts");

        // Heartbeat: payee only.
        _afterWindow();
        vm.prank(KEEPER);
        vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
        registry.heartbeat(t, 0);
        vm.prank(W);
        registry.heartbeat(t, 0);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());

        // Safe recovery W -> W2: the undrawn follows, the window restarts (CTO-B).
        _afterWindow();
        _trade(t, TRADER, 500e6);
        (,, uint256 owed) = esc.legOwed(0, 0);
        assertGt(owed, 0);
        vm.prank(SAFE);
        registry.recoverLeg(t, 0, W2);
        assertEq(registry.configOf(t).wallet, W2);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        assertEq(esc.currentEpoch(), 0, "recovery opens no epoch");
        before = _usdc(W2);
        vm.prank(KEEPER);
        assertEq(esc.claimCreator(), owed, "the undrawn followed the leg");
        assertEq(_usdc(W2) - before, owed);

        // Payee-requested change W2 -> W3, approved by the Safe.
        _afterWindow();
        vm.prank(W);
        vm.expectRevert(ArgusV6CreatorRegistry.NotPayee.selector);
        registry.requestPayoutChange(t, 0, W3);
        vm.prank(W2);
        registry.requestPayoutChange(t, 0, W3);
        assertEq(registry.configOf(t).wallet, W2, "a request alone changes nothing (R-CR-2)");
        vm.warp(vm.getBlockTimestamp() + 2 days);
        vm.prank(SAFE);
        registry.approvePayoutRequest(t, 0, W3);
        assertEq(registry.configOf(t).wallet, W3);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "a payout change restarts the window");
        (address pending,) = registry.pendingRequest(t, 0);
        assertEq(pending, address(0));
        _trade(t, TRADER, 500e6);
        before = _usdc(W3);
        vm.prank(KEEPER);
        paid = esc.claimCreator();
        assertGt(paid, 0);
        assertEq(_usdc(W3) - before, paid);
        assertEq(esc.creatorDrawn(), esc.creatorAccrued(), "every booked creator fee paid out");
    }

    // ================================================================ 2b. SPLIT (10 legs)
    /// @notice R-ESC-4 / R-CR-3 / R-CR-3b / R-CR-7 on a 10-leg SPLIT: each leg's self-claim pays its bps of the creator
    ///         lane; one leg's heartbeat counts for the launch (CTO-A); recovering one leg and an approved change of
    ///         another touch only those legs.
    function test_e2e_split10TradeClaimHeartbeatRecoveryChange() public {
        PayoutConfig memory c = _split(10, 0);
        (address t,) = _launch(_params(CREATOR, USDC, c), CREATOR);
        ArgusV6Escrow esc = _escrow(t);
        _afterWindow();
        _trade(t, TRADER, 2_000e6);
        uint256 accrued = esc.creatorAccrued();
        uint256 sum;
        for (uint256 i; i < 10; ++i) {
            address leg = c.split[i].wallet;
            uint256 before = _usdc(leg);
            vm.prank(leg);
            uint256 paid = esc.claimCreatorLeg(0, i);
            assertEq(_usdc(leg) - before, paid);
            assertEq(paid, accrued * c.split[i].bps / 10_000, "leg i gets its bps");
            sum += paid;
        }
        assertLe(sum, accrued);
        assertGe(sum + 10, accrued, "rounding only");
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "any leg's self-claim counts (CTO-A)");

        _afterWindow();
        vm.prank(c.split[7].wallet);
        registry.heartbeat(t, 7);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());

        // Recover leg 3; an approved change of leg 5.
        _afterWindow();
        _trade(t, TRADER, 1_000e6);
        vm.prank(SAFE);
        registry.recoverLeg(t, 3, W2);
        vm.prank(c.split[5].wallet);
        registry.requestPayoutChange(t, 5, W3);
        vm.prank(SAFE);
        registry.approvePayoutRequest(t, 5, W3);
        PayoutConfig memory now_ = registry.configOf(t);
        for (uint256 i; i < 10; ++i) {
            address want = i == 3 ? W2 : i == 5 ? W3 : c.split[i].wallet;
            assertEq(now_.split[i].wallet, want);
            assertEq(now_.split[i].bps, c.split[i].bps, "bps untouched");
        }
        (,, uint256 owed3) = esc.legOwed(0, 3);
        (,, uint256 owed5) = esc.legOwed(0, 5);
        vm.startPrank(KEEPER);
        assertEq(esc.claimCreatorLeg(0, 3), owed3);
        assertEq(esc.claimCreatorLeg(0, 5), owed5);
        vm.stopPrank();
        assertEq(_usdc(W2), owed3);
        assertEq(_usdc(W3), owed5);
    }

    // ================================================================ 3. CTO through the real desk
    /// @notice R-CTO-1…6b / R-CR-4: apply (hold 10% of supply + 250 USDC), refused while the payee is active, approved
    ///         after the inactivity window: the registry settles the escrow (old payee keeps its closed epoch), sets
    ///         WALLET(applicant), creator of record = applicant; 5% of supply burned to dEaD, the rest returned; the
    ///         fee owed to the router; the new payee is paid from new fees.
    function test_e2e_ctoFull() public {
        (address t,) = _launch(_params(CREATOR, USDC, _wallet(W)), CREATOR);
        ArgusV6Escrow esc = _escrow(t);
        _afterWindow();
        _trade(t, TRADER, 1_000e6);
        uint256 oldOwed = esc.creatorAccrued();

        uint256 supply = IERC20(t).totalSupply();
        uint256 hold = supply * 1_000 / 10_000;
        _swap(APPLICANT, t, true, 600e6);
        assertGe(IERC20(t).balanceOf(APPLICANT), hold, "bought the hold");
        uint256 tokensBefore = IERC20(t).balanceOf(APPLICANT);
        _give(USDC, APPLICANT, 250e6);
        vm.startPrank(APPLICANT);
        IERC20(t).approve(address(desk), type(uint256).max);
        IERC20(USDC).approve(address(desk), type(uint256).max);
        uint256 id = desk.applyForTakeover(t, 1, "tg:@new");
        vm.stopPrank();
        assertEq(IERC20(t).balanceOf(address(desk)), hold);

        // The payee claimed a day ago -> still active.
        vm.prank(W);
        esc.claimCreator();
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        // Buys by the creator of record and a keeper's claim do not count; three quiet days pass.
        vm.warp(vm.getBlockTimestamp() + 2 days);
        _swap(CREATOR, t, true, 10e6);
        vm.prank(KEEPER);
        esc.claimCreator();
        uint256 deadBefore = IERC20(t).balanceOf(DEAD);
        vm.prank(SAFE);
        desk.approve(t, id);

        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.WALLET));
        assertEq(registry.configOf(t).wallet, APPLICANT);
        assertEq(registry.creatorOfRecord(t), APPLICANT);
        assertEq(registry.lastActive(t), vm.getBlockTimestamp());
        assertEq(esc.currentEpoch(), 1, "settleCreator closed epoch 0");
        assertEq(IERC20(t).balanceOf(DEAD) - deadBefore, supply * 500 / 10_000, "5% burned");
        assertEq(IERC20(t).balanceOf(APPLICANT), tokensBefore - hold + (hold - supply * 500 / 10_000), "rest returned");
        assertEq(desk.routerFeesOwed(), 250e6);
        desk.withdrawRouterFees();
        assertEq(_usdc(address(router)), 250e6);
        // The old payee's closed epoch stays pull-claimable; the new payee earns from here.
        assertGe(oldOwed, 0);
        (address p0,, uint256 o0) = esc.legOwed(0, 0);
        assertEq(p0, W);
        uint256 before = _usdc(W);
        vm.prank(KEEPER);
        esc.claimCreator(0);
        assertEq(_usdc(W) - before, o0);
        _trade(t, TRADER, 500e6);
        before = _usdc(APPLICANT);
        vm.prank(APPLICANT);
        uint256 paid = esc.claimCreator();
        assertGt(paid, 0);
        assertEq(_usdc(APPLICANT) - before, paid);
    }

    /// @notice R-CTO-4 contest: two open applications block `approve` (Contested); the Safe rejects one (its deposit
    ///         becomes a pull refund; v2.32 AF-102: its fee goes to the router); a payee heartbeat then blocks again;
    ///         after a quiet window the other wins (its fee to the router too).
    ///         Cites R-CTO-5 (spec v2.32 §0.24, AF-102: a rejected applicant pays the fee).
    function test_e2e_ctoContested() public {
        (address t,) = _launch(_params(CREATOR, USDC, _wallet(W)), CREATOR);
        _afterWindow();
        uint256 hold = IERC20(t).totalSupply() * 1_000 / 10_000;
        uint256[2] memory ids;
        address[2] memory who = [APPLICANT, APPLICANT2];
        for (uint256 i; i < 2; ++i) {
            _swap(who[i], t, true, 900e6);
            assertGe(IERC20(t).balanceOf(who[i]), hold);
            _give(USDC, who[i], 250e6);
            vm.startPrank(who[i]);
            IERC20(t).approve(address(desk), type(uint256).max);
            IERC20(USDC).approve(address(desk), type(uint256).max);
            ids[i] = desk.applyForTakeover(t, i, "c");
            vm.stopPrank();
        }
        assertTrue(desk.isContested(t));
        vm.warp(vm.getBlockTimestamp() + 4 days);
        vm.startPrank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.Contested.selector);
        desk.approve(t, ids[0]);
        desk.reject(t, ids[1]);
        vm.stopPrank();
        assertEq(desk.refundOf(APPLICANT2, t), hold);
        assertEq(desk.refundOf(APPLICANT2, USDC), 0, "AF-102: a rejected applicant's fee is not refunded");
        assertEq(desk.routerFeesOwed(), 250e6, "AF-102: it is the router's");
        uint256 tokensBefore = IERC20(t).balanceOf(APPLICANT2);
        vm.prank(APPLICANT2);
        desk.withdrawRefund();
        assertEq(_usdc(APPLICANT2), 0);
        assertEq(IERC20(t).balanceOf(APPLICANT2) - tokensBefore, hold, "the deposit came back");
        // The payee wakes up: blocked again.
        vm.prank(W);
        registry.heartbeat(t, 0);
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, ids[0]);
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vm.prank(SAFE);
        desk.approve(t, ids[0]);
        assertEq(registry.configOf(t).wallet, APPLICANT);
        assertEq(desk.routerFeesOwed(), 500e6, "the rejected and the approved fee");
        desk.withdrawRouterFees();
        assertEq(_usdc(address(router)), 500e6);
    }

    // ================================================================ 4. identity: claim, reassign, migrate, relaunch
    /// @notice R-ID-3/4/7/8, R-CR-1 v2.14 (Q-P3-3) end to end: two IDENTITY launches on x:42; a 2-of-3 claim of A
    ///         (1-of-3 refused) pays it and marks it claimed; reassign of A refused (claimed) and of B allowed (its
    ///         undrawn stays reserved for x:42); x:42 migrates to github:77 and A is remapped; x:42 can no longer
    ///         claim; github:77 claims A's new fees and B's carry; a NEW launch on x:42 is refused by the REAL registry
    ///         (`IdentityMigrated`), and one on github:77 is accepted.
    function test_e2e_identityClaimReassignMigrateRelaunch() public {
        bytes32 oldKey = ic.identityKey(X, SUBJECT);
        (address a,) = _launch(_params(CREATOR, USDC, _identity(X, SUBJECT)), CREATOR);
        (address b,) = _launch(_params(CREATOR, USDC, _identity(X, SUBJECT)), CREATOR);
        _afterWindow();
        _trade(a, TRADER, 1_000e6);
        _trade(b, TRADER, 1_000e6);
        ArgusV6Escrow ea = _escrow(a);
        ArgusV6Escrow eb = _escrow(b);

        // 1-of-3 refused; 2-of-3 pays.
        Claim memory c = _claimStruct(X, SUBJECT, ID_RECIPIENT, _one(a));
        uint256[] memory one = new uint256[](1);
        bytes[] memory s1 = _sigs(c, one);
        vm.prank(RELAYER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.WrongSignatureCount.selector, 1, 2));
        ic.claim(c, s1);
        uint256 owedA = ea.identityOwed(oldKey);
        assertGt(owedA, 0);
        uint256 g = gasleft();
        _claim(X, SUBJECT, ID_RECIPIENT, _one(a));
        emit log_named_uint("identity claim gas (1 token, 2-of-3)", g - gasleft());
        assertEq(_usdc(ID_RECIPIENT), owedA);
        assertTrue(ic.claimedFrom(a));
        assertEq(registry.lastActive(a), vm.getBlockTimestamp(), "an identity claim counts");

        // Reassign: A refused (claimed), B allowed; B's undrawn stays reserved for x:42.
        uint256 owedB = eb.identityOwed(oldKey);
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.AlreadyClaimed.selector, a));
        ic.reassign(a, _wallet(W));
        ic.reassign(b, _wallet(W));
        vm.stopPrank();
        assertEq(uint8(registry.configOf(b).mode), uint8(PayoutMode.WALLET));
        assertEq(registry.creatorOfRecord(b), address(0), "R-CR-1b: cleared on reassign");
        assertEq(eb.identityCarry(oldKey), owedB, "accrued fees stay reserved");

        _migrateClaimRelaunch(a, b, owedA);
    }

    /// @dev Phase 2 of the identity test (split for the legacy pipeline's stack): migrate, claim, relaunch.
    function _migrateClaimRelaunch(address a, address b, uint256 owedA) internal {
        bytes32 oldKey = ic.identityKey(X, SUBJECT);
        bytes32 newKey = ic.identityKey(GITHUB, 77);
        ArgusV6Escrow ea = _escrow(a);
        ArgusV6Escrow eb = _escrow(b);
        // Migrate x:42 -> github:77, remap A.
        vm.startPrank(SAFE);
        ic.migrateIdentity(X, SUBJECT, GITHUB, 77);
        ic.migrateTokens(oldKey, _one(a));
        vm.stopPrank();
        assertEq(registry.identityKeyOf(a), newKey);
        assertEq(registry.lastActive(a), vm.getBlockTimestamp(), "migrate restarts the window");
        Claim memory c = _claimStruct(X, SUBJECT, ID_RECIPIENT, _one(a));
        bytes[] memory s2 = _sigs2(c);
        vm.prank(RELAYER);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.IdentityMigratedAway.selector, oldKey));
        ic.claim(c, s2);

        // github:77 claims A's new fees and B's carry (claim right, Q-P3-1).
        _afterWindow();
        _trade(a, TRADER, 500e6);
        uint256 want = ea.identityOwed(newKey) + eb.identityCarry(oldKey);
        assertGt(ea.identityOwed(newKey), 0);
        _claim(GITHUB, 77, ID_RECIPIENT, _two(a, b));
        assertEq(_usdc(ID_RECIPIENT), owedA + want);
        assertEq(eb.identityCarry(oldKey), 0);

        // A new launch on the migrated-away key: refused by the REAL registry at §5 step 9.
        LaunchParams memory p = _params(CREATOR, USDC, _identity(X, SUBJECT));
        _give(USDC, CREATOR, 1_000e6);
        vm.prank(CREATOR, CREATOR);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.IdentityMigrated.selector, oldKey));
        uint256 g = gasleft();
        portal.launch(p);
        // The Portal does not pre-check `migratedTo` (v2.14 Q-P3-3: "the Portal is unchanged"), so the refusal comes
        // after steps 4-8 (deploys, pool, single-sided position): logged for the report.
        emit log_named_uint("refused launch on a migrated-away key, gas burnt", g - gasleft());
        // On the final key: accepted.
        (address d,) = _launch(_params(CREATOR, USDC, _identity(GITHUB, 77)), CREATOR);
        assertEq(registry.identityKeyOf(d), newKey);
        assertEq(registry.creatorOfRecord(d), CREATOR);
    }

    /// @notice v2.14 Q-P3-10 ("re-measured at integration"): one claim of `MAX_TOKENS_PER_CLAIM` = 50 real launches,
    ///         each escrow holding only 6909 claims booked by the real hook (the redeem path), under one PoolManager
    ///         unlock: <= 15M under via-IR.
    function test_e2e_identityClaim50RealLaunchesGas() public {
        uint256 n = ic.MAX_TOKENS_PER_CLAIM();
        address[] memory t = new address[](n);
        uint256 owed;
        bytes32 key = ic.identityKey(X, SUBJECT);
        for (uint256 i; i < n; ++i) {
            LaunchParams memory p = _params(CREATOR, USDC, _identity(X, SUBJECT));
            p.openingBuyQuote = 0;
            p.openingBuyRecipient = address(0);
            _finalize(p, CREATOR);
            (t[i],) = _launch(p, CREATOR);
        }
        _afterWindow();
        for (uint256 i; i < n; ++i) {
            _swap(TRADER, t[i], true, 100e6);
            owed += _escrow(t[i]).identityOwed(key);
        }
        Claim memory c = _claimStruct(X, SUBJECT, ID_RECIPIENT, t);
        bytes[] memory s = _sigs2(c);
        vm.prank(RELAYER);
        uint256 g = gasleft();
        ic.claim(c, s);
        g -= gasleft();
        emit log_named_uint("identity claim gas, 50 real launches (2-of-3)", g);
        assertLe(g, 15_000_000, "Q-P3-10 ceiling");
        assertEq(_usdc(ID_RECIPIENT), owed);
    }

    // ================================================================ 5. isReserved line-wide (Q-D10)
    /// @notice R-POR-8 v2.13 (Q-D10) through the REAL registry and desk: every part of launch A (token, hook, escrow,
    ///         locker) is reserved for launch B too: refused as a launch payee (Portal), as a recovered / requested leg
    ///         and a reassign target (registry), and as a CTO applicant (desk).
    function test_e2e_isReservedLineWide() public {
        (address a,) = _launch(_params(CREATOR, USDC, _wallet(W)), CREATOR);
        (address b,) = _launch(_params(CREATOR, USDC, _wallet(W2)), CREATOR);
        (address idt,) = _launch(_params(CREATOR, USDC, _identity(X, 9)), CREATOR);
        LaunchRecord memory r = portal.launches(a);
        address[4] memory parts = [a, r.hook, r.escrow, r.locker];
        for (uint256 i; i < 4; ++i) {
            address part = parts[i];
            assertTrue(portal.isReserved(b, part));
            vm.prank(SAFE);
            vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, part));
            registry.recoverLeg(b, 0, part);
            vm.prank(W2);
            vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, part));
            registry.requestPayoutChange(b, 0, part);
            vm.prank(SAFE);
            vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, part));
            ic.reassign(idt, _wallet(part));
            vm.prank(part);
            vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.ReservedApplicant.selector, part));
            desk.applyForTakeover(b, 1, "x");
        }
        // As a new launch's payee (the Portal refuses first, R-POR-8).
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(r.escrow));
        _give(USDC, CREATOR, 1_000e6);
        vm.prank(CREATOR, CREATOR);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, r.escrow));
        portal.launch(p);
    }

    // ================================================================ AF-101 (J11): contract launchers
    /// @dev A contract launcher funded for `p`'s seed and opening buy (and USDC for a launch fee).
    function _launcher(LaunchParams memory p) internal returns (AF101Launcher l) {
        l = new AF101Launcher();
        _fundLauncher(address(l), p);
    }

    function _fundLauncher(address l, LaunchParams memory p) internal {
        _give(p.quote, l, p.openingBuyQuote + 1_000 * 10 ** 6);
        if (p.quote != USDC) _give(USDC, l, 1_000e6);
    }

    /// @notice AF-101 (J11, M 2026-10-17; R-CR-1b): a contract launcher (code at `msg.sender`) must name its creator of
    ///         record. A SPLIT names no single payout wallet, so it is refused `ContractLauncherWithoutWallet` before
    ///         anything moves (also with `p.payout.wallet` set to an address alongside the split: the shape check comes
    ///         later and is not reached). The same split launched by an EOA is accepted, unchanged.
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-101: a contract launcher names its creator of record).
    function test_AF101_contractLauncherWithoutWalletRefused() public {
        LaunchParams memory p = _params(W, USDC, _split(2, 0));
        AF101Launcher l = _launcher(p);
        uint256 before = _usdc(address(l));
        vm.prank(address(0xE0A), address(0xE0A)); // any EOA sends the call; the Portal sees the contract
        vm.expectRevert(IArgusV6Portal.ContractLauncherWithoutWallet.selector);
        l.launch(portal, p);
        assertEq(_usdc(address(l)), before, "nothing moved");
        // The EOA path is unchanged: the same split launched by CREATOR (finalized for it) binds with CREATOR.
        _finalize(p, CREATOR);
        (address t,) = _launch(p, CREATOR);
        _assertBound(t, p.payout, CREATOR);
    }

    /// @notice AF-101 (J11): a contract launcher with payout WALLET(W) makes W the creator of record; the launcher stays
    ///         the payer and, since AF-120, the address key (the hook salt is mined for the launcher, not for W). The three creator-keyed reads: (1) the registry's
    ///         `creatorOfRecord` is W, not the launcher; (2) claim rights: the launcher's `claimCreator` is not a
    ///         creator-of-record claim (`byCreatorOfRecord` false) and does not mark the launch active; (3) takeover
    ///         eligibility: with the launcher claiming every day, a CTO is still approved after three quiet days (as
    ///         creator of record the launcher would have kept the launch CTO-proof, §15), and the creator of record
    ///         moves to the winner.
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-101: the payout wallet is a contract launcher's creator of record).
    ///         Cites R-POR-10 (spec v2.32 §0.24, AF-120: `predictToken` / `predictEscrow` keyed on the launcher).
    function test_AF101_contractLauncherNamesItsCreatorOfRecord() public {
        AF101Launcher l = new AF101Launcher();
        LaunchParams memory p = _params(address(l), USDC, _wallet(W));
        _fundLauncher(address(l), p);
        uint256 before = _usdc(address(l));
        (, uint256 seed,,,) = portal.previewTerms(p.quote, p.buyTaxBps, p.sellTaxBps, p.alloc);
        vm.prank(address(0xE0A), address(0xE0A));
        address t = l.launch(portal, p);
        assertEq(t, portal.predictToken(address(l), p.tokenSalt, p.name, p.symbol), "the token: the launcher's key");
        assertEq(portal.launches(t).escrow, portal.predictEscrow(address(l), p.partsSalt), "the escrow: the same");
        assertEq(before - _usdc(address(l)), seed + p.openingBuyQuote, "the launcher paid");
        _assertBound(t, p.payout, W); // (1)
        assertTrue(registry.creatorOfRecord(t) != address(l));

        // (2) The launcher's claim is a third party's: not by the creator of record, no activity.
        ArgusV6Escrow esc = _escrow(t);
        _afterWindow();
        _trade(t, TRADER, 1_000e6);
        uint256 active = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        vm.recordLogs();
        vm.prank(address(l));
        esc.claimCreator();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(esc) && logs[i].topics[0] == IArgusV6Escrow.CreatorClaimed.selector) {
                (,, bool selfActive, bool byCor) = abi.decode(logs[i].data, (address, uint256, bool, bool));
                assertFalse(selfActive);
                assertFalse(byCor, "the launcher is not the creator of record");
                seen = true;
            }
        }
        assertTrue(seen);
        assertEq(registry.lastActive(t), active, "no activity from the launcher");

        // (3) Takeover: the launcher claims daily; the CTO is approved after three quiet days of W.
        uint256 hold = IERC20(t).totalSupply() * 1_000 / 10_000;
        _swap(APPLICANT, t, true, 600e6);
        assertGe(IERC20(t).balanceOf(APPLICANT), hold);
        _give(USDC, APPLICANT, 250e6);
        vm.startPrank(APPLICANT);
        IERC20(t).approve(address(desk), type(uint256).max);
        IERC20(USDC).approve(address(desk), type(uint256).max);
        uint256 id = desk.applyForTakeover(t, 1, "tg:@new");
        vm.stopPrank();
        for (uint256 d; d < 3; ++d) {
            vm.warp(vm.getBlockTimestamp() + 1 days);
            vm.prank(address(l));
            esc.claimCreator();
        }
        vm.prank(SAFE);
        desk.approve(t, id);
        assertEq(registry.creatorOfRecord(t), APPLICANT, "the CTO moved the creator of record");
    }

    /// @notice AF-101 (J11): a call from a constructor (no code yet, `msg.sender != tx.origin`) is a contract launcher
    ///         too: with WALLET(W) the creator of record is W (the addresses keyed on the constructing contract,
    ///         AF-120); with a SPLIT the constructor's launch is refused.
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-101: a constructor-time call counts as a contract launcher).
    function test_AF101_constructorTimeCallIsAContractLauncher() public {
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        LaunchParams memory p = _params(next, USDC, _wallet(W));
        _give(USDC, next, p.openingBuyQuote + 1_000e6);
        AF101CtorLauncher c = new AF101CtorLauncher(portal, p); // tx.origin is the test's default sender
        assertEq(address(c), next);
        assertEq(c.token(), portal.predictToken(next, p.tokenSalt, p.name, p.symbol), "keyed on the contract");
        _assertBound(c.token(), p.payout, W);

        LaunchParams memory q = _params(W, USDC, _split(2, 0));
        next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        _give(USDC, next, q.openingBuyQuote + 1_000e6);
        vm.expectRevert(IArgusV6Portal.ContractLauncherWithoutWallet.selector);
        new AF101CtorLauncher(portal, q);
    }

    /// @notice AF-101 (J11): unchanged paths. (a) An EOA launcher (`msg.sender == tx.origin`, no code) of WALLET(W) is
    ///         its own creator of record, and the addresses are keyed on it, not on W. (b) An IDENTITY launch by a
    ///         contract launcher (the directed-launch rule) keeps the launcher as creator of record, as before.
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-101: EOA and IDENTITY launches unchanged).
    function test_AF101_eoaAndIdentityLaunchesUnchanged() public {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W));
        (address t,) = _launch(p, CREATOR);
        assertEq(t, portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol));
        _assertBound(t, p.payout, CREATOR);

        LaunchParams memory q = _params(address(0), USDC, _identity(X, SUBJECT));
        AF101Launcher l = new AF101Launcher();
        _finalize(q, address(l));
        _give(USDC, address(l), q.openingBuyQuote + 1_000e6);
        vm.prank(address(0xE0A), address(0xE0A));
        address u = l.launch(portal, q);
        assertEq(u, portal.predictToken(address(l), q.tokenSalt, q.name, q.symbol));
        _assertBound(u, q.payout, address(l));
    }

    // ================================================================ AF-120 (A5 finding 1): the address key
    address constant VICTIM = address(0xF1C7);
    address constant ATTACKER = address(0xBAD);

    /// @dev Where `p` lands when `launcher` launches it: token, escrow, locker, hook (the views, keyed on the launcher).
    function _where(LaunchParams memory p, address launcher) internal view returns (address[4] memory a) {
        a[0] = portal.predictToken(launcher, p.tokenSalt, p.name, p.symbol);
        a[1] = portal.predictEscrow(launcher, p.partsSalt);
        a[2] = partsFactory.predictLocker(launcher, p.partsSalt);
        bytes32 h = portal.hookInitCodeHash(launcher, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps);
        a[3] = vm.computeCreate2Address(p.hookSalt, h, address(hookFactory));
    }

    function _assertAt(address token, address[4] memory a) internal view {
        LaunchRecord memory r = portal.launches(token);
        assertEq(token, a[0], "token");
        assertEq(r.escrow, a[1], "escrow");
        assertEq(r.locker, a[2], "locker");
        assertEq(r.hook, a[3], "hook");
    }

    /// @dev The attacker's copy of `p`: the victim's salts, name, symbol and payout, its own taxes, snipe list and
    ///      opening buy, its hook salt mined for itself (the best the attacker can do).
    function _hijack(LaunchParams memory p, AF101Launcher a) internal returns (LaunchParams memory q) {
        q = _params(address(a), p.quote, p.payout);
        q.tokenSalt = p.tokenSalt;
        q.partsSalt = p.partsSalt;
        q.name = p.name;
        q.symbol = p.symbol;
        q.buyTaxBps = 1_000;
        q.sellTaxBps = 1_000;
        q.snipeList = new address[](1);
        q.snipeList[0] = VICTIM;
        q.openingBuyQuote = 500e6;
        q.openingBuyRecipient = ATTACKER;
        _finalize(q, address(a));
        _fundLauncher(address(a), q);
    }

    /// @notice AF-120 (A5 finding 1): a contract naming a victim EOA's wallet, with the victim's salts, name and
    ///         symbol, cannot take the victim's announced addresses. Its exact replay of the victim's params is refused
    ///         (`HookMismatch`: the victim's hook salt was mined for the victim's escrow and locker); re-mined for
    ///         itself, it lands at its own addresses (keyed on it). The victim's own launch then succeeds at the
    ///         addresses it predicted. (Before AF-120 the attacker got the victim's addresses with its own taxes, snipe
    ///         list and opening buy, and the victim's launch reverted `TokenSaltUsed`.)
    ///         Cites R-POR-10 (spec v2.32 §0.24, AF-120: the addresses are keyed on the caller, not the payout wallet).
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-120: the address key and the creator of record are separate).
    function test_AF120_hijackOfAnEoaVictimLandsElsewhere() public {
        LaunchParams memory p = _params(VICTIM, USDC, _wallet(VICTIM));
        address[4] memory v = _where(p, VICTIM);
        AF101Launcher a = _launcher(p);
        vm.prank(ATTACKER, ATTACKER);
        vm.expectRevert(IArgusV6Portal.HookMismatch.selector);
        a.launch(portal, p);

        LaunchParams memory q = _hijack(p, a);
        vm.prank(ATTACKER, ATTACKER);
        address t = a.launch(portal, q);
        _assertAt(t, _where(q, address(a)));
        for (uint256 i; i < 4; ++i) {
            assertTrue(_where(q, address(a))[i] != v[i], "none of the victim's addresses");
        }

        (address u,) = _launch(p, VICTIM);
        _assertAt(u, v);
        _assertBound(u, p.payout, VICTIM);
    }

    /// @notice AF-120: the same for a victim that is itself a contract launcher (WALLET(W), its addresses keyed on it):
    ///         another contract naming the same wallet, salts, name and symbol lands elsewhere, and the victim
    ///         contract's launch then succeeds at its predicted addresses, W its creator of record.
    ///         Cites R-POR-10 (spec v2.32 §0.24, AF-120: a contract launcher's addresses are keyed on the contract).
    function test_AF120_hijackOfAContractVictimLandsElsewhere() public {
        AF101Launcher victim = new AF101Launcher();
        LaunchParams memory p = _params(address(victim), USDC, _wallet(W));
        _fundLauncher(address(victim), p);
        address[4] memory v = _where(p, address(victim));
        AF101Launcher a = _launcher(p);
        vm.prank(ATTACKER, ATTACKER);
        vm.expectRevert(IArgusV6Portal.HookMismatch.selector);
        a.launch(portal, p);

        LaunchParams memory q = _hijack(p, a);
        vm.prank(ATTACKER, ATTACKER);
        address t = a.launch(portal, q);
        _assertAt(t, _where(q, address(a)));
        assertTrue(t != v[0] && portal.launches(t).escrow != v[1], "not the victim's addresses");

        vm.prank(VICTIM, VICTIM);
        address u = victim.launch(portal, p);
        _assertAt(u, v);
        _assertBound(u, p.payout, W);
    }

    /// @notice AF-120: a migrator-style contract launcher (launches for many creators, each its payout wallet). Its
    ///         addresses are keyed on the contract: predictable with the views before the launch, and independent of
    ///         the payout wallet (the views take no wallet; a second launch for another wallet with fresh salts lands at
    ///         its own predicted addresses). The creator of record is the payout wallet W, and the three creator-keyed
    ///         reads follow W: (1) `creatorOfRecord`; (2) claim rights: W's `claimCreator` is the creator of record's
    ///         and marks the launch active, the migrator's is a third party's and does not; (3) takeover eligibility:
    ///         W claiming daily keeps the launch CTO-proof (`PayeeStillActive`).
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-120: the payout wallet is the creator of record, the launcher the key).
    ///         Cites R-POR-10 (spec v2.32 §0.24, AF-120: the prediction views take the launcher).
    function test_AF120_migratorKeyedOnTheContractCreatorIsTheWallet() public {
        AF101Launcher m = new AF101Launcher();
        LaunchParams memory p = _params(address(m), USDC, _wallet(W));
        _fundLauncher(address(m), p);
        address[4] memory at = _where(p, address(m));
        vm.prank(ATTACKER, ATTACKER); // any EOA drives the migrator
        address t = m.launch(portal, p);
        _assertAt(t, at);
        _assertBound(t, p.payout, W); // (1)

        LaunchParams memory p2 = _params(address(m), USDC, _wallet(W2));
        _fundLauncher(address(m), p2);
        address[4] memory at2 = _where(p2, address(m));
        vm.prank(ATTACKER, ATTACKER);
        address t2 = m.launch(portal, p2);
        _assertAt(t2, at2);
        _assertBound(t2, p2.payout, W2);

        // (2) Claim rights.
        ArgusV6Escrow esc = _escrow(t);
        _afterWindow();
        _trade(t, TRADER, 1_000e6);
        uint256 active = registry.lastActive(t);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        vm.prank(address(m));
        esc.claimCreator();
        assertEq(registry.lastActive(t), active, "the migrator's claim is no activity");
        vm.prank(W);
        esc.claimCreator();
        assertEq(registry.lastActive(t), vm.getBlockTimestamp(), "W's claim is the creator of record's");

        // (3) Takeover eligibility: W's daily claims keep the launch CTO-proof.
        _swap(APPLICANT, t, true, 600e6);
        _give(USDC, APPLICANT, 250e6);
        vm.startPrank(APPLICANT);
        IERC20(t).approve(address(desk), type(uint256).max);
        IERC20(USDC).approve(address(desk), type(uint256).max);
        uint256 id = desk.applyForTakeover(t, 1, "tg:@new");
        vm.stopPrank();
        for (uint256 d; d < 3; ++d) {
            vm.warp(vm.getBlockTimestamp() + 1 days);
            vm.prank(W);
            esc.claimCreator();
        }
        vm.prank(SAFE);
        vm.expectRevert(IArgusV6TakeoverDesk.PayeeStillActive.selector);
        desk.approve(t, id);
        assertEq(registry.creatorOfRecord(t), W);
    }

    /// @notice AF-120: EOA and `launchWithPermit` addresses are unchanged by the fix: keyed on the EOA launcher and on
    ///         the signer (never the relayer), by the R-FAC-2 formula itself, rebuilt here from the factories' init-code
    ///         hashes (CREATE2 over `keccak256(abi.encode(portal, key, salt))`), whatever the payout wallet.
    ///         Cites R-POR-10 (spec v2.32 §0.24, AF-120: EOA and permit launches keyed as before).
    function test_AF120_eoaAndPermitAddressesUnchanged() public {
        address signer = vm.addr(SIGNER_PK);
        for (uint256 e; e < 2; ++e) {
            address key = e == 0 ? CREATOR : signer;
            LaunchParams memory p = _params(key, USDC, _wallet(W));
            address[4] memory want;
            want[0] = vm.computeCreate2Address(
                keccak256(abi.encode(address(portal), key, p.tokenSalt)),
                tokenFactory.tokenInitCodeHash(p.name, p.symbol),
                address(tokenFactory)
            );
            want[1] = vm.computeCreate2Address(
                keccak256(abi.encode(address(portal), key, p.partsSalt)),
                partsFactory.escrowInitCodeHash(),
                address(partsFactory)
            );
            want[2] = vm.computeCreate2Address(
                keccak256(abi.encode(address(portal), key, p.partsSalt, "locker")),
                partsFactory.lockerInitCodeHash(),
                address(partsFactory)
            );
            want[3] = _where(p, key)[3];
            (address t,) = e == 0 ? _launch(p, CREATOR) : _launchWithPermit3009(p, SIGNER_PK);
            _assertAt(t, want);
            _assertBound(t, p.payout, key);
        }
    }

    // ================================================================ AF-121 (A5b finding 1): `Launched` names the launcher
    /// @dev `Launched`'s 17 data fields (v2.32: `launcher` appended to the 16 before it).
    struct LaunchedData21 {
        bytes32 poolId;
        address hook;
        address escrow;
        address locker;
        uint256 positionId;
        PayoutMode payoutMode;
        bytes32 payoutHash;
        bytes32 identityKey;
        uint16 buyTax;
        uint16 sellTax;
        uint16[4] alloc;
        uint16 treasuryBps;
        int24 tickStart;
        int24 tickBond;
        uint256 quotePriceUsd;
        uint256 launchFee;
        address launcher;
    }

    /// @dev `cast sig-event` (foundry 1.7.1, 2026-10-19) of the v2.32 signature; before AF-121 it was 0xbeab4017...
    bytes32 constant LAUNCHED_TOPIC0 = 0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73;

    /// @dev The one `Launched` log of the recorded logs, decoded; checks topic0 and the data length (20 words), and
    ///      that the data agrees with the Portal's record of `token`. Returns (creator topic, launcher field).
    function _launched(address token) internal view returns (address creator, address launcher) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(portal) || logs[i].topics[0] != LAUNCHED_TOPIC0) continue;
            ++n;
            assertEq(logs[i].topics.length, 4, "three indexed fields: token, creator, quote");
            assertEq(address(uint160(uint256(logs[i].topics[1]))), token, "topic 1: token");
            creator = address(uint160(uint256(logs[i].topics[2])));
            assertEq(address(uint160(uint256(logs[i].topics[3]))), portal.launches(token).quote, "topic 3: quote");
            assertEq(logs[i].data.length, 20 * 32, "17 data fields, 20 words (uint16[4] inline)");
            LaunchedData21 memory d = abi.decode(logs[i].data, (LaunchedData21));
            LaunchRecord memory r = portal.launches(token);
            assertEq(d.hook, r.hook, "hook");
            assertEq(d.escrow, r.escrow, "escrow");
            assertEq(d.locker, r.locker, "locker");
            assertEq(d.positionId, r.positionId, "positionId");
            assertEq(d.payoutHash, keccak256(abi.encode(registry.configOf(token))), "payoutHash");
            launcher = d.launcher;
        }
        assertEq(n, 1, "one Launched");
    }

    /// @notice AF-121 (M 2026-10-19): `Launched` has a new topic0 (`address launcher` appended; three indexed slots
    ///         already taken, so it is data), equal to the interface event's selector and to the signature's hash.
    ///         Cites R-POR-9 (spec v2.32 §0.24, AF-121: `Launched` names the launcher).
    function test_AF121_launchedTopic0() public pure {
        assertEq(IArgusV6Portal.Launched.selector, LAUNCHED_TOPIC0);
        assertEq(
            keccak256(
                "Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,"
                "uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)"
            ),
            LAUNCHED_TOPIC0
        );
    }

    /// @notice AF-121: an EOA launch names the EOA as both creator (topic) and launcher (data).
    ///         Cites R-POR-9 (spec v2.32 §0.24, AF-121: an EOA's launcher is its creator).
    function test_AF121_eoaLaunchLauncherIsCreator() public {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W));
        vm.recordLogs();
        (address t,) = _launch(p, CREATOR);
        (address creator, address launcher) = _launched(t);
        assertEq(creator, CREATOR, "creator");
        assertEq(launcher, CREATOR, "launcher = creator");
    }

    /// @notice AF-121: a contract launcher's WALLET launch: `creator` is the payout wallet W (the creator of record,
    ///         AF-101), `launcher` the contract (the address key, AF-120), never the EOA that drove it.
    ///         Cites R-POR-9 (spec v2.32 §0.24, AF-121: `launcher` is the contract, `creator` the payout wallet).
    function test_AF121_contractWalletLaunchNamesTheContract() public {
        AF101Launcher l = new AF101Launcher();
        LaunchParams memory p = _params(address(l), USDC, _wallet(W));
        _fundLauncher(address(l), p);
        vm.recordLogs();
        vm.prank(address(0xE0A), address(0xE0A));
        address t = l.launch(portal, p);
        (address creator, address launcher) = _launched(t);
        assertEq(creator, W, "creator = the payout wallet");
        assertEq(launcher, address(l), "launcher = the contract");
        assertEq(registry.creatorOfRecord(t), W);
    }

    /// @notice AF-121: `launchWithPermit` names the signer as launcher (and creator), never the relayer.
    ///         Cites R-POR-9 (spec v2.32 §0.24, AF-121: the signer is the launcher on `launchWithPermit`).
    function test_AF121_permitLaunchNamesTheSigner() public {
        address signer = vm.addr(SIGNER_PK);
        LaunchParams memory p = _params(signer, USDC, _wallet(W));
        vm.recordLogs();
        (address t,) = _launchWithPermit3009(p, SIGNER_PK);
        (address creator, address launcher) = _launched(t);
        assertEq(launcher, signer, "launcher = the signer");
        assertEq(creator, signer, "creator = the signer");
        assertTrue(launcher != RELAYER, "never the relayer");
    }

    /// @notice AF-121 (A5b finding 1): impersonation. ATTACKER's contract launches naming VICTIM as its payout wallet,
    ///         so `Launched.creator` and the registry name VICTIM, who never launched; `Launched.launcher` names the
    ///         attacker's contract, so an indexer can tell the launch is not VICTIM's.
    ///         Cites R-CR-1b (spec v2.32 §0.24, AF-121: the creator of record can name anyone; `launcher` is who launched).
    function test_AF121_impersonationLaunchNamesTheImpersonator() public {
        AF101Launcher a = new AF101Launcher();
        LaunchParams memory p = _params(address(a), USDC, _wallet(VICTIM));
        _fundLauncher(address(a), p);
        vm.recordLogs();
        vm.prank(ATTACKER, ATTACKER);
        address t = a.launch(portal, p);
        (address creator, address launcher) = _launched(t);
        assertEq(creator, VICTIM, "creator: the named victim");
        assertEq(registry.creatorOfRecord(t), VICTIM, "the registry names the victim too");
        assertEq(launcher, address(a), "launcher: the impersonator's contract");
        assertTrue(launcher != VICTIM && launcher != ATTACKER);
    }

    // ================================================================ helpers
    function _assertBound(address token, PayoutConfig memory want, address creator) internal view {
        LaunchRecord memory r = portal.launches(token);
        assertTrue(portal.isPortal9Launch(token));
        assertEq(registry.escrowOf(token), r.escrow, "registry and Portal agree on the escrow");
        assertEq(registry.creatorOfRecord(token), creator, "creator of record (R-CR-1b)");
        assertEq(registry.lastActive(token), vm.getBlockTimestamp(), "window starts at bind");
        PayoutConfig memory got = registry.configOf(token);
        assertEq(keccak256(abi.encode(got)), keccak256(abi.encode(want)), "config stored verbatim");
        if (want.mode == PayoutMode.IDENTITY) {
            assertEq(registry.identityKeyOf(token), ic.identityKey(want.provider, want.subject));
        } else {
            assertEq(registry.payeesOf(token).length, want.mode == PayoutMode.WALLET ? 1 : want.split.length);
        }
    }
}

/// @notice AF-101: a contract that launches with its own funds (the payer); its creator of record is the payout wallet.
contract AF101Launcher {
    function launch(ArgusV6Portal portal, LaunchParams calldata p) external returns (address) {
        IERC20(p.quote).approve(address(portal), type(uint256).max);
        return portal.launch(p);
    }
}

/// @notice AF-101: a launch from a constructor (`msg.sender` has no code yet, but `msg.sender != tx.origin`).
contract AF101CtorLauncher {
    address public token;

    constructor(ArgusV6Portal portal, LaunchParams memory p) {
        IERC20(p.quote).approve(address(portal), type(uint256).max);
        token = portal.launch(p);
    }
}
