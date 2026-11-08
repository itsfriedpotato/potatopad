// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";
import {Portal9DeployBase, Portal9Cfg} from "../../../script/Portal9DeployBase.sol";
import {Portal9PortalStage} from "../../../script/Portal9PortalStage.sol";
import {PortalWiring} from "../../../src/interfaces/IArgusV6Portal.sol";

/// @notice Tooling D1 (2026-10-10): the forge gate's owner-ruled checks, over the committed deploy config.
contract ToolingD1GateHarness is Portal9DeployBase {
    function load(string memory path) external view returns (Portal9Cfg memory) {
        return _loadConfig(path);
    }

    function requireMeasuredPins(Portal9Cfg memory c) external view {
        _requireMeasuredPins(c);
    }

    function gasLimitFrom(uint256 used, bytes memory data) external pure returns (uint256) {
        return _gasLimitFrom(used, data);
    }

    /// @dev Broadcasts one `_send` as `sender` and returns the explicit limit it computed (and the state change).
    function sendAs(address sender, address to, bytes memory data) external returns (uint256 limit) {
        _startBroadcast(sender);
        limit = _gasLimitFor(to, data);
        _send(to, data);
        _stopBroadcast();
    }

    function minOut(uint256 q) external pure returns (uint256) {
        return _minOut(q);
    }

    function requireProductionRun(Portal9Cfg memory c) external view {
        _requireProductionRun(c);
    }

    function requireApprovedConfig(Portal9Cfg memory c) external view {
        _requireApprovedConfig(c);
    }

    function requireApproved(bytes32 approved, string memory json) external pure {
        _requireApproved(approved, json);
    }

    function requireNonNull(Portal9Cfg memory c) external pure {
        _requireNonNull(c);
    }

    function requireFresh(Portal9Cfg memory c) external view {
        _requireFresh(c);
    }

    function verifySafeCreation(Portal9Cfg memory c) external view {
        _verifySafeCreation(c);
    }

    function safeCreationProblem(address safe, bytes32 bh, Vm.EthGetLogs[] memory f, Vm.EthGetLogs[] memory s)
        external
        view
        returns (string memory)
    {
        return _safeCreationProblem(safe, bh, f, s);
    }

    function receiptHead(bytes memory r) external pure returns (bytes32 bh, uint256 bn) {
        return _receiptHead(r);
    }
}

/// @dev Receipt shapes as `vm.rpc` encodes them: the JSON object's keys sorted, a hex quantity as `bytes`.
struct ArcReceiptShape {
    bytes32 blockHash;
    bytes blockNumber;
    bytes contractAddress;
    bytes cumulativeGasUsed;
}

struct AnvilReceiptShape {
    bytes blobGasPrice;
    bytes32 blockHash;
    bytes blockNumber;
    bytes blockTimestamp;
}

struct BlobReceiptShape {
    bytes blobGasPrice;
    bytes blobGasUsed;
    bytes32 blockHash;
    bytes blockNumber;
}

/// @notice Tooling D1 I9c: stage B's one-shot helpers, over mock targets.
contract ToolingD1StageHarness is Portal9PortalStage {
    function _portalCreationCode(address) internal pure override returns (bytes memory) {
        return "";
    }

    function setOnce(address target, bytes memory data, bool isSet, bool isExpected, string memory what)
        external
        returns (uint256)
    {
        return _setOnce(target, data, isSet, isExpected, what);
    }

    function portalHoldsWiring(address portal, PortalWiring memory w) external view returns (bool) {
        return _portalHoldsWiring(portal, w);
    }
}

/// @notice A one-shot target: `setPortal` once, then `PortalAlreadySet`.
contract ToolingD1OneShot {
    address public portal;
    uint256 public calls;

    function setPortal(address p) external {
        require(portal == address(0), "PortalAlreadySet");
        portal = p;
        ++calls;
    }
}

/// @notice The Portal's storage prefix: `PortalWiring _w` (slots 0-9), then `bool wired` (slot 10).
contract ToolingD1PortalStorage {
    PortalWiring internal _w;
    bool public wired;

    function set(PortalWiring memory w) external {
        _w = w;
        wired = true;
    }
}

contract ToolingD1GateForkTest is Test {
    string constant DEPLOY_DIR = "/../docs/portal9/deploy/";
    ToolingD1GateHarness h;

    function setUp() public {
        h = new ToolingD1GateHarness();
    }

    function _committed() internal view returns (Portal9Cfg memory) {
        return h.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
    }

    function _refuses(Portal9Cfg memory c, string memory err) internal view {
        (bool ok, bytes memory r) = address(h).staticcall(abi.encodeCall(h.requireMeasuredPins, (c)));
        assertFalse(ok, err);
        assertEq(r, abi.encodeWithSignature("Error(string)", err));
    }

    // ================================================================ I5 / DEPLOY-17
    /// @notice `_requireMeasuredPins` refuses a price-read gas cap below 150,000 and a price pool whose window is below
    ///         600 s; the committed config (cap 150,000, every window >= 600 s) passes, and so does exactly 600.
    function test_I5_measuredPinsRefuseLowGasCapAndShortWindow() public view {
        Portal9Cfg memory c = _committed();
        h.requireMeasuredPins(c); // control
        string memory j = c.json;
        c.json = vm.replace(j, '"priceReadGasCap": 150000', '"priceReadGasCap": 149999');
        _refuses(c, "Portal9: config .priceReadGasCap is below 150,000 (Tooling D1 I5 / DEPLOY-17)");
        c.json = vm.replace(j, '"twapWindow": 840,', '"twapWindow": 599,');
        _refuses(
            c,
            "Portal9: config .quotes.GBPA.pricePools[0] is not a TWAP with twapWindow >= 600 s (Tooling D1 I5 / DEPLOY-17)"
        );
        c.json = vm.replace(j, '"twapWindow": 840,', '"twapWindow": 600,');
        h.requireMeasuredPins(c); // the floor itself passes
    }

    // ================================================================ I9c
    /// @notice A one-shot setter is sent when unset, skipped (no call, 0 gas) when the chain holds this config's value,
    ///         and refused when it holds another; a reverting setter's reason is bubbled.
    function test_I9c_setOnceSkipsTheExpectedValueAndRefusesAnother() public {
        ToolingD1StageHarness st = new ToolingD1StageHarness();
        ToolingD1OneShot t = new ToolingD1OneShot();
        address p = address(0xB0B);
        bytes memory data = abi.encodeCall(t.setPortal, (p));
        assertGt(st.setOnce(address(t), data, t.portal() != address(0), t.portal() == p, "T.setPortal"), 0);
        assertEq(t.portal(), p);
        assertEq(t.calls(), 1);
        // re-run: the chain holds p -> skipped, nothing sent
        assertEq(st.setOnce(address(t), data, t.portal() != address(0), t.portal() == p, "T.setPortal"), 0);
        assertEq(t.calls(), 1);
        // the chain holds another value -> refused
        bytes memory other = abi.encodeCall(t.setPortal, (address(0xBAD)));
        bool holdsBad = t.portal() == address(0xBAD); // read before expectRevert (the getter would be the next call)
        vm.expectRevert(
            bytes("Portal9: T.setPortal already holds a value that is not this config's - refusing (Tooling D1 I9c)")
        );
        st.setOnce(address(t), other, true, holdsBad, "T.setPortal");
        // a setter that reverts (here: called although set) bubbles its reason
        vm.expectRevert(bytes("PortalAlreadySet"));
        st.setOnce(address(t), data, false, false, "T.setPortal");
    }

    /// @notice A wired Portal's `_w` is read from slots 0-9 (the layout itself: test_portal9_deploy.py
    ///         test_I9c_portal_storage_layout over the build's storageLayout).
    function test_I9c_portalHoldsWiringReadsTheWiringSlots() public {
        ToolingD1StageHarness st = new ToolingD1StageHarness();
        ToolingD1PortalStorage ps = new ToolingD1PortalStorage();
        PortalWiring memory w = PortalWiring(
            address(0x11), address(0x12), address(0x13), address(0x14), address(0x15), address(0x16), address(0x17),
            address(0x18), address(0x19), address(0x1a)
        );
        assertFalse(st.portalHoldsWiring(address(ps), w), "unwired");
        ps.set(w);
        assertTrue(st.portalHoldsWiring(address(ps), w), "wired as expected");
        w.zap = address(0x1b);
        assertFalse(st.portalHoldsWiring(address(ps), w), "a different zap");
    }

    // ================================================================ I9b
    /// @notice The gate refuses a config whose measuredAtBlock is more than 170,000 blocks below the head (or above
    ///         it), and honours a lower `measuredAtBlockMaxAge` (only 1 to 170,000).
    function test_I9b_gateRefusesAStaleConfig() public {
        Portal9Cfg memory c = _committed();
        uint256 mab = vm.parseJsonUint(c.json, ".measuredAtBlock");
        vm.roll(mab);
        h.requireFresh(c);
        vm.roll(mab + 170_000);
        h.requireFresh(c); // the limit itself passes
        vm.roll(mab + 170_001);
        vm.expectRevert(
            bytes(
                "Portal9: config measuredAtBlock 23926200 is 170001 blocks below the head, more than 170000: re-measure at the head (Tooling D1 I9b)"
            )
        );
        h.requireFresh(c);
        vm.roll(mab - 1);
        vm.expectRevert(bytes("Portal9: config measuredAtBlock is above the chain's head (Tooling D1 I9b)"));
        h.requireFresh(c);
        // a config may only lower the limit
        string memory j = c.json;
        c.json = vm.replace(j, '"measuredAtBlock": 23926200,', '"measuredAtBlock": 23926200,\n  "measuredAtBlockMaxAge": 1000,');
        vm.roll(mab + 1_001);
        vm.expectRevert(
            bytes(
                "Portal9: config measuredAtBlock 23926200 is 1001 blocks below the head, more than 1000: re-measure at the head (Tooling D1 I9b)"
            )
        );
        h.requireFresh(c);
        c.json = vm.replace(j, '"measuredAtBlock": 23926200,', '"measuredAtBlock": 23926200,\n  "measuredAtBlockMaxAge": 170001,');
        vm.expectRevert(
            bytes("Portal9: config measuredAtBlockMaxAge is not 1 to 170,000 (it may only lower the limit) (Tooling D1 I9b)")
        );
        h.requireFresh(c);
    }

    // ================================================================ I6
    uint256 constant AFTER_SAMPLES = 24_430_000; // after every real creation below (measure.py SAFE_PROXY_SAMPLES)
    address constant FACTORY_141 = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
    address constant SAFE_L2_141 = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;

    function _forkWithCreation(address safe, bytes32 txHash) internal returns (ToolingD1GateHarness g, Portal9Cfg memory c) {
        vm.createSelectFork(ArcForkRpc.url(), AFTER_SAMPLES);
        g = new ToolingD1GateHarness();
        c = g.load(string.concat(vm.projectRoot(), DEPLOY_DIR, "portal9-deploy-config.json"));
        c.safe = safe;
        c.safeCreationTx = txHash;
    }

    /// @notice The gate accepts both canonical setups, read from real Arc creations (tools/deploy-config/fixtures):
    ///         setup.to = 0 (v1.4.1), and setup.to = the version's SafeToL2Setup (v1.4.1). Round 8 (T2): the v1.5.0
    ///         SafeToL2Setup creation this test also accepted is now refused (`test_R8_T2_gateRefusesAV150Creation`).
    function test_I6_gateAcceptsBothCanonicalSetups() public {
        address[2] memory safes = [
            0x544ebF74B3C00B5DB21E365B5258a589451529E4, // v1.4.1, setup.to = 0
            0x602b3617B56f43B99A53d164cC476f48376267E2 // v1.4.1, SafeToL2Setup
        ];
        bytes32[2] memory txs = [
            bytes32(0x0e0ac580167208bdc227992c095e8875b3150e295f6a552fbd0697025f9cd9a7),
            0x4c636e7cb8f3e30ecfaa578551a829d889791e0c21da6477c1524026e6ca9318
        ];
        for (uint256 i; i < 2; ++i) {
            _verifyCreation(safes[i], txs[i]);
        }
    }

    /// @notice Round 8 (T2): the real v1.5.0 creation (SafeToL2Setup; tools/deploy-config/fixtures/arc-v150-tol2-
    ///         0x72bb8416.json), which the gate accepted before, is refused: the deploy takes a v1.4.1 Safe only, and the
    ///         reason names v1.4.1's MultiSendCallOnly. A transient RPC failure retries once, as `_verifyCreation`.
    function test_R8_T2_gateRefusesAV150Creation() public {
        bytes memory want = abi.encodeWithSignature(
            "Error(string)",
            "Portal9: the Safe's creation transaction does not verify: the Safe was created by the v1.5.0 SafeProxyFactory: the deploy takes a v1.4.1 Safe only: verify_batch.py accepts only v1.4.1's MultiSendCallOnly 0x9641d764fc13c8B624c04430C7356C1C7C8102e2, so a v1.5.0 Safe would stop the deploy at bundle 1, after the line is bound to it. Create a new v1.4.1 Safe (runbook row 1; round 8 T2) (Tooling D1 I6)"
        );
        for (uint256 attempt;; ++attempt) {
            (ToolingD1GateHarness g, Portal9Cfg memory c) = _forkWithCreation(
                0x72bB8416EeFE38Fe76A4568ed826359AC5253db1,
                0x6ef85003d278eb2a6a0e461c0e09659abfda7ecc9890dbf562a2a3b666da02be
            );
            try g.verifySafeCreation(c) {
                assertTrue(false, "a v1.5.0 creation verified");
                return;
            } catch (bytes memory err) {
                if (attempt == 0 && _transientRpc(err)) {
                    emit log_named_bytes("transient RPC failure; waiting 60 s, then one retry", err);
                    vm.sleep(60_000);
                    continue;
                }
                assertEq(err, want);
                return;
            }
        }
    }

    /// @dev The regeneration window (2026-10-12), the I6 flake of (x)-(ac): rpc.mainnet.arc.io rate-limits a burst of
    ///      fork reads (Cloudflare HTTP 429 "rate limit exceeded", -32005, after forge's own retries; seen on
    ///      `vm.eth_getLogs`), and on the receipt read `vm.rpc`'s failure reaches the gate as an empty answer ("could not
    ///      be read"). A transient RPC failure waits the full 60 s and retries ONCE on a fresh fork (the 429 rule); any
    ///      other revert, i.e. a real refusal, fails the test at once. The gate's rule and its inputs are unchanged.
    function _verifyCreation(address safe, bytes32 txHash) internal {
        for (uint256 attempt;; ++attempt) {
            (ToolingD1GateHarness g, Portal9Cfg memory c) = _forkWithCreation(safe, txHash);
            try g.verifySafeCreation(c) {
                return;
            } catch (bytes memory err) {
                if (attempt != 0 || !_transientRpc(err)) {
                    assembly ("memory-safe") {
                        revert(add(err, 0x20), mload(err))
                    }
                }
                emit log_named_bytes("transient RPC failure; waiting 60 s, then one retry", err);
                vm.sleep(60_000);
            }
        }
    }

    function _transientRpc(bytes memory err) internal pure returns (bool) {
        return _contains(err, "HTTP error 429") || _contains(err, "vm.eth_getLogs: failed to get logs")
            || _contains(err, "creation receipt could not be read from the RPC");
    }

    function _contains(bytes memory hay, bytes memory needle) internal pure returns (bool) {
        if (needle.length > hay.length) return false;
        for (uint256 i; i + needle.length <= hay.length; ++i) {
            uint256 j;
            while (j < needle.length && hay[i + j] == needle[j]) {
                ++j;
            }
            if (j == needle.length) return true;
        }
        return false;
    }

    /// @notice V5 regeneration (2026-10-12): `_receiptHead` reads the block hash and number whatever EIP-4844 keys sort
    ///         before `blockHash`: Arc's official RPCs send none, anvil 1.7.1 under Prague sends `blobGasPrice` (the
    ///         fixed decode read an offset as the block hash and refused the rehearsal's stage A), a node may send both.
    ///         A null receipt (one zero word) still refuses.
    function test_I6_receiptHeadReadsEveryReceiptShape() public view {
        bytes32 bh = keccak256("block");
        bytes memory bn = hex"016d15bf";
        (bytes32 a, uint256 n) = h.receiptHead(abi.encode(ArcReceiptShape(bh, bn, "", hex"03f5f0")));
        assertEq(a, bh, "Arc: blockHash first");
        assertEq(n, 0x016d15bf);
        (a, n) = h.receiptHead(abi.encode(AnvilReceiptShape(hex"01", bh, bn, hex"6ac00032")));
        assertEq(a, bh, "anvil: blobGasPrice first");
        assertEq(n, 0x016d15bf);
        (a, n) = h.receiptHead(abi.encode(BlobReceiptShape(hex"01", hex"020000", bh, bn)));
        assertEq(a, bh, "both blob keys first");
        assertEq(n, 0x016d15bf);
        (bool ok, bytes memory r) = address(h).staticcall(abi.encodeCall(h.receiptHead, (abi.encode(uint256(0)))));
        assertFalse(ok);
        assertEq(
            r,
            abi.encodeWithSignature(
                "Error(string)",
                "Portal9: the Safe's creation receipt could not be read from the RPC (addresses.safeCreationTx on this chain?) (Tooling D1 I6)"
            )
        );
    }

    /// @notice The gate refuses a creation transaction that did not create addresses.safe, and one the chain does not have.
    function test_I6_gateRefusesAnotherSafeOrAnUnknownTransaction() public {
        (ToolingD1GateHarness g, Portal9Cfg memory c) = _forkWithCreation(
            0x602b3617B56f43B99A53d164cC476f48376267E2, // a real Safe, with another Safe's creation transaction
            0x0e0ac580167208bdc227992c095e8875b3150e295f6a552fbd0697025f9cd9a7
        );
        vm.expectRevert(
            bytes(
                "Portal9: the Safe's creation transaction does not verify: the factory's log is not ProxyCreation(addresses.safe, singleton) in the receipt's block (Tooling D1 I6)"
            )
        );
        g.verifySafeCreation(c);
        c.safeCreationTx = keccak256("no such transaction");
        vm.expectRevert(
            bytes(
                "Portal9: the Safe's creation receipt could not be read from the RPC (addresses.safeCreationTx on this chain?) (Tooling D1 I6)"
            )
        );
        g.verifySafeCreation(c);
    }

    function _log(address emitter, bytes32 t0, bytes32 t1, bytes memory data, bytes32 bh)
        internal
        pure
        returns (Vm.EthGetLogs memory l)
    {
        l.emitter = emitter;
        l.topics = new bytes32[](t1 == bytes32(0) ? 1 : 2);
        l.topics[0] = t0;
        if (t1 != bytes32(0)) l.topics[1] = t1;
        l.data = data;
        l.blockHash = bh;
    }

    /// @notice The rule over the IA-F3b PoC (tools/deploy-config/fixtures/poc-hidden-module-v141.json: a real
    ///         v1.4.1 proxy from the canonical factory whose setup delegatecalls a writer that plants an unlinked module;
    ///         it passes every on-chain check of the gate): refused. Then the same logs with the variations.
    function test_I6_ruleRefusesThePocHiddenModuleAndVariations() public {
        vm.createSelectFork(ArcForkRpc.url(), AFTER_SAMPLES); // the factory's and SafeToL2Setup's code hashes
        ToolingD1GateHarness g = new ToolingD1GateHarness();
        address safe = 0x77d9cB997FB5aa646EBe7848E9CA0Eb8977Fa47A;
        bytes32 bh = keccak256("block");
        bytes32 tSetup = keccak256("SafeSetup(address,address[],uint256,address,address)");
        bytes32 tProxy = keccak256("ProxyCreation(address,address)");
        Vm.EthGetLogs[] memory f = new Vm.EthGetLogs[](1);
        f[0] = _log(FACTORY_141, tProxy, bytes32(uint256(uint160(safe))), abi.encode(SAFE_L2_141), bh);
        address[] memory owners = new address[](3);
        (owners[0], owners[1], owners[2]) = (address(0xa11ce), address(0xb0b), address(0xc0c));
        address handler = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
        Vm.EthGetLogs[] memory s = new Vm.EthGetLogs[](1);
        // the PoC: setup.to = the writer (0x...f3b0f3b0), as in the fixture's SafeSetup data
        s[0] = _log(safe, tSetup, bytes32(uint256(uint160(FACTORY_141))), abi.encode(owners, 2, address(0xf3b0f3b0), handler), bh);
        assertEq(
            g.safeCreationProblem(safe, bh, f, s),
            "setup's `to` is neither zero nor the version's canonical SafeToL2Setup (pinned address and code hash)"
        );
        // control: setup.to = 0 passes
        s[0] = _log(safe, tSetup, bytes32(uint256(uint160(FACTORY_141))), abi.encode(owners, 2, address(0), handler), bh);
        assertEq(g.safeCreationProblem(safe, bh, f, s), "");
        // the v1.5.0 SafeToL2Setup on a v1.4.1 factory's Safe
        s[0] = _log(
            safe, tSetup, bytes32(uint256(uint160(FACTORY_141))),
            abi.encode(owners, 2, 0x900C7589200010D6C6eCaaE5B06EBe653bc2D82a, handler), bh
        );
        assertEq(
            g.safeCreationProblem(safe, bh, f, s),
            "setup's `to` is neither zero nor the version's canonical SafeToL2Setup (pinned address and code hash)"
        );
        // the v1.4.1 SafeToL2Setup without its ChangedMasterCopy
        s[0] = _log(
            safe, tSetup, bytes32(uint256(uint160(FACTORY_141))),
            abi.encode(owners, 2, 0xBD89A1CE4DDe368FFAB0eC35506eEcE0b1fFdc54, handler), bh
        );
        assertEq(
            g.safeCreationProblem(safe, bh, f, s),
            "SafeToL2Setup ran without exactly one ChangedMasterCopy to a canonical singleton"
        );
        // a factory that is not canonical
        s[0] = _log(safe, tSetup, bytes32(uint256(uint160(FACTORY_141))), abi.encode(owners, 2, address(0), handler), bh);
        f[0].emitter = address(0xFAC);
        assertEq(g.safeCreationProblem(safe, bh, f, s), "the factory is not a canonical SafeProxyFactory with its pinned code hash");
        f[0].emitter = FACTORY_141;
        // an extra log from the Safe
        Vm.EthGetLogs[] memory s2 = new Vm.EthGetLogs[](2);
        (s2[0], s2[1]) = (s[0], _log(safe, keccak256("EnabledModule(address)"), bytes32(0), abi.encode(address(1)), bh));
        assertEq(
            g.safeCreationProblem(safe, bh, f, s2),
            "the Safe emitted a log other than SafeSetup / ChangedMasterCopy in its creation"
        );
        // no factory log at all
        assertEq(g.safeCreationProblem(safe, bh, new Vm.EthGetLogs[](0), s), "not exactly one log from a canonical SafeProxyFactory");
    }

    // ================================================================ DEPLOY-5..8
    /// @notice The gate refuses the Portal 8 treasury Safe as Portal 9's team or buyback wallet, at every entry point
    ///         (`_requireNonNull`, the offline half).
    function test_DEPLOY5_8_gateRefusesTheTreasurySafeAsTeamOrBuyback() public view {
        Portal9Cfg memory c = _committed();
        (c.safe, c.safeCreationTx, c.pauser, c.deployer) = (address(0x5afe), bytes32(uint256(1)), address(0x9a), address(0xde));
        (c.buybackWallet, c.teamWallet) = (address(0xb0b), address(0x7ea));
        h.requireNonNull(c); // control
        string memory err = "Portal9: teamWallet / buybackWallet is the Portal 8 treasury Safe 0x1D79...767f (Tooling D1 DEPLOY-5..8)";
        c.teamWallet = 0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f;
        (bool ok, bytes memory r) = address(h).staticcall(abi.encodeCall(h.requireNonNull, (c)));
        assertFalse(ok);
        assertEq(r, abi.encodeWithSignature("Error(string)", err));
        (c.teamWallet, c.buybackWallet) = (address(0x7ea), 0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f);
        (ok, r) = address(h).staticcall(abi.encodeCall(h.requireNonNull, (c)));
        assertFalse(ok);
        assertEq(r, abi.encodeWithSignature("Error(string)", err));
    }

    // ================================================================ DEPLOY-10..15
    /// @notice DEPLOY-10: the explicit limit is (dry-run execution + intrinsic upper bound) x 130% + 25,000; the dry
    ///         run leaves no state; a reverting dry run refuses.
    function test_DEPLOY10_explicitGasLimitFromADryRun() public {
        assertEq(h.gasLimitFrom(0, ""), 21_000 * 130 / 100 + 25_000);
        assertEq(h.gasLimitFrom(100_000, hex"00ff"), (100_000 + 21_000 + 10 + 40) * 130 / 100 + 25_000);
        ToolingD1OneShot t = new ToolingD1OneShot();
        bytes memory data = abi.encodeCall(t.setPortal, (address(0xB0B)));
        uint256 limit = h.sendAs(address(0xD3), address(t), data);
        assertEq(t.portal(), address(0xB0B), "sent once");
        assertEq(t.calls(), 1, "the dry run left no state");
        assertGt(limit, h.gasLimitFrom(0, data), "the limit covers execution and the intrinsic gas");
        vm.expectRevert(bytes("Portal9: a broadcast call reverts in its gas dry run (Tooling D1 DEPLOY-10)"));
        h.sendAs(address(0xD3), address(t), data); // already set: the dry run reverts, nothing is broadcast
    }

    /// @notice DEPLOY-11: the canary buy's minimum out is the quote less 1%, never zero.
    function test_DEPLOY11_minOutIsTheQuoteLessOnePercent() public {
        assertEq(h.minOut(1_000_000), 990_000);
        assertEq(h.minOut(101), 99);
        vm.expectRevert(
            bytes("Portal9 canary: the buy quotes zero tokens out; refusing a zero minimum (Tooling D1 DEPLOY-11)")
        );
        h.minOut(1);
    }

    /// @notice DEPLOY-12: a production config refuses every CANARY_* override and a CANARY_CREATOR other than the
    ///         Safe; a rehearsal config (`_standIns`) refuses unless REHEARSAL_RPC is a loopback anvil that is the node
    ///         forge runs against (audit round 2 R2-T-8; here the fork is Arc: refused however REHEARSAL_RPC is set).
    function test_DEPLOY12_productionRunRefusesOverridesAndStandIns() public {
        Portal9Cfg memory c = _committed();
        c.safe = address(0x5afe);
        h.requireProductionRun(c); // control: nothing set
        string[3] memory names = ["CANARY_SEED_TOLERANCE_BPS", "CANARY_BUY_USD", "CANARY_DEADLINE_SECONDS"];
        for (uint256 i; i < 3; ++i) {
            vm.setEnv(names[i], "1");
            vm.expectRevert(
                bytes(string.concat("Portal9: ", names[i], " is set: the production config takes no CANARY_* override (Tooling D1 DEPLOY-12)"))
            );
            h.requireProductionRun(c);
            vm.setEnv(names[i], "");
        }
        vm.setEnv("CANARY_CREATOR", "0x000000000000000000000000000000000000bAdd");
        vm.expectRevert(bytes("Portal9: CANARY_CREATOR is not addresses.safe (Tooling D1 DEPLOY-12)"));
        h.requireProductionRun(c);
        vm.setEnv("CANARY_CREATOR", "0x0000000000000000000000000000000000005afe");
        h.requireProductionRun(c); // the Safe itself is fine
        vm.setEnv("CANARY_CREATOR", "");
        c.json = vm.replace(c.json, '"chainId": 5042,', '"_standIns": {},\n  "chainId": 5042,');
        _refusedAsRehearsal(c, "REHEARSAL_RPC is not http://127.0.0.1:<port>");
    }

    string internal constant NOT_LOCAL =
        "Portal9: a rehearsal config (_standIns) runs only on a local anvil fork, never on Arc (Tooling D1 DEPLOY-12; R2-T-8: ";

    /// @dev Both rehearsal skips (DEPLOY-12's and DEPLOY-15's) refuse `c` with `why`, for REHEARSAL_RPC unset, the
    ///      fork's own (keyed, remote) URL, a DNS name, and a loopback port where no node answers. Only
    ///      `test_DEPLOY12_*` calls it: `vm.setEnv` is process-wide and this suite's tests run in parallel, so one test
    ///      owns REHEARSAL_RPC.
    function _refusedAsRehearsal(Portal9Cfg memory c, string memory why) internal {
        string[4] memory urls = [
            string(""), vm.envString("ARC_RPC_URL"), "http://127.evil.example:8545", "http://127.0.0.1:1"
        ];
        for (uint256 i; i < urls.length; ++i) {
            vm.setEnv("REHEARSAL_RPC", urls[i]);
            string memory want = i < 3 ? why : "the REHEARSAL_RPC node is not anvil";
            vm.expectRevert(bytes(string.concat(NOT_LOCAL, want, ")")));
            h.requireProductionRun(c);
            vm.expectRevert(bytes(string.concat(NOT_LOCAL, want, ")")));
            h.requireApprovedConfig(c);
        }
        vm.setEnv("REHEARSAL_RPC", "");
    }

    /// @notice DEPLOY-15: a production config broadcasts only with its approved sha256 (committed: null, so refused);
    ///         a changed config is refused; the rehearsal's `_standIns` config is exempt on a verified local anvil only
    ///         (audit round 2 R2-T-8: on this Arc fork `_standIns` alone no longer skips the approval; asserted in
    ///         `test_DEPLOY12_*`, which owns REHEARSAL_RPC).
    function test_DEPLOY15_approvedConfigHash() public {
        Portal9Cfg memory c = _committed();
        vm.expectRevert(
            bytes(
                "Portal9: no approved config hash (docs/portal9/deploy/portal9-deploy-config.approval.json sha256 is null): M approves the config, then its sha256 is recorded (Tooling D1 DEPLOY-15)"
            )
        );
        h.requireApprovedConfig(c);
        bytes32 ok = sha256(bytes(c.json));
        h.requireApproved(ok, c.json);
        vm.expectRevert(
            bytes(
                "Portal9: the config is not the approved one (its sha256 differs from portal9-deploy-config.approval.json): a changed config never broadcasts (Tooling D1 DEPLOY-15)"
            )
        );
        h.requireApproved(ok, string.concat(c.json, " "));
        // R2-T-8: `_standIns` is no longer exempt on Arc: `test_DEPLOY12_*` (`_refusedAsRehearsal`) asserts the
        // approval's refusal too, as the one test that sets REHEARSAL_RPC.
    }
}
