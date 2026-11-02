// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title ArgusMigration
/// @notice Snapshot-gated escrow and claim contract for one token migration (C8: one contract per
///         migration, no factory, no proxy, no delegatecall, no selfdestruct).
/// @dev    Specified by docs/migrate/ARGUS_MIGRATE_PRD_FINAL_v1.0_2026-11-02.md section 2; the R-x tags
///         below refer to it.
///
///         TRUST (AR-1): between withdrawDeposits and depositNewToken the owner holds the depositors'
///         value and nothing on-chain forces the new-token deposit. The owner also chooses rateWad.
///
///         rateWad is new-token base units per old-token base units, scaled by 1e18. It is a ratio of raw
///         amounts, so a decimals difference between the two tokens is carried inside the rate.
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
    /// @notice The share of a new-token deposit that may sit above on-time coverage. A rate typed too high
    ///         reverts on coverage, but one typed too low would otherwise pass and strand the difference for
    ///         the burn, irreversibly. When `amount` is everything the owner holds, this refuses a rate more than
    ///         1.25x too low. A smaller error still passes, and so does any error when `amount` was itself derived
    ///         from the wrong rate: topUp never raises a rate, so the runbook must check rateWad before signing.
    ///         It limits the deposit only: topUp can still fund a larger late reserve, on purpose and in the open.
    uint256 public constant MAX_INITIAL_SURPLUS_BPS = 2_000;
    uint256 private constant BPS = 10_000;
    uint256 private constant WAD = 1e18;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    IERC20 public immutable oldToken;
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
    uint256 public totalToppedUp;
    /// @notice New tokens reserved for on-time claims not yet paid. Set by depositNewToken to
    ///         floor(totalDeposited * rateWad / 1e18), which is an upper bound on the true sum of
    ///         per-holder floors: that sum cannot be computed without iterating. Each claim subtracts the
    ///         exact amount paid, so up to (depositor count - 1) base units of rounding dust stay reserved
    ///         until burnAll.
    uint256 public outstanding;
    uint256 public totalClaimed;
    uint256 public totalLateDeposited;
    uint256 public totalLatePaid;

    mapping(address holder => uint256 amount) public deposited;
    mapping(address holder => uint256 amount) public lateDeposited;
    mapping(address holder => bool done) public refunded;
    mapping(address holder => bool done) public claimed;

    event DepositsOpened(bytes32 root, uint64 snapshotBlock, string uri, uint256 depositEnd);
    event Deposited(address indexed holder, uint256 credited, uint256 cumulative);
    event DepositsWithdrawn(address indexed to, uint256 amount);
    event MigrationCancelled(address indexed by, bool stale);
    event Refunded(address indexed holder, uint256 amount);
    event NewTokenDeposited(address indexed newToken, uint256 credited, uint256 rateWad, uint256 burnAt);
    event ToppedUp(address indexed from, uint256 credited);
    event Claimed(address indexed holder, uint256 amount);
    event LateClaimed(address indexed holder, uint256 oldIn, uint256 newOut);
    event Burned(uint256 oldAmount, uint256 newAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);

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
    error InsufficientCoverage(uint256 credited, uint256 required);
    error ExcessiveSurplus(uint256 credited, uint256 required);
    error ClaimWindowClosed(uint256 burnAt);
    error ClaimWindowStillOpen(uint256 burnAt);
    error NothingToClaim();
    error AlreadyClaimed();
    error ZeroPayout();
    error LateReserveExhausted(uint256 available, uint256 needed);
    error ProtectedToken();
    error RenounceDisabled();

    modifier inPhase(Phase required) {
        if (phase != required) revert WrongPhase(phase);
        _;
    }

    /// @dev Owner-has-code (C9) is enforced by the deploy script, not here: PRD 2.1 keeps the constructor
    ///      chain-agnostic. Ownable refuses a zero owner; it is checked first here for one error shape.
    constructor(
        address oldToken_,
        address initialOwner_,
        uint64 depositDuration_,
        uint64 claimDuration_,
        uint16 latePenaltyBps_,
        uint64 cancelGrace_
    ) Ownable(_nonZero(initialOwner_)) {
        if (oldToken_ == address(0)) revert ZeroAddress();
        if (depositDuration_ == 0 || claimDuration_ == 0 || cancelGrace_ == 0) revert ZeroDuration();
        if (latePenaltyBps_ > MAX_LATE_PENALTY_BPS) revert PenaltyTooHigh(latePenaltyBps_);
        oldToken = IERC20(oldToken_);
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

    /// @notice R-4. Owner cancel, in Created or Open. Impossible after withdrawDeposits.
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

    /// @notice R-5. Pulls the new token, fixes the rate and starts the claim clock (C6).
    function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)
        external
        onlyOwner
        nonReentrant
        inPhase(Phase.Withdrawn)
    {
        if (newToken_ == address(0) || newToken_ == address(oldToken)) revert InvalidNewToken();
        if (rateWad_ == 0) revert ZeroRate();

        uint256 credited = _pull(IERC20(newToken_), amount);
        uint256 required = Math.mulDiv(totalDeposited, rateWad_, WAD, Math.Rounding.Ceil);
        if (credited < required) revert InsufficientCoverage(credited, required);
        // With no on-time deposits there is nothing to check a rate against, and refusing would strand the
        // migration in Withdrawn: every token is surplus by definition (D2).
        if (totalDeposited != 0 && credited - required > Math.mulDiv(credited, MAX_INITIAL_SURPLUS_BPS, BPS)) {
            revert ExcessiveSurplus(credited, required);
        }

        newToken = newToken_;
        rateWad = rateWad_;
        newTokenDeposited = credited;
        outstanding = Math.mulDiv(totalDeposited, rateWad_, WAD, Math.Rounding.Floor);
        claimStart = block.timestamp;
        burnAt = block.timestamp + claimDuration;
        phase = Phase.Claiming;
        emit NewTokenDeposited(newToken_, credited, rateWad_, burnAt);
    }

    /// @notice R-5. Anyone may add new tokens; they fund late claims and are never owed back.
    function topUp(uint256 amount) external nonReentrant inPhase(Phase.Claiming) {
        uint256 credited = _pull(IERC20(newToken), amount);
        totalToppedUp += credited;
        emit ToppedUp(msg.sender, credited);
    }

    /// @notice R-6. Pays floor(deposited * rateWad / 1e18), once. Open to contracts by design.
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

    /// @notice R-7. Late deposit against the same snapshot, paid at the penalty out of the surplus above
    ///         `outstanding` (C4), so a late claim can never short an on-time depositor. The old tokens
    ///         stay here until burnAll.
    function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] calldata proof)
        external
        nonReentrant
        inPhase(Phase.Claiming)
    {
        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        _verify(msg.sender, snapshotBalance, proof);

        uint256 credited = _pull(oldToken, amount);
        uint256 lateCumulative = lateDeposited[msg.sender] + credited;
        uint256 cumulative = deposited[msg.sender] + lateCumulative;
        if (cumulative > snapshotBalance) revert ExceedsSnapshotBalance(cumulative, snapshotBalance);

        uint256 payout = _lateQuote(credited);
        if (payout == 0) revert ZeroPayout();
        uint256 available = lateReserve();
        if (available < payout) revert LateReserveExhausted(available, payout);

        lateDeposited[msg.sender] = lateCumulative;
        totalLateDeposited += credited;
        totalLatePaid += payout;
        IERC20(newToken).safeTransfer(msg.sender, payout);
        emit LateClaimed(msg.sender, credited, payout);
    }

    /// @notice R-8. After the claim window anyone sends everything left to the burn address. Unclaimed
    ///         on-time entitlements go with it (A6, AR-6).
    function burnAll() external nonReentrant inPhase(Phase.Claiming) {
        if (block.timestamp < burnAt) revert ClaimWindowStillOpen(burnAt);

        IERC20 newToken_ = IERC20(newToken);
        uint256 oldAmount = oldToken.balanceOf(address(this));
        uint256 newAmount = newToken_.balanceOf(address(this));

        outstanding = 0;
        phase = Phase.Burned;
        if (oldAmount != 0) oldToken.safeTransfer(BURN_ADDRESS, oldAmount);
        if (newAmount != 0) newToken_.safeTransfer(BURN_ADDRESS, newAmount);
        emit Burned(oldAmount, newAmount);
    }

    // ---------------------------------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------------------------------

    /// @notice R-9. Recovers a foreign token sent by mistake. Never oldToken, never newToken (R-10).
    function rescue(address token, address to) external onlyOwner nonReentrant {
        if (token == address(oldToken) || token == newToken) revert ProtectedToken();
        if (to == address(0) || to == address(this)) revert InvalidRecipient();

        uint256 amount = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransfer(to, amount);
        emit Rescued(token, to, amount);
    }

    /// @notice R-11. Ownership moves only through Ownable2Step.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------------------------------------
    // Views (R-12). Every counter above is public.
    // ---------------------------------------------------------------------------------------------

    /// @notice What claim() would pay `holder` right now: zero outside the live claim window, for a holder
    ///         who has already claimed, and for one with no on-time deposit.
    function entitlementOf(address holder) external view returns (uint256) {
        if (phase != Phase.Claiming || block.timestamp >= burnAt || claimed[holder]) return 0;
        return Math.mulDiv(deposited[holder], rateWad, WAD, Math.Rounding.Floor);
    }

    /// @notice What a late deposit crediting `amount` old tokens would pay right now, before the reserve
    ///         check. Zero outside the live claim window. For a fee-on-transfer old token pass the amount
    ///         that will be credited, not the amount sent.
    function lateQuote(uint256 amount) external view returns (uint256) {
        if (phase != Phase.Claiming || block.timestamp >= burnAt) return 0;
        return _lateQuote(amount);
    }

    /// @notice New tokens available to late claims right now: the balance above `outstanding`. Zero outside
    ///         the live claim window, matching entitlementOf and lateQuote.
    function lateReserve() public view returns (uint256) {
        if (phase != Phase.Claiming || block.timestamp >= burnAt) return 0;
        uint256 balance = IERC20(newToken).balanceOf(address(this));
        return balance > outstanding ? balance - outstanding : 0;
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    function _lateQuote(uint256 credited) private view returns (uint256) {
        uint256 atFullRate = Math.mulDiv(credited, rateWad, WAD, Math.Rounding.Floor);
        return Math.mulDiv(atFullRate, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);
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

    function _nonZero(address account) private pure returns (address) {
        if (account == address(0)) revert ZeroAddress();
        return account;
    }
}
