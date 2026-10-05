// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Lane, EscrowBinding} from "../types/ArgusV6Types.sol";
import {IArgusV6Token} from "./IArgusV6Token.sol";

/// @title IArgusV6Escrow - per-launch lanes, 6909-aware accounting, creator/identity payout, settle
/// @notice PRD §4.1, §6.4. Phase P1 (§12); creator-lane modes depend on CreatorRegistry (P2).
///         - Receipts balance-derived over ERC-20 + 6909 + every drawn/paid counter + `token.totalReclassifiedRaw()`
///           (R-ESC-1); the solvency invariant and its named `surplus` term are in R-ESC-1.
///         - Redeems only the shortfall a payout needs; `burn` + `take` directly when already unlocked (R-ESC-2;
///           the burn-then-take fork test is still open, §0 item 9 / E3b).
///         - `nonReentrant` on every fund-mover (R-ESC-8); donations are income (R-ESC-9).
/// @dev The escrow also implements v4's `IUnlockCallback` (outside the `nonReentrant` lock, PoolManager-only, gated
///      by a one-shot `expectingCallback` flag - R-ESC-2); not repeated here.
///      P1b builder names (PORTAL9_P1B_REPORT.md): `bind(EscrowBinding)`, `sharesHash`, `dividendShareBps`,
///      `settleIdentityChange` (identity reassign / migrate, R-ESC-5, R-CR-5), `emergencySweepIdentity` (B5, R-ID-9),
///      `identityOwed`, `receipts` and the other accounting views. P1b fixes (v2.11): `recoverClosedLeg`,
///      `ClosedLegRecovered`, `DividendSurplusPushed`, `dividendSurplusOwed`, `dividendSurplusPaid`,
///      `identityCarryTotal`, `EpochNotClosed`; `payIdentity`, `emergencySweepIdentity`, `identityOwed` and
///      `identityCarry` take the identity key. Per-leg recovery needs no escrow entry: the current
///      epoch's leg table is read live from the CreatorRegistry, so a recovered leg's undrawn balance follows it.
interface IArgusV6Escrow {
    /// @notice R-ESC-1: the coverage check includes the reclassified term.
    error ClaimCoverageMismatch();

    /// @notice R-ESC-4 + R-CR-7 (v2.6 adds `byCreatorOfRecord`). Emitted even when nothing is owed. v2.24 §0.16
    ///         (IA2-007): `selfActive` is true only for a self-claim that COUNTS as activity, i.e. the caller is the payee
    ///         being paid AND the epoch is the current one; a closed epoch's payee claiming its own leg is not activity
    ///         (R-ESC-5 v2.11) and is reported `false`. `byCreatorOfRecord` is unchanged (it always counts). IA-R2b
    ///         renamed the field from `selfCalled` to match that meaning (same types, same event topic).
    event CreatorClaimed(
        address indexed token,
        uint256 indexed leg,
        address indexed payee,
        address caller,
        uint256 amount,
        bool selfActive,
        bool byCreatorOfRecord
    );
    /// @notice R-ESC-6 (v2.5): pull and push both emit it; push pays the holder, never the caller.
    event DividendClaimed(address indexed holder, address indexed caller, uint256 amount);
    /// @notice R-ESC-6. v2.11 (R-ESC-3): emitted on every `pushTreasury`, `(0, 0)` when nothing is owed.
    event TreasuryPushed(uint256 amount, uint256 poolForfeit);
    /// @notice v2.11 R-ESC-9 (P1b Q-B7): the dividend share of un-accrued income (donations) sent to the router.
    event DividendSurplusPushed(uint256 amount);
    /// @notice v2.11 R-ESC-5 / R-CR-3 (P1b Q-B5): a closed epoch's leg address replaced (CreatorRegistry only).
    event ClosedLegRecovered(uint256 indexed epoch, uint256 indexed leg, address oldAddress, address newAddress);
    /// @notice R-ESC-7.
    event ExecutorDraw(address indexed executor, Lane indexed lane, uint256 amount);
    /// @notice R-ESC-7.
    event ExecutorRefund(address indexed executor, Lane indexed lane, uint256 amount);

    // ---------------------------------------------------------------- creator lane (R-ESC-4, R-ESC-5)
    /// @notice WALLET, current epoch. Permissionless; contracts may call; returns the amount paid. Records activity
    ///         when `msg.sender` is the wallet or the creator of record (R-CR-7).
    function claimCreator() external returns (uint256 paid);

    /// @notice WALLET, a closed epoch (R-ESC-4, R-ESC-5).
    function claimCreator(uint256 epoch) external returns (uint256 paid);

    /// @notice SPLIT leg `i` of `epoch`. Entitlement `(epochAccrued + epochCarryIn) * bps_i / 10,000 - legDrawn`.
    ///         Closed-epoch legs stay claimable forever (R-ESC-4, R-ESC-5).
    function claimCreatorLeg(uint256 epoch, uint256 i) external returns (uint256 paid);

    /// @notice IDENTITY: only on IdentityClaims' instruction, per identity key (R-ESC-4, R-ID-4, R-ESC-5 v2.11).
    function payIdentity(bytes32 identityKey, address recipient, uint256 amount) external;

    /// @notice CTO: closes the epoch; nothing is transferred; old legs stay pull-claimable, an IDENTITY old payee's
    ///         undrawn goes to `identityCarry` (R-ESC-5, R-CR-4).
    function settleCreator() external;

    /// @notice Reserved identity balance of `identityKey` on this launch (R-ESC-5; per key since v2.11).
    function identityCarry(bytes32 identityKey) external view returns (uint256);

    /// @notice Identity reassign (`false`: undrawn to `identityCarry`) or migrate (`true`: it follows the new key).
    ///         CreatorRegistry only (R-ESC-5, R-CR-5).
    function settleIdentityChange(bool followsNewKey) external;

    /// @notice B5 (R-ESC-5, R-ID-9): IdentityClaims only; `identityKey`'s carry + (if current) the undrawn identity
    ///         lane to `to`; config untouched.
    function emergencySweepIdentity(bytes32 identityKey, address to) external returns (uint256 amount);

    /// @notice What IdentityClaims may pay `identityKey` now: its carry + (if it is the current payout identity) the
    ///         undrawn current identity lane.
    function identityOwed(bytes32 identityKey) external view returns (uint256);

    /// @notice v2.11 (R-ESC-5, R-CR-3): CreatorRegistry only. Replace closed `epoch`'s leg `leg` address; its
    ///         pull-claimable balance follows. No current config, epoch or activity change.
    function recoverClosedLeg(uint256 epoch, uint256 leg, address newAddress) external;

    // ---------------------------------------------------------------- bind and accounting views (§5 step 7, R-ESC-1)
    /// @notice Portal-only, once.
    function bind(EscrowBinding calldata b) external;
    /// @notice §5 step 7: asserted by the Portal (`SharesMismatch`).
    function sharesHash() external view returns (bytes32);
    /// @notice v2.13 (R-EX-1, P4a report §8.1): the bound views the lane executor reads (public on the escrow since P1b).
    function token() external view returns (IArgusV6Token);
    function quote() external view returns (address);
    function laneExecutor() external view returns (address);
    function laneBudget(Lane lane) external view returns (uint256);
    /// @notice The dividend share of every fee, bps; exact by construction (§5 step 3).
    function dividendShareBps() external view returns (uint16);
    function receipts() external view returns (uint256);
    function minCrankRaw() external view returns (uint256);

    // ---------------------------------------------------------------- dividends and treasury (R-ESC-3, R-ESC-6)
    function claimDividends() external returns (uint256 paid);
    function claimDividendsFor(address holder) external returns (uint256 paid);
    /// @notice Permissionless: treasury lane + `poolForfeitRaw` to the router, 6909 `transfer` first, ERC-20 for
    ///         any remainder; never inside a holder or creator payout (R-ESC-3, DL22).
    function pushTreasury() external;

    // ---------------------------------------------------------------- lane executor only (R-ESC-7)
    /// @notice Routes by `lane`; only the snapshotted lane executor; `nonReentrant`.
    function drawBudget(uint256 amount, Lane lane) external;

    /// @notice Unspent quote back, decrementing `drawn[lane]` (never a plain transfer) (R-ESC-7, B8).
    function refundBudget(Lane lane, uint256 amount) external;
}
