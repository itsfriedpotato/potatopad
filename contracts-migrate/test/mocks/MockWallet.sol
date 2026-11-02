// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice A smart-contract holder (or a mock Safe). Proves there is no tx.origin or EOA check.
contract MockWallet {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory result) = target.call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(result, 0x20), mload(result))
            }
        }
        return result;
    }
}
