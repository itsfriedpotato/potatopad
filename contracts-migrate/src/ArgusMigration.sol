// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @dev The Uniswap V3 pool surface the constructor checks. KAIRO's source pool: 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db.
interface IArgusSourcePool {
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// @dev ABI-identical to v4-core's PoolKey. Currency and IHooks are addresses on the wire. Used only to check a launch's pool id.
struct V4PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

/// @dev ABI-identical to Portal 9's LaunchRecord (contracts-portal9/src/types/ArgusV6Types.sol at the pinned commit).
struct Portal9LaunchRecord {
    address hook;
    address escrow;
    address locker;
    address quote;
    bytes32 poolId;
    uint256 positionId;
    int24 tickStart;
    int24 tickBond;
    bool tokenIsToken0;
}

/// @dev The Portal 9 surface this contract reads.
interface IArgusPortal9 {
    function poolManager() external view returns (address);
    function launches(address token) external view returns (Portal9LaunchRecord memory);
}

/// @title ArgusMigration
/// @notice Snapshot-gated escrow and claim contract for one token migration (C8: one contract per
///         migration, no factory, no proxy, no delegatecall, no selfdestruct).
/// @dev    Specified by docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v1.4_2026-11-02.md section 2; the R-x tags
///         below refer to it.
///
///         TRUST (AR-1): between withdrawDeposits and depositNewToken the owner holds the depositors'
///         value and nothing on-chain forces the new-token deposit. The owner also states each eligibility root and its
///         lateTotal; the contract can check neither against the chain, only that a later root never raises them.
///
///         HH5 (PRD v2.2): rateWad = floor(C * 1e18 / (D + L)), C the new tokens deposited, D the old tokens deposited on
///         time, L the latest eligibility root's lateTotal (old tokens held through the sale and not deposited). It is
///         new-token base units per old-token base unit, scaled by 1e18, the same for every old token held through the sale.
///         On-time claims draw only on D * rate (outstanding); late claims draw only on L * rate (lateReserve) and are paid
///         10,000 - latePenaltyBps of it; the penalty stays here. burnAll burns everything left at burnAt.
contract ArgusMigration is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Phase {
        Created,
        Open,
        Withdrawn,
        Claiming,
        Burned,
        Cancelled
    }

    uint256 public constant MAX_LATE_PENALTY_BPS = 5_000;
    uint256 private constant BPS = 10_000;
    uint256 private constant WAD = 1e18;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    /// @dev Portal 9's pool shape (ArgusV6Portal section 5 step 7): the dynamic-fee flag and tick spacing 200.
    uint24 private constant PORTAL9_DYNAMIC_FEE = 0x800000;
    int24 private constant PORTAL9_TICK_SPACING = 200;
    /// @notice HH3 (PRD v2.1): the most eligibility roots the owner can ever add.
    uint256 public constant MAX_ELIGIBILITY_ROOTS = 8;
    /// @notice HH3: the domain of an eligibility leaf, keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex,
    ///         account, amount)))). A snapshot leaf encodes two words and an eligibility leaf four, and each root's own index
    ///         is inside its leaves, so no proof for one tree verifies against another.
    bytes32 public constant ELIGIBILITY_TAG = keccak256("ArgusMigration.eligibility.v1");

    IERC20 public immutable oldToken;
    /// @notice USDC on Arc: the source pool's other token and the new token's launch quote (R-5).
    IERC20 public immutable quoteToken;
    /// @notice The old token's quoteToken pool, where the Safe's sale runs. Checked at construction; read by the tools.
    address public immutable sourcePool;
    /// @notice The Portal 9 Portal, the only source of the new token (R-5).
    address public immutable portal;
    uint64 public immutable depositDuration;
    uint64 public immutable claimDuration;
    uint64 public immutable cancelGrace;
    uint16 public immutable latePenaltyBps;

    Phase public phase;

    bytes32 public merkleRoot;
    uint64 public snapshotBlock;
    string public snapshotUri;

    uint256 public depositEnd;
    uint256 public claimStart;
    uint256 public burnAt;

    address public newToken;
    uint256 public rateWad;

    uint256 public totalDeposited;
    uint256 public withdrawnAmount;
    uint256 public totalRefunded;
    uint256 public newTokenDeposited;
    /// @notice New tokens reserved for on-time claims not yet paid. Set by depositNewToken to
    ///         floor(totalDeposited * rateWad / 1e18), which is an upper bound on the true sum of
    ///         per-holder floors: that sum cannot be computed without iterating. Each claim subtracts the
    ///         exact amount paid, so up to (depositor count - 1) base units of rounding dust stay reserved
    ///         until burnAll. Late claims never touch it.
    uint256 public outstanding;
    uint256 public totalClaimed;
    /// @notice HH5: L, the latest eligibility root's lateTotal when depositNewToken ran. The reserve is sized from it.
    uint256 public lateTotal;
    /// @notice HH5: floor(lateTotal * rateWad / 1e18), set by depositNewToken. Never changes afterwards.
    uint256 public lateReserveInitial;
    /// @notice HH5: the late reserve not yet drawn. Each late claim subtracts its full credited * rate (payout plus penalty), and
    ///         a claim whose draw is above it reverts, so the reserve can never be overdrawn. On-time claims never touch it.
    uint256 public lateReserve;
    /// @notice Old tokens late claimers sent to BURN_ADDRESS.
    uint256 public totalLateDeposited;
    uint256 public totalLatePaid;
    /// @notice HH5's 25% penalties, held for the burn. No function moves them except burnAll, which zeroes this.
    uint256 public totalPenaltyHeld;

    mapping(address holder => uint256 amount) public deposited;
    mapping(address holder => uint256 amount) public lateDeposited;
    mapping(address holder => bool done) public refunded;
    mapping(address holder => bool done) public claimed;

    /// @notice HH3 (C1) and HH6: a balance checkpoint. Each leaf is an account and the lowest old token it held from the window
    ///         start to the Safe's sale transaction (the snapshot's credit rules) plus what it had deposited on time, capped at its
    ///         snapshot amount and every earlier root. checkpointBlock is the sale's block. HH5: lateTotal is the sum over leaves of
    ///         max(0, amount - deposited), the L that sizes the late reserve.
    struct EligibilityRoot {
        bytes32 root;
        uint64 checkpointBlock;
        uint256 lateTotal;
    }

    /// @notice One account's leaf and proof in one eligibility root, given in root order to lateDepositAndClaim.
    struct EligibilityProof {
        uint256 amount;
        bytes32[] proof;
    }

    /// @notice Append-only. Nothing removes or replaces an entry.
    EligibilityRoot[] public eligibilityRoots;

    event DepositsOpened(bytes32 root, uint64 snapshotBlock, string uri, uint256 depositEnd);
    event Deposited(address indexed holder, uint256 credited, uint256 cumulative);
    event DepositsWithdrawn(address indexed to, uint256 amount);
    event MigrationCancelled(address indexed by, bool stale);
    event Refunded(address indexed holder, uint256 amount);
    event NewTokenDeposited(address indexed newToken, uint256 credited, uint256 rateWad, uint256 burnAt);
    event Claimed(address indexed holder, uint256 amount);
    /// @notice HH5: `oldIn` old tokens went to BURN_ADDRESS; `gross` = floor(oldIn * rateWad / 1e18) left the reserve, `payout` of it
    ///         went to the holder and `penalty` stays here for the burn.
    event LateClaimed(address indexed holder, uint256 oldIn, uint256 gross, uint256 payout, uint256 penalty);
    event Burned(uint256 oldAmount, uint256 newAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event EligibilityRootAdded(uint256 indexed index, bytes32 root, uint64 checkpointBlock, uint256 lateTotal);

    error ZeroAddress();
    error ZeroDuration();
    error PenaltyTooHigh(uint256 penaltyBps);
    error WrongPhase(Phase current);
    error ZeroRoot();
    error DepositWindowClosed(uint256 depositEnd);
    error DepositWindowStillOpen(uint256 depositEnd);
    error InvalidProof();
    error ExceedsSnapshotBalance(uint256 cumulative, uint256 snapshotBalance);
    error ZeroAmount();
    error InvalidRecipient();
    error CancelGraceNotOver(uint256 cancelableAt);
    error NothingToRefund();
    error AlreadyRefunded();
    error InvalidNewToken();
    error ZeroRate();
    error RateMismatch(uint256 stated, uint256 computed);
    error NothingToMigrate();
    error ClaimWindowClosed(uint256 burnAt);
    error ClaimWindowStillOpen(uint256 burnAt);
    error NothingToClaim();
    error AlreadyClaimed();
    error ZeroPayout();
    error InvalidSourcePool(address token0, address token1);
    error InvalidPortal();
    error NotAPortal9Launch(address token);
    error WrongLaunchQuote(address quote);
    error LaunchPoolMismatch(bytes32 expected, bytes32 derived);
    error ProtectedToken();
    error RenounceDisabled();
    error TooManyEligibilityRoots();
    error CheckpointBeforeSnapshot(uint64 checkpointBlock, uint64 snapshotBlock);
    error CheckpointNotPast(uint64 checkpointBlock, uint256 currentBlock);
    error NoEligibilityRoot();
    error EligibilityProofCount(uint256 given, uint256 required);
    error InvalidEligibilityProof(uint256 index);
    error ExceedsEligibleBalance(uint256 limit, uint256 alreadyDeposited, uint256 requested);
    error LateTotalRises(uint256 previous, uint256 stated);
    error LateReserveExhausted(uint256 remaining, uint256 required);

    modifier inPhase(Phase required) {
        if (phase != required) revert WrongPhase(phase);
        _;
    }

    /// @dev Owner-has-code (C9) and the expected addresses (R-13) are enforced by the deploy script, not here: PRD 2.1
    ///      keeps the constructor chain-agnostic. Ownable refuses a zero owner; it is checked first here for one error
    ///      shape.
    constructor(
        address oldToken_,
        address quoteToken_,
        address sourcePool_,
        address portal_,
        address initialOwner_,
        uint64 depositDuration_,
        uint64 claimDuration_,
        uint16 latePenaltyBps_,
        uint64 cancelGrace_
    ) Ownable(_nonZero(initialOwner_)) {
        if (oldToken_ == address(0) || quoteToken_ == address(0) || sourcePool_ == address(0) || portal_ == address(0)) {
            revert ZeroAddress();
        }
        if (depositDuration_ == 0 || claimDuration_ == 0 || cancelGrace_ == 0) revert ZeroDuration();
        if (latePenaltyBps_ > MAX_LATE_PENALTY_BPS) revert PenaltyTooHigh(latePenaltyBps_);

        _checkSourcePool(sourcePool_, oldToken_, quoteToken_);
        _checkPortal(portal_);
        oldToken = IERC20(oldToken_);
        quoteToken = IERC20(quoteToken_);
        sourcePool = sourcePool_;
        portal = portal_;
        depositDuration = depositDuration_;
        claimDuration = claimDuration_;
        latePenaltyBps = latePenaltyBps_;
        cancelGrace = cancelGrace_;
    }

    // ---------------------------------------------------------------------------------------------
    // Deposit window
    // ---------------------------------------------------------------------------------------------

    /// @notice R-1. Posts the snapshot and starts the deposit clock. Callable once.
    function openDeposits(bytes32 root, uint64 snapshotBlock_, string calldata uri)
        external
        onlyOwner
        inPhase(Phase.Created)
    {
        if (root == bytes32(0)) revert ZeroRoot();
        // HH3: a checkpoint added before the snapshot was posted must not predate it.
        for (uint256 i; i < eligibilityRoots.length; i++) {
            uint64 b = eligibilityRoots[i].checkpointBlock;
            if (b < snapshotBlock_) revert CheckpointBeforeSnapshot(b, snapshotBlock_);
        }
        merkleRoot = root;
        snapshotBlock = snapshotBlock_;
        snapshotUri = uri;
        depositEnd = block.timestamp + depositDuration;
        phase = Phase.Open;
        emit DepositsOpened(root, snapshotBlock_, uri, depositEnd);
    }

    /// @notice R-2. Deposits are final (D1): the only way back is a cancel, which refunds everyone.
    function deposit(uint256 amount, uint256 snapshotBalance, bytes32[] calldata proof)
        external
        nonReentrant
        inPhase(Phase.Open)
    {
        if (block.timestamp >= depositEnd) revert DepositWindowClosed(depositEnd);
        _verify(msg.sender, snapshotBalance, proof);

        uint256 credited = _pull(oldToken, amount);
        uint256 cumulative = deposited[msg.sender] + credited;
        // R-7's lateDeposited term is absent here because it is always zero while Open.
        if (cumulative > snapshotBalance) revert ExceedsSnapshotBalance(cumulative, snapshotBalance);

        deposited[msg.sender] = cumulative;
        totalDeposited += credited;
        emit Deposited(msg.sender, credited, cumulative);
    }

    /// @notice R-3. Moves the entire old-token balance, including anything sent directly, to `to`.
    function withdrawDeposits(address to) external onlyOwner nonReentrant inPhase(Phase.Open) {
        if (block.timestamp < depositEnd) revert DepositWindowStillOpen(depositEnd);
        if (to == address(0) || to == address(this)) revert InvalidRecipient();

        uint256 amount = oldToken.balanceOf(address(this));
        withdrawnAmount = amount;
        phase = Phase.Withdrawn;
        if (amount != 0) oldToken.safeTransfer(to, amount);
        emit DepositsWithdrawn(to, amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Cancellation
    // ---------------------------------------------------------------------------------------------

    /// @notice R-4 / Y1. Owner cancel, in Created or Open, at any time including before depositEnd. Impossible after
    ///         withdrawDeposits.
    function cancel() external onlyOwner {
        if (phase != Phase.Created && phase != Phase.Open) revert WrongPhase(phase);
        phase = Phase.Cancelled;
        emit MigrationCancelled(msg.sender, false);
    }

    /// @notice R-4 / C5. Anyone may cancel if the owner has not withdrawn cancelGrace after the deadline.
    function cancelStale() external inPhase(Phase.Open) {
        uint256 cancelableAt = depositEnd + cancelGrace;
        if (block.timestamp < cancelableAt) revert CancelGraceNotOver(cancelableAt);
        phase = Phase.Cancelled;
        emit MigrationCancelled(msg.sender, true);
    }

    /// @notice R-4. Pull refund of the caller's whole deposit, once.
    function refund() external nonReentrant inPhase(Phase.Cancelled) {
        uint256 amount = deposited[msg.sender];
        if (amount == 0) revert NothingToRefund();
        if (refunded[msg.sender]) revert AlreadyRefunded();

        refunded[msg.sender] = true;
        totalRefunded += amount;
        oldToken.safeTransfer(msg.sender, amount);
        emit Refunded(msg.sender, amount);
    }

    // ---------------------------------------------------------------------------------------------
    // New token and claims
    // ---------------------------------------------------------------------------------------------

    /// @notice R-5 and HH5. Pulls the new token (C, the balance delta), fixes the rate from C, D and the latest eligibility root's
    ///         lateTotal L, ring-fences D * rate for on-time claims and L * rate for late claims, and starts the claim clock (C6).
    /// @param rateWad_ The rate the signer expects: it must equal floor(C * 1e18 / (D + L)), or the call reverts (RateMismatch). It is
    ///        not an input to anything: the rate is the contract's own arithmetic, and this makes the signed transaction state it.
    /// @dev   The rate is a floor, so C - outstanding - lateReserve is at most (D + L) / 1e18 + 2 base units of dust, which stays
    ///        here for burnAll. That replaces M1.11's MAX_INITIAL_SURPLUS_BPS: a typed rate can no longer strand anything.
    function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)
        external
        onlyOwner
        nonReentrant
        inPhase(Phase.Withdrawn)
    {
        if (newToken_ == address(0) || newToken_ == address(oldToken) || newToken_ == address(quoteToken)) {
            revert InvalidNewToken();
        }
        uint256 n = eligibilityRoots.length;
        if (n == 0) revert NoEligibilityRoot();
        uint256 late = eligibilityRoots[n - 1].lateTotal;
        uint256 d = totalDeposited;
        if (d + late == 0) revert NothingToMigrate();
        _launchPoolKey(newToken_);

        uint256 credited = _pull(IERC20(newToken_), amount);
        uint256 rate = Math.mulDiv(credited, WAD, d + late, Math.Rounding.Floor);
        if (rate == 0) revert ZeroRate();
        if (rate != rateWad_) revert RateMismatch(rateWad_, rate);

        newToken = newToken_;
        rateWad = rate;
        newTokenDeposited = credited;
        outstanding = Math.mulDiv(d, rate, WAD, Math.Rounding.Floor);
        lateTotal = late;
        uint256 reserve = Math.mulDiv(late, rate, WAD, Math.Rounding.Floor);
        lateReserveInitial = reserve;
        lateReserve = reserve;
        claimStart = block.timestamp;
        burnAt = block.timestamp + claimDuration;
        phase = Phase.Claiming;
        emit NewTokenDeposited(newToken_, credited, rate, burnAt);
    }

    /// @notice R-6. Pays floor(deposited * rateWad / 1e18), once, from outstanding only. Open to contracts by design.
    function claim() external nonReentrant inPhase(Phase.Claiming) {
        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        if (claimed[msg.sender]) revert AlreadyClaimed();

        uint256 entitlement = Math.mulDiv(deposited[msg.sender], rateWad, WAD, Math.Rounding.Floor);
        if (entitlement == 0) revert NothingToClaim();

        claimed[msg.sender] = true;
        outstanding -= entitlement;
        totalClaimed += entitlement;
        IERC20(newToken).safeTransfer(msg.sender, entitlement);
        emit Claimed(msg.sender, entitlement);
    }

    /// @notice R-7 under HH5. A snapshot holder who missed the window sends old tokens to BURN_ADDRESS and is paid from the late
    ///         reserve at the on-time rate less latePenaltyBps: gross = floor(credited * rateWad / 1e18) leaves the reserve,
    ///         payout = floor(gross * (10,000 - latePenaltyBps) / 10,000) goes to the caller, and gross - payout stays here for
    ///         burnAll. No swap, no price, no slippage: the payout is fixed when depositNewToken runs.
    ///         HH3 (C1): the caller can late-claim at most its limit, the minimum of its snapshot balance and its amount in every
    ///         eligibility root, less everything it has already deposited (on time and late). An added root can only lower it.
    ///         The reserve can never be overdrawn: a draw above what is left reverts (LateReserveExhausted). With the tools' L (the
    ///         sum of every quota) that never happens, since a sum of floors is at most the floor of the sum.
    /// @param eligibility One leaf and proof per eligibility root, in root order. Every root must be proven.
    function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] calldata proof, EligibilityProof[] calldata eligibility)
        external
        nonReentrant
        inPhase(Phase.Claiming)
    {
        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        uint256 limit = _lateLimit(msg.sender, snapshotBalance, proof, eligibility);

        uint256 credited = _pull(oldToken, amount);
        uint256 already = deposited[msg.sender] + lateDeposited[msg.sender];
        if (already > limit || credited > limit - already) revert ExceedsEligibleBalance(limit, already, credited);

        uint256 gross = Math.mulDiv(credited, rateWad, WAD, Math.Rounding.Floor);
        uint256 payout = Math.mulDiv(gross, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);
        if (payout == 0) revert ZeroPayout();
        uint256 remaining = lateReserve;
        if (gross > remaining) revert LateReserveExhausted(remaining, gross);
        uint256 penalty = gross - payout;

        lateDeposited[msg.sender] += credited;
        totalLateDeposited += credited;
        lateReserve = remaining - gross;
        totalLatePaid += payout;
        totalPenaltyHeld += penalty;
        oldToken.safeTransfer(BURN_ADDRESS, credited);
        IERC20(newToken).safeTransfer(msg.sender, payout);
        emit LateClaimed(msg.sender, credited, gross, payout, penalty);
    }

    /// @notice R-8. After the claim window anyone sends everything left to the burn address: unclaimed on-time entitlements,
    ///         the unclaimed late reserve, the held penalties and the rounding dust (A6, AR-6, HH5).
    function burnAll() external nonReentrant inPhase(Phase.Claiming) {
        if (block.timestamp < burnAt) revert ClaimWindowStillOpen(burnAt);

        IERC20 newToken_ = IERC20(newToken);
        uint256 oldAmount = oldToken.balanceOf(address(this));
        uint256 newAmount = newToken_.balanceOf(address(this));

        outstanding = 0;
        lateReserve = 0;
        totalPenaltyHeld = 0;
        phase = Phase.Burned;
        if (oldAmount != 0) oldToken.safeTransfer(BURN_ADDRESS, oldAmount);
        if (newAmount != 0) newToken_.safeTransfer(BURN_ADDRESS, newAmount);
        emit Burned(oldAmount, newAmount);
    }

    // ---------------------------------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------------------------------

    /// @notice R-9. Recovers a foreign token sent by mistake. Never oldToken or newToken (R-10). HH5: quoteToken is no longer
    ///         protected, because no late claim holds it any more; USDC sent here by mistake would otherwise be stranded for good.
    function rescue(address token, address to) external onlyOwner nonReentrant {
        if (token == address(oldToken) || token == newToken) revert ProtectedToken();
        if (to == address(0) || to == address(this)) revert InvalidRecipient();

        uint256 amount = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransfer(to, amount);
        emit Rescued(token, to, amount);
    }

    /// @notice HH3 (C1). Adds a balance checkpoint. Append-only, at most MAX_ELIGIBILITY_ROOTS, from deployment until the claim
    ///         window closes. checkpointBlock is at or after the snapshot block and already mined. The contract can't check a
    ///         root's contents, but because a late claim is held to the minimum over every root, a root can only lower limits.
    ///         HH5: lateTotal_ is the root's L; a later root may not state a larger one (LateTotalRises). depositNewToken reads the
    ///         latest root's; one added after it changes nothing already reserved, and can only lower limits.
    function addEligibilityRoot(bytes32 root, uint64 checkpointBlock, uint256 lateTotal_) external onlyOwner {
        Phase p = phase;
        if (p == Phase.Burned || p == Phase.Cancelled) revert WrongPhase(p);
        if (p == Phase.Claiming && block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        if (root == bytes32(0)) revert ZeroRoot();
        uint256 index = eligibilityRoots.length;
        if (index >= MAX_ELIGIBILITY_ROOTS) revert TooManyEligibilityRoots();
        // snapshotBlock is 0 until openDeposits, which then refuses a snapshot after any checkpoint already added.
        if (checkpointBlock < snapshotBlock) revert CheckpointBeforeSnapshot(checkpointBlock, snapshotBlock);
        if (checkpointBlock >= block.number) revert CheckpointNotPast(checkpointBlock, block.number);
        if (index != 0) {
            uint256 previous = eligibilityRoots[index - 1].lateTotal;
            if (lateTotal_ > previous) revert LateTotalRises(previous, lateTotal_);
        }
        eligibilityRoots.push(EligibilityRoot({root: root, checkpointBlock: checkpointBlock, lateTotal: lateTotal_}));
        emit EligibilityRootAdded(index, root, checkpointBlock, lateTotal_);
    }

    /// @notice R-11. Ownership moves only through Ownable2Step.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------------------------------------
    // Views (R-12). Every counter above is public: rateWad, outstanding, lateTotal, lateReserveInitial, lateReserve.
    // ---------------------------------------------------------------------------------------------

    /// @notice What claim() would pay `holder` right now: zero outside the live claim window, for a holder
    ///         who has already claimed, and for one with no on-time deposit.
    function entitlementOf(address holder) external view returns (uint256) {
        if (phase != Phase.Claiming || block.timestamp >= burnAt || claimed[holder]) return 0;
        return Math.mulDiv(deposited[holder], rateWad, WAD, Math.Rounding.Floor);
    }

    /// @notice HH5: what lateDepositAndClaim would do with `oldIn` credited old tokens at the fixed rate: the reserve draw, the
    ///         caller's payout and the penalty kept. Zero before depositNewToken. It does not check limits or the reserve.
    function latePayoutOf(uint256 oldIn) external view returns (uint256 gross, uint256 payout, uint256 penalty) {
        gross = Math.mulDiv(oldIn, rateWad, WAD, Math.Rounding.Floor);
        payout = Math.mulDiv(gross, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);
        penalty = gross - payout;
    }

    /// @notice HH5: the latest eligibility root's lateTotal, the L depositNewToken would use now. Reverts before any root.
    function latestLateTotal() external view returns (uint256) {
        uint256 n = eligibilityRoots.length;
        if (n == 0) revert NoEligibilityRoot();
        return eligibilityRoots[n - 1].lateTotal;
    }

    /// @notice HH3: how many eligibility roots exist.
    function eligibilityRootCount() external view returns (uint256) {
        return eligibilityRoots.length;
    }

    /// @notice HH3: what lateDepositAndClaim would hold `holder` to, from the same proofs. Reverts exactly as it would on a bad
    ///         or missing proof or before any root exists. `available` is limit less everything already deposited, floored at 0.
    function lateClaimLimit(
        address holder,
        uint256 snapshotBalance,
        bytes32[] calldata proof,
        EligibilityProof[] calldata eligibility
    ) external view returns (uint256 limit, uint256 alreadyDeposited, uint256 available) {
        limit = _lateLimit(holder, snapshotBalance, proof, eligibility);
        alreadyDeposited = deposited[holder] + lateDeposited[holder];
        available = alreadyDeposited >= limit ? 0 : limit - alreadyDeposited;
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    /// @dev HH3: min(snapshot balance, every eligibility root's amount), each proven.
    function _lateLimit(
        address holder,
        uint256 snapshotBalance,
        bytes32[] calldata proof,
        EligibilityProof[] calldata eligibility
    ) private view returns (uint256 limit) {
        uint256 n = eligibilityRoots.length;
        if (n == 0) revert NoEligibilityRoot();
        _verify(holder, snapshotBalance, proof);
        if (eligibility.length != n) revert EligibilityProofCount(eligibility.length, n);
        limit = snapshotBalance;
        for (uint256 i; i < n; i++) {
            uint256 a = eligibility[i].amount;
            bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, i, holder, a))));
            if (!MerkleProof.verifyCalldata(eligibility[i].proof, eligibilityRoots[i].root, leaf)) {
                revert InvalidEligibilityProof(i);
            }
            if (a < limit) limit = a;
        }
    }

    /// @dev R-5. The Portal is the pinned source of truth for what a launch is: a token with no record, a record still being
    ///      written (its pool id is set last) or another quote is refused. The key is rebuilt the way the Portal builds it
    ///      and must hash to the recorded pool id, so a token that isn't a launch with the Portal's own pool is refused.
    function _launchPoolKey(address token) private view {
        Portal9LaunchRecord memory r = IArgusPortal9(portal).launches(token);
        if (r.poolId == bytes32(0)) revert NotAPortal9Launch(token);
        address quote = address(quoteToken);
        if (r.quote != quote) revert WrongLaunchQuote(r.quote);
        bool quoteIs0 = quote < token;
        V4PoolKey memory key = V4PoolKey({
            currency0: quoteIs0 ? quote : token,
            currency1: quoteIs0 ? token : quote,
            fee: PORTAL9_DYNAMIC_FEE,
            tickSpacing: PORTAL9_TICK_SPACING,
            hooks: r.hook
        });
        bytes32 derived = keccak256(abi.encode(key));
        if (derived != r.poolId) revert LaunchPoolMismatch(r.poolId, derived);
    }

    /// @dev OpenZeppelin StandardMerkleTree leaf for ["address","uint256"].
    function _verify(address holder, uint256 snapshotBalance, bytes32[] calldata proof) private view {
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(holder, snapshotBalance))));
        if (!MerkleProof.verifyCalldata(proof, merkleRoot, leaf)) revert InvalidProof();
    }

    /// @dev Pulls from the caller and returns the balance delta, so fee-on-transfer tokens credit what
    ///      actually arrived. A zero credit is refused: it can only be a mistake or a no-op event.
    function _pull(IERC20 token, uint256 amount) private returns (uint256 credited) {
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        credited = token.balanceOf(address(this)) - before;
        if (credited == 0) revert ZeroAmount();
    }

    /// @dev v1.4 2.1: the pool's two tokens must be exactly oldToken and quoteToken, in either order.
    function _checkSourcePool(address pool, address old, address quote) private view {
        address token0 = IArgusSourcePool(pool).token0();
        address token1 = IArgusSourcePool(pool).token1();
        bool oldIs0 = token0 == old && token1 == quote;
        if (old == quote || (!oldIs0 && !(token0 == quote && token1 == old))) revert InvalidSourcePool(token0, token1);
    }

    /// @dev The Portal must answer poolManager() with a contract. Nothing here uses the manager since HH5; the check stays as a
    ///      cheap proof that `portal_` is a Portal, beside the deploy script's pin (R-13).
    function _checkPortal(address portal_) private view {
        if (IArgusPortal9(portal_).poolManager().code.length == 0) revert InvalidPortal();
    }

    function _nonZero(address account) private pure returns (address) {
        if (account == address(0)) revert ZeroAddress();
        return account;
    }
}
