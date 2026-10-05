// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6Locker - per-launch LP NFT custody, add-only (PRD §4.1, §6.5)
/// @notice Holds the LP position NFT. Add-only from the lane executor's liquidity group; no withdraw, no
///         fee-collection path to anyone (R-LCK-1). Stores the position range at `bindPosition` (R-LCK-2, EXEC-02).
///         The locker itself (never the lane executor) calls the PositionManager for adds, which is what the
///         outside-liquidity gate allows (R-HOOK-12). Phase P1 (§12).
/// @dev P1b builder names (PORTAL9_P1B_REPORT.md): `increaseLiquidity(liquidity)` (the add the lane executor calls,
///      R-EX-4; Portal 8 named it `increaseFromExecutor`), `sqrtPriceLowerX96` / `sqrtPriceUpperX96` (R-LCK-2),
///      `laneExecutor`, `currency0`, `currency1`, `hook`.
interface IArgusV6Locker {
    /// @notice R-LCK-2: one-shot, records `positionId` and its range.
    function bindPosition(uint256 positionId, int24 tickLower_, int24 tickUpper_) external;

    function positionId() external view returns (uint256);
    function tickLower() external view returns (int24);
    function tickUpper() external view returns (int24);
    /// @notice R-LCK-2: the range's sqrt prices (Q64.96).
    function sqrtPriceLowerX96() external view returns (uint160);
    function sqrtPriceUpperX96() external view returns (uint160);

    /// @notice R-LCK-1 / R-EX-4: lane executor only; adds `liquidity` to the SAME position from the legs already
    ///         transferred here; returns the measured growth and what was spent (the principal); the residue goes back
    ///         to the caller. v2.24: any fee the position accrued (a credit) is taken first and also handed to the
    ///         caller, so the add never reverts `DeltaNotNegative` and the locker keeps nothing.
    function increaseLiquidity(uint128 liquidity) external returns (uint128 added, uint256 used0, uint256 used1);
}
