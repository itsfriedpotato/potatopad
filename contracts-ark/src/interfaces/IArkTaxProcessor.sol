// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IArkTaxProcessor
/// @notice Splits tax income into four buckets and pushes them out. One clone
///         per launch. All amounts are native USDC (18dp).
///
/// @dev Money arrives from two places and ends up in the same buckets either
///      way: from the Portal while the token is on the curve (already native, no
///      liquidation needed) and from the token itself after graduation (proceeds
///      of {IArkTaxToken-liquidate}).
///
///      Splitting happens at RECEIPT; paying out happens later in {dispatch},
///      which is permissionless. That separation is what lets a failing
///      destination be parked instead of blocking the other three.
interface IArkTaxProcessor {
    event TaxReceived(address indexed from, uint256 amountNative18, uint256 feeNative18);
    event Dispatched(uint256 creator, uint256 burn, uint256 dividend, uint256 treasury);
    event PayoutParked(address indexed to, uint256 amountNative18);

    /// @notice Post-graduation inflow, from the token's `liquidate()`.
    function processTax() external payable;

    /// @notice Pre-graduation inflow, from the Portal, charged in native at
    ///         trade time. (Wired in milestone 3; the entry point exists now so
    ///         the processor never needs a second version.)
    function processBondingCurveTax() external payable;

    /// @notice Push every non-empty bucket to its destination. Anyone may call.
    /// @dev Must never revert because one destination failed - park and carry on.
    function dispatch() external;

    function buckets()
        external
        view
        returns (uint256 creator, uint256 burn, uint256 dividend, uint256 treasury);

    /// @notice Parked payouts, withdrawable by their owner after a failed push.
    function claimable(address account) external view returns (uint256);
}
