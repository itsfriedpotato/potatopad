// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IArgusTaxProcessor
/// @notice Splits tax income into four buckets and pushes them out. One clone
///         per launch. All amounts are native USDC (18dp).
///
/// @dev Money arrives from two places and ends up in the same buckets either
///      way: from the Portal while the token is on the curve (already native, no
///      swap-back needed) and from the token itself after graduation (proceeds
///      of {IArgusTaxToken-swapBack}).
///
///      Splitting happens at RECEIPT; paying out happens later in {dispatch},
///      which is permissionless. That separation is what lets a failing
///      destination be parked instead of blocking the other three.
interface IArgusTaxProcessor {
    event TaxReceived(address indexed from, uint256 amountNative18, uint256 feeNative18);
    event Dispatched(uint256 creator, uint256 burn, uint256 dividend, uint256 treasury);
    /// @notice A push FAILED and the amount was parked for {claim} instead.
    /// @dev Still means what it always meant: something went wrong at a
    ///      destination. Monitoring should keep treating it as a soft failure.
    event PayoutParked(address indexed to, uint256 amountNative18);

    /// @notice The creator's slice was credited to {claimable} - the normal,
    ///         successful outcome of every dispatch on a claim-based launch.
    /// @dev A SEPARATE EVENT from {PayoutParked}, and the separation is the whole
    ///      point. Both end with money in `claimable`, but one is a fault and the
    ///      other is the happy path, and a monitor cannot tell them apart from
    ///      the state alone. Reusing PayoutParked here would have made every
    ///      healthy dispatch on every new launch raise a payout-failure alert
    ///      forever - which is exactly what the keeper's watcher did with it.
    event CreatorFeeAccrued(address indexed creator, uint256 amountNative18, uint256 totalClaimableNow);

    /// @notice Post-graduation inflow, from the token's `swapBack()`.
    function processTax() external payable;

    /// @notice Pre-graduation inflow, from the Portal, charged in native at
    ///         trade time. (Wired in milestone 3; the entry point exists now so
    ///         the processor never needs a second version.)
    function processBondingCurveTax() external payable;

    /// @notice Push every non-empty bucket to its destination. Anyone may call.
    /// @dev NEVER REVERTS, for any reason. Safe to call blind, on a loop, by a
    ///      keeper that has not read `buckets()` first.
    ///
    ///      Stating only the narrow half of this - "never reverts because a
    ///      destination failed" - is what the docstring used to say, and it
    ///      invites exactly the wrong inference: that it may revert for some
    ///      OTHER reason. It did once, on empty buckets, and that cost three
    ///      agents a round of work when the token began dispatching at the end
    ///      of `swapBack` and empty became the normal state a keeper finds.
    ///
    ///      Two guarantees, both load-bearing for an integrator: a failing
    ///      destination parks and the others still get paid, and an empty call
    ///      is a silent no-op rather than a failed transaction in your history.
    ///
    ///      THE CREATOR IS NOT PAID BY THIS CALL. Their slice is credited to
    ///      `claimable[creatorWallet]` and stays there until somebody calls
    ///      {claim}; every other destination is still pushed. An integrator
    ///      reading a creator's balance after a dispatch and finding it unchanged
    ///      is looking in the wrong place - read `claimable(creatorWallet)`.
    ///
    ///      Older launches PUSH instead, and their processors are immutable, so
    ///      both behaviours exist on chain permanently. Tell them apart by
    ///      reading `claimable(creatorWallet)`: a claim-based launch accrues
    ///      there, a push-based one never does.
    function dispatch() external;

    function buckets()
        external
        view
        returns (uint256 creator, uint256 burn, uint256 dividend, uint256 treasury);

    /// @notice Parked payouts, withdrawable by their owner after a failed push.
    function claimable(address account) external view returns (uint256);
}
