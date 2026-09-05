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

    /// @notice Full-gas pull for one holder. Permissionless: the caller pays the
    ///         gas, `user` receives the dividends.
    /// @dev Listed here because the four functions above are ALL stipend-capped,
    ///      and an integrator reading only those concludes that a contract holder
    ///      whose `receive()` costs more than 30k can never be paid. It can: this
    ///      is the path that pays it, and it is the reason the cap on the others
    ///      is safe to keep. Reverts rather than parking, so a caller who asked
    ///      for one payout is told when it failed.
    function claim(address user) external returns (uint256 amountNative18);

    /// @notice Send YOUR OWN settled dividends to an address you nominate.
    /// @dev Callable only by the holder the dividends belong to, and it moves
    ///      only value already settled to that holder - it cannot redirect anyone
    ///      else's, and it cannot change where future dividends accrue. The exit
    ///      for a holder that can SIGN but cannot RECEIVE, which on Arc means one
    ///      caught by the node-level blocklist on native transfers. Repeatable,
    ///      not a one-time reassignment.
    function claimTo(address destination) external returns (uint256 amountNative18);

    /// @notice Release a banked deposit to the current shareholders without
    ///         waiting for another deposit to arrive.
    /// @dev A deposit that lands with nobody eligible is BANKED, and the bank is
    ///      released only once enough of the supply is in eligible hands or the
    ///      hold window has lapsed. Both of those used to be evaluated solely on
    ///      the arrival of a further deposit, which made the bank conditionally
    ///      unreachable. Permissionless, pays the caller nothing beyond its own
    ///      pro-rata share, and reverts when there is nothing banked, nobody
    ///      eligible, or the release conditions are not yet met.
    function flushBank() external returns (uint256 releasedNative18);

    /// @notice Recover dividends owed to a CONTRACT that can neither receive
    ///         native nor call anything - a secondary pool, an escrow, a
    ///         receiverless vault.
    /// @dev Two-phase and permissionless. Each call attempts a full-gas payout to
    ///      `user`: if that succeeds the holder is simply paid and nothing is
    ///      reclaimed. Only a holder that fails that attempt TWICE, a grace window
    ///      apart, has its settled dividends folded back into the accumulator for
    ///      the remaining shareholders and is removed from the denominator so it
    ///      cannot strand more. Never callable against an EOA - an EOA can sign
    ///      {claimTo} - and it moves nothing to the caller.
    function reclaimStranded(address user)
        external
        returns (uint256 paidNative18, uint256 redistributedNative18);

    function totalShares() external view returns (uint256);

    function shareOf(address user) external view returns (uint256);

    function isExcluded(address account) external view returns (bool);
}
