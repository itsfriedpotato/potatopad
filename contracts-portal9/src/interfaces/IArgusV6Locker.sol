// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6Locker - per-launch LP NFT custody, add-only (PRD §4.1, §6.5)
/// @notice Holds the LP position NFT. Add-only from the lane executor's liquidity group; no withdraw, no
///         fee-collection path to anyone (R-LCK-1). Stores the position range at `bindPosition` (R-LCK-2, EXEC-02).
///         The locker itself (never the lane executor) calls the PositionManager for adds, which is what the
///         outside-liquidity gate allows (R-HOOK-12). Phase P1 (§12).
/// @dev Not yet named by the PRD: the add entry the lane executor calls (`increaseLiquidity` on the SAME
///      `positionId`, R-EX-4; Portal 8 named it `increaseFromExecutor`) and the sqrt-bound getters (R-LCK-2) - P1.
///      `bindPosition` parameters are P1's.
interface IArgusV6Locker {
    /// @notice R-LCK-2: one-shot, records `positionId` and its range.
    function bindPosition(uint256 positionId, int24 tickLower_, int24 tickUpper_) external;

    function positionId() external view returns (uint256);
    function tickLower() external view returns (int24);
    function tickUpper() external view returns (int24);
}
