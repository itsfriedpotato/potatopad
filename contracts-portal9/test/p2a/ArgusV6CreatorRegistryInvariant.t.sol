// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {PayoutConfig, PayoutMode} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockTaxHook} from "../p1b/mocks/P1bMocks.sol";
import {MockDeskP2a, MockIdentityP2a} from "./mocks/P2aMocks.sol";
import {P2aBase} from "./P2aBase.sol";

/// @notice Random registry actions on one launch (SPLIT of 3, the launcher as leg 0), with the real escrow: fee
///         bookings, time, Safe recoveries, requested + approved changes, CTOs, heartbeats, and creator claims by the
///         current payee, a keeper, the creator of record and closed-epoch payees, plus closed-leg recoveries. Each
///         action updates the ghost `expectedLastActive` ONLY when R-CR-7 lists it. No action may revert. R-CR-7's
///         full list (v2.12): bind, a counted claim (current payee's self-claim or the creator of record's), heartbeat,
///         heartbeatBySig, a current-identity claim, recovery, approved change, CTO, reassign and migrate (v2.12,
///         Q-P2A-1); never a closed-leg recovery. The identity events are exercised by `P2aIdentityHandler` below.
contract P2aHandler is Test {
    ArgusV6CreatorRegistry public registry;
    ArgusV6Escrow public escrow;
    MockERC20D public quote;
    MockTaxHook public hook;
    MockDeskP2a public desk;
    address public token;
    address public safe;

    address constant KEEPER = address(0x4EE9);
    uint64 public expectedLastActive;
    address public expectedCoR;
    uint256 public fresh;
    uint256 public ctos;
    mapping(bytes32 => uint256) public calls;

    constructor(
        ArgusV6CreatorRegistry registry_,
        ArgusV6Escrow escrow_,
        MockERC20D quote_,
        MockTaxHook hook_,
        MockDeskP2a desk_,
        address token_,
        address safe_,
        address launcher
    ) {
        registry = registry_;
        escrow = escrow_;
        quote = quote_;
        hook = hook_;
        desk = desk_;
        token = token_;
        safe = safe_;
        expectedLastActive = registry_.lastActive(token_);
        expectedCoR = launcher;
    }

    function _fresh() internal returns (address) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(uint160(0xF0000 + ++fresh));
    }

    function _legs() internal view returns (address[] memory) {
        return registry.payeesOf(token);
    }

    function _now() internal view returns (uint64) {
        return uint64(vm.getBlockTimestamp());
    }

    function book(uint256 fee) external {
        fee = bound(fee, 1e4, 1e12);
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(hook), fee);
        hook.book(payer, fee, 0);
        ++calls["book"];
    }

    function warp(uint256 dt) external {
        vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));
        ++calls["warp"];
    }

    function recover(uint256 legSeed) external {
        address[] memory legs = _legs();
        uint8 i = uint8(bound(legSeed, 0, legs.length - 1));
        address n = _fresh();
        vm.prank(safe);
        registry.recoverLeg(token, i, n);
        if (expectedCoR == legs[i]) expectedCoR = n;
        expectedLastActive = _now();
        ++calls["recover"];
    }

    function requestChange(uint256 legSeed, bool approve) external {
        address[] memory legs = _legs();
        uint8 i = uint8(bound(legSeed, 0, legs.length - 1));
        (address pending, uint64 exp) = registry.pendingRequest(token, i);
        if (pending != address(0)) {
            vm.prank(legs[i]);
            registry.cancelPayoutRequest(token, i);
        }
        exp;
        address n = _fresh();
        vm.prank(legs[i]);
        registry.requestPayoutChange(token, i, n);
        if (approve) {
            vm.prank(safe);
            registry.approvePayoutRequest(token, i, n);
            if (expectedCoR == legs[i]) expectedCoR = n;
            expectedLastActive = _now();
        }
        ++calls["request"];
    }

    function cto() external {
        if (ctos >= 3) return;
        ++ctos;
        address n = _fresh();
        desk.approve(token, n);
        expectedCoR = n;
        expectedLastActive = _now();
        ++calls["cto"];
    }

    function heartbeat(uint256 legSeed) external {
        address[] memory legs = _legs();
        uint8 i = uint8(bound(legSeed, 0, legs.length - 1));
        vm.prank(legs[i]);
        registry.heartbeat(token, i);
        expectedLastActive = _now();
        ++calls["heartbeat"];
    }

    function claimSelf(uint256 legSeed) external {
        address[] memory legs = _legs();
        uint256 i = bound(legSeed, 0, legs.length - 1);
        uint256 e = escrow.currentEpoch(); // before the prank: an argument call would consume it
        vm.prank(legs[i]);
        escrow.claimCreatorLeg(e, i);
        expectedLastActive = _now();
        ++calls["claimSelf"];
    }

    function claimKeeper(uint256 epochSeed, uint256 legSeed) external {
        uint256 e = bound(epochSeed, 0, escrow.currentEpoch());
        (,, address[] memory payees,) = escrow.epochInfo(e);
        vm.prank(KEEPER);
        escrow.claimCreatorLeg(e, bound(legSeed, 0, payees.length - 1));
        ++calls["claimKeeper"];
    }

    function claimByCreatorOfRecord(uint256 epochSeed, uint256 legSeed) external {
        address cor = registry.creatorOfRecord(token);
        uint256 e = bound(epochSeed, 0, escrow.currentEpoch());
        (,, address[] memory payees,) = escrow.epochInfo(e);
        vm.prank(cor);
        escrow.claimCreatorLeg(e, bound(legSeed, 0, payees.length - 1));
        expectedLastActive = _now();
        ++calls["claimCoR"];
    }

    function claimClosedByOldPayee(uint256 epochSeed, uint256 legSeed) external {
        uint256 cur = escrow.currentEpoch();
        if (cur == 0) return;
        uint256 e = bound(epochSeed, 0, cur - 1);
        (,, address[] memory payees,) = escrow.epochInfo(e);
        uint256 i = bound(legSeed, 0, payees.length - 1);
        vm.prank(payees[i]);
        escrow.claimCreatorLeg(e, i);
        // R-ESC-5 v2.11: a closed epoch's payee never counts - unless that address is the creator of record.
        if (payees[i] == registry.creatorOfRecord(token)) expectedLastActive = _now();
        ++calls["claimClosed"];
    }

    function recoverClosed(uint256 epochSeed, uint256 legSeed) external {
        uint256 cur = escrow.currentEpoch();
        if (cur == 0) return;
        uint256 e = bound(epochSeed, 0, cur - 1);
        (,, address[] memory payees,) = escrow.epochInfo(e);
        vm.prank(safe);
        registry.recoverClosedLeg(token, e, uint8(bound(legSeed, 0, payees.length - 1)), _fresh());
        ++calls["recoverClosed"];
    }
}

/// @notice R-CR-6 / R-CR-7 / R-ESC-5 invariants: the payee set always equals the current config (and the escrow's
///         live current-epoch leg table); the config stays R-CR-1-valid; `lastActive` moves only on the listed events;
///         the creator of record moves only by the R-CR-1b rules.
contract ArgusV6CreatorRegistryInvariantTest is P2aBase {
    P2aHandler handler;
    L launch;

    function setUp() public override {
        super.setUp();
        address[] memory ws = new address[](3);
        ws[0] = LAUNCHER;
        ws[1] = _legAddr(1);
        ws[2] = _legAddr(2);
        uint16[] memory bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 3_333;
        bps[2] = 1_667;
        launch = _launch(_split(ws, bps));
        handler = new P2aHandler(
            registry, launch.escrow, quote, launch.hook, desk, address(launch.token), SAFE, LAUNCHER
        );
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_6_payeeSetEqualsCurrentConfig() public view {
        address t = address(launch.token);
        PayoutConfig memory c = registry.configOf(t);
        address[] memory p = registry.payeesOf(t);
        if (c.mode == PayoutMode.WALLET) {
            assertEq(p.length, 1);
            assertEq(p[0], c.wallet);
            assertEq(c.split.length, 0);
        } else {
            assertEq(uint8(c.mode), uint8(PayoutMode.SPLIT));
            assertEq(p.length, c.split.length);
            assertGe(p.length, 2);
            assertLe(p.length, 10);
            uint256 sum;
            for (uint256 i; i < p.length; ++i) {
                assertEq(p[i], c.split[i].wallet);
                assertGt(c.split[i].bps, 0);
                sum += c.split[i].bps;
                for (uint256 j; j < i; ++j) {
                    assertTrue(p[i] != p[j], "no duplicates");
                }
            }
            assertEq(sum, 10_000);
        }
        (, , address[] memory live,) = launch.escrow.epochInfo(launch.escrow.currentEpoch());
        assertEq(keccak256(abi.encode(live)), keccak256(abi.encode(p)), "the escrow pays the registry's payee set");
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_7_lastActiveOnlyOnListedEvents() public view {
        assertEq(registry.lastActive(address(launch.token)), handler.expectedLastActive());
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_1b_creatorOfRecordFollowsTheRules() public view {
        assertEq(registry.creatorOfRecord(address(launch.token)), handler.expectedCoR());
    }
}

/// @notice v2.12 (R-CR-7, P2a Q-P2A-1, Q-P2A-4): random identity actions on one IDENTITY launch, with the real escrow:
///         fee bookings, time, migrates, reassigns to a new identity, claims by the current identity, claims of an old
///         identity's reserved carry, and activity reports for a key that is not the current one. The ghost
///         `expectedLastActive` moves ONLY on the R-CR-7 events: migrate (v2.12), reassign, and a claim by the CURRENT
///         identity. No action may revert.
contract P2aIdentityHandler is Test {
    ArgusV6CreatorRegistry public registry;
    MockIdentityP2a public identity;
    MockERC20D public quote;
    MockTaxHook public hook;
    address public token;

    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant X = bytes32("x");
    // forge-lint: disable-next-line(unsafe-typecast)
    bytes32 constant GITHUB = bytes32("github");
    address constant RECIPIENT = address(0x4EC1);

    uint64 public expectedLastActive;
    address public expectedCoR;
    bytes32 public expectedKey;
    bytes32[] public pastKeys;
    uint256 public subjects = 1;
    mapping(bytes32 => uint256) public calls;

    constructor(
        ArgusV6CreatorRegistry registry_,
        MockIdentityP2a identity_,
        MockERC20D quote_,
        MockTaxHook hook_,
        address token_,
        address launcher
    ) {
        registry = registry_;
        identity = identity_;
        quote = quote_;
        hook = hook_;
        token = token_;
        expectedLastActive = registry_.lastActive(token_);
        expectedCoR = launcher;
        expectedKey = registry_.identityKeyOf(token_);
    }

    function _now() internal view returns (uint64) {
        return uint64(vm.getBlockTimestamp());
    }

    function _key(bytes32 provider, uint256 subject) internal pure returns (bytes32) {
        return keccak256(abi.encode("argus.v6.identity", provider, subject));
    }

    function book(uint256 fee) external {
        fee = bound(fee, 1e4, 1e12);
        address payer = address(0xBA1E);
        quote.mint(payer, fee);
        vm.prank(payer);
        quote.approve(address(hook), fee);
        hook.book(payer, fee, 0);
        ++calls["book"];
    }

    function warp(uint256 dt) external {
        vm.warp(vm.getBlockTimestamp() + bound(dt, 1, 2 days));
        ++calls["warp"];
    }

    /// @notice v2.12: migrate restarts the window; the creator of record is unchanged; the old key's carry follows.
    function migrate(bool github) external {
        bytes32 p = github ? GITHUB : X;
        uint256 s = ++subjects;
        identity.migrate(token, p, s);
        expectedKey = _key(p, s);
        expectedLastActive = _now();
        ++calls["migrate"];
    }

    /// @notice Reassign to a new identity: the old key keeps its carry; the creator of record is cleared.
    function reassign(bool github) external {
        bytes32 p = github ? GITHUB : X;
        uint256 s = ++subjects;
        PayoutConfig memory c;
        c.mode = PayoutMode.IDENTITY;
        c.provider = p;
        c.subject = s;
        pastKeys.push(expectedKey);
        identity.reassign(token, c);
        expectedKey = _key(p, s);
        expectedCoR = address(0);
        expectedLastActive = _now();
        ++calls["reassign"];
    }

    function claimCurrent() external {
        identity.claim(token, expectedKey, RECIPIENT);
        expectedLastActive = _now();
        ++calls["claimCurrent"];
    }

    /// @notice Q-P2A-4: an old identity claiming its reserved carry is paid but is not activity.
    function claimOld(uint256 seed) external {
        if (pastKeys.length == 0) return;
        identity.claim(token, pastKeys[bound(seed, 0, pastKeys.length - 1)], RECIPIENT);
        ++calls["claimOld"];
    }

    function markOtherKey(bytes32 key) external {
        if (key == expectedKey) return;
        identity.markOnly(token, key);
        ++calls["markOther"];
    }
}

/// @notice v2.12 R-CR-7 on an IDENTITY launch: `lastActive` moves only on the listed events (migrate included,
///         Q-P2A-1); the creator of record only by R-CR-1b (migrate keeps it, reassign clears it); the payout key is
///         the last migrate's or reassign's.
contract ArgusV6CreatorRegistryIdentityInvariantTest is P2aBase {
    P2aIdentityHandler handler;
    L launch;

    function setUp() public override {
        super.setUp();
        launch = _launch(_identity(X, 1));
        handler = new P2aIdentityHandler(registry, identity, quote, launch.hook, address(launch.token), LAUNCHER);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_7_identityLastActiveOnlyOnListedEvents() public view {
        assertEq(registry.lastActive(address(launch.token)), handler.expectedLastActive());
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_1b_identityCreatorOfRecord() public view {
        assertEq(registry.creatorOfRecord(address(launch.token)), handler.expectedCoR());
    }

    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_R_CR_6_identityKeyAndEmptyPayeeSet() public view {
        address t = address(launch.token);
        assertEq(registry.identityKeyOf(t), handler.expectedKey());
        assertEq(registry.payeesOf(t).length, 0, "Q-P2A-10: payeesOf is empty on IDENTITY");
        assertEq(uint8(registry.configOf(t).mode), uint8(PayoutMode.IDENTITY));
    }
}
