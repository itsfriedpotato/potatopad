// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VenueKind} from "../types/ArgusV6Types.sol";

/// @title IArgusV6LineControl - Safe config for the line (PRD §4.1, §6.7, §7)
/// @notice Pause (R-LC-1), `treasuryBps` (R-LC-2), the DEX-factory list with venue kinds (R-LC-3), the pauser role,
///         and `launchFee` (R-LC-5). Every setter emits an event with old and new values (R-LC-4). Phase P1 (§12).
/// @dev Names the PRD does not give (P1a builder names, listed in PORTAL9_P1A_REPORT.md): every event and error below,
///      `setPauser`, `setLaunchFee`, `addDexFactory`, `pauser`, `MAX_TREASURY_BPS`, `MAX_LAUNCH_FEE`.
interface IArgusV6LineControl {
    // ---------------------------------------------------------------- errors
    /// @notice R-LC-1: `pause()` caller is neither the Safe nor the pauser.
    error NotSafeOrPauser();
    /// @notice R-LC-2: `setTreasuryBps(x)` with x > 7,000.
    error TreasuryBpsAboveMax(uint16 x);
    /// @notice R-LC-5: `setLaunchFee(x)` above the 50 USDC hard cap.
    error LaunchFeeAboveCap(uint256 x);
    /// @notice R-LC-3: the set is add-only; a factory is approved once with one kind.
    error DexFactoryAlreadyAdded(address factory);
    /// @notice Delta D1 (I8d): `correctDexFactoryKind` on a factory that was never added.
    error DexFactoryNotAdded(address factory);
    /// @notice Delta D1 (I8d): a factory's kind can be corrected once; this one already was.
    error DexFactoryAlreadyCorrected(address factory);
    /// @notice Delta D1 (I8d): the correction names the kind the factory already has.
    error DexFactoryKindUnchanged(address factory, VenueKind kind);

    // ---------------------------------------------------------------- events (R-LC-4: old and new values)
    /// @notice R-LC-1. Emitted by every `pause()` / `unpause()`, also when the value does not change, and once by the
    ///         constructor (`false -> true`, `by` = the deployer; Delta D1, I9).
    event LaunchesPausedSet(bool oldPaused, bool newPaused, address indexed by);
    event PauserSet(address indexed oldPauser, address indexed newPauser);
    event TreasuryBpsSet(uint16 oldBps, uint16 newBps);
    event LaunchFeeSet(uint256 oldFee, uint256 newFee);
    /// @notice R-LC-3 (add-only): the old value is always "not listed", because a second add reverts.
    event DexFactoryAdded(address indexed factory, VenueKind kind);
    /// @notice Delta D1 (I8d): the one correction of a listed factory's kind.
    event DexFactoryKindCorrected(address indexed factory, VenueKind oldKind, VenueKind newKind);

    // ---------------------------------------------------------------- R-LC-1
    /// @notice Affects only `Portal.launch` (I-13). Delta D1 (I9): true from construction until the Safe unpauses.
    function launchesPaused() external view returns (bool);
    /// @notice Safe or pauser.
    function pause() external;
    /// @notice Safe only.
    function unpause() external;
    /// @notice The separate key that can only pause launches (§3, §7). May be zero (no pauser).
    function pauser() external view returns (address);
    /// @notice Safe only, instant (§7).
    function setPauser(address newPauser) external;

    // ---------------------------------------------------------------- R-LC-2
    /// @notice Default 3,000; snapshotted per launch.
    function treasuryBps() external view returns (uint16);
    /// @notice Safe-only, instant, 0 <= x <= 7,000, new launches only.
    function setTreasuryBps(uint16 x) external;

    // ---------------------------------------------------------------- R-LC-5
    /// @notice In USDC raw units (6-decimal `0x3600` view), default 0, hard cap 50 USDC, in `termsHash`.
    function launchFee() external view returns (uint256);
    /// @notice Safe-only, instant, 0 <= x <= 50e6, new launches only.
    function setLaunchFee(uint256 x) external;

    // ---------------------------------------------------------------- R-LC-3
    /// @notice Is `factory` on the add-only list, and with which stored venue kind (read by R-TOK-5 `markPool`).
    function dexFactories(address factory) external view returns (bool approved, VenueKind kind);
    /// @notice Safe-only, instant, add-only. Approve by address and store the kind; never probe for it.
    function addDexFactory(address factory, VenueKind kind) external;
    /// @notice Delta D1 (I8d, owner ruling 2026-10-08): Safe-only, instant, ONCE per factory. Replaces the stored
    ///         kind of an added factory with a different one; there is still no remove. A factory listed with the wrong
    ///         kind makes every `markPool` through it revert (its kind fixes the factory lookup), so it can never have
    ///         been used: the "unused" condition holds in the only case this correction exists for. No usage tracking.
    function correctDexFactoryKind(address factory, VenueKind newKind) external;
    /// @notice Delta D1 (I8d): whether `factory`'s kind has been corrected (it cannot be again).
    function dexFactoryCorrected(address factory) external view returns (bool);
}
