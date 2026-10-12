// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title MockVestingVault - stand-in for the dev-supply vesting vault's wiring slot (lane removal, 2026-10-10)
/// @notice It only has to exist where no launch locks: a stand-in with code for wiring slot 7
///         (`PortalWiring.vestingVault`), excluded from dividends (§5 step 6), bound as the token's `vault` and reserved
///         (R-POR-8). A dev lock (`LaunchParams.devLock`) needs the REAL `ArgusV6VestingVault`, which the p1d,
///         integration and full-line fixtures use (docs/portal9/VAULT_AND_LANE_REMOVAL_DESIGN.md §F.2 V2/V3). It
///         replaced `MockLockVault` and the deleted `IArgusLockVault` placeholder.
contract MockVestingVault {}
