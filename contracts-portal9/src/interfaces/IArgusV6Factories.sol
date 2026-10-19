// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TaxHookConfig} from "../types/ArgusV6Types.sol";

/// @title Portal 9 factories: TokenFactory, PartsFactory, HookFactory (PRD §4.1, §6.6)
/// @notice Three interfaces in one file because they share one requirement block (§6.6). Phase P1 (§12).
///         - Every `deploy*` is callable only by the Portal; each factory's Portal is set once by a deployer-only
///           one-shot setter, then locked (R-FAC-1, PORTAL-05, GOV-08, §10 step 2).
///         - Every CREATE2 target folds in `portal` and the launcher (R-FAC-2): the address key, i.e. the caller of the
///           Portal's `launch` or the signer of `launchWithPermit`, never the payout wallet or the creator of record
///           (AF-120); a target that already has code is refused (PORTAL-11).
///         - The init-code hashes the off-chain miners need are exposed (R-FAC-3).
/// @dev `deploy*` names are carried from the Portal 8 baseline (ArgusV5PartsFactory.deployToken / deployEscrow /
///      deployLocker, ArgusV5HookFactory.deployHook). P1d names (PORTAL9_P1D1_REPORT.md "new names"): the shared
///      wiring surface below (`deployer`, `setPortal`, `PortalSet`, `NotDeployer`, `PortalAlreadySet`, `NotPortal`,
///      `TargetHasCode`), the R-FAC-3 getters `tokenInitCodeHash`, `escrowInitCodeHash`, `lockerInitCodeHash`,
///      `hookInitCodeHash`, the predict views, and `deployHook`'s typed `TaxHookConfig` parameter (P0 had `bytes`).

/// @notice The wiring every factory shares (R-FAC-1, §10 step 2).
interface IArgusV6FactoryWiring {
    /// @notice §10 step 2: the Portal was set, once.
    event PortalSet(address indexed portal);

    error NotDeployer();
    error PortalAlreadySet();
    error NotPortal();
    error ZeroAddress();
    /// @notice PORTAL-11: the CREATE2 target already has code.
    error TargetHasCode(address target);

    /// @notice The only address that may call `setPortal`, once (an explicit constructor argument: deploys go through the
    ///         canonical CREATE2 deployer, §10 step 2, so `msg.sender` at construction is not the deploy key).
    function deployer() external view returns (address);

    /// @notice R-POR-11 cross-check reads it.
    function portal() external view returns (address);

    /// @notice R-FAC-1: deployer-only, once, then locked.
    function setPortal(address portal_) external;
}

/// @notice CREATE2 token deploy, Portal-only. Split out of PartsFactory (PORTAL-12).
interface IArgusV6TokenFactory is IArgusV6FactoryWiring {
    /// @notice Salt `keccak256(abi.encode(portal, launcher, tokenSalt))` (R-FAC-2, §5 step 4). The token constructor
    ///         takes (name, symbol) only (R-TOK-1). 1,000,000,000e18 minted to the Portal.
    function deployToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        returns (address token);

    /// @notice R-FAC-3: `keccak256(creationCode ++ abi.encode(name, symbol))`, for the vanity miner.
    function tokenInitCodeHash(string calldata name, string calldata symbol) external view returns (bytes32);

    /// @notice R-POR-10 / R-FAC-2: where `deployToken` would put this token. `launcher` is the address key (AF-120).
    function predictToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        view
        returns (address);
}

/// @notice CREATE2 escrow + locker, Portal-only.
interface IArgusV6PartsFactory is IArgusV6FactoryWiring {
    /// @notice R-POR-11 example: `partsFactory.laneExecutor() == laneExecutor`.
    function laneExecutor() external view returns (address);

    /// @notice The escrow's PoolManager (constructor argument of every escrow).
    function poolManager() external view returns (address);

    /// @notice The locker's PositionManager (constructor argument of every locker).
    function positionManager() external view returns (address);

    /// @notice Escrow salt `keccak256(abi.encode(portal, launcher, partsSalt))` (R-FAC-2).
    function deployEscrow(address launcher, bytes32 partsSalt) external returns (address escrow);

    /// @notice Locker salt `keccak256(abi.encode(portal, launcher, partsSalt, "locker"))` (R-FAC-2).
    function deployLocker(address launcher, bytes32 partsSalt) external returns (address locker);

    /// @notice R-FAC-3. Requires the Portal (it is the escrow's constructor argument).
    function escrowInitCodeHash() external view returns (bytes32);

    /// @notice R-FAC-3 (the locker's address is in the hook's init code, R-FAC-2). Requires the Portal.
    function lockerInitCodeHash() external view returns (bytes32);

    /// @notice R-POR-10 / R-FAC-2. `launcher` is the address key (AF-120).
    function predictEscrow(address launcher, bytes32 partsSalt) external view returns (address);

    /// @notice R-FAC-2. `launcher` is the address key (AF-120).
    function predictLocker(address launcher, bytes32 partsSalt) external view returns (address);
}

/// @notice CREATE2 hook, Portal-only. The mined `hookSalt` must yield permission bits 0x28EC (R-HOOK-1, v2.24:
///         BEFORE_DONATE added, IA1-001); the init code embeds the Portal, the predicted escrow, the predicted locker
///         and the PositionManager (R-FAC-2, R-HOOK-12), so it is fixed before mining starts. The salt is the mined
///         `hookSalt` itself: the launcher is folded in through the predicted escrow and locker in the init code.
interface IArgusV6HookFactory is IArgusV6FactoryWiring {
    /// @notice CREATE2 of `ArgusV6TaxHook(c)` with salt `hookSalt`.
    function deployHook(bytes32 hookSalt, TaxHookConfig calldata c) external returns (address hook);

    /// @notice R-FAC-3: `keccak256(creationCode ++ abi.encode(c))`, for the salt miner.
    function hookInitCodeHash(TaxHookConfig calldata c) external view returns (bytes32);

    /// @notice Where `deployHook(hookSalt, c)` would put the hook.
    function predictHook(bytes32 hookSalt, TaxHookConfig calldata c) external view returns (address);
}
