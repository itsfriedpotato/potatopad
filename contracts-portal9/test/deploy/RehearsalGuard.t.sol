// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Portal9DeployBase} from "../../script/Portal9DeployBase.sol";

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
///         `anvil/...`, and its hash of `block.number - 1` equals the fork's (the node forge runs against). The rule is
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
        string memory notTied = "the REHEARSAL_RPC node is not the node this script runs against";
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
