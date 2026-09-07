// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {V4SwapParams} from "./ArgusV4TaxHook.sol";
import {ArgusUnits} from "./libraries/ArgusUnits.sol";
import {ArgusV4Liquidity} from "./libraries/ArgusV4Liquidity.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice The four PoolManager functions the NETTING SWAP needs, and nothing
///         else.
///
/// @dev 🔴 THIS INTERFACE IS THE REASON THIS CONTRACT IS NOT THE HOOK.
///      `swap` is `onlyWhenUnlocked`, so netting the two legs means holding
///      `PoolManager.unlock`. `V4_DESIGN_CONSTRAINTS.md` C-7's violation list
///      for a HOOK is exactly `unlock`, `swap`, `modifyLiquidity` and `donate` -
///      because `Hooks.beforeSwap`, `afterSwap` and `afterModifyLiquidity`
///      short-circuit on `msg.sender == address(self)`, so a hook that can reach
///      the PoolManager on its own behalf is one obliging code path away from a
///      permanent public fee exemption.
///
///      Splitting them means the hook's entire PoolManager surface is one `take`
///      - which C-7 names as legitimate settlement - and the unlock lives on a
///      contract that is not a hook and to which C-7 does not apply at all.
///
///      🔴 AND IT MATTERS MORE UNDER THE VALUE MODEL THAN IT DID UNDER THE
///      PER-LEG ONE. The previous design's only PoolManager verb was `donate`;
///      this one holds `swap`. If this contract were the hook, `swap` here would
///      be a self-call the hook short-circuits - a fee exemption for the
///      protocol's own netting, permanent and public. It is not, so the netting
///      swap is taxed exactly like anyone else's, which is what
///      `HookedNettingTest.test_V6` measures.
interface IV4PoolManagerSwap {
    /// @dev `0x48c89491`. Calls `msg.sender.unlockCallback(data)` and requires
    ///      every currency delta to be zero by the time that returns.
    function unlock(bytes calldata data) external returns (bytes memory);

    /// @dev `0xf3cd914c`. The netting swap. Runs this launch's own hook, which
    ///      is deliberate - see the note above.
    function swap(V4PoolKey memory key, V4SwapParams memory params, bytes calldata hookData)
        external
        returns (int256 delta);

    /// @dev `0xa5841194`. Snapshots the PoolManager's balance so {settle} can
    ///      price the difference.
    function sync(address currency) external;

    /// @dev `0x11da60b4`. Payable on chain; called here with no value, because
    ///      both legs settle through the `0x3600` ERC-20 view rather than as v4
    ///      native currency.
    function settle() external payable returns (uint256 paid);

    /// @dev `0x0b0d9c09`. Collects the swap's output leg.
    function take(address currency, address to, uint256 amount) external;
}

/// @notice The two pool reads the sizing needs. READ-ONLY, and everything it
///         returns is used to SIZE and never to ALLOCATE.
interface IV4StateViewMin {
    /// @dev `0xc815641c`.
    function getSlot0(bytes32 poolId)
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);

    /// @dev `0x9ec538c9`. The pool's IN-RANGE liquidity, which is the
    ///      denominator of the sandwich cap.
    function getLiquidity(bytes32 poolId) external view returns (uint128 liquidity);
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

/// @notice The ONE function this contract calls on its launch's locker.
interface IArgusV4HookedLockerMin {
    /// @dev Add-only, splitter-only, and it PULLS rather than being pushed - so
    ///      a revert anywhere inside it leaves this contract's money where it
    ///      was. Returns what it could not use, already sent back.
    function addLiquidity(uint256 quote6, uint256 token18, uint256 liquidity)
        external
        returns (uint128 added, uint256 residueQuote6, uint256 residueToken18);
}

/// @notice Everything one launch's splitter is configured with, in one struct.
///
/// @dev A STRUCT RATHER THAN THIRTEEN ARGUMENTS, and the reason is mechanical
///      rather than stylistic: `ArgusV4HookedPortal._deployParts` deploys five
///      contracts in one function and passing these flat put it over the
///      0.8.24 non-via-IR stack limit. `via_ir` is OFF repo-wide and turning it
///      on would change the compiled bytecode of the ten frozen contracts whose
///      deploy PR is open, so the calldata shape moves instead of the compiler
///      settings. A memory struct is one stack slot for the pointer where
///      thirteen arguments are thirteen.
struct SplitterConfig {
    address token;
    address hook;
    address locker;
    address poolManager;
    /// @dev Uniswap's read-only mirror of PoolManager state. Used for
    ///      `sqrtPriceX96` and in-range liquidity, both of which SIZE and never
    ///      ALLOCATE.
    address stateView;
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
/// @notice ONE launch's fee router: takes BOTH revenue streams, nets them into
///         the currencies the four buckets require, and pays them.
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
///      The creator sets ONE allocation and it governs both.
///
///      ------------------------------------------------------------------
///      🔴 THE SLIDER ALLOCATES VALUE, AND EACH BUCKET IS PAID IN THE CURRENCY
///      IT REQUIRES
///      ------------------------------------------------------------------
///      C-10: with `afterSwap` alone the trade DIRECTION chooses the fee
///      currency, so revenue arrives in BOTH the launched token (18dp) and the
///      `0x3600` quote view (6dp), roughly half the value in each.
///
///      The previous design applied the allocation to EACH LEG independently.
///      That made "60% creator" mean 60% of the USDC PLUS a pile of tokens the
///      creator had to sell themselves - which relocates onto the creator
///      exactly the sell pressure `ArgusV4FeeLocker._burnTokenSide` exists to
///      avoid, and it left two cells of the grid (burn on the quote leg,
///      dividend in the currency the tracker cannot pay) with no native meaning
///      at all. It is replaced. What a creator sets is a share of TOTAL VALUE:
///
///        | bucket    | paid in                                             |
///        | treasury  | BOTH legs, in kind, off the top                     |
///        | creator   | the QUOTE asset. Always. Never tokens.               |
///        | burn      | the launched TOKEN. Always.                          |
///        | dividend  | whatever the tracker's `payoutAsset` is              |
///        | liquidity | BOTH legs, in the ratio the pool will accept         |
///
///      Fees arrive as two legs of roughly half the value each, so any
///      allocation skewed past that mix has to be reconciled. The requirements
///      are summed, NETTED, and settled with ONE swap in whichever direction is
///      short - never two. The design is self-balancing across creators: a
///      creator-heavy launch sells the token leg, a burn-heavy launch buys the
///      token back with the quote leg.
///
///      ------------------------------------------------------------------
///      🔴 SPOT SIZES THE SWAP. IT NEVER ALLOCATES ANYTHING.
///      ------------------------------------------------------------------
///      Turning "60% of value" into "swap this many tokens" needs a price, and
///      the price here is `sqrtPriceX96` read straight off the pool - no oracle,
///      no TWAP, no observation written anywhere. That is safe for exactly one
///      reason and it is a reason about ORDER OF OPERATIONS:
///
///        the quoted price decides HOW BIG the swap is, and then every bucket is
///        paid a PROPORTION OF THE REALISED POST-SWAP BALANCE.
///
///      So a manipulated spot can only make the swap slightly the wrong size. It
///      cannot move value into an attacker's pocket, because no attacker-movable
///      number ever reaches a payout amount. {_allocate} takes no price argument
///      at all - that is the property, expressed as a function signature.
///      `HookedNettingTest.test_V4` moves the pool price hard immediately before
///      a crank and asserts every bucket still receives its exact proportion of
///      what was realised, and `test_V5` is the control that fires.
///
///      🔴 IF A FUTURE EDIT ROUTES A SIZED-FROM-SPOT NUMBER INTO AN ALLOCATION,
///      THAT IS THE DEFECT THIS MODEL EXISTS TO EXCLUDE. Report it; do not route
///      around it.
///
///      ------------------------------------------------------------------
///      🔴 WHAT "60% MEANS 60%" GUARANTEES, AND WHERE IT STOPS
///      ------------------------------------------------------------------
///      EXACT, ALWAYS, INDEPENDENT OF PRICE:
///        - the treasury's cut, in both currencies and in value, because it is
///          taken in kind BEFORE the swap;
///        - each bucket's share of the pot it is paid out of - the divisions are
///          truncating and the last bucket takes the REMAINDER, so the parts sum
///          to the pot exactly, to the wei;
///        - conservation: nothing arrives that is not paid, parked, or carried.
///
///      EXACT ONLY UP TO THE SWAP'S SLIPPAGE:
///        - the split of value BETWEEN the quote-paid buckets and the token-paid
///          ones. The netting swap pays the pool's own 1% fee and moves the price
///          against itself, so a 60% creator allocation delivers 60% of value
///          less that cost.
///
///      That is the reverse of the previous design's guarantee, which was exact
///      per leg and wrong per bucket. It belongs in the creator-facing copy, and
///      §5 of `ARGUS_V4_HOOKED_SPLITTER_REWORK.md` measures the deviation on a
///      fork rather than leaving a reader to discover it.
///
///      ------------------------------------------------------------------
///      🔴 THE LIQUIDITY BUCKET IS PRINCIPAL, NOT A DONATION
///      ------------------------------------------------------------------
///      It used to be paid by `PoolManager.donate`, which credits FEE GROWTH -
///      so the locked position harvested it back, a `(1-t)*L` fraction returned
///      here, and the treasury's EFFECTIVE cut became `t / (1 - (1-t)L)`,
///      reaching 100% at a 100% liquidity allocation. Measured at 0.900 per pass
///      to six figures, reported, and ruled on by the client: the bucket's share
///      is added to the locked position AS PRINCIPAL, through
///      {ArgusV4HookedLocker-addLiquidity}. Principal is not fee growth and is
///      never harvested, so the series does not exist and the treasury's
///      effective cut is 10.00% at EVERY liquidity allocation including 100%.
///
///      What that costs is stated where the locker's entry point is defined: the
///      locker's property weakens from "nothing can change the position" to
///      "nothing can REDUCE it".
///
///      ------------------------------------------------------------------
///      NOTHING HERE MAY REVERT BECAUSE ONE DESTINATION FAILED
///      ------------------------------------------------------------------
///      Every payout is a low-level call whose failure PARKS the amount and
///      emits, exactly as {ArgusV4FeeLocker-_push} and
///      {ArgusTaxProcessor-dispatch} do. A single recipient that cannot accept a
///      transfer must not be able to jam the other three buckets, and on this
///      line there is no owner to unstick anything afterwards. The netting swap
///      is held to the same rule: a swap that reverts is disclosed and the crank
///      continues at the un-netted ratio, because a permanently failing swap
///      must not freeze every payout forever.
///
///      ------------------------------------------------------------------
///      A DELTA, NEVER A BALANCE - AND HERE THAT NEEDS TWO COUNTERS
///      ------------------------------------------------------------------
///      This contract's quote holding contains parked claims and undelivered
///      principal as well as new revenue, and on Arc the quote asset IS the
///      native balance, so distributing what it HOLDS would re-pay other
///      people's parked money to whoever cranks next. {accountedQuote6} and
///      {accountedToken18} are the sum of everything already owed to somebody,
///      and {distribute} only ever splits `balance - accounted`. Do not
///      "simplify" either of them into a balance read.
///
///      The same rule governs the swap: `modifyLiquidities`-style return values
///      are instructions, so the swap's output is MEASURED as a balance delta.
///      That is also what makes the netting swap TAX-NEUTRAL at this address -
///      the hook takes its cut of our own swap and delivers it right back here,
///      so the measured delta is the gross output. Reasoned, then measured:
///      `HookedNettingTest.test_V6`.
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

    /// @notice The netting swap's size cap, in parts per million of the pool's
    ///         depth, PER BLOCK.
    ///
    /// @dev 🔴 DERIVED HERE, ON ARC, AND NOT IMPORTED FROM ANYWHERE.
    ///      `HookedSandwichLadderTest` sweeps a real sandwich against a real
    ///      launched pool - attacker front-run, our swap, attacker unwind - over
    ///      a grid of front-run sizes, and reports the BEST attack at each rung.
    ///      Everything is measured at `taxBps = 0`, which is a legal launch and
    ///      the worst case: a launch's tax is paid by the attacker on both legs
    ///      of the sandwich and is the single largest deterrent, so measuring
    ///      with one would produce a flattering number that does not bound the
    ///      shipped range.
    ///
    ///      MEASURED BREAK-EVEN: between 10,000 and 11,000 ppm of depth. At
    ///      10,000 ppm the best sandwich loses 5 ppm of depth; at 11,000 it wins
    ///      28 buying and 27 selling. The two directions agree to a ppm, and so
    ///      does a pool ELEVEN TIMES DEEPER - the whole ladder returns the same
    ///      ppm figures at both depths, which is what makes one number
    ///      transferable across pool sizes.
    ///
    ///      AT THIS CAP THE BEST SANDWICH LOSES 50 ppm OF DEPTH, in both
    ///      directions and at both depths. 5,000 ppm is not merely below
    ///      break-even; it is the TROUGH of the attacker's loss curve, which
    ///      turns back up on either side. Margin to break-even is 5,000-6,000
    ///      ppm on an axis where the measured profit swings from -50 ppm to
    ///      +4,674 ppm, so the choice is not a coin-flip between two adjacent
    ///      rungs.
    ///
    ///      🔴 IT IS NOW A CEILING ON ACCUMULATED CREDIT, NOT A PER-BLOCK
    ///      ALLOWANCE, AND THE DIFFERENCE IS THE WHOLE OF F-2. A per-call cap is
    ///      drained by calling repeatedly inside one transaction; a per-block
    ///      cap is drained by calling once per block; a per-window cap is
    ///      drained by waiting out the window, which costs nothing. This number
    ///      is the most credit {SWAP_CREDIT_MULTIPLE} may ever bank, so ONE
    ///      displacement meets at most ONE capped fill however long it is held
    ///      and however many times `distribute()` is called - and at this cap
    ///      that fill LOSES the attacker money. Buying a second fill means
    ///      minting a second cap of credit, which means paying for it.
    uint256 internal constant SWAP_CAP_PPM = 5_000;

    /// @notice How much netting swap ONE unit of arrived fee buys.
    ///
    /// @dev 🔴 THIS IS THE F-2 FIX, AND THE THING IT CHANGES IS THE UNIT.
    ///      `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-2 falsified the acceptance of
    ///      the multi-block campaign: an attacker who HOLDS a displacement pays
    ///      the round trip ONCE and collects the adverse fill K times, and
    ///      `distribute()` is permissionless so they run the cranks
    ///      themselves.
    ///
    ///      REWORK 2 ANSWERED THAT WITH TIME - a cumulative budget over eight
    ///      blocks - AND TIME IS THE ATTACKER'S VARIABLE, NOT OURS. Any bound
    ///      of the form "X per period" is chosen by the attacker, because they
    ///      choose how many periods to hold and HOLDING IS NOT BILLED. Measured
    ///      on the shipped rework-2 contract, `test_M4`: at a gap of ONE block
    ///      the window binds and the campaign loses 101 ppm; at a gap of 32,
    ///      256 or 1,024 blocks it collects four full budgets and wins 194 ppm,
    ///      byte-identical at all three. The bound was outrun by waiting, and
    ///      waiting cost nothing.
    ///
    ///      THE UNIT IS NOW FEE ACCRUAL. The budget is not a rate, it is a
    ///      CREDIT, and it is minted only by fees ARRIVING at this contract:
    ///
    ///          cumulative swapped <= SWAP_CREDIT_MULTIPLE x cumulative
    ///                                escrowed + one {SWAP_CAP_PPM} allowance
    ///
    ///      Blocks mint nothing. Cranking mints nothing. Holding a displacement
    ///      for a thousand blocks mints nothing. The ONLY thing that mints
    ///      budget is value arriving at this address, and on a live pool that
    ///      value is the position's 1% LP fee - so budget is bought with
    ///      trading volume, which is the one thing the attacker cannot get for
    ///      free. They may buy it directly (donate to this contract, or trade
    ///      and pay the fee), and then they have paid for it; or they may wait
    ///      for organic volume to mint it, and that same volume is what arbs
    ///      their displacement away.
    ///
    ///      🔴 THE CEILING IS STILL {SWAP_CAP_PPM} AND THAT IS DELIBERATE.
    ///      Credit accumulates to at most one cap, so however long a launch
    ///      sits quiet, ONE displacement still meets at most one capped fill -
    ///      which is the sandwich bound `HookedSandwichLadderTest` measured and
    ///      the trough of the attacker's loss curve. Without the ceiling a
    ///      month of quiet accrual would be one enormous fill.
    ///
    ///      🔴 THE MULTIPLE, AND BOTH DIRECTIONS IT CAN BE WRONG IN.
    ///
    ///      TOO HIGH and the attacker's cost never reaches parity: they mint
    ///      budget cheaply and the escrow term stops binding. Measured
    ///      (`test_N4`): buying one extra capped fill by donating costs
    ///      {SWAP_CAP_PPM} / MULTIPLE ppm of depth and yields ~98 ppm, so
    ///      parity sits near MULTIPLE = 51. Four is an order of magnitude
    ///      below that.
    ///
    ///      TOO LOW and an honest BACKLOG never drains, permanently, on a
    ///      contract with no owner. A crank converts at most its own arrival,
    ///      so MULTIPLE = 1 lets each arrival pay for exactly itself and leaves
    ///      no capacity for anything a capped crank had to carry - the backlog
    ///      would stand forever. MULTIPLE = 4 gives every arrival three parts
    ///      of drainage for one part of its own need, so a burst of four times
    ///      the ceiling clears inside a handful of ordinary cranks
    ///      (`test_N5` measures the drain).
    ///
    ///      A power of two, so the mint is a shift and carries no rounding of
    ///      its own.
    uint256 internal constant SWAP_CREDIT_MULTIPLE = 4;

    /// @dev A belt on top of the size cap, in ppm of `sqrtPriceX96`. The size
    ///      cap is computed from the pool's CURRENT in-range liquidity, so it
    ///      cannot see liquidity thinning beyond the active tick; this bounds
    ///      the execution when it does. Set at 4x the intended move so it never
    ///      binds on a normal crank.
    ///
    ///      🔴 IT IS ANCHORED ON A PRICE AN ATTACKER MAY HAVE JUST MOVED, SO IT
    ///      BOUNDS EXECUTION QUALITY AND NOT MANIPULATION. The manipulation
    ///      bound is {SWAP_CAP_PPM} and nothing else. A limit relative to spot is
    ///      exactly the vacuous control this design is required not to rely on,
    ///      and it is kept only for the failure it CAN see.
    uint256 internal constant SWAP_LIMIT_PPM = 20_000;

    uint256 private constant PPM = 1_000_000;

    // -------------------------------------------------------------- storage --

    /// @notice The Portal that deployed this splitter. The only address that may
    ///         {initialize} or {bindRange} it.
    address public portal;

    address public token;
    address public hook;
    address public locker;
    address public treasury;
    address public creator;
    address public poolManager;
    address public stateView;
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

    /// @notice The locked position's range, bound one-shot by the Portal after
    ///         the curve is minted.
    /// @dev A SECOND ONE-SHOT CALL RATHER THAN A CONSTRUCTOR ARGUMENT, and the
    ///      reason is ordering: `ArgusV4HookedPortal.launch` initializes this
    ///      contract BEFORE it opens the pool, because the token must be told to
    ///      exempt this address and the token must exist before the pool can be
    ///      priced - so the tick range does not exist yet at {initialize}. This
    ///      mirrors {ArgusV4HookedLocker-bindPosition}, which is a second
    ///      one-shot call for the same reason.
    int24 public tickLower;
    int24 public tickUpper;
    bool public rangeBound;

    uint160 public sqrtLowerX96;
    uint160 public sqrtUpperX96;

    /// @notice The protocol's cut, taken off the top of BOTH streams and BOTH
    ///         currencies before the creator's allocation is applied.
    /// @dev 1000 = 10%, matching the hookless v4 line's `lockerTreasuryBps` and
    ///      the v3 line's `argusFeeBps` ceiling. Permanent at Portal deploy;
    ///      there is no setter here and none there.
    ///
    ///      🔴 TAKEN IN KIND, ON BOTH LEGS, BEFORE THE SWAP - which is what
    ///      makes it the one bucket whose "10% means 10%" is exact in both
    ///      currencies AND in value, under every allocation and at every price.
    uint16 public treasuryBps;

    /// @notice The creator's allocation of what is left. Sums to exactly 10000.
    uint16 public creatorBps;
    uint16 public burnBps;
    uint16 public dividendBps;
    uint16 public liquidityBps;

    /// @notice Everything this contract holds that is already owed to somebody:
    ///         parked claims plus undelivered principal.
    uint256 public accountedQuote6;
    uint256 public accountedToken18;

    /// @notice Liquidity-bucket money whose principal add has not landed yet.
    /// @dev The add fails or under-consumes for ordinary reasons - a pool state
    ///      that cannot take the ratio offered, a rounding residue on whichever
    ///      side {ArgusV4Liquidity-liquidityForAmounts} did not bind on. Parking
    ///      and retrying on the next crank is the whole answer; there is no owner
    ///      to rescue it and none is wanted.
    ///
    ///      🔴 PARKED, NOT RE-SPLIT, AND THAT IS WHAT KEEPS THE TREASURY'S CUT
    ///      AT EXACTLY 10.00%. Value that has entered the liquidity bucket never
    ///      re-enters the revenue stream; if it did, the residue would be taxed a
    ///      second time and the effective cut would drift with the allocation -
    ///      which is the defect this rework was commissioned to remove.
    uint256 public pendingPrincipalQuote6;
    uint256 public pendingPrincipalToken18;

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

    /// @notice The netting swap budget, in ppm of depth, UNSPENT. See
    ///         {SWAP_CREDIT_MULTIPLE}. Seeded with one {SWAP_CAP_PPM} at
    ///         {initialize} - the "one allowance" of the invariant - and after
    ///         that it moves only two ways: minted by fees arriving, spent by a
    ///         netting swap that returned.
    uint32 private _swapCreditPpm;

    /// @notice The unaccounted balance this contract held at the end of the
    ///         last crank that swapped, per leg.
    ///
    /// @dev 🔴 THE MARK IS WHAT MAKES THE CREDIT NON-CIRCULAR, AND WITHOUT IT
    ///      THE WHOLE CONSTRUCTION IS VACUOUS. An "arrival" is
    ///      `balance - accounted`, so a leg CARRIED by a capped crank looks
    ///      exactly like a fresh fee next crank. Minting from the raw arrival
    ///      would therefore let the attacker mint budget by cranking - the pot
    ///      they are draining would pay for its own draining - and the bound
    ///      would be weaker than the per-block cap it replaced. Minting from
    ///      `arrival - mark` mints from genuinely NEW value and nothing else.
    ///
    ///      IT IS ADVANCED ONLY BY A CRANK THAT SWAPPED, and that direction is
    ///      chosen rather than incidental. A stale-high mark UNDER-credits (the
    ///      subtraction saturates at zero); a stale-low mark would
    ///      OVER-credit. So a failed netting, and an F-6 refusal, both leave
    ///      the mark alone - their arrival is still owed its credit and will
    ///      mint when a crank finally converts it.
    uint256 private _escrowMarkQuote6;
    uint256 private _escrowMarkToken18;

    // --------------------------------------------------------------- events --

    event Initialized(address indexed token, address indexed hook, address indexed locker);
    event RangeBound(int24 tickLower, int24 tickUpper);

    /// @dev What was PROCESSED this crank, per currency, and what was left for
    ///      the next one because the swap cap bound.
    event Distributed(
        uint256 quoteUsdc6, uint256 tokenAmount18, uint256 carriedQuote6, uint256 carriedToken18
    );

    event Paid(address indexed to, address indexed currency, uint256 amount);
    event PayFailed(address indexed to, address indexed currency, uint256 amount);
    event Claimed(address indexed to, address indexed currency, uint256 amount);

    event Burned(uint256 amountToken18);
    event BurnFailed(uint256 amountToken18);

    event DividendFunded(address indexed asset, uint256 amount);
    event DividendFundFailed(address indexed asset, uint256 amount);

    /// @notice The dividend reached the tracker but its `syncDeposit` reverted,
    ///         so the balance is there and the accumulator has not moved yet.
    /// @dev Anyone may call `syncDeposit()` to credit it - that is why this is
    ///      not a failure. It is NOT {DividendFunded}, because that event says
    ///      the accumulator moved. See F-9.
    event DividendDeliveredUnsynced(address indexed asset, uint256 amount);

    /// @notice The netting swap, with the price it was SIZED at and the amount
    ///         actually realised - so the two are auditable from logs and a
    ///         reader can see that the second is what was allocated.
    event Netted(
        bool sellingToken,
        uint256 amountIn,
        uint256 amountOut,
        uint160 sqrtPriceX96,
        bool capped
    );
    event NettingSwapFailed(bool sellingToken, uint256 amountIn);

    /// @notice A leg whose currency has NO claimant under this launch's
    ///         allocation, carried to the next crank UNTAXED instead of being
    ///         taxed into a pot nobody can be paid out of.
    /// @dev See {_carryUnclaimedLeg}. Disclosed on chain, per crank, because the
    ///      alternative reading - a silently shrinking balance - is exactly what
    ///      made F-1's bleed invisible for as long as it was.
    event UnclaimedLegCarried(bool tokenLeg, uint256 amount);

    event PrincipalDelivered(uint256 quoteUsdc6, uint256 tokenAmount18, uint128 liquidityAdded);
    event PrincipalParked(uint256 quoteUsdc6, uint256 tokenAmount18);

    /// @notice Emitted when the dividend allocation has no tracker to reach and
    ///         is folded into the liquidity bucket for the crank.
    /// @dev The one reroute the value model still has. Under `RewardMode.NONE`
    ///      there is no tracker and no accumulator, so a dividend share has
    ///      nowhere to go; folding it into liquidity is the only destination that
    ///      is unconditionally valid with no configuration. Disclosed on chain,
    ///      per crank, rather than only in a report.
    event DividendRerouted(uint16 bps, bytes32 indexed reason);

    bytes32 internal constant REASON_NO_REWARD_TRACKER = "NO_REWARD_TRACKER";
    bytes32 internal constant REASON_TRACKER_ASSET_UNKNOWN = "TRACKER_ASSET_UNKNOWN";

    // --------------------------------------------------------------- errors --

    error InvalidAllocation();
    error InvalidTreasuryShare();
    error InvalidRange();
    error RangeAlreadyBound();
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
                || cfg.poolManager == address(0) || cfg.stateView == address(0)
                || cfg.quoteAsset == address(0) || cfg.treasury == address(0)
                || cfg.creator == address(0)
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
        stateView = cfg.stateView;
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

        // THE "ONE ALLOWANCE" OF THE F-2 INVARIANT. A launch has escrowed
        // nothing yet, so without this the first crank could convert only what
        // its own first arrival minted. One cap is the same quantity a single
        // displacement may ever meet, so seeding it costs the bound nothing
        // and it is what keeps `swapBudgetRemainingPpm()` honest on a fresh
        // splitter.
        _swapCreditPpm = uint32(SWAP_CAP_PPM);

        // A TRACKER READ MUST NOT BE ABLE TO FAIL A LAUNCH, and the reasoning is
        // {ArgusV4LaunchToken-_wireRewards}'s verbatim: losing rewards is
        // recoverable by launching again, a launch that reverts after the Portal
        // has already deployed a locker and a hook is not. A token that cannot
        // answer yields no tracker and the dividend allocation folds into
        // liquidity.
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

    /// @notice Record the locked position's tick range. One-shot, Portal only.
    ///
    /// @dev THE RANGE IS WHAT THE LIQUIDITY BUCKET IS SIZED AGAINST. Its two
    ///      sqrt prices decide, at any spot, what fraction of a principal add the
    ///      pool will take in each currency - and that fraction is a weight in
    ///      the netting, so a wrong range would mis-size every swap. It is
    ///      therefore written once, by the Portal, in the launch transaction, and
    ///      never again.
    ///
    ///      UNTIL IT IS SET, {distribute} DOES NOTHING AND RETURNS ZERO. That is
    ///      unreachable in production - the Portal binds it inside `launch`,
    ///      before the pool has traded and therefore before any revenue can
    ///      exist - and it is a fail-closed guard rather than a behaviour.
    ///      Distributing without it would mean guessing the liquidity bucket's
    ///      currency mix, which is the one thing this function exists to know.
    function bindRange(int24 lower, int24 upper) external {
        if (msg.sender != portal) revert ArgusErrors.OnlyPortal();
        if (rangeBound) revert RangeAlreadyBound();
        if (lower >= upper) revert InvalidRange();

        tickLower = lower;
        tickUpper = upper;
        sqrtLowerX96 = TickMath.getSqrtRatioAtTick(lower);
        sqrtUpperX96 = TickMath.getSqrtRatioAtTick(upper);
        rangeBound = true;

        emit RangeBound(lower, upper);
    }

    // ----------------------------------------------------------- distribute --

    /// @dev One crank's working state. A memory struct rather than locals
    ///      because the netting is at the 0.8.24 stack limit and `via_ir` is off
    ///      repo-wide - turning it on would move the compiled bytecode of ten
    ///      frozen contracts whose deploy PR is open.
    struct Crank {
        uint256 quote6;
        uint256 token18;
        uint256 carriedQuote6;
        uint256 carriedToken18;
        uint160 sqrtPriceX96;
        uint128 liquidity;
        uint256 potQuote6;
        uint256 potToken18;
        uint16 wQuote;
        uint16 wToken;
        uint16 divQuoteBps;
        uint16 divTokenBps;
        /// @dev The swap budget {_capPlan} INTENDS to spend, in ppm of depth.
        ///      Carried in memory rather than written to storage by the planner,
        ///      because the budget is committed only by a swap that SUCCEEDED -
        ///      see {_commitCap}. A memory field rather than a return value and
        ///      a local: `_net` is at the 0.8.24 stack limit and `via_ir` is off
        ///      repo-wide.
        uint32 swapPpm;
        /// @dev The credit {_capPlan} found this crank's NEW arrivals mint, in
        ///      ppm of depth. Computed by the planner and applied by
        ///      {_commitCap}, for the same reason `swapPpm` is: nothing about
        ///      the budget is written until a swap has returned.
        uint32 mintPpm;
        /// @dev Whether this crank CONSUMED any of what arrived. `distribute`
        ///      re-marks the escrow only when it is true - see
        ///      {_escrowMarkQuote6}. It is a measurement of the crank's own
        ///      outcome rather than of which branch it took, which is what
        ///      makes the three non-processing outcomes - a failed netting, an
        ///      F-6 refusal, and a crank with no budget - all leave the mark
        ///      alone without any of them being named here.
        bool processed;
    }

    /// @notice Split and pay out everything that has arrived since the last
    ///         crank. Permissionless; the caller earns nothing for it.
    ///
    /// @return quoteUsdc6 quote units PROCESSED (not necessarily what arrived)
    /// @return tokenAmount18 token units PROCESSED
    ///
    /// @dev SUCCEEDS ON NOTHING rather than reverting, like
    ///      {ArgusV4FeeLocker-collect} and for the same reason: it is called
    ///      speculatively by keepers and folded into other flows, and a revert
    ///      on "nothing to do" turns that into a failed transaction.
    ///
    ///      It also RETRIES a parked principal add even when no new revenue has
    ///      arrived, which is the only way undelivered principal ever moves.
    function distribute() external nonReentrant returns (uint256 quoteUsdc6, uint256 tokenAmount18) {
        if (!rangeBound) return (0, 0);

        Crank memory c;
        c.quote6 = IERC20(quoteAsset).balanceOf(address(this)) - accountedQuote6;
        c.token18 = IERC20(token).balanceOf(address(this)) - accountedToken18;

        uint256 pq = pendingPrincipalQuote6;
        uint256 pt = pendingPrincipalToken18;

        if (c.quote6 == 0 && c.token18 == 0 && pq == 0 && pt == 0) return (0, 0);

        // The parked principal is being spent by this call, so it leaves the
        // owed set before anything moves. If the add fails again it is put back,
        // together with whatever this crank added.
        if (pq != 0 || pt != 0) {
            pendingPrincipalQuote6 = 0;
            pendingPrincipalToken18 = 0;
            accountedQuote6 -= pq;
            accountedToken18 -= pt;
        }

        _readPool(c);
        _net(c);

        emit Distributed(c.quote6, c.token18, c.carriedQuote6, c.carriedToken18);

        (uint256 liqQuote6, uint256 liqToken18) = _allocate(c);
        _deliverPrincipal(liqQuote6 + pq, liqToken18 + pt, c.sqrtPriceX96);

        // 🔴 RE-MARK THE ESCROW, AND DO IT BY MEASURING THE BALANCE RATHER THAN
        // BY TRUSTING THE CARRY. Everything this crank distributed is now
        // either gone or ACCOUNTED, so what is left unaccounted is exactly what
        // the next crank must not mint a second time. Deriving it from
        // `c.carried*` would be a delta; this is a receipt, which is the repo's
        // standing rule (C-2) and the only form that survives a payout path
        // this line has not been re-read against.
        //
        // ONLY WHEN SOMETHING WAS PROCESSED. See {_escrowMarkQuote6} for why
        // that direction is the safe one, and `Crank.processed` for why the
        // condition is the crank's outcome rather than its branch.
        if (c.processed) {
            uint256 bq = IERC20(quoteAsset).balanceOf(address(this));
            uint256 bt = IERC20(token).balanceOf(address(this));
            uint256 aq = accountedQuote6;
            uint256 at = accountedToken18;
            // Saturating, not checked: `balance >= accounted` is an invariant
            // (`test_E1`) and not a thing to revert a whole crank over on a
            // contract with no owner and no pause.
            _escrowMarkQuote6 = bq > aq ? bq - aq : 0;
            _escrowMarkToken18 = bt > at ? bt - at : 0;
        }

        return (c.quote6, c.token18);
    }

    // -------------------------------------------------------------- netting --

    /// @dev Read spot and depth, and turn the four allocations into two
    ///      per-currency weights that sum to exactly `BPS`.
    ///
    ///      THE DIVIDEND BUCKET'S CURRENCY IS THE TRACKER'S, not a choice made
    ///      here: a tracker has ONE `payoutAsset` and one accumulator, fixed by
    ///      the creator as `QUOTE` or `IN_KIND` at launch. With no tracker at all
    ///      (`RewardMode.NONE`) the allocation has nowhere to go and folds into
    ///      liquidity, disclosed by {DividendRerouted}.
    ///
    ///      THE LIQUIDITY BUCKET'S CURRENCY MIX IS THE POOL'S. See
    ///      {ArgusV4Liquidity-quoteShareBps}: it is a function of three sqrt
    ///      prices, and below the range it is 100% token - which is exactly the
    ///      state in which the old `donate` used to fail outright.
    function _readPool(Crank memory c) private {
        bytes32 id = keccak256(abi.encode(poolKey()));
        (c.sqrtPriceX96,,,) = IV4StateViewMin(stateView).getSlot0(id);
        c.liquidity = IV4StateViewMin(stateView).getLiquidity(id);

        bytes32 reason;
        (c.wQuote, c.wToken, c.divQuoteBps, c.divTokenBps, reason) = _weights(c.sqrtPriceX96);
        if (reason != bytes32(0)) emit DividendRerouted(dividendBps, reason);
    }

    /// @notice The two per-currency weights, derived from the allocation, the
    ///         tracker's payout asset and the pool's own add ratio at `sqrtP`.
    ///
    /// @return wQuote total weight of the buckets paid in the quote asset, bps
    /// @return wToken total weight of the buckets paid in the launched token, bps
    /// @return divQuoteBps the dividend bucket's weight, if it is quote-paid
    /// @return divTokenBps the dividend bucket's weight, if it is token-paid
    /// @return reason non-zero when the dividend allocation was folded into
    ///         liquidity, naming why
    ///
    /// @dev A `view` and separate from {_readPool} so `HookedWeightsTest` can
    ///      fuzz the identity `wQuote + wToken == BPS` over every allocation and
    ///      every price WITHOUT a pool, a swap or a fork - and so that the thing
    ///      fuzzed is this function's own body rather than a copy of it.
    function _weights(uint160 sqrtPriceX96)
        internal
        view
        returns (uint16 wQuote, uint16 wToken, uint16 divQuoteBps, uint16 divTokenBps, bytes32 reason)
    {
        uint16 div = dividendBps;
        uint16 liq = liquidityBps;

        if (div != 0) {
            if (rewardTracker == address(0)) {
                reason = REASON_NO_REWARD_TRACKER;
                liq += div;
            } else if (trackerPayoutAsset == quoteAsset) {
                divQuoteBps = div;
            } else if (trackerPayoutAsset == token) {
                divTokenBps = div;
            } else {
                // A tracker that pays neither of this pool's currencies cannot
                // be reached by anything here. Unreachable through the Portal -
                // the token wires its own tracker to one of the two - and folded
                // rather than reverted because a launch's whole fee stream must
                // not depend on it.
                reason = REASON_TRACKER_ASSET_UNKNOWN;
                liq += div;
            }
        }

        uint256 qs =
            ArgusV4Liquidity.quoteShareBps(sqrtPriceX96, sqrtLowerX96, sqrtUpperX96, quoteIsToken0);
        uint16 liqQuote = uint16((uint256(liq) * qs) / ArgusConstants.BPS);

        // The two sum to exactly BPS: `creator + burn + div + liq` is the
        // allocation, which {initialize} refused unless it summed to BPS, and
        // `liqQuote` is split off `liq` by SUBTRACTION rather than by a second
        // truncating multiplication.
        wQuote = creatorBps + divQuoteBps + liqQuote;
        wToken = burnBps + divTokenBps + (liq - liqQuote);
    }

    /// @dev THE NETTING. Value both legs at spot, work out how much of the total
    ///      each currency's claimants need, and close the gap with ONE swap.
    ///
    ///      🔴 THE SWAP HAPPENS BEFORE THE TREASURY IS PAID, AND THE ORDER IS
    ///      THE WHOLE OF THE F-1 FIX. `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-1
    ///      measured a stranger holding `PoolManager.unlock` making this swap
    ///      fail for 165,066 gas a block, while the treasury still took its
    ///      in-kind 10% of the arrivals - 91.99% of the token leg in 24 blocks,
    ///      `0.9^24` to three figures, because a `wToken == 0` launch leaves the
    ///      token pot with no claimant so it is re-taxed every crank.
    ///
    ///      THE INVARIANT THAT REPLACES IT: **nothing is taken from a
    ///      distribution until that distribution completes.** A netting swap
    ///      that fails now processes NOTHING - no treasury cut, no payout, no
    ///      budget spent - and the whole arrival is carried, unaccounted, to the
    ///      next crank. It is still DISCLOSED and it still does not revert, so
    ///      the liveness property {NettingSwapFailed} was written for is
    ///      unchanged; only the value transfer is gone.
    ///
    ///      THE TREASURY COMES OFF THE TOP, IN KIND - which is
    ///      `ArgusTaxProcessor._intake`'s shape and is what makes "the treasury
    ///      takes 10%" mean the same thing on all three Argus lines. It is paid
    ///      in the currencies it arrived in, at the ratio it arrived in, at a
    ///      price used for nothing but sizing. What moved is WHEN, not HOW MUCH:
    ///      on every crank that completes, the cut is byte-identical to the
    ///      previous design's.
    ///
    ///      ONE SWAP, NEVER TWO. The requirements are summed per currency and
    ///      netted, so a crank either sells the token leg or buys with the quote
    ///      leg. A design that paid each bucket by swapping for it would cross
    ///      the spread once per bucket.
    function _net(Crank memory c) private {
        uint16 t = treasuryBps;

        // The notional post-treasury legs, used ONLY to size. Nothing is paid
        // from these numbers.
        (uint256 qn, uint256 tn) = _postTreasury(c, t);

        bool selling;
        uint256 amountIn;
        {
            uint256 value = qn + _quoteValueOf(tn, c.sqrtPriceX96);
            uint256 needQuote = (value * c.wQuote) / ArgusConstants.BPS;
            if (needQuote > qn) {
                selling = true;
                amountIn = _tokenValueOf(needQuote - qn, c.sqrtPriceX96);
            } else {
                amountIn = qn - needQuote;
            }
        }

        (bool capped, uint256 allowed) = _capPlan(c, selling, amountIn);
        if (capped) {
            // Every quantity above is linear in the arrivals, so re-deriving the
            // two legs from the scaled arrivals is the whole of the adjustment.
            (qn, tn) = _postTreasury(c, t);
            amountIn = allowed;
        }

        // A CLAMP, NOT A CORRECTION. `needQuote <= value` holds by construction
        // (`wQuote <= BPS`), so `amountIn <= tn` follows - to within the rounding
        // of two `mulDiv`s. This bounds that rounding rather than any modelling
        // error, and a swap of more than is held would revert in settlement.
        if (selling) {
            if (amountIn > tn) amountIn = tn;
        } else if (amountIn > qn) {
            amountIn = qn;
        }

        uint256 spent;
        uint256 got;
        if (amountIn != 0) {
            bool ok;
            (ok, spent, got) = _swap(selling, amountIn, c.sqrtPriceX96);
            if (!ok) {
                // 🔴 F-1. NOTHING IS TAKEN FROM A DISTRIBUTION THAT DID NOT
                // COMPLETE. No treasury cut, no payout, and {_commitCap} is not
                // reached so the block's swap budget is untouched - which is
                // what stops a jam denying the block to an honest crank behind
                // it. Everything that arrived becomes the next crank's revenue:
                // it is still in this contract's balance and still unaccounted,
                // so it is carried by doing nothing to it, with no second
                // counter and no path by which it can be counted twice.
                emit NettingSwapFailed(selling, amountIn);
                c.carriedQuote6 += c.quote6;
                c.carriedToken18 += c.token18;
                c.quote6 = 0;
                c.token18 = 0;
                return;
            }
            _commitCap(c);
            emit Netted(selling, spent, got, c.sqrtPriceX96, capped);
        }

        // 🔴 BEFORE THE TAX, NOT AFTER IT. An unclaimed leg is shrunk to the
        // part the swap engaged FIRST, so the treasury's cut below is computed
        // on the reduced arrival. Doing it the other way round - which is what
        // the first draft of this fix did - pays the treasury 10% of a residue
        // that is then carried, i.e. it leaves the whole partial-fill half of
        // F-1's bleed intact while looking fixed. `test_Q3` caught it.
        _carryUnclaimedLeg(c, t, selling, spent);
        (qn, tn) = _postTreasury(c, t);

        c.potQuote6 = qn;
        c.potToken18 = tn;
        if (selling) {
            c.potToken18 -= spent;
            c.potQuote6 += got;
        } else {
            c.potQuote6 -= spent;
            c.potToken18 += got;
        }

        // THE TREASURY, IN KIND, ON THE ARRIVALS THIS CRANK IS DISTRIBUTING.
        _pushQuote(treasury, c.quote6 - qn);
        _pushToken(treasury, c.token18 - tn);

        // 🔴 DID THIS CRANK CONSUME ANY OF WHAT ARRIVED? That, and not which
        // branch ran, is what decides whether the escrow may be re-marked -
        // see {_escrowMarkQuote6}. Both legs are the PROCESSED amounts by this
        // line; the failed-netting path zeroed them and returned above, and an
        // F-6 refusal reaches here with both at zero because {_capPlan} scaled
        // them away. So the three outcomes that must not re-mark all report
        // false without any of them being tested for by name.
        c.processed = c.quote6 != 0 || c.token18 != 0;
    }

    /// @dev The two arrival legs less the treasury's cut.
    ///
    ///      🔴 ONE COMPUTATION SITE, ON PURPOSE. The F-1 restructure needs this
    ///      three times - to size the swap, to re-derive after the cap scales
    ///      the arrivals, and again after an unclaimed leg is shrunk - and
    ///      writing it out three times made the mutation harness's `MS4` (the
    ///      treasury cut deleted) SURVIVE: the mutant edited one site and the
    ///      other two still applied the cut, so the guard read as covered while
    ///      a real deletion would have been caught by nothing. A single site is
    ///      a single thing for a mutant to delete.
    function _postTreasury(Crank memory c, uint16 t)
        private
        pure
        returns (uint256 qn, uint256 tn)
    {
        qn = c.quote6 - (c.quote6 * t) / ArgusConstants.BPS;
        tn = c.token18 - (c.token18 * t) / ArgusConstants.BPS;
    }

    /// @notice 🔴 THE SECOND HALF OF F-1, AND IT IS SEPARABLE FROM THE FIRST.
    ///         A LEG WITH NO CLAIMANT IS NOT DISTRIBUTED, SO IT IS NOT TAXED.
    ///
    /// @dev `[10000, 0, 0, 0]` under `RewardMode.NONE` is a legal launch and it
    ///      yields `wToken == 0`: literally nothing wants the launched token, so
    ///      the netting is supposed to sell ALL of it and pay the creator in
    ///      quote. When the sale is short - a bound price limit, a capped crank,
    ///      a pool that took less than it was offered - the remainder sits in a
    ///      pot `_shares(pot, 0, 0, 0)` returns zeros for. It had already been
    ///      taxed on arrival, it reaches nobody, and next crank it is revenue
    ///      again and is taxed AGAIN. That is the geometric bleed F-1 measured,
    ///      and it survives the first half of the fix because it needs no
    ///      attacker: a bound price limit is enough.
    ///
    ///      THE RULE: the treasury's cut on such a leg is taken on the portion
    ///      the swap actually CONSUMED, and the rest is carried untaxed.
    ///      `engaged = spent + spent * t / (BPS - t)` inverts the arrival tax
    ///      exactly, so a crank that sells the whole leg pays a byte-identical
    ///      cut to the previous design - which is why §8's 10.00-10.06% band is
    ///      undisturbed - and a crank that sells none pays nothing.
    ///
    ///      🔴 IT KEYS ON THE WEIGHT, NOT ON THE SWAP DIRECTION, AND THE FIRST
    ///      DRAFT OF THIS FIX GOT THAT WRONG. It read `if (selling ? c.wToken !=
    ///      0 : c.wQuote != 0) return;`, on the argument that the unclaimed leg
    ///      is always the swap's INPUT leg - `wToken == 0` forces `needQuote ==
    ///      value >= qn` so the crank sells the token, and `wQuote == 0` forces
    ///      `needQuote == 0 <= qn` so it spends the quote. That is true whenever
    ///      a swap is sized, and it is FALSE in the dust regime: once the token
    ///      residue is worth less than ONE quote unit at spot,
    ///      `_quoteValueOf(tn)` truncates to zero, `needQuote == qn`, the crank
    ///      is classified as buying with `amountIn == 0`, and the branch above
    ///      returned early - leaving the no-claimant token leg taxed 10% on
    ///      arrival, every crank, forever. `test_R2` measured that tail decaying
    ///      by exactly 0.9 per crank: the same geometric bleed F-1 reported, at
    ///      dust scale, surviving the fix for it.
    ///
    ///      `wQuote + wToken == BPS` means at most one of these can fire, and
    ///      `spent` is credited only to the leg the swap actually consumed.
    function _carryUnclaimedLeg(Crank memory c, uint16 t, bool selling, uint256 spent) private {
        if (c.wToken == 0) {
            _carryLeg(c, t, true, selling ? spent : 0);
        } else if (c.wQuote == 0) {
            _carryLeg(c, t, false, selling ? 0 : spent);
        }
    }

    /// @dev `used` is what the netting swap CONSUMED of this leg - zero when the
    ///      swap did not run, or ran in the other direction, in which case the
    ///      whole leg is carried and nothing is taxed.
    function _carryLeg(Crank memory c, uint16 t, bool tokenLeg, uint256 used) private {
        uint256 arrived = tokenLeg ? c.token18 : c.quote6;
        if (arrived == 0) return;

        // The arrival-side tax attributable to what the swap consumed. Never
        // more than what is left after the spend, because `used <= arrived -
        // arrived * t / BPS` holds by the clamp in {_net}.
        uint256 engaged = used + Math.mulDiv(used, t, ArgusConstants.BPS - t);
        if (engaged > arrived) engaged = arrived;

        if (tokenLeg) {
            c.carriedToken18 += c.token18 - engaged;
            c.token18 = engaged;
        } else {
            c.carriedQuote6 += c.quote6 - engaged;
            c.quote6 = engaged;
        }
        emit UnclaimedLegCarried(tokenLeg, arrived - engaged);
    }

    /// @dev The per-block sandwich cap, PLANNED but not committed. Returns
    ///      whether it bound and, if it did, the swap size that is allowed -
    ///      having scaled the crank's arrivals by the same factor so every
    ///      proportion downstream stays exact.
    ///
    ///      🔴 IT WRITES NO STORAGE, AND THAT IS THE OTHER HALF OF F-1. The
    ///      previous version spent the block's budget BEFORE the swap, so a
    ///      crank that was about to fail still burned the block - which is what
    ///      made the audit's jam a complete denial rather than a race
    ///      (`test_A3`). The budget is now committed by {_commitCap}, reached
    ///      only on a swap that returned.
    ///
    ///      🔴 THE BUDGET IS SPENT IN PPM OF DEPTH, NOT IN TOKENS. That is what
    ///      makes it survive a pool whose depth changes between two calls in the
    ///      same block: two swaps of 2,500 ppm spend the same budget whether the
    ///      pool grew or shrank in between, where a budget denominated in tokens
    ///      would be refilled by anyone who moved the price.
    ///
    ///      🔴 F-6. NO DEPTH MEANS NO SWAP, NOT AN UNCAPPED ONE. The previous
    ///      version returned `(false, amountIn)` when in-range liquidity or the
    ///      input-side depth was zero, which disabled the cap and let the crank
    ///      swap an unbounded size - so "the manipulation bound is
    ///      {SWAP_CAP_PPM} and nothing else" carried an unstated precondition.
    ///      The cap's denominator is the depth; with no denominator there is no
    ///      bound to enforce, so the swap is refused instead. The crank still
    ///      pays out at the un-netted ratio and still cannot freeze.
    ///
    ///      WHAT IS NOT PROCESSED IS NOT PARKED. It stays in this contract's
    ///      balance, unaccounted, which is by definition the next crank's
    ///      revenue. No storage, no second counter, no path by which it can be
    ///      counted twice.
    function _capPlan(Crank memory c, bool selling, uint256 amountIn)
        private
        view
        returns (bool capped, uint256 allowed)
    {
        if (amountIn == 0) return (false, 0);
        if (c.liquidity == 0) return (true, 0);

        // The depth of the currency going IN. `quoteIsToken0` decides which of
        // the two the input is; `selling` decides whether the input is the token.
        bool inputIsCurrency0 = selling ? !quoteIsToken0 : quoteIsToken0;
        uint256 depth = inputIsCurrency0
            ? ArgusV4Liquidity.depth0(c.liquidity, c.sqrtPriceX96)
            : ArgusV4Liquidity.depth1(c.liquidity, c.sqrtPriceX96);
        if (depth == 0) return (true, 0);

        // THE BUDGET IS A CREDIT MINTED BY FEE ARRIVAL, NOT A RATE REFILLED BY
        // TIME. `block.number` appears nowhere in this function any more, and
        // that is the whole of the F-2 answer: the attacker chooses how long to
        // hold and cannot choose how much fee arrives.
        c.mintPpm = uint32(_mintablePpm(c, selling, depth));

        uint256 avail = uint256(_swapCreditPpm) + c.mintPpm;
        if (avail > SWAP_CAP_PPM) avail = SWAP_CAP_PPM;

        uint256 wantPpm = Math.mulDiv(amountIn, PPM, depth);
        if (wantPpm <= avail) {
            c.swapPpm = uint32(wantPpm);
            return (false, amountIn);
        }

        c.swapPpm = uint32(avail);
        allowed = Math.mulDiv(depth, avail, PPM);
        capped = true;

        uint256 keepQuote = Math.mulDiv(c.quote6, allowed, amountIn);
        uint256 keepToken = Math.mulDiv(c.token18, allowed, amountIn);
        c.carriedQuote6 = c.quote6 - keepQuote;
        c.carriedToken18 = c.token18 - keepToken;
        c.quote6 = keepQuote;
        c.token18 = keepToken;
    }


    /// @dev What this crank's GENUINELY NEW arrivals mint, in ppm of `depth`.
    ///
    ///      Both legs are counted, valued in the swap's INPUT currency at spot,
    ///      so the number is directly comparable with `wantPpm` - which is what
    ///      makes "an arrival always mints at least its own conversion" a
    ///      statement about arithmetic rather than a hope. The swap consumes at
    ///      most one leg, less the treasury's cut; the mint counts both legs and
    ///      multiplies by {SWAP_CREDIT_MULTIPLE}.
    ///
    ///      🔴 BOTH SIDES ARE PPM OF THE SAME `depth`, AND THAT IS WHY THIS
    ///      CONSTRUCTION DOES NOT CARE WHETHER THE CAP'S DENOMINATOR CAN BE
    ///      INFLATED. `mint` and `want` are each `something x PPM / depth`, so
    ///      the RATIO between them is depth-free: a front-run that doubles the
    ///      depth doubles the cap and halves the minted ppm by the same factor.
    ///      `test_N1` measures exactly that - the absolute cap moves and the
    ///      allowance does not.
    ///
    ///      The subtraction saturates rather than reverting. A mark above the
    ///      current arrival is a leg that was partly paid out by a crank which
    ///      did not swap; the right answer there is "nothing new", not a
    ///      revert on a contract with no owner.
    function _mintablePpm(Crank memory c, bool selling, uint256 depth)
        private
        view
        returns (uint256)
    {
        uint256 mq = _escrowMarkQuote6;
        uint256 mt = _escrowMarkToken18;
        uint256 newQuote6 = c.quote6 > mq ? c.quote6 - mq : 0;
        uint256 newToken18 = c.token18 > mt ? c.token18 - mt : 0;
        if (newQuote6 == 0 && newToken18 == 0) return 0;

        uint256 escrowedIn = selling
            ? newToken18 + _tokenValueOf(newQuote6, c.sqrtPriceX96)
            : newQuote6 + _quoteValueOf(newToken18, c.sqrtPriceX96);
        if (escrowedIn == 0) return 0;

        uint256 ppm = Math.mulDiv(escrowedIn, PPM, depth);
        // Clamped BEFORE the multiply, so a colossal arrival cannot overflow
        // its way to a small number.
        if (ppm >= SWAP_CAP_PPM) return SWAP_CAP_PPM;
        ppm *= SWAP_CREDIT_MULTIPLE;
        return ppm > SWAP_CAP_PPM ? SWAP_CAP_PPM : ppm;
    }

    /// @dev Spend the planned budget. Reached ONLY from {_net}, and only after
    ///      {_swap} has returned `ok` - so a swap that reverted, or that was
    ///      never attempted, costs the block nothing.
    function _commitCap(Crank memory c) private {
        // MINT FIRST, THEN SPEND, AND CEIL BETWEEN THE TWO. Ceiling the sum
        // rather than the stored credit is what bounds ONE displacement to one
        // cap: an arrival larger than the ceiling mints the ceiling and no
        // more, and the excess is carried rather than banked.
        uint256 credit = uint256(_swapCreditPpm) + c.mintPpm;
        if (credit > SWAP_CAP_PPM) credit = SWAP_CAP_PPM;

        uint32 want = c.swapPpm;
        _swapCreditPpm = uint32(credit > want ? credit - want : 0);
    }

    /// @dev The swap itself. ONE `unlock`, one `swap`, and both legs settled.
    ///
    /// @return ok     false when the pool refused the swap
    /// @return spent  input actually consumed, MEASURED
    /// @return got    output actually received, MEASURED
    ///
    /// @dev 🔴 MEASURED, NEVER REPORTED, AND THAT IS ALSO WHAT MAKES IT
    ///      TAX-NEUTRAL. `PoolManager.swap` returns a delta ALREADY REDUCED by
    ///      this launch's own hook - `Hooks.afterSwap` does
    ///      `swapDelta = swapDelta - hookDelta` - and the hook `take`s that same
    ///      amount straight to THIS ADDRESS. So the delta says we received
    ///      `output - tax` and the balance says we received `output`. Reading the
    ///      balance is both the repo's standing rule (C-2: a delta is an
    ///      instruction, only a balance is a receipt) and the only reading under
    ///      which the netting does not silently lose `taxBps` of itself every
    ///      crank. `HookedNettingTest.test_V6` measures the two against each
    ///      other rather than taking this paragraph's word for it.
    ///
    ///      EXACT-INPUT, ALWAYS. `amountSpecified < 0` names what we GIVE, so the
    ///      input is bounded by what is held and the output is whatever the pool
    ///      pays - which is the only shape under which "size from spot, allocate
    ///      from realised" is even expressible. Exact-output would name a number
    ///      the price could make unaffordable.
    function _swap(bool sellingToken, uint256 amountIn, uint160 sqrtPriceX96)
        private
        returns (bool ok, uint256 spent, uint256 got)
    {
        address inAsset = sellingToken ? token : quoteAsset;
        address outAsset = sellingToken ? quoteAsset : token;

        uint256 inBefore = IERC20(inAsset).balanceOf(address(this));
        uint256 outBefore = IERC20(outAsset).balanceOf(address(this));

        _unlocking = true;
        try IV4PoolManagerSwap(poolManager).unlock(
            abi.encode(sellingToken, amountIn, sqrtPriceX96)
        ) {
            _unlocking = false;
            uint256 inAfter = IERC20(inAsset).balanceOf(address(this));
            uint256 outAfter = IERC20(outAsset).balanceOf(address(this));
            spent = inAfter >= inBefore ? 0 : inBefore - inAfter;
            got = outAfter >= outBefore ? outAfter - outBefore : 0;
            return (true, spent, got);
        } catch {
            _unlocking = false;
            return (false, 0, 0);
        }
    }

    /// @notice v4's unlock callback. Reachable only from this contract's own
    ///         {_swap}.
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
    ///      refuse it and turn every netting swap into a disclosed failure.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != poolManager) revert NotPoolManager();
        if (!_unlocking) revert NotUnlocking();

        (bool sellingToken, uint256 amountIn, uint160 sqrtPriceX96) =
            abi.decode(data, (bool, uint256, uint160));

        V4PoolKey memory key = poolKey();

        // `zeroForOne` is about the POOL's ordering, so it flips with the
        // launch's orientation and nothing here may assume one.
        bool zeroForOne = sellingToken ? !quoteIsToken0 : quoteIsToken0;

        int256 delta = IV4PoolManagerSwap(poolManager).swap(
            key,
            V4SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: _limit(zeroForOne, sqrtPriceX96)
            }),
            ""
        );

        _resolve(key.currency0, _amount0(delta));
        _resolve(key.currency1, _amount1(delta));

        return abi.encode(delta);
    }

    /// @dev Settle a debt or take a credit. A swap produces exactly one of each,
    ///      so both branches exist here where the old donate path needed only the
    ///      debit side.
    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            uint256 owed = uint256(uint128(-delta));
            IV4PoolManagerSwap(poolManager).sync(currency);
            if (!_transfer(currency, poolManager, owed)) revert TransferFailed();
            IV4PoolManagerSwap(poolManager).settle();
        } else if (delta > 0) {
            IV4PoolManagerSwap(poolManager).take(currency, address(this), uint256(uint128(delta)));
        }
    }

    /// @dev The price limit. See {SWAP_LIMIT_PPM} for what it does and does not
    ///      bound. `zeroForOne` always means the price FALLS, in either
    ///      orientation, so the two branches are about direction and not about
    ///      which currency the token is.
    function _limit(bool zeroForOne, uint160 sqrtPriceX96) private pure returns (uint160) {
        uint256 limit = zeroForOne
            ? (uint256(sqrtPriceX96) * (PPM - SWAP_LIMIT_PPM)) / PPM
            : (uint256(sqrtPriceX96) * (PPM + SWAP_LIMIT_PPM)) / PPM;

        if (limit <= TickMath.MIN_SQRT_RATIO) return uint160(TickMath.MIN_SQRT_RATIO) + 1;
        if (limit >= TickMath.MAX_SQRT_RATIO) return uint160(TickMath.MAX_SQRT_RATIO) - 1;
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(limit);
    }

    /// @dev Value a token amount in quote units, at spot. SIZING ONLY.
    function _quoteValueOf(uint256 amount18, uint160 sqrtPriceX96) private view returns (uint256) {
        if (amount18 == 0) return 0;
        return quoteIsToken0
            ? ArgusV4Liquidity.valueIn0(amount18, sqrtPriceX96)
            : ArgusV4Liquidity.valueIn1(amount18, sqrtPriceX96);
    }

    /// @dev Value a quote amount in token units, at spot. SIZING ONLY.
    function _tokenValueOf(uint256 amount6, uint160 sqrtPriceX96) private view returns (uint256) {
        if (amount6 == 0) return 0;
        return quoteIsToken0
            ? ArgusV4Liquidity.valueIn1(amount6, sqrtPriceX96)
            : ArgusV4Liquidity.valueIn0(amount6, sqrtPriceX96);
    }

    // ----------------------------------------------------------- allocation --

    /// @notice Pay the three named buckets out of the two REALISED pots, and
    ///         return what is left for the liquidity bucket.
    ///
    /// @dev 🔴 THIS FUNCTION TAKES NO PRICE, AND THAT IS THE SECURITY PROPERTY
    ///      EXPRESSED AS A SIGNATURE. Everything here is a proportion of a
    ///      balance that already exists. A manipulated spot cannot reach it,
    ///      because the only thing spot ever touched was how big the swap was.
    ///
    ///      EACH POT IS DIVIDED BY THE WEIGHTS OF THE BUCKETS PAID OUT OF IT, not
    ///      by their share of the whole allocation. A creator with 40% of a
    ///      launch whose only other quote-side claimant is a 20% dividend gets
    ///      40/60 of the quote pot - because the swap was sized to make that pot
    ///      60% of value in the first place. The two halves are the same
    ///      calculation seen from opposite ends, which is why neither is allowed
    ///      to use a number the other did not.
    ///
    ///      THE DIVISIONS TRUNCATE AND THE LIQUIDITY BUCKET TAKES THE REMAINDER,
    ///      so the parts sum to the pot EXACTLY, always, and a creator who set a
    ///      bucket to zero really does get exactly zero there. The v3 processor
    ///      pushes its dust to the protocol fee for the same reason; here it goes
    ///      to liquidity, which is the bucket that cannot be a named address and
    ///      therefore cannot be quietly enriched - the dust becomes LP principal
    ///      in the launch's own locked position.
    ///
    ///      A POT WITH NO CLAIMANTS IS NOT DISTRIBUTED. `wQuote == 0` means
    ///      literally nothing wants the quote currency (100% burn, no dividend,
    ///      no liquidity), in which case the netting sold all of it and what is
    ///      left is rounding. It stays in this contract's balance, unaccounted,
    ///      and the next crank swaps it too. Paying it to somebody would be
    ///      inventing a claimant.
    function _allocate(Crank memory c) private returns (uint256 liqQuote6, uint256 liqToken18) {
        uint256 forNamed;
        uint256 forDividend;

        (forNamed, forDividend, liqQuote6) =
            _shares(c.potQuote6, creatorBps, c.divQuoteBps, c.wQuote);

        // 🔴 THE DIVIDEND BEFORE THE CREATOR, AND THE ORDER IS LOAD-BEARING.
        // `_pushQuote` PARKS on failure - it writes `claimableQuote6` and
        // `accountedQuote6` - and `_fundTracker` is a send whose failure path
        // CONTINUES. Paying the creator first therefore commits state before a
        // non-reverting send, which is the exact shape RULE 1 of
        // `ordering-census.mjs` exists to refuse, and the census flagged it here
        // the first time this function was written. The two buckets are
        // independent, so the ordering costs nothing and the shape disappears
        // rather than being argued away. Do not swap these two lines back.
        if (forDividend != 0 && !_fundTracker(quoteAsset, forDividend)) liqQuote6 += forDividend;
        _pushQuote(creator, forNamed);

        (forNamed, forDividend, liqToken18) =
            _shares(c.potToken18, burnBps, c.divTokenBps, c.wToken);
        // A REAL BURN. To `0x…dEaD` rather than `address(0)` because OZ's ERC20
        // reverts on transfers to the zero address.
        if (forNamed != 0) {
            if (_transfer(token, ArgusConstants.DEAD, forNamed)) {
                emit Burned(forNamed);
            } else {
                emit BurnFailed(forNamed);
                liqToken18 += forNamed;
            }
        }
        if (forDividend != 0 && !_fundTracker(token, forDividend)) liqToken18 += forDividend;
    }

    /// @notice Divide ONE realised pot between its claimants.
    ///
    /// @dev PURE, AND IT TAKES NO PRICE. `HookedSharesTest` fuzzes the
    ///      conservation identity `named + dividend + rest == pot` over the whole
    ///      input space rather than spot-checking it.
    ///
    ///      `rest` is the REMAINDER, computed by subtraction. Two truncating
    ///      divisions lose up to 2 wei between them and the third bucket absorbs
    ///      exactly that, so the three outputs sum to the pot EXACTLY and a
    ///      creator who set a bucket to zero really does get exactly zero there.
    ///
    ///      A POT WITH NO CLAIMANTS IS NOT DISTRIBUTED. `wTotal == 0` means
    ///      literally nothing wants that currency (100% burn, no dividend, no
    ///      liquidity), in which case the netting sold all of it and what is left
    ///      is rounding. It stays in this contract's balance, unaccounted, and
    ///      the next crank swaps it too. Paying it to somebody would be inventing
    ///      a claimant.
    function _shares(uint256 pot, uint16 wNamed, uint16 wDividend, uint16 wTotal)
        internal
        pure
        returns (uint256 named, uint256 dividend, uint256 rest)
    {
        if (pot == 0 || wTotal == 0) return (0, 0, 0);
        named = (pot * wNamed) / wTotal;
        dividend = (pot * wDividend) / wTotal;
        rest = pot - named - dividend;
    }

    // ------------------------------------------------------------ principal --

    /// @notice Hand the liquidity bucket's share to the locker as PRINCIPAL.
    ///
    /// @dev SIZED AT SPOT AND BOUNDED BY THE BALANCE. The liquidity number is
    ///      what {ArgusV4Liquidity-liquidityForAmounts} says the two amounts can
    ///      support at the current price, which takes the MINIMUM of the two
    ///      sides - so one side is consumed and the other leaves a residue equal
    ///      to the ratio error. The residue comes straight back and is PARKED,
    ///      never re-split; see {pendingPrincipalQuote6}.
    ///
    ///      AN ALLOWANCE THAT LIVES FOR ONE CALL. The locker PULLS rather than
    ///      being pushed, so a revert anywhere inside it leaves this contract's
    ///      money where it was - and the approval is granted immediately before
    ///      and revoked immediately after, so there is no standing spend
    ///      authority on a contract with no owner.
    ///
    ///      🔴 THE RESIDUE IS MEASURED, NOT REPORTED. C-2 - a delta is an
    ///      instruction, only a balance is a receipt - is the rule this repo
    ///      enforces on the swap output and on the harvest, and
    ///      `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-8 is that it was not enforced
    ///      here: the locker's RETURNED `residue*` was parked as though it were
    ///      money in hand. If the locker's forward-back ever failed, this
    ///      contract would park - and account for - funds it does not hold, and
    ///      `accounted > balance` is the one state that bricks {distribute} on
    ///      its first line with no owner to unstick it.
    ///
    ///      What is parked is now `balanceAfter - balanceBefore` on each leg,
    ///      bounded above by what was offered. The locker's report is used for
    ///      nothing but the {PrincipalDelivered} event's `liquidityAdded`, which
    ///      is a v4 quantity this contract cannot measure for itself.
    function _deliverPrincipal(uint256 quote6, uint256 token18, uint160 sqrtPriceX96) private {
        if (quote6 == 0 && token18 == 0) return;

        uint128 liquidity;
        {
            (uint256 amount0, uint256 amount1) =
                quoteIsToken0 ? (quote6, token18) : (token18, quote6);
            liquidity = ArgusV4Liquidity.liquidityForAmounts(
                sqrtPriceX96, sqrtLowerX96, sqrtUpperX96, amount0, amount1
            );
        }
        if (liquidity == 0) {
            _park(quote6, token18);
            return;
        }

        address to = locker;
        _approve(quoteAsset, to, quote6);
        _approve(token, to, token18);

        // The balances BEFORE the pull, so what comes back can be weighed
        // rather than read off the locker's return value.
        uint256 qBefore = IERC20(quoteAsset).balanceOf(address(this));
        uint256 tBefore = IERC20(token).balanceOf(address(this));

        try IArgusV4HookedLockerMin(to).addLiquidity(quote6, token18, liquidity) returns (
            uint128 added, uint256, uint256
        ) {
            // MEASURED AS CONSUMPTION, NOT AS RETURN. The locker PULLS and then
            // forwards back what it could not use, so the only thing a balance
            // can witness is the NET: `before - after` is what actually left
            // this contract, and the residue is what was offered and did not.
            //
            // 🔴 THE FIRST DRAFT OF THIS FIX MEASURED `after - before` AND WAS
            // WRONG IN THE EXPENSIVE DIRECTION. Because the locker pulls, that
            // delta is ~zero on a normal add, so nothing was ever parked, the
            // residue stayed in the balance as unaccounted revenue, and it was
            // SPLIT AGAIN on the next crank. `test_Q2` measured 89.9% of revenue
            // recirculating per generation against a 1% bar - the exact defect
            // this rework's predecessor was commissioned to remove.
            //
            // A locker that returned MORE than it pulled - its own harvest,
            // which it forwards separately and which is REVENUE, not principal -
            // reads as `consumed == 0`, so the whole offer is parked and the
            // extra stays revenue. It cannot be double-counted as principal.
            uint256 qUsed;
            uint256 tUsed;
            {
                uint256 qAfter = IERC20(quoteAsset).balanceOf(address(this));
                uint256 tAfter = IERC20(token).balanceOf(address(this));
                qUsed = qBefore > qAfter ? qBefore - qAfter : 0;
                tUsed = tBefore > tAfter ? tBefore - tAfter : 0;
                if (qUsed > quote6) qUsed = quote6;
                if (tUsed > token18) tUsed = token18;
            }
            emit PrincipalDelivered(qUsed, tUsed, added);
            _park(quote6 - qUsed, token18 - tUsed);
        } catch {
            _park(quote6, token18);
        }

        _approve(quoteAsset, to, 0);
        _approve(token, to, 0);
    }

    function _park(uint256 quote6, uint256 token18) private {
        if (quote6 == 0 && token18 == 0) return;
        pendingPrincipalQuote6 += quote6;
        pendingPrincipalToken18 += token18;
        accountedQuote6 += quote6;
        accountedToken18 += token18;
        emit PrincipalParked(quote6, token18);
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
            // 🔴 F-9. THE MONEY IS DELIVERED AND THE SYNC IS NOT, AND THOSE ARE
            // DIFFERENT FACTS. The transfer landed, and `syncDeposit` is
            // permissionless and idempotent, so ANOTHER caller can credit it at
            // any time - it is delivered, not lost, and rerouting it here would
            // be double-spending a balance this contract no longer holds. So the
            // RETURN is still true. But emitting {DividendFunded} from here told
            // every indexer the accumulator had moved when it had not; an event
            // that announces a success on the failure path is a lie to anyone
            // reading logs instead of state. The two states now have two events.
            emit DividendDeliveredUnsynced(asset, amount);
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

    /// @notice The netting swap budget BANKED right now, in ppm of depth, not
    ///         counting what this crank's own arrivals would mint. A keeper
    ///         reads it to know whether a crank will be capped.
    ///
    /// @dev IT DOES NOT MOVE WITH `block.number` ANY MORE, AND THAT IS THE
    ///      POINT. Reading it twice a thousand blocks apart with no crank in
    ///      between returns the same number.
    function swapBudgetRemainingPpm() external view returns (uint256) {
        return _swapCreditPpm;
    }

    /// @notice The escrow mark: the unaccounted balance left by the last crank
    ///         that swapped, per leg. Fee arrivals above this are what mint
    ///         swap budget.
    /// @dev Exposed so the F-2 bound is auditable from off chain without
    ///      inferring it from two calls to {swapBudgetRemainingPpm} - which
    ///      cannot distinguish "nothing arrived" from "nobody cranked".
    function escrowMark() external view returns (uint256 quoteUsdc6, uint256 tokenAmount18) {
        return (_escrowMarkQuote6, _escrowMarkToken18);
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

    /// @dev Same tolerance as {_transfer}, and it REVERTS on failure rather than
    ///      returning false: an approval that silently did not happen would send
    ///      the principal add into a pull that cannot succeed, and the whole
    ///      crank should fail loudly rather than park every time.
    function _approve(address asset, address spender, uint256 amount) private {
        (bool ok, bytes memory ret) =
            asset.call(abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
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
    ///      {ArgusV4HookedLocker-_forward}, which sends the quote leg on as an
    ///      ERC-20 transfer - and by any keeper or creator who sends it native.
    receive() external payable {}
}
