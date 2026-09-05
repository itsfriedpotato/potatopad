// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TaxConfig} from "../types/ArgusTypes.sol";

/// @title IArgusTaxToken
/// @notice A launch token whose trades are taxed, on a Uniswap v3 pool.
interface IArgusTaxToken {
    event SwappedBack(uint256 soldTokens, uint256 proceedsNative18, address indexed caller, uint256 bounty);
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
    function swapBack() external returns (uint256 proceedsNative18);

    /// @notice Tokens currently waiting to be swapped back.
    function accumulatedTax() external view returns (uint256);

    /// @notice The amount of accumulated tax, in TOKENS, that triggers a
    ///         swap-back right now.
    ///
    /// @dev DERIVED FROM THE POOL PRICE, not stored. The real rule is a quote
    ///      value - swapBack once the pot is worth
    ///      {ArgusConstants-MIN_SWAPBACK_VALUE_USDC6} - and this converts that
    ///      into tokens at the current price, floored by the token sanity floor.
    ///
    ///      Two consequences for anything reading it:
    ///
    ///      1. It MOVES EVERY BLOCK, because the price does. Comparing
    ///         `accumulatedTax()` against a fresh read is correct; caching it is
    ///         not. It used to be a storage slot, so a bot that cached it was
    ///         previously fine and now is not.
    ///      2. It returns `type(uint256).max` when no pool is registered, rather
    ///         than reverting, so batch readers do not blow up on a token that
    ///         has not graduated.
    function swapBackThreshold() external view returns (uint256);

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
