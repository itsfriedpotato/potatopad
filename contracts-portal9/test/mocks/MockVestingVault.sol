// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title MockVestingVault - stand-in for the dev-supply vesting vault's wiring slot (lane removal, 2026-10-10)
/// @notice It only has to exist. The Portal wires it in `PortalWiring.lockVault` (slot 7, renamed `vestingVault` with
///         the vault commit), excludes it from dividends (§5 step 6), binds it as the token's `vault` and reserves it
///         (R-POR-8). Nothing calls it: there is no lock lane, so the lane executor never touches a vault. The real
///         `ArgusV6VestingVault` replaces it in the integration and full-line fixtures with the vault commit
///         (docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md §F.2 V3). It replaces `MockLockVault` and the deleted
///         `IArgusLockVault` placeholder.
contract MockVestingVault {}
