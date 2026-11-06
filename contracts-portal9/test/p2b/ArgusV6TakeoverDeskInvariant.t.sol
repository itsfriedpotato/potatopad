// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6TakeoverDesk} from "../../src/ArgusV6TakeoverDesk.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {MockBlocklistToken} from "../p1a/mocks/MockTokens.sol";
import {P2bBase} from "./P2bBase.sol";

/// @notice Random desk sequences on two launches with the real registry and escrow: applications (one applicant is
///         USDC-blocklisted), approvals (called exactly when R-CTO-4 says they must succeed, and checked to revert
///         otherwise), rejections, reject-all, expiries, recoveries (registry `cancelAll`), heartbeats, withdrawals,
///         router payouts, parameter changes and time. No action may revert. Every action is state-diff recorded and
///         the desk's own state-changing calls are checked against the R-CTO-1 write surface.
contract P2bHandler is Test {
    ArgusV6TakeoverDesk public desk;
    ArgusV6CreatorRegistry public registry;
    MockBlocklistToken public usdc;
    address public safe;
    address[2] public tokens;
    address[4] public actors;
    address public constant BLOCKED = address(0xB10C); // actors[3]: USDC blocklists it after every pull

    uint256 public writeSurfaceViolations;
    uint256 public approveMismatches;
    uint256 public approvals;
    uint256 public fresh;
    // Ghosts (I-11): what every refunded application put in, and what its applicant has taken out.
    mapping(address asset => uint256) public refundedIn;
    mapping(address asset => uint256) public withdrawnOut;
    mapping(uint256 appId => IArgusV6TakeoverDesk.Status) public seen;
    // AF-102 ghosts: the fees the router is owed (approved and, since v2.32, rejected) and what it was paid.
    uint256 public routerFeesIn;
    uint256 public routerPaidOut;
    mapping(bytes32 => uint256) public calls;

    constructor(
        ArgusV6TakeoverDesk desk_,
        ArgusV6CreatorRegistry registry_,
        MockBlocklistToken usdc_,
        address safe_,
        address t0,
        address t1
    ) {
        desk = desk_;
        registry = registry_;
        usdc = usdc_;
        safe = safe_;
        tokens = [t0, t1];
        actors = [address(0xA11CE), address(0xB0B), address(0xCA201), BLOCKED];
        for (uint256 i; i < actors.length; ++i) {
            for (uint256 j; j < 2; ++j) {
                vm.prank(actors[i]);
                IERC20(tokens[j]).approve(address(desk_), type(uint256).max);
            }
            vm.prank(actors[i]);
            usdc_.approve(address(desk_), type(uint256).max);
        }
        usdc_.setBlocked(BLOCKED, true);
    }

    // ---------------------------------------------------------------- recording
    modifier recorded() {
        vm.startStateDiffRecording();
        _;
        VmSafe.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();
        writeSurfaceViolations += _violations(acc);
        _scanStatuses();
    }

    function _violations(VmSafe.AccountAccess[] memory acc) internal view returns (uint256 bad) {
        for (uint256 i; i < acc.length; ++i) {
            VmSafe.AccountAccess memory a = acc[i];
            if (a.accessor != address(desk)) continue;
            VmSafe.AccountAccessKind k = a.kind;
            if (
                k == VmSafe.AccountAccessKind.StaticCall || k == VmSafe.AccountAccessKind.Resume
                    || k == VmSafe.AccountAccessKind.Balance || k == VmSafe.AccountAccessKind.Extcodesize
                    || k == VmSafe.AccountAccessKind.Extcodehash || k == VmSafe.AccountAccessKind.Extcodecopy
            ) continue;
            if (k != VmSafe.AccountAccessKind.Call || a.value != 0 || a.data.length < 4) {
                ++bad;
                continue;
            }
            bytes4 sel = bytes4(a.data);
            if (a.account == address(registry)) {
                if (sel != IArgusV6CreatorRegistry.ctoApply.selector) ++bad;
            } else if (a.account == address(usdc) || a.account == tokens[0] || a.account == tokens[1]) {
                if (sel != IERC20.transfer.selector && sel != IERC20.transferFrom.selector) ++bad;
            } else {
                ++bad;
            }
        }
    }

    /// @dev Book every application that left PENDING (I-11): a refund is its full deposit, plus its fee when it expired
    ///      or was cancelled; a rejected or approved application's fee is the router's (v2.32, AF-102).
    function _scanStatuses() internal {
        uint256 n = desk.nextAppId();
        for (uint256 id = 1; id < n; ++id) {
            IArgusV6TakeoverDesk.Status s = desk.applicationOf(id).status;
            if (s == seen[id]) continue;
            IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
            if (
                s == IArgusV6TakeoverDesk.Status.REJECTED || s == IArgusV6TakeoverDesk.Status.EXPIRED
                    || s == IArgusV6TakeoverDesk.Status.CANCELLED
            ) refundedIn[a.token] += a.deposit;
            if (s == IArgusV6TakeoverDesk.Status.EXPIRED || s == IArgusV6TakeoverDesk.Status.CANCELLED) {
                refundedIn[address(usdc)] += a.snap.fee;
            }
            if (s == IArgusV6TakeoverDesk.Status.REJECTED || s == IArgusV6TakeoverDesk.Status.APPROVED) {
                routerFeesIn += a.snap.fee;
            }
            seen[id] = s;
        }
    }

    function _token(uint256 seed) internal view returns (address) {
        return tokens[seed % 2];
    }

    function _pick(address token, uint256 seed) internal view returns (uint256 appId) {
        uint256[] memory p = desk.pendingOf(token);
        if (p.length == 0) return 0;
        return p[seed % p.length];
    }

    // ---------------------------------------------------------------- actions
    function applyFor(uint256 actorSeed, uint256 tokenSeed) external recorded {
        address who = actors[actorSeed % actors.length];
        address t = _token(tokenSeed);
        if (desk.pendingOf(t).length >= desk.MAX_PENDING_PER_TOKEN()) return;
        IArgusV6TakeoverDesk.Params memory p = desk.params();
        uint256 deposit = uint256(p.holdBps) * IERC20(t).totalSupply() / 10_000;
        uint256 has = IERC20(t).balanceOf(who); // withdrawn refunds and approved returns are reused
        if (has < deposit) {
            if (IERC20(t).balanceOf(address(this)) < deposit - has) return;
            // forge-lint: disable-next-line(erc20-unchecked-transfer)
            IERC20(t).transfer(who, deposit - has);
        }
        if (who == BLOCKED) usdc.setBlocked(BLOCKED, false); // lifted for the pull only
        usdc.mint(who, p.fee);
        vm.prank(who);
        desk.applyForTakeover(t, 1, "c");
        if (who == BLOCKED) usdc.setBlocked(BLOCKED, true);
        ++calls["apply"];
    }

    /// @notice Called when R-CTO-4 says it must succeed; otherwise it must revert.
    function approve(uint256 tokenSeed, uint256 appSeed) external recorded {
        address t = _token(tokenSeed);
        uint256 id = _pick(t, appSeed);
        if (id == 0) return;
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        uint256 nowTs = vm.getBlockTimestamp();
        bool ok = nowTs >= uint256(a.appliedAt) + a.snap.minAge && nowTs < uint256(a.appliedAt) + a.snap.lapse
            && desk.openCount(t) == 1 && nowTs >= uint256(registry.lastActive(t)) + a.snap.inactivityWindow;
        vm.prank(safe);
        if (ok) {
            desk.approve(t, id);
            ++approvals;
        } else {
            try desk.approve(t, id) {
                ++approveMismatches;
            } catch {}
        }
        // forge-lint: disable-next-line(unsafe-typecast) -- short string literals
        ++calls[ok ? bytes32("approveOk") : bytes32("approveRefused")];
    }

    /// @notice The Safe resolves a contest: rejects every other pending application of the token, waits out
    ///         `minAge` and the inactivity window if the application would still be open, then approves.
    function resolveAndApprove(uint256 tokenSeed, uint256 appSeed) external recorded {
        address t = _token(tokenSeed);
        uint256 id = _pick(t, appSeed);
        if (id == 0) return;
        uint256[] memory p = desk.pendingOf(t);
        vm.startPrank(safe);
        for (uint256 i; i < p.length; ++i) {
            if (p[i] != id) desk.reject(t, p[i]);
        }
        vm.stopPrank();
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        uint256 ready = uint256(registry.lastActive(t)) + a.snap.inactivityWindow;
        uint256 aged = uint256(a.appliedAt) + a.snap.minAge;
        if (aged > ready) ready = aged;
        uint256 lapsesAt = uint256(a.appliedAt) + a.snap.lapse;
        uint256 nowTs = vm.getBlockTimestamp();
        if (ready >= lapsesAt || nowTs >= lapsesAt) return; // it lapses first: leave it for `expire`
        if (nowTs < ready) vm.warp(ready);
        vm.prank(safe);
        desk.approve(t, id);
        ++approvals;
        ++calls["approveOk"];
    }

    function reject(uint256 tokenSeed, uint256 appSeed) external recorded {
        address t = _token(tokenSeed);
        uint256 id = _pick(t, appSeed);
        if (id == 0) return;
        vm.prank(safe);
        desk.reject(t, id);
        ++calls["reject"];
    }

    function rejectAll(uint256 tokenSeed) external recorded {
        vm.prank(safe);
        desk.rejectAll(_token(tokenSeed));
        ++calls["rejectAll"];
    }

    function expire(uint256 tokenSeed, uint256 appSeed) external recorded {
        address t = _token(tokenSeed);
        uint256 id = _pick(t, appSeed);
        if (id == 0) return;
        IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(id);
        uint256 nowTs = vm.getBlockTimestamp();
        if (nowTs < uint256(a.appliedAt) + a.snap.lapse) return;
        desk.expire(id);
        ++calls["expire"];
    }

    /// @notice Safe recovery: the registry cancels every open application (R-CR-3, R-CTO-5).
    function recover(uint256 tokenSeed) external recorded {
        address t = _token(tokenSeed);
        // forge-lint: disable-next-line(unsafe-typecast)
        address n = address(uint160(0xF0000 + ++fresh));
        vm.prank(safe);
        registry.recoverLeg(t, 0, n);
        ++calls["recover"];
    }

    function heartbeat(uint256 tokenSeed) external recorded {
        address t = _token(tokenSeed);
        vm.prank(registry.payeesOf(t)[0]);
        registry.heartbeat(t, 0);
        ++calls["heartbeat"];
    }

    function withdraw(uint256 actorSeed, bool oneAsset, uint256 assetSeed) external recorded {
        address who = actors[actorSeed % actors.length];
        address[3] memory assets = [tokens[0], tokens[1], address(usdc)];
        if (who == BLOCKED || oneAsset) {
            address asset = assets[assetSeed % 3];
            if (who == BLOCKED && asset == address(usdc)) asset = tokens[assetSeed % 2];
            withdrawnOut[asset] += desk.refundOf(who, asset);
            vm.prank(who);
            desk.withdrawRefundToken(asset);
        } else {
            for (uint256 i; i < 3; ++i) {
                withdrawnOut[assets[i]] += desk.refundOf(who, assets[i]);
            }
            vm.prank(who);
            desk.withdrawRefund();
        }
        ++calls["withdraw"];
    }

    function withdrawRouterFees() external recorded {
        routerPaidOut += desk.routerFeesOwed();
        desk.withdrawRouterFees();
        ++calls["routerFees"];
    }

    function setParams(uint256 seed) external recorded {
        uint16 hold = uint16(bound(seed, 200, 2_000));
        uint16 burn = uint16(bound(seed >> 16, 0, hold));
        vm.startPrank(safe);
        desk.setBurnBps(0);
        desk.setHoldBps(hold);
        desk.setBurnBps(burn);
        desk.setFee(bound(seed >> 32, 0, 500e6));
        desk.setMinAge(0); // v2.13 bounds: lapse >= minAge + 1 day, from both setters
        desk.setLapse(uint64(bound(seed >> 64, 3 days, 20 days)));
        desk.setMinAge(uint64(bound(seed >> 96, 0, 2 days)));
        desk.setInactivityWindow(uint64(bound(seed >> 128, 3 days, 5 days)));
        vm.stopPrank();
        ++calls["params"];
    }

    function warp(uint256 dt) external {
        vm.warp(vm.getBlockTimestamp() + bound(dt, 1 hours, 4 days));
        ++calls["warp"];
    }
}

/// @notice R-CTO-1 / R-CTO-5 / I-6 / I-11 invariants over random desk sequences.
contract ArgusV6TakeoverDeskInvariantTest is P2bBase {
    P2bHandler handler;
    L l0;
    L l1;

    function setUp() public override {
        super.setUp();
        l0 = _walletLaunch();
        l1 = _launch(_wallet(address(0xC0FFEF)));
        handler = new P2bHandler(desk, registry, usdc, SAFE, address(l0.token), address(l1.token));
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l0.token.transfer(address(handler), 900_000_000e18);
        // forge-lint: disable-next-line(erc20-unchecked-transfer)
        l1.token.transfer(address(handler), 900_000_000e18);
        targetContract(address(handler));
    }

    function _owedIn(address asset) internal view returns (uint256 owed) {
        for (uint256 i; i < 4; ++i) {
            owed += desk.refundOf(handler.actors(i), asset);
        }
    }

    function _openDeposits(address token) internal view returns (uint256 tokensHeld, uint256 feesHeld) {
        uint256[] memory p = desk.pendingOf(token);
        for (uint256 i; i < p.length; ++i) {
            IArgusV6TakeoverDesk.Application memory a = desk.applicationOf(p[i]);
            assertEq(uint8(a.status), uint8(IArgusV6TakeoverDesk.Status.PENDING));
            tokensHeld += a.deposit;
            feesHeld += a.snap.fee;
        }
    }

    /// forge-config: default.invariant.fail-on-revert = true
    /// @notice The desk's token and USDC holdings always equal open deposits plus pull balances (R-CTO-5, I-11).
    function invariant_R_CTO_5_holdingsEqualOpenDepositsPlusPullBalances() public view {
        (uint256 d0, uint256 f0) = _openDeposits(address(l0.token));
        (uint256 d1, uint256 f1) = _openDeposits(address(l1.token));
        assertEq(l0.token.balanceOf(address(desk)), d0 + _owedIn(address(l0.token)), "launch 0 tokens");
        assertEq(l1.token.balanceOf(address(desk)), d1 + _owedIn(address(l1.token)), "launch 1 tokens");
        assertEq(
            usdc.balanceOf(address(desk)), f0 + f1 + _owedIn(address(usdc)) + desk.routerFeesOwed(), "USDC"
        );
    }

    /// forge-config: default.invariant.fail-on-revert = true
    /// @notice I-11: every rejected, expired or cancelled application's deposit is refunded in full, and the fee of
    ///         every expired or cancelled one (owed + withdrawn; v2.32 AF-102: a rejected fee is the router's).
    function invariant_R_CTO_5_refundsInFull() public view {
        address[3] memory assets = [address(l0.token), address(l1.token), address(usdc)];
        for (uint256 i; i < 3; ++i) {
            assertEq(_owedIn(assets[i]) + handler.withdrawnOut(assets[i]), handler.refundedIn(assets[i]));
        }
    }

    /// forge-config: default.invariant.fail-on-revert = true
    /// @notice AF-102: the router is owed exactly the fees of approved and rejected applications, less what
    ///         `withdrawRouterFees` paid it.
    ///         Cites R-CTO-5 (spec v2.32 §0.24, AF-102).
    function invariant_R_CTO_5_routerOwedApprovedAndRejectedFees() public view {
        assertEq(desk.routerFeesOwed() + handler.routerPaidOut(), handler.routerFeesIn());
    }

    /// forge-config: default.invariant.fail-on-revert = true
    /// @notice R-CTO-1 / I-6: the desk's own state-changing calls are only `ctoApply` and token / USDC transfers.
    function invariant_R_CTO_1_writeSurface() public view {
        assertEq(handler.writeSurfaceViolations(), 0);
    }

    /// @notice Coverage of the run (shown with -vv): how many approvals executed and were refused.
    function afterInvariant() public {
        emit log_named_uint("approvals executed", handler.calls("approveOk"));
        emit log_named_uint("approvals refused (checked to revert)", handler.calls("approveRefused"));
        emit log_named_uint("applications", desk.nextAppId() - 1);
    }

    /// forge-config: default.invariant.fail-on-revert = true
    /// @notice R-CTO-4 / I-11: approve succeeds exactly when exactly one application is open, it is past `minAge`,
    ///         not lapsed, and the payee has been inactive for the snapshotted window.
    function invariant_R_CTO_4_approveExactlyWhenAllowed() public view {
        assertEq(handler.approveMismatches(), 0);
    }
}
