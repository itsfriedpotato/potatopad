// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// @notice The one RPC source for every Arc fork test (spec v2.22 §0.14 R16a Q3): `ARC_RPC_URL`, and nothing else.
///         There is no public-RPC fallback, so a bare `forge test` with `ARC_RPC_URL` unset fails at `setUp` without
///         touching a network; only `ARC_RPC_URL` (or `make ci-fork`, which requires it) reaches one. Read-only.
library ArcForkRpc {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// @dev Reverts (failing the calling test's `setUp`) when `ARC_RPC_URL` is unset or empty.
    function url() internal view returns (string memory rpc) {
        rpc = VM.envOr("ARC_RPC_URL", string(""));
        require(
            bytes(rpc).length != 0,
            "ARC_RPC_URL is not set: fork tests read Arc mainnet (chain 5042) at a pinned block; export ARC_RPC_URL or use make ci-fork"
        );
    }
}
