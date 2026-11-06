// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title ArgusV6SafeOwned - the new Portal 9 admin Safe as an immutable role (PRD §7)
/// @notice §7: Portal 9 roles belong to a new Safe. The Safe address is fixed at deploy: no transfer, no renounce.
///         Rotating owners or the threshold happens inside the Safe itself.
abstract contract ArgusV6SafeOwned {
    /// @notice The caller is not the Safe.
    error NotSafe();
    /// @notice A required address argument is zero.
    error ZeroAddress();

    /// @notice The Portal 9 admin Safe (§7).
    address public immutable safe;

    constructor(address safe_) {
        if (safe_ == address(0)) revert ZeroAddress();
        safe = safe_;
    }

    modifier onlySafe() {
        if (msg.sender != safe) revert NotSafe();
        _;
    }
}
