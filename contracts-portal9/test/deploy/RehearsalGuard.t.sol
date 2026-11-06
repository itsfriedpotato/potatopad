// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase} from "../../script/Portal9DeployBase.sol";

/// @notice Re-audit RA-T-5: `_localRehearsalProblem`'s fetch path with canned node answers (`_rpcAt` overridden), so
///         the version decode, the probe's `eth_call` parameters and the node hash are tested without a node.
contract RehearsalFetchHarness is Portal9DeployBase {
    bytes public version;
    bytes public callAnswer;
    string public lastParams;
    string public lastUrl;

    function answer(bytes memory v, bytes memory h) external {
        (version, callAnswer) = (v, h);
    }

    function _rpcAt(string memory url, string memory method, string memory params)
        internal
        view
        override
        returns (bytes memory)
    {
        url;
        if (keccak256(bytes(method)) == keccak256("web3_clientVersion")) return version;
        require(keccak256(bytes(method)) == keccak256("eth_call"), "only web3_clientVersion and eth_call");
        string memory want = string.concat('[{"data":"', vm.toString(_blockhashProbe(block.number - 1)), '"},"latest"]');
        require(keccak256(bytes(params)) == keccak256(bytes(want)), "the probe's eth_call parameters");
        return callAnswer;
    }

    function fetchProblem(string memory url) external view returns (string memory) {
        return _localRehearsalProblem(url);
    }
}

contract RehearsalGuardHarness is Portal9DeployBase {
    function problem(string memory url, string memory version, bytes32 nodeHash, bytes32 forkHash)
        external
        pure
        returns (string memory)
    {
        return _rehearsalNodeProblem(url, version, nodeHash, forkHash);
    }

    function isLoopbackRpc(string memory url) external pure returns (bool) {
        return _isLoopbackRpc(url);
    }

    function probe(uint256 n) external pure returns (bytes memory) {
        return _blockhashProbe(n);
    }

    function requireLocalRehearsal() external view {
        _requireLocalRehearsal();
    }
}

/// @notice Audit round 2 R2-T-8: the forge gate's rule for a rehearsal config (`_standIns`): it skips DEPLOY-15 and
///         DEPLOY-12's production rules only when REHEARSAL_RPC is `http://127.0.0.1:<port>[/]`, that node answers
///         `anvil/...`, and its hash of `block.number - 1` equals the fork's (both see the same chain; re-audit RA-T-1:
///         that does not prove the chain is a local fork, accepted). The rule is
///         tested here without a node; the fetch (`_requireLocalRehearsal`) runs against the rehearsal's anvil, and
///         ToolingD1GateFork shows every refusal on an Arc fork.
contract RehearsalGuardTest is Test {
    RehearsalGuardHarness h;
    bytes32 constant H = keccak256("a block");

    function setUp() public {
        h = new RehearsalGuardHarness();
    }

    function test_R2_T_8_theRuleAcceptsOnlyAVerifiedLocalAnvil() public view {
        assertEq(h.problem("http://127.0.0.1:8571", "anvil/v1.7.1", H, H), "");
        assertEq(h.problem("http://127.0.0.1:8545/", "anvil/v1.7.1-stable", H, H), "");
        string memory notLoop = "REHEARSAL_RPC is not http://127.0.0.1:<port>";
        assertEq(h.problem("", "anvil/v1.7.1", H, H), notLoop);
        assertEq(h.problem("https://rpc.mainnet.arc.io", "anvil/v1.7.1", H, H), notLoop);
        assertEq(h.problem("http://127.0.0.1:8571", "reth/v1.0", H, H), "the REHEARSAL_RPC node is not anvil");
        assertEq(h.problem("http://127.0.0.1:8571", "anvi", H, H), "the REHEARSAL_RPC node is not anvil");
        assertEq(h.problem("http://127.0.0.1:8571", "", H, H), "the REHEARSAL_RPC node is not anvil");
        string memory notTied = "the REHEARSAL_RPC endpoint does not see the chain this script runs against";
        assertEq(h.problem("http://127.0.0.1:8571", "anvil/v1.7.1", keccak256("other"), H), notTied);
        assertEq(h.problem("http://127.0.0.1:8571", "anvil/v1.7.1", 0, 0), notTied);
    }

    /// @dev tools/portal9-rehearsal's `^http://127\.0\.0\.1:[0-9]+/?$`, exactly.
    function test_R2_T_8_loopbackIsTheRehearsalsPattern() public view {
        assertTrue(h.isLoopbackRpc("http://127.0.0.1:8545"));
        assertTrue(h.isLoopbackRpc("http://127.0.0.1:1/"));
        string[12] memory no = [
            "http://127.0.0.1:",
            "http://127.0.0.1",
            "http://127.0.0.1:/",
            "http://127.0.0.1:85x5",
            "http://127.0.0.1:8545//",
            "http://127.0.0.1:8545/x",
            "https://127.0.0.1:8545",
            "http://127.0.0.1.evil.example:8545",
            "http://127.evil.example:8545",
            "http://localhost:8545",
            "http://[::1]:8545",
            "http://127.0.0.2:8545"
        ];
        for (uint256 i; i < no.length; ++i) {
            assertFalse(h.isLoopbackRpc(no[i]), no[i]);
        }
    }

    /// @dev The probe is init code that returns `blockhash(n)`: run it (CREATE) and read the "deployed" 33 bytes, a
    ///      zero byte then the hash (AF-136).
    function test_R2_T_8_theProbeReturnsTheBlockHash() public {
        vm.roll(1_000);
        bytes32 want = keccak256("block 998");
        vm.setBlockhash(998, want);
        (bool ok, bytes memory code) = _run(h.probe(998));
        assertTrue(ok);
        assertEq(code, abi.encodePacked(uint8(0), want));
    }

    /// @notice AF-136: a block hash starting with 0xEF. The probe still runs (its code starts with 0x00, so EIP-3541
    ///         allows it), and the fetch path, answered with exactly what it returned, accepts the node. The old probe
    ///         (the bare 32-byte hash) is refused by EIP-3541 on the same block: the bug run A6 hit.
    function test_AF_136_aHashStartingWithEFPassesTheGate() public {
        vm.roll(100);
        bytes32 ef = 0xeff72301aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55;
        vm.setBlockhash(99, ef);
        assertEq(blockhash(99), ef);
        bytes memory oldProbe = abi.encodePacked(hex"7f", uint256(99), hex"405f5260205ff3"); // before AF-136
        (bool oldOk,) = _run(oldProbe);
        assertFalse(oldOk, "the old probe on 0xEF...: CreateContractStartingWithEF");
        vm.setBlockhash(99, H);
        (oldOk,) = _run(oldProbe);
        assertTrue(oldOk, "the old probe on any other first byte");
        vm.setBlockhash(99, ef);
        (bool ok, bytes memory code) = _run(h.probe(99));
        assertTrue(ok, "the probe runs on an 0xEF hash");
        assertEq(code, abi.encodePacked(uint8(0), ef));
        RehearsalFetchHarness f = new RehearsalFetchHarness();
        f.answer(abi.encode("anvil/v1.7.1"), code);
        assertEq(f.fetchProblem("http://127.0.0.1:8571"), "", "accepted");
    }

    /// @notice AF-136: the new form still ties only the fork's own hash. The probe run on another block's hash, the
    ///         hash with a non-zero first byte, and the old 32-byte answer are each refused.
    function test_AF_136_aWrongHashIsStillRefused() public {
        vm.roll(100);
        bytes32 ef = 0xeff72301aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55aa55;
        vm.setBlockhash(98, keccak256("another block"));
        (bool ok, bytes memory other) = _run(h.probe(98));
        assertTrue(ok);
        vm.setBlockhash(99, ef);
        RehearsalFetchHarness f = new RehearsalFetchHarness();
        bytes memory anvil = abi.encode("anvil/v1.7.1");
        string memory url = "http://127.0.0.1:8571";
        string memory notTied = "the REHEARSAL_RPC endpoint does not see the chain this script runs against";
        f.answer(anvil, other);
        assertEq(f.fetchProblem(url), notTied, "another block's hash");
        f.answer(anvil, abi.encodePacked(uint8(1), ef));
        assertEq(f.fetchProblem(url), notTied, "a non-zero first byte");
        f.answer(anvil, abi.encodePacked(ef));
        assertEq(f.fetchProblem(url), notTied, "the old 32-byte answer");
        f.answer(anvil, abi.encodePacked(uint8(0), ef));
        assertEq(f.fetchProblem(url), "", "the fork's hash: accepted");
    }

    /// @dev Runs init code by CREATE, as `eth_call` with no `to` does; returns whether it ran and its returned code.
    function _run(bytes memory init) internal returns (bool ok, bytes memory code) {
        address a;
        assembly ("memory-safe") {
            a := create(0, add(init, 32), mload(init))
        }
        ok = a != address(0);
        code = a.code;
    }

    /// @notice Re-audit RA-T-5: the fetch path. The node's version is decoded from its JSON-RPC string, the probe is
    ///         `eth_call`ed with exactly `[{"data":<probe of block.number - 1>},"latest"]` (else the harness reverts), and
    ///         only a 33-byte answer, a zero byte then the fork's hash (AF-136), ties the node; a short, long or other
    ///         answer does not.
    function test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash() public {
        RehearsalFetchHarness f = new RehearsalFetchHarness();
        vm.roll(100);
        vm.setBlockhash(99, H);
        string memory url = "http://127.0.0.1:8571";
        bytes memory anvil = abi.encode("anvil/v1.7.1");
        f.answer(anvil, abi.encodePacked(uint8(0), H));
        assertEq(f.fetchProblem(url), "", "a verified node: accepted");
        string memory notTied = "the REHEARSAL_RPC endpoint does not see the chain this script runs against";
        f.answer(anvil, abi.encodePacked(uint8(0), keccak256("another chain's block")));
        assertEq(f.fetchProblem(url), notTied, "another hash");
        f.answer(anvil, abi.encodePacked(H));
        assertEq(f.fetchProblem(url), notTied, "a short answer (the bare hash)");
        f.answer(anvil, abi.encodePacked(uint8(0), H, uint8(0)));
        assertEq(f.fetchProblem(url), notTied, "a long answer");
        f.answer(anvil, "");
        assertEq(f.fetchProblem(url), notTied, "no answer");
        f.answer(abi.encode("arc/v1"), abi.encodePacked(uint8(0), H));
        assertEq(f.fetchProblem(url), "the REHEARSAL_RPC node is not anvil", "Arc's own client version");
        f.answer(bytes("anvil/v1.7.1"), abi.encodePacked(uint8(0), H)); // not ABI-encoded: undecodable, not anvil
        assertEq(f.fetchProblem(url), "the REHEARSAL_RPC node is not anvil", "a raw version string");
        f.answer(anvil, abi.encodePacked(uint8(0), H));
        assertEq(f.fetchProblem("https://rpc.mainnet.arc.io"), "REHEARSAL_RPC is not http://127.0.0.1:<port>");
    }

    /// @dev No REHEARSAL_RPC: refused before any request.
    function test_R2_T_8_noRehearsalRpcIsRefused() public {
        vm.setEnv("REHEARSAL_RPC", "");
        vm.roll(100);
        vm.expectRevert(
            bytes(
                "Portal9: a rehearsal config (_standIns) runs only on a local anvil fork, never on Arc (Tooling D1 DEPLOY-12; R2-T-8: REHEARSAL_RPC is not http://127.0.0.1:<port>)"
            )
        );
        h.requireLocalRehearsal();
    }
}
