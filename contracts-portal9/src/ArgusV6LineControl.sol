// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6LineControl} from "./interfaces/IArgusV6LineControl.sol";
import {VenueKind} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @title ArgusV6LineControl - Safe config for the line (PRD §6.7, §7)
/// @notice Everything here applies to NEW launches only: the Portal snapshots `treasuryBps` and `launchFee` into each
///         launch (R-POR-1, R-POR-4), and the pause affects only `Portal.launch` (R-LC-1, I-13). The DEX-factory list
///         is the one exception that reaches existing launches (dividend classification via `markPool`, R-TOK-5).
contract ArgusV6LineControl is IArgusV6LineControl, ArgusV6SafeOwned {
    /// @notice R-LC-2 upper bound.
    uint16 public constant MAX_TREASURY_BPS = 7_000;
    /// @notice R-LC-5 hard cap: 50 USDC in 6-decimal raw units.
    uint256 public constant MAX_LAUNCH_FEE = 50e6;

    struct DexFactory {
        bool approved;
        VenueKind kind;
    }

    bool public launchesPaused;
    address public pauser;
    uint16 public treasuryBps = 3_000; // R-LC-2 default
    uint256 public launchFee; // R-LC-5 default 0
    mapping(address factory => DexFactory) internal _dexFactories;

    constructor(address safe_, address pauser_) ArgusV6SafeOwned(safe_) {
        pauser = pauser_;
        emit PauserSet(address(0), pauser_);
        emit TreasuryBpsSet(0, 3_000);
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
        _dexFactories[factory] = DexFactory({approved: true, kind: kind});
        emit DexFactoryAdded(factory, kind);
    }
}
