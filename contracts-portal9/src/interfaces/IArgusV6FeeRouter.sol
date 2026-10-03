// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {RouterLeg} from "../types/ArgusV6Types.sol";

/// @title IArgusV6FeeRouter - the line-wide 80/20 fee router (PRD §4.1, §6.12)
/// @notice Everywhere the PRD says "treasury", the destination is this router (§3). Receives 6909 claims, ERC-20
///         and native USDC; on Arc native USDC and the `0x3600` ERC-20 are one balance, accounted only through
///         `0x3600` (R-FR-1). Baskets are redeemed into constituents before the split (R-BSK-6). Phase P1 (§12).
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0: the R-FR-4 events (redeem, distribute,
///      withdraw, config change) - P1. `distribute(native)` is a "no-op alias" (R-FR-1); how native is addressed in
///      `distribute(token)` is P1's.
interface IArgusV6FeeRouter {
    /// @notice Permissionless: burns the held 6909 of `quote` into ERC-20 (R-FR-2).
    function redeem(address quote) external;

    /// @notice Permissionless: splits the whole unallocated balance by `buybackBps` into two per-leg ledgers (R-FR-2).
    function distribute(address token) external;

    /// @notice Permissionless: pays that leg's wallet; legs independent (R-FR-2, I-5).
    function withdraw(RouterLeg leg, address token) external;

    /// @notice Sub-1e12 native dust into the same split (R-FR-1).
    function sweepNativeDust() external;

    /// @notice Safe-only, instant (R-FR-3). Initial buyback = the existing ARGUS dev wallet; team = a new treasury.
    function setWallets(address buyback, address team) external;

    /// @notice Safe-only, instant; default 8,000; bounds 0-10,000 or narrower (R-FR-3, X1, §0 item 10).
    function setBuybackBps(uint16 x) external;

    function buybackBps() external view returns (uint16);

    /// @notice R-FR-4.
    function pending(RouterLeg leg, address token) external view returns (uint256);
}
