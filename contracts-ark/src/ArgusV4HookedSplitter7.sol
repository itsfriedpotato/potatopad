// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {V4SwapParams} from "./ArgusV4TaxHook.sol";
// THE SIX MINIMAL INTERFACES AND THE CONFIG STRUCT ARE #6's, IMPORTED RATHER
// THAN COPIED. `SplitterConfig` is the struct Portal #7 encodes (through #5's
// type, as #6 does), so a second declaration here would be a second place for
// it to drift. Importing a file costs no runtime bytes.
import {
    IArgusSnipeWindowMin,
    IArgusV4HookedLockerMin,
    IArgusV4HookedTokenMin,
    IArgusV4RewardTrackerMin,
    IV4PoolManagerSwap,
    IV4StateViewMin,
    SplitterConfig
} from "./ArgusV4HookedSplitter6.sol";
import {
    IArgusQuoteRouteRegistry, IArgusUsdcConverter, QuoteRoute, QuoteVenue
} from "./interfaces/IArgusQuoteRoutes.sol";
import {ArgusV4Liquidity} from "./libraries/ArgusV4Liquidity.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @title ArgusV4HookedSplitter7
/// @notice ONE launch's fee router: takes BOTH revenue streams, nets them into
///         the currencies the four buckets require, and pays them - in USDC when
///         the launch's quote is not keep-listed.
///
/// @dev ------------------------------------------------------------------
///      🔴 PORTAL #7'S SPLITTER: {ArgusV4HookedSplitter6} PLUS A SECOND HOP
///      ------------------------------------------------------------------
///      A copy of Portal #6's `splitterImpl`, which is not edited. The owner's
///      ruling (SPEC_QUOTE_AUTO_ADMISSION.md §5b): everyone is paid in USDC
///      unless the launch's quote is on a keep-list. This copy adds the hop from
///      the quote to USDC and nothing else; the design is qa-11 §3-§4 and
///      SPEC_PORTAL7.md §3.
///
///      THREE PATHS, CHOSEN ONCE, IN {initialize}:
///
///        quote == {defaultQuoteAsset}   EXACTLY #6. The registry is not called
///                                       at all, so it cannot brick a USDC
///                                       launch. `test_X1` runs #6 and this
///                                       contract side by side and compares
///                                       every balance and every log.
///        quote keep-listed              #6's payouts, in kind, frozen at launch.
///        anything else                  {converts}. The treasury, creator and
///                                       dividend QUOTE shares are not paid; they
///                                       are QUEUED ({toConvertTreasury},
///                                       {toConvertCreator}, {toConvertDividend})
///                                       and stay counted in `accountedQuote6`.
///                                       The liquidity share stays quote
///                                       principal, because the position is token
///                                       against quote.
///
///      🔴 THE REGISTRY IS READ ONCE AND FROZEN. keep-or-convert, the route, its
///      tier's cap and the keeper are copied into this clone in {initialize},
///      which fails closed if the registry cannot answer, and nothing here
///      reads the registry again. That keeps Portal #6's bound true of this
///      line: a launch that has returned reads no admin-writable contract
///      (qa-11 §4.2). The keeper forwarder is admin-writable, but it decides
///      only WHICH key may call a crank this contract already bounds.
///
///      THE SECOND HOP IS {convert}, SEPARATE FROM {distribute}, so a dead route
///      never blocks the split, the burn or the principal add:
///
///        - KEEPER-ONLY, because `minOut` means nothing if a stranger can pass
///          zero. The keeper sets it from an off-chain reference price. The
///          frozen keeper is the registry's own `ArgusKeeperForwarder`, so the
///          key behind it rotates on live launches without this contract
///          changing.
///        - CAPPED per {CONVERT_WINDOW} at min({convertCapPpm} of the route's
///          spot depth, the route's absolute ceiling), the cap frozen from the
///          route's registry tier. THIS BOUND IS PER LAUNCH; the keeper
///          forwarder holds the second one, per ROUTE, so N launches on one
///          pool cannot sell N ceilings in a block (review B, M-1). Together
///          they are what bounds a stolen key until the Safe rotates it out.
///        - THROUGH THE ISOLATED {ArgusUsdcConverter}, in a try/catch. A failure
///          PARKS: nothing is debited, nothing is spent, and the keeper retries.
///        - ALLOCATED FROM REALISED OUTPUT. The quote this contract's balance
///          shows it lost is debited from the three queued shares pro rata, and
///          the USDC it gained is credited in the same proportions. No price
///          reaches a payout, which is #6's invariant carried to the second hop.
///        - PAID: the treasury is pushed USDC (a failure parks to
///          {claimableUsdc6}), the creator accrues {claimableUsdc6} and {claim}
///          pays it, and the dividend is a USDC transfer to the tracker followed
///          by `syncDeposit`.
///
///      AND ONE ESCAPE, {releaseStale}: after {STALE_AFTER} with queued shares
///      and no successful conversion, anyone may pay the treasury and creator in
///      the quote and fold the dividend share into liquidity principal. It
///      breaks the USDC rule only in that failure state (qa-11 §4.4, pair A).
///
///      WHAT DID NOT CHANGE: every #6 external signature is here with its
///      selector, `initialize(SplitterConfig)` and `bindRange` are the calls
///      Portal #7 makes through #5's type, the netting, the cap, the principal
///      add and the park rules are #6's. What was added is listed in
///      SPEC_PORTAL7.md §3.1.
///
///      THREE IMMUTABLES, AND THEY ARE PER-DEPLOYMENT CONSTANTS. #6's note below
///      says nothing here is `immutable` because a clone reads the
///      implementation's value. That is right about per-LAUNCH config and is
///      why the route and keeper are storage. {registry}, {converter} and
///      {defaultQuoteAsset} are the same for every launch this implementation
///      will ever serve, which is `ArgusV4LaunchToken6`'s reasoning for its own
///      immutables.
///
///      ------------------------------------------------------------------
///      #6's HEADER, CARRIED OVER
///      ------------------------------------------------------------------
///      🔴 PORTAL #6'S SPLITTER: THE QUOTE LEG IS PAID AS AN ERC-20
///      ------------------------------------------------------------------
///      A copy of {ArgusV4HookedSplitter}, Portal #5's deployed `splitterImpl`,
///      which is not edited. SPEC_PORTAL6.md §2.3 is applied here and nothing
///      else is:
///
///        - {_pushQuote} pays through {_transfer}, the ERC-20 helper that
///          already settles the pool leg and pays the token leg. A failure
///          still PARKS to {claimableQuote6}.
///        - {claim} pays through {_transfer} and reverts `TransferFailed` on
///          failure, the statement the token leg already used.
///        - there is no `receive()`.
///
///      #5 sent the quote leg as a native `call{value}` at 1e12 the size, which
///      is correct for exactly one token: Arc's `0x3600`, whose ERC-20 view and
///      native balance are one balance. Under any other quote that send moved
///      the gas token. This copy never touches native, so any quote a launch is
///      admitted under is paid in that quote, and under `0x3600` it moves the
///      same money #5 moved. The accounting was already asset-agnostic - it
///      reads `balanceOf(quoteAsset)` and never scales by decimals.
///
///      THE `6` IN `accountedQuote6`, `claimableQuote6` AND
///      `Distributed(quoteUsdc6, ...)` IS A KNOWN MISNOMER under an 18-decimal
///      quote, and it stays: the keeper reads those selectors, and a rename
///      moves every one of them. Read `...Quote6` as "in the quote's own units".
///
///      ------------------------------------------------------------------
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
///        | treasury  | the QUOTE asset. Always. Never tokens.               |
///        | creator   | the QUOTE asset. Always. Never tokens. CLAIM-ONLY.   |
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
///        - 🔴 THE TREASURY'S CUT, WHICH MOVED HERE FROM THE LIST ABOVE. It used
///          to be `t` of each leg taken in kind before the swap, which made it
///          exact and made the platform the involuntary holder of a share of
///          every token ever launched. It is now paid in quote out of the
///          realised pot, on the same terms as the creator, and carries the
///          netting cost on whatever fraction of it had to be converted.
///          Measured at the fork pin: 0.49% to 0.68% short of a flat tenth
///          across the allocations in `ArgusV4HookedLine.t.sol`. That is the
///          price of the guarantee below, and it was paid deliberately.
///
///      UNCONDITIONAL, AND THE REASON THIS DESIGN EXISTS:
///        - the treasury is paid in the QUOTE ASSET and never in the launched
///          token, at every allocation, in every price regime, on every launch.
///          See {_quoteSideWeight}, and `test_D8` for the sweep.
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
///      {ArgusTaxProcessor-dispatch} do.
///
///      🔴 THE CREATOR'S QUOTE SHARE IS THE ONE BUCKET THAT NO LONGER SENDS AT
///      ALL. It is credited to {claimableQuote6} on every crank and leaves only
///      through {claim}. That is a change of CUSTODY POLICY, not a change of
///      liveness: the push already parked rather than reverting, so the
///      property this section asserts held before the change and holds after
///      it, by one fewer mechanism. See {_accrueQuote} for what it does and
///      does not buy. A single recipient that cannot accept a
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
contract ArgusV4HookedSplitter7 is ReentrancyGuard {
    // ------------------------------------------------------------ constants --

    // NO `PUSH_GAS_STIPEND` IN THIS COPY. #5 capped its native quote push at
    // 100,000 gas. Here the push is an ERC-20 {_transfer} and forwards all gas,
    // as {_pushToken} always did - #5's note that the stipend also governed
    // {_pushToken} was already untrue in #5's own source. What losing the cap
    // costs is stated at {_pushQuote}. Exactly one named-address recipient is
    // still reached by a push: the treasury.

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
    ///      🔴 PER BLOCK, NOT PER CALL, AND THE DIFFERENCE IS THE WHOLE POINT.
    ///      A per-call cap is drained by calling repeatedly inside ONE
    ///      transaction while the price is still displaced. This budget is
    ///      shared by every call in a block, so one displacement buys one
    ///      capped swap. What it does NOT bound is a campaign spanning many
    ///      blocks, and that is accepted rather than overlooked: at this cap
    ///      each individual sandwich LOSES money, so repeating it multiplies the
    ///      attacker's loss rather than their profit. §6 states it as a limit.
    uint256 internal constant SWAP_CAP_PPM = 5_000;

    /// @notice The number of blocks {SWAP_CAP_PPM} is a budget FOR.
    ///
    /// @dev 🔴 THIS IS THE F-2 FIX, AND THE THING IT CHANGES IS THE AXIS.
    ///      `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-2 falsified the previous
    ///      design's acceptance of the multi-block campaign. That acceptance
    ///      argued each rung of a repeated sandwich loses money, which assumed
    ///      each rung is a FULL sandwich. It is not: an attacker who HOLDS the
    ///      displacement across blocks pays the round trip ONCE and collects the
    ///      adverse fill K times, and `distribute()` is permissionless so they
    ///      run the cranks themselves. Measured on this branch (`test_M3`): k=0
    ///      loses 198 ppm of depth, k=2 breaks even at 10,123 ppm of CUMULATIVE
    ///      victim volume, k=12 wins 1,028 ppm.
    ///
    ///      A PER-BLOCK BUDGET BOUNDS PER-BLOCK VOLUME. The attacker's axis is
    ///      CUMULATIVE volume against ONE displacement, and a budget that
    ///      refills every block does not bound it at all - it only decides how
    ///      many blocks they need. Making the budget cumulative over a WINDOW
    ///      bounds the quantity they actually ride: at most {SWAP_CAP_PPM} of
    ///      depth may be swapped per {SWAP_WINDOW_BLOCKS}, however many cranks
    ///      that takes and whoever calls them.
    ///
    ///      🔴 WHAT IT BUYS, MEASURED, AND WHAT IT DOES NOT. `test_M4` on this
    ///      branch spaced the campaign's cranks 1, 32, 256 and 1,024 blocks
    ///      apart and the attacker's P&L was BYTE-IDENTICAL every time - because
    ///      a fork has no arbitrage, so a displacement bought once is still
    ///      there a thousand blocks later. Against that attacker NO time-based
    ///      bound helps, and this one does not either. Its value is that every
    ///      block between two cranks is a block of arbitrage the attacker must
    ///      out-run, and `test_M6` measures the exchange rate: the campaign is
    ///      killed by ~43 bps of quote depth arbed per block at one crank per
    ///      block, and by under 5 bps per block at one crank per eight. THE
    ///      BOUND IS ON THE ATTACKER'S RATE, AND THEREFORE ON THEIR EXPOSURE,
    ///      NOT ON THEIR TOTAL. An absolute bound needs a reference price the
    ///      pool cannot be manipulated into - i.e. an oracle - and the hook that
    ///      could observe one is frozen and audited. `§F-2` of
    ///      `ARGUS_V4_HOOKED_SPLITTER_REWORK_2.md` states the residual.
    ///
    ///      SIZED FROM THE HONEST SIDE, WITH THE MARGIN REPORTED. `test_M1`
    ///      measures a launch under continuous two-way trading accruing a token
    ///      leg at 197 ppm of depth PER BLOCK. Eight blocks gives the crank 625
    ///      ppm per block of conversion capacity against that - a margin of
    ///      3.17x - so the crank keeps up with its own revenue and the only cost
    ///      is that distribution arrives in bursts. Sixteen would double the
    ///      attacker's cost and halve that margin to 1.6x, which is inside the
    ///      noise of a single accrual measurement; four would halve the benefit
    ///      for a margin nothing needs. Eight is the largest window that keeps
    ///      the honest margin above 3x.
    uint256 internal constant SWAP_WINDOW_BLOCKS = 8;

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

    /// @notice How long {convertCapPpm} and the route ceiling are a budget
    ///         for. Anchored on the first spend, like {SWAP_WINDOW_BLOCKS}.
    ///
    /// @dev 🔴 ONE HOUR, CHOSEN FOR THE THREAT THAT IS LEFT, NOT MEASURED.
    ///      {SWAP_WINDOW_BLOCKS} was sized against a permissionless crank that an
    ///      attacker holding a displacement could run themselves (F-2). That
    ///      vector does not exist here: {convert} is keeper-only and `minOut`
    ///      comes from an off-chain reference. What remains is a STOLEN keeper
    ///      key, and against it the window sets the RATE at which the cap can be
    ///      spent at a bad price: at most one cap per hour, until the Safe
    ///      rotates the key out of the keeper forwarder. Time
    ///      rather than blocks, so the ceiling reads as money per hour whatever
    ///      Arc's block time does. The honest cost is throughput: BABYARGUS's one
    ///      real crank was about 170 ppm of the route's depth (qa-11 §3.2), far
    ///      inside one window.
    uint256 internal constant CONVERT_WINDOW = 1 hours;

    /// @notice How long queued shares may wait with no successful conversion
    ///         before {releaseStale} can pay them out in kind.
    ///
    /// @dev 🔴 SEVEN DAYS, A CONSTANT, AND IT IS LOAD-BEARING. The route and the
    ///      keeper are frozen at launch, so a drained or migrated route and a
    ///      lost keeper key have no other remedy on this contract: this is the
    ///      only way queued money leaves when {convert} cannot run. Seven days is
    ///      the owner's N (qa-11 §7 left it open), long enough that a keeper
    ///      outage or a route that refills by arbitrage does not trip it.
    uint256 public constant STALE_AFTER = 7 days;

    /// @dev The three queued members, for {ConversionQueued}.
    uint8 internal constant MEMBER_TREASURY = 0;
    uint8 internal constant MEMBER_CREATOR = 1;
    uint8 internal constant MEMBER_DIVIDEND = 2;

    // ----------------------------------------------------------- immutables --

    // forge-lint: disable-start(screaming-snake-case-immutable)

    /// @notice The keep-list and route book, read ONCE per launch in
    ///         {initialize} for any quote other than {defaultQuoteAsset}.
    address public immutable registry;

    /// @notice The isolated converter every conversion goes through. See
    ///         {ArgusUsdcConverter} for why the splitter never sells itself.
    address public immutable converter;

    /// @notice Arc's `0x3600`: the quote that never converts, and what every
    ///         other quote converts into.
    address public immutable defaultQuoteAsset;

    // forge-lint: disable-end(screaming-snake-case-immutable)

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

    /// @notice The netting swap's per-block budget. See {SWAP_CAP_PPM}.
    uint64 private _swapBlock;
    uint32 private _swapPpmUsed;

    // ------------------------------------------------ #7: the second hop --
    //
    // Everything below is written by {initialize} (the frozen route) or by the
    // conversion path, and nothing below is read on the {defaultQuoteAsset}
    // path, which is #6's code unchanged.

    /// @notice Whether this launch's quote shares are converted to USDC. Frozen
    ///         in {initialize}; false for {defaultQuoteAsset} and keep-listed
    ///         quotes.
    bool public converts;

    /// @dev Whether anything has been queued since the clock last restarted.
    ///      See {convertClock}.
    bool private _queuedSinceClock;

    /// @notice When the stale clock last started. {releaseStale} measures
    ///         {STALE_AFTER} from it.
    ///
    /// @dev IT RESTARTS AT A SUCCESSFUL {convert}, AND AGAIN AT THE FIRST
    ///      QUEUE AFTER ONE - not at "the queue went from empty", and the reason
    ///      is the converter's one-unit keep-back. A conversion of the whole
    ///      queue leaves a unit or two queued (the converter holds one back to
    ///      prove the surcharge was paid), so the queue is never empty again
    ///      after the first conversion. Keyed on emptiness, a launch idle for a
    ///      week would then see its NEXT revenue releasable in kind the moment it
    ///      arrived, with no chance to convert. Keyed on the first queue after a
    ///      conversion, a dead route reaches the fallback {STALE_AFTER} after
    ///      its last success.
    ///
    ///      WHAT THAT MEANS FOR A LATER ARRIVAL, SAID EXACTLY (review B, N-1):
    ///      the clock is the QUEUE's, not each arrival's. Revenue that lands
    ///      while the queue is already waiting inherits the running clock, so a
    ///      share queued an hour before the seven days elapse can be released in
    ///      kind an hour after it arrived. The alternative, restarting on every
    ///      arrival, would let a trickle of revenue hold a dead route's backlog
    ///      past the fallback for ever. `test_T4` pins the inherited clock.
    uint64 public convertClock;

    /// @notice The only address that may {convert}. Frozen from the registry in
    ///         {initialize}; there is no setter here or anywhere.
    /// @dev The registry's keeper is the `ArgusKeeperForwarder` it created in
    ///      its own constructor and cannot replace, so what is frozen here is
    ///      that forwarder, and the KEYS that may call through it are the
    ///      Safe's to rotate, instantly, on every live launch.
    address public keeper;

    /// @notice The conversion's size cap, in ppm of the ROUTE's quote-side
    ///         depth, per {CONVERT_WINDOW}. Frozen in {initialize} from the
    ///         registry's cap for the route's `(venue, fee)` tier, so a later
    ///         tier change never reaches this launch.
    /// @dev Packed beside {keeper}. The one tier enabled at deploy, v3 at 1%,
    ///      carries 5,000: the netting cap's number, re-measured on the real
    ///      ARGUS v3 route by `test/fork/Portal7RouteSandwich.t.sol`
    ///      (SPEC_PORTAL7.md §6).
    uint32 public convertCapPpm;

    /// @dev The frozen route. Read through {route}.
    QuoteRoute private _route;

    /// @notice The three members' queued QUOTE shares, in the quote's own units.
    ///         All three are inside `accountedQuote6`.
    uint256 public toConvertTreasury;
    uint256 public toConvertCreator;
    uint256 public toConvertDividend;

    /// @dev The conversion budget window. See {CONVERT_WINDOW}.
    uint64 private _convertWindowAt;
    uint32 private _convertPpmUsed;
    uint256 private _convertQuoteUsed;

    /// @notice USDC owed to an account: the creator's converted share, and a
    ///         treasury or tracker transfer that failed. Leaves only through
    ///         {claim}.
    mapping(address account => uint256 amountUsdc6) public claimableUsdc6;

    /// @notice The sum of {claimableUsdc6}: the USDC this contract holds that is
    ///         owed to somebody. This contract never splits a USDC balance, so
    ///         it is a solvency figure rather than a revenue fence.
    /// @dev 🔴 USDC SENT HERE BY ANYONE ELSE IS STRANDED (review B, N-5).
    ///      `distribute` splits the QUOTE and the token and never looks at a
    ///      USDC balance, and the only USDC this contract recognises is what a
    ///      conversion realised, which is allocated in the same call. A donation
    ///      is not revenue, cannot be swept, and belongs to nobody. On a
    ///      defaultQuoteAsset launch USDC IS the quote and nothing here applies.
    uint256 public accountedUsdc6;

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

    /// @notice A named recipient's share was credited to {claimableQuote6} and
    ///         nothing was sent. {claim} is the only way out.
    ///
    /// @dev A THIRD EVENT RATHER THAN REUSING {PayFailed}, and the reason is the
    ///      one F-9 already established on this contract: an event that
    ///      announces a failure on a path where nothing failed is a lie to
    ///      anyone reading logs instead of state. Nothing is attempted here, so
    ///      neither {Paid} nor {PayFailed} is true.
    ///
    ///      🔴 FRONT ENDS AND INDEXERS WATCHING {Paid} FOR THE CREATOR WILL
    ///      STOP SEEING IT. That is the visible half of this change: the
    ///      creator's row moves from {Paid} to {Accrued} plus a later {Claimed},
    ///      and the treasury's row does not move at all.
    event Accrued(address indexed to, address indexed currency, uint256 amount);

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

    /// @notice A netting BUY refused because this launch's opening window is
    ///         still running. The arrivals are carried whole to the next crank.
    ///
    /// @dev `AUDIT_TAX_HOOK_ANTISNIPE.md` F-6. Disclosed rather than silent, for
    ///      the same reason {UnclaimedLegCarried} is: a crank that processes
    ///      nothing and says nothing is indistinguishable from a crank that is
    ///      broken, and F-1's bleed stayed invisible exactly that long.
    event NettingBuyDeferred(uint256 amountIn, uint256 quoteCarried6);

    /// @notice A leg whose currency has NO claimant under this launch's
    ///         allocation, carried to the next crank UNTAXED instead of being
    ///         taxed into a pot nobody can be paid out of.
    /// @dev See {_carryUnclaimedQuote}. Disclosed on chain, per crank, because the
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

    /// @notice What {initialize} froze for a quote other than
    ///         {defaultQuoteAsset}. Emitted once; nothing can change it after.
    event PayoutFrozen(bool converts, QuoteVenue venue, address pool, address keeper);

    /// @notice A member's quote share was queued for conversion instead of paid.
    /// @dev `member` is 0 treasury, 1 creator, 2 dividend. Not {Accrued}: nothing
    ///      here is claimable yet.
    event ConversionQueued(uint8 indexed member, uint256 quoteAmount);

    /// @notice A conversion ran. `quoteSpent` and `usdcOut` are this contract's
    ///         own balance deltas, and `usdcOut` is what was allocated.
    event Converted(uint256 quoteSpent, uint256 usdcOut, uint256 depth, bool capped);

    /// @notice A conversion was refused by the route or the converter. Nothing
    ///         was debited; the shares stay queued for the next attempt.
    event ConversionFailed(uint256 amountIn, uint256 minOut);

    /// @notice {releaseStale} paid the queue out in kind. Disclosed per call.
    event StaleReleased(uint256 treasuryQuote, uint256 creatorQuote, uint256 dividendToPrincipal);

    // --------------------------------------------------------------- errors --

    error InvalidAllocation();
    error InvalidTreasuryShare();
    error InvalidRange();
    error RangeAlreadyBound();
    error NothingToClaim();
    error TransferFailed();
    error NotPoolManager();
    error NotUnlocking();

    /// @dev The registry did not answer. A launch under a non-default quote is
    ///      refused rather than built on a guess (qa-11 §4.2).
    error RegistryUnreadable();

    /// @dev A non-keep quote with no route for it, or a route naming another
    ///      quote.
    error NoRoute();

    /// @dev A non-keep quote and the registry names no keeper, so nothing could
    ///      ever convert.
    error NoKeeper();

    /// @dev A non-keep quote whose route sits on a `(venue, fee)` tier the
    ///      registry has not enabled (or has since disabled): no cap to freeze.
    error TierDisabled();

    /// @dev A converting launch whose tracker pays holders in the QUOTE, with a
    ///      dividend allocated. The tracker cannot see USDC and USDC sent to it
    ///      is stranded (qa-11 §2.2). IN_KIND is still allowed.
    error QuoteDividendCannotConvert();

    /// @dev A keep-listed launch whose tracker pays neither the quote nor the
    ///      token, with a dividend allocated. Only reachable if the Portal and
    ///      this implementation disagree about the keep-list.
    error PayoutAssetMismatch();

    error NotKeeper();
    error NothingToConvert();

    /// @dev The window's budget, by depth or by the route ceiling, is spent.
    error ConvertCapExhausted();

    /// @dev The offer is below one ppm of the route's depth, the smallest slice
    ///      the window can meter (review B, N-2). Without it a run of dust
    ///      conversions, each rounded up to 1 ppm, could spend the hour's cap
    ///      without selling anything, and keep {convertClock} alive with it.
    error ConversionTooSmall();

    /// @dev This contract's quote balance fell by more than it offered. The
    ///      converter refuses that itself; this is the receipt-side check, and
    ///      reverting here rolls the swap back with it.
    error QuoteOverspent();

    error NotStale(uint256 at);

    // ----------------------------------------------------------- constructor --

    /// @dev Locks the implementation. An EIP-1167 clone with an un-run
    ///      `initialize` sitting on chain is claimable by whoever calls it
    ///      first, and for this contract that means choosing where a launch's
    ///      entire fee stream goes. The Portal clones and initializes in one
    ///      transaction for exactly that reason.
    ///
    ///      The three arguments are the per-deployment immutables. Code is not
    ///      required of them here: Portal #7's constructor and the deploy script
    ///      check the registry and the default against the Portal's own, and the
    ///      deploy script checks the converter's runtime.
    constructor(address registry_, address converter_, address defaultQuoteAsset_) {
        if (registry_ == address(0) || converter_ == address(0) || defaultQuoteAsset_ == address(0)) {
            revert ArgusErrors.ZeroAddress();
        }
        registry = registry_;
        converter = converter_;
        defaultQuoteAsset = defaultQuoteAsset_;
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

        // #7. THE DEFAULT QUOTE NEVER REACHES THE REGISTRY, so a registry that
        // cannot answer cannot brick a USDC launch (qa-11 §4.2), and the path
        // below this line is #6's with nothing added.
        if (cfg.quoteAsset != defaultQuoteAsset) _freeze(cfg.quoteAsset);

        emit Initialized(token_, cfg.hook, cfg.locker);
    }

    /// @dev Read the registry ONCE, refuse what cannot be paid, and copy what
    ///      can into this clone. After this returns nothing here reads the
    ///      registry again.
    ///
    ///      FAIL CLOSED, AND THE PORTAL CALLS THIS WITHOUT A TRY. Each refusal
    ///      reverts the whole launch before anything is permanent, which is the
    ///      posture of Portal #6's F-1/F-11 dividend guards. The grid, with the
    ///      tracker read just above:
    ///
    ///        registry does not answer                     RegistryUnreadable
    ///        converts, no route or a route for another    NoRoute
    ///        converts, the route's tier is not enabled    TierDisabled
    ///        converts, no keeper                          NoKeeper
    ///        converts, tracker pays the QUOTE, dividend   QuoteDividendCannotConvert
    ///        keep, tracker pays neither quote nor token,  PayoutAssetMismatch
    ///          dividend
    ///
    ///      Every other cell launches. No tracker with a dividend folds into
    ///      liquidity exactly as on #6 (and Portal #7 refuses it first, F-1). A
    ///      token-paying tracker is untouched by conversion either way. A zero
    ///      dividend never reaches a tracker, so its payout asset is not asked.
    function _freeze(address quote) private {
        bool keep_;
        QuoteRoute memory r;
        address k;
        uint32 cap;
        try IArgusQuoteRouteRegistry(registry).statusFor(quote) returns (
            bool keepAnswer, QuoteRoute memory routeAnswer, address keeperAnswer, uint32 capAnswer
        ) {
            keep_ = keepAnswer;
            r = routeAnswer;
            k = keeperAnswer;
            cap = capAnswer;
        } catch {
            revert RegistryUnreadable();
        }

        address payout = trackerPayoutAsset;
        bool paysHolders = dividendBps != 0 && rewardTracker != address(0) && payout != token;

        if (keep_) {
            if (paysHolders && payout != quote) revert PayoutAssetMismatch();
            emit PayoutFrozen(false, QuoteVenue.NONE, address(0), address(0));
            return;
        }

        if (r.venue == QuoteVenue.NONE || r.quote != quote) revert NoRoute();
        if (cap == 0) revert TierDisabled();
        if (k == address(0)) revert NoKeeper();
        if (paysHolders && payout != defaultQuoteAsset) revert QuoteDividendCannotConvert();

        converts = true;
        keeper = k;
        convertCapPpm = cap;
        _route = r;
        // The stale clock starts at launch, so a route that is dead from the
        // first block still reaches {releaseStale} {STALE_AFTER} later.
        // forge-lint: disable-next-line(unsafe-typecast)
        convertClock = uint64(block.timestamp);
        emit PayoutFrozen(true, r.venue, r.pool, k);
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
        /// @dev {_quoteSideWeight}: the treasury's weight PLUS the allocation's
        ///      quote-side weight scaled onto the post-treasury remainder, so it
        ///      is the share of TOTAL value that has to end up in quote. The
        ///      netting is sized against this; `wQuote` still divides what is
        ///      left after the treasury has been paid out of the realised pot.
        uint16 wQuoteAll;
        /// @dev The quote the netting was SIZED to end up holding - the treasury's
        ///      entitlement plus the allocation's quote-side needs, in 6dp. Kept
        ///      because {_carryUnclaimedQuote} cannot re-derive it: it is a share
        ///      of TOTAL value, and that function can only see the quote leg.
        uint256 needQuote6;
        uint16 divQuoteBps;
        uint16 divTokenBps;
        /// @dev The swap budget {_capPlan} INTENDS to spend, in ppm of depth.
        ///      Carried in memory rather than written to storage by the planner,
        ///      because the budget is committed only by a swap that SUCCEEDED -
        ///      see {_commitCap}. A memory field rather than a return value and
        ///      a local: `_net` is at the 0.8.24 stack limit and `via_ir` is off
        ///      repo-wide.
        uint32 swapPpm;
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
        c.wQuoteAll = _quoteSideWeight(c.wQuote);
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
            } else if (
                trackerPayoutAsset == quoteAsset || (converts && trackerPayoutAsset == defaultQuoteAsset)
            ) {
                // #7: a USDC tracker on a converting launch is a QUOTE-side
                // claimant. Its share is netted into quote with the treasury's
                // and the creator's, then queued and paid out of {convert}.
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

    /// @notice 🔴 THE TREASURY IS A QUOTE-SIDE CLAIMANT, NOT A CUT OFF THE TOP.
    ///
    /// @dev It is paid in the quote asset ALWAYS, on every launch, at every
    ///      allocation, in every price regime - it is never handed the launched
    ///      token. That is the whole of this function's reason to exist.
    ///
    ///      The previous design took `treasuryBps` of EACH ARRIVAL LEG in kind,
    ///      before the netting swap. That made the cut exact and independent of
    ///      price, and it made the platform the involuntary holder of a share of
    ///      every token ever launched - 21.6M tokens across thirteen of them by
    ///      the time it was changed, against 578 USDC of realised revenue. The
    ///      sell pressure did not disappear; it moved off chain, to be realised
    ///      at a worse price by a discretionary sale nobody had sized.
    ///
    ///      Expressing it as a WEIGHT rather than as a second, separate skim is
    ///      what keeps the netting a single swap: the treasury's quote is bought
    ///      by the same trade that buys the creator's, and a launch whose
    ///      allocation already wants quote pays no extra spread for it.
    ///
    ///      THE ARITHMETIC. The treasury takes `t` of total value; the
    ///      allocation divides the remaining `BPS - t`. So the share of total
    ///      value that must end up in quote is
    ///
    ///          wQuoteAll = t + (BPS - t) * wQuote / BPS
    ///
    ///      and the token side is the complement. The complement is taken by
    ///      SUBTRACTION at the two call sites rather than by a second truncating
    ///      multiplication, for the same reason `liqQuote` is: two independent
    ///      truncations of a partition do not sum back to the whole.
    ///
    ///      `t == 0` yields `wQuoteAll == wQuote` exactly, so a treasury-free
    ///      launch nets precisely as it did before this existed. `t == BPS`
    ///      yields `BPS`, so everything is sold and the treasury takes it all.
    ///      Both ends are reachable - {initialize} refuses only `t > BPS` - and
    ///      both are fuzzed.
    function _quoteSideWeight(uint16 wQuote) private view returns (uint16) {
        uint256 t = treasuryBps;
        return uint16(t + ((ArgusConstants.BPS - t) * wQuote) / ArgusConstants.BPS);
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
    ///      🔴 THE TREASURY NO LONGER COMES OFF THE TOP, AND NO LONGER COMES IN
    ///      KIND. It is a claimant on the quote side of the netting - see
    ///      {_quoteSideWeight} - so the same single swap that buys the creator's
    ///      quote buys the platform's, and the launched token is never paid to
    ///      it at any allocation.
    ///
    ///      WHAT THAT COSTS, STATED WHERE IT IS INCURRED. `ArgusTaxProcessor._intake`
    ///      still takes its cut in kind, so "the treasury takes 10%" no longer
    ///      means the same thing on all three Argus lines: on this one it means
    ///      10% of value, delivered in quote, less the netting cost on the part
    ///      that had to be converted. Every launch already live keeps the in-kind
    ///      behaviour permanently - the splitter is a clone with no upgrade path -
    ///      so both meanings will be readable on chain for as long as those
    ///      launches exist.
    ///
    ///      ONE SWAP, NEVER TWO. The requirements are summed per currency and
    ///      netted, so a crank either sells the token leg or buys with the quote
    ///      leg. A design that paid each bucket by swapping for it would cross
    ///      the spread once per bucket.
    function _net(Crank memory c) private {
        uint16 t = treasuryBps;

        bool selling;
        uint256 amountIn;
        {
            // THE WHOLE ARRIVAL, NOT A POST-TREASURY REMAINDER. The treasury is
            // one of the quote-side claimants the swap is sized for - see
            // {_quoteSideWeight} - so there is no longer a leg to skim first.
            uint256 value = c.quote6 + _quoteValueOf(c.token18, c.sqrtPriceX96);
            c.needQuote6 = (value * c.wQuoteAll) / ArgusConstants.BPS;
            if (c.needQuote6 > c.quote6) {
                selling = true;
                amountIn = _tokenValueOf(c.needQuote6 - c.quote6, c.sqrtPriceX96);
            } else {
                amountIn = c.quote6 - c.needQuote6;
            }
        }

        // {_capPlan} SCALES THE ARRIVALS ITSELF and carries the remainder, and
        // every quantity above is linear in them, so a capped plan needs no
        // re-derivation here - only the smaller `amountIn`.
        (bool capped, uint256 allowed) = _capPlan(c, selling, amountIn);
        if (capped) {
            amountIn = allowed;
            // Re-sized from the arrivals {_capPlan} kept. Every quantity here is
            // linear in them, so this is the whole of the adjustment - but it
            // cannot be skipped, because `needQuote6` is carried into
            // {_carryUnclaimedQuote} and a stale one would carry the wrong leg.
            c.needQuote6 = ((c.quote6 + _quoteValueOf(c.token18, c.sqrtPriceX96))
                * c.wQuoteAll) / ArgusConstants.BPS;
        }

        // A CLAMP, NOT A CORRECTION. `needQuote <= value` holds by construction
        // (`wQuoteAll <= BPS`, since `t + (BPS - t) * wQuote / BPS <= BPS`), so
        // `amountIn <= c.token18` follows - to within the rounding of two
        // `mulDiv`s. This bounds that rounding rather than any modelling error,
        // and a swap of more than is held would revert in settlement.
        if (selling) {
            if (amountIn > c.token18) amountIn = c.token18;
        } else if (amountIn > c.quote6) {
            amountIn = c.quote6;
        }

        // 🔴 F-6. NO NETTING BUY WHILE THE OPENING WINDOW IS RUNNING.
        //
        // This contract's own swap is exempt from the opening tax, which it has
        // to be: the tax no longer comes back to it, so a crank inside the window
        // would hand the treasury 99% of whatever it was processing. But an
        // exemption on a BUY is an untaxed way to acquire the launched token in
        // the launch block, and `receive()` plus a permissionless `distribute()`
        // is all it takes to reach it. `AUDIT_TAX_HOOK_ANTISNIPE.md` F-6 measured
        // donated quote acquiring 90x what the same quote buys an ordinary buyer
        // in the same block, which also walks around `devBuyMaxBps`.
        //
        // ONLY THE BUY. Selling the token leg inside the window is not an
        // acquisition and stays available, so a launch whose allocation wants
        // quote is not delayed at all.
        //
        // CARRIED WHOLE, TAKING NOTHING, which is the shape {NettingSwapFailed}
        // above already uses: no treasury cut, no payout, no budget spent, and
        // the arrivals stay in this contract's balance as the next crank's
        // revenue. The delay is bounded by the window - three seconds - and the
        // crank cannot freeze, because the condition is a function of the clock
        // and nothing else.
        //
        // AN UNREADABLE HOOK COUNTS AS SHUT, deliberately. The hook is deployed
        // by the same Portal in the same transaction, is immutable, and answers
        // from immutables plus one storage word, so this read cannot be made to
        // fail by anyone whose buy this is guarding against. Failing the other
        // way would let an unreadable hook refuse every netting buy forever,
        // which is a permanent freeze traded against a three-second window.
        if (amountIn != 0 && !selling && _openingWindowIsRunning()) {
            emit NettingBuyDeferred(amountIn, c.quote6);
            c.carriedQuote6 += c.quote6;
            c.carriedToken18 += c.token18;
            c.quote6 = 0;
            c.token18 = 0;
            return;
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
        _carryUnclaimedQuote(c, selling, spent);

        c.potQuote6 = c.quote6;
        c.potToken18 = c.token18;
        if (selling) {
            c.potToken18 -= spent;
            c.potQuote6 += got;
        } else {
            c.potQuote6 -= spent;
            c.potToken18 += got;
        }

        // 🔴 THE TREASURY, IN QUOTE, OUT OF THE REALISED QUOTE POT - NEVER IN
        // THE LAUNCHED TOKEN, AT ANY ALLOCATION.
        //
        // Its weight within that pot is `t / wQuoteAll`, which is the treasury's
        // share of total value divided by the quote side's share of total value.
        // The pot is what the swap actually REALISED, so the treasury is exposed
        // to the netting's slippage on exactly the same terms as the creator,
        // and for the same reason: no number an attacker can move ever reaches a
        // payout amount, because the price only ever sized the swap.
        //
        // `wQuoteAll == 0` needs `t == 0` AND `wQuote == 0` - a launch that pays
        // the platform nothing and wants no quote. There is then no claimant and
        // no divisor, and the guard is the same one {_shares} makes for the same
        // reason rather than a special case invented here.
        //
        // TAKEN OFF THE POT BEFORE {_allocate} DIVIDES IT, so `wQuote` continues
        // to divide only what the allocation's own buckets are entitled to and
        // {_shares} needs no third weight.
        uint256 cut =
            c.wQuoteAll == 0 ? 0 : Math.mulDiv(c.potQuote6, t, c.wQuoteAll);
        c.potQuote6 -= cut;
        // #7: a converting launch queues the treasury's quote instead of pushing
        // it. Same amount, same moment, and still owed to the treasury.
        if (converts) _queueConvert(MEMBER_TREASURY, cut);
        else _pushQuote(treasury, cut);
    }

    /// @notice 🔴 F-1's SECOND HALF, RE-DERIVED FOR A QUOTE-ONLY TREASURY.
    ///         A QUOTE LEG THE NETTING COULD NOT CONVERT IS NOT PAID OUT.
    ///
    /// @dev WHAT CHANGED, AND WHY ONE OF THE TWO BRANCHES IS GONE.
    ///
    ///      Under the per-leg design the treasury took `t` of EACH ARRIVAL in
    ///      kind, so a leg with no claimant was taxed on arrival, carried whole,
    ///      and taxed AGAIN next crank - a geometric bleed measured at 91.99% of
    ///      a token leg in 24 blocks. Both legs had it, so both were carried.
    ///
    ///      THE TOKEN BRANCH NO LONGER HAS A DEFECT TO FIX, and keeping it would
    ///      be worse than deleting it. The treasury is now paid out of the
    ///      realised QUOTE pot, so an unsold token residue is never taxed at all:
    ///      it reaches `_shares(pot, 0, 0, 0)`, which pays nobody, and it sits in
    ///      this contract's balance as the next crank's revenue - untaxed, once,
    ///      and taxed only on the value a later crank actually realises. Carrying
    ///      it explicitly would split one residue between an explicit carry and
    ///      an implicit one on an `engaged` formula that no longer describes
    ///      anything, which is bookkeeping that can only disagree with itself.
    ///
    ///      THE QUOTE BRANCH IS STILL LOAD-BEARING, AND FOR A SHARPER REASON
    ///      THAN BEFORE. `[0, 10000, 0, 0]` - all burn - yields `wQuote == 0`, so
    ///      `wQuoteAll == t` and the treasury is the quote pot's ONLY claimant.
    ///      Its weight within that pot is therefore `t / t`, i.e. ALL OF IT. A
    ///      netting buy that fills short leaves unconverted quote in that pot and
    ///      the treasury would take every unit of it: not a bleed but a total
    ///      absorption, and worse than the defect this function was written for.
    ///
    ///      THE FORMULA SURVIVES UNCHANGED, which is worth stating because the
    ///      reasoning behind it did not. `engaged = spent * BPS / (BPS - t)` was
    ///      derived as "invert the arrival tax". There is no arrival tax now, and
    ///      it is instead "of the quote that was engaged, `BPS - t` funded the
    ///      buy and `t` is the treasury's" - which is the same algebra reached
    ///      from the other end. `engaged - spent == engaged * t / BPS` exactly,
    ///      so the treasury takes precisely `t` of what the crank converted and
    ///      the rest is carried untouched.
    ///
    ///      `t == 0` makes `engaged == spent`: a treasury-free launch carries
    ///      everything it did not convert and pays nobody, which is correct and
    ///      is why the division by `BPS - t` cannot be reached with `t == BPS`
    ///      unless `wQuote == 0` AND the crank bought, which needs
    ///      `wQuoteAll == BPS` to be false and `t == BPS` makes it true.
    function _carryUnclaimedQuote(Crank memory c, bool selling, uint256 spent) private {
        if (c.wQuote != 0 || selling) return;

        uint256 arrived = c.quote6;
        if (arrived == 0) return;

        // 🔴 THE TREASURY'S OWN SHARE IS PART OF WHAT WAS ENGAGED, and leaving it
        // out is the defect `test_D9` was written to catch. It measured the
        // treasury taking 50,946 against an entitlement of 300,346 - a sixth of
        // what it was owed - on a launch whose token leg was fully burned.
        //
        // The first version of this inverted the old design's arrival tax,
        // `spent * BPS / (BPS - t)`, on the reasoning that `spent` was the
        // `BPS - t` part of whatever was engaged. That is true only when the
        // treasury's share is a share OF THIS LEG. It is not: `needQuote6` is a
        // share of TOTAL value, so on an all-burn launch it is sized against the
        // token leg as well, and the old formula silently paid the platform a
        // tenth of the quote leg instead of a tenth of the pair.
        //
        // The quote leg funds exactly two things - the treasury's entitlement,
        // which is not spent, and the buy, which is - so what the crank engaged
        // is their sum, and everything above it is untouched revenue that the
        // next crank will re-size from scratch.
        uint256 engaged = c.needQuote6 + spent;
        if (engaged > arrived) engaged = arrived;

        c.carriedQuote6 += arrived - engaged;
        c.quote6 = engaged;
        emit UnclaimedLegCarried(false, arrived - engaged);
    }

    /// @dev Whether this launch's opening tax is still running. See F-6 in
    ///      {_net} for why a failed read answers false rather than true.
    ///
    ///      A low-level `staticcall` rather than a typed call so that a hook
    ///      which does not answer at all is a `false` instead of a revert that
    ///      would take the whole crank down with it.
    function _openingWindowIsRunning() private view returns (bool) {
        (bool ok, bytes memory ret) =
            hook.staticcall(abi.encodeCall(IArgusSnipeWindowMin.currentSnipeTaxBps, ()));
        if (!ok || ret.length < 32) return false;
        return abi.decode(ret, (uint256)) != 0;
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
        if (c.liquidity == 0) return _refuse(c);

        // The depth of the currency going IN. `quoteIsToken0` decides which of
        // the two the input is; `selling` decides whether the input is the token.
        bool inputIsCurrency0 = selling ? !quoteIsToken0 : quoteIsToken0;

        // 🔴 THE QUOTE LEG IS PRICED AT AN IMMUTABLE TICK, THE TOKEN LEG AT
        //    SPOT, AND THE ASYMMETRY IS MEASURED RATHER THAN STYLISTIC.
        //
        //    The cap is a proportion OF DEPTH, so its denominator is a number
        //    the attacker would like to move. Both depths move with the price -
        //    `depth0 = L*Q96/sqrtP` falls as the price rises, `depth1 =
        //    L*sqrtP/Q96` rises with it - so each has a CONSERVATIVE anchor at
        //    one end of the position's range, and the range is bound once by
        //    the Portal in the launch transaction ({bindRange}) and cannot be
        //    moved by anyone afterwards.
        //
        //    THE TWO ENDS ARE NOT ALIKE HERE, because the curve is a
        //    SINGLE-SIDED launch: `ArgusV4HookedPortal` sets the range to
        //    `(tickStart, MAX_USABLE_TICK)` or `(MIN_USABLE_TICK, tickStart)`
        //    depending on orientation. One end is the launch price and the
        //    other is the extreme usable tick.
        //
        //      - QUOTE IN (the crank BUYS). Its conservative anchor is the
        //        LAUNCH tick in both orientations, which is a real price.
        //        Measured (`test_N7`): quote-side depth there is 0.893x spot on
        //        a fresh launch, and a buy-side front-run inflates the spot
        //        denominator 1.057x / 1.228x / 1.912x at 16x / 64x / 256x of an
        //        honest trade WITH NOTHING TO STOP IT, because that side of the
        //        range runs to the extreme tick. Anchoring removes that axis:
        //        the denominator is then a function of the launch price and of
        //        the position's own liquidity, and of nothing the attacker
        //        touches.
        //
        //      - TOKEN IN (the crank SELLS). SPOT IS KEPT HERE, AND THAT IS A
        //        CHOICE RATHER THAN A CONSTRAINT. Its CONSERVATIVE anchor is
        //        the extreme tick, where this denominator prices at ZERO -
        //        measured `depth0 at tickUpper = 0` against 8.93e26 at spot -
        //        so that end is unusable. But it is not the only immutable end.
        //        `depth0 = L*Q96/sqrtP` is MAXIMISED at the lowest in-range
        //        price, so `depth0(L, sqrtLowerX96)` is equally immutable,
        //        measures 1.119x spot on the launch fixture rather than zero,
        //        and is exactly the ceiling an attacker can already reach,
        //        because pushing spot below `tickLower` leaves the range and
        //        the refusal below fires. The audit's supply-denominated cap is
        //        a second such candidate.
        //
        //        BOTH ARE REJECTED FOR THE SAME MEASURED REASON: they are
        //        LOOSER than spot, by `sqrtP_spot / sqrtStart`, and that ratio
        //        grows without limit as a launch succeeds - a price up 100x
        //        would carry a permanently 10x-oversized sell-side cap, for
        //        ever, on a contract with no owner. The buy-side anchor is
        //        TIGHTER than spot (0.893x) and that is why it is taken and
        //        this one is not.
        //
        //        The residual on this leg is therefore disclosed rather than
        //        papered over: it is bounded by `sqrtP_spot / sqrtStart`, and a
        //        front-run large enough to realise it pushes the price out of
        //        the range entirely, where the refusal below fires instead.
        //        `test_N1` measured 1.057x at 16x and a REFUSAL at 64x.
        uint256 depth;
        if (selling) {
            depth = inputIsCurrency0
                ? ArgusV4Liquidity.depth0(c.liquidity, c.sqrtPriceX96)
                : ArgusV4Liquidity.depth1(c.liquidity, c.sqrtPriceX96);
        } else {
            depth = inputIsCurrency0
                ? ArgusV4Liquidity.depth0(c.liquidity, sqrtUpperX96)
                : ArgusV4Liquidity.depth1(c.liquidity, sqrtLowerX96);
        }
        if (depth == 0) return _refuse(c);

        // THE BUDGET IS CUMULATIVE OVER A WINDOW, NOT PER BLOCK. The window is
        // anchored on the FIRST spend rather than on a global grid of
        // `block.number / W`, which is what stops an attacker straddling an
        // epoch boundary to collect two budgets in two adjacent blocks.
        uint256 used = block.number - _swapBlock < SWAP_WINDOW_BLOCKS ? _swapPpmUsed : 0;
        uint256 remaining = used >= SWAP_CAP_PPM ? 0 : SWAP_CAP_PPM - used;

        uint256 wantPpm = Math.mulDiv(amountIn, PPM, depth);
        if (wantPpm <= remaining) {
            c.swapPpm = uint32(wantPpm);
            return (false, amountIn);
        }

        c.swapPpm = uint32(remaining);
        allowed = Math.mulDiv(depth, remaining, PPM);
        capped = true;

        uint256 keepQuote = Math.mulDiv(c.quote6, allowed, amountIn);
        uint256 keepToken = Math.mulDiv(c.token18, allowed, amountIn);
        c.carriedQuote6 = c.quote6 - keepQuote;
        c.carriedToken18 = c.token18 - keepToken;
        c.quote6 = keepQuote;
        c.token18 = keepToken;
    }


    /// @dev THE REFUSAL, AND IT MUST CARRY THE ARRIVALS RATHER THAN LET THEM
    ///      THROUGH UNNETTED. Both callers are states in which the cap has no
    ///      denominator, so there is no bound to enforce and the swap cannot
    ///      run (F-6).
    ///
    ///      🔴 THIS IS A FIX, NOT A REFACTOR, AND THE DEFECT IT CLOSES PAID THE
    ///      CREATOR ZERO. Both sites returned `(true, 0)` and returned it
    ///      BEFORE the arrival-scaling every other capped path performs, so
    ///      `c.quote6` and `c.token18` reached `_allocate` at their FULL size
    ///      with no netting swap having run. The treasury then took its whole
    ///      10% in kind, the burn bucket took its whole share of a pot that had
    ///      never been converted, and the creator - whose share is payable only
    ///      in the currency the netting was supposed to produce - was paid
    ///      NOTHING. The state is attacker-reachable: a front-run of 16x an
    ///      honest trade pushes this pool out of its single-sided range and
    ///      leaves zero in-range liquidity, and F-6's remediation routes into
    ///      here deliberately.
    ///
    ///      The rule this restores is F-1's, unchanged: NOTHING IS TAKEN FROM A
    ///      DISTRIBUTION THAT DID NOT COMPLETE. What is not processed is not
    ///      parked either - it stays in this contract's balance, unaccounted,
    ///      which is by definition the next crank's revenue.
    ///
    ///      REJECTED: reverting the crank. It would turn a bad allocation into
    ///      a permanent freeze reachable by anyone willing to hold the price
    ///      outside the range, on a contract with no owner and no pause - the
    ///      same trade F-1 refused when it chose not to make the crank atomic.
    function _refuse(Crank memory c) private pure returns (bool, uint256) {
        c.carriedQuote6 += c.quote6;
        c.carriedToken18 += c.token18;
        c.quote6 = 0;
        c.token18 = 0;
        return (true, 0);
    }

    /// @dev Spend the planned budget. Reached ONLY from {_net}, and only after
    ///      {_swap} has returned `ok` - so a swap that reverted, or that was
    ///      never attempted, costs the block nothing.
    function _commitCap(Crank memory c) private {
        uint32 want = c.swapPpm;
        if (want == 0) return;
        if (block.number - _swapBlock >= SWAP_WINDOW_BLOCKS) {
            // A new window, anchored HERE - on the spend, not on a block grid.
            _swapBlock = uint64(block.number);
            _swapPpmUsed = want;
            return;
        }
        uint32 used = _swapPpmUsed;
        _swapPpmUsed = used >= SWAP_CAP_PPM ? uint32(SWAP_CAP_PPM) : used + want;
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
    ///      A POT WITH NO CLAIMANTS IS NOT DISTRIBUTED, AND THE POT THIS SEES
    ///      HAS ALREADY HAD THE TREASURY TAKEN OUT OF IT. `wQuote == 0` means
    ///      nothing in the ALLOCATION wants the quote currency (100% burn, no
    ///      dividend, no liquidity) - it no longer means the quote pot has no
    ///      claimant at all, because the treasury is one and is paid in {_net}
    ///      before this runs. What reaches here in that case is what the netting
    ///      could not convert, {_carryUnclaimedQuote} having already shrunk the
    ///      leg to what it did convert. It stays in this contract's balance,
    ///      unaccounted, and the next crank swaps it too. Paying it to somebody
    ///      would be inventing a claimant.
    function _allocate(Crank memory c) private returns (uint256 liqQuote6, uint256 liqToken18) {
        uint256 forNamed;
        uint256 forDividend;

        (forNamed, forDividend, liqQuote6) =
            _shares(c.potQuote6, creatorBps, c.divQuoteBps, c.wQuote);

        // 🔴 THE DIVIDEND BEFORE THE CREATOR, AND THE ORDER IS STILL
        // LOAD-BEARING - MORE SO UNDER CLAIM-ONLY, NOT LESS.
        //
        // It used to be load-bearing because `_pushQuote` PARKED ON FAILURE: it
        // wrote `claimableQuote6` and `accountedQuote6` only when the send did
        // not land. `_accrueQuote` writes those same two fields
        // UNCONDITIONALLY, so the commit block RULE 1 of `ordering-census.mjs`
        // reconstructs in front of `_fundTracker` - a send whose failure path
        // CONTINUES rather than reverting - is now populated on EVERY crank
        // rather than on the unlucky ones. The shape the census refuses is a
        // field committed before a non-reverting send and not restored when
        // that send fails, and `liqQuote6 += forDividend` is a local, so
        // nothing restores it.
        //
        // The two buckets are independent, so the ordering costs nothing and
        // the shape disappears rather than being argued away. DO NOT SWAP THESE
        // TWO LINES BACK, and this is measured rather than asserted: mutant O1
        // in `CREATOR_CLAIM_ONLY.md` §4 swaps exactly these two statements and
        // `make census` goes from TOTAL VIOLATIONS 0 to 1, naming
        // `claimableQuote6, accountedQuote6` as the fields not restored. That
        // is the control that this comment describes a real constraint rather
        // than a habit.
        //
        // #7: A CONVERTING LAUNCH QUEUES BOTH INSTEAD, in the same order. The
        // queue writes no send, so the ordering rule above is not exercised by
        // it, and the non-converting branch is #6's two lines unchanged.
        if (converts) {
            _queueConvert(MEMBER_DIVIDEND, forDividend);
            _queueConvert(MEMBER_CREATOR, forNamed);
        } else {
            if (forDividend != 0 && !_fundTracker(quoteAsset, forDividend)) liqQuote6 += forDividend;
            _accrueQuote(creator, forNamed);
        }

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
    ///      🔴 THE RESIDUE IS THE LOCKER'S REPORT, BOUNDED TWICE. It cannot be
    ///      a balance delta, and rework 2's was.
    ///      {ArgusV4HookedLocker-addLiquidity} forwards to this address TWICE -
    ///      its HARVEST at step 1, the unused PRINCIPAL at step 3 - so
    ///      `balanceAfter - balanceBefore` sums the two and cannot tell them
    ///      apart, and the harvest is REVENUE. Parking that sum converted
    ///      revenue into principal, which by design never re-enters the revenue
    ///      stream; that is A-1, and the block inside the `try` below carries
    ///      its measurement. So `rQuote6`/`rToken18` come from the locker's
    ///      RETURN, clamped to what was OFFERED and then to what this contract
    ///      HOLDS THAT IS NOT ALREADY OWED.
    ///
    ///      🔴 THE TWO BOUNDS BUY SOLVENCY, NOT THE A-1 PROPERTY, AND THAT
    ///      DISTINCTION IS THE WHOLE OF WHY THIS IS SAFE. They answer
    ///      `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-8 - a locker reporting more
    ///      than it returned would have this contract park, and account for,
    ///      funds it does not hold, and `accounted > balance` is the one state
    ///      that bricks {distribute} on its first line with no owner to unstick
    ///      it. They do NOT re-establish A-1. A locker that forwards a harvest
    ///      AND the residue and reports THEIR SUM stays under the offer and
    ///      under the free balance, so NEITHER BOUND BINDS and the harvest is
    ///      parked as principal exactly as before: measured in
    ///      `VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §1.5, 1e23 of planted
    ///      harvest parked, both bounds holding, this contract solvent
    ///      throughout.
    ///
    ///      THAT SHAPE IS UNREACHABLE THROUGH THE PORTAL - a property of the
    ///      deployment, not of this function. {ArgusV4HookedPortal} clones an
    ///      `immutable` `lockerImpl` (`:234`, `:487`), and `locker` here is
    ///      written once in {initialize} and has NO SETTER. The hostile lockers
    ///      that reach this path in `test_R6` and `VerifyHostileLocker.t.sol`
    ///      are installed with `vm.store`.
    ///
    ///      SO WHAT IS PARKED IS THE RESIDUE BECAUSE OF TWO FACTS ABOUT THE
    ///      FROZEN LOCKER AND ITS TOKEN, NOT BECAUSE OF THE BOUNDS:
    ///        1. THE REPORT IS A BALANCE READ, NOT A CLAIM.
    ///           `ArgusV4HookedLocker.sol:570` is `balanceOf(address(this))`,
    ///           taken after `_increase` (`:568`) and before the step-3
    ///           `_forward` (`:575`), on a locker whose step-1 `_forward` has
    ///           already zeroed those same balances. The number it returns is
    ///           the number it then sends.
    ///        2. {ArgusV4LaunchToken} DOES NOT TAX TRANSFERS - its header
    ///           records the tax as ABSENT, not disabled - so what the locker
    ///           sends is what this contract receives. Were it taxed, the
    ///           report would exceed the receipt and this contract would
    ///           OVER-park, bounded only by `free`.
    ///      Change either fact and the bounds will keep this contract solvent
    ///      while A-1 returns. An auditor should check them THERE.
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

        try IArgusV4HookedLockerMin(to).addLiquidity(quote6, token18, liquidity) returns (
            uint128 added, uint256 rQuote6, uint256 rToken18
        ) {
            // 🔴🔴 A-1. THE RESIDUE IS READ OFF THE LOCKER AND BOUNDED BY THIS
            //     CONTRACT'S OWN SOLVENCY. IT CANNOT BE A BALANCE DELTA, AND
            //     REWORK 2's WAS - WHICH SILENTLY CONVERTED REVENUE INTO
            //     PRINCIPAL.
            //
            //     {ArgusV4HookedLocker-addLiquidity} calls `_forward()` TWICE:
            //     once at STEP 1 to push its HARVEST to this contract before
            //     the pull, and once at STEP 3 to push back the unused
            //     PRINCIPAL. Its own natspec says step 1 exists so that "what
            //     comes back at the end is unambiguously unused principal".
            //     Both are plain transfers to this address, so
            //     `before - after` sums them and cannot tell them apart:
            //
            //         measured consumption = pulled - harvest - residue
            //         derived residue      = offered - measured = residue + HARVEST
            //
            //     and the harvest - which is REVENUE, owed to the creator, the
            //     dividend tracker, the burn and the treasury - was parked as
            //     PRINCIPAL, which by design never re-enters the revenue
            //     stream. Measured by the independent audit of rework 2: parked
            //     552,303,738,656,623,046,750,378 against a true residue of
            //     12,259,364,631,203,893,956,003, the difference being the
            //     harvest to the wei, with unaccounted token revenue after the
            //     crank of ZERO. Over ten cranks the creator lost 11.03%, the
            //     treasury 16.95%, and pending principal grew 547x. It is a
            //     REGRESSION - on `d9ebb4f` the parked figure was the residue -
            //     and it was introduced by the fix for F-8, the lowest-severity
            //     finding in the audit that fix answers.
            //
            //     THE LOCKER'S REPORT IS THE ONLY NUMBER THAT SEPARATES THEM,
            //     and on that contract it is a BALANCE READ rather than a
            //     claim: `residueQuote6 = balanceOf(address(this))`, taken
            //     after `_increase` and before the final `_forward`, on a
            //     locker whose step-1 forward has already zeroed those same
            //     balances. So for the locker this Portal actually clones it is
            //     exact.
            //
            //     F-8's OBJECTION IS ANSWERED WITHOUT GOING BACK TO TRUSTING
            //     IT. F-8 is that a locker which TAKES the principal and then
            //     reports `type(uint128).max` returned would have this contract
            //     account money it no longer holds - `accounted > balance` -
            //     which underflows `distribute()`'s first line and freezes the
            //     fee stream permanently with no owner to unstick it. So the
            //     report is bounded twice, and the second bound is a receipt:
            //     a residue can never exceed what was OFFERED, and can never
            //     exceed what this contract actually holds that is not already
            //     owed to somebody. A lying locker now mis-parks; it cannot
            //     make this contract insolvent. `test_R6` drives exactly that.
            if (rQuote6 > quote6) rQuote6 = quote6;
            if (rToken18 > token18) rToken18 = token18;
            {
                uint256 bal = IERC20(quoteAsset).balanceOf(address(this));
                uint256 owed = accountedQuote6;
                uint256 free = bal > owed ? bal - owed : 0;
                if (rQuote6 > free) rQuote6 = free;

                bal = IERC20(token).balanceOf(address(this));
                owed = accountedToken18;
                free = bal > owed ? bal - owed : 0;
                if (rToken18 > free) rToken18 = free;
            }

            emit PrincipalDelivered(quote6 - rQuote6, token18 - rToken18, added);
            _park(rQuote6, rToken18);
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

    // ------------------------------------------------ #7: the second hop --

    /// @notice Convert up to `amountIn` of the queued quote to USDC and pay it
    ///         out. Keeper-only.
    ///
    /// @param amountIn the most quote to offer the converter. Clamped to the
    ///        queue and then to the window's budget.
    /// @param minOut the least USDC the converter may return, from the keeper's
    ///        off-chain reference price. The cap, not this, is what bounds a
    ///        keeper that passes zero.
    /// @return quoteSpent what this contract's quote balance fell by
    /// @return usdcOut what its USDC balance rose by, all of it allocated
    ///
    /// @dev A CONVERSION OF THE WHOLE QUEUE LEAVES A UNIT OR TWO QUEUED. The
    ///      converter holds one unit back so it can tell a paid surcharge from a
    ///      clamped one, and that unit comes back here. It rides along with the
    ///      next conversion; {convertClock} is keyed so it cannot make new
    ///      revenue stale.
    ///
    /// @dev THE ORDER IS THE WHOLE DESIGN (qa-11 §3.5):
    ///
    ///        1. size: the queue, then the budget, from the converter's SPOT
    ///           depth of the route. Sizing only.
    ///        2. swap: through the converter, in a try, with a one-call
    ///           allowance. A failure - a route that reverts, `minOut` missed, a
    ///           surcharge the buffer could not cover - PARKS: nothing below
    ///           runs, no budget is spent, and the queue is untouched.
    ///        3. measure: both deltas off this contract's OWN balances, never the
    ///           converter's report (C-2: a report is an instruction, a balance
    ///           is a receipt).
    ///        4. allocate: {_prorata} over the three queued shares, for the quote
    ///           debited and for the USDC credited alike. No price reaches it.
    ///        5. pay: the dividend, the treasury, the creator - sends first and
    ///           accrual last, #6's `_allocate` order.
    ///
    ///      🔴 THE SURCHARGE IS DEBITED FROM THE QUEUE AND FROM NOTHING ELSE.
    ///      `quoteSpent` is the whole of what left this balance - the sale plus
    ///      the quote's own sell tax, which the converter pays out of the buffer
    ///      it was offered - and it is subtracted from the three queued shares,
    ///      which are part of `accountedQuote6`. So `balanceOf(quoteAsset) >=
    ///      accountedQuote6` survives every conversion. That rests on the
    ///      converter being {converter}, the immutable this implementation was
    ///      built with, and on {QuoteOverspent} below; it is not a property of
    ///      an arbitrary converter.
    function convert(uint256 amountIn, uint256 minOut)
        external
        nonReentrant
        returns (uint256 quoteSpent, uint256 usdcOut)
    {
        if (!converts || msg.sender != keeper) revert NotKeeper();

        uint256 total = toConvertTreasury + toConvertCreator + toConvertDividend;
        if (amountIn > total) amountIn = total;
        if (amountIn == 0) revert NothingToConvert();

        QuoteRoute memory r = _route;

        // 1. THE BUDGET. A depth the converter cannot read is a failure to
        // park, not a revert: the route may come back.
        (bool readable, uint256 depth) = _depthOf(r);
        if (!readable) {
            emit ConversionFailed(amountIn, minOut);
            return (0, 0);
        }
        uint256 allowed = _convertBudget(depth, r.maxPerWindow);
        if (allowed == 0) revert ConvertCapExhausted();
        bool capped = allowed < amountIn;
        if (capped) amountIn = allowed;

        // REVIEW B, N-2. {_commitConvertBudget} rounds the ppm UP, so anything
        // smaller than one ppm of depth would cost the window a ppm it did not
        // use. Refusing it keeps a run of dust from spending the hour's cap, and
        // from holding {convertClock} open with conversions that sell nothing.
        if (amountIn < Math.ceilDiv(depth, PPM)) revert ConversionTooSmall();

        // 2 and 3. THE SWAP, ISOLATED, AND ITS RECEIPTS.
        (bool swapped, uint256 spent, uint256 got) = _swapThroughConverter(r, amountIn, minOut);
        if (!swapped) {
            emit ConversionFailed(amountIn, minOut);
            return (0, 0);
        }

        _commitConvertBudget(spent, depth);
        emit Converted(spent, got, depth, capped);

        // 4 and 5.
        _allocateConverted(spent, got);
        return (spent, got);
    }

    /// @dev The route's quote-side depth, read through the converter. `false`
    ///      when it cannot be read - a drained or migrated pool, a price of
    ///      zero - which {convert} treats as a failure to park.
    function _depthOf(QuoteRoute memory r) private view returns (bool, uint256) {
        try IArgusUsdcConverter(converter).quoteDepth(r) returns (uint256 depth) {
            return (true, depth);
        } catch {
            return (false, 0);
        }
    }

    /// @dev The swap, with a ONE-CALL allowance granted immediately before and
    ///      revoked immediately after, as {_deliverPrincipal} grants the
    ///      locker's. Both deltas are this contract's own balances.
    ///
    ///      `false` is every failure the converter can have: a reverting route,
    ///      `minOut` missed, a surcharge its buffer could not cover, a caller
    ///      overdrawn. Nothing was spent in any of them - the revert unwound the
    ///      converter's pull - so there is nothing to restore.
    function _swapThroughConverter(QuoteRoute memory r, uint256 amountIn, uint256 minOut)
        private
        returns (bool ok, uint256 spent, uint256 got)
    {
        address quote = quoteAsset;
        address usdc = defaultQuoteAsset;
        address conv = converter;
        uint256 qBefore = IERC20(quote).balanceOf(address(this));
        uint256 uBefore = IERC20(usdc).balanceOf(address(this));

        _approve(quote, conv, amountIn);
        try IArgusUsdcConverter(conv).convert(r, amountIn, minOut) {
            ok = true;
        } catch {}
        _approve(quote, conv, 0);
        if (!ok) return (false, 0, 0);

        uint256 qAfter = IERC20(quote).balanceOf(address(this));
        spent = qBefore > qAfter ? qBefore - qAfter : 0;
        if (spent > amountIn) revert QuoteOverspent();
        uint256 uAfter = IERC20(usdc).balanceOf(address(this));
        got = uAfter > uBefore ? uAfter - uBefore : 0;
    }

    /// @dev ALLOCATE FROM REALISED, then pay. {_prorata} splits the quote
    ///      debited and the USDC credited over the same three queued shares, so
    ///      each member's USDC is exactly its share of what was realised. The
    ///      sends go first and the accrual last, #6's `_allocate` order.
    function _allocateConverted(uint256 spent, uint256 got) private {
        uint256 t = toConvertTreasury;
        uint256 c = toConvertCreator;
        uint256 total = t + c + toConvertDividend;

        (uint256 qt, uint256 qc, uint256 qd) = _prorata(spent, t, c, total);
        toConvertTreasury = t - qt;
        toConvertCreator = c - qc;
        toConvertDividend -= qd;
        accountedQuote6 -= spent;
        _queuedSinceClock = false;
        // forge-lint: disable-next-line(unsafe-typecast)
        convertClock = uint64(block.timestamp);

        (uint256 ut, uint256 uc, uint256 ud) = _prorata(got, t, c, total);
        _fundUsdcDividend(ud);
        _pushUsdc(treasury, ut);
        _accrueUsdc(creator, uc);
    }

    /// @notice Pay a queue that has waited {STALE_AFTER} with no successful
    ///         conversion: the treasury and the creator in the QUOTE, and the
    ///         dividend share into liquidity principal. Permissionless.
    ///
    /// @dev qa-11 §4.4, pair A. The route and the keeper are frozen, so a dead
    ///      route or a lost keeper has no other remedy, and this is the only
    ///      place the USDC rule is broken - in that failure state and no other.
    ///
    ///      THE DIVIDEND CANNOT TAKE THE QUOTE. The tracker pays only USDC under
    ///      Portal #7 and quote sent to it is stranded (qa-11 §3.6), so its share
    ///      becomes pending principal, still inside `accountedQuote6`, and the
    ///      next {distribute} offers it to the locked position.
    ///
    ///      🔴 WHAT THAT PRINCIPAL CAN AND CANNOT DO, SAID HERE BECAUSE IT IS NOT
    ///      OBVIOUS. The locker adds liquidity in the pool's own ratio, and
    ///      {distribute} sizes each crank's liquidity bucket to that ratio. Quote
    ///      principal with no token principal beside it is added only as far as a
    ///      crank's token side leaves room, so most of a large fold stays parked,
    ///      owed to the position and paid to nobody. It is value kept inside the
    ///      launch, not value lost, and not value any holder receives.
    ///      SPEC_PORTAL7.md §7 asks the owner whether that is the fallback wanted.
    ///
    ///      The creator's share accrues and the treasury's is pushed, each through
    ///      #6's own helper, so a failed push parks exactly as a crank's does.
    function releaseStale() external nonReentrant {
        // No `converts` check: a launch that does not convert never queues, so
        // its queue is empty and the line below refuses it.
        uint256 t = toConvertTreasury;
        uint256 c = toConvertCreator;
        uint256 d = toConvertDividend;
        if (t + c + d == 0) revert NothingToConvert();
        uint256 at = uint256(convertClock) + STALE_AFTER;
        if (block.timestamp < at) revert NotStale(at);

        toConvertTreasury = 0;
        toConvertCreator = 0;
        toConvertDividend = 0;
        // The dividend share stays owed - to the position now - so only the two
        // named shares leave `accountedQuote6` here, and each helper below puts
        // back what it parks.
        accountedQuote6 -= t + c;
        pendingPrincipalQuote6 += d;
        _queuedSinceClock = false;
        // forge-lint: disable-next-line(unsafe-typecast)
        convertClock = uint64(block.timestamp);
        emit StaleReleased(t, c, d);

        _accrueQuote(creator, c);
        _pushQuote(treasury, t);
    }

    /// @dev Queue a member's quote share. The first queue after the clock last
    ///      restarted restarts it again, so money that arrives after a long idle
    ///      spell gets its full {STALE_AFTER}. See {convertClock}.
    function _queueConvert(uint8 member, uint256 amount) private {
        if (amount == 0) return;
        if (!_queuedSinceClock) {
            _queuedSinceClock = true;
            // forge-lint: disable-next-line(unsafe-typecast)
            convertClock = uint64(block.timestamp);
        }
        if (member == MEMBER_TREASURY) toConvertTreasury += amount;
        else if (member == MEMBER_CREATOR) toConvertCreator += amount;
        else toConvertDividend += amount;
        accountedQuote6 += amount;
        emit ConversionQueued(member, amount);
    }

    /// @dev `amount` split over the three members in the ratio `t : c : rest`,
    ///      by CUMULATIVE rounding: `a = amount*t/total`, `b = amount*(t+c)/total
    ///      - a`, and the dividend takes the remainder. The parts sum to `amount`
    ///      exactly, and each is at most its member's own share of `total` when
    ///      `amount <= total` - the remainder is `ceil(amount*d/total)`, which is
    ///      `<= d`. Two independent truncations would let the last member's
    ///      remainder exceed its queue and underflow it. `total` is non-zero at
    ///      every call site.
    function _prorata(uint256 amount, uint256 t, uint256 c, uint256 total)
        internal
        pure
        returns (uint256 a, uint256 b, uint256 rest)
    {
        a = Math.mulDiv(amount, t, total);
        b = Math.mulDiv(amount, t + c, total) - a;
        rest = amount - a - b;
    }

    /// @dev What the window lets this call offer: min(the ppm budget left times
    ///      `depth`, the ceiling left). The ppm is of the depth read THIS call,
    ///      so, like {_capPlan}'s budget, it survives a depth that changes
    ///      between calls. Zero depth is a zero budget, never an uncapped one.
    function _convertBudget(uint256 depth, uint256 ceiling) private view returns (uint256 allowed) {
        uint256 usedPpm;
        uint256 usedQuote;
        uint256 cap = convertCapPpm;
        uint256 at = _convertWindowAt;
        if (at != 0 && block.timestamp - at < CONVERT_WINDOW) {
            usedPpm = _convertPpmUsed;
            usedQuote = _convertQuoteUsed;
        }
        if (usedPpm >= cap || usedQuote >= ceiling) return 0;
        allowed = Math.mulDiv(depth, cap - usedPpm, PPM);
        uint256 left = ceiling - usedQuote;
        if (left < allowed) allowed = left;
    }

    /// @dev Spend the budget. Reached only after a conversion that returned, so
    ///      a failed one costs the window nothing (F-1's rule for {_commitCap}).
    ///      The ppm is rounded UP, so a run of small conversions cannot spend
    ///      more depth than the cap by rounding each one to zero.
    function _commitConvertBudget(uint256 spent, uint256 depth) private {
        uint256 cap = convertCapPpm;
        uint256 ppm = depth == 0 ? cap : Math.mulDiv(spent, PPM, depth, Math.Rounding.Ceil);
        uint256 at = _convertWindowAt;
        if (at == 0 || block.timestamp - at >= CONVERT_WINDOW) {
            // A new window, anchored HERE - on the spend, not on a clock grid.
            // forge-lint: disable-next-line(unsafe-typecast)
            _convertWindowAt = uint64(block.timestamp);
            _convertPpmUsed = 0;
            _convertQuoteUsed = 0;
        }
        uint256 used = _convertPpmUsed + ppm;
        // forge-lint: disable-next-line(unsafe-typecast)
        _convertPpmUsed = used >= cap ? uint32(cap) : uint32(used);
        _convertQuoteUsed += spent;
    }

    /// @dev The treasury's USDC: pushed, and parked to {claimableUsdc6} on any
    ///      failure, as {_pushQuote} parks the quote.
    function _pushUsdc(address to, uint256 amount) private {
        if (amount == 0) return;
        address usdc = defaultQuoteAsset;
        if (_transfer(usdc, to, amount)) {
            emit Paid(to, usdc, amount);
        } else {
            claimableUsdc6[to] += amount;
            accountedUsdc6 += amount;
            emit PayFailed(to, usdc, amount);
        }
    }

    /// @dev The creator's USDC, claim-only for #6's {_accrueQuote} reasons.
    function _accrueUsdc(address to, uint256 amount) private {
        if (amount == 0) return;
        claimableUsdc6[to] += amount;
        accountedUsdc6 += amount;
        emit Accrued(to, defaultQuoteAsset, amount);
    }

    /// @dev The holders' USDC: #6's {_fundTracker} (transfer, then
    ///      `syncDeposit`), and a transfer that fails PARKS to the tracker's own
    ///      {claimableUsdc6}. There is no liquidity bucket to fold USDC into, and
    ///      a parked credit is paid by anyone's `claim(tracker)` followed by the
    ///      tracker's permissionless `syncDeposit`.
    function _fundUsdcDividend(uint256 amount) private {
        if (amount == 0) return;
        if (!_fundTracker(defaultQuoteAsset, amount)) {
            address tracker = rewardTracker;
            claimableUsdc6[tracker] += amount;
            accountedUsdc6 += amount;
        }
    }

    // -------------------------------------------------------------- payouts --

    /// @dev The quote leg goes out as an ERC-20 TRANSFER of `quoteAsset`, in
    ///      the quote's own units, through {_transfer} - the helper that settles
    ///      the pool leg and pays the token leg. #5 sent it natively at 1e12 the
    ///      size, which only `0x3600` survives. Under `0x3600` this moves the
    ///      same money, and C-19 measured that a `0x3600` credit runs none of
    ///      the recipient's code, so a treasury with no `receive()` is paid
    ///      where #5 parked it.
    ///
    ///      A `false`, a revert, or a recipient the quote refuses (a blacklist,
    ///      a pause) PARKS the amount, exactly as #5's failed send did: nothing
    ///      here may revert because one destination failed.
    ///
    ///      🔴 NO GAS CAP, AND UNDER ONE KIND OF QUOTE THAT REOPENS A WINDOW.
    ///      {_transfer} forwards all gas. Under `0x3600`, or any quote whose
    ///      `transfer` runs no recipient code, nothing changes. Under a quote
    ///      with transfer hooks, the recipient runs at full gas inside
    ///      {distribute}, after the {_readPool} snapshot and before the
    ///      {_deliverPrincipal} sized against it - the window #5's 100,000-gas
    ///      stipend history (`test/fork/MeasureStipendWindow.t.sol`) is about.
    ///      Not closed, and bounded to two parties: the only recipient here is
    ///      `treasury`, and the quote token already runs its own code on every
    ///      `balanceOf`, {_approve} and {_transfer} in the crank, so both are the
    ///      protocol's own or the admission policy's.
    function _pushQuote(address to, uint256 amountUsdc6) private {
        if (amountUsdc6 == 0) return;
        address quote = quoteAsset;

        if (_transfer(quote, to, amountUsdc6)) {
            emit Paid(to, quote, amountUsdc6);
        } else {
            claimableQuote6[to] += amountUsdc6;
            accountedQuote6 += amountUsdc6;
            emit PayFailed(to, quote, amountUsdc6);
        }
    }

    /// @notice Credit a named recipient's quote share to {claimableQuote6} and
    ///         send nothing. {claim} is the only way out.
    ///
    /// @dev 🔴 THIS IS A HARDENING, AND THE FIRST VERSION OF THIS COMMENT SAID
    ///      THE OPPOSITE. It read "THIS IS NOT A HARDENING AND THE REPORT MUST
    ///      NOT SAY IT IS", on the strength of a gas bound nobody had measured.
    ///      The bound is wrong - see item 2 - and the correction is recorded
    ///      here rather than quietly dropped, because the wrong version is the
    ///      one that reassures.
    ///
    ///      WHAT IS STILL TRUE FROM THAT VERSION: {_pushQuote} already PARKS
    ///      instead of reverting - deliberately, on a 100,000 gas stipend - so a
    ///      creator contract that reverts on receipt could never jam the crank,
    ///      and moving to claim-only removes NO BRICK VECTOR. That much was
    ///      right. What it changes:
    ///
    ///        1. THE CREATOR'S MONEY STOPS MOVING ON A STRANGER'S CRANK.
    ///           {distribute} is permissionless, so under the push every keeper,
    ///           bot and passer-by decided when the creator was paid. Now the
    ///           creator does.
    ///        2. THE CRANK STOPS HANDING AN UNTRUSTED CONTRACT A USABLE
    ///           EXECUTION WINDOW ON THE MONEY PATH. The stipend gave the
    ///           creator's code 100,000 gas in the middle of {distribute},
    ///           between the `sqrtPriceX96` {_readPool} snapshots and the
    ///           {_deliverPrincipal} that sizes the liquidity add against that
    ///           snapshot - on every crank, at the cranker's expense.
    ///
    ///           🔴 MEASURED, NOT REASONED: a full v4
    ///           `unlock`/`swap`/`settle` round trip costs **79,679 gas**, fits
    ///           inside a `gas: 100_000` call made exactly as {_pushQuote} makes
    ///           it, and MOVES THE POOL PRICE. A 30,000-gas control reverts with
    ///           the price unchanged. `test/fork/MeasureStipendWindow.t.sol`.
    ///           So the price {_deliverPrincipal} trusts WAS movable from inside
    ///           the creator's callback, and closing that is a hole closed
    ///           rather than surface removed.
    ///
    ///           NOT CLAIMED: how much value that was worth. The window is shown
    ///           to be usable; no end-to-end extraction was built or priced.
    ///
    ///      ⚠️ AND IT USED TO COST SOMETHING PERMANENT. THIS PARAGRAPH IS KEPT
    ///      AND CORRECTED RATHER THAN DELETED, BECAUSE IT WAS TRUE WHEN IT WAS
    ///      WRITTEN AND IT IS WHAT THE FIX WAS BUILT FROM. It read: `creator` is
    ///      `ArgusV4HookedPortal.launch`'s `msg.sender`, written once in
    ///      {initialize}, with no setter here, no owner, and no rescue path
    ///      anywhere on this contract; the Portal does not require an EOA; so a
    ///      creator address that can RECEIVE but cannot ORIGINATE a call was
    ///      paid automatically under the push and is now permanently unable to
    ///      be paid at all.
    ///
    ///      🔴 EVERY CLAUSE OF THAT IS STILL TRUE EXCEPT THE LAST ONE, AND THE
    ///      LAST ONE IS THE DEFECT. `creator` is still unchangeable and there is
    ///      still no owner and no rescue. What changed is that {claim} names its
    ///      beneficiary: it is `claim(address account)`, permissionless and
    ///      full-gas, so ANYBODY can settle a creator that cannot call - the
    ///      keeper that already cranks {distribute} included. The requirement on
    ///      a creator address is back to "can accept a transfer", which is what
    ///      the push required and what the create page's probe actually measures.
    ///      Claim-only's custody change survives; its stranding does not.
    ///
    ///      THE ACCOUNTING IS THE PARK PATH'S, UNCHANGED. Both fields move
    ///      together, exactly as {_pushQuote}'s failure branch moves them, so
    ///      {distribute}'s `balance - accounted` still excludes this money and
    ///      {claim} still decrements both. Nothing here can make
    ///      `accountedQuote6` exceed the balance, because nothing here sends:
    ///      the money that is being accounted is money this contract keeps.
    function _accrueQuote(address to, uint256 amountUsdc6) private {
        if (amountUsdc6 == 0) return;
        claimableQuote6[to] += amountUsdc6;
        accountedQuote6 += amountUsdc6;
        emit Accrued(to, quoteAsset, amountUsdc6);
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

    /// @notice Withdraw a parked payout to the account it belongs to.
    ///         PERMISSIONLESS - the money goes to `account` whoever calls - and
    ///         forwards all gas, so a contract wallet that was too expensive for
    ///         the push still gets paid here.
    ///
    /// @dev 🔴 THIS REPLACED A NO-ARG `claim()` THAT PAID `msg.sender`, AND THE
    ///      REPLACEMENT IS THE WHOLE POINT. Under claim-only, {_accrueQuote} is
    ///      the creator's ONLY payout path, and `creator` is
    ///      `ArgusV4HookedPortal.launch`'s `msg.sender`, written once in
    ///      {initialize} behind `AlreadyInitialized`, with no setter, no owner
    ///      and no rescue anywhere on this contract - and `splitterImpl` is
    ///      `immutable` on the Portal, so there is no upgrade above it either.
    ///      A self-service `claim()` therefore raised the requirement on that
    ///      address from "can accept a transfer" to "can ORIGINATE A CALL",
    ///      permanently. An address that can receive but cannot call accrued
    ///      forever and could never withdraw.
    ///
    ///      TWO SHAPES REACH THAT STATE THROUGH A REAL `launch()`: a
    ///      narrow-surface launcher whose only outbound call is the launch
    ///      itself, and - the one no check at launch time can see - an
    ///      `Ownable`/timelock executor that launches and LATER renounces, loses
    ///      its key, or has the role revoked. The second passes every probe that
    ///      exists or could be written, because the authority is present when it
    ///      is measured and absent when the money is due.
    ///
    ///      🔴 THIS IS THE ESTATE'S OWN SHAPE, NOT A NEW ONE. Copied from
    ///      {ArgusTaxProcessor-claim} (`:396`) and {ArgusDividendTracker-claim}
    ///      (`:804`), which have carried a permissionless, full-gas, REVERTING
    ///      `claim(address)` since before the v4 line existed;
    ///      {ArgusV4RewardTracker-withdrawFor} (`:601`) is the third. The
    ///      splitter was the one payout contract on the estate that required its
    ///      beneficiary to originate a call AND the only one whose named
    ///      recipient is unchangeable. Reverting rather than re-parking is that
    ///      pattern too, for its reason: a caller who asked for a specific payout
    ///      is entitled to learn that it did not arrive.
    ///
    ///      🔴 IT RETURNS EXACTLY ONE OF CLAIM-ONLY'S TWO PROPERTIES, AND THE
    ///      ONE IT KEEPS IS THE SECURITY ONE. The property given up is that the
    ///      creator's money stops moving on a stranger's crank - a preference
    ///      about scheduling. The property KEPT is that {distribute} never hands
    ///      untrusted creator code an execution window: the 79,679-gas v4
    ///      `unlock`/`swap`/`settle` round trip `test/fork/MeasureStipendWindow.t.sol`
    ///      measured inside the old 100,000-gas push stipend ran BETWEEN the
    ///      `sqrtPriceX96` {_readPool} snapshot and the {_deliverPrincipal} that
    ///      sizes the liquidity add against it. A withdrawal is its own
    ///      transaction: no snapshot is live, and `nonReentrant` is shared with
    ///      {distribute}, so the payout callback cannot re-enter the crank. The
    ///      window stays closed.
    ///
    ///      🔴 AND THERE IS A THIRD PROPERTY, WHICH THE FIRST WRITING OF THIS
    ///      HEADER DID NOT NAME: WHO DECIDES WHEN CREATOR CODE RUNS, AND WITH
    ///      HOW MUCH GAS. Across the three generations of this payout:
    ///
    ///        push, {_pushQuote}  - a stranger (the crank) schedules it, on the
    ///                              100,000-gas `PUSH_GAS_STIPEND`, and a
    ///                              failure PARKS rather than reverting;
    ///        claim-only `claim()`- the CREATOR schedules it, at full gas, and a
    ///                              failure reverts;
    ///        `claim(address)`    - a STRANGER schedules it, at FULL GAS, and a
    ///                              failure reverts.
    ///
    ///      Stranger-scheduled AND full-gas is a combination neither predecessor
    ///      had, and it is a capability against the CREATOR rather than against
    ///      the protocol: a creator whose `receive()` does anything
    ///      price-sensitive - an auto-swap, an internal mark, a paymaster
    ///      top-up - can now have that code run in a block an attacker picks,
    ///      wrapped in the attacker's own transaction. It is not reachable from
    ///      inside {distribute} (property 2 above is what says so), and it is the
    ///      unavoidable price of paying a beneficiary that cannot call: any
    ///      mechanism that settles for a creator lets somebody else time it.
    ///
    ///      THE MIRROR OF IT IS A GRIEF IN THE OTHER DIRECTION, AND IT IS
    ///      MEASURED: a hostile creator whose `receive()` burns gas and then
    ///      reverts costs its claimer 29,066,406 gas against a control of
    ///      13,817, and costs itself nothing. Deliberately unbounded - see
    ///      {claim}'s full-gas comment for why a stipend here is the stranding
    ///      this function exists to remove.
    ///
    ///      ⚠️ IN THIS COPY, EVERYTHING ABOVE ABOUT CREATOR CODE RUNNING INSIDE A
    ///      CLAIM IS ABOUT #5'S NATIVE SEND. The quote leg now pays through
    ///      {_transfer}: under `0x3600`, or any quote whose `transfer` runs no
    ///      recipient code, no creator code runs in a claim at all, so the
    ///      stranger-scheduled execution and the gas-burn grief do not exist.
    ///      Both return only under a quote with transfer hooks, and then the
    ///      three defences below hold unchanged.
    ///
    ///      NO ZERO-ADDRESS CHECK, AND THAT IS DELIBERATE RATHER THAN OMITTED.
    ///      {initialize} rejects a zero `creator` and a zero `treasury`, and
    ///      those two are the only addresses either mapping can ever credit -
    ///      {_accrueQuote} is called once, with `creator`, and {_pushQuote} once,
    ///      with `treasury`. So `claim(address(0))` is unreachable as anything
    ///      but an empty account and already reverts `NothingToClaim`; a check
    ///      here would be a branch no state can enter. {ArgusTaxProcessor-claim}
    ///      omits it for the same reason. {ArgusDividendTracker-claim} carries
    ///      one because it runs `_settle(user)` - a state write - BEFORE reading
    ///      the balance, and there is no write here to guard.
    ///
    ///      THREE LINES STOP A DOUBLE PAYMENT HERE, NOT TWO, AND THE THIRD WAS
    ///      LOAD-BEARING BEFORE ANYTHING SAID SO. The two that are usually
    ///      named are the shared `nonReentrant` and the zero-before-send
    ///      ordering. The third is `accountedQuote6 -= amountUsdc6`, which
    ///      reads as bookkeeping and behaves as a defence: it is decremented
    ///      BEFORE the value call, so a re-entrant claim reaches its own
    ///      decrement with nothing left to subtract and takes the whole
    ///      transaction down on an underflow. An adversarial round measured
    ///      that - with the guard removed AND the ordering inverted, an
    ///      over-funded splitter still could not be drained, and this line was
    ///      the only reason. Each of the three is graded separately:
    ///      {ArgusV4HookedSplitterClaimFor-test_N6} the guard by its selector,
    ///      {ArgusV4HookedSplitterClaimFor-test_N7} the ordering by reading this
    ///      state from inside the payout callback, and
    ///      {ArgusV4HookedSplitterClaimFor-test_N8} the outcome on a splitter
    ///      rich enough to have paid twice.
    ///
    ///      Zeroed before the send. Shares its reentrancy guard with
    ///      {distribute}.
    ///
    ///      #7: A THIRD LEG, {claimableUsdc6}, paid last and on the same terms:
    ///      zeroed and released before the send, reverting on failure. The
    ///      selector is #6's; the third return value is appended, so a caller
    ///      decoding two words still reads the first two correctly.
    function claim(address account)
        external
        nonReentrant
        returns (uint256 amountUsdc6, uint256 amount18, uint256 usdcOut6)
    {
        amountUsdc6 = claimableQuote6[account];
        amount18 = claimableToken18[account];
        usdcOut6 = claimableUsdc6[account];
        if (amountUsdc6 == 0 && amount18 == 0 && usdcOut6 == 0) revert NothingToClaim();

        if (amountUsdc6 != 0) {
            claimableQuote6[account] = 0;
            // BOTH WRITES ARE BEFORE THE SEND, AND BOTH ARE DEFENCES. The
            // second one is the third defence described in the header: moving
            // it below the value call leaves the account's share still counted
            // as owed while the balance backing it has already gone, which both
            // opens the drain this decrement closes and underflows
            // {distribute}'s `balanceOf(quoteAsset) - accountedQuote6` - the
            // second of those masks the first as an unrelated panic.
            accountedQuote6 -= amountUsdc6;
            // An ERC-20 transfer of `quoteAsset`, the statement the token leg
            // uses below. #5 made a full-gas native send here. Under `0x3600`
            // no recipient code runs at all (C-19), so an account with no
            // `receive()` is payable, which #5's `test_N4` shows it was not.
            if (!_transfer(quoteAsset, account, amountUsdc6)) revert TransferFailed();
            emit Claimed(account, quoteAsset, amountUsdc6);
        }

        if (amount18 != 0) {
            claimableToken18[account] = 0;
            accountedToken18 -= amount18;
            if (!_transfer(token, account, amount18)) revert TransferFailed();
            emit Claimed(account, token, amount18);
        }

        if (usdcOut6 != 0) {
            claimableUsdc6[account] = 0;
            accountedUsdc6 -= usdcOut6;
            address usdc = defaultQuoteAsset;
            if (!_transfer(usdc, account, usdcOut6)) revert TransferFailed();
            emit Claimed(account, usdc, usdcOut6);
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

    /// @notice The netting swap budget still available in THIS block, in ppm of
    ///         depth. A keeper reads it to know whether a crank will be capped.
    function swapBudgetRemainingPpm() external view returns (uint256) {
        if (block.number - _swapBlock >= SWAP_WINDOW_BLOCKS) return SWAP_CAP_PPM;
        return _swapPpmUsed >= SWAP_CAP_PPM ? 0 : SWAP_CAP_PPM - _swapPpmUsed;
    }

    /// @notice The block the current swap-budget window opened on, and the ppm
    ///         of depth spent inside it. Zero and zero before the first swap.
    /// @dev Exposed so the F-2 bound is auditable from off chain without
    ///      inferring it from two calls to {swapBudgetRemainingPpm} in different
    ///      blocks - which cannot distinguish "the window rolled" from "nobody
    ///      cranked".
    function swapWindow() external view returns (uint64 openedAtBlock, uint32 ppmUsed) {
        return (_swapBlock, _swapPpmUsed);
    }

    /// @notice The route this launch froze in {initialize}. Venue NONE when it
    ///         does not convert.
    function route() external view returns (QuoteRoute memory) {
        return _route;
    }

    /// @notice The conversion window: when it opened, and the ppm of depth and
    ///         the quote spent inside it. Zeros before the first conversion.
    function convertWindow() external view returns (uint64 openedAt, uint32 ppmUsed, uint256 quoteUsed) {
        return (_convertWindowAt, _convertPpmUsed, _convertQuoteUsed);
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

    // NO `receive()` AND NO `fallback()`, DELIBERATELY - SPEC_PORTAL6.md §2.3.
    // #5 kept one and called it required. Nothing in the protocol needs it: the
    // hook pays this contract through `PoolManager.take` and the locker through
    // {ArgusV4HookedLocker-_forward}, both ERC-20 transfers, and C-19 measured
    // that a `0x3600` credit never reaches `receive()` anyway. The reward
    // tracker cannot pay here either - the Portal puts this address in the
    // exclusion set. Under a quote that is not `0x3600`, a native send could
    // only strand the gas token here, so it now reverts and the sender keeps it.
    //
    // IT DOES NOT STOP DONATIONS. An ERC-20 `transfer` of the quote to this
    // address still credits it, and {distribute} still splits it as revenue.
}
