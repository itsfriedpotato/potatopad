// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Test stand-in for the CREATE2 deployer `0x4e59…956c` (§10 step 2, v2.13 Q-D1): same calling convention,
///         `calldata = salt (32 bytes) ‖ initcode`, returns the 20-byte address. At construction the deployed contract
///         sees THIS contract as `msg.sender`, which is why every one-shot setter takes `deployer` explicitly.
contract MockCreate2Deployer {
    error DeployFailed();

    fallback(bytes calldata data) external returns (bytes memory) {
        bytes32 salt = bytes32(data[:32]);
        bytes memory initcode = data[32:];
        address a;
        assembly ("memory-safe") {
            a := create2(0, add(initcode, 0x20), mload(initcode), salt)
        }
        if (a == address(0)) revert DeployFailed();
        return abi.encodePacked(a);
    }

    /// @notice Typed helper for tests: deploy `initcode` under `salt` and return the address.
    function deploy(bytes32 salt, bytes memory initcode) external returns (address a) {
        (bool ok, bytes memory ret) = address(this).call(abi.encodePacked(salt, initcode));
        if (!ok || ret.length != 20) revert DeployFailed();
        // forge-lint: disable-next-line(unsafe-typecast)
        a = address(bytes20(ret)); // exactly 20 bytes, checked above
    }

    /// @notice A call made by the deployer itself (proves it is NOT the wiring party).
    function forward(address target, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = target.call(data);
    }
}
