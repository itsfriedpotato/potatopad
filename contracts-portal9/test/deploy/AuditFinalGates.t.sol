// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9Cfg, Portal9Line} from "../../script/Portal9DeployBase.sol";
import {CheckPortal9} from "../../script/CheckPortal9.s.sol";

/// @dev A BasketFactory that only counts (the count is all `_checkBaskets` reads before it compares the baskets).
contract BasketCountStandIn {
    uint256 public basketCount;

    constructor(uint256 n) {
        basketCount = n;
    }
}

/// @notice The checker (`CheckPortal9`) with its expected Safe nonce set by the test (so no process-wide
///         `PORTAL9_SAFE_NONCE` is written), exposing the AF-93 gates.
contract AuditFinalGateHarness is CheckPortal9 {
    uint256 public nonceStandIn;

    function setNonce(uint256 n) external {
        nonceStandIn = n;
    }

    function _expectedSafeNonce() internal view override returns (uint256) {
        return nonceStandIn;
    }

    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function checkBaskets(Portal9Cfg memory c, Portal9Line memory l) external returns (uint256) {
        _fails = 0;
        _checks = 0;
        _checkBaskets(c, l);
        return _fails;
    }

    function requireNoStandIns(Portal9Cfg memory c) external pure {
        _requireNoStandIns(c);
    }

    function requireApprovedConfig(Portal9Cfg memory c) external view {
        _requireApprovedConfig(c);
    }

    /// @dev AF-86 item 1: empty = the committed approval (the script's own path).
    string public approvalStandIn;

    function setApproval(string memory path) external {
        approvalStandIn = path;
    }

    function _approvalPath() internal view override returns (string memory) {
        return bytes(approvalStandIn).length == 0 ? super._approvalPath() : approvalStandIn;
    }
}

/// @notice AF-93 (P9 audit final changes, CONFIRMED 2026-10-16; DR-D-24): two of the three deploy-tooling Lows that let a
///         wrong input pass silently, now refused in the forge gate (the third, bundle files bound to the predicted file,
///         is `verify_batch`'s: tools/deploy-config/test_verify_batch.py).
///         - PRE_HANDOFF_DELTA_2026-10-06 §3 Low 3: a production config (no `_standIns`) never broadcasts with a stand-in
///           role address (`_requireNoStandIns`, called first in `_requireApprovedConfig`).
///         - Low 9: once bundle 2 can have run (expected Safe nonce >= 2), the checker refuses zero baskets, and an extra
///           registry entry.
contract AuditFinalGatesTest is Test {
    string constant CONFIG = "/../docs/portal9/deploy/portal9-deploy-config.json";
    string constant APPROVAL_NULL =
        "Portal9: no approved config hash (docs/portal9/deploy/portal9-deploy-config.approval.json sha256 is null): M approves the config, then its sha256 is recorded (Tooling D1 DEPLOY-15)";
    string constant APPROVAL_DIFFERS =
        "Portal9: the config is not the approved one (its sha256 differs from portal9-deploy-config.approval.json): a changed config never broadcasts (Tooling D1 DEPLOY-15)";

    AuditFinalGateHarness h;

    function setUp() public {
        h = new AuditFinalGateHarness();
    }

    function _cfg() internal view returns (Portal9Cfg memory c) {
        c = h.load(string.concat(vm.projectRoot(), CONFIG));
        // TEST-ONLY: real-looking role addresses (keccak-derived), none a stand-in by preflight.py's rules.
        c.safe = _real("safe");
        c.deployer = _real("deployer");
        c.pauser = _real("pauser");
        c.buybackWallet = _real("buyback");
        c.teamWallet = _real("team");
        c.canaryTrader = _real("trader");
        c.keeper = _real("keeper");
    }

    function _real(string memory s) internal pure returns (address) {
        return address(uint160(uint256(keccak256(bytes(s)))));
    }

    function _standInMessage(string memory name, string memory why) internal pure returns (bytes memory) {
        return bytes(
            string.concat(
                "Portal9: config address ", name, " is ", why, ": a production config never broadcasts with a stand-in (AF-93)"
            )
        );
    }

    /// @notice Low 3: each role, and a hotKeys entry, refused at each stand-in kind; real addresses pass.
    function test_AF_93_productionGateRefusesStandIns() public {
        Portal9Cfg memory c = _cfg();
        h.requireNoStandIns(c); // control
        Portal9Cfg memory d = _cfg();
        d.deployer = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8; // anvil account 1
        vm.expectRevert(_standInMessage("deployer", "an anvil default account"));
        h.requireNoStandIns(d);
        d = _cfg();
        d.safe = 0x00000000000000000000000000000000000A11cE;
        vm.expectRevert(_standInMessage("safe", "a rehearsal / test stand-in"));
        h.requireNoStandIns(d);
        d = _cfg();
        d.keeper = address(0x5AFE);
        vm.expectRevert(_standInMessage("keeper", "a low placeholder address"));
        h.requireNoStandIns(d);
        d = _cfg();
        d.teamWallet = 0x1234000000000000000000000000000000005678;
        vm.expectRevert(_standInMessage("teamWallet", "a placeholder pattern (16 zero hex digits in a row)"));
        h.requireNoStandIns(d);
        d = _cfg();
        d.hotKeys = new address[](2);
        d.hotKeys[0] = _real("hot");
        d.hotKeys[1] = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
        vm.expectRevert(_standInMessage("hotKeys entry", "an anvil default account"));
        h.requireNoStandIns(d);
        d = _cfg();
        (d.canaryTrader, d.keeper) = (address(0), address(0)); // null (stages A and B): skipped here, `_nonNull` elsewhere
        h.requireNoStandIns(d);
    }

    /// @notice Low 3, its call site: every broadcasting entry point calls `_requireApprovedConfig`, which names the
    ///         stand-in before it looks at the approval (the committed approval is null).
    function test_AF_93_approvalGateNamesAStandInFirst() public {
        Portal9Cfg memory c = _cfg();
        Portal9Cfg memory d = _cfg();
        d.pauser = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720; // anvil account 9
        vm.expectRevert(_standInMessage("pauser", "an anvil default account"));
        h.requireApprovedConfig(d);
        vm.expectRevert(bytes(APPROVAL_NULL));
        h.requireApprovedConfig(c);
    }

    /// @notice AF-86 item 1 (independent review, 2026-10-17): an approval written by tools/deploy-config/remeasure.py
    ///         approve passes `_requireApprovedConfig` for the config it approved. remeasure wrote the sha256 without
    ///         "0x" and `_hash` (vm.parseJson) decodes only a 0x-prefixed hex string as 32 bytes, so stages A and B and
    ///         every canary would have refused on deploy day. The fixture is remeasure's output (test_remeasure.py
    ///         test_AF_86_the_forge_fixture_is_remeasure_approve_output); its bare-hex form is refused.
    function test_AF_86_remeasureApprovalPassesTheForgeGate() public {
        string memory dir = string.concat(vm.projectRoot(), "/test/deploy/fixtures/af86-approval/");
        string memory approval = string.concat(dir, "portal9-deploy-config.approval.json");
        Portal9Cfg memory c = h.load(string.concat(dir, "portal9-deploy-config.json"));
        (c.safe, c.deployer, c.pauser) = (_real("safe"), _real("deployer"), _real("pauser"));
        (c.buybackWallet, c.teamWallet) = (_real("buyback"), _real("team"));
        h.setApproval(approval);
        h.requireApprovedConfig(c); // passes: the approved sha256 is this config's
        assertEq(vm.parseJsonBytes32(vm.readFile(approval), ".sha256"), sha256(bytes(c.json)));
        // the form remeasure wrote before the fix: 64 hex digits, no "0x", which `_hash` refuses (not 32 bytes)
        string memory bare = '{"sha256": "4e63964fe595a3eb09b30ce6eadb70a92a8ed2aeb999a0a74309ce7ffa158f14"}';
        assertTrue(vm.parseJson(bare, ".sha256").length != 32);
        c.json = string.concat(c.json, " ");
        vm.expectRevert(bytes(APPROVAL_DIFFERS));
        h.requireApprovedConfig(c);
    }

    /// @notice Low 9: with bundle 2 run (expected nonce >= 2) zero baskets, or more than the file's, is a mismatch;
    ///         before it (nonce 0 or 1) zero is still accepted.
    function test_AF_93_checkerRefusesZeroBasketsAfterBundle2() public {
        Portal9Cfg memory c = _cfg();
        Portal9Line memory l;
        uint256 nb = 2; // the committed config's baskets (bUSDC-EURC, bUSDC-ARGUS)
        l.basketFactory = address(new BasketCountStandIn(0));
        h.setNonce(1);
        assertEq(h.checkBaskets(c, l), 0, "before bundle 2: zero baskets accepted");
        h.setNonce(3);
        assertEq(h.checkBaskets(c, l), 1, "after bundle 2 (the runbook's check at nonce 3): zero refused");
        h.setNonce(14);
        assertEq(h.checkBaskets(c, l), 1, "at the final check (nonce 14): zero refused");
        l.basketFactory = address(new BasketCountStandIn(nb + 1));
        assertEq(h.checkBaskets(c, l), 1, "an extra registry entry refused");
    }
}
