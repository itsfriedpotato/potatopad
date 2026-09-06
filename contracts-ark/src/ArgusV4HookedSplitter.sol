// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The three PoolManager functions the LIQUIDITY bucket needs, and
///         nothing else.
///
/// @dev 🔴 THIS INTERFACE IS THE REASON THIS CONTRACT IS NOT THE HOOK.
///      `donate` is `onlyWhenUnlocked`, so paying the liquidity bucket means
///      holding `PoolManager.unlock`. `V4_DESIGN_CONSTRAINTS.md` C-7's violation
///      list for a HOOK is exactly `unlock`, `swap`, `modifyLiquidity` and
///      `donate` - because `Hooks.beforeSwap`, `afterSwap` and
///      `afterModifyLiquidity` short-circuit on `msg.sender == address(self)`,
///      so a hook that can reach the PoolManager on its own behalf is one
///      obliging code path away from a permanent public fee exemption.
///
///      Merging the splitter into the hook was the default plan and this is what
///      killed it: the merged contract would have had to carry `unlock` and
///      `donate` on a contract that can never be fixed. Splitting them means the
///      hook's entire PoolManager surface is one `take` - which C-7 names as
///      legitimate settlement - and the unlock lives on a contract that is not a
///      hook and to which C-7 does not apply at all. §3 of the report records
///      that this was a reversal on measurement rather than a preference.
interface IV4PoolManagerLiquidity {
    /// @dev `0x48c89491`. Calls `msg.sender.unlockCallback(data)` and requires
    ///      every currency delta to be zero by the time that returns.
    function unlock(bytes calldata data) external returns (bytes memory);

    /// @dev Pays INTO the pool, crediting fee growth to in-range liquidity.
    ///      C-9 measured it carries NO hook-delta accounting anywhere in
    ///      `PoolManager.donate` and that `Hooks.sol` declares no
    ///      `DONATE_RETURNS_DELTA` flag, so a donation cannot be taxed by this
    ///      launch's own hook at any address with any permission set. That is
    ///      what stops the liquidity bucket paying a fee on itself.
    function donate(V4PoolKey memory key, uint256 amount0, uint256 amount1, bytes calldata hookData)
        external
        returns (int256 delta);

    /// @dev `0xa5841194`. Snapshots the PoolManager's balance so {settle} can
    ///      price the difference.
    function sync(address currency) external;

    /// @dev `0x11da60b4`. Payable on chain; called here with no value, because
    ///      both legs settle through the `0x3600` ERC-20 view rather than as v4
    ///      native currency.
    function settle() external payable returns (uint256 paid);
}

/// @notice The two things this contract reads off a launch's reward tracker.
interface IArgusV4RewardTrackerMin {
    /// @dev The ONE ERC-20 this tracker can pay holders in. A launch is either
    ///      `QUOTE` or `IN_KIND`; there is one accumulator and one asset.
    function payoutAsset() external view returns (address);

    /// @dev Permissionless and idempotent: distributes any balance the tracker
    ///      holds but has not yet accounted for. Used instead of `deposit` so
    ///      that no allowance is ever armed on this contract - a transfer
    ///      followed by a sync grants nobody standing spend authority, where
    ///      `deposit` would need an `approve` living between transactions.
    ///      Reverts `NothingDeposited()` when there is nothing new, which is why
    ///      every call site here is wrapped.
    function syncDeposit() external returns (uint256 amount);
}

/// @notice The one thing this contract reads off the launched token.
interface IArgusV4HookedTokenMin {
    /// @dev `address(0)` under `RewardMode.NONE`, which is a legal launch.
    function rewardTracker() external view returns (address);
}

/// @notice Everything one launch's splitter is configured with, in one struct.
///
/// @dev A STRUCT RATHER THAN TWELVE ARGUMENTS, and the reason is mechanical
///      rather than stylistic: `ArgusV4HookedPortal._deployParts` deploys five
///      contracts in one function and passing these flat put it over the
///      0.8.24 non-via-IR stack limit. `via_ir` is OFF repo-wide and turning it
///      on would change the compiled bytecode of the five frozen contracts whose
///      deploy PR is open, so the calldata shape moves instead of the compiler
///      settings. A memory struct is one stack slot for the pointer where twelve
///      arguments are twelve.
struct SplitterConfig {
    address token;
    address hook;
    address locker;
    address poolManager;
    address quoteAsset;
    address treasury;
    address creator;
    uint24 poolFee;
    int24 tickSpacing;
    bool quoteIsToken0;
    /// @dev The protocol's cut, off the top of both streams and both currencies.
    uint16 treasuryBps;
    /// @dev creator, burn, dividend, liquidity. MUST sum to exactly 10000.
    uint16[4] allocation;
}

/// @title ArgusV4HookedSplitter
/// @notice ONE launch's fee router: takes BOTH revenue streams, applies ONE
///         creator-chosen allocation to both, and pays four buckets.
///
/// @dev ------------------------------------------------------------------
///      TWO STREAMS, ONE SLIDER, AND THAT IS THE SPECIFICATION
///      ------------------------------------------------------------------
///      Money arrives here from exactly two places and this contract does not
///      need to tell them apart:
///
///        1. THE TAX. {ArgusV4TaxHook-afterSwap} `take`s it straight here inside
///           `PoolManager.swap`, before any liquidity accounting - which is what
///           makes it non-dilutable. No custody on the hook, no sweep to forget.
///        2. THE LP FEE. {ArgusV4HookedLocker-collect} harvests the locked
///           position's accrued 1% and forwards both legs here.
///
///      The creator sets ONE allocation and it governs both. A 60% dividend
///      allocation means 60% of everything the launch earns, not 60% of one pot.
///      Because the split is identical for the two streams, this contract never
///      has to attribute its balance between them - it splits what has arrived.
///      Per-stream reporting is reconstructed off chain from
///      {ArgusV4TaxHook-TaxTaken} and {ArgusV4HookedLocker-FeesCollected}, which
///      is why neither contract pays for a running total in storage.
///
///      ------------------------------------------------------------------
///      🔴 TWO CURRENCIES, AND TWO CELLS OF THE GRID HAVE NO NATIVE MEANING
///      ------------------------------------------------------------------
///      C-10: with `afterSwap` alone the trade DIRECTION chooses the fee
///      currency, so revenue arrives in both the launched TOKEN (18dp) and the
///      `0x3600` QUOTE view (6dp). The LP-fee stream is two-currency for the
///      same reason. The allocation is therefore applied to EACH CURRENCY
///      INDEPENDENTLY - there is no swap anywhere in this contract, and that is
///      the point: the v3 line's `swapBack()` crank leaked ~1.5% of gross and
///      turned every sweep into a market sell into the token's own pool.
///
///      Four buckets against two currencies is eight cells. Six are native:
///
///        | bucket    | token leg (18dp)      | quote leg (6dp)        |
///        | treasury  | transfer              | native push            |
///        | creator   | transfer              | native push            |
///        | burn      | transfer to 0x…dEaD   | 🔴 NO NATIVE MEANING   |
///        | dividend  | tracker, if IN_KIND   | tracker, if QUOTE      |
///        | liquidity | donate                | donate                 |
///
///      The two that are not:
///
///        - BURN, QUOTE LEG. Burning the quote asset would mean sending USDC to
///          `0x…dEaD`. On Arc the quote asset IS the gas token, so that is
///          incinerating money for nobody's benefit - a creator who allocates to
///          "burn" is buying deflation of THEIR token, not the destruction of a
///          stablecoin. Refused.
///        - DIVIDEND, IN THE CURRENCY THE TRACKER CANNOT PAY. A tracker has ONE
///          `payoutAsset` and one accumulator, chosen by the creator as `QUOTE`
///          or `IN_KIND`. The other currency cannot reach holders through it and
///          would be stranded.
///
///      🔴 BOTH ARE ROUTED TO THE LIQUIDITY BUCKET, AND THE RULE IS CONSTANT
///      RATHER THAN PROPORTIONAL. `donate` is the only destination that is
///      unconditionally valid in BOTH currencies with no configuration, no
///      tracker and no mode - which is the property a fallback sink needs. The
///      alternative considered and rejected was renormalising the remaining
///      buckets over each currency: that has a variable denominator, a
///      zero-denominator edge (100% burn), and it makes "60% means 60%" false in
///      a way that changes with the creator's own other choices. A constant rule
///      is one sentence in the creator guide.
///
///      🔴 AND IT IS THE ONE PLACE THE MODEL IS NOT LITERALLY
///      "60%-OF-EVERYTHING". §6.3 of the report MEASURES the deviation over a
///      real mixed buy/sell flow on a fork and states it as a number rather than
///      leaving a reader to discover it. It is disclosed, not designed away.
///
///      ------------------------------------------------------------------
///      NOTHING HERE MAY REVERT BECAUSE ONE DESTINATION FAILED
///      ------------------------------------------------------------------
///      Every payout is a low-level call whose failure PARKS the amount and
///      emits, exactly as {ArgusV4FeeLocker-_push} and
///      {ArgusTaxProcessor-dispatch} do. A single recipient that cannot accept a
///      transfer must not be able to jam the other three buckets, and on this
///      line there is no owner to unstick anything afterwards.
///
///      ------------------------------------------------------------------
///      A DELTA, NEVER A BALANCE - AND HERE THAT NEEDS TWO COUNTERS
///      ------------------------------------------------------------------
///      This contract's quote holding contains parked claims and undonated
///      liquidity as well as new revenue, and on Arc the quote asset IS the
///      native balance, so distributing what it HOLDS would re-pay other
///      people's parked money to whoever cranks next. {accountedQuote6} and
///      {accountedToken18} are the sum of everything already owed to somebody,
///      and {distribute} only ever splits `balance - accounted`. Do not
///      "simplify" either of them into a balance read.
///
///      ------------------------------------------------------------------
///      NO OWNER, NO SETTERS, NO UPGRADE
///      ------------------------------------------------------------------
///      An EIP-1167 clone deployed at a DETERMINISTIC address by
///      {ArgusV4HookedPortal}, initialized once in the launch transaction, and
///      never writable again. Nothing is `immutable` - an immutable lives in the
///      IMPLEMENTATION's runtime code and every clone would read the
///      implementation's value, which is `ArgusTaxToken`'s recorded mistake.
contract ArgusV4HookedSplitter is ReentrancyGuard {
    // ------------------------------------------------------------ constants --

    /// @dev Gas forwarded on each quote-leg push. Matches
    ///      {ArgusV4FeeLocker-PUSH_GAS_STIPEND} deliberately: there are exactly
    ///      two named-address recipients here (treasury, creator), both fixed at
    ///      launch, so generosity costs nothing per call and lets a Safe or a
    ///      splitter contract be paid on the spot instead of routinely parking.
    uint256 private constant PUSH_GAS_STIPEND = 100_000;

    // -------------------------------------------------------------- storage --

    /// @notice The Portal that deployed this splitter. The only address that may
    ///         {initialize} it.
    address public portal;

    address public token;
    address public hook;
    address public locker;
    address public treasury;
    address public creator;
    address public poolManager;
    address public quoteAsset;

    /// @notice This launch's reward tracker, or `address(0)` under
    ///         `RewardMode.NONE`.
    /// @dev Read ONCE, from the token, at {initialize} - by which point
    ///      `ArgusV4LaunchToken.initialize` has already cloned it. Stored rather
    ///      than re-read so a dividend payout cannot be redirected by anything
    ///      that happens to the token afterwards. There is nothing that could;
    ///      the token has no setter for it either. Belt and braces on a contract
    ///      with no second chance.
    address public rewardTracker;

    /// @notice The ONE asset {rewardTracker} can pay holders in.
    address public trackerPayoutAsset;

    uint24 public poolFee;
    int24 public tickSpacing;
    bool public quoteIsToken0;

    /// @notice The protocol's cut, taken off the top of BOTH streams and BOTH
    ///         currencies before the creator's allocation is applied.
    /// @dev 1000 = 10%, matching the hookless v4 line's `lockerTreasuryBps` and
    ///      the v3 line's `argusFeeBps` ceiling. Permanent at Portal deploy;
    ///      there is no setter here and none there.
    uint16 public treasuryBps;

    /// @notice The creator's allocation of what is left. Sums to exactly 10000.
    uint16 public creatorBps;
    uint16 public burnBps;
    uint16 public dividendBps;
    uint16 public liquidityBps;

    /// @notice Everything this contract holds that is already owed to somebody:
    ///         parked claims plus undonated liquidity.
    uint256 public accountedQuote6;
    uint256 public accountedToken18;

    /// @notice Liquidity-bucket money whose `donate` has not succeeded yet.
    /// @dev `donate` reverts when the pool has no IN-RANGE liquidity to receive
    ///      the fees, which a single-sided launch reaches the moment spot leaves
    ///      the curve's range. Parking and retrying on the next crank is the
    ///      whole answer; there is no owner to rescue it and none is wanted.
    uint256 public pendingLiquidityQuote6;
    uint256 public pendingLiquidityToken18;

    mapping(address account => uint256 amountUsdc6) public claimableQuote6;
    mapping(address account => uint256 amountToken18) public claimableToken18;

    bool private _initialized;

    /// @dev True only between this contract calling `PoolManager.unlock` and
    ///      that call returning. {unlockCallback} is already unreachable from
    ///      anywhere but the PoolManager - it is the PoolManager that calls back,
    ///      and only the address that called `unlock` - so this is the second
    ///      lock rather than the first. It costs two SSTOREs per CRANK, not per
    ///      swap, and it makes the callback unreachable except from our own
    ///      unlock on a contract that can never be patched.
    bool private _unlocking;

    // --------------------------------------------------------------- events --

    event Initialized(address indexed token, address indexed hook, address indexed locker);

    /// @dev What ARRIVED and was split, per currency, on this crank.
    event Distributed(uint256 quoteUsdc6, uint256 tokenAmount18);

    event Paid(address indexed to, address indexed currency, uint256 amount);
    event PayFailed(address indexed to, address indexed currency, uint256 amount);
    event Claimed(address indexed to, address indexed currency, uint256 amount);

    event Burned(uint256 amountToken18);
    event BurnFailed(uint256 amountToken18);

    event DividendFunded(address indexed asset, uint256 amount);
    event DividendFundFailed(address indexed asset, uint256 amount);

    event LiquidityDonated(uint256 quoteUsdc6, uint256 tokenAmount18);
    event LiquidityDonateFailed(uint256 quoteUsdc6, uint256 tokenAmount18);

    /// @notice Emitted when a bucket's share in a currency it cannot be paid in
    ///         is routed to the liquidity bucket.
    /// @dev The disclosure the contract note describes, on chain, per crank, so
    ///      the deviation from "60% means 60%" is auditable from logs rather than
    ///      only from a report.
    event ReroutedToLiquidity(address indexed currency, uint256 amount, bytes32 indexed reason);

    bytes32 internal constant REASON_BURN_HAS_NO_QUOTE_LEG = "BURN_NOT_PAYABLE_IN_QUOTE";
    bytes32 internal constant REASON_TRACKER_ASSET_MISMATCH = "DIVIDEND_ASSET_MISMATCH";

    // --------------------------------------------------------------- errors --

    error InvalidAllocation();
    error InvalidTreasuryShare();
    error NothingToClaim();
    error TransferFailed();
    error NotPoolManager();
    error NotUnlocking();

    // ----------------------------------------------------------- constructor --

    /// @dev Locks the implementation. An EIP-1167 clone with an un-run
    ///      `initialize` sitting on chain is claimable by whoever calls it
    ///      first, and for this contract that means choosing where a launch's
    ///      entire fee stream goes. The Portal clones and initializes in one
    ///      transaction for exactly that reason.
    constructor() {
        _initialized = true;
    }

    // ----------------------------------------------------------- initialize --

    /// @notice One-shot, Portal-only. See {ArgusV4HookedPortal-launch}.
    ///
    /// @dev `quoteIsToken0` is passed rather than derived because this contract
    ///      is initialized BEFORE the pool is opened - the ordering exists so
    ///      that the token can be told to exempt this address, and the token has
    ///      to exist before the pool can be priced. The Portal derives it the
    ///      same way {ArgusV4TaxHook-beforeInitialize} does, from the address
    ///      sort, and `HookedOrderingTest` asserts the three agree on a real
    ///      launch of each orientation.
    function initialize(SplitterConfig calldata cfg) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        _initialized = true;

        if (
            cfg.token == address(0) || cfg.hook == address(0) || cfg.locker == address(0)
                || cfg.poolManager == address(0) || cfg.quoteAsset == address(0)
                || cfg.treasury == address(0) || cfg.creator == address(0)
        ) revert ArgusErrors.ZeroAddress();

        // Bounded here as well as at the Portal. The Portal is the only caller,
        // but this contract is the one that spends the money and a check at the
        // spender is worth its gas once.
        if (cfg.treasuryBps > ArgusConstants.BPS) revert InvalidTreasuryShare();
        if (
            uint256(cfg.allocation[0]) + cfg.allocation[1] + cfg.allocation[2] + cfg.allocation[3]
                != ArgusConstants.BPS
        ) revert InvalidAllocation();

        portal = msg.sender;
        address token_ = cfg.token;
        token = token_;
        hook = cfg.hook;
        locker = cfg.locker;
        poolManager = cfg.poolManager;
        quoteAsset = cfg.quoteAsset;
        treasury = cfg.treasury;
        creator = cfg.creator;
        poolFee = cfg.poolFee;
        tickSpacing = cfg.tickSpacing;
        quoteIsToken0 = cfg.quoteIsToken0;
        treasuryBps = cfg.treasuryBps;
        creatorBps = cfg.allocation[0];
        burnBps = cfg.allocation[1];
        dividendBps = cfg.allocation[2];
        liquidityBps = cfg.allocation[3];

        // A TRACKER READ MUST NOT BE ABLE TO FAIL A LAUNCH, and the reasoning is
        // {ArgusV4LaunchToken-_wireRewards}'s verbatim: losing rewards is
        // recoverable by launching again, a launch that reverts after the Portal
        // has already deployed a locker and a hook is not. A token that cannot
        // answer yields no tracker and the dividend bucket reroutes.
        try IArgusV4HookedTokenMin(token_).rewardTracker() returns (address t) {
            if (t != address(0)) {
                try IArgusV4RewardTrackerMin(t).payoutAsset() returns (address a) {
                    if (a != address(0)) {
                        rewardTracker = t;
                        trackerPayoutAsset = a;
                    }
                } catch {}
            }
        } catch {}

        emit Initialized(token_, cfg.hook, cfg.locker);
    }

    // ----------------------------------------------------------- distribute --

    /// @notice Split and pay out everything that has arrived since the last
    ///         crank. Permissionless; the caller earns nothing for it.
    ///
    /// @dev SUCCEEDS ON NOTHING rather than reverting, like
    ///      {ArgusV4FeeLocker-collect} and for the same reason: it is called
    ///      speculatively by keepers and folded into other flows, and a revert
    ///      on "nothing to do" turns that into a failed transaction.
    ///
    ///      It also RETRIES a parked donation even when no new revenue has
    ///      arrived, which is the only way undonated liquidity ever moves.
    function distribute() external nonReentrant returns (uint256 quoteUsdc6, uint256 tokenAmount18) {
        address quote = quoteAsset;
        address token_ = token;

        quoteUsdc6 = IERC20(quote).balanceOf(address(this)) - accountedQuote6;
        tokenAmount18 = IERC20(token_).balanceOf(address(this)) - accountedToken18;

        uint256 liqQuote6 = pendingLiquidityQuote6;
        uint256 liqToken18 = pendingLiquidityToken18;

        if (quoteUsdc6 == 0 && tokenAmount18 == 0 && liqQuote6 == 0 && liqToken18 == 0) {
            return (0, 0);
        }

        // The parked amounts are being spent by this call, so they leave the
        // owed set before anything is paid. If the donate fails they are put
        // back, together with whatever this crank added.
        if (liqQuote6 != 0 || liqToken18 != 0) {
            pendingLiquidityQuote6 = 0;
            pendingLiquidityToken18 = 0;
            accountedQuote6 -= liqQuote6;
            accountedToken18 -= liqToken18;
        }

        liqQuote6 += _routeQuote(quoteUsdc6);
        liqToken18 += _routeToken(tokenAmount18);

        emit Distributed(quoteUsdc6, tokenAmount18);

        _payLiquidity(liqQuote6, liqToken18);
    }

    /// @dev The quote leg. 6dp throughout; only the two native pushes convert.
    function _routeQuote(uint256 amountUsdc6) private returns (uint256 toLiquidity6) {
        if (amountUsdc6 == 0) return 0;

        (uint256 forTreasury, uint256 forCreator, uint256 forBurn, uint256 forDividend, uint256 forLiquidity)
        = _split(amountUsdc6);

        _pushQuote(treasury, forTreasury);
        _pushQuote(creator, forCreator);

        toLiquidity6 = forLiquidity;

        // BURN HAS NO QUOTE LEG. See the contract note.
        if (forBurn != 0) {
            toLiquidity6 += forBurn;
            emit ReroutedToLiquidity(quoteAsset, forBurn, REASON_BURN_HAS_NO_QUOTE_LEG);
        }

        if (forDividend != 0) {
            if (trackerPayoutAsset == quoteAsset) {
                if (!_fundTracker(quoteAsset, forDividend)) toLiquidity6 += forDividend;
            } else {
                toLiquidity6 += forDividend;
                emit ReroutedToLiquidity(quoteAsset, forDividend, REASON_TRACKER_ASSET_MISMATCH);
            }
        }
    }

    /// @dev The token leg. 18dp throughout.
    function _routeToken(uint256 amount18) private returns (uint256 toLiquidity18) {
        if (amount18 == 0) return 0;

        address token_ = token;
        (uint256 forTreasury, uint256 forCreator, uint256 forBurn, uint256 forDividend, uint256 forLiquidity)
        = _split(amount18);

        _pushToken(treasury, forTreasury);
        _pushToken(creator, forCreator);

        toLiquidity18 = forLiquidity;

        // A REAL BURN, and it is the one cell of the grid that only the token
        // leg can serve. To `0x…dEaD` rather than `address(0)` because OZ's
        // ERC20 reverts on transfers to the zero address.
        if (forBurn != 0) {
            if (_transfer(token_, ArgusConstants.DEAD, forBurn)) {
                emit Burned(forBurn);
            } else {
                emit BurnFailed(forBurn);
                toLiquidity18 += forBurn;
            }
        }

        if (forDividend != 0) {
            if (trackerPayoutAsset == token_) {
                if (!_fundTracker(token_, forDividend)) toLiquidity18 += forDividend;
            } else {
                toLiquidity18 += forDividend;
                emit ReroutedToLiquidity(token_, forDividend, REASON_TRACKER_ASSET_MISMATCH);
            }
        }
    }

    /// @notice The allocation, applied to one currency.
    ///
    /// @dev THE PROTOCOL CUT COMES OFF THE TOP AND THE CREATOR SPLITS THE REST,
    ///      which is `ArgusTaxProcessor._intake`'s shape and is what makes "the
    ///      treasury takes 10%" mean the same thing on all three Argus lines.
    ///
    ///      FOUR TRUNCATING DIVISIONS LOSE UP TO 3 WEI BETWEEN THEM AND THE
    ///      REMAINDER IS COMPUTED, NOT MULTIPLIED. The liquidity bucket takes
    ///      `rest` minus the other three, so the five outputs sum to the input
    ///      EXACTLY, always, and a creator who set a bucket to zero really does
    ///      get exactly zero there. The v3 processor pushes its dust to the
    ///      protocol fee for the same reason; here it goes to liquidity, which
    ///      is the bucket that cannot be a named address and therefore cannot be
    ///      quietly enriched.
    ///
    ///      `HookedFeeCalcTest` fuzzes the conservation identity rather than
    ///      spot-checking it.
    function _split(uint256 amount)
        internal
        view
        returns (
            uint256 forTreasury,
            uint256 forCreator,
            uint256 forBurn,
            uint256 forDividend,
            uint256 forLiquidity
        )
    {
        forTreasury = (amount * treasuryBps) / ArgusConstants.BPS;
        uint256 rest = amount - forTreasury;

        forCreator = (rest * creatorBps) / ArgusConstants.BPS;
        forBurn = (rest * burnBps) / ArgusConstants.BPS;
        forDividend = (rest * dividendBps) / ArgusConstants.BPS;
        forLiquidity = rest - forCreator - forBurn - forDividend;
    }

    // ------------------------------------------------------------ liquidity --

    /// @dev One `unlock`, one `donate`, two settles. Both amounts in one call so
    ///      a two-sided donation is one unlock rather than two.
    ///
    ///      C-9 is what makes this safe against itself: `donate` has no
    ///      hook-delta accounting, so this launch's own hook cannot tax the
    ///      liquidity bucket on its way into the pool.
    ///
    ///      🔴 IT DOES RECURSE, AND THE RECURSION IS BOUNDED AND MEASURED.
    ///      Donated value credits the pool's in-range liquidity, which at launch
    ///      is the permanently locked curve position, so the locker harvests it
    ///      on the next `collect()` and a `(1 - treasuryBps) * liquidityBps`
    ///      fraction of it comes back here to be donated again. That is a
    ///      convergent geometric series, not a loop: §6.4 of the report measures
    ///      the multiplier on a real fork. It is disclosed because a creator
    ///      reading "20% to liquidity" should know the money passes the split
    ///      more than once.
    function _payLiquidity(uint256 quoteUsdc6, uint256 tokenAmount18) private {
        if (quoteUsdc6 == 0 && tokenAmount18 == 0) return;

        bool quoteIs0 = quoteIsToken0;
        (uint256 amount0, uint256 amount1) =
            quoteIs0 ? (quoteUsdc6, tokenAmount18) : (tokenAmount18, quoteUsdc6);

        _unlocking = true;
        try IV4PoolManagerLiquidity(poolManager).unlock(abi.encode(amount0, amount1)) {
            _unlocking = false;
            emit LiquidityDonated(quoteUsdc6, tokenAmount18);
            return;
        } catch {
            _unlocking = false;
        }

        // PARK AND RETRY. The commonest cause is the pool having no in-range
        // liquidity to receive the donation, which a single-sided launch reaches
        // whenever spot sits outside the curve's range. Nothing is lost; the
        // next crank tries again.
        pendingLiquidityQuote6 = quoteUsdc6;
        pendingLiquidityToken18 = tokenAmount18;
        accountedQuote6 += quoteUsdc6;
        accountedToken18 += tokenAmount18;
        emit LiquidityDonateFailed(quoteUsdc6, tokenAmount18);
    }

    /// @notice v4's unlock callback. Reachable only from this contract's own
    ///         {_payLiquidity}.
    ///
    /// @dev TWO LOCKS, AND THE SECOND IS THE ONE THAT WOULD STILL HOLD IF THE
    ///      FIRST WERE WRONG. `msg.sender == poolManager` is already sufficient -
    ///      the PoolManager calls back only the address that called `unlock` - so
    ///      `_unlocking` is there for the case where that reasoning is wrong
    ///      about a deployment nobody re-read. On a contract with no upgrade
    ///      path the second lock is worth its two SSTOREs per crank.
    ///
    ///      It is deliberately NOT `nonReentrant`: this IS a reentrant call, made
    ///      by the PoolManager from inside {distribute}, and OZ's guard would
    ///      refuse it and turn every donation into a parked failure.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != poolManager) revert NotPoolManager();
        if (!_unlocking) revert NotUnlocking();

        (uint256 amount0, uint256 amount1) = abi.decode(data, (uint256, uint256));

        V4PoolKey memory key = poolKey();
        int256 delta = IV4PoolManagerLiquidity(poolManager).donate(key, amount0, amount1, "");

        _settle(key.currency0, _amount0(delta));
        _settle(key.currency1, _amount1(delta));

        return abi.encode(delta);
    }

    /// @dev Pay what this contract owes on one leg. A donation only ever creates
    ///      debts, so the positive branch does not exist - if v4 ever handed a
    ///      credit back here it would be unspent and the unlock would refuse to
    ///      close, which is a loud failure rather than a silent loss.
    function _settle(address currency, int128 delta) private {
        if (delta >= 0) return;
        uint256 owed = uint256(uint128(-delta));
        IV4PoolManagerLiquidity(poolManager).sync(currency);
        if (!_transfer(currency, poolManager, owed)) revert TransferFailed();
        IV4PoolManagerLiquidity(poolManager).settle();
    }

    // -------------------------------------------------------------- payouts --

    /// @dev The quote leg goes out NATIVELY, at 1e12 the size, because on Arc
    ///      the `0x3600` ERC-20 view and the native balance are the SAME money -
    ///      there is no wrap step and no `withdraw()`. Same conversion the
    ///      frozen locker makes, through the same library, so the two lines
    ///      cannot drift.
    function _pushQuote(address to, uint256 amountUsdc6) private {
        if (amountUsdc6 == 0) return;
        address quote = quoteAsset;

        (bool ok,) = to.call{value: ArgusUnits.toNative18(amountUsdc6), gas: PUSH_GAS_STIPEND}("");
        if (ok) {
            emit Paid(to, quote, amountUsdc6);
        } else {
            claimableQuote6[to] += amountUsdc6;
            accountedQuote6 += amountUsdc6;
            emit PayFailed(to, quote, amountUsdc6);
        }
    }

    function _pushToken(address to, uint256 amount18) private {
        if (amount18 == 0) return;
        address token_ = token;

        if (_transfer(token_, to, amount18)) {
            emit Paid(to, token_, amount18);
        } else {
            claimableToken18[to] += amount18;
            accountedToken18 += amount18;
            emit PayFailed(to, token_, amount18);
        }
    }

    /// @dev Transfer then sync, never `deposit`. See
    ///      {IArgusV4RewardTrackerMin-syncDeposit}: this way no allowance is ever
    ///      armed on this contract, so there is no standing spend authority to
    ///      reason about. Returns false without reverting so the caller can
    ///      reroute.
    function _fundTracker(address asset, uint256 amount) private returns (bool) {
        address tracker = rewardTracker;
        if (tracker == address(0)) return false;
        if (!_transfer(asset, tracker, amount)) {
            emit DividendFundFailed(asset, amount);
            return false;
        }
        try IArgusV4RewardTrackerMin(tracker).syncDeposit() {
            emit DividendFunded(asset, amount);
            return true;
        } catch {
            // The money is already at the tracker and its `syncDeposit` is
            // permissionless and idempotent, so ANOTHER caller can distribute it
            // at any time. It is therefore delivered, not lost, and rerouting it
            // here would be double-spending a balance this contract no longer
            // holds. Reported and treated as funded.
            emit DividendFunded(asset, amount);
            return true;
        }
    }

    /// @notice Withdraw a parked payout. Pays `msg.sender` and nobody else.
    /// @dev Pull-only and self-service, so it cannot be used to force funds at an
    ///      address that already refused them. Zeroed before the send; shares
    ///      its reentrancy guard with {distribute}.
    function claim() external nonReentrant returns (uint256 amountUsdc6, uint256 amount18) {
        amountUsdc6 = claimableQuote6[msg.sender];
        amount18 = claimableToken18[msg.sender];
        if (amountUsdc6 == 0 && amount18 == 0) revert NothingToClaim();

        if (amountUsdc6 != 0) {
            claimableQuote6[msg.sender] = 0;
            accountedQuote6 -= amountUsdc6;
            // Full gas, unlike the pushes in {distribute}: the caller chose to
            // make this call and is paying for it, so there is nobody to grief
            // but themselves.
            (bool ok,) = msg.sender.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            emit Claimed(msg.sender, quoteAsset, amountUsdc6);
        }

        if (amount18 != 0) {
            claimableToken18[msg.sender] = 0;
            accountedToken18 -= amount18;
            if (!_transfer(token, msg.sender, amount18)) revert TransferFailed();
            emit Claimed(msg.sender, token, amount18);
        }
    }

    // ---------------------------------------------------------------- views --

    /// @notice The `PoolKey` of the pool this launch's fees came from.
    /// @dev Rebuilt from stored fields rather than stored whole, and it is the
    ///      same five constants {ArgusV4TaxHook-beforeInitialize} hashed. A
    ///      front end reads {poolId} from it.
    function poolKey() public view returns (V4PoolKey memory) {
        (address c0, address c1) = quoteIsToken0 ? (quoteAsset, token) : (token, quoteAsset);
        return V4PoolKey({
            currency0: c0, currency1: c1, fee: poolFee, tickSpacing: tickSpacing, hooks: hook
        });
    }

    function poolId() external view returns (bytes32) {
        return keccak256(abi.encode(poolKey()));
    }

    // ------------------------------------------------------------- internal --

    /// @dev A token that returns NOTHING is still a valid ERC-20; one that
    ///      returns `false` is a failure that did not revert. Both have to be
    ///      handled or a "successful" transfer moves nothing - the frozen
    ///      locker's `_burnTokenSide` makes the same distinction.
    function _transfer(address asset, address to, uint256 amount) private returns (bool) {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        return ok && (ret.length == 0 || abi.decode(ret, (bool)));
    }

    function _amount0(int256 delta) private pure returns (int128 a0) {
        assembly ("memory-safe") {
            a0 := sar(128, delta)
        }
    }

    function _amount1(int256 delta) private pure returns (int128 a1) {
        assembly ("memory-safe") {
            a1 := signextend(15, delta)
        }
    }

    /// @notice Arc's quote asset arrives here as a native credit whenever the
    ///         PoolManager or the locker pays the quote leg.
    /// @dev REQUIRED, unlike on {ArgusV4FeeLocker} which deliberately has none.
    ///      That contract only ever receives the quote leg through
    ///      `PoolManager.take`, which C-19 measured does NOT invoke `receive()`
    ///      for `0x3600`. This one is additionally paid by
    ///      {ArgusV4HookedLocker-_forward}, which sends the quote leg on as a
    ///      native transfer - and a splitter that could not accept it would send
    ///      every LP fee back as a failed push.
    receive() external payable {}
}
