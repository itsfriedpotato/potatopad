// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title Portal 9 factories: TokenFactory, PartsFactory, HookFactory (PRD §4.1, §6.6)
/// @notice Three interfaces in one file because they share one requirement block (§6.6). Phase P1 (§12).
///         - Every `deploy*` is callable only by the Portal; each factory's Portal is set once by a deployer-only
///           one-shot setter, then locked (R-FAC-1, PORTAL-05, GOV-08).
///         - Every CREATE2 target folds in `portal` and the creator (R-FAC-2); a target that already has code is
///           refused (PORTAL-11).
///         - The init-code hashes the off-chain miners need are exposed (R-FAC-3).
/// @dev `deploy*` names are carried from the Portal 8 baseline (ArgusV5PartsFactory.deployToken / deployEscrow /
///      deployLocker, ArgusV5HookFactory.deployHook); their PARAMETERS are a P0 choice because the PRD does not give
///      them. Not yet named by the PRD (P1 names them): the one-shot `setPortal`-style setter and its event
///      (R-FAC-1), the R-FAC-3 init-code-hash getters.

/// @notice CREATE2 token deploy, Portal-only. Split out of PartsFactory (PORTAL-12).
interface IArgusV6TokenFactory {
    /// @notice R-POR-11 cross-check reads it.
    function portal() external view returns (address);

    /// @notice Salt `keccak(portal, creator, tokenSalt)` (R-FAC-2, §5 step 4). The token constructor takes
    ///         (name, symbol) only (R-TOK-1). 1,000,000,000e18 minted to the Portal.
    function deployToken(address creator, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        returns (address token);
}

/// @notice CREATE2 escrow + locker, Portal-only.
interface IArgusV6PartsFactory {
    /// @notice R-POR-11 cross-check reads it.
    function portal() external view returns (address);

    /// @notice R-POR-11 example: `partsFactory.laneExecutor() == laneExecutor`.
    function laneExecutor() external view returns (address);

    /// @notice Escrow salt `keccak(portal, creator, partsSalt)` (R-FAC-2).
    function deployEscrow(address creator, bytes32 partsSalt) external returns (address escrow);

    /// @notice Locker salt `keccak(portal, creator, partsSalt, "locker")` (R-FAC-2).
    function deployLocker(address creator, bytes32 partsSalt) external returns (address locker);
}

/// @notice CREATE2 hook, Portal-only. The mined `hookSalt` must yield permission bits 0x28CC (R-HOOK-1); the init
///         code embeds the Portal, the predicted escrow, the predicted locker and the PositionManager (R-FAC-2,
///         R-HOOK-12), so it is fixed before mining starts.
interface IArgusV6HookFactory {
    /// @notice R-POR-11 cross-check reads it.
    function portal() external view returns (address);

    /// @dev Constructor arguments beyond the four R-FAC-2 immutables are a P1 decision, passed as `initArgs`.
    function deployHook(bytes32 hookSalt, bytes calldata initArgs) external returns (address hook);
}
