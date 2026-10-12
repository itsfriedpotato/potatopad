// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6VestingVault - the dev-supply vesting vault (VAULT_AND_LANE_REMOVAL_DESIGN.md §C)
/// @notice One immutable singleton. No owner, admin, proxy, initializer, `delegatecall`, `selfdestruct` or
///         `receive()`. It holds any ERC-20 under per-lock vesting schedules; each lock pays only its FIXED
///         beneficiary (owner decision 3: set at lock time, forever; no transfer, no redirect, no admin override).
///         The Portal's launch-time dev lock is one user of it; anyone can lock any ERC-20 under the same rules
///         (decision 4). The only privileged address is `sweeper` (the Portal 9 Safe), whose only power is the
///         surplus ABOVE `lockedTotal` (§C.11).
interface IArgusV6VestingVault {
    // ---------------------------------------------------------------- types (§C.1: three storage slots per lock)
    /// @notice One shape covers both schedule types (§C.1):
    ///         - type (a), all at once: `count = 1`, `interval = 0`, `firstUnlock` = the unlock time;
    ///         - type (b), equal tranches: `count = N >= 2`, `interval = I`, `firstUnlock` = lock time + cliff + I.
    struct Lock {
        // slot 0
        address token;
        uint64 firstUnlock; // absolute time of the first tranche (type a: the unlock time)
        uint32 interval; // seconds between tranches; 0 when count == 1
        // slot 1
        address beneficiary; // fixed at lock time, forever; non-zero for every existing id
        uint64 lockedAt;
        uint16 count; // tranches: 1 = type (a); 2..MAX_COUNT = type (b)
        // slot 2
        uint128 amount; // the measured delta credited at lock time
        uint128 released; // paid to the beneficiary so far
    }

    // ---------------------------------------------------------------- events (§C.9)
    // Deliberately DIFFERENT topic0s from Portal 8's `ArgusV5LockVault.Locked(address,address,uint256,uint256)` and
    // from the removed executor's `Locked(address,uint256,uint256,address)`: an indexer keyed on topic0 can never mix
    // a vesting lock with a permanent sink.
    /// @param depositor who paid the tokens in (the Portal for a launch-time dev lock); it has no power over the lock.
    /// @param amount the balance increase actually observed (the measured delta, §C.6).
    event Locked(
        uint256 indexed id,
        address indexed token,
        address indexed beneficiary,
        address depositor,
        uint256 amount,
        uint64 firstUnlock,
        uint32 interval,
        uint16 count
    );
    event Released(
        uint256 indexed id, address indexed token, address indexed beneficiary, uint256 amount, uint256 releasedTotal
    );
    /// @param lockedTotal the token's `lockedTotal` at the sweep, unchanged by it.
    event SurplusSwept(address indexed token, address indexed to, uint256 amount, uint256 lockedTotal);

    // ---------------------------------------------------------------- errors
    error ZeroAddress();
    error ZeroAmount();
    /// @notice `beneficiary == address(this)` would strand the tokens as surplus (§C.2).
    error BeneficiaryIsVault();
    // The schedule limits (§C.5), checked by `checkSchedule`.
    error CountOutOfRange(uint256 count); // 0 or > MAX_COUNT
    error IntervalOutOfRange(uint256 interval); // count == 1 <=> interval == 0; type (b): [MIN_INTERVAL, MAX_INTERVAL]
    error FirstUnlockTooSoon(uint256 firstUnlockAfter, uint256 min); // < MIN_FIRST_UNLOCK
    error EndTooSoon(uint256 end, uint256 min); // last tranche < MIN_END from lock time
    error EndTooFar(uint256 end, uint256 max); // last tranche > MAX_END from lock time
    // The measured delta (§C.6).
    error NothingReceived();
    error AmountBelowCount(uint256 received, uint256 count); // each tranche must be >= 1 unit (§C.5)
    error AmountTooLarge(uint256 received); // above uint128
    /// @notice `release(id)` with nothing vested and unpaid (`releaseMany` skips instead).
    error NothingToRelease(uint256 id);
    /// @notice The re-read after a transfer (§C.6): the balance fell below `lockedTotal`; the transfer reverts whole.
    error BalanceBelowLocked(uint256 balance, uint256 lockedTotal);
    error NotSweeper(address caller);
    error ExceedsSweepable(uint256 requested, uint256 available);

    // ---------------------------------------------------------------- entry points (§C.2)
    /// @notice Permissionless. Pulls `amount` of `token` from msg.sender (approve first) and credits the MEASURED
    ///         delta (§C.6). `beneficiary == address(0)` means msg.sender; `== address(this)` is refused. The schedule
    ///         is RELATIVE to `block.timestamp` (§C.2); the event records the absolute `firstUnlock`.
    function lock(address token, uint256 amount, address beneficiary, uint32 firstUnlockAfter, uint32 interval, uint16 count)
        external
        returns (uint256 id);

    /// @notice Permissionless (§C.3). Pays everything vested and unpaid on `id` to ITS beneficiary - the caller
    ///         chooses only WHEN, never where. Reverts `NothingToRelease` when 0.
    function release(uint256 id) external returns (uint256 amount);

    /// @notice Permissionless batch of `release`; skips ids with nothing to release instead of reverting.
    function releaseMany(uint256[] calldata ids) external returns (uint256 total);

    /// @notice The sweeper (the Safe, immutable) only: surplus above `lockedTotal[token]`, bounded (refused, not
    ///         clamped, above `sweepable`), re-read after the transfer (§C.6). It can never cross the locks.
    function sweep(address token, address to, uint256 amount) external;

    /// @notice Pure: the schedule limits (§C.5). The site calls it before any deploy; the vault's own `lock` enforces
    ///         it on chain (the vault judges, launch integration variant 1c).
    function checkSchedule(uint256 firstUnlockAfter, uint256 interval, uint256 count) external pure;

    // ---------------------------------------------------------------- views (§C.10)
    /// @notice The only privileged address (§C.11): the Portal 9 Safe, immutable, surplus-only.
    function sweeper() external view returns (address);

    /// @notice Number of locks ever created. Ids run 1..lockCount; id 0 never exists.
    function lockCount() external view returns (uint256);

    function getLock(uint256 id) external view returns (Lock memory);

    /// @notice `vested(now) - released` (§C.4); 0 for an id that does not exist.
    function releasable(uint256 id) external view returns (uint256);

    /// @notice `vested(t)` for the site's schedule chart (§C.4); 0 for an id that does not exist.
    function vestedAt(uint256 id, uint256 t) external view returns (uint256);

    /// @notice Sigma (amount - released) over that token's locks: the still-locked total per token.
    function lockedTotal(address token) external view returns (uint256);

    /// @notice A page of `beneficiary`'s locks (paginated: spam-safe, §C.5): ids and records, at most `limit` from
    ///         `offset`, plus the beneficiary's total so a caller knows when to stop.
    function locksOf(address beneficiary, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, Lock[] memory records, uint256 total);

    function lockCountOf(address beneficiary) external view returns (uint256);

    /// @notice What the sweeper may take: `balanceOf(this) - lockedTotal[token]`, saturating at 0.
    function sweepable(address token) external view returns (uint256);

    /// @notice Advisory (§C.10, from `ArgusV5LockVault`): whether `token` excludes this vault from dividends. Every
    ///         Portal 9 token does (§C.12); the site warns before a lock of any token that does not.
    function exclusionStatus(address token) external view returns (bool excluded, bool known);

    // ---------------------------------------------------------------- the limits (§C.5, constants)
    function MIN_FIRST_UNLOCK() external view returns (uint256);
    function MIN_END() external view returns (uint256);
    function MAX_END() external view returns (uint256);
    function MIN_INTERVAL() external view returns (uint256);
    function MAX_INTERVAL() external view returns (uint256);
    function MAX_COUNT() external view returns (uint256);
}
