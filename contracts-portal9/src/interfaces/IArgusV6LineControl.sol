// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VenueKind} from "../types/ArgusV6Types.sol";

/// @title IArgusV6LineControl - Safe config for the line (PRD §4.1, §6.7, §7)
/// @notice Pause (R-LC-1), `treasuryBps` (R-LC-2), the DEX-factory list with venue kinds (R-LC-3), the pauser role,
///         and `launchFee` (R-LC-5). Every setter emits an event with old and new values (R-LC-4). Phase P1 (§12).
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P1 names them):
///      - the launch-fee setter (R-LC-5) and the pauser-key setter (§7);
///      - the add-only `(factory, venueKind)` adder (R-LC-3);
///      - the R-LC-4 setter events (pause/unpause, treasuryBps, launchFee, pauser, DEX factory added).
interface IArgusV6LineControl {
    /// @notice R-LC-1: affects only `Portal.launch` (I-13).
    function launchesPaused() external view returns (bool);

    /// @notice R-LC-1: Safe or pauser.
    function pause() external;

    /// @notice R-LC-1: Safe only.
    function unpause() external;

    /// @notice R-LC-2: default 3,000; snapshotted per launch.
    function treasuryBps() external view returns (uint16);

    /// @notice R-LC-2: Safe-only, instant, 0 <= x <= 7,000, new launches only.
    function setTreasuryBps(uint16 x) external;

    /// @notice R-LC-5: in USDC (6-decimal `0x3600` view), default 0, hard cap 50 USDC in the contract, in `termsHash`.
    function launchFee() external view returns (uint256);

    /// @notice R-LC-3 / R-TOK-5: is `factory` on the add-only list, and with which stored venue kind.
    /// @dev The PRD names the set `dexFactories`; this getter shape is a P0 choice.
    function dexFactories(address factory) external view returns (bool approved, VenueKind kind);
}
