// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IArgusDividendTracker
/// @notice Pro-rata native-USDC dividends with no staking and no opt-in: holding
///         is enough. One clone per launch.
///
/// @dev Accounting is an accumulated-per-share checkpoint (`accPerShareX128`), so
///      every operation is O(1) and there is no holder loop to run out of gas and
///      no cap on holder count. You earn only for deposits that land while you
///      hold - buying immediately before a deposit earns nothing, so the obvious
///      snipe has no target.
///
///      Two invariants that are easy to get wrong and silent when you do:
///
///      1. {setShare} MUST settle against the tracker's OWN stored share for the
///         user, never against the `balance` argument. Settling against the new
///         balance retroactively reprices the window that just closed.
///      2. A payout that fails MUST credit back to pending and MUST NOT revert.
///         On Arc this is mandatory rather than defensive: the chain enforces a
///         blocklist at runtime, so a native send to a blocklisted holder reverts
///         inside the EVM and would otherwise brick an entire batch.
interface IArgusDividendTracker {
    event ShareUpdated(address indexed user, uint256 oldShare, uint256 newShare);
    event Deposited(uint256 amountNative18, uint256 accPerShareX128);
    event Claimed(address indexed user, address indexed caller, uint256 amountNative18);
    event ClaimFailed(address indexed user, uint256 amountNative18);

    /// @notice Called by the token on both sides of every transfer.
    /// @dev MUST tolerate being called inside a Uniswap swap. If this reverts,
    ///      every trade reverts and the token is a honeypot - so the token side
    ///      gas-caps and try/catches it, and this side must not assume it will.
    function setShare(address user, uint256 balance) external;

    /// @notice Fund the pool of claimable dividends. Native USDC (18dp).
    /// @dev When totalShares == 0 the deposit is HELD, not distributed: the
    ///      checkpoint must not advance, or the value is silently burnt instead
    ///      of banked for whoever holds next.
    function deposit() external payable;

    function withdrawableDividendOf(address user) external view returns (uint256 amountNative18);

    function withdrawDividends() external returns (uint256 amountNative18);

    /// @notice Claim on someone else's behalf. Caller pays gas, holder gets paid.
    /// @dev This is the entire mechanism behind "rewards are automatic" - and it
    ///      is permissionless, so if our bot dies anyone can keep paying holders.
    function withdrawDividendsFor(address user) external returns (uint256 amountNative18);

    /// @notice Batch form of {withdrawDividendsFor}. Bounded loop; skips zeros.
    function distributeDividend(address[] calldata users)
        external
        returns (uint256 paidNative18, uint256 skipped);

    function totalShares() external view returns (uint256);

    function shareOf(address user) external view returns (uint256);

    function isExcluded(address account) external view returns (bool);
}
