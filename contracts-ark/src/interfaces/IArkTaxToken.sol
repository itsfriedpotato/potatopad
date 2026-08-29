// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TaxConfig} from "../types/ArkTypes.sol";

/// @title IArkTaxToken
/// @notice A launch token whose trades are taxed, on a Uniswap v3 pool.
interface IArkTaxToken {
    event Liquidated(uint256 soldTokens, uint256 proceedsNative18, address indexed caller, uint256 bounty);
    event ThresholdAdjusted(uint256 oldThreshold, uint256 newThreshold, bool raised);
    event TaxesReduced(uint16 buyTaxBps, uint16 sellTaxBps);
    event MainPoolSet(address indexed pool);

    /// @notice Swap the accumulated tax tokens for native USDC and forward them
    ///         to the processor, minus a caller bounty.
    ///
    /// @dev Deliberately a SEPARATE TRANSACTION, never reachable from
    ///      `_transfer`. On a v3 pool a taxed transfer runs *inside*
    ///      `pool.swap()` while the pool's reentrancy lock is held, so any
    ///      attempt to swap through that same pool from a transfer hook reverts.
    ///      This is the single hardest constraint in the design.
    ///
    ///      Sells ONLY the tax accumulator held at `balanceOf(address(this))`.
    ///      The graduation LP position is locked in the locker and is never
    ///      touched by anything here.
    function liquidate() external returns (uint256 proceedsNative18);

    /// @notice Tokens currently waiting to be liquidated.
    function accumulatedTax() external view returns (uint256);

    /// @notice The amount of accumulated tax that triggers a liquidation. Moves
    ///         1% per liquidation, up in weak markets and down in strong ones.
    function liquidationThreshold() external view returns (uint256);

    /// @notice Down-only. Reverts if either argument exceeds the current value.
    function reduceTaxes(uint16 newBuyBps, uint16 newSellBps) external;

    /// @notice Burn ownership. There is no other owner function besides
    ///         {reduceTaxes}: no pause, no blacklist, no mint, no wallet change.
    function renounce() external;

    function config() external view returns (TaxConfig memory);

    /// @notice Effective rates right now: both read 0 once the tax has expired.
    function currentTaxes() external view returns (uint16 buyTaxBps, uint16 sellTaxBps);

    function mainPool() external view returns (address);

    function taxProcessor() external view returns (address);

    function dividendTracker() external view returns (address);
}
