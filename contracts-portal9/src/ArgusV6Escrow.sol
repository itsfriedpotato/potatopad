// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6CreatorRegistry} from "./interfaces/IArgusV6CreatorRegistry.sol";
import {Lane, PayoutMode, PayoutConfig, EscrowBinding} from "./types/ArgusV6Types.sol";

/// @title ArgusV6Escrow - one launch's lanes, 6909-aware accounting, creator and identity payout (PRD §6.4)
/// @notice Every fee arrives as ERC-6909 claims minted by the hook (R-HOOK-3); nothing arrives by notification.
///
///         RECEIPTS (R-ESC-1) are balance-derived:
///           receipts = ERC-20 balance + 6909 balance + treasuryPaid + creatorDrawn + drawn[BURN] + drawn[LIQUIDITY]
///                      + drawn[LOCK] + dividendsPaid + token.totalReclassifiedRaw() + poolForfeitPaid
///                      + dividendSurplusPaid
///         `totalReclassifiedRaw` is an already-drawn term of the dividend lane: the hook books it to the router, not
///         here (ESCROW-01). Lane entitlements = share x receipts - drawn: the treasury takes `treasuryBps` off the
///         top; the five lanes split the remainder by the launch's allocation. Donations and force-sent quote are
///         simply income (R-ESC-9). v2.11 (R-ESC-9, P1b Q-B7): the dividend lane's share of income the hook never
///         accrued (a donation, and the per-swap flooring of the slice) can never reach a holder's ledger, so it is
///         the `dividendSurplus`, paid to the router by `pushTreasury`. Invariant served: I-3 (solvency to flooring
///         dust) and G3.
///
///         CREATOR LANE (R-ESC-4, R-ESC-5): the payout config is read live from the CreatorRegistry for the CURRENT
///         epoch, so a per-leg recovery or approved payout change moves that leg's address and undrawn balance with
///         no call here and no new epoch. A config change (CTO `settleCreator`; identity reassign or migrate
///         `settleIdentityChange`) closes the epoch: its leg table is snapshotted and stays pull-claimable forever,
///         so a dead or blocklisted old payee can never block the change (I-4, I-11). An IDENTITY epoch's undrawn
///         goes to `identityCarry[identityKey]` (CTO, reassign) or follows the new key into the next epoch (migrate).
///         v2.11 (P1b Q-B4): identity carry is kept PER IDENTITY KEY, so two identities' balances on one launch never
///         mix; IdentityClaims pays and sweeps per key. v2.11 (P1b Q-B5): the CreatorRegistry can replace a CLOSED
///         epoch's leg address (`recoverClosedLeg`), and that leg's pull-claimable balance follows it.
///         Creator claims are permissionless, callable by contracts, succeed with nothing owed, return the amount
///         paid, and report activity to the registry when the caller is the payee being paid or the creator of
///         record (R-CR-1b, R-CR-7).
///
///         REDEMPTION (R-ESC-2): a payout redeems only the shortfall. Locked: `unlock` -> callback `burn` + `take`.
///         Already unlocked (a router, batch or IdentityClaims' own unlock): `burn` then `take` directly; the two
///         deltas net to zero, so ~50 escrows can pay under one unlock (E3b). `unlockCallback` sits outside the
///         reentrancy lock, accepts only the PoolManager and only while `_ensureLiquid` expects it.
///
///         Every fund-mover is `nonReentrant` (R-ESC-8). Payout is always the quote; no converter, no inventory.
contract ArgusV6Escrow is IArgusV6Escrow, IUnlockCallback, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint16 internal constant BPS = 10_000;
    /// @dev v4-core `Lock.IS_UNLOCKED_SLOT`: the PoolManager's transient "unlocked" flag, read with `exttload`.
    bytes32 internal constant IS_UNLOCKED_SLOT = 0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23;
    /// @dev Transient one-shot flag: set by `_ensureLiquid` right before `unlock`, cleared by the callback.
    bytes32 internal constant EXPECTING_CALLBACK_SLOT = keccak256("argus.v6.escrow.expectingCallback");

    // forge-lint: disable-start(screaming-snake-case-immutable)
    address public immutable portal;
    IPoolManager public immutable poolManager;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    // ---------------------------------------------------------------- bound once (§5 step 7)
    IArgusV6Token public token;
    address public quote;
    address public router;
    address public laneExecutor;
    IArgusV6CreatorRegistry public creatorRegistry;
    address public identityClaims;
    uint16 public treasuryBps;
    /// @notice creator, burn, dividends, liquidity, lock - the `Lane` order (R-POR-2 `alloc`).
    uint16[5] internal _alloc;
    uint256 public minCrankRaw;

    // ---------------------------------------------------------------- drawn / paid counters (R-ESC-1)
    uint256 public treasuryPaid;
    uint256 public creatorDrawn;
    uint256 public dividendsPaid;
    uint256 public poolForfeitPaid;
    /// @notice v2.11 R-ESC-9: the dividend lane's share of un-accrued income paid to the router (`pushTreasury`).
    uint256 public dividendSurplusPaid;
    /// @notice Executor lanes only (BURN, LIQUIDITY, LOCK); `refundBudget` decrements it (R-ESC-7).
    mapping(Lane lane => uint256) public drawn;

    // ---------------------------------------------------------------- creator epochs (R-ESC-4, R-ESC-5)
    struct ClosedEpoch {
        uint256 accrued; // creator-lane accrual during the epoch
        uint256 carryIn;
        PayoutMode mode;
        bytes32 identityKey; // IDENTITY epochs only
        address[] payees;
        uint16[] bps;
    }

    uint256 public currentEpoch;
    /// @notice `creatorAccrued()` when the current epoch opened.
    uint256 public currentEpochStart;
    /// @notice Carried into the current epoch (identity migrate).
    uint256 public currentCarryIn;
    mapping(uint256 epoch => ClosedEpoch) internal _closed;
    mapping(uint256 epoch => mapping(uint256 leg => uint256)) public legDrawn;
    /// @notice R-ESC-5 (v2.11, P1b Q-B4): the reserved identity balance PER IDENTITY KEY, payable only through
    ///         IdentityClaims, for that key.
    mapping(bytes32 identityKey => uint256) public identityCarry;
    /// @notice Σ `identityCarry` over every key (solvency views; the keys are not enumerable).
    uint256 public identityCarryTotal;

    // ---------------------------------------------------------------- events (P1b names; the PRD's are in the interface)
    event Bound(
        address indexed token,
        address indexed quote,
        address router,
        address laneExecutor,
        address creatorRegistry,
        address identityClaims,
        uint16 treasuryBps,
        uint16[5] alloc,
        uint256 minCrankRaw
    );
    event EpochClosed(
        uint256 indexed epoch,
        PayoutMode mode,
        bytes32 identityKey,
        uint256 accrued,
        uint256 carryIn,
        uint256 toIdentityCarry,
        uint256 carriedOut
    );
    event IdentityPaid(bytes32 indexed identityKey, address indexed recipient, uint256 amount, uint256 fromCarry);
    event IdentitySwept(bytes32 indexed identityKey, address indexed to, uint256 amount);

    // ---------------------------------------------------------------- errors
    error NotPortal();
    error AlreadyBound();
    error NotBound();
    error ZeroAddress();
    error SharesInvalid();
    error DividendShareNotExact();
    error ExecutorNotWired();
    error NotLaneExecutor();
    error LaneNotDrawable(Lane lane);
    error BudgetExceeded(uint256 requested, uint256 available);
    error RefundExceedsDrawn(uint256 refund, uint256 drawn);
    error NotCreatorRegistry();
    error NotIdentityClaims();
    error NotPoolManager();
    error UnexpectedCallback();
    error WrongPayoutMode(PayoutMode mode);
    error BadLeg(uint256 leg);
    error BadEpoch(uint256 epoch);
    error IdentityOverdraw(uint256 requested, uint256 available);
    error EpochNotClosed(uint256 epoch);

    constructor(address portal_, IPoolManager poolManager_) {
        if (portal_ == address(0) || address(poolManager_) == address(0)) revert ZeroAddress();
        portal = portal_;
        poolManager = poolManager_;
    }

    // ================================================================ bind (§5 step 7)
    /// @notice Portal-only, once. The allocation sums to 10,000 and the dividend share of the fee is exact
    ///         (`(10,000 - treasuryBps) * div` divisible by 10,000, §5 step 3), so the hook's per-swap dividend slice
    ///         can never exceed this lane's coverage. Funded executor lanes need a wired executor.
    function bind(EscrowBinding calldata b) external {
        if (msg.sender != portal) revert NotPortal();
        if (address(token) != address(0)) revert AlreadyBound();
        if (
            b.token == address(0) || b.quote == address(0) || b.router == address(0) || b.creatorRegistry == address(0)
                || b.identityClaims == address(0)
        ) revert ZeroAddress();
        if (b.treasuryBps > BPS) revert SharesInvalid();
        uint256 sum;
        for (uint256 i; i < 5; ++i) {
            sum += b.alloc[i];
        }
        if (sum != BPS) revert SharesInvalid();
        if ((uint256(BPS - b.treasuryBps) * b.alloc[uint8(Lane.DIVIDENDS)]) % BPS != 0) revert DividendShareNotExact();
        if (
            b.laneExecutor == address(0)
                && (b.alloc[uint8(Lane.BURN)] | b.alloc[uint8(Lane.LIQUIDITY)] | b.alloc[uint8(Lane.LOCK)]) != 0
        ) revert ExecutorNotWired();

        token = IArgusV6Token(b.token);
        quote = b.quote;
        router = b.router;
        laneExecutor = b.laneExecutor;
        creatorRegistry = IArgusV6CreatorRegistry(b.creatorRegistry);
        identityClaims = b.identityClaims;
        treasuryBps = b.treasuryBps;
        _alloc = b.alloc;
        minCrankRaw = b.minCrankRaw;
        emit Bound(
            b.token,
            b.quote,
            b.router,
            b.laneExecutor,
            b.creatorRegistry,
            b.identityClaims,
            b.treasuryBps,
            b.alloc,
            b.minCrankRaw
        );
    }

    // ================================================================ accounting views (R-ESC-1)
    function alloc() external view returns (uint16[5] memory) {
        return _alloc;
    }

    /// @notice The dividend lane's share of every FEE, bps: `(10,000 - treasuryBps) * div / 10,000`, exact by bind.
    ///         The hook accrues exactly this slice per swap (R-HOOK-6).
    function dividendShareBps() public view returns (uint16) {
        return uint16((uint256(BPS - treasuryBps) * _alloc[uint8(Lane.DIVIDENDS)]) / BPS);
    }

    /// @notice §5 step 7: the Portal asserts it against the hook's split (`SharesMismatch`).
    function sharesHash() external view returns (bytes32) {
        return keccak256(abi.encode(quote, treasuryBps, _alloc));
    }

    /// @notice The quote's ERC-6909 id in the PoolManager.
    function quoteId() public view returns (uint256) {
        return uint256(uint160(quote));
    }

    function claims6909() public view returns (uint256) {
        return poolManager.balanceOf(address(this), quoteId());
    }

    /// @notice R-ESC-1: every quote-wei that ever arrived (including donations) and every one that left, with the
    ///         reclassified dividend amount as an already-drawn term.
    function receipts() public view returns (uint256) {
        return IERC20(quote).balanceOf(address(this)) + claims6909() + treasuryPaid + creatorDrawn
            + drawn[Lane.BURN] + drawn[Lane.LIQUIDITY] + drawn[Lane.LOCK] + dividendsPaid + token.totalReclassifiedRaw()
            + poolForfeitPaid + dividendSurplusPaid;
    }

    /// @notice Receipts after the treasury's share, split across the five lanes.
    function remainder() public view returns (uint256) {
        uint256 r = receipts();
        return r - (r * treasuryBps) / BPS;
    }

    /// @notice Lifetime entitlement of `lane` (share x remainder), before draws.
    function laneAccrued(Lane lane) public view returns (uint256) {
        return (remainder() * _alloc[uint8(lane)]) / BPS;
    }

    function owedTreasury() public view returns (uint256) {
        return (receipts() * treasuryBps) / BPS - treasuryPaid;
    }

    /// @notice R-TOK-5 / R-ESC-3: marked-pool rewards not yet pushed to the router.
    function poolForfeitOwed() public view returns (uint256) {
        return token.poolForfeitRaw() - poolForfeitPaid;
    }

    /// @notice An executor lane's undrawn budget (BURN, LIQUIDITY, LOCK) (R-ESC-7).
    function laneBudget(Lane lane) public view returns (uint256) {
        if (lane == Lane.CREATOR || lane == Lane.DIVIDENDS) revert LaneNotDrawable(lane);
        return laneAccrued(lane) - drawn[lane];
    }

    /// @notice Lifetime creator-lane entitlement; `creatorAccrued() - creatorDrawn` is what the creator lane still
    ///         holds across every epoch and the identity carry.
    function creatorAccrued() public view returns (uint256) {
        return laneAccrued(Lane.CREATOR);
    }

    /// @notice The dividend lane's spending so far: holder payouts + reclassified + marked-pool forfeits + the
    ///         dividend surplus paid to the router (v2.11). The coverage check holds it, plus the holder's claim, within
    ///         `laneAccrued(DIVIDENDS)` (R-ESC-1).
    function dividendSpent() public view returns (uint256) {
        return dividendsPaid + token.totalReclassifiedRaw() + token.poolForfeitRaw() + dividendSurplusPaid;
    }

    /// @notice v2.11 R-ESC-9 (P1b Q-B7): the dividend share of income that no holder's ledger can ever receive (only
    ///         the hook accrues): `floor(receipts x dividendShareBps / 10,000) - token.totalAccruedRaw() - paid`.
    ///         That is a donation's (or force-sent quote's) dividend share, plus the per-swap flooring of the hook's
    ///         slice and any fee the hook did not accrue on (zero / dust, R-HOOK-6). It is non-decreasing (a fee adds
    ///         at least its own floored slice to the first term) and never exceeds `laneAccrued(DIVIDENDS)` minus the
    ///         ledger's input, so paying it can never short a holder. Saturates at 0.
    function dividendSurplusOwed() public view returns (uint256) {
        uint256 share = (receipts() * dividendShareBps()) / BPS;
        uint256 used = token.totalAccruedRaw() + dividendSurplusPaid;
        return share > used ? share - used : 0;
    }

    // ================================================================ creator-lane views (R-ESC-4, R-ESC-5)
    /// @notice Leg `i` of `epoch`: its payee, its bps and its undrawn entitlement
    ///         `(epochAccrued + epochCarryIn) * bps_i / 10,000 - legDrawn[epoch][i]`.
    ///         IA2-005 (Info, documented): each leg's share floors, so the legs of a SPLIT epoch can draw at most
    ///         `Σ floor(base * bps_i / 10,000)`, up to `n - 1` wei (n <= 10 legs) below its `base`. Once the epoch is
    ///         closed that dust belongs to no lane and stays in the escrow for good: at most 9 wei per closed epoch
    ///         (one epoch per CTO, reassign or migrate), counted as held, never owed, so I-3 is unaffected. (The current
    ///         epoch's lane split has the same bounded flooring, like every share here: against the payee.)
    function legOwed(uint256 epoch, uint256 i) public view returns (address payee, uint16 bps, uint256 owed) {
        (PayoutMode mode, uint256 base, address[] memory payees, uint16[] memory bpsList) = _epoch(epoch);
        if (mode == PayoutMode.IDENTITY) revert WrongPayoutMode(mode);
        if (i >= payees.length) revert BadLeg(i);
        payee = payees[i];
        bps = bpsList[i];
        owed = (base * bps) / BPS - legDrawn[epoch][i];
    }

    /// @notice What IdentityClaims may pay out now to `identityKey`: its reserved carry plus, when it is the CURRENT
    ///         payout identity, the undrawn current-epoch identity lane (R-ESC-4, R-ESC-5 v2.11, R-ID-4).
    function identityOwed(bytes32 identityKey) public view returns (uint256) {
        return identityCarry[identityKey] + _currentIdentityUndrawn(identityKey);
    }

    function epochInfo(uint256 epoch)
        external
        view
        returns (PayoutMode mode, uint256 accruedPlusCarryIn, address[] memory payees, uint16[] memory bps)
    {
        return _epoch(epoch);
    }

    // ================================================================ creator claims (R-ESC-4, R-CR-7)
    /// @notice WALLET, current epoch.
    function claimCreator() external nonReentrant returns (uint256 paid) {
        return _claimWallet(currentEpoch);
    }

    /// @notice WALLET, a closed (or the current) epoch.
    function claimCreator(uint256 epoch) external nonReentrant returns (uint256 paid) {
        return _claimWallet(epoch);
    }

    /// @notice SPLIT leg `i` (or WALLET leg 0) of `epoch`. A failing leg blocks only itself (G4).
    function claimCreatorLeg(uint256 epoch, uint256 i) external nonReentrant returns (uint256 paid) {
        return _claimLeg(epoch, i);
    }

    function _claimWallet(uint256 epoch) internal returns (uint256) {
        (PayoutMode mode,,,) = _epoch(epoch);
        if (mode != PayoutMode.WALLET) revert WrongPayoutMode(mode);
        return _claimLeg(epoch, 0);
    }

    function _claimLeg(uint256 epoch, uint256 i) internal returns (uint256 owed) {
        address payee;
        (payee,, owed) = legOwed(epoch, i);
        if (owed != 0) {
            legDrawn[epoch][i] += owed;
            creatorDrawn += owed;
        }
        // R-CR-7: activity only for the payee being paid (a current payee: an old epoch's payee is no longer one) or
        // the creator of record (any leg, any epoch); never for a keeper or any third party. Zero-amount claims count.
        // IA2-007: the event's `selfCalled` is the self-claim that counts (current epoch), not any call by the payee.
        bool selfCalled = msg.sender == payee && epoch == currentEpoch;
        bool byCreatorOfRecord = msg.sender == creatorRegistry.creatorOfRecord(address(token));
        if (selfCalled || byCreatorOfRecord) creatorRegistry.markActive(address(token));
        if (owed != 0) _pay(payee, owed);
        emit CreatorClaimed(address(token), i, payee, msg.sender, owed, selfCalled, byCreatorOfRecord);
    }

    // ================================================================ identity (R-ESC-4, R-ESC-5, R-ID-4, R-ID-9)
    /// @notice IdentityClaims only. Pays `amount` of `identityKey`'s balance to `recipient` (the signed recipient),
    ///         from that key's reserved carry first, then the current identity lane if `identityKey` is the current
    ///         payout identity. Works inside another contract's unlock (R-ESC-2, E3b).
    function payIdentity(bytes32 identityKey, address recipient, uint256 amount) external nonReentrant {
        if (msg.sender != identityClaims) revert NotIdentityClaims();
        if (recipient == address(0)) revert ZeroAddress();
        uint256 available = identityOwed(identityKey);
        if (amount > available) revert IdentityOverdraw(amount, available);
        uint256 fromCarry = _drawIdentity(identityKey, amount);
        if (amount != 0) _pay(recipient, amount);
        emit IdentityPaid(identityKey, recipient, amount, fromCarry);
    }

    /// @notice B5 emergency sweep (R-ESC-5, R-ID-9): IdentityClaims only (the Safe's power lives there). Moves
    ///         `identityKey`'s reserved carry plus, if it is the current payout identity, the undrawn identity lane to
    ///         `to`. Never changes the config. Per key (v2.11).
    function emergencySweepIdentity(bytes32 identityKey, address to) external nonReentrant returns (uint256 amount) {
        if (msg.sender != identityClaims) revert NotIdentityClaims();
        if (to == address(0)) revert ZeroAddress();
        amount = identityOwed(identityKey);
        _drawIdentity(identityKey, amount);
        if (amount != 0) _pay(to, amount);
        emit IdentitySwept(identityKey, to, amount);
    }

    /// @dev `amount <= identityOwed(identityKey)` is checked by the caller, so the lane part is only reached when
    ///      `identityKey` is the current payout identity.
    function _drawIdentity(bytes32 identityKey, uint256 amount) internal returns (uint256 fromCarry) {
        uint256 carry = identityCarry[identityKey];
        fromCarry = amount < carry ? amount : carry;
        if (fromCarry != 0) {
            identityCarry[identityKey] = carry - fromCarry;
            identityCarryTotal -= fromCarry;
        }
        uint256 fromLane = amount - fromCarry;
        if (fromLane != 0) legDrawn[currentEpoch][0] += fromLane;
        creatorDrawn += amount;
    }

    // ================================================================ epochs (R-ESC-5, R-CR-4, R-CR-5)
    /// @notice CTO (`ctoApply` through the registry): closes the epoch. Nothing is transferred. Old legs stay
    ///         pull-claimable; an IDENTITY old payee's undrawn goes to `identityCarry`.
    function settleCreator() external {
        if (msg.sender != address(creatorRegistry)) revert NotCreatorRegistry();
        _closeEpoch(false);
    }

    /// @notice Identity reassign (`followsNewKey = false`: the undrawn goes to `identityCarry`, staying with the
    ///         original identity) or migrate (`true`: it follows the new key into the next epoch). Registry only,
    ///         IDENTITY launches only.
    function settleIdentityChange(bool followsNewKey) external {
        if (msg.sender != address(creatorRegistry)) revert NotCreatorRegistry();
        PayoutMode mode = creatorRegistry.configOf(address(token)).mode;
        if (mode != PayoutMode.IDENTITY) revert WrongPayoutMode(mode);
        _closeEpoch(followsNewKey);
    }

    /// @dev v2.11 (P1b Q-B4): an IDENTITY epoch's undrawn goes to `identityCarry[its key]` (CTO, reassign), never a
    ///      shared counter. On migrate it follows the new key into the next epoch, and so does any carry the old key
    ///      still has on this launch (R-ID-8: "reserved balances follow").
    function _closeEpoch(bool carryForward) internal {
        uint256 e = currentEpoch;
        PayoutConfig memory c = creatorRegistry.configOf(address(token));
        uint256 accruedNow = creatorAccrued();
        ClosedEpoch storage ce = _closed[e];
        ce.accrued = accruedNow - currentEpochStart;
        ce.carryIn = currentCarryIn;
        ce.mode = c.mode;
        (ce.payees, ce.bps) = _legs(c);

        bytes32 key;
        uint256 toCarry;
        uint256 carriedOut;
        if (c.mode == PayoutMode.IDENTITY) {
            key = creatorRegistry.identityKeyOf(address(token));
            ce.identityKey = key;
            uint256 undrawn = ce.accrued + ce.carryIn - legDrawn[e][0];
            legDrawn[e][0] += undrawn; // moved out of the closed epoch, whole
            if (carryForward) {
                uint256 oldCarry = identityCarry[key];
                if (oldCarry != 0) {
                    identityCarry[key] = 0;
                    identityCarryTotal -= oldCarry;
                }
                carriedOut = undrawn + oldCarry;
            } else {
                toCarry = undrawn;
                identityCarry[key] += toCarry;
                identityCarryTotal += toCarry;
            }
        }
        currentEpoch = e + 1;
        currentEpochStart = accruedNow;
        currentCarryIn = carriedOut;
        emit EpochClosed(e, c.mode, key, ce.accrued, ce.carryIn, toCarry, carriedOut);
    }

    /// @notice v2.11 (R-ESC-5, R-CR-3, P1b Q-B5): replace a CLOSED epoch's leg address. CreatorRegistry only (the
    ///         Safe-only entry and its policy live there). The leg's pull-claimable balance follows it, because it is
    ///         keyed by (epoch, leg), not by address. No current config, no epoch and no activity change here.
    ///         IDENTITY epochs have no leg address (their undrawn already left for `identityCarry` or the next epoch).
    function recoverClosedLeg(uint256 epoch, uint256 leg, address newAddress) external {
        if (msg.sender != address(creatorRegistry)) revert NotCreatorRegistry();
        if (newAddress == address(0)) revert ZeroAddress();
        if (epoch >= currentEpoch) revert EpochNotClosed(epoch);
        ClosedEpoch storage ce = _closed[epoch];
        if (ce.mode == PayoutMode.IDENTITY) revert WrongPayoutMode(ce.mode);
        if (leg >= ce.payees.length) revert BadLeg(leg);
        address old = ce.payees[leg];
        ce.payees[leg] = newAddress;
        emit ClosedLegRecovered(epoch, leg, old, newAddress);
    }

    // ================================================================ dividends and treasury (R-ESC-3, R-ESC-6)
    function claimDividends() external nonReentrant returns (uint256 paid) {
        return _claimDividends(msg.sender);
    }

    /// @notice Push: pays the holder, never the caller.
    function claimDividendsFor(address holder) external nonReentrant returns (uint256 paid) {
        return _claimDividends(holder);
    }

    function _claimDividends(address holder) internal returns (uint256 owed) {
        owed = token.consumeClaim(holder);
        // R-ESC-1: the token's ledger is written by the hook, the lanes here - two contracts, one solvency. The dividend
        // lane may never spend past its own share; reclassified and marked-pool forfeits are part of its spending.
        if (dividendSpent() + owed > laneAccrued(Lane.DIVIDENDS)) revert ClaimCoverageMismatch();
        if (owed != 0) {
            dividendsPaid += owed;
            _pay(holder, owed);
        }
        emit DividendClaimed(holder, msg.sender, owed);
    }

    /// @notice Permissionless. The treasury lane, marked-pool forfeits and (v2.11, R-ESC-9) the dividend surplus to
    ///         the router: a 6909 `transfer` first (no unlock) up to the 6909 balance, then ERC-20 for any remainder
    ///         (donations, force-sent USDC). Never runs inside a holder or creator payout (DL22). Always emits
    ///         `TreasuryPushed`, `(0, 0)` when nothing is owed (v2.11, §8.4); `DividendSurplusPushed` when non-zero.
    function pushTreasury() external nonReentrant {
        uint256 tre = owedTreasury();
        uint256 forfeit = poolForfeitOwed();
        uint256 surplus = dividendSurplusOwed();
        uint256 total = tre + forfeit + surplus;
        if (total != 0) {
            treasuryPaid += tre;
            poolForfeitPaid += forfeit;
            dividendSurplusPaid += surplus;
            uint256 claims = claims6909();
            uint256 via6909 = total < claims ? total : claims;
            if (via6909 != 0) poolManager.transfer(router, quoteId(), via6909);
            if (total > via6909) IERC20(quote).safeTransfer(router, total - via6909);
        }
        if (surplus != 0) emit DividendSurplusPushed(surplus);
        emit TreasuryPushed(tre, forfeit);
    }

    // ================================================================ lane executor only (R-ESC-7)
    /// @notice Routes by `lane` (BURN, LIQUIDITY, LOCK); only the snapshotted lane executor.
    function drawBudget(uint256 amount, Lane lane) external nonReentrant {
        if (msg.sender != laneExecutor || msg.sender == address(0)) revert NotLaneExecutor();
        uint256 budget = laneBudget(lane);
        if (amount > budget) revert BudgetExceeded(amount, budget);
        drawn[lane] += amount;
        if (amount != 0) _pay(msg.sender, amount);
        emit ExecutorDraw(msg.sender, lane, amount);
    }

    /// @notice Unspent quote back into the lane: `drawn[lane]` falls by exactly what returns, so receipts are unchanged
    ///         and nothing is re-split as income (B8). Pulled with `transferFrom` from the executor.
    function refundBudget(Lane lane, uint256 amount) external nonReentrant {
        if (msg.sender != laneExecutor || msg.sender == address(0)) revert NotLaneExecutor();
        if (lane == Lane.CREATOR || lane == Lane.DIVIDENDS) revert LaneNotDrawable(lane);
        uint256 d = drawn[lane];
        if (amount > d) revert RefundExceedsDrawn(amount, d);
        drawn[lane] = d - amount;
        if (amount != 0) IERC20(quote).safeTransferFrom(msg.sender, address(this), amount);
        emit ExecutorRefund(msg.sender, lane, amount);
    }

    // ================================================================ redemption (R-ESC-2)
    /// @notice v4 unlock callback for the LOCKED path only. Outside the reentrancy lock; PoolManager only; only while
    ///         `_ensureLiquid` is waiting for it.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        bool expecting;
        bytes32 slot = EXPECTING_CALLBACK_SLOT;
        assembly ("memory-safe") {
            expecting := tload(slot)
            tstore(slot, 0)
        }
        if (!expecting) revert UnexpectedCallback();
        _burnAndTake(abi.decode(data, (uint256)));
        return "";
    }

    /// @dev Pay `amount` quote to `to`, redeeming only the shortfall of the ERC-20 balance from 6909 claims.
    function _pay(address to, uint256 amount) internal {
        uint256 bal = IERC20(quote).balanceOf(address(this));
        if (bal < amount) {
            uint256 shortfall = amount - bal;
            if (poolManager.exttload(IS_UNLOCKED_SLOT) != bytes32(0)) {
                _burnAndTake(shortfall); // inside someone else's unlock: the deltas net to zero on this escrow
            } else {
                bytes32 slot = EXPECTING_CALLBACK_SLOT;
                assembly ("memory-safe") {
                    tstore(slot, 1)
                }
                poolManager.unlock(abi.encode(shortfall));
            }
        }
        IERC20(quote).safeTransfer(to, amount);
    }

    function _burnAndTake(uint256 amount) internal {
        poolManager.burn(address(this), quoteId(), amount);
        poolManager.take(Currency.wrap(quote), address(this), amount);
    }

    // ================================================================ internals
    /// @dev (mode, accrued + carryIn, payees, bps) of `epoch`: live from the registry for the current epoch.
    function _epoch(uint256 epoch)
        internal
        view
        returns (PayoutMode mode, uint256 base, address[] memory payees, uint16[] memory bps)
    {
        if (address(token) == address(0)) revert NotBound();
        uint256 cur = currentEpoch;
        if (epoch > cur) revert BadEpoch(epoch);
        if (epoch == cur) {
            PayoutConfig memory c = creatorRegistry.configOf(address(token));
            mode = c.mode;
            base = creatorAccrued() - currentEpochStart + currentCarryIn;
            (payees, bps) = _legs(c);
        } else {
            ClosedEpoch storage ce = _closed[epoch];
            mode = ce.mode;
            base = ce.accrued + ce.carryIn;
            payees = ce.payees;
            bps = ce.bps;
        }
    }

    function _currentIdentityUndrawn(bytes32 identityKey) internal view returns (uint256) {
        if (address(token) == address(0)) return 0;
        if (creatorRegistry.configOf(address(token)).mode != PayoutMode.IDENTITY) return 0;
        if (creatorRegistry.identityKeyOf(address(token)) != identityKey) return 0;
        return creatorAccrued() - currentEpochStart + currentCarryIn - legDrawn[currentEpoch][0];
    }

    /// @dev WALLET = one leg at 10,000; SPLIT = its legs; IDENTITY = one (address 0) leg at 10,000.
    function _legs(PayoutConfig memory c) internal pure returns (address[] memory payees, uint16[] memory bps) {
        if (c.mode == PayoutMode.SPLIT) {
            uint256 n = c.split.length;
            payees = new address[](n);
            bps = new uint16[](n);
            for (uint256 i; i < n; ++i) {
                payees[i] = c.split[i].wallet;
                bps[i] = c.split[i].bps;
            }
        } else {
            payees = new address[](1);
            bps = new uint16[](1);
            payees[0] = c.mode == PayoutMode.WALLET ? c.wallet : address(0);
            bps[0] = BPS;
        }
    }
}
