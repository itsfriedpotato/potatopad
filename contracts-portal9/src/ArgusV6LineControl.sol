// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6LineControl} from "./interfaces/IArgusV6LineControl.sol";
import {VenueKind} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @title ArgusV6LineControl - Safe config for the line (PRD §6.7, §7)
/// @notice Everything here applies to NEW launches only: the Portal snapshots `treasuryBps` and `launchFee` into each
///         launch (R-POR-1, R-POR-4), and the pause affects only `Portal.launch` (R-LC-1, I-13). The DEX-factory list
///         is the one exception that reaches existing launches (dividend classification via `markPool`, R-TOK-5); a
///         listed factory's kind can be corrected once by the Safe (Delta D1, I8d).
contract ArgusV6LineControl is IArgusV6LineControl, ArgusV6SafeOwned {
    /// @notice R-LC-2 upper bound.
    uint16 public constant MAX_TREASURY_BPS = 7_000;
    /// @notice R-LC-5 hard cap: 50 USDC in 6-decimal raw units.
    uint256 public constant MAX_LAUNCH_FEE = 50e6;

    struct DexFactory {
        bool approved;
        VenueKind kind;
        bool corrected; // Delta D1 (I8d): the one kind correction is spent
    }

    bool public launchesPaused;
    address public pauser;
    uint16 public treasuryBps = 3_000; // R-LC-2 default
    uint256 public launchFee; // R-LC-5 default 0
    mapping(address factory => DexFactory) internal _dexFactories;

    /// @dev Delta D1 (I9): launches start PAUSED; only the Safe's `unpause` opens them. Every initial value is emitted
    ///      as old -> new from the zero default, as the setters do (R-LC-4); `by` is the deploying address.
    constructor(address safe_, address pauser_) ArgusV6SafeOwned(safe_) {
        pauser = pauser_;
        launchesPaused = true;
        emit PauserSet(address(0), pauser_);
        emit TreasuryBpsSet(0, 3_000);
        emit LaunchesPausedSet(false, true, msg.sender);
    }

    // ---------------------------------------------------------------- R-LC-1
    function pause() external {
        if (msg.sender != safe && msg.sender != pauser) revert NotSafeOrPauser();
        emit LaunchesPausedSet(launchesPaused, true, msg.sender);
        launchesPaused = true;
    }

    function unpause() external onlySafe {
        emit LaunchesPausedSet(launchesPaused, false, msg.sender);
        launchesPaused = false;
    }

    function setPauser(address newPauser) external onlySafe {
        emit PauserSet(pauser, newPauser);
        pauser = newPauser;
    }

    // ---------------------------------------------------------------- R-LC-2
    function setTreasuryBps(uint16 x) external onlySafe {
        if (x > MAX_TREASURY_BPS) revert TreasuryBpsAboveMax(x);
        emit TreasuryBpsSet(treasuryBps, x);
        treasuryBps = x;
    }

    // ---------------------------------------------------------------- R-LC-5
    function setLaunchFee(uint256 x) external onlySafe {
        if (x > MAX_LAUNCH_FEE) revert LaunchFeeAboveCap(x);
        emit LaunchFeeSet(launchFee, x);
        launchFee = x;
    }

    // ---------------------------------------------------------------- R-LC-3
    function dexFactories(address factory) external view returns (bool approved, VenueKind kind) {
        DexFactory memory f = _dexFactories[factory];
        return (f.approved, f.kind);
    }

    function addDexFactory(address factory, VenueKind kind) external onlySafe {
        if (factory == address(0)) revert ZeroAddress();
        if (_dexFactories[factory].approved) revert DexFactoryAlreadyAdded(factory);
        _dexFactories[factory] = DexFactory({approved: true, kind: kind, corrected: false});
        emit DexFactoryAdded(factory, kind);
    }

    /// @notice Delta D1 (I8d): one correction of a listed factory's kind (see the interface).
    function correctDexFactoryKind(address factory, VenueKind newKind) external onlySafe {
        DexFactory storage f = _dexFactories[factory];
        if (!f.approved) revert DexFactoryNotAdded(factory);
        if (f.corrected) revert DexFactoryAlreadyCorrected(factory);
        VenueKind old = f.kind;
        if (newKind == old) revert DexFactoryKindUnchanged(factory, newKind);
        f.kind = newKind;
        f.corrected = true;
        emit DexFactoryKindCorrected(factory, old, newKind);
    }

    function dexFactoryCorrected(address factory) external view returns (bool) {
        return _dexFactories[factory].corrected;
    }
}
