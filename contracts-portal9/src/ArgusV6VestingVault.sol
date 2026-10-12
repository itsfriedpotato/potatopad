// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {IArgusV6VestingVault} from "./interfaces/IArgusV6VestingVault.sol";

/// @dev The advisory exclusion probe (§C.10): `ArgusV6Token.isExcluded`; any token without it answers (false, false).
interface IExclusionView {
    function isExcluded(address account) external view returns (bool);
}

/// @title ArgusV6VestingVault - dev-supply (and any ERC-20) vesting locks (VAULT_AND_LANE_REMOVAL_DESIGN.md §C)
/// @notice One immutable singleton. No owner, no admin, no proxy, no initializer, no `delegatecall`, no
///         `selfdestruct`, no `receive()`. **What arrives through {lock} leaves only through {release}, only to the
///         lock's FIXED beneficiary, and only as the schedule vests.** What arrives any other way (pushed dividends,
///         stray transfers) is surplus above {lockedTotal}, and only the immutable {sweeper} (the Portal 9 Safe) can
///         {sweep} it - never a locked wei.
///
///         Against `ArgusTimeLock` (the reference), by the owner's rules: no `transferLock` / `acceptLock` and no
///         `extend` (beneficiary AND schedule are fixed forever, decisions 3 and 6); `withdraw` becomes {release},
///         permissionless, always paying the fixed beneficiary (decision 7); the single date becomes a vesting
///         schedule (§C.4). From `ArgusV5LockVault`: the line is drawn at the function, not at the token;
///         `locked <= balance` is CHECKED after every outbound transfer, not assumed; {exclusionStatus}.
///
/// @dev THE MEASURED DELTA (§C.6): {lock} credits `balanceOf` after minus before, never the `amount` argument. A
///      fee-on-transfer token delivers less than asked; crediting the request would promise tokens that are not
///      here, paid out of another lock of the same token. {release} and {sweep} re-read the balance after their
///      transfer and revert `BalanceBelowLocked` if it fell below the (new) `lockedTotal`: a token that debits the
///      sender more than `amount` cannot pull other locks under water - the invariant is checked, not assumed.
///
///      REENTRANCY (§C.7): every state-changing function is `nonReentrant` (OpenZeppelin `ReentrancyGuardTransient`,
///      as everywhere in Portal 9). Load-bearing in {lock}: a token with a transfer hook could re-enter {lock}
///      inside the pull; the outer frame's `before` predates both deposits, so the inner deposit would be credited
///      twice and `lockedTotal` would exceed the balance. {release} is checks-effects-interactions: `released` and
///      `lockedTotal` are written before the transfer, and the re-read comes after.
///
///      OUTSIDE THE GUARANTEE (§C.6, stated as in `ArgusTimeLock`): negative-rebasing tokens, tokens that charge the
///      SENDER extra on transfer out, and blocklisting tokens. For those, isolation among locks of the same token
///      can fail, or a release can revert - and with a beneficiary fixed forever, a token that blocklists that
///      beneficiary can never be released to it (the accepted price of decision 3, disclosed by the site). Argus
///      launch tokens are plain OpenZeppelin ERC-20s with no transfer fee and no blocklist.
///
///      THE INVARIANTS (§C.8), per token:
///          V-1  lockedTotal[token] == Sigma (amount - released) over that token's locks
///          V-2  lockedTotal[token] <= token.balanceOf(this)   (checked by {release} and {sweep} themselves)
///          V-3  released <= vested(now) <= amount; released only increases; the total ever released == amount
///          V-4  beneficiary, token, amount and the schedule never change after {lock}; every outbound transfer of a
///               lock's tokens goes to its beneficiary ({sweep} is bounded by V-2)
contract ArgusV6VestingVault is IArgusV6VestingVault, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.UintSet;

    // ---------------------------------------------------------------- constants (§C.5; one set of rules for everyone)
    /// @notice First tranche (type a: the unlock) at least 1 day out: a lock whose first tokens unlock in minutes is
    ///         not a lock. One day covers Arc's ~0.5 s blocks and any inclusion delay up to the launch deadline.
    uint256 public constant MIN_FIRST_UNLOCK = 1 days;
    /// @notice Last tranche at least 7 days out: a "dev lock" badge must mean something to buyers.
    uint256 public constant MIN_END = 7 days;
    /// @notice Last tranche at most 5 years out: guards against unit mistakes; covers 4-year vesting + 1-year cliff.
    uint256 public constant MAX_END = 1825 days;
    /// @notice Type (b) cadence: daily is the finest a holder can follow, yearly the coarsest that reads as vesting.
    uint256 public constant MIN_INTERVAL = 1 days;
    uint256 public constant MAX_INTERVAL = 365 days;
    /// @notice Weekly over 5 years. Release cost is O(1) whatever `count` is: a UX bound, not a gas bound.
    uint256 public constant MAX_COUNT = 260;

    // ---------------------------------------------------------------- immutables
    /// @notice The only address that may {sweep} the surplus; it can never touch a lock (§C.11). Immutable and not
    ///         rotatable: this is the Portal 9 Safe, whose signers rotate behind a stable address, so a setter would
    ///         add a takeover surface and buy nothing. Losing it costs only the surplus.
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    address public immutable sweeper;

    // ---------------------------------------------------------------- storage (§C.1: three slots per lock)
    /// @inheritdoc IArgusV6VestingVault
    uint256 public lockCount;
    mapping(uint256 id => Lock) private _locks;
    /// @inheritdoc IArgusV6VestingVault
    /// @dev NOT the same quantity as `balanceOf(this)`: pushed dividends and direct transfers sit above it and
    ///      belong to no lock.
    mapping(address token => uint256) public lockedTotal;
    /// @dev Every lock id fixed on a beneficiary, released ones included, so a history stays listable (§C.10; the
    ///      per-token index is events + `lockedTotal` only, E item 13).
    mapping(address beneficiary => EnumerableSet.UintSet) private _byBeneficiary;

    constructor(address sweeper_) {
        if (sweeper_ == address(0)) revert ZeroAddress();
        sweeper = sweeper_;
    }

    // ================================================================ lock (§C.2)
    /// @inheritdoc IArgusV6VestingVault
    function lock(address token, uint256 amount, address beneficiary, uint32 firstUnlockAfter, uint32 interval, uint16 count)
        external
        nonReentrant
        returns (uint256 id)
    {
        if (token == address(0)) revert ZeroAddress();
        checkSchedule(firstUnlockAfter, interval, count);
        address b = beneficiary == address(0) ? msg.sender : beneficiary;
        if (b == address(this)) revert BeneficiaryIsVault();

        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 real = IERC20(token).balanceOf(address(this));
        if (real <= before) revert NothingReceived();
        uint256 received = real - before;
        if (received < count) revert AmountBelowCount(received, count);
        if (received > type(uint128).max) revert AmountTooLarge(received);

        // casting is safe: block.timestamp + a uint32 is far below 2^64; received <= type(uint128).max checked above.
        // forge-lint: disable-start(unsafe-typecast)
        uint64 firstUnlock = uint64(block.timestamp + firstUnlockAfter);
        id = ++lockCount;
        _locks[id] = Lock({
            token: token,
            firstUnlock: firstUnlock,
            interval: interval,
            beneficiary: b,
            lockedAt: uint64(block.timestamp),
            count: count,
            amount: uint128(received),
            released: 0
        });
        // forge-lint: disable-end(unsafe-typecast)
        lockedTotal[token] += received;
        _byBeneficiary[b].add(id);

        emit Locked(id, token, b, msg.sender, received, firstUnlock, interval, count);
    }

    // ================================================================ release (§C.3: anyone, always to the beneficiary)
    /// @inheritdoc IArgusV6VestingVault
    function release(uint256 id) external nonReentrant returns (uint256 amount) {
        amount = _release(id);
        if (amount == 0) revert NothingToRelease(id);
    }

    /// @inheritdoc IArgusV6VestingVault
    function releaseMany(uint256[] calldata ids) external nonReentrant returns (uint256 total) {
        for (uint256 i; i < ids.length; ++i) {
            total += _release(ids[i]);
        }
    }

    /// @dev Checks-effects-interactions (§C.7): `released` and `lockedTotal` move before the transfer; the §C.6
    ///      re-read comes after it. Returns 0 (no revert) for an unknown id or nothing vested, so `releaseMany` skips.
    function _release(uint256 id) private returns (uint256 amt) {
        Lock storage l = _locks[id];
        address b = l.beneficiary; // non-zero for every existing id
        if (b == address(0)) return 0;
        amt = _vested(l, block.timestamp) - l.released; // monotone (§C.4): vested >= released, never underflows
        if (amt == 0) return 0;

        address token = l.token;
        // casting is safe: released + amt <= amount <= type(uint128).max.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 releasedTotal = l.released + uint128(amt);
        l.released = releasedTotal;
        uint256 newTotal = lockedTotal[token] - amt;
        lockedTotal[token] = newTotal;

        IERC20(token).safeTransfer(b, amt);
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal < newTotal) revert BalanceBelowLocked(bal, newTotal);

        emit Released(id, token, b, amt, releasedTotal);
    }

    // ================================================================ sweep (the Safe only, surplus only)
    /// @inheritdoc IArgusV6VestingVault
    /// @dev Bounded rather than clamped: asking for more than {sweepable} is refused with both numbers, because
    ///      silently sending less is how an operator sweeps twice by mistake. The post-transfer re-read is the §C.6
    ///      guard that holds when the token does not debit exactly `amount`; the pre-transfer bound alone would not.
    function sweep(address token, address to, uint256 amount) external nonReentrant {
        if (msg.sender != sweeper) revert NotSweeper(msg.sender);
        if (token == address(0) || to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 free = sweepable(token);
        if (amount > free) revert ExceedsSweepable(amount, free);

        uint256 floor_ = lockedTotal[token];
        IERC20(token).safeTransfer(to, amount);
        uint256 after_ = IERC20(token).balanceOf(address(this));
        if (after_ < floor_) revert BalanceBelowLocked(after_, floor_);

        emit SurplusSwept(token, to, amount, floor_);
    }

    // ================================================================ the schedule (§C.4, §C.5)
    /// @inheritdoc IArgusV6VestingVault
    function checkSchedule(uint256 firstUnlockAfter, uint256 interval, uint256 count) public pure {
        if (count == 0 || count > MAX_COUNT) revert CountOutOfRange(count);
        if (count == 1) {
            // Exactly two shapes; no ambiguous "1 tranche with an interval" (§C.5).
            if (interval != 0) revert IntervalOutOfRange(interval);
        } else {
            if (interval < MIN_INTERVAL || interval > MAX_INTERVAL) revert IntervalOutOfRange(interval);
        }
        if (firstUnlockAfter < MIN_FIRST_UNLOCK) revert FirstUnlockTooSoon(firstUnlockAfter, MIN_FIRST_UNLOCK);
        // Refused before `end` is formed, so the addition below cannot overflow on an absurd argument.
        if (firstUnlockAfter > MAX_END) revert EndTooFar(firstUnlockAfter, MAX_END);
        uint256 end = firstUnlockAfter + (count - 1) * interval;
        if (end < MIN_END) revert EndTooSoon(end, MIN_END);
        if (end > MAX_END) revert EndTooFar(end, MAX_END);
    }

    /// @dev §C.4, O(1) whatever `count` is:
    ///          vested(t) = 0                                  if t < firstUnlock
    ///          n         = (count == 1) ? 1 : 1 + (t - firstUnlock) / interval
    ///          vested(t) = amount                             if n >= count   (the exact remainder: all rounding dust)
    ///          vested(t) = amount * n / count  (floor)        otherwise
    ///      Monotone: `n` never decreases and `floor(amount*n/count)` is non-decreasing in `n`, so `released` never
    ///      exceeds `vested`. At `n = count` it returns `amount` ITSELF, so the sum of all releases is exactly `amount`.
    function _vested(Lock storage l, uint256 t) private view returns (uint256) {
        uint64 first = l.firstUnlock;
        if (t < first) return 0;
        uint256 count = l.count;
        uint256 n = count == 1 ? 1 : 1 + (t - first) / l.interval;
        uint256 amount = l.amount;
        if (n >= count) return amount;
        return amount * n / count; // amount < 2^128 and n < 2^16: no overflow
    }

    // ================================================================ views (§C.10)
    /// @inheritdoc IArgusV6VestingVault
    function getLock(uint256 id) external view returns (Lock memory) {
        return _locks[id];
    }

    /// @inheritdoc IArgusV6VestingVault
    function releasable(uint256 id) external view returns (uint256) {
        Lock storage l = _locks[id];
        if (l.beneficiary == address(0)) return 0;
        return _vested(l, block.timestamp) - l.released;
    }

    /// @inheritdoc IArgusV6VestingVault
    function vestedAt(uint256 id, uint256 t) external view returns (uint256) {
        Lock storage l = _locks[id];
        if (l.beneficiary == address(0)) return 0;
        return _vested(l, t);
    }

    /// @inheritdoc IArgusV6VestingVault
    function sweepable(address token) public view returns (uint256) {
        uint256 bal = IERC20(token).balanceOf(address(this));
        uint256 floor_ = lockedTotal[token];
        return bal > floor_ ? bal - floor_ : 0;
    }

    /// @inheritdoc IArgusV6VestingVault
    function lockCountOf(address beneficiary) external view returns (uint256) {
        return _byBeneficiary[beneficiary].length();
    }

    /// @inheritdoc IArgusV6VestingVault
    function locksOf(address beneficiary, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, Lock[] memory records, uint256 total)
    {
        EnumerableSet.UintSet storage set = _byBeneficiary[beneficiary];
        total = set.length();
        uint256 n = offset >= total ? 0 : total - offset;
        if (n > limit) n = limit;
        ids = new uint256[](n);
        records = new Lock[](n);
        for (uint256 i; i < n; ++i) {
            uint256 id = set.at(offset + i);
            ids[i] = id;
            records[i] = _locks[id];
        }
    }

    /// @inheritdoc IArgusV6VestingVault
    /// @dev A raw STATICCALL, not `try`: a `try` with a decoded return still reverts on an address with no code or on
    ///      malformed return data. Advisory, so anything but exactly one ABI `bool` word answers (false, false).
    function exclusionStatus(address token) external view returns (bool excluded, bool known) {
        (bool ok, bytes memory ret) =
            token.staticcall(abi.encodeCall(IExclusionView.isExcluded, (address(this))));
        if (!ok || ret.length != 32) return (false, false);
        uint256 w = abi.decode(ret, (uint256));
        if (w > 1) return (false, false);
        return (w == 1, true);
    }
}
