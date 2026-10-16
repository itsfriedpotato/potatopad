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

    /// @dev The probe is init code that returns `blockhash(n)`: run it (CREATE) and read the "deployed" 32 bytes.
    function test_R2_T_8_theProbeReturnsTheBlockHash() public {
        vm.roll(1_000);
        bytes32 want = keccak256("block 998");
        vm.setBlockhash(998, want);
        bytes memory init = h.probe(998);
        address a;
        assembly ("memory-safe") {
            a := create(0, add(init, 32), mload(init))
        }
        assertEq(a.code.length, 32);
        assertEq(bytes32(a.code), want);
    }

    /// @notice Re-audit RA-T-5: the fetch path. The node's version is decoded from its JSON-RPC string, the probe is
    ///         `eth_call`ed with exactly `[{"data":<probe of block.number - 1>},"latest"]` (else the harness reverts), and
    ///         only a 32-byte answer equal to the fork's hash ties the node; a short, long or other answer does not.
    function test_RA_T_5_theFetchPathReadsTheNodeAndTiesItsHash() public {
        RehearsalFetchHarness f = new RehearsalFetchHarness();
        vm.roll(100);
        vm.setBlockhash(99, H);
        string memory url = "http://127.0.0.1:8571";
        bytes memory anvil = abi.encode("anvil/v1.7.1");
        f.answer(anvil, abi.encodePacked(H));
        assertEq(f.fetchProblem(url), "", "a verified node: accepted");
        string memory notTied = "the REHEARSAL_RPC endpoint does not see the chain this script runs against";
        f.answer(anvil, abi.encodePacked(keccak256("another chain's block")));
        assertEq(f.fetchProblem(url), notTied, "another hash");
        // forge-lint: disable-next-line(unsafe-typecast)
        f.answer(anvil, abi.encodePacked(bytes31(H)));
        assertEq(f.fetchProblem(url), notTied, "a short answer");
        f.answer(anvil, abi.encodePacked(H, uint8(0)));
        assertEq(f.fetchProblem(url), notTied, "a long answer");
        f.answer(anvil, "");
        assertEq(f.fetchProblem(url), notTied, "no answer");
        f.answer(abi.encode("arc/v1"), abi.encodePacked(H));
        assertEq(f.fetchProblem(url), "the REHEARSAL_RPC node is not anvil", "Arc's own client version");
        f.answer(bytes("anvil/v1.7.1"), abi.encodePacked(H)); // not ABI-encoded: undecodable, not anvil
        assertEq(f.fetchProblem(url), "the REHEARSAL_RPC node is not anvil", "a raw version string");
        f.answer(anvil, abi.encodePacked(H));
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
