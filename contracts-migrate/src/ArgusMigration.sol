// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @dev The Uniswap V3 pool surface R-7's sell uses. KAIRO's source pool: 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db.
interface IArgusSourcePool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @dev ABI-identical to v4-core's PoolKey and SwapParams. Currency and IHooks are addresses on the wire.
struct V4PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct V4SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

/// @dev The v4 PoolManager surface R-7's buy uses. The returned delta packs amount0 (high 128 bits) and amount1 (low 128).
interface IArgusPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData) external returns (int256 delta);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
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
    ///         from the wrong rate, so the runbook must check rateWad before signing.
    uint256 public constant MAX_INITIAL_SURPLUS_BPS = 2_000;
    uint256 private constant BPS = 10_000;
    uint256 private constant WAD = 1e18;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    /// @dev Portal 9's pool shape (ArgusV6Portal section 5 step 7): the dynamic-fee flag and tick spacing 200.
    uint24 private constant PORTAL9_DYNAMIC_FEE = 0x800000;
    int24 private constant PORTAL9_TICK_SPACING = 200;
    /// @dev TickMath's bounds, one inside: both V3 and v4 refuse the bound itself. A swap is stopped early only by running
    ///      out of liquidity, and each callback refuses a partial fill, so the limit is no slippage control. Min-outs are.
    uint160 private constant MIN_SQRT_PRICE_PLUS_1 = 4295128740;
    uint160 private constant MAX_SQRT_PRICE_MINUS_1 = 1461446703485210103287273052203988822378723970341;
    /// @notice HH3 (PRD v2.1): the most eligibility roots the owner can ever add.
    uint256 public constant MAX_ELIGIBILITY_ROOTS = 8;
    /// @notice HH3: the domain of an eligibility leaf, keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex,
    ///         account, amount)))). A snapshot leaf encodes two words and an eligibility leaf four, and each root's own index
    ///         is inside its leaves, so no proof for one tree verifies against another.
    bytes32 public constant ELIGIBILITY_TAG = keccak256("ArgusMigration.eligibility.v1");

    IERC20 public immutable oldToken;
    /// @notice USDC on Arc. The currency between the source pool and the new token's Portal 9 pool (Y6).
    IERC20 public immutable quoteToken;
    /// @notice The old token's quoteToken pool, the only pool R-7 sells into.
    address public immutable sourcePool;
    /// @notice The Portal 9 Portal, the only source of the new token's pool (R-5).
    address public immutable portal;
    /// @notice The Portal's v4 PoolManager, read once at construction. The only venue R-7 buys on.
    address public immutable poolManager;
    /// @dev True when oldToken is the source pool's token0, so a sell is zeroForOne.
    bool private immutable _sellIsZeroForOne;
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
    /// @notice The new token's Portal 9 pool, stored by depositNewToken. R-7's only buy venue.
    V4PoolKey public newTokenPoolKey;
    /// @notice New tokens reserved for on-time claims not yet paid. Set by depositNewToken to
    ///         floor(totalDeposited * rateWad / 1e18), which is an upper bound on the true sum of
    ///         per-holder floors: that sum cannot be computed without iterating. Each claim subtracts the
    ///         exact amount paid, so up to (depositor count - 1) base units of rounding dust stay reserved
    ///         until burnAll.
    uint256 public outstanding;
    uint256 public totalClaimed;
    uint256 public totalLateDeposited;
    uint256 public totalLatePaid;
    /// @notice R-7's penalties, held for the burn. No function moves them except burnAll, which zeroes this.
    uint256 public totalPenaltyHeld;

    mapping(address holder => uint256 amount) public deposited;
    mapping(address holder => uint256 amount) public lateDeposited;
    mapping(address holder => bool done) public refunded;
    mapping(address holder => bool done) public claimed;

    /// @notice HH3 (C1): a balance checkpoint. Each leaf is an account and the old token it held at the end of checkpointBlock
    ///         (the snapshot's credit rules) plus what it had deposited here by then.
    struct EligibilityRoot {
        bytes32 root;
        uint64 checkpointBlock;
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
    event LateClaimed(address indexed holder, uint256 oldIn, uint256 usdcMid, uint256 newGross, uint256 payout, uint256 penalty);
    event Burned(uint256 oldAmount, uint256 newAmount);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event EligibilityRootAdded(uint256 indexed index, bytes32 root, uint64 checkpointBlock);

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
    error InvalidSourcePool(address token0, address token1);
    error InvalidPortal();
    error NotAPortal9Launch(address token);
    error WrongLaunchQuote(address quote);
    error LaunchPoolMismatch(bytes32 expected, bytes32 derived);
    error DeadlineExpired(uint256 deadline);
    error UsdcOutTooLow(uint256 usdcOut, uint256 minUsdcOut);
    error NewOutTooLow(uint256 payout, uint256 minNewOut);
    error NotSourcePool(address caller);
    error NotPoolManager(address caller);
    error NoSwapInFlight();
    error PartialSell(int256 owed, uint256 expected);
    error PartialBuy(int256 quoteDelta, int256 newDelta);
    error TokensLeftBehind(address token, uint256 balance, uint256 before);
    error ProtectedToken();
    error RenounceDisabled();
    error TooManyEligibilityRoots();
    error CheckpointBeforeSnapshot(uint64 checkpointBlock, uint64 snapshotBlock);
    error CheckpointNotPast(uint64 checkpointBlock, uint256 currentBlock);
    error NoEligibilityRoot();
    error EligibilityProofCount(uint256 given, uint256 required);
    error InvalidEligibilityProof(uint256 index);
    error ExceedsEligibleBalance(uint256 limit, uint256 alreadyDeposited, uint256 requested);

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

        _sellIsZeroForOne = _oldIsToken0(sourcePool_, oldToken_, quoteToken_);
        poolManager = _poolManagerOf(portal_);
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

    /// @notice R-5. Pulls the new token, fixes the rate, stores its Portal 9 pool and starts the claim clock (C6).
    function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)
        external
        onlyOwner
        nonReentrant
        inPhase(Phase.Withdrawn)
    {
        if (newToken_ == address(0) || newToken_ == address(oldToken) || newToken_ == address(quoteToken)) {
            revert InvalidNewToken();
        }
        if (rateWad_ == 0) revert ZeroRate();
        V4PoolKey memory key = _launchPoolKey(newToken_);

        uint256 credited = _pull(IERC20(newToken_), amount);
        uint256 required = Math.mulDiv(totalDeposited, rateWad_, WAD, Math.Rounding.Ceil);
        if (credited < required) revert InsufficientCoverage(credited, required);
        // With no on-time deposits there is nothing to check a rate against, and refusing would strand the
        // migration in Withdrawn: every token is surplus by definition (D2).
        if (totalDeposited != 0 && credited - required > Math.mulDiv(credited, MAX_INITIAL_SURPLUS_BPS, BPS)) {
            revert ExcessiveSurplus(credited, required);
        }

        newToken = newToken_;
        newTokenPoolKey = key;
        rateWad = rateWad_;
        newTokenDeposited = credited;
        outstanding = Math.mulDiv(totalDeposited, rateWad_, WAD, Math.Rounding.Floor);
        claimStart = block.timestamp;
        burnAt = block.timestamp + claimDuration;
        phase = Phase.Claiming;
        emit NewTokenDeposited(newToken_, credited, rateWad_, burnAt);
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

    /// @notice R-7 / Y6. A snapshot holder who missed the window swaps old tokens into the new token in one transaction:
    ///         sourcePool sells them for quoteToken, the stored Portal 9 pool buys the new token with all of it (an ordinary
    ///         public-class exact-input swap, which pays the launch's buy tax), and the caller gets 10,000 - latePenaltyBps
    ///         of what came out. The rest stays here, counted in totalPenaltyHeld, for burnAll. Nothing is paid from anyone
    ///         else's tokens, so a late claim can never short an on-time depositor.
    ///         HH3 (C1): the caller can late-claim at most its limit, the minimum of its snapshot balance and its amount in every
    ///         eligibility root, less everything it has already deposited (on time and late). An added root can only lower it.
    /// @dev   A fee-on-transfer old token can't take this path: a V3 pool refuses a callback that delivers less than it owes.
    /// @param eligibility One leaf and proof per eligibility root, in root order. Every root must be proven.
    /// @param minUsdcOut The least quoteToken the sell may return.
    /// @param minNewOut The least new token the caller may be paid, after the penalty.
    function lateDepositAndClaim(
        uint256 amount,
        uint256 snapshotBalance,
        bytes32[] calldata proof,
        EligibilityProof[] calldata eligibility,
        uint256 minUsdcOut,
        uint256 minNewOut,
        uint256 deadline
    ) external nonReentrant inPhase(Phase.Claiming) {
        if (block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        if (block.timestamp > deadline) revert DeadlineExpired(deadline);
        uint256 limit = _lateLimit(msg.sender, snapshotBalance, proof, eligibility);

        uint256 oldBefore = oldToken.balanceOf(address(this));
        uint256 quoteBefore = quoteToken.balanceOf(address(this));

        // Steps 1-2: credit the delta and write the cap's state before any swap.
        uint256 credited = _pull(oldToken, amount);
        uint256 already = deposited[msg.sender] + lateDeposited[msg.sender];
        if (already > limit || credited > limit - already) revert ExceedsEligibleBalance(limit, already, credited);
        lateDeposited[msg.sender] += credited;
        totalLateDeposited += credited;

        // Step 3.
        uint256 usdcMid = _sellOldTokens(credited);
        if (usdcMid < minUsdcOut) revert UsdcOutTooLow(usdcMid, minUsdcOut);
        if (usdcMid == 0) revert ZeroPayout();

        _buyAndPay(credited, usdcMid, minNewOut, oldBefore, quoteBefore);
    }

    /// @dev R-7 steps 4-7. Everything is a balance delta, so other balances of this contract never mix in.
    function _buyAndPay(uint256 credited, uint256 usdcMid, uint256 minNewOut, uint256 oldBefore, uint256 quoteBefore) private {
        IERC20 newToken_ = IERC20(newToken);
        uint256 newBefore = newToken_.balanceOf(address(this));
        IArgusPoolManager(poolManager).unlock(abi.encode(usdcMid));
        uint256 newGross = newToken_.balanceOf(address(this)) - newBefore;
        uint256 payout = Math.mulDiv(newGross, BPS - latePenaltyBps, BPS, Math.Rounding.Floor);
        if (payout < minNewOut) revert NewOutTooLow(payout, minNewOut);
        if (payout == 0) revert ZeroPayout();
        uint256 penalty = newGross - payout;

        uint256 oldAfter = oldToken.balanceOf(address(this));
        if (oldAfter > oldBefore) revert TokensLeftBehind(address(oldToken), oldAfter, oldBefore);
        uint256 quoteAfter = quoteToken.balanceOf(address(this));
        if (quoteAfter > quoteBefore) revert TokensLeftBehind(address(quoteToken), quoteAfter, quoteBefore);

        totalPenaltyHeld += penalty;
        totalLatePaid += payout;
        newToken_.safeTransfer(msg.sender, payout);
        emit LateClaimed(msg.sender, credited, usdcMid, newGross, payout, penalty);
    }

    /// @notice R-7's sell payment. Only sourcePool, and only during this contract's own sell: a V3 pool calls back the
    ///         address that called `swap`, so no third party can reach this with the pool as sender.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        if (msg.sender != sourcePool) revert NotSourcePool(msg.sender);
        if (!_reentrancyGuardEntered()) revert NoSwapInFlight();
        uint256 credited = abi.decode(data, (uint256));
        int256 owed = _sellIsZeroForOne ? amount0Delta : amount1Delta;
        // Exact-input: the pool takes everything or stopped early on empty liquidity. Stopping early would strand old tokens.
        if (owed <= 0 || uint256(owed) != credited) revert PartialSell(owed, credited);
        oldToken.safeTransfer(msg.sender, credited);
    }

    /// @notice R-7's buy. Only the PoolManager, and only during this contract's own unlock: the PoolManager calls back the
    ///         address that called `unlock`. A public-class swap: the sender isn't the Portal, so hookData would be
    ///         ignored and is empty. The flash order matches Portal 9's own _swap: swap, sync, pay, settle, take.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        address manager = poolManager;
        if (msg.sender != manager) revert NotPoolManager(msg.sender);
        if (!_reentrancyGuardEntered()) revert NoSwapInFlight();

        uint256 usdcIn = abi.decode(data, (uint256));
        V4PoolKey memory key = newTokenPoolKey;
        address quote = address(quoteToken);
        bool quoteIs0 = key.currency0 == quote;
        int256 delta = IArgusPoolManager(manager).swap(
            key,
            V4SwapParams({
                zeroForOne: quoteIs0,
                amountSpecified: -SafeCast.toInt256(usdcIn),
                sqrtPriceLimitX96: quoteIs0 ? MIN_SQRT_PRICE_PLUS_1 : MAX_SQRT_PRICE_MINUS_1
            }),
            ""
        );
        int256 amount0 = delta >> 128;
        int256 amount1 = int256(int128(delta));
        (int256 quoteDelta, int256 newDelta) = quoteIs0 ? (amount0, amount1) : (amount1, amount0);
        if (quoteDelta != -SafeCast.toInt256(usdcIn) || newDelta <= 0) revert PartialBuy(quoteDelta, newDelta);

        IArgusPoolManager(manager).sync(quote);
        quoteToken.safeTransfer(manager, usdcIn);
        IArgusPoolManager(manager).settle();
        IArgusPoolManager(manager).take(newToken, address(this), uint256(newDelta));
        return "";
    }

    /// @notice R-8. After the claim window anyone sends everything left to the burn address. Unclaimed
    ///         on-time entitlements and the R-7 penalties go with it (A6, AR-6, Y6).
    function burnAll() external nonReentrant inPhase(Phase.Claiming) {
        if (block.timestamp < burnAt) revert ClaimWindowStillOpen(burnAt);

        IERC20 newToken_ = IERC20(newToken);
        uint256 oldAmount = oldToken.balanceOf(address(this));
        uint256 newAmount = newToken_.balanceOf(address(this));

        outstanding = 0;
        totalPenaltyHeld = 0;
        phase = Phase.Burned;
        if (oldAmount != 0) oldToken.safeTransfer(BURN_ADDRESS, oldAmount);
        if (newAmount != 0) newToken_.safeTransfer(BURN_ADDRESS, newAmount);
        emit Burned(oldAmount, newAmount);
    }

    // ---------------------------------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------------------------------

    /// @notice R-9. Recovers a foreign token sent by mistake. Never oldToken, newToken or quoteToken (R-10).
    function rescue(address token, address to) external onlyOwner nonReentrant {
        if (token == address(oldToken) || token == newToken || token == address(quoteToken)) revert ProtectedToken();
        if (to == address(0) || to == address(this)) revert InvalidRecipient();

        uint256 amount = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransfer(to, amount);
        emit Rescued(token, to, amount);
    }

    /// @notice HH3 (C1). Adds a balance checkpoint. Append-only, at most MAX_ELIGIBILITY_ROOTS, from deployment until the claim
    ///         window closes. checkpointBlock is at or after the snapshot block and already mined. The contract can't check a
    ///         root's contents, but because a late claim is held to the minimum over every root, a root can only lower limits.
    function addEligibilityRoot(bytes32 root, uint64 checkpointBlock) external onlyOwner {
        Phase p = phase;
        if (p == Phase.Burned || p == Phase.Cancelled) revert WrongPhase(p);
        if (p == Phase.Claiming && block.timestamp >= burnAt) revert ClaimWindowClosed(burnAt);
        if (root == bytes32(0)) revert ZeroRoot();
        uint256 index = eligibilityRoots.length;
        if (index >= MAX_ELIGIBILITY_ROOTS) revert TooManyEligibilityRoots();
        // snapshotBlock is 0 until openDeposits, which then refuses a snapshot after any checkpoint already added.
        if (checkpointBlock < snapshotBlock) revert CheckpointBeforeSnapshot(checkpointBlock, snapshotBlock);
        if (checkpointBlock >= block.number) revert CheckpointNotPast(checkpointBlock, block.number);
        eligibilityRoots.push(EligibilityRoot({root: root, checkpointBlock: checkpointBlock}));
        emit EligibilityRootAdded(index, root, checkpointBlock);
    }

    /// @notice R-11. Ownership moves only through Ownable2Step.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------------------------------------
    // Views (R-12). Every counter above is public. There is no late quote: it depends on two live pools, so it is computed
    // off-chain (tools/migrate-checks late-quote) and bound by R-7's min-outs.
    // ---------------------------------------------------------------------------------------------

    /// @notice What claim() would pay `holder` right now: zero outside the live claim window, for a holder
    ///         who has already claimed, and for one with no on-time deposit.
    function entitlementOf(address holder) external view returns (uint256) {
        if (phase != Phase.Claiming || block.timestamp >= burnAt || claimed[holder]) return 0;
        return Math.mulDiv(deposited[holder], rateWad, WAD, Math.Rounding.Floor);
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
    ///      and must hash to the recorded pool id, so a key that isn't the launch's own can't be stored.
    function _launchPoolKey(address token) private view returns (V4PoolKey memory key) {
        Portal9LaunchRecord memory r = IArgusPortal9(portal).launches(token);
        if (r.poolId == bytes32(0)) revert NotAPortal9Launch(token);
        address quote = address(quoteToken);
        if (r.quote != quote) revert WrongLaunchQuote(r.quote);
        bool quoteIs0 = quote < token;
        key = V4PoolKey({
            currency0: quoteIs0 ? quote : token,
            currency1: quoteIs0 ? token : quote,
            fee: PORTAL9_DYNAMIC_FEE,
            tickSpacing: PORTAL9_TICK_SPACING,
            hooks: r.hook
        });
        bytes32 derived = keccak256(abi.encode(key));
        if (derived != r.poolId) revert LaunchPoolMismatch(r.poolId, derived);
    }

    /// @dev R-7 step 3: exact-input into the pinned pool, returning the measured quoteToken delta.
    function _sellOldTokens(uint256 credited) private returns (uint256 usdcOut) {
        uint256 before = quoteToken.balanceOf(address(this));
        bool zeroForOne = _sellIsZeroForOne;
        IArgusSourcePool(sourcePool).swap(
            address(this),
            zeroForOne,
            SafeCast.toInt256(credited),
            zeroForOne ? MIN_SQRT_PRICE_PLUS_1 : MAX_SQRT_PRICE_MINUS_1,
            abi.encode(credited)
        );
        usdcOut = quoteToken.balanceOf(address(this)) - before;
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
    function _oldIsToken0(address pool, address old, address quote) private view returns (bool oldIs0) {
        address token0 = IArgusSourcePool(pool).token0();
        address token1 = IArgusSourcePool(pool).token1();
        oldIs0 = token0 == old && token1 == quote;
        if (old == quote || (!oldIs0 && !(token0 == quote && token1 == old))) revert InvalidSourcePool(token0, token1);
    }

    function _poolManagerOf(address portal_) private view returns (address manager) {
        manager = IArgusPortal9(portal_).poolManager();
        if (manager.code.length == 0) revert InvalidPortal();
    }

    function _nonZero(address account) private pure returns (address) {
        if (account == address(0)) revert ZeroAddress();
        return account;
    }
}
