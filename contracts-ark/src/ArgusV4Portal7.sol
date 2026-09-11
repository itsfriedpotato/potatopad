// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IV4PositionManager, V4PoolKey} from "./ArgusV4FeeLocker.sol";
import {
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    IPermit2,
    V4SwapParams,
    V4TokenMeta
} from "./ArgusV4Portal.sol";
import {ArgusV4HookedLocker} from "./ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter, SplitterConfig} from "./ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "./ArgusV4TaxHook.sol";
import {IArgusV4LaunchToken7} from "./interfaces/IArgusV4LaunchToken7.sol";
import {IArgusQuoteRouteRegistry, QuoteRoute, QuoteVenue} from "./interfaces/IArgusQuoteRoutes.sol";
import {ArgusV4Curve} from "./libraries/ArgusV4Curve.sol";
import {ArgusV4DevBuyERC20} from "./libraries/ArgusV4DevBuyERC20.sol";
import {TickMath} from "./libraries/TickMath.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @notice Everything a creator chooses for one HOOKED v4 launch.
///
/// @dev The first four fields are {V4LaunchParams} verbatim, and `bondFdvUsdc6`
///      after them is {LaunchParams} from the v3 line verbatim. The five at the
///      end are this line's whole reason for existing, and every field here is
///      PERMANENT from the moment {ArgusV4HookedPortal-launch} returns: there is
///      no setter for any of them on any contract this launch deploys.
struct V4HookedLaunchParams7 {
    string name;
    string symbol;
    uint256 totalSupply;
    /// @dev RAW UNITS OF THE LAUNCH'S OWN QUOTE ASSET, and the Portal never
    ///      scales them by that asset's decimals. Under Arc USDC, $2,500 is
    ///      `2_500e6`. Under an 18-decimal quote the caller must send 18-decimal
    ///      units: the site's `2_500e6` there opens the pool 1e12 too cheap, and
    ///      an opening buy takes half the supply for dust. The name keeps `Usdc6`
    ///      because a rename is free for the ABI but not for every caller that
    ///      builds this struct by name. Measured in `test/fork/Portal6Fork.t.sol`
    ///      E1 to E5.
    uint256 startFdvUsdc6;
    /// @notice The bonding milestone, same denomination. Crossing it makes
    ///         {ArgusV4HookedPortal-bond} latch. IT MOVES NO FUNDS - see the
    ///         note on that function.
    ///
    /// @dev MUST BE STRICTLY GREATER THAN {startFdvUsdc6}, and that is checked
    ///      in two places for two different failures: `InvalidConfig` in
    ///      {ArgusV4HookedPortal-launch} rejects a target at or below the
    ///      opening valuation, and `TickRangeInvalid` in `_openPool` rejects the
    ///      pair that passes THAT check and still snaps onto the same tick,
    ///      which any two valuations less than one spacing (~2%) apart do.
    ///
    ///      🔴 ADDING THIS FIELD CHANGED `launch`'s SELECTOR, and that is the
    ///      loud kind of break rather than the silent kind. The tuple is part of
    ///      the signature, so a caller built against the old shape now hits an
    ///      unknown selector instead of shifting five `uint16`s by one word and
    ///      launching with a tax it did not choose.
    uint256 bondFdvUsdc6;
    /// @notice The creator's tax on a BUY, 0-900 bps, ON TOP OF the pool's 1%
    ///         LP fee.
    ///
    /// @dev 🔴 ONE LEG MAY BE `0`; BOTH MAY NOT. The hook refuses a launch
    ///      with no tax on either side (`ZeroTaxNotAllowed`), because it earns
    ///      its creator nothing and can never be changed. A zero on one side is
    ///      a real configuration and stays legal.
    uint16 buyTaxBps;
    /// @notice The creator's tax on a SELL, 0-900 bps, independent of the buy.
    uint16 sellTaxBps;
    /// @notice The slider. These four MUST sum to exactly 10000 and they govern
    ///         BOTH revenue streams and BOTH currencies.
    uint16 creatorBps;
    uint16 burnBps;
    uint16 dividendBps;
    uint16 liquidityBps;
    /// @notice The opening buy, in the ADMITTED quote asset's own decimals.
    ///
    /// @dev NOT `msg.value`. `launch` is not payable - SPEC_PORTAL6.md §2.1's
    ///      ruling, kept for every quote including {defaultQuoteAsset}: the
    ///      dev buy is `safeTransferFrom`'d from the creator by
    ///      {ArgusV4DevBuyERC20}, uniformly, rather than branching on whether
    ///      the quote is native-mirrored. Zero means no opening buy.
    uint256 devBuyQuote;
    /// @notice The quote asset this launch trades against. MUST be on
    ///         {ArgusV4Portal7-quoteApproved}, or the launch reverts
    ///         `QuoteNotApproved` whoever calls it.
    ///
    /// @dev A bare address where the two-class build carried a `QuoteRef`, a
    ///      reference market for guards G2-G6 to check. Those guards are gone
    ///      (SPEC_PORTAL6_ADMISSION.md §0), so the address is all a launch
    ///      has to name.
    address quoteAsset;
    /// @notice What the creator saw on the page: whether this launch pays out in
    ///         the quote or in USDC. `0` = either, `1` = must pay in the QUOTE
    ///         (keep-listed, or the default), `2` = must pay in USDC (converted).
    ///
    /// @dev PORTAL #7's ONE NEW FIELD, appended (qa-11 §4.3). The keep-list flip
    ///      is instant, so a flip between page load and transaction would
    ///      otherwise change what everyone is paid in without the creator's
    ///      consent. A mismatch reverts {ArgusV4Portal7-PayoutAssetChanged}
    ///      before anything is deployed. `0` opts out; any value above 2 reverts
    ///      {ArgusV4Portal7-ExpectConvertOutOfRange} (review A, N-1), so an
    ///      encoding bug on a page cannot silently switch the check off.
    ///
    ///      Appending it moves `launch`'s selector, which is the loud kind of
    ///      break: #6's encoding does not reach this Portal at all.
    uint8 expectConvert;
}

/// @notice The two values this Portal reads off the launch token - one on the
///         IMPLEMENTATION at construction, one on the CLONE during a launch.
///
/// @dev {IArgusV4LaunchToken7} carries only `initialize`. Declared here rather
///      than imported from {ArgusV4HookedSplitter} so this contract's
///      constructor does not depend on a file that is being reworked beside it.
interface IArgusV4LaunchToken7View {
    /// @dev An immutable on the implementation - every clone reports the same
    ///      value, so it is answerable before any launch exists. F-3. NOT
    ///      `quoteAsset()`: on {ArgusV4LaunchToken7} that is per-clone storage,
    ///      written by `initialize`, and it reads zero on the implementation.
    function defaultQuoteAsset() external view returns (address);

    /// @dev Per-clone storage, written by `initialize`. `address(0)` under
    ///      `RewardMode.NONE`, which is a legal launch. F-1.
    function rewardTracker() external view returns (address);
}

/// @notice The immutables a `splitterImpl` must share with this Portal, and the
///         converter it names.
/// @dev {ArgusV4HookedSplitter7} decides keep-or-convert from ITS registry, and
///      this Portal decides the token's payout asset from ITS registry. Two
///      registries would let the two disagree about one launch, so the pair is
///      checked at construction and on every splitter candidate. `converter()`
///      is read so {IArgusUsdcConverterBinding} can be asked of it.
interface IArgusV4Splitter7Binding {
    function registry() external view returns (address);
    function defaultQuoteAsset() external view returns (address);
    function converter() external view returns (address);
}

/// @notice The three immutables a splitter's converter must share with this
///         Portal (review A, L-1).
/// @dev The converter is an immutable of the splitter implementation, so one
///      built against another USDC, PoolManager or StateView would be permanent
///      for every launch cloned from that splitter: its USDC delta would read
///      zero, and every conversion would either pay nobody or park until the
///      seven-day fallback. The deploy script checks the first converter; this
///      checks every one, the timelocked SPLITTER_IMPL swap included.
interface IArgusUsdcConverterBinding {
    function usdc() external view returns (address);
    function poolManager() external view returns (address);
    function stateView() external view returns (address);
}

/// @title ArgusV4Portal7
/// @notice Portal #6 with USDC payouts for quotes that are not keep-listed:
///         one token, its HOOKED Uniswap v4 pool, its single-sided curve
///         position, its permanent LP lock, its per-launch tax hook and its fee
///         splitter, in one transaction, against a quote admitted per launch.
///
/// @dev ------------------------------------------------------------------
///      WHAT CHANGED FROM #6, AND NOTHING ELSE DID
///      ------------------------------------------------------------------
///      A copy of {ArgusV4Portal6}, which is deployed and is not edited.
///      SPEC_QUOTE_AUTO_ADMISSION.md §5b: everyone is paid in USDC unless the
///      launch's quote is on a keep-list. Four changes (SPEC_PORTAL7.md §4):
///
///        1. {registry}, a new constructor immutable (the twelfth argument):
///           the {ArgusQuoteRouteRegistry} that holds the keep-list.
///        2. The token is {ArgusV4LaunchToken7}, and {_initToken} hands it a
///           TENTH argument: the payout asset, `quote` when the quote is the
///           default or keep-listed and USDC otherwise. The token's
///           `quoteAsset()` still answers the pairing.
///        3. {V4HookedLaunchParams7-expectConvert}, an optional launch field
///           that refuses a launch whose payout asset is not the one the
///           creator was shown ({PayoutAssetChanged}).
///        4. `splitterImpl` must name the SAME registry and default quote as
///           this Portal, and its converter the same USDC, PoolManager and
///           StateView, at construction and on every candidate
///           ({SplitterRegistryMismatch}). The splitter is
///           {ArgusV4HookedSplitter7}, which freezes the route at launch and
///           converts through {ArgusUsdcConverter}.
///
///      Everything else carries over: the instant quote allowlist, the
///      non-revocable default, the queued timelock raise, the hook-code checks,
///      the three settable pointers, the eleven-word {Launch} record.
///
///      🔴 THE HEADLINE BOUND HOLDS FOR THE REGISTRY TOO. The payout asset is
///      read once, in {launch}, and the splitter copies the route and keeper
///      into its own clone; nothing a launch deploys reads this Portal or the
///      registry again. A keep-list flip, a route change or a new keeper
///      reaches future launches only.
///
///      🔴 AND THE REGISTRY IS AN IMMUTABLE. Its route rules (1% tier only, so
///      no v2 route) are permanent for this Portal. A registry with other rules
///      is a new registry, a new splitter implementation and a new Portal.
///
///      THE READ IS FAIL-CLOSED AND ONLY FOR NON-DEFAULT QUOTES. A launch under
///      {defaultQuoteAsset} never calls the registry, as its splitter never
///      does, so a registry that cannot answer cannot stop a USDC launch.
///
///      ------------------------------------------------------------------
///      #6's HEADER, CARRIED OVER. Where it says "this contract" it describes
///      Portal #7 too, except where the list above says otherwise.
///      ------------------------------------------------------------------
///      THIS IS `ArgusV4HookedPortal` (Portal #5) RE-DERIVED FOR A PER-LAUNCH
///      QUOTE, NOT PORTED. Read that contract first - it is copied here
///      unchanged everywhere this header does not say otherwise. Everything
///      it establishes - CREATE2 salt mining with `assert deployed ==
///      predicted`; the position minted STRAIGHT to a locker the Portal never
///      owns; the four-layer single-sidedness argument; the supply anchor -
///      carries over verbatim and is not repeated here.
///
///      ------------------------------------------------------------------
///      WHAT IS ACTUALLY NEW: A GOVERNED QUOTE-TOKEN ALLOWLIST
///      ------------------------------------------------------------------
///      Portal #5 pins `quoteAsset` to `ArgusUnits.USDC` in its constructor.
///      Here each launch names its quote, and the quote must be on
///      {quoteApproved}. An unapproved quote cannot launch, whoever calls.
///
///      GOVERNANCE APPROVES TOKENS, NOT LAUNCHERS, for a reason no launch-time
///      check can answer. A quote that can pause or blacklist turns every
///      sell into a revert - the hook settles its tax inside the swap, so a
///      refusing quote is a dead market (SPEC_PORTAL6.md §2.4) - and it can
///      acquire that power in any later block. The only defence is refusing
///      such tokens by name, so a person reads each one before it is admitted:
///
///        {approveQuote}   admin, INSTANT
///        {revokeQuote}    admin, INSTANT
///
///      BOTH ARE INSTANT, by the owner's ruling (SPEC_PORTAL6_ADMISSION.md
///      §0). Unlike a pointer change, an approval is not visible on chain
///      before a launch can use it. Revoking touches no launch that already
///      exists. {defaultQuoteAsset} is approved in the constructor and cannot
///      be revoked - see {revokeQuote}.
///
///      TWO MECHANICAL CHECKS STAY, because the Portal's own accounting needs
///      them whoever approved the token: G1 ({_assertQuoteShape}: code, and
///      `decimals() <= 18`) at approval and at every launch; and the
///      fee-on-transfer probe on the dev-buy pull
///      ({ArgusV4DevBuyERC20-FeeOnTransferQuote}). SPEC_PORTAL6_ADMISSION.md
///      records the two-class model this replaced and the ruling that did.
///
///      🔴 WHAT MAKES A NON-USDC QUOTE FUND-SAFE, AND IT IS A DEPLOY CHOICE.
///      This contract and {ArgusV4DevBuyERC20} pull, swap and refund any
///      admitted quote, {ArgusV4LaunchToken6} pays QUOTE-mode dividends in the
///      launch's own quote, and the locker already forwards the quote leg as
///      an ERC-20. The one delivery site that assumed Arc's native-mirrored
///      `0x3600` was the splitter's native `call{value}`, and
///      {ArgusV4HookedSplitter6} replaces it with an ERC-20 transfer. So
///      `splitterImpl` MUST be an {ArgusV4HookedSplitter6}: with Portal #5's
///      splitter wired instead, a non-USDC launch opens and dev-buys correctly
///      and its ongoing payouts are NOT fund-safe. With Splitter6 wired, an
///      approved 18- and 6-decimal quote paid the creator, the treasury and a
///      holder in that quote with zero USDC moving, on an Arc fork
///      (`test/fork/Portal6Fork.t.sol` C1, C2, D).
///
///      🔴 AND THE ONE THING THE ALLOWLIST CANNOT FIX: PRICE UNITS. See
///      {V4HookedLaunchParams-startFdvUsdc6}. The valuations are raw quote
///      units, so the caller, not this contract, converts a dollar target into
///      the quote's units.
///
///      🔴 ONE THING NO LONGER CARRIES OVER, AND IT IS THE SENTENCE EVERY AUDIT
///      OF THIS LINE HAS QUOTED. `ArgusV4Portal`'s header reads "no owner, no
///      pause, no upgrade, no fee switch". THREE OF THOSE FOUR STILL HOLD HERE
///      AND THE FIRST DOES NOT. This Portal has an {admin}, and the section
///      below is what it can and cannot do. Anyone reciting the four-part
///      sentence about THIS contract is reciting the frozen Portal's.
///
///      ------------------------------------------------------------------
///      WHAT THE ADMIN CAN AND CANNOT DO
///      ------------------------------------------------------------------
///      {admin} is a Safe, set once in the constructor, with no transfer and no
///      renounce. Behind {timelockDelay} it can install three values
///      ({lockerImpl}, {splitterImpl}, the hook blob) and raise
///      {timelockDelay} itself. WITHOUT a delay it can approve a quote token,
///      revoke one other than {defaultQuoteAsset}, and cancel anything
///      queued. That is the whole of it.
///
///      IT CANNOT: pause, upgrade, sweep, mint, move any token or any native
///      balance, change {treasury} or {treasuryBps}, change {tokenImpl},
///      change any tax rate anywhere, or touch a launch that has already
///      returned. Those are not omissions to be closed later - `treasury` and
///      `treasuryBps` are excluded because they are MONEY, and `tokenImpl`
///      because one write to it installs four implementation-level values of
///      which this contract can read one.
///
///      🔴 THE BOUND, AND IT IS PROVEN RATHER THAN ASSERTED. A launch that has
///      returned never reads this contract again. Three independent legs:
///      (1) `Clones.clone` writes the implementation address INTO the clone's
///      own 45 bytes of runtime, and the hook is not even a clone - it is
///      CREATE2'd with full runtime and is fixed at its address forever;
///      (2) NOTHING this Portal deploys ever calls back into it - the `portal`
///      variable appears at five sites across the launched contracts
///      (`ArgusV4TaxHook:697,763,898`, `ArgusV4HookedLocker:297`,
///      `ArgusV4HookedSplitter:693`) and at every one of them it is an identity
///      COMPARAND, never dereferenced; (3) the token grants this Portal nothing
///      but an exemption. `POINTER_SETTABLE_SET.md` §4.2 is the measurement,
///      with the positive control that makes leg 2's zero mean something, and
///      `test/PortalSettablePointers.t.sol` §E drives it.
///
///      THE FOUR PORTAL-GATED ENTRY POINTS ARE ONE-SHOT LATCHES `launch` HAS
///      ALREADY SPENT - `beforeInitialize`, `bindBond`, `bindPosition`,
///      `bindRange`, each latched inside the same transaction that opened it.
///      THE ONE LIVE PRIVILEGE IS THE OPENING-TAX EXEMPTION at
///      `ArgusV4TaxHook.sol:898`, and it is keyed on THIS Portal's ADDRESS,
///      which a pointer change does not move - the entire point of a settable
///      pointer being an alternative to a new Portal. It expires after
///      `SNIPE_WINDOW = 3` seconds either way.
///
///      WHAT THE ADMIN GENUINELY DOES REACH is the money of launches that DO NOT
///      EXIST YET: `splitterImpl` IS the program that receives `treasury` and
///      `treasuryBps` and decides what to do with them, so a malicious
///      replacement could ignore both. That is what a settable pointer means,
///      and the honest statement of what the delay buys is: {timelockDelay},
///      FOUR HOURS AT DEPLOY, IN WHICH A QUEUED CHANGE IS VISIBLE ON CHAIN
///      BEFORE ANY LAUNCH IS BUILT
///      FROM IT. A wider claim than that is not supported by this code.
///
///      AND ONE CHANGE IS INVISIBLE TO THIS SURFACE ENTIRELY. `ArgusV4DevBuy` is
///      a linked library whose address lives in this contract's RUNTIME BYTES,
///      not in a slot anything can read or write. It is not settable and it
///      cannot be made settable here; changing it means a new Portal. A watcher
///      polling {lockerImpl} and {splitterImpl} for admin action will not see
///      it, so the twelve-hour promise must be stated as covering the three
///      pointers rather than "every implementation change".
///
///      🔴 IT IS A SEPARATE CONTRACT BECAUSE IT HAD TO BE, NOT BECAUSE IT WAS
///      TIDIER. `ArgusV4Portal.HOOKS` is `address(0)`, a `public constant`
///      asserted in the constructor AND again on every launch, and its
///      {poolIdFor} is a PURE function of the token plus four constants with
///      `hooks: HOOKS` baked into the hash. A hooked pool cannot be reached from
///      it by any argument. It is also frozen, audited, and its deploy PR is
///      open. §3.1 of `ARGUS_V4_HOOKED_LINE_REPORT.md` is the composition survey:
///      what was reused unchanged, what could not be, and why for each.
///
///      ------------------------------------------------------------------
///      H-1  THE HOOK IS PER LAUNCH, AND THE ADDRESS IS MINED OFF CHAIN
///      ------------------------------------------------------------------
///      C-5: a hook's permissions ARE its address as an exact 14-bit target, so
///      the address must be MINED. Mining is a geometric search with p = 2**-14 -
///      mean 16,384 tries, and `SPIKE_HOOK_CARDINALITY.md` Q2.1 measured a spread
///      of 2,795 to 41,508 over n = 8. THAT SEARCH CANNOT HAPPEN ON CHAIN: at
///      roughly a keccak per try the mean alone is over a million gas and the
///      TAIL IS UNBOUNDED, so a launch would revert for a reason no caller could
///      predict or price.
///
///      So the caller mines and this contract VERIFIES, which is the same
///      division of labour as {predictToken}. A mis-mined salt is a reverted
///      launch, never a pool with no tax: the hook's own constructor refuses to
///      exist at a wrong address, and {_deployHook} re-asserts the mask after the
///      fact. The front end's job is in §4.2 of the report.
///
///      🔴 AND THE SALT IS DERIVED FROM `msg.sender`, WHICH IS AN
///      ANTI-FRONT-RUNNING MEASURE AND NOT A CONVENIENCE. A raw caller salt is
///      visible in the mempool, and CREATE2 to an occupied address fails: an
///      observer could deploy the identical hook at the identical address first
///      and every retry would fail identically. Mixing in the creator moves the
///      attacker's hook somewhere else. Same defence `ArgusV4Portal._grindSalt`
///      already applies to the token address, for the same reason.
///
///      ------------------------------------------------------------------
///      H-2  THE DEPLOY ORDER IS FORCED, AND EVERY EDGE IS A REAL DEPENDENCY
///      ------------------------------------------------------------------
///      Five contracts, one transaction, and the order is not a preference:
///
///        1. SPLITTER, at a DETERMINISTIC clone address. It has to exist first
///           because the hook takes it as a constructor argument, and it has to
///           be deterministic because that argument is inside the init code the
///           caller mined against. `Clones.cloneDeterministic` makes the address
///           a pure function of `(impl, salt, this)`.
///           🔴 ITS SALT IS DERIVED FROM THE TOKEN SALT, NOT THE HOOK SALT, AND
///           THAT IS LOAD-BEARING: deriving it from `hookSalt` would make the
///           splitter address move every time the miner tried a new hook salt,
///           which moves the hook's init code, which moves the address it is
///           mining for. That is a fixed point, not a search, and it would be
///           unminable.
///        2. HOOK, CREATE2 at the mined address, naming the splitter.
///        3. LOCKER, a clone, naming the hook and the splitter.
///        4. TOKEN, a clone at a ground salt, exempting all three.
///        5. SPLITTER.initialize, which reads the token's reward tracker - and
///           can only do so AFTER `ArgusV4LaunchToken.initialize` has cloned it.
///
///      Only then is the pool opened, and {ArgusV4TaxHook-beforeInitialize}
///      binds it to the hook in the same call.
///
///      ------------------------------------------------------------------
///      H-3  THE SALT GRIND'S SECOND CHECK IS NOW UNREACHABLE, AND IT STAYS
///      ------------------------------------------------------------------
///      `ArgusV4Portal._grindSalt` loops until it finds a token address that is
///      both uncontested and whose POOL does not already exist. On this line the
///      pool half cannot fail: the `PoolId` contains the hook, the hook was
///      CREATE2'd seconds earlier at an address nothing else can occupy, so no
///      pool naming it can pre-exist. The check is kept anyway. It costs one
///      `getSlot0` per try, it is the check that would catch the reasoning above
///      being wrong about a deployment nobody re-read, and a launch that
///      inherited an opening price a stranger chose is the failure it exists to
///      prevent.
///
///      ------------------------------------------------------------------
///      H-4  THE CURVE MATHEMATICS IS COPIED, AND THE COPY IS TESTED AGAINST THE
///      ORIGINAL
///      ------------------------------------------------------------------
///      `_liquidityForWholeSupply`, `_sqrtPriceX96FromFdv` and `_alignToSpacing`
///      are `internal`/`private` on `ArgusV4Portal`, so they cannot be called
///      from here, and extracting them into a library would mean EDITING a
///      frozen, audited contract whose deploy PR is open. They are therefore
///      duplicated verbatim, comments included, and duplication is a drift
///      hazard rather than a free choice.
///
///      What makes it safe is that the drift is MEASURED rather than promised:
///      `HookedMathParityTest` drives `ArgusV4PortalHarness` - which exposes the
///      FROZEN Portal's own internals - and this contract's copies over the same
///      inputs, including a fuzz, and asserts they agree. A test that
///      reimplemented the arithmetic instead would share its blind spot; this one
///      compares two independently-compiled bodies of code.
///
///      ------------------------------------------------------------------
///      SEAMS LEFT OPEN, AND THEY ARE THE FROZEN PORTAL'S
///      ------------------------------------------------------------------
///      `tokenImpl` is a constructor immutable whose honesty this contract
///      cannot verify - `ArgusV4Portal`'s note verbatim, and it does not change
///      here. It is also the reason `tokenImpl` was NOT made settable beside the
///      other three: an unverifiable seam is survivable when it is chosen once,
///      in public, by the transaction that creates the contract; it is a
///      different thing when it can be re-chosen. Widening
///      {IArgusV4LaunchToken7View} so the other three of the token's four
///      immutables can be cross-checked is the work that has to come first.
///
///      TWO OF THE FROZEN PORTAL'S SEAMS ARE NOW CLOSED AND THIS PARAGRAPH USED
///      TO DENY BOTH. The dev buy arrived with {ArgusV4DevBuy}, and the BOND
///      MILESTONE arrived with `bondFdvUsdc6`, which this Portal turns into a
///      tick at launch and hands to the hook through
///      {ArgusV4TaxHook-bindBond}. The LATCH is the hook's, not this contract's,
///      and there is no crank: {ArgusV4TaxHook-afterSwap} records the crossing on
///      the swap that causes it. It is a SIGNAL, not a graduation - nothing
///      moves, re-ranges or re-mints, because the position is permanently locked
///      and the pool is already the venue. Graduation, in the sense of migrating
///      liquidity somewhere else, remains open and on this line has nowhere to
///      go. What DOES
///      change is that this line's `tokenImpl` additionally has to be a token
///      whose `transfer` cannot revert, because {ArgusV4TaxHook-afterSwap} settles
///      the token leg inside `PoolManager.swap` and a reverting transfer there
///      would brick the pool. `ArgusV4LaunchToken` satisfies it - its `_update`
///      is `super._update` plus a gas-capped try/catch - and §9 of the report
///      records it as a binding requirement on the seam rather than a property of
///      this contract.
contract ArgusV4Portal7 is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------ constants --

    uint8 private constant ACTION_MINT_POSITION = 0x02;
    uint8 private constant ACTION_SETTLE_PAIR = 0x0d;

    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    /// @notice The 1% tier and its spacing. The pool's OWN fee, which is genuine
    ///         LP compensation and is EXPECTED to be shared with any third party
    ///         who adds liquidity.
    ///
    /// @dev SAME TIER AS THE HOOKLESS LINE, AND THE SAMENESS IS THE POINT: a
    ///      launch here is economically indistinguishable to a router or an
    ///      aggregator from what the Argus v3 and hookless v4 lines already do,
    ///      and the tax rides on top rather than inside it. `ArgusV4Portal`'s
    ///      census - 270 `Initialize` events over the full history of v4 on Arc,
    ///      no sampling - found 24 pools at exactly this shape, the largest
    ///      unhooked cohort on the chain.
    ///
    ///      🔴 AND IT MUST BE A STATIC FEE. `hooks != address(0)` MAKES a dynamic
    ///      fee legal here where the hookless line cannot have one - but this
    ///      line does not take it, and {ArgusV4TaxHook}'s note argues why: a
    ///      dynamic rate needs the `BEFORE_SWAP` bit, the bit is in an address
    ///      that can never change, and the settled specification is one permanent
    ///      rate with no expiry. §8 of the report states what that forecloses.
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant TICK_SPACING = 200;

    /// @notice The pool's own LP fee expressed in bps: 100, i.e. 1%.
    ///
    /// @dev 🔴 PUBLIC, AND IT EXISTS TO STOP ONE SPECIFIC MISREADING. The product
    ///      promises "1% minimum". The creator's own cut tops out at 10% and
    ///      the pool's 1% sits on top of it, so a trader pays at most 11%.
    ///      A creator reads "minimum
    ///      1%" as "there is always at least 1% of TAX" and there is not: a total
    ///      of 1% is this constant and `taxBps == 0`, which is NO TAX WHATEVER.
    ///      The two numbers are different things travelling different paths - the
    ///      1% accrues to liquidity providers including third parties, the tax is
    ///      taken by the hook before liquidity accounting and cannot be diluted by
    ///      anyone. §6.1 of the report says it again in the creator's own words.
    uint16 public constant TOTAL_FEE_FLOOR_BPS = 100;

    /// @notice The creator's tax ceiling, 9%, so the TOTAL tops out at 10%.
    uint16 public constant MAX_TAX_BPS = 1_000;

    /// @notice How many ABI words this Portal's {launches} getter returns.
    ///
    /// @dev 🔴 THIS EXISTS BECAUSE TWO HOOKED PORTALS ARE LIVE AT ONCE AND
    ///      NOTHING ELSE TELLS THEM APART. The keeper's discriminator is
    ///      "`splitterImpl()` answers and `lockerTreasuryBps()` reverts", which
    ///      separates HOOKED from HOOKLESS and nothing more - both hooked
    ///      Portals pass it, and `tools/keeper/lib/lines.mjs` holds one word
    ///      count per kind. Measured on chain rather than argued: the live
    ///      `0x7A17Ab01…`, which has `JOAN` on it, answers `launches()` in 288
    ///      bytes - NINE words - and REVERTS on this selector. This Portal
    ///      answers ten. So a reader asks this first and learns the shape before
    ///      it decodes anything:
    ///
    ///        answers  -> use this number
    ///        reverts  -> the nine-word hooked Portal
    ///
    ///      A CONSTANT GETTER RATHER THAN A VERSION NUMBER, deliberately. A
    ///      `VERSION()` would need a table mapping versions to widths, kept
    ///      somewhere else, that can rot; this IS the fact the reader needs, and
    ///      `HookedBondTest` asserts it against the compiled ABI so it cannot
    ///      drift from the struct it describes.
    /// @dev ELEVEN, NOT TEN - {Launch} gained `quoteAsset` (word 11) so every
    ///      reader can see which quote a launch actually used. Appended after
    ///      `tickBond`, per the same rule the struct's own header states for
    ///      that field: a stale ten-output decoder reads words 0..9 unchanged
    ///      and ignores the tail, which is wrong-but-incomplete rather than
    ///      wrong-and-silent.
    uint8 public constant LAUNCH_STRUCT_WORDS = 11;

    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;

    uint256 private constant Q96 = 1 << 96;

    /// @dev v4 wants the swap's price limit strictly INSIDE the domain, hence
    ///      the +1 / -1.
    uint160 private constant MIN_SQRT_LIMIT = TickMath.MIN_SQRT_RATIO + 1;
    uint160 private constant MAX_SQRT_LIMIT = TickMath.MAX_SQRT_RATIO - 1;

    /// @notice How far the creator's opening buy may move the opening price, as
    ///         a tick offset. `1.0001 ** 13863` is 4.00x.
    ///
    /// @dev THE SAME NUMBER AND THE SAME ARGUMENT AS {ArgusV4Portal}, and it is
    ///      there because a measurement contradicted an assumption. With the
    ///      limit at the domain extreme v4 does not partially fill - it absorbs
    ///      the entire input. An offer of 50,000,000 quote against a 2,500
    ///      opening valuation bought 99.99% of supply and refunded NOTHING.
    ///
    ///      IT IS NOT THE SAME JOB AS {devBuyMaxBps}. The cap bounds how much
    ///      SUPPLY one buy may take and REVERTS the launch when it is exceeded;
    ///      this bounds how far the buy may move the PRICE and stops the swap
    ///      instead, refunding the rest. A revert is the wrong instrument for a
    ///      creator who simply sent too much.
    ///
    ///      🔴 READ OFF THE LIBRARY, NOT WRITTEN DOWN AGAIN, AND THAT IS A FIX
    ///      RATHER THAN A TIDY-UP. This Portal does not enforce this bound - it
    ///      does not even mention it outside this line. `ArgusV4DevBuy`
    ///      `_priceLimit` does, under DELEGATECALL, from a constant of its own.
    ///      While the two were separate literals this one was DECORATIVE:
    ///      measured, raising it here to 20,000 left `HookedDevBuyPriceCeilingTest`
    ///      green, and raising the library's copy instead turned it red. A
    ///      published ceiling that is not the enforced ceiling is worse than no
    ///      getter at all, because `DEPLOY_V4.md` tells an operator to read it.
    ///
    ///      A constant initialised from another constant is resolved by the
    ///      compiler, so this is the same byte for byte as the literal it
    ///      replaces - measured at +0 runtime bytes, which MATTERED because this
    ///      contract was close to the EIP-170 ceiling. ~~450 bytes of margin.~~
    ///      RE-MEASURED 2026-09-09 on `arc-chain` `90c1273`, after the hook-code
    ///      extraction: **17,594 runtime, 6,982 of margin**. The 450 described an
    ///      earlier build; immediately BEFORE the extraction, on `daaa586`, it is
    ///      24,324 with 252 of margin. THE +0 FINDING STANDS - it is simply no
    ///      longer the thing standing between this contract and the ceiling.
    int24 public constant DEV_BUY_MAX_TICK_MOVE = ArgusV4DevBuyERC20.DEV_BUY_MAX_TICK_MOVE;

    /// @dev Domain separator for the splitter's deterministic salt, so a
    ///      creator's splitter salt can never collide with their token salt.
    bytes32 private constant SPLITTER_SALT_DOMAIN = "ARGUS_V4_HOOKED_SPLITTER";

    /// @dev The delay every pointer change waits, as deployed. Four hours.
    ///
    ///      `internal`, so it costs no external selector: {timelockDelay} reads
    ///      the live value and is what anybody should be asking, and the deploy
    ///      script asserts it equals this at deploy time. A published constant
    ///      that the ratchet can move away from is a number that reads as a
    ///      promise and is not one.
    ///
    ///      🔴 FOUR, NOT TWELVE, AND IT IS A FLOOR RATHER THAN A SETTING. It was
    ///      12 hours until 2026-09-09, lowered before Portal #5 was deployed so
    ///      the line can be iterated on while it is new. The raise
    ///      ({queueTimelockDelay}) is a one-way ratchet, so THIS NUMBER IS THE
    ///      LOWEST THE DELAY CAN EVER BE for the life of the Portal: it can be
    ///      taken up to
    ///      {MAX_TIMELOCK_DELAY} later and can never come back down. Choosing it
    ///      is choosing the permanent floor, not the current value.
    ///
    ///      WHAT IT COSTS, SAID PLAINLY: this is the window in which somebody
    ///      watching {PointerQueued} can see a hostile change and react before it
    ///      can be executed. Four hours is a third of what the security argument
    ///      in POINTER_SETTABLE_SET.md was written against. Raise it once the
    ///      implementations stop moving.
    uint32 internal constant INITIAL_TIMELOCK_DELAY = 4 hours;

    /// @notice The furthest the ratchet may be raised. Thirty days.
    ///
    /// @dev 🔴 THE CEILING EXISTS SO THE RATCHET CANNOT BE USED AS A RENOUNCE.
    ///      A raise now waits the current delay ({queueTimelockDelay}), but an
    ///      UNBOUNDED raise would still be a one-way door: an admin who sets a
    ///      hundred years has permanently frozen all three pointers, which is
    ///      exactly the state a renounce would produce - and the renounce was
    ///      argued and withdrawn deliberately. A ceiling keeps the ratchet a
    ///      safety knob rather than a back door to the decision that was made
    ///      against.
    ///
    ///      THIRTY DAYS AND NOT MORE, because the thing the delay buys is a
    ///      window in which a queued change is visible on chain before anything
    ///      is built from it, and a month is already far past the point where a
    ///      watcher who is going to notice has noticed. `uint32` itself would
    ///      allow 136 years; that is a type bound, not a decision.
    uint32 public constant MAX_TIMELOCK_DELAY = 30 days;

    // ------------------------------------------------------- the pointer set --

    /// @notice Which of the three settable pointers an operation names.
    ///
    /// @dev THREE, AS ON PORTAL #5. `tokenImpl` is still deliberately absent
    ///      and stays immutable - see its declaration for the measurement, and
    ///      `POINTER_SETTABLE_SET.md` §4.5 for the four values one `tokenImpl`
    ///      write would move. The two-class build's fourth pointer, `POLICY`,
    ///      went with the Class-B guards it configured; quote admission is
    ///      {quoteApproved}, set by {approveQuote} and {revokeQuote}.
    ///
    ///      AN ENUM RATHER THAN A `uint8`, so a fourth value cannot be named at
    ///      all: the ABI decoder refuses anything above 2 before a line of this
    ///      contract runs. That is a refusal without a selector, a branch or a
    ///      byte of runtime.
    enum Pointer {
        LOCKER_IMPL,
        SPLITTER_IMPL,
        HOOK_STORE
    }

    // ----------------------------------------------------------- immutables --

    // forge-lint: disable-start(screaming-snake-case-immutable)

    IV4PoolManager public immutable poolManager;
    IV4PositionManagerPad public immutable positionManager;
    IV4StateView public immutable stateView;

    /// @notice The EIP-1167 target every launch's TOKEN is cloned from.
    ///
    /// @dev 🔴 STILL AN IMMUTABLE, AND DELIBERATELY THE ONE THAT DID NOT MOVE.
    ///      `lockerImpl` and `splitterImpl` became settable on this change and
    ///      this did not, because {ArgusV4LaunchToken6} carries FOUR immutables
    ///      behind one write - `trackerImpl`, `launchConfig`, its own
    ///      `poolManager` and `defaultQuoteAsset` - and this Portal can read
    ///      exactly one of the four. {IArgusV4LaunchToken7View} declares
    ///      `defaultQuoteAsset()` and `rewardTracker()` and nothing else, so a
    ///      setter here could re-run the
    ///      constructor's cross-check at the F-3 block and would be SILENT about
    ///      the other three. Three silent installs of the same shape as F-3 is
    ///      not a pointer, it is a second Portal wearing one.
    ///
    ///      `POINTER_SETTABLE_SET.md` §4.5 is the measurement; making this
    ///      settable is the round that first widens {IArgusV4LaunchToken7View}.
    address public immutable tokenImpl;

    /// @notice The address allowed to queue and execute a pointer change.
    ///
    /// @dev 🔴 `immutable`, AND THE ABSENCE OF A ROTATION PATH IS THE DESIGN
    ///      RATHER THAN AN OMISSION. The admin is a Safe, and a Safe rotates its
    ///      OWNERS without changing its ADDRESS - so an admin-transfer function
    ///      would buy nothing this deployment needs while adding the one
    ///      privileged write whose theft is unrecoverable. There is also no
    ///      renounce: under this design renouncing buys only the ability to
    ///      return to the state this contract is leaving, and it can be reached
    ///      already by never calling a setter.
    ///
    ///      IT IS NOT AN OWNER. It cannot pause, cannot upgrade, cannot move
    ///      value, cannot touch a launch that has already returned, and has no
    ///      privilege over any launched token, hook, locker or splitter. What it
    ///      decides is what a FUTURE launch is BUILT FROM. See the header.
    ///
    ///      NOT CHECKED FOR CODE HERE. A constructor cannot know whether a
    ///      multisig was intended; the deploy script can, because it was
    ///      reviewed, and `DeployArgusV4Hooked._preflight` asserts the exact
    ///      pinned Safe address AND that it carries code. Same division as F-2's
    ///      range-here / exact-value-there.
    address public immutable admin;

    /// @notice What {tokenImpl}, {lockerImpl} and {splitterImpl} were built
    ///         for - Arc's `0x3600` ERC-20 view of USDC on every deployment
    ///         this repository has shipped. On {quoteApproved} from the
    ///         constructor, PERMANENTLY: {revokeQuote} refuses it. NOT the only
    ///         quote a launch may use; see the header's admission section.
    address public immutable defaultQuoteAsset;

    /// @notice Protocol destination for its share of BOTH revenue streams.
    address public immutable treasury;

    /// @notice The treasury's cut, taken off the top of both streams and both
    ///         currencies before the creator's allocation is applied.
    ///
    /// @dev 1000 = 10%, matching the hookless line's `lockerTreasuryBps` and the
    ///      v3 line's protocol fee. Bounded to `[1, 3000]` at construction - see
    ///      the F-2 block there for why the ceiling is 3000 and not the 1000 this
    ///      line ships at. A CONSTRUCTOR IMMUTABLE WITH NO SETTER, on
    ///      purpose: the same posture `ArgusV4Portal` takes, and it means the
    ///      protocol's share of every token this Portal ever launches was fixed
    ///      at deploy time by a transaction anyone can read.
    uint16 public immutable treasuryBps;

    /// @notice The largest share of supply a creator may buy inside their own
    ///         launch transaction, in bps. PERMANENT, no setter. 10000 is
    ///         uncapped; zero is refused at construction.
    uint16 public immutable devBuyMaxBps;

    /// @notice The keep-list and route book. Read ONCE per non-default launch,
    ///         in {launch}, for the token's payout asset.
    /// @dev IMMUTABLE, like {tokenImpl} and for the same reason: the splitter
    ///      implementation carries its own copy as an immutable, and the two must
    ///      agree ({SplitterRegistryMismatch}). A settable registry here would
    ///      re-open the disagreement the check exists to close.
    IArgusQuoteRouteRegistry public immutable registry;

    // forge-lint: disable-end(screaming-snake-case-immutable)

    // -------------------------------------------------------------- storage --

    /// @notice One launch.
    /// @dev Carries `hook` where `ArgusV4Portal.Launch` carries nothing of the
    ///      kind - it has no pool field at all because its `PoolId` is a pure
    ///      function of the token. Here it is not: the hook is in the key, so the
    ///      hook has to be stored for {poolIdFor} to be answerable at all.
    ///
    ///      ------------------------------------------------------------------
    ///      🔴 THE BOND FIELDS ARE APPENDED, AND THE ORDER IS THE WHOLE POINT
    ///      ------------------------------------------------------------------
    ///      `launches(address)` returns one ABI word per field, and its readers
    ///      decode BY POSITION: `tools/keeper/lib/lines.mjs` holds a frozen
    ///      `launchWords`/`lockerWord` table, and `ark-web/lib/portals.ts` hands
    ///      viem a hand-written output list. This getter therefore went from
    ///      NINE words to ELEVEN, and where the two new ones go decides whether
    ///      a reader that has not been updated is WRONG or merely INCOMPLETE.
    ///
    ///      APPENDED, a stale nine-output decoder reads words 0..8 - every one
    ///      of them still the field it has always been - and ignores the tail.
    ///      It cannot see the milestone, which is true and visible. Measured, not
    ///      assumed: viem 2.56.0, a nine-output ABI against a ten-word return,
    ///      decodes all nine correctly and does not throw.
    ///
    ///      🔴 THERE IS NO `bonded` FIELD HERE AND THAT IS NOT AN OMISSION. The
    ///      flag lives on {ArgusV4TaxHook}, because the hook is the only contract
    ///      in this system that runs on a trade and therefore the only one that
    ///      can latch a crossing that begins and ends inside one block. Word 4 of
    ///      this struct is the hook, so every reader that wants the flag already
    ///      holds the address to ask - `ark-web/lib/board.ts` decodes it for
    ///      `poolIdFor` and the keeper's line table has it at `hookWord: 4` - and
    ///      `hook.bonded()` joins a multicall they already make. Mirroring it
    ///      here would have cost 270 bytes of EIP-170 margin to save a round trip
    ///      nobody was making.
    ///
    ///      MIRRORING THE v3 LINE, which puts `tickBond` third and `bonded`
    ///      fifth, would have inserted into the middle: `lockerWord = 3` would
    ///      read `tokenIsToken0` AS AN ADDRESS, and a keeper would then send
    ///      `collect()` to `0x00..01`. Nothing reverts, nothing logs, and the
    ///      number on the screen is simply wrong. So the v3 shape is
    ///      deliberately NOT followed here, and this is the one place in this
    ///      contract where that lineage is broken on purpose.
    ///
    ///      IT COSTS ONE STORAGE SLOT AND THAT IS THE PRICE OF THE ABOVE.
    ///      `positionId` closes slot 4, so `tickBond` (3 bytes) and `bonded`
    ///      (1 byte) open slot 5 with 28 bytes spare. Placed between
    ///      `sellTaxBps` and `positionId` they would have packed into slot 3's
    ///      spare 8 bytes for free - and moved `positionId` from word 8 to word
    ///      10. About 20k gas, once, on a transaction that already deploys five
    ///      contracts, initializes a pool and mints a v4 position.
    ///
    ///      The keeper is the one reader already defended against this: its
    ///      `readLaunch` refuses on `words !== LAUNCH_WORDS[kind]` rather than
    ///      indexing into a shape it does not recognise, so a keeper that has
    ///      not been updated fails LOUDLY on a bonded-line pad either way.
    struct Launch {
        address creator;
        int24 tickStart;
        bool tokenIsToken0;
        address locker;
        address hook;
        address splitter;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint256 positionId;
        /// @dev The bond milestone as a TICK, in the pool's ACTUAL ordering:
        ///      strictly above `tickStart` when the token is currency0 and
        ///      strictly below it when it is currency1, because a rise in
        ///      dollars is a fall in pool terms in a reversed pair.
        int24 tickBond;
        /// @dev Word 11. The approved quote asset THIS launch trades against.
        ///      A later {revokeQuote} changes neither this nor the launch.
        address quoteAsset;

    }

    mapping(address token => Launch) public launches;
    address[] public allTokens;

    // ------------------------------------------------- the settable pointers --
    //
    // 🔴 EVERYTHING BELOW IS APPENDED, AND SLOTS 0 AND 1 DO NOT MOVE. `launches`
    // and `allTokens` keep the slots they have always had, so nothing that reads
    // this contract's storage directly - `vm.load` in the fork suites, an
    // indexer, the keeper's line table - has to learn anything. The four values
    // below were `immutable` before this change and are now storage; that moves
    // them OUT of the runtime code and into slots 2-5, which is a change to where
    // they live and not to what they mean.
    //
    // THE LAUNCH STRUCT IS APPENDED TO, NEVER REORDERED. `Launch` has eleven
    // fields - Portal #5's ten in the same order, then `quoteAsset` - so
    // {LAUNCH_STRUCT_WORDS} is 11 and `launches(address)` returns eleven words.
    // `ark-web/lib/board.ts` reads `LAUNCH_STRUCT_WORDS()` for WHETHER it
    // answered and never for WHAT, so a reordering here would decode into
    // plausible garbage rather than failing - which is exactly why storage is
    // appended and no existing field of that struct moved.

    /// @notice The clone target for every FUTURE launch's LP locker.
    ///
    /// @dev SETTABLE, behind the admin and the timelock. Read at exactly one
    ///      site, `_deployParts`, and by nothing else. A locker that already
    ///      exists carries its implementation address inside its own 45 bytes of
    ///      EIP-1167 runtime and never asks this contract anything - see the
    ///      header's bound.
    address public lockerImpl;

    /// @notice How long a queued pointer change must wait, in seconds.
    ///
    /// @dev A RATCHET: {executeTimelockDelay} is the only writer, and
    ///      {queueTimelockDelay} - itself behind the CURRENT delay - refuses
    ///      anything not strictly greater than the current value. Starts at
    ///      {INITIAL_TIMELOCK_DELAY} and is bounded above by
    ///      {MAX_TIMELOCK_DELAY}.
    ///
    ///      PACKED WITH `lockerImpl` DELIBERATELY - 20 bytes plus 4 leaves 8
    ///      spare in slot 2, and the pair is written by functions that are
    ///      called approximately never, so there is no read-modify-write cost on
    ///      any hot path. `uint32` is 136 years; the ceiling is 30 days.
    uint32 public timelockDelay;

    /// @notice The clone target for every FUTURE launch's fee splitter.
    ///
    /// @dev SETTABLE. Read at two sites - `_deployParts` and {predictSplitter} -
    ///      and a change to it moves every predicted splitter address, which
    ///      moves every hook init-code hash, which invalidates every hook salt
    ///      mined before the change. That is a re-mine, not a loss: see
    ///      {hookInitCodeHash}'s note and `HOOK_SALT_MINING.md`.
    address public splitterImpl;

    /// @dev The contract whose RUNTIME is `0x00 || <the hook's creation code>`,
    ///      deployed by this Portal and by nothing else - by its constructor at
    ///      deploy time, and thereafter only by {queueHookCode}.
    ///
    ///      🔴 `private`, AND THAT IS NOT STYLE. A `public` getter here is a new
    ///      external selector, and `HookedPortalSurfacePin` pins the hooked
    ///      Portal's surface at an exact number. Two public getters made it 34
    ///      against a pin of 32 and the pin went red - which is the pin doing its
    ///      job. Measured cost of obeying it: 124 runtime bytes. Nothing off
    ///      chain needs to read either value: the only thing a caller wants is
    ///      {hookInitCodeHash}, which is public, answers the same question, and
    ///      does not depend on how the bytes are stored.
    address private hookStore;

    /// @dev The hook creation code's length. The store's runtime is one byte
    ///      longer - see the STOP prefix in {_deployHookStore}.
    ///
    ///      NOT PACKED WITH `hookStore` ALTHOUGH IT WOULD FIT. The `PUSH2` bound
    ///      in {_deployHookStore} caps it at 0xFFFE, so `uint16` would put both in
    ///      slot 4 and save one SLOAD per launch. It is `uint256` because the
    ///      assignment `hookCodeLength = hookCode.length;` is a mutation anchor
    ///      (`tools/blob-extraction/mutants.json` MB7) and narrowing the type
    ///      requires a cast on that exact line. A gas saving on a transaction
    ///      that deploys five contracts is not worth blinding a mutant.
    uint256 private hookCodeLength;

    /// @notice When a queued pointer change becomes executable, keyed by
    ///         {pointerOp}. Zero means "not queued".
    ///
    /// @dev ONE MAPPING RATHER THAN ONE PENDING SLOT PER POINTER, so two changes
    ///      to the same pointer can be in flight at once and each is cancelled by
    ///      naming its own value. A pending-slot design silently overwrites the
    ///      first, which is a queue that forgets what it advertised.
    mapping(bytes32 op => uint64 eta) public pointerEta;

    /// @dev The delay raise waiting for its own timelock, and when it lands.
    ///      Both zero when nothing is pending. ONE PENDING RAISE AT A TIME, on
    ///      purpose: a queue of raises would be a queue of one-way doors, and
    ///      {queueTimelockDelay} overwriting is how a compromised raise is taken
    ///      back down before it lands. Read through {pendingTimelockDelay}.
    uint32 private pendingDelay;
    uint64 private pendingDelayEta;

    /// @notice Whether a launch may name `quote`. See the header's admission
    ///         section.
    /// @dev Written true by the constructor (for {defaultQuoteAsset} only) and
    ///      by {approveQuote}; written false only by {revokeQuote}.
    mapping(address quote => bool approved) public quoteApproved;

    // --------------------------------------------------------------- events --

    event TokenCreated(
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        bytes32 poolId,
        string imageURI,
        string website,
        string twitter,
        string telegram
    );
    event CurveOpened(
        address indexed token,
        bytes32 indexed poolId,
        address locker,
        uint256 positionId,
        uint128 liquidity,
        int24 tickLower,
        int24 tickUpper
    );
    event PartsDeployed(address indexed token, address locker, address hook, address splitter);

    /// @notice The creator's opening buy, in the launch transaction.
    /// @dev Redeclared, not imported - see {ArgusV4DevBuyERC20}'s own note on
    ///      why the topic still matches under DELEGATECALL.
    /// @param quoteIn what the swap actually CONSUMED, in `quoteAsset`'s OWN
    ///        decimals - NOT `p.devBuyQuote`. The two differ whenever the
    ///        creator offers more than the curve absorbs at the ceiling, and
    ///        the difference is refunded.
    /// @param tokensOut what the creator received, measured as this Portal's own
    ///        balance delta rather than read off the venue's report.
    event DevBuy(address indexed token, address indexed creator, uint256 quoteIn, uint256 tokensOut);

    /// @notice The permanent fee configuration of one launch, in one event.
    /// @dev Everything an indexer, a front end or a buyer needs to state what a
    ///      token charges and where it goes, emitted once and never amended
    ///      because nothing here can be amended.
    event FeeConfigured(
        address indexed token,
        address indexed hook,
        uint16 lpFeeBps,
        uint16 buyTaxBps,
        uint16 sellTaxBps,
        uint16 treasuryBps,
        uint16 creatorBps,
        uint16 burnBps,
        uint16 dividendBps,
        uint16 liquidityBps
    );

    /// @notice A pointer change was queued and becomes executable at `eta`.
    /// @dev The whole point of the delay is that this log exists a full
    ///      {timelockDelay} before anything is built from `value`. `eta` is in
    ///      the event because it is fixed at QUEUE time: a later
    ///      {executeTimelockDelay} does not move an in-flight one, so the log
    ///      is the authority on when this
    ///      particular change can land and the current {timelockDelay} is not.
    event PointerQueued(Pointer indexed kind, address indexed value, uint64 eta);

    /// @notice A queued pointer change was withdrawn without being executed.
    event PointerCancelled(Pointer indexed kind, address indexed value);

    /// @notice A pointer changed. Everything launched before this log is
    ///         unaffected by it - see the header's bound.
    event PointerChanged(Pointer indexed kind, address indexed previous, address indexed value);

    /// @notice The admin submitted hook creation code and this Portal deployed a
    ///         store for it. NOT yet installed - this is the queue, not the
    ///         change.
    /// @dev `codeHash` is `keccak256` of the SUBMITTED creation code, which is
    ///      the quantity `test/HookCreationCodePin.t.sol` pins off chain and the
    ///      only thing anybody can compare a submission against. See the header
    ///      on what a runtime setter can and cannot prove about it.
    event HookCodeStored(address indexed store, uint256 length, bytes32 codeHash);

    /// @notice The timelock was raised. It can never be lowered.
    event TimelockDelayRaised(uint32 previous, uint32 current);

    /// @notice A raise of the timelock was queued and becomes executable at
    ///         `eta`, a full CURRENT delay from now.
    event TimelockDelayQueued(uint32 previous, uint32 pending, uint64 eta);

    /// @notice A queued raise was withdrawn without being installed.
    event TimelockDelayCancelled(uint32 pending);

    /// @notice A launch may now name `quote`. Also emitted by the constructor
    ///         for {defaultQuoteAsset}, so the approved set can be rebuilt from
    ///         logs alone.
    event QuoteApproved(address indexed quote);

    /// @notice No future launch may name `quote`. Launches that already use it
    ///         are untouched.
    event QuoteRevoked(address indexed quote);

    // --------------------------------------------------------------- errors --

    error InvalidConfig();

    /// @dev The caller is not {admin}.
    error NotAdmin();

    /// @dev No such change is queued. Also what a second {executePointer} on the
    ///      same `(kind, value)` gets, because executing deletes the entry.
    error NotQueued();

    /// @dev The change is queued and the delay has not elapsed. Carries the
    ///      timestamp it becomes executable at, so a caller learns how long
    ///      rather than only that it is too early.
    error TimelockNotElapsed(uint64 eta);

    /// @dev {queueTimelockDelay} was called with a value at or below the current
    ///      one. THE RATCHET. Equal is refused as well as lower: a no-op write
    ///      that emits {TimelockDelayRaised} would be a log saying something
    ///      happened when nothing did.
    ///
    ///      ALSO {executeTimelockDelay}'s refusal when the pending value is not
    ///      the one the caller named - the same statement one step later.
    error DelayNotRaised();

    /// @dev {queueTimelockDelay} was called above {MAX_TIMELOCK_DELAY}.
    error DelayAboveCeiling();

    /// @dev A launch named a quote that is not on {quoteApproved}, or
    ///      {revokeQuote} named one that is not approved.
    error QuoteNotApproved();

    /// @dev {approveQuote} named a quote that is already approved.
    ///      Refused for {PointerUnchanged}'s reason: a no-op that emits
    ///      {QuoteApproved} tells every watcher something moved when it did not.
    error QuoteAlreadyApproved();

    /// @dev {revokeQuote} named {defaultQuoteAsset}. See {revokeQuote}.
    error DefaultQuoteNotRevocable();

    /// @dev G1: the quote has no code, its `decimals()` reverted, or it
    ///      reported more than 18. Checked at approval and at launch.
    error QuoteShape();

    /// @dev The queued value is already what the pointer holds. Refused rather
    ///      than performed, at BOTH queue and execute: a no-op that emits
    ///      {PointerChanged} tells every watcher a pointer moved when it did
    ///      not, and this contract's whole admin story is that the log is what
    ///      people read.
    error PointerUnchanged();

    /// @dev {queuePointer} was called with {Pointer-HOOK_STORE}.
    ///
    ///      🔴 THE ONE STRUCTURAL GUARANTEE THE HOOK BLOB STILL HAS. A store the
    ///      admin merely NAMES is a blob nothing ever checked; a store the admin
    ///      SUBMITS is deployed by {queueHookCode}, from this Portal, and both
    ///      deploy-time guards run against it before it can be queued. Routing
    ///      the hook blob exclusively through {queueHookCode} is what keeps
    ///      "the bytes in the store are the bytes the admin submitted" true at
    ///      runtime - see the header on what that does and does not buy.
    error HookCodeMustBeSubmitted();
    error TickRangeInvalid();
    error PriceOutOfRange();
    error LaunchGriefed();
    error NotSingleSided();
    error SeedFailed();
    error LiquidityOverflow();
    error SupplyTooLarge();
    error SupplyNotAnchored();
    error PoolMispriced();
    error PositionPoolMismatch();
    error PositionRangeMismatch();
    error PositionLiquidityMismatch();
    error PositionNotDelivered();
    error TaxTooHigh();

    /// @dev Both legs were zero. One may be; both may not - a token that taxes
    ///      neither side earns its creator nothing for its whole life and has no
    ///      setter to fix it, so it is refused rather than deployed.
    error ZeroTaxNotAllowed();
    error InvalidAllocation();

    /// @dev The opening buy took more supply than {devBuyMaxBps} allows.
    error DevBuyExceedsCap();

    /// @dev {unlockCallback} was reached other than from inside a launch of this
    ///      Portal's own making.
    error UnexpectedCallback();

    /// @dev A launch consumed quote that was not the creator's, or the venue's
    ///      account of what it spent disagrees with what actually left. Both are
    ///      this error because both mean the same thing: the Portal can no
    ///      longer vouch for the number it is about to refund and emit.
    error QuoteConsumed();

    /// @dev #7. The launch's payout asset is not the one `expectConvert` names:
    ///      the keep-list moved between the page and the transaction. Carries
    ///      what the payout asset IS, so a front end can show it.
    error PayoutAssetChanged(address payoutAsset);

    /// @dev #7. A `splitterImpl` (at construction, or a queued candidate) does
    ///      not name this Portal's registry and default quote, or its converter
    ///      does not name this Portal's default, PoolManager and StateView.
    error SplitterRegistryMismatch();

    /// @dev #7, review A L-2. A quote that is not keep-listed has no route for
    ///      it, a route whose tier carries no cap, or no keeper: its splitter
    ///      would refuse it, so the launch is refused here, before anything is
    ///      deployed, instead of inside the splitter's `initialize`.
    error QuoteNotConvertible();

    /// @dev #7, review A N-1. `expectConvert` above 2 is not a choice a page
    ///      can mean; read as `0` it would switch the check off silently.
    error ExpectConvertOutOfRange();

    // 🔴 NO `RefundFailed()` HERE. Portal #5 declared one for a NATIVE
    // `call{value:}` refund that could revert on a contract with no payable
    // fallback. {ArgusV4DevBuyERC20}'s refund is `safeTransfer`, whose own
    // revert (a real ERC-20's `transfer` returning `false`, or reverting
    // outright) IS the failure signal - a second error redeclared here would
    // never fire.

    /// @dev The caller's mined salt did not produce an address carrying exactly
    ///      {ArgusV4HookFlags-REQUIRED}. See H-1.
    error HookSaltInvalid(address produced, uint160 mask);

    /// @dev CREATE2 produced nothing - the constructor reverted, or the address
    ///      is already occupied.
    error HookDeployFailed();

    /// @dev The CREATE2 SUCCEEDED and produced an account with NO RUNTIME: the
    ///      installed blob's constructor returned nothing. `create2` returns a
    ///      non-zero address whenever the constructor returns, so
    ///      {HookDeployFailed} cannot see this. Carries the address so the
    ///      failure can be looked at on chain. See {_deployHook}.
    error HookHasNoCode(address hook);

    /// @dev The hook-code store could not be created at all - `CREATE` returned
    ///      the zero address, or the hook's creation code is longer than the
    ///      `PUSH2` in {_deployHookStore} can name.
    ///
    ///      CONSTRUCTOR-ONLY. There is no runtime path to it and there is not
    ///      meant to be: the store is deployed once, by this Portal, in the
    ///      transaction that creates this Portal.
    error HookStoreDeployFailed();

    /// @dev The bytes written into the store are not `0x00 || creationCode`.
    ///
    ///      CONSTRUCTOR-ONLY, AND THAT IS THE WHOLE POINT OF IT. A store that is
    ///      truncated, over-long, or carries the wrong prefix byte is
    ///      indistinguishable from a correct one at every later moment: a launch
    ///      would CREATE2 a hook from the wrong init code, land at an address the
    ///      creator did not mine, and revert with a bare {HookDeployFailed} - or,
    ///      worse, not revert at all. This turns that into a failed DEPLOY.
    error HookStoreMalformed();

    /// @dev The store reads back as something other than the hook's creation
    ///      code, through the exact function {_hookInitCode} uses.
    ///
    ///      CONSTRUCTOR-ONLY, and it is a SECOND guard rather than a duplicate of
    ///      {HookStoreMalformed}. That one asks whether the right bytes were
    ///      WRITTEN; this one asks whether the production READER returns them -
    ///      the offset, the length and the copy. A defect in either half produces
    ///      the same silent wrong hook, and neither guard can see the other's
    ///      failure.
    error HookStoreUnreadable();

    /// @notice The launch allocates a dividend and its token has no reward
    ///         tracker to pay it to. F-1.
    ///
    /// @dev 🔴 ITS OWN SELECTOR BECAUSE THE FIX IS THE OPPOSITE OF
    ///      {RewardTrackerWithoutDividend}'s, AND BOTH USED TO BE
    ///      {InvalidConfig}. Four bytes shared with ELEVEN other conditions told
    ///      a front end nothing, and the two dividend guards are not merely two
    ///      conditions - they are the two HALVES of one biconditional, so a
    ///      caller who reads the wrong one moves the slider in the wrong
    ///      direction and pays a second failed launch to find out. Measured on
    ///      this fork by `test_V3`, a refused launch burns MOST OF A LAUNCH,
    ///      about 72% of what a successful one costs (`test_MEASURE_2`) - the
    ///      two readings taken so far are 1,748,791 against 2,452,831 and
    ///      1,830,129 against 2,535,053, and the absolute moves with everything
    ///      upstream of the guard while the RATIO does not. Guessing is
    ///      expensive. Fork gas, not live gas, and `test_V3` asserts the band
    ///      rather than the digit for exactly that reason.
    ///
    ///      WHAT THE CALLER DID: allocated `dividendBps != 0` while
    ///      {ArgusV4LaunchConfig-configFor} holds `RewardMode.NONE` for them, so
    ///      {ArgusV4LaunchToken} cloned no tracker and the dividend bucket would
    ///      reach nobody.
    ///
    ///      THE TWO REMEDIES, EITHER OF WHICH WORKS: send
    ///      `ArgusV4LaunchConfig.setConfig(RewardMode.QUOTE | IN_KIND)` and
    ///      relaunch, or move the dividend allocation to 0 and give the basis
    ///      points to another bucket.
    error DividendWithoutRewardTracker();

    /// @notice The launch's token cloned a reward tracker and the launch
    ///         allocates it nothing. F-11.
    ///
    /// @dev THE MIRROR OF {DividendWithoutRewardTracker}, and the reason both
    ///      are named: this one is reached by a creator who has a stored reward
    ///      mode and simply moved the dividend slider to zero, which is a
    ///      perfectly reasonable thing to want and is refused here.
    ///
    ///      WHAT THE CALLER DID: allocated `dividendBps == 0` while
    ///      {ArgusV4LaunchConfig-configFor} holds `QUOTE` or `IN_KIND` for them,
    ///      so {ArgusV4LaunchToken} cloned a tracker this launch's splitter will
    ///      never fund - and the clone is not free (see the surcharge measured
    ///      at the guard).
    ///
    ///      THE TWO REMEDIES, EITHER OF WHICH WORKS: send
    ///      `ArgusV4LaunchConfig.setConfig(RewardMode.NONE)` and relaunch with
    ///      no dividend, or leave the config alone and allocate the tracker at
    ///      least ONE basis point - `test_F11c` proves 1 launches. The second is
    ///      the remedy for a project that intends to fund its tracker from
    ///      OUTSIDE the trade tax; see the guard's own note.
    error RewardTrackerWithoutDividend();

    // ---------------------------------------------------------- constructor --

    constructor(
        IV4PoolManager poolManager_,
        IV4PositionManagerPad positionManager_,
        IV4StateView stateView_,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address defaultQuoteAsset_,
        address treasury_,
        uint16 treasuryBps_,
        uint16 devBuyMaxBps_,
        address admin_,
        IArgusQuoteRouteRegistry registry_
    ) {
        if (
            address(poolManager_) == address(0) || address(positionManager_) == address(0)
                || address(stateView_) == address(0) || tokenImpl_ == address(0)
                || lockerImpl_ == address(0) || splitterImpl_ == address(0)
                || defaultQuoteAsset_ == address(0) || treasury_ == address(0)
        ) revert ArgusErrors.ZeroAddress();

        // 🔴 APPENDED, NOT INSERTED, AND THE POSITION IS THE ARGUMENT. Five of
        // the ten arguments this constructor already took are bare, consecutive
        // `address`es, so every permutation of them compiles - which is why the
        // deploy script reads all of them back. An eleventh bare address dropped
        // among those five would widen that hazard from 120 permutations to 720.
        // Placed after the two `uint16`s it cannot be transposed with anything,
        // and the compiler refuses a ten-argument call outright.
        //
        // ITS OWN `require` rather than a clause in the eight-way test above, so
        // a zero admin is distinguishable from a zero treasury at the one moment
        // anyone is looking. `ZeroAddress` from a constructor with eleven
        // arguments does not say which one.
        if (admin_ == address(0)) revert ArgusErrors.ZeroAddress();

        // 🔴 F-5. THE THREE CLONE IMPLEMENTATIONS MUST HAVE CODE, AND NON-ZERO IS
        // NOT THE SAME QUESTION. OpenZeppelin says so in the file this contract
        // imports: "This function does not check if `implementation` has code. A
        // clone that points to an address without code cannot be initialized.
        // Initialization calls may appear to be successful when, in reality, they
        // have no effect and leave the clone uninitialized."
        //
        // An EIP-1167 proxy pointing at an empty address still has 45 bytes of its
        // own, so `extcodesize` on the CLONE passes; DELEGATECALL to an address
        // with no code SUCCEEDS and returns empty; and `initialize` and
        // `bindPosition` both return nothing, so there is no return value whose
        // absence anything could notice.
        //
        // MEASURED, before this line existed: a Portal with a codeless
        // `lockerImpl` launched GREEN - supply anchored, position delivered,
        // locker owning the NFT - and the entire locked supply, with the LP fee
        // stream that is half this line's revenue, was permanently unreachable by
        // anyone. The same for `splitterImpl` and every tax it would ever take.
        // `tokenImpl` reverted only BY ACCIDENT, because `_mintCurve` happens to
        // read `balanceOf` back and empty returndata cannot be decoded - an
        // accident, not a check, and it is checked here now.
        //
        // `ArgusV4LaunchToken`'s own constructor already requires its
        // `launchConfig` to have code rather than merely to be non-zero. This
        // codebase knew the fix.
        if (tokenImpl_.code.length == 0 || lockerImpl_.code.length == 0 || splitterImpl_.code.length == 0) {
            revert InvalidConfig();
        }
        // 🔴 F-2. THE BOUND IS `[1, 3000]`, NOT `[0, 10000]`, AND BOTH ENDS OF
        // THE OLD RANGE WERE MEASURED TO BE LEGAL AND PERMANENT.
        //
        // `0` deploys a Portal whose treasury is paid nothing by every token it
        // ever launches; `10000` deploys one whose creators are paid nothing and
        // whose four-way slider is arithmetically dead while {FeeConfigured} goes
        // on advertising it. There is no setter for either, here or on the
        // splitter, so neither is a bad transaction - each is a bad LINE.
        //
        // This repository had already written the warning down, in
        // `.env.example`, about the v3 line's `ARK_PORTAL_LOCKER_TREASURY_BPS`:
        // "You would get a Portal whose treasury takes nothing, forever, with no
        // setter and no error at any point." It was never applied here.
        //
        // 🔴 THE CEILING WAS 1000 AND IS NOW 3000, BECAUSE 1000 FORBADE WHAT THE
        // LINE IS PLANNING. The first remediation read the specification's flat
        // 10/90 as a maximum. It is a FLOOR: the client has stated 10% is the
        // least the protocol takes and 30% is a live possibility. A bound that
        // refuses a value the operator intends to deploy is not a safety
        // property, it is a defect that surfaces as a reverted deploy.
        //
        // AND WIDENING COSTS ALMOST NOTHING HERE, BECAUSE OF WHAT THIS FIELD IS.
        // `treasuryBps` is a constructor immutable with no setter: Portal #1
        // charges its deployed value for the life of every token it launches, so
        // a 30% line is a SECOND PORTAL whichever number sits here. All the
        // ceiling decides is whether that second Portal is a redeploy of
        // already-audited code or a source change plus a fresh audit. `0` stays
        // illegal for the same reason it always was - a protocol share of nothing
        // is never what was meant, and it costs one redeploy to correct before
        // anything is permanent.
        //
        // 🔴 WHAT IT DOES COST, STATED RATHER THAN BURIED: A WIDER GUARD CATCHES
        // FEWER TYPOS. `[1, 1000]` would have stopped a deploy that meant 1000
        // and typed 3000; `[1, 3000]` will not, and 3000 is exactly the shape a
        // fat finger produces. THE MITIGATION IS NOT A TIGHTER BOUND - it is the
        // deploy script asserting the EXACT intended value rather than the range,
        // which `DEPLOY_V4.md` now requires of it. A range check cannot
        // distinguish an intended 3000 from a mistyped one; only a script that
        // was told which number was meant can.
        if (treasuryBps_ == 0 || treasuryBps_ > 3_000) revert InvalidConfig();

        // ZERO IS REJECTED, and that is a different rule from the line above.
        // Zero would mean "no dev buy may ever succeed", which is a launch
        // feature switched off by a number that looks like a bound. A deployment
        // that wants no dev buy says so by not sending value; one that wants no
        // CAP passes BPS. There is no value that should silently brick it.
        if (devBuyMaxBps_ == 0 || devBuyMaxBps_ > ArgusConstants.BPS) revert InvalidConfig();

        // The address set is ONE deployment, not three plausible addresses. A
        // StateView pointed at a different PoolManager would make the salt loop's
        // predicate answer about the wrong chain-state and would never once look
        // wrong.
        if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();

        // 🔴 F-3'S PIN IS GONE, AND THAT IS THE WHOLE POINT OF THIS CONTRACT.
        // Portal #5 pinned `quoteAsset_ != ArgusUnits.USDC` here because a
        // miswiring was perfectly silent - the pool opens at exactly the same
        // tick under any quote, since {ArgusV4Curve-tickForFdv} is a function
        // of `supply` and the FDV alone. This contract does not remove that
        // risk, it MOVES it from "an argument the deployer might get wrong
        // once" to "an approval made once per QUOTE, in the open, by
        // {admin}" - see the header. The
        // deployer still names one DEFAULT quote below; unlike Portal #5's
        // immutable, it is not the only one a launch may use.
        //
        // WHAT THE PIN'S COST ANALYSIS STILL HOLDS FOR: `lockerImpl` and
        // `splitterImpl` remain compiled and deployed against ONE quote's shape
        // - the splitter's native-`call{value}` payout that only a balance
        // `0x3600` mirrors survives correctly - and `startFdvUsdc6` is 6-decimal
        // arithmetic whatever the quote. `tokenImpl` no longer is: it is
        // {ArgusV4LaunchToken6}, which takes each launch's quote in `initialize`
        // and pays QUOTE-mode dividends in it. What the header names instead:
        // a launch under a quote OTHER than {defaultQuoteAsset} is fund-safe
        // only when `splitterImpl` is an {ArgusV4HookedSplitter6}, whose
        // payouts are ERC-20 transfers. Portal #5's splitter pays native and is
        // not. Nothing in this constructor tells the two apart, so the deploy
        // has to.
        //
        // AND THE SECOND MISWIRING THE PIN CANNOT SEE, KEPT: a `tokenImpl`
        // built against a DIFFERENT default quote.
        // `ArgusV4LaunchToken6.defaultQuoteAsset` is an immutable on the
        // IMPLEMENTATION, so it is readable here before any clone exists. Both
        // sides must name the same asset. NOT `quoteAsset()`, which is the
        // per-clone launch quote and reads zero on the implementation, so a
        // check against it would refuse every deploy.
        if (IArgusV4LaunchToken7View(tokenImpl_).defaultQuoteAsset() != defaultQuoteAsset_) {
            revert InvalidConfig();
        }

        // #7. THE REGISTRY, AND THE SPLITTER BOUND TO IT. The twelfth argument,
        // appended after `admin_` for the reason `admin_` was appended: after
        // the typed run it cannot be transposed with a bare address, and a
        // call with eleven arguments does not compile. It must have code and
        // convert INTO this Portal's default quote, and `splitterImpl` must
        // name the same registry and the same default, or a launch could pay
        // its holders in one asset while its splitter queued for another.
        if (address(registry_).code.length == 0 || registry_.usdc() != defaultQuoteAsset_) revert InvalidConfig();
        _assertSplitterBinding(
            splitterImpl_, address(registry_), defaultQuoteAsset_, address(poolManager_), address(stateView_)
        );
        registry = registry_;

        // A DYNAMIC FEE IS REFUSED AT CONSTRUCTION EVEN THOUGH A HOOKED POOL MAY
        // LEGALLY CARRY ONE. This is the line where the hookless Portal asserts
        // the opposite constraint for the opposite reason, and keeping it means a
        // redeployment at `0x800000` cannot reach a launch.
        if (POOL_FEE & 0x800000 != 0) revert InvalidConfig();
        if (MIN_USABLE_TICK % TICK_SPACING != 0 || MAX_USABLE_TICK % TICK_SPACING != 0) {
            revert InvalidConfig();
        }
        // The published floor must be the pool's real fee. `POOL_FEE` is in
        // hundredths of a bip; checked rather than eyeballed, so the two numbers
        // cannot drift.
        if (POOL_FEE / 100 != TOTAL_FEE_FLOOR_BPS) revert InvalidConfig();

        poolManager = poolManager_;
        positionManager = positionManager_;
        stateView = stateView_;
        tokenImpl = tokenImpl_;
        lockerImpl = lockerImpl_;
        splitterImpl = splitterImpl_;
        defaultQuoteAsset = defaultQuoteAsset_;
        treasury = treasury_;
        treasuryBps = treasuryBps_;
        devBuyMaxBps = devBuyMaxBps_;
        admin = admin_;
        timelockDelay = INITIAL_TIMELOCK_DELAY;

        // THE DEFAULT QUOTE IS APPROVED HERE, WITHOUT AN ADMIN CALL. It is
        // what `tokenImpl` was cross-checked against above, so it must pass G1
        // or this Portal does not exist; and it is logged like any other
        // approval, so the approved set can be rebuilt from events alone.
        _assertQuoteShape(defaultQuoteAsset_);
        quoteApproved[defaultQuoteAsset_] = true;
        emit QuoteApproved(defaultQuoteAsset_);

        // 🔴 THE HOOK'S CREATION CODE LEAVES THIS CONTRACT'S RUNTIME HERE.
        //
        // `type(ArgusV4TaxHook).creationCode` is referenced in this CONSTRUCTOR
        // and nowhere else, so the 6,078-byte literal lives in the Portal's INIT
        // code and never in its runtime. What the runtime keeps is one address
        // and one length.
        //
        // NOTHING ABOUT THE PRODUCED HOOK MOVES. {_hookInitCode} still returns
        // `creationCode ++ abi.encode(the same nine arguments in the same order)`,
        // so `hookInitCodeHash`, `predictHook` and the CREATE2 in {_deployHook}
        // all answer exactly what they answered before. That is asserted by
        // equality in `test/PortalHookBlobIdentity.t.sol` rather than argued.
        //
        // 🔴 AND THE THREE LINES BELOW ARE WHY THIS CANNOT GO WRONG QUIETLY. A
        // store that is truncated, over-long, or mis-prefixed reads back as
        // plausible bytes; a launch built on it CREATE2s a hook nobody mined and
        // fails - or does not fail - at the first launch, months later, for a
        // creator. Both halves are checked HERE, in the transaction that creates
        // the Portal, and a Portal that cannot prove them does not come into
        // existence.
        bytes memory hookCode = type(ArgusV4TaxHook).creationCode;
        address store_ = _deployHookStore(hookCode);
        _assertHookStore(store_, hookCode);

        hookStore = store_;
        hookCodeLength = hookCode.length;
    }

    /// @dev The two deploy-time guards, in one place because there are now TWO
    ///      callers and there must not be two copies.
    ///
    ///      🔴 EXTRACTED, NOT WEAKENED, AND THE EXTRACTION IS THE ONLY REASON
    ///      {queueHookCode} IS DEFENSIBLE AT ALL. Both comparisons are against
    ///      `hookCode` - the caller's bytes. From the constructor that argument
    ///      is `type(ArgusV4TaxHook).creationCode`, a compile-time literal, and
    ///      the pair proves "this store holds THE AUDITED HOOK". From
    ///      {queueHookCode} the argument is calldata, and the same pair proves
    ///      only "this store holds THE BYTES THE ADMIN JUST SUBMITTED". That is a
    ///      genuinely weaker statement and the header says so in those words; it
    ///      is not weaker by accident and it is not hidden behind a shared
    ///      function name.
    ///
    ///      WHAT SURVIVES INTACT ACROSS BOTH CALLERS is guard (2). The round trip
    ///      through the PRODUCTION reader catches a truncated, over-long or
    ///      mis-offset store independently of who authored the bytes, so it is
    ///      worth exactly as much on the runtime path as it is on the deploy
    ///      path.
    ///
    ///      A COPY WOULD HAVE BEEN THE DEFECT. The whole argument for guard (2)
    ///      is that it runs through the same {_readHookCode} the launch path
    ///      uses - "a second copy that happened to agree would prove nothing
    ///      about the one that ships", in {_readHookCode}'s own words. A second
    ///      copy of the GUARD is the same mistake one level up.
    function _assertHookStore(address store_, bytes memory hookCode) private view {
        // (1) THE BYTES THAT WERE WRITTEN. Whole-content equality, so the prefix
        //     byte, the length and every byte between them are all covered by one
        //     comparison rather than by three assertions that could each be right
        //     about the wrong thing.
        if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode))) {
            revert HookStoreMalformed();
        }

        // (2) THE BYTES THE PRODUCTION READER RETURNS, through the same private
        //     function {_hookInitCode} calls - same offset, same length, same
        //     EXTCODECOPY. This is the round trip, and it is the assertion an
        //     auditor can check by equality: what this Portal will splice at
        //     launch time IS the creation code it was handed.
        if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode)) {
            revert HookStoreUnreadable();
        }
    }

    /// @dev Deploy the store: a contract whose runtime is `0x00 || hookCode`.
    ///
    ///      THE LEADING `STOP` IS LOAD-BEARING. Without it, a CALL to the store
    ///      would begin executing the hook's CONSTRUCTOR in the store's own
    ///      context. With it the store halts immediately and returns nothing, so
    ///      the only useful thing anyone can do with the address is EXTCODECOPY
    ///      it - which is what this Portal does, from offset 1.
    ///
    ///      THE INIT CODE IS TEN BYTES AND EVERY ONE IS ACCOUNTED FOR:
    ///
    ///        61 LLLL   PUSH2 <runtime length>     [len]
    ///        80        DUP1                       [len, len]
    ///        60 0A     PUSH1 10                   [len, len, 10]
    ///        3D        RETURNDATASIZE -> 0        [len, len, 10, 0]
    ///        39        CODECOPY(dest=0, ofs=10, len)   -> memory[0..len]
    ///        3D        RETURNDATASIZE -> 0        [len, 0]
    ///        F3        RETURN(ofs=0, len)
    ///
    ///      `RETURNDATASIZE` rather than `PUSH1 0` for the two zeroes: no call has
    ///      been made, so it is zero by definition, and it is one byte and two gas
    ///      cheaper. Offset 10 is where this stub ends and the payload begins.
    ///
    ///      🔴 THE `PUSH2` BOUND IS CHECKED RATHER THAN ASSUMED. A creation code
    ///      above 65,535 bytes would have its length silently truncated by the
    ///      `uint16` cast and the store would return a fraction of it. It is
    ///      worth one comparison to make that impossible rather than merely
    ///      implausible.
    ///
    ///      🔴 AND THE BINDING LIMIT IS EIP-170 ON THE **STORE**, NOT EIP-170 ON
    ///      THE HOOK. An earlier version of this paragraph said the truncation
    ///      "cannot happen with a hook that has to fit EIP-170 itself" (audit
    ///      F-6). EIP-170 caps the hook's RUNTIME - 5,175 bytes today - while
    ///      what this store must HOLD is the hook's CREATION code, 6,078, which
    ///      is larger and is not the quantity EIP-170 bounds. The bound that
    ///      actually binds is EIP-170 on the store itself, **24,576**, and this
    ///      constructor never checks it: a store above that fails inside `create`,
    ///      which returns zero and surfaces as {HookStoreDeployFailed} - the same
    ///      error, from the line below, for a different reason. Both bounds are
    ///      far away, and by how much is asserted rather than described in
    ///      `PortalHookStoreGuards.test_S3`: 6,079 against 24,576 is a factor of
    ///      4.04, and the assertion is written as a ratio so it moves when the
    ///      margin does.
    ///
    ///      NO OTHER DEPLOYER EXISTS. There is no `ArgusV4HookStore.sol` for
    ///      someone to deploy separately and mis-wire; the only address this
    ///      Portal will ever read is the one its own constructor created, and the
    ///      constructor proved its contents before recording it.
    function _deployHookStore(bytes memory hookCode) private returns (address store) {
        uint256 runtimeLen = hookCode.length + 1;
        if (runtimeLen > 0xFFFF) revert HookStoreDeployFailed();

        // casting to `uint16` is safe because the check above refuses anything
        // above 0xFFFF, which is the only reason that check exists.
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes2 lenBE = bytes2(uint16(runtimeLen));

        bytes memory initCode = abi.encodePacked(hex"61", lenBE, hex"80600A3D393DF3", hex"00", hookCode);

        assembly ("memory-safe") {
            store := create(0, add(initCode, 0x20), mload(initCode))
        }
        if (store == address(0)) revert HookStoreDeployFailed();
    }

    /// @dev Copy the hook's creation code out of the store.
    ///
    ///      TAKES ITS INPUTS AS ARGUMENTS RATHER THAN READING THE IMMUTABLES, for
    ///      one reason: Solidity forbids reading an immutable during construction,
    ///      and the constructor's round-trip check has to run through THIS
    ///      function and not a copy of it. A second copy that happened to agree
    ///      would prove nothing about the one that ships.
    ///
    ///      Offset 1 skips the STOP prefix. `new bytes(n)` zero-fills, so a store
    ///      shorter than `n` yields zero padding rather than dirty memory - which
    ///      the constructor turns into {HookStoreUnreadable} and which no launch
    ///      can ever meet.
    function _readHookCode(address store, uint256 n) private view returns (bytes memory code) {
        code = new bytes(n);
        assembly ("memory-safe") {
            extcodecopy(store, add(code, 0x20), 1, n)
        }
    }

    // ------------------------------------------------------------- authority --
    //
    // 🔴 READ THE HEADER'S "WHAT THE ADMIN CAN AND CANNOT DO" BEFORE THIS BLOCK.
    // Everything here decides what a FUTURE launch is BUILT FROM. None of it
    // reaches a launch that has already returned, none of it moves value, and
    // none of it can pause or upgrade anything.

    /// @dev {admin} and nobody else.
    ///
    ///      NOT `nonReentrant`, ON PURPOSE AND MEASURABLY. `unlockCallback` is
    ///      reachable only while OpenZeppelin's guard flag is set, and `launch`
    ///      is the only function that sets it - that is the property
    ///      `HookedPortalUnlockSurface` exists to hold. Five new state-changing
    ///      entry points arrived with this change and NOT ONE of them may carry
    ///      the modifier, so the property is asserted directly, per function,
    ///      by recording storage writes rather than inferred from a count of
    ///      signatures. See `test_HP2b` and its control.
    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    // ------------------------------------------------------ quote admission --
    //
    // SPEC_PORTAL6_ADMISSION.md §0, the ruling. The header says why approval
    // is per TOKEN.

    /// @notice Let launches name `quote`, from this transaction on.
    ///
    /// @dev INSTANT, by the owner's ruling: no queue and no eta. G1 RUNS HERE,
    ///      so a token with no code or an impossible `decimals()` is refused
    ///      before any launch can name it, and again at every launch, because
    ///      an approval judges a token at one moment.
    function approveQuote(address quote) external onlyAdmin {
        if (quoteApproved[quote]) revert QuoteAlreadyApproved();
        _assertQuoteShape(quote);
        quoteApproved[quote] = true;
        emit QuoteApproved(quote);
    }

    /// @notice Stop every FUTURE launch naming `quote`. Instant.
    ///
    /// @dev This exists for a quote that has just acquired a pause or a
    ///      blacklist: every hour it stays approved is an hour a creator can
    ///      open a market that will not sell. Launches that already use
    ///      `quote` are untouched: nothing a launch deploys reads this
    ///      contract again (the header's bound).
    ///
    ///      🔴 {defaultQuoteAsset} IS REFUSED. `tokenImpl`, `lockerImpl` and
    ///      `splitterImpl` were built for it, so revoking it would halt every
    ///      launch the deployment was made for. That is a pause, and this
    ///      admin cannot pause. If the default ever turns against the line,
    ///      the remedy is a new Portal, as it is for `tokenImpl`.
    function revokeQuote(address quote) external onlyAdmin {
        if (quote == defaultQuoteAsset) revert DefaultQuoteNotRevocable();
        if (!quoteApproved[quote]) revert QuoteNotApproved();
        quoteApproved[quote] = false;
        emit QuoteRevoked(quote);
    }

    /// @notice The key `pointerEta` is stored under for one `(kind, value)` pair.
    ///
    /// @dev PUBLIC FOR THE SAME REASON {hookCreate2Salt} IS: the mapping is keyed
    ///      by an opaque hash, and a watcher who has to reconstruct the preimage
    ///      off chain is a watcher who can get it wrong and read zero - which
    ///      reads exactly like "nothing is queued". The chain answers it.
    ///
    ///      `abi.encode`, never `encodePacked`: both arguments are fixed-width
    ///      here so there is no ambiguity today, but a packed key over a tuple is
    ///      a collision waiting for the day a field is added.
    function pointerOp(Pointer kind, address value) public pure returns (bytes32) {
        return keccak256(abi.encode(kind, value));
    }

    /// @notice Queue a change to {Pointer-LOCKER_IMPL} or {Pointer-SPLITTER_IMPL}.
    /// @return eta The timestamp at which {executePointer} will accept it.
    ///
    /// @dev REFUSES {Pointer-HOOK_STORE}. The hook blob has one queue path and it
    ///      is {queueHookCode}, which DEPLOYS the store from submitted bytes and
    ///      runs both deploy-time guards against them. A `queuePointer` that
    ///      accepted a hook store would let the admin name an address nothing
    ///      ever checked, which is strictly worse than the honest weakening the
    ///      header describes. See {HookCodeMustBeSubmitted}.
    ///
    ///      THE CANDIDATE IS VALIDATED HERE AND AGAIN AT EXECUTE. Here so a
    ///      typo costs one reverted transaction instead of a full delay; there
    ///      because `PointerUnchanged` is the one condition that can become true
    ///      between the two.
    function queuePointer(Pointer kind, address value) external onlyAdmin returns (uint64 eta) {
        if (kind == Pointer.HOOK_STORE) revert HookCodeMustBeSubmitted();
        _assertCandidate(kind, value);
        return _queue(kind, value);
    }

    /// @notice Submit hook creation code, deploy a store for it, and queue that
    ///         store as the hook blob every FUTURE launch is built from.
    /// @return store The store this Portal deployed for the submitted bytes.
    /// @return eta The timestamp at which {executePointer} will accept it.
    ///
    /// @dev 🔴 THIS IS THE ONE PLACE THE DESIGN DOES NOT CARRY ITS OWN PROOF, AND
    ///      IT SAYS SO RATHER THAN LOOKING LIKE THE CONSTRUCTOR.
    ///
    ///      The constructor compares the store against
    ///      `type(ArgusV4TaxHook).creationCode`, a compile-time literal, so its
    ///      guards prove "these bytes are the audited hook". There is no on-chain
    ///      copy of the audited hook for a runtime setter to compare against, so
    ///      {HookStoreMalformed} degrades to "these bytes are the ones the admin
    ///      just submitted". {HookStoreUnreadable} does NOT degrade - the round
    ///      trip through the production reader catches a truncated or mis-offset
    ///      store whoever wrote it.
    ///
    ///      WHAT IS LEFT IS THE DELAY AND AN OFF-CHAIN HASH. {HookCodeStored}
    ///      carries `keccak256(hookCode)`, which is the quantity
    ///      `test/HookCreationCodePin.t.sol` pins and `DEPLOYED.md` records before
    ///      each broadcast, so a reviewer can compare a submission against the
    ///      reviewed hook before the delay elapses. For the other two pointers the
    ///      delay makes a malicious change VISIBLE; for this one it is the only
    ///      thing that makes it visible at all.
    ///
    ///      DEPLOYS ON EVERY CALL, and an abandoned store is left on chain. It is
    ///      inert - its runtime begins with STOP, so a call to it halts and
    ///      returns nothing, and it is reachable only by EXTCODECOPY. Reusing a
    ///      store by address would mean accepting an address rather than bytes,
    ///      which is the thing {queuePointer} refuses.
    function queueHookCode(bytes calldata hookCode) external onlyAdmin returns (address store, uint64 eta) {
        // A TYPO SCREEN, NOT THE BOUND (audit F-3; `90bba5a` on Portal #5's
        // source). Refused: a zero-length blob, and any blob whose FIRST BYTE
        // IS `STOP` - which includes `hex"00"`, the one-byte blob the audit
        // measured installing. Init code that begins with STOP halts before it
        // can return anything, so it ALWAYS deploys an empty runtime; that much
        // is decidable from the bytes. What bytes produce in general is not
        // decidable without running them, and this hook refuses to run anywhere
        // but a mined address, so the BOUND is the post-deploy code check in
        // {_deployHook} ({HookHasNoCode}). This line only stops the obvious case
        // a timelock earlier.
        if (hookCode.length == 0 || hookCode[0] == bytes1(0)) revert InvalidConfig();

        store = _deployHookStore(hookCode);
        _assertHookStore(store, hookCode);
        emit HookCodeStored(store, hookCode.length, keccak256(hookCode));

        _assertCandidate(Pointer.HOOK_STORE, store);
        eta = _queue(Pointer.HOOK_STORE, store);
    }

    /// @notice Withdraw a queued change without executing it.
    /// @dev Takes the same `(kind, value)` the queue was made with rather than an
    ///      opaque key, so the log a canceller produces is readable beside the
    ///      log the queuer produced.
    function cancelPointer(Pointer kind, address value) external onlyAdmin {
        bytes32 op = pointerOp(kind, value);
        if (pointerEta[op] == 0) revert NotQueued();
        delete pointerEta[op];
        emit PointerCancelled(kind, value);
    }

    /// @notice Install a change whose delay has elapsed.
    ///
    /// @dev ADMIN-ONLY RATHER THAN PERMISSIONLESS. A permissionless execute is
    ///      the usual shape and it is the wrong one here: it would let anybody
    ///      choose the BLOCK a pointer moves in, and the block a `splitterImpl`
    ///      moves in is the block every pre-mined hook salt stops working. The
    ///      admin already chose the change; it should also choose the moment.
    ///
    ///      THE ENTRY IS DELETED BEFORE ANYTHING IS WRITTEN, so a change is
    ///      one-shot: a second call gets {NotQueued} rather than re-emitting
    ///      {PointerChanged} over an unchanged value.
    function executePointer(Pointer kind, address value) external onlyAdmin {
        bytes32 op = pointerOp(kind, value);
        uint64 eta = pointerEta[op];
        if (eta == 0) revert NotQueued();
        if (block.timestamp < eta) revert TimelockNotElapsed(eta);
        delete pointerEta[op];

        // 🔴 RE-VALIDATED HERE, AND THE ARGUMENT FOR NOT DOING SO WAS REFUTED
        // BY MEASUREMENT. An earlier draft removed this call and argued the
        // guard was unreachable. Audit finding A-1 built the reachable path and
        // it passes: `test_POC1_codelessLockerImplInstalledThroughAValidQueue`.
        //
        // THE SENTENCE THAT WAS WRONG NAMED THE WRONG TRANSACTION. It read
        // "SELFDESTRUCT deletes code only in the transaction that created the
        // account, and no candidate here is created in the transaction that
        // EXECUTES it". True and irrelevant. EIP-6780 requires create and
        // destroy to share a transaction; it says nothing about the execute
        // transaction. So: create the candidate, queue it, and destroy it all
        // inside the QUEUEING transaction. `queuePointer` sees code and passes.
        // The account is deleted when that transaction ends. One delay later
        // `executePointer` installs an address with `code.length == 0`, because
        // it had stopped looking.
        //
        // With the real 2-of-3 that is one `execTransaction` with
        // `operation = DELEGATECALL` into a deploy helper: the helper runs in
        // the Safe's context, so the CREATE is the Safe's and the call to
        // `queuePointer` carries `msg.sender == Safe`. Ordinary MultiSend. Three
        // separate Safe transactions would NOT work, because EIP-6780 needs one.
        //
        // THE HARM IF IT LANDS IS F-5 EXACTLY, this repository's own measured
        // result: a Portal with a codeless `lockerImpl` launches GREEN with the
        // entire locked supply permanently unreachable, because an EIP-1167
        // clone of a codeless implementation initialises successfully and
        // `extcodesize` on the clone cannot see it.
        //
        // Admin-only, so a footgun rather than an exploit. It is guarded anyway:
        // the cost is tens of runtime bytes against 3,977 of margin, and the
        // thing it prevents is unrecoverable.
        //
        // 🔴 ONE LEG OF THE OLD ARGUMENT DID HOLD, and it is kept because it
        // explains why this is cheap rather than redundant. `PointerUnchanged`
        // genuinely cannot become true between queue and execute: `pointerEta`
        // is keyed by `keccak256(kind, value)`, `_writePointer` is the only
        // writer of the three pointers and is reached only from here, through a
        // queue entry it deletes first. The build was right about the condition
        // it thought was hard and wrong about the one it treated as obvious.
        //
        // WHAT ALSO PROTECTS THE ORDER is the `delete` above: the entry is
        // consumed before anything is written, so a change is one-shot and a
        // second call gets {NotQueued}.
        _assertCandidate(kind, value);

        address previous = _writePointer(kind, value);
        emit PointerChanged(kind, previous, value);
    }

    /// @notice The raise waiting for its own delay, and when it lands. Both
    ///         zero when nothing is pending.
    function pendingTimelockDelay() external view returns (uint32 delay, uint64 eta) {
        return (pendingDelay, pendingDelayEta);
    }

    /// @notice Queue a raise of the timelock. It can never be lowered.
    /// @return eta The timestamp at which {executeTimelockDelay} will accept it.
    ///
    /// @dev 🔴 QUEUED, BEHIND THE CURRENT DELAY. Portal #5's carryover
    ///      (REMEDIATE_PORTAL_SETTABLE_POINTERS.md §2.1; the shape is
    ///      `c8095fb`'s, without `queuedCount`). The one-call raise was the
    ///      only admin action that was instant and irreversible, and it floors
    ///      every later remediation: a compromised key raises to thirty days,
    ///      the owners rotate the Safe, and every corrective change waits a
    ///      month with no way back down. A longer delay is safe against a
    ///      hostile POINTER and unsafe against a hostile RAISE, so the raise
    ///      now gives the same notice a pointer change does.
    ///
    ///      OVERWRITING IS THE WAY BACK DOWN. One pending slot, not a queue: a
    ///      second call replaces the value and restarts the clock, and
    ///      {cancelTimelockDelay} removes it outright.
    ///
    ///      A RAISE STILL DOES NOT MOVE AN IN-FLIGHT POINTER ETA: each is fixed at
    ///      queue time and published in its log. Lowering does not exist at all.
    function queueTimelockDelay(uint32 newDelay) external onlyAdmin returns (uint64 eta) {
        uint32 previous = timelockDelay;
        if (newDelay <= previous) revert DelayNotRaised();
        if (newDelay > MAX_TIMELOCK_DELAY) revert DelayAboveCeiling();

        // `uint64` is safe for the same reason it is in {_queue}.
        // forge-lint: disable-next-line(unsafe-typecast)
        eta = uint64(block.timestamp + previous);
        pendingDelay = newDelay;
        pendingDelayEta = eta;
        emit TimelockDelayQueued(previous, newDelay, eta);
    }

    /// @notice Install a queued raise whose delay has elapsed.
    /// @dev TAKES THE VALUE IT EXPECTS, so an admin racing its own overwrite
    ///      gets {DelayNotRaised} rather than a surprise. The ratchet is not
    ///      re-checked: this is the only writer of {timelockDelay} and there is
    ///      one pending slot, so `newDelay > timelockDelay` still holds.
    function executeTimelockDelay(uint32 expected) external onlyAdmin {
        uint64 eta = pendingDelayEta;
        if (eta == 0) revert NotQueued();
        if (block.timestamp < eta) revert TimelockNotElapsed(eta);
        uint32 newDelay = pendingDelay;
        if (newDelay != expected) revert DelayNotRaised();

        delete pendingDelay;
        delete pendingDelayEta;

        uint32 previous = timelockDelay;
        timelockDelay = newDelay;
        emit TimelockDelayRaised(previous, newDelay);
    }

    /// @notice Withdraw a queued raise without installing it.
    function cancelTimelockDelay() external onlyAdmin {
        uint32 pending = pendingDelay;
        if (pendingDelayEta == 0) revert NotQueued();
        delete pendingDelay;
        delete pendingDelayEta;
        emit TimelockDelayCancelled(pending);
    }

    function _queue(Pointer kind, address value) private returns (uint64 eta) {
        // `uint64` is safe: `block.timestamp` and `timelockDelay` are both
        // bounded far below 2**64 - the delay by `uint32` and by
        // {MAX_TIMELOCK_DELAY} above it.
        // forge-lint: disable-next-line(unsafe-typecast)
        eta = uint64(block.timestamp + timelockDelay);
        pointerEta[pointerOp(kind, value)] = eta;
        emit PointerQueued(kind, value, eta);
    }

    /// @dev Everything this contract can check about a candidate before it
    ///      installs it. It is not much, and the header says which of the two
    ///      pointers' ABIs go unchecked and why.
    function _assertCandidate(Pointer kind, address value) private view {
        if (value == address(0)) revert ArgusErrors.ZeroAddress();

        // 🔴 F-5, THE SAME RULE THE CONSTRUCTOR APPLIES TO THESE TWO
        // IMPLEMENTATIONS AND FOR THE SAME MEASURED REASON. OpenZeppelin's own
        // warning, quoted at that check: a clone of a codeless implementation
        // INITIALIZES SUCCESSFULLY and does nothing. A Portal with a codeless
        // `lockerImpl` was measured to launch GREEN with the entire locked supply
        // permanently unreachable. `extcodesize` on the CLONE cannot see it -
        // an EIP-1167 proxy has 45 bytes of its own whatever it points at.
        //
        // FOR A HOOK STORE THE BOUND IS TWO, NOT ONE. One byte is the STOP prefix
        // alone, i.e. the zero-length blob {queueHookCode} already refuses;
        // requiring two here is the same refusal restated where the install
        // happens, so a future second queue path cannot reintroduce it.
        if (value.code.length < (kind == Pointer.HOOK_STORE ? 2 : 1)) revert InvalidConfig();

        // #7. A splitter candidate must be bound to THIS Portal's registry and
        // default, and its converter to this Portal's default, PoolManager and
        // StateView, as the constructor required of the first one. Checked at
        // queue and at execute, like everything here.
        if (kind == Pointer.SPLITTER_IMPL) {
            _assertSplitterBinding(
                value, address(registry), defaultQuoteAsset, address(poolManager), address(stateView)
            );
        }

        if (value == _currentPointer(kind)) revert PointerUnchanged();
    }

    /// @dev `splitter` answers {IArgusV4Splitter7Binding} with exactly this
    ///      registry and default, and the converter it names answers
    ///      {IArgusUsdcConverterBinding} with this Portal's default, PoolManager
    ///      and StateView (review A, L-1). Takes all five as arguments because
    ///      the constructor calls it before any immutable can be read. Every
    ///      read goes through {_addressAt}, so a candidate without the getters -
    ///      Portal #6's splitter, say - a converter with no code, or a getter
    ///      that reverts is refused under this contract's own error.
    function _assertSplitterBinding(address splitter, address registry_, address default_, address pm, address sv)
        private
        view
    {
        address c = _addressAt(splitter, IArgusV4Splitter7Binding.converter.selector);
        if (
            _addressAt(splitter, IArgusV4Splitter7Binding.registry.selector) != registry_
                || _addressAt(splitter, IArgusV4Splitter7Binding.defaultQuoteAsset.selector) != default_
                || _addressAt(c, IArgusUsdcConverterBinding.usdc.selector) != default_
                || _addressAt(c, IArgusUsdcConverterBinding.poolManager.selector) != pm
                || _addressAt(c, IArgusUsdcConverterBinding.stateView.selector) != sv
        ) revert SplitterRegistryMismatch();
    }

    /// @dev One address-returning getter, answered or refused. A target with no
    ///      code answers nothing, so the length check is also the code check.
    function _addressAt(address target, bytes4 selector) private view returns (address) {
        (bool ok, bytes memory ret) = target.staticcall(abi.encodeWithSelector(selector));
        if (!ok || ret.length != 32) revert SplitterRegistryMismatch();
        return abi.decode(ret, (address));
    }

    /// @dev G1, the one quote check the ruling kept: the token exists, and its
    ///      `decimals()` answers with at most 18, so any scaling to 18
    ///      decimals multiplies rather than truncates. A lying `decimals()` is
    ///      out of scope (SPEC_PORTAL6.md §1.3). `try`, so a token with no
    ///      `decimals()` is refused under this contract's own error.
    function _assertQuoteShape(address quote) private view {
        if (quote.code.length == 0) revert QuoteShape();
        try IERC20Metadata(quote).decimals() returns (uint8 d) {
            if (d > 18) revert QuoteShape();
        } catch {
            revert QuoteShape();
        }
    }

    function _currentPointer(Pointer kind) private view returns (address) {
        if (kind == Pointer.LOCKER_IMPL) return lockerImpl;
        if (kind == Pointer.SPLITTER_IMPL) return splitterImpl;
        return hookStore;
    }

    /// @dev The only writer of the three pointers, and the only place
    ///      `hookCodeLength` is derived after construction.
    ///
    ///      THE LENGTH IS NOT STORED IN THE QUEUE, IT IS RE-READ FROM THE STORE.
    ///      A store's runtime is fixed at the moment it is created and cannot be
    ///      changed by anyone afterwards, so `store.code.length - 1` at execute
    ///      time is the same number `queueHookCode` proved against the submitted
    ///      bytes. Carrying the length through the queue as a second field would
    ///      be a second source for one fact - which is the class of defect the
    ///      hook store's own two guards exist to catch.
    function _writePointer(Pointer kind, address value) private returns (address previous) {
        if (kind == Pointer.LOCKER_IMPL) {
            previous = lockerImpl;
            lockerImpl = value;
        } else if (kind == Pointer.SPLITTER_IMPL) {
            previous = splitterImpl;
            splitterImpl = value;
        } else {
            previous = hookStore;
            hookStore = value;
            hookCodeLength = value.code.length - 1;
        }
    }

    // --------------------------------------------------------------- launch --

    struct Built {
        address token;
        address locker;
        address hook;
        address splitter;
        address quoteAsset;
        /// @dev #7. What a QUOTE-mode tracker pays: `quoteAsset`, or USDC.
        address payoutAsset;
        V4PoolKey key;
        bytes32 poolId;
        uint256 supply;
        uint256 positionId;
        uint128 liquidity;
        int24 tickStart;
        int24 tickBond;
        int24 tickLower;
        int24 tickUpper;
        bool tokenIsToken0;
        uint256 tokenUsed;
        string logoURI;
    }

    /// @notice Launch a hooked token, its pool, its curve, its permanent lock and
    ///         its permanent tax.
    ///
    /// @param salt     caller entropy for the TOKEN address. {predictToken} says
    ///                 which address it produces.
    /// @param hookSalt caller entropy for the HOOK address, MINED OFF CHAIN so
    ///                 that `keccak256(abi.encode(msg.sender, hookSalt))` used as
    ///                 a CREATE2 salt lands on the exact 14-bit target.
    ///                 {predictSplitter} and {hookInitCodeHash} are the two reads
    ///                 a miner needs. See H-1.
    function launch(
        V4HookedLaunchParams7 calldata p,
        V4TokenMeta calldata meta,
        bytes32 salt,
        bytes32 hookSalt
    ) external nonReentrant returns (address token) {
        // `bondFdvUsdc6 <= startFdvUsdc6` is the v3 line's check verbatim
        // (`ArgusPortal.sol:386`): a milestone at or below the opening price is
        // met at block one and is not a milestone. It is NOT sufficient on its
        // own - see the tick ordering assertion in `_openPool`, which catches
        // the pair this admits and the tick grid then collapses.
        if (p.totalSupply == 0 || p.startFdvUsdc6 == 0 || p.bondFdvUsdc6 <= p.startFdvUsdc6) {
            revert InvalidConfig();
        }
        // The bound is `int128`, not `uint128`: v4 carries the amounts a mint
        // moves in a `BalanceDelta`, which is two `int128`s. `ArgusV4Portal`'s
        // note records that the first version of this line was wrong by a factor
        // of two and that a positive control caught it.
        if (p.totalSupply > uint256(uint128(type(int128).max))) revert SupplyTooLarge();

        // ZERO IS LEGAL. See {TOTAL_FEE_FLOOR_BPS}.
        if (p.buyTaxBps > MAX_TAX_BPS || p.sellTaxBps > MAX_TAX_BPS) revert TaxTooHigh();
        // Refused here as well as in the hook, so the launch dies before any
        // clone is deployed rather than inside a CREATE2 whose revert data is
        // a bare `HookDeployFailed()`.
        if (p.buyTaxBps == 0 && p.sellTaxBps == 0) revert ZeroTaxNotAllowed();
        if (
            uint256(p.creatorBps) + p.burnBps + p.dividendBps + p.liquidityBps != ArgusConstants.BPS
        ) revert InvalidAllocation();

        // 🔴 THE ADMISSION DECISION, SPEC_PORTAL6_ADMISSION.md §0. The quote
        // must be approved - by the constructor for {defaultQuoteAsset}, by
        // {approveQuote} for anything else - whoever is calling. G1
        // runs again because the approval judged the token at one moment and
        // this is a later block.
        if (!quoteApproved[p.quoteAsset]) revert QuoteNotApproved();
        _assertQuoteShape(p.quoteAsset);

        Built memory b;
        b.supply = p.totalSupply;
        b.logoURI = meta.imageURI;
        b.quoteAsset = p.quoteAsset;
        b.payoutAsset = _payoutAssetFor(p);

        // THE FLOOR, taken before anything is spent and excluding the creator's
        // own money. Read BEFORE the dev-buy pull, so this Portal's own
        // pre-existing balance of THIS quote (expected zero - see the header's
        // "never holds quote" note) is what the launch must end holding at
        // least as much of.
        //
        // A FLOOR, NEVER AN EQUALITY. The v3 line learned this the hard way: an
        // `assert(balance == 0)` was made permanently false by a one-wei
        // SELFDESTRUCT, bricking an immutable pad with no receive, no withdraw
        // and no rescue. The ERC-20 form has no such donation path, but the
        // shape is kept for the same reason: a floor survives a stranger
        // pre-funding the Portal, an equality does not.
        uint256 quoteFloor = IERC20(b.quoteAsset).balanceOf(address(this));

        _deployParts(b, p, salt, hookSalt);
        _openPool(b, p);
        _mintCurve(b);
        _verifyPosition(b);

        ArgusV4HookedLocker(b.locker).bindPosition(b.positionId, b.token);

        // 🔴 AND THE SPLITTER LEARNS THE RANGE IT WILL SIZE THE LIQUIDITY BUCKET
        // AGAINST. A second one-shot call rather than a field on
        // {SplitterConfig}, because the splitter is initialized in
        // `_deployParts` - BEFORE `_openPool` computes a tick at all. The order
        // is forced: the token must be told to exempt the splitter, and the token
        // has to exist before the pool can be priced. {bindPosition} above is a
        // second one-shot call for exactly the same reason.
        //
        // The ticks passed are the ones `_mintCurve` actually minted against and
        // `_verifyPosition` has just re-read off the PositionManager, so this is
        // not a third independent copy of the range.
        ArgusV4HookedSplitter(payable(b.splitter)).bindRange(b.tickLower, b.tickUpper);

        // 🔴 AND THE HOOK LEARNS THE MILESTONE IT WILL LATCH. Third one-shot bind
        // of the launch and the last, for the same reason as the other two: the
        // hook is deployed in `_deployParts`, BEFORE `_openPool` has a tick to
        // give it. Before this call `bondBound` is false and the hook's latch is
        // inert, so the only window in which a swap could cross unrecorded is
        // inside this transaction, between `initialize` and here - and this
        // transaction is the only thing that can trade in it.
        ArgusV4TaxHook(b.hook).bindBond(b.tickBond);

        // AFTER `bindRange`, NOT MERELY AFTER `bindPosition`, AND THE
        // DIFFERENCE IS THE HOOK. On the frozen Portal the dev buy sits
        // immediately after the position is bound, because nothing downstream of
        // the swap exists. Here the pool carries a hook, so the opening buy
        // fires {ArgusV4TaxHook-afterSwap}, which takes the creator's tax and
        // sends it STRAIGHT TO THE SPLITTER inside the swap frame. Running the
        // buy before `bindRange` would land a real fee in a splitter that has
        // not yet been told the range it sizes its liquidity bucket against.
        //
        // It still cannot precede {_mintCurve} - until the mint lands the pool
        // has no liquidity to trade against - and it must precede {_record},
        // which is what publishes the launch.
        if (p.devBuyQuote != 0) {
            ArgusV4DevBuyERC20.devBuy(
                b.token, b.hook, b.supply, poolManager, devBuyMaxBps, b.quoteAsset, p.devBuyQuote
            );
        }

        // CHECK 3 OF 3. The launch must end holding at least what it started
        // with. Reached after the refund, so the creator's own fallback has
        // already run and cannot be the thing that breaks it.
        if (IERC20(b.quoteAsset).balanceOf(address(this)) < quoteFloor) revert QuoteConsumed();

        _record(b, p);
        _emitCreated(b, p, meta);

        return b.token;
    }

    /// @dev Five contracts in the order H-2 forces.
    function _deployParts(
        Built memory b,
        V4HookedLaunchParams7 calldata p,
        bytes32 salt,
        bytes32 hookSalt
    ) private {
        // 🔴 F-4, THE OTHER HALF. A REPEATED SALT NOW SAYS SO IN THIS CONTRACT'S
        // OWN WORDS. Measured before this line existed: a second launch on the
        // same `(creator, salt)` reverted with OpenZeppelin's
        // `Errors.FailedDeployment` - a bare library error, from inside
        // `cloneDeterministic`, on a contract that declares eighteen named errors
        // and whose {LaunchGriefed} was reachable by nobody. The address is
        // deterministic and readable, so the condition is checked where it can be
        // named, before anything is deployed.
        if (predictSplitter(msg.sender, salt).code.length != 0) revert LaunchGriefed();

        // 1. SPLITTER, deterministic, salted off the TOKEN salt. See H-2.
        b.splitter = Clones.cloneDeterministic(splitterImpl, _splitterSalt(msg.sender, salt));

        // 2. HOOK, at the caller's mined address, naming the splitter.
        bytes memory hookInit = _hookInitCode(b.splitter, p.buyTaxBps, p.sellTaxBps, b.quoteAsset);
        b.hook = _deployHook(hookInit, hookSalt);

        // 3. LOCKER.
        b.locker = Clones.clone(lockerImpl);
        ArgusV4HookedLocker(b.locker)
            .initialize(IV4PositionManager(address(positionManager)), b.hook, b.splitter, b.quoteAsset);

        // 4. TOKEN.
        (address predicted, bytes32 tokenSalt) = _grindSalt(msg.sender, salt, b.hook, b.quoteAsset);
        b.token = Clones.cloneDeterministic(tokenImpl, tokenSalt);
        assert(b.token == predicted);

        _initToken(b, p);

        // 🔴 F-1. AND THE LAUNCH IS REFUSED IF IT SELLS A DIVIDEND NOTHING CAN
        // PAY. THE TRAP WAS INHERITED FROM THE FROZEN LINE AND THIS CONTRACT IS
        // ALLOWED TO CLOSE IT.
        //
        // {ArgusV4LaunchToken6} reads the reward mode with
        // `try launchConfig.configFor(owner_)`, and this Portal calls its
        // nine-argument seam with `owner_ = msg.sender`. A creator who has
        // not made a PRIOR transaction to `ArgusV4LaunchConfig` therefore launches
        // under `RewardMode.NONE` with no tracker - silently, exactly as
        // `DEPLOY_V4.md` section 8.1 documents for the hookless line.
        //
        // On THIS line that is larger, because this Portal also sells the creator
        // a `dividendBps`. Without this check a launch at
        // `[creator 40%, burn 20%, dividend 30%, liquidity 10%]` succeeds, the
        // dividend bucket reaches nobody, and {FeeConfigured} - the permanent,
        // never-amended fee configuration every indexer and front end reads -
        // advertises "30% to holders" forever.
        //
        // The information is in THIS transaction: the token was initialized one
        // call ago and its tracker was cloned inside that call. The frozen Portal
        // could not see it because it holds no reference to the registry; neither
        // does this one, and it does not need one - it asks the token.
        //
        // 🔴 IT REVERTS RATHER THAN FOLDING, AND THAT IS THE POINT. The splitter
        // folds this state into liquidity and discloses `NO_REWARD_TRACKER`, which
        // is honest accounting of a launch that should not have happened. Nothing
        // permanent has been created yet - the revert unwinds the clone, the hook,
        // the locker and the token - and the creator's remedy is the one
        // transaction to `ArgusV4LaunchConfig` they were always meant to make.
        //
        // SCOPE, STATED: this refuses "no tracker at all". It does NOT refuse a
        // tracker whose `payoutAsset` is neither pool currency, which the splitter
        // also folds; that state is unreachable through this Portal, because
        // {ArgusV4LaunchToken6} wires its tracker to THIS launch's quote (its
        // ninth `initialize` argument) or to itself, and reading it here would
        // be a second external call to close nothing. Portal #5's token wired it
        // to its implementation's quote instead, which a non-default launch
        // quote would have made reachable.
        //
        // 🔴 AND IT REVERTS UNDER ITS OWN SELECTOR. This used to be
        // {InvalidConfig}, which is the same four bytes the MIRROR guard below
        // returned and the same four bytes ELEVEN unrelated conditions return.
        // The two dividend guards need OPPOSITE fixes; a caller who cannot tell
        // them apart guesses, and a wrong guess costs most of a launch again -
        // about 72% of a successful one, measured by `test_V3`. See
        // {DividendWithoutRewardTracker} for the two remedies and for why that
        // is a ratio rather than a digit.
        if (
            p.dividendBps != 0
                && IArgusV4LaunchToken7View(b.token).rewardTracker() == address(0)
        ) revert DividendWithoutRewardTracker();

        // 🔴 F-11. AND THE MIRROR, WHICH THE FIRST REMEDIATION LEFT OPEN. A
        // LAUNCH THAT CLONES A TRACKER ITS OWN SPLITTER WILL NEVER FUND IS ALSO
        // REFUSED.
        //
        // The check above refuses `dividendBps != 0` against no tracker. The
        // reverse sailed through: `dividendBps == 0` against a token that DID
        // clone one. The two are not symmetric decorations - each is a launch
        // whose token and whose splitter disagree about whether this launch pays
        // holders, and only one of them was being caught.
        //
        // 🔴 WHAT THIS GUARD DOES AND DOES NOT CLAIM, STATED NARROWLY BECAUSE AN
        // EARLIER DRAFT OF THIS COMMENT OVERSTATED IT. It said the refused
        // launch clones a tracker "it has just guaranteed will never be funded".
        // THAT IS FALSE, and it was measured false on this fork.
        // {ArgusV4RewardTracker-deposit} and {ArgusV4RewardTracker-syncDeposit}
        // are both `external` with NO ACCESS CONTROL - anyone may fund any
        // tracker - and `DEPLOY_V4.md` section 8.2 names exactly those two calls
        // as THE funding model for this line. Measured by `test_V2`, which is
        // COMMITTED: a third party deposits 500 USDC into this shape's tracker
        // and a holder claims 449.999999 of it - their whole 90% share -
        // verified against the holder's balance rather than against the
        // tracker's own view.
        //
        // SO THE TRUE PREMISE IS NARROWER: `dividendBps == 0` means THE SPLITTER
        // will never fund it. The launch would then emit {FeeConfigured} - the
        // permanent, never-amended fee configuration every indexer and front end
        // reads - carrying a reward tracker beside a zero dividend, advertising a
        // holder-reward stream that this launch's own revenue path does not feed.
        // That is a CREATOR-FACING MISREPRESENTATION, not an impossibility, and
        // it is what earns the bytes.
        //
        // 🔴 AND IT IS A TRADE, SO IT IS NAMED AS ONE. A project that intends to
        // pay holders out of OFF-CHAIN revenue rather than out of the trade tax
        // is a coherent product and this guard refuses its natural shape. The
        // remedy costs almost nothing and is the second one named on
        // {RewardTrackerWithoutDividend}: allocate the tracker ONE basis point.
        // `test_F11c` proves 1 launches against the same tracker, and the
        // externally-funded model survives intact behind it.
        //
        // MEASURED REACHABLE THROUGH `launch()` AND NOTHING ELSE, before this
        // line existed. There is ONE reachability condition -
        // `configOf[creator].mode != NONE` at launch time, which is the only
        // thing {ArgusV4LaunchToken6-_wireRewards}, the sole writer of
        // `rewardTracker`, reads - and TWO POPULATIONS reach it, which is the
        // distinction a front end needs:
        //
        //   A. THE STALE CONFIG. `ArgusV4LaunchConfig` PERSISTS by design - its
        //      own header says so: "a creator who launches twice and changes
        //      nothing gets the same reward mode both times." So a creator who
        //      launched once at `QUOTE` or `IN_KIND` and launches again at
        //      `dividendBps == 0`, touching nothing in between, lands here.
        //   B. NO PRIOR LAUNCH AT ALL. `dividendBps` never reaches the token -
        //      the nine-argument seam has no slot for it, so
        //      {ArgusV4LaunchToken6-_wireRewards} clones off the registry mode
        //      ALONE. `setConfig(QUOTE)` or `setConfig(IN_KIND)` then a FIRST
        //      launch at `dividendBps == 0` reaches it too, both measured. The
        //      affected population is therefore NOT "repeat launchers".
        //
        // AND THE STATE IS NOT INERT, WHICH IS THE OTHER HALF OF WHAT EARNS THE
        // BYTES. A cloned tracker puts two gas-capped `setShare` calls into
        // {ArgusV4LaunchToken-_update}, so EVERY TRANSFER OF THE TOKEN PAYS FOR A
        // REWARD STREAM ITS OWN SPLITTER WILL NEVER FUND. Measured on this fork
        // by `AuditHookedPortalStrandedCostTest`, which is COMMITTED and can be
        // re-run - the probe that produced the previous figure was deleted and
        // exists in no commit, which is why that figure survived being wrong:
        //
        //   STANDALONE TRANSFER, the only shape a real transaction has
        //   (`test_V1a`, `vm.cool` before the meter):
        //       A SURCHARGE BETWEEN 29,519 AND 37,919 GAS, putting the transfer
        //       at 3.75x to 4.6x what the same token costs with no tracker,
        //       paid by every holder of the token forever. Two readings, on two
        //       toolchains: 37,703 / 8,184 under forge 1.5.1-stable (commit
        //       `b0a9dd9`), and 51,703 / 13,784 on the machine that first wrote
        //       this table, whose version is not recorded and is the reason the
        //       one below insists on naming it.
        //
        //   REPEAT TRANSFER, same two parties, inside ONE transaction
        //   (`test_V1b`, no cool - EVERY SLOT ALREADY DIRTY at 100 gas per
        //   `SSTORE`, a shape no standalone transaction is ever in):
        //       13,703 / 4,184, a 9,519-gas surcharge. This pair reproduces
        //       EXACTLY on both toolchains.
        //
        // 🔴 WHY THE COOLED FIGURE IS A BAND AND THE DIRTY ONE IS NOT, BECAUSE
        // A DIGIT CARVED IN HERE CAN NEVER BE CORRECTED. Every reading taken
        // WITHOUT `vm.cool` reproduces to the gas across both toolchains tried -
        // 9,519 above, and 35,419 from the non-fork
        // `RemediateFindings.test_F3a`, a third fixture again. Every reading
        // taken THROUGH `vm.cool` is 8,400 lower on this one, in both fixtures
        // and at every holder count and both pins. So the disagreement is the
        // cheatcode's, not the phenomenon's: `measure/stale-config-cost` at
        // commit `19190da`, an entirely different rig with no Portal in the
        // loop, records 37,919 and prints 29,519 when re-run under forge
        // 1.5.1-stable, which is the same pair of numbers `test_V1a` gives. TWO
        // INDEPENDENT FIXTURES AGREE TO THE GAS ON WHICHEVER TOOLCHAIN MEASURES
        // THEM, which is what makes the surcharge a property of
        // {ArgusV4LaunchToken-_update} - and is also why only the band is
        // stated, and why ANY FIGURE ADDED HERE LATER MUST NAME THE FORGE
        // VERSION THAT PRODUCED IT.
        //
        // 🔴 THE SECOND PAIR IS WHAT THIS COMMENT USED TO QUOTE, as
        // "13,702 against 4,184 - a 9,518-gas surcharge, 3.3x". It is reproduced
        // above to the gas, so the retracted figure is explained rather than
        // merely disputed: it was measured in the dirty-slot shape. It hid
        // because that table was INTERNALLY CONSISTENT - a correct measurement
        // of the wrong transaction shape, whose ratio (3.27x) sits in the same
        // neighbourhood as the true one (3.75x to 4.61x) even though the
        // absolutes collapse to a third. Nothing about a single column says
        // which shape produced it, which is why the fix is a committed
        // instrument that meters BOTH and not a better number. The real
        // surcharge is between THREE AND FOUR TIMES LARGER than the one this
        // guard used to argue from.
        //
        // ⚠️ FORK GAS, NOT LIVE GAS. `ArcNativeUsdcShim` is value-honest against
        // the real `0x3600` and diverges 2.67x on gas. The worst case for one
        // `setShare` leg - a recipient's first touch - reads 38,458 under forge
        // 1.5.1-stable and 41,258 on the machine above, so it is a THIRD of
        // {ArgusV4LaunchToken-SHARE_SYNC_GAS}'s 120,000 budget either way and
        // the cap is nowhere near binding.
        //
        // There is no setter for `rewardTracker` and no upgrade path on either
        // contract, so it is permanent from the moment {launch} returns.
        //
        // IT REVERTS RATHER THAN FOLDING, for the same reason the check above
        // does: nothing permanent exists yet, and the creator's remedy is one
        // transaction - either `setConfig(RewardMode.NONE)`, or one basis point
        // of dividend. See {RewardTrackerWithoutDividend}, which is its own
        // selector precisely so a front end can name which of the two to offer.
        if (
            p.dividendBps == 0
                && IArgusV4LaunchToken7View(b.token).rewardTracker() != address(0)
        ) revert RewardTrackerWithoutDividend();

        // 5. SPLITTER.initialize, LAST, because it reads the token's reward
        //    tracker and that tracker is cloned inside the call above.
        b.tokenIsToken0 = uint160(b.token) < uint160(b.quoteAsset);
        _initSplitter(b, p);

        emit PartsDeployed(b.token, b.locker, b.hook, b.splitter);
    }

    /// @dev Its own function purely for the stack, as {_initSplitter} is. The
    ///      ninth `initialize` argument, this launch's quote, put
    ///      {_deployParts} over the legacy code generator's limit
    ///      (`LValue.cpp:51`, "Stack too deep") while the call sat inline.
    function _initToken(Built memory b, V4HookedLaunchParams7 calldata p) private {
        // ALL THREE, and each is a genuine party to token transfers rather than
        // a spender. The locker is handed the token side of every LP-fee
        // harvest; the SPLITTER is handed the token side of every tax take,
        // straight out of the PoolManager, inside the swap; the HOOK is exempted
        // because it is named in the pool and an exemption that costs nothing is
        // cheaper than discovering later that it needed one. None of them may be
        // a reward shareholder - they hold value they are about to pay out or
        // burn.
        address[] memory extraExempt = new address[](3);
        extraExempt[0] = b.locker;
        extraExempt[1] = b.splitter;
        extraExempt[2] = b.hook;

        // #7: TEN ARGUMENTS. The ninth is still the pairing; the tenth is what
        // holders are paid in, decided by {_payoutAssetFor} before anything was
        // deployed.
        //
        // The two names are copied to memory first, and that is the stack: a
        // calldata string is two slots in the ABI encoder, and ten values with
        // two of them calldata put the encoder one slot over the legacy code
        // generator's limit (measured, `AsmCodeGen.cpp:67`). The bytes sent are
        // the same.
        string memory name_ = p.name;
        string memory symbol_ = p.symbol;
        IArgusV4LaunchToken7(b.token)
            .initialize(
                name_,
                symbol_,
                b.logoURI,
                p.totalSupply,
                address(this),
                msg.sender,
                address(this),
                extraExempt,
                b.quoteAsset,
                b.payoutAsset
            );
    }

    /// @dev #7. The payout asset, and the creator's `expectConvert` against it,
    ///      BEFORE anything is deployed, so a flip that lands between page load
    ///      and transaction costs a cheap revert rather than most of a launch.
    ///
    ///      {defaultQuoteAsset} is answered here without a call: a USDC launch
    ///      never reaches the registry. Any other quote asks `statusFor`, and a
    ///      registry that cannot answer reverts the launch (fail closed). The
    ///      splitter asks the same registry, bound by {SplitterRegistryMismatch},
    ///      in the same transaction, so the two answers cannot differ.
    ///
    ///      A QUOTE THAT CONVERTS MUST BE CONVERTIBLE NOW (review A, L-2): a
    ///      route naming it, on a tier with a cap, and a keeper. The splitter
    ///      refuses the same three (`NoRoute`, `TierDisabled`, `NoKeeper`), but
    ///      only after the token, hook, locker and splitter exist; asking here
    ///      turns that into a cheap revert. The splitter's checks stay, as the
    ///      backstop.
    function _payoutAssetFor(V4HookedLaunchParams7 calldata p) private view returns (address payout) {
        uint8 want = p.expectConvert;
        if (want > 2) revert ExpectConvertOutOfRange();
        address quote = p.quoteAsset;
        payout = quote;
        if (quote != defaultQuoteAsset) {
            (bool keep, QuoteRoute memory r, address k, uint32 cap) = registry.statusFor(quote);
            if (!keep) {
                if (r.venue == QuoteVenue.NONE || r.quote != quote || cap == 0 || k == address(0)) {
                    revert QuoteNotConvertible();
                }
                payout = defaultQuoteAsset;
            }
        }
        bool converted = payout != quote;
        if ((want == 1 && converted) || (want == 2 && !converted)) revert PayoutAssetChanged(payout);
    }

    /// @dev Its own function purely for the stack: five deployments and a
    ///      thirteen-field configuration do not fit in one frame on 0.8.24
    ///      without via-IR, which is not this branch's to turn on. See
    ///      {SplitterConfig}.
    function _initSplitter(Built memory b, V4HookedLaunchParams7 calldata p) private {
        ArgusV4HookedSplitter(payable(b.splitter))
            .initialize(
            SplitterConfig({
                token: b.token,
                hook: b.hook,
                locker: b.locker,
                poolManager: address(poolManager),
                stateView: address(stateView),
                quoteAsset: b.quoteAsset,
                treasury: treasury,
                creator: msg.sender,
                poolFee: POOL_FEE,
                tickSpacing: TICK_SPACING,
                quoteIsToken0: !b.tokenIsToken0,
                treasuryBps: treasuryBps,
                allocation: [p.creatorBps, p.burnBps, p.dividendBps, p.liquidityBps]
            })
        );
    }

    /// @dev CREATE2 the hook and prove the address carries the permission set.
    ///
    ///      TWO INDEPENDENT REFUSALS, deliberately. The hook's own constructor
    ///      checks its address and refuses to exist at a wrong one - so a bad
    ///      salt reverts inside the CREATE2 and `deployed` comes back zero. This
    ///      function then re-reads the mask off the DEPLOYED address anyway. They
    ///      fail differently: the constructor catches a wrong address, and the
    ///      check below would catch a hook implementation whose constructor no
    ///      longer performs it. On a line where the address IS the permission
    ///      set, the cheap redundancy is worth its gas once per launch.
    ///
    /// @dev Takes the PREBUILT init code rather than the four arguments that
    ///      produce it - `quote` pushed the old five-argument form over the
    ///      inline-assembly stack limit under legacy codegen (this branch does
    ///      not turn on `--via-ir`). The caller ({_deployParts}) already needs
    ///      {hookInitCodeHash} et al. built from the same pieces, so nothing
    ///      here loses information; it moves one `abi.encode` up a frame.
    function _deployHook(bytes memory initCode, bytes32 hookSalt) private returns (address hook) {
        bytes32 create2Salt = _hookCreate2Salt(msg.sender, hookSalt);

        assembly ("memory-safe") {
            hook := create2(0, add(initCode, 0x20), mload(initCode), create2Salt)
        }
        if (hook == address(0)) revert HookDeployFailed();

        // 🔴 THE HOOK MUST HAVE A PROGRAM IN IT, AND THIS IS THE ONLY PLACE THAT
        // CAN TELL. Audit finding B-3: the blob refusal at {queueHookCode}
        // bounds a LENGTH, and a length can never validate a program.
        // `queueHookCode(hex"00")` was accepted, because the store's runtime is
        // then `0x00 0x00`, length 2, which clears the floor. What that installs
        // is a single STOP, so every future launch CREATE2s one STOP byte
        // followed by the nine encoded arguments.
        //
        // A CREATE2 whose init code begins with STOP SUCCEEDS. It returns a
        // non-zero address with an empty runtime, so the address check above
        // passes and the mask check below passes, because the address is real
        // and was mined. The launch then dies three contracts later, when v4's
        // `Hooks` library fails to decode a selector from an account with no
        // code, with a revert that names none of this.
        //
        // So the refusal belongs here rather than at the queue: no floor on the
        // blob catches every malformed program, and this catches all of them at
        // once, including whatever the next one is. {queueHookCode} screens
        // only the decidable case, a blob that begins with STOP.
        //
        // UNDER ITS OWN NAME, as `90bba5a` put it on Portal #5's source.
        // {HookDeployFailed} means the CREATE2 itself failed - a reverting
        // constructor or an occupied address - and a creator reading it would
        // re-mine a salt. This one means the installed blob is not a program,
        // which only the admin can fix, and it carries the address.
        if (hook.code.length == 0) revert HookHasNoCode(hook);

        uint160 mask = uint160(hook) & ArgusV4HookFlags.ALL_MASK;
        if (mask != ArgusV4HookFlags.REQUIRED) revert HookSaltInvalid(hook, mask);
    }

    /// @dev Build the key, price it, and open the pool.
    function _openPool(Built memory b, V4HookedLaunchParams7 calldata p) private {
        (address c0, address c1) = b.tokenIsToken0 ? (b.token, b.quoteAsset) : (b.quoteAsset, b.token);
        b.key = V4PoolKey({
            currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: b.hook
        });
        b.poolId = keccak256(abi.encode(b.key));

        // The key this launch mints against is the one {poolIdFor} names, which
        // is what a front end and {_verifyPosition} both independently rebuild.
        if (b.poolId != poolIdFor(b.token, b.hook, b.quoteAsset)) revert InvalidConfig();

        int24 spacing = b.key.tickSpacing;
        b.tickStart = ArgusV4Curve.tickForFdv(b.tokenIsToken0, b.supply, p.startFdvUsdc6, spacing);
        // 🔴 THE START IS FULLY JUDGED BEFORE THE MILESTONE IS EVEN DERIVED, and
        // the order is load-bearing rather than stylistic. A launch priced at
        // the top of the usable range has NO legal milestone - anything above it
        // is outside v4's representable price domain - so deriving the bond tick
        // first would answer "your opening price is impossible" with
        // `PriceOutOfRange` raised on the BOND leg. Same refusal, wrong subject.
        // `AuditHookedPortalInputRefusalTest` pins which error each input gets.
        if (b.tickStart <= MIN_USABLE_TICK || b.tickStart >= MAX_USABLE_TICK) revert TickRangeInvalid();

        b.tickBond = ArgusV4Curve.tickForFdv(b.tokenIsToken0, b.supply, p.bondFdvUsdc6, spacing);

        // 🔴 ORDERING-AWARE, AND GETTING IT BACKWARDS MAKES {bond} SATISFIABLE
        // AT BLOCK ONE. `ArgusPortal` says it first and it is as true here: in a
        // normal pair buys push the tick UP and the milestone sits ABOVE the
        // start; in a reversed pair the same rise in dollars is a FALL in pool
        // terms and it sits below. Roughly two Arc pools in five sort the second
        // way, so this is a live branch rather than an edge case.
        //
        // AND IT IS REACHABLE FROM INPUT `launch` HAS ALREADY ACCEPTED. The FDVs
        // were checked strictly ordered above, but {ArgusV4Curve-tickForFdv}
        // snaps to `spacing`, and 200 ticks is about 2% - so two valuations
        // closer together than that land on the SAME tick and arrive here equal.
        // Equality is refused rather than tolerated: a milestone already met is
        // not a milestone.
        bool ordered = b.tokenIsToken0 ? b.tickBond > b.tickStart : b.tickBond < b.tickStart;
        if (!ordered) revert TickRangeInvalid();

        // NON-STRICT ON THE BOND TICK WHERE `tickStart` IS STRICT, and the
        // asymmetry is `ArgusPortal`'s, kept deliberately. `tickStart` is a
        // POSITION BOUND - the range runs from it to the usable extreme, and a
        // start ON the extreme is a degenerate range the position manager
        // refuses. `tickBond` bounds nothing: it is only ever compared against
        // slot0's tick, and a milestone sitting exactly on the last usable tick
        // is still a reachable milestone.
        if (b.tickBond < MIN_USABLE_TICK || b.tickBond > MAX_USABLE_TICK) revert TickRangeInvalid();

        // THE CURVE DOES NOT STOP AT THE BOND TICK. `bond` is a flag, so
        // liquidity has to keep existing above the milestone or the pool would
        // run out of tokens at the exact moment a launch succeeded.
        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);

        uint160 sqrtStart = TickMath.getSqrtRatioAtTick(b.tickStart);

        // 🔴 THIS CALL IS ALSO WHERE THE HOOK BINDS. `PoolManager.initialize`
        // invokes {ArgusV4TaxHook-beforeInitialize}, which asserts `sender` is
        // this Portal and records the `PoolId` one-shot. So a hook deployed by
        // any other route cannot be bound by anyone else, and this Portal cannot
        // open a second pool on the same hook - the second `initialize` reverts
        // `AlreadyBound()` from inside the hook.
        if (poolManager.initialize(b.key, sqrtStart) != b.tickStart) revert PoolMispriced();
    }

    /// @dev The single-sided curve: the whole supply, one range, zero quote
    ///      consumed, minted straight to the locker.
    function _mintCurve(Built memory b) private {
        uint160 sqrtLower = TickMath.getSqrtRatioAtTick(b.tickLower);
        uint160 sqrtUpper = TickMath.getSqrtRatioAtTick(b.tickUpper);
        b.liquidity =
            ArgusV4Curve.liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);
        if (b.liquidity == 0) revert SeedFailed();

        b.positionId = positionManager.nextTokenId();

        _armApprovals(b.token, b.supply);

        uint256 tokenBefore = IERC20(b.token).balanceOf(address(this));
        uint256 quoteBefore = IERC20(b.quoteAsset).balanceOf(address(this));

        {
            bytes memory actions = abi.encodePacked(ACTION_MINT_POSITION, ACTION_SETTLE_PAIR);
            bytes[] memory params = new bytes[](2);
            params[0] = abi.encode(
                b.key,
                b.tickLower,
                b.tickUpper,
                uint256(b.liquidity),
                b.tokenIsToken0 ? uint128(b.supply) : uint128(0),
                b.tokenIsToken0 ? uint128(0) : uint128(b.supply),
                // STRAIGHT TO THE LOCKER. The Portal never owns the NFT.
                b.locker,
                // 🔴 EMPTY HOOK DATA, AND IT REACHES THE HOOK ONLY IF THE HOOK
                // HAS A LIQUIDITY PERMISSION - WHICH IT DOES NOT (C-13). The mint
                // therefore does not call the hook at all; `HookedMintPathTest`
                // asserts the hook's `afterSwap` counter is still zero after a
                // launch, which is what distinguishes "not called" from "called
                // and did nothing".
                bytes("")
            );
            params[1] = abi.encode(b.key.currency0, b.key.currency1);

            positionManager.modifyLiquidities(abi.encode(actions, params), block.timestamp);
        }

        _disarmApprovals(b.token);

        b.tokenUsed = tokenBefore - IERC20(b.token).balanceOf(address(this));
        uint256 quoteUsed = quoteBefore - IERC20(b.quoteAsset).balanceOf(address(this));

        // NEVER AN ABSOLUTE BALANCE - on Arc the quote asset IS the native
        // balance, so `address(this).balance == 0` is an assertion any stranger
        // can break forever with one wei.
        if (quoteUsed != 0) revert NotSingleSided();
        if (b.tokenUsed > b.supply) revert SeedFailed();
        if (b.tokenUsed < b.supply - b.supply / 1000) revert SeedFailed();

        uint256 residue = b.supply - b.tokenUsed;
        if (residue != 0) IERC20(b.token).safeTransfer(ArgusConstants.DEAD, residue);

        // THE ANCHOR, and it is a SELF-CONSISTENCY check rather than an honesty
        // check - `ArgusV4Portal`'s note on this line maps exactly what it does
        // and does not close, and every word of it applies here unchanged.
        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();
    }

    /// @notice THE CHECK THE LOCKER CANNOT MAKE.
    ///
    /// @dev Every check is anchored on a fact that does NOT come from the mint
    ///      parameters - the token address, the deployed hook address, the
    ///      FDV-derived `tickStart` and the two usable bounds - because a check
    ///      of the minted position against the arguments used to mint it is
    ///      satisfied by any bug that corrupts both.
    function _verifyPosition(Built memory b) internal view {
        if (positionManager.ownerOf(b.positionId) != b.locker) revert PositionNotDelivered();

        (V4PoolKey memory got, uint256 info) = positionManager.getPoolAndPositionInfo(b.positionId);

        // The full five-field key, not the truncated 200-bit PoolId `info`
        // carries - and on this line the fifth field is the hook, so this is
        // also the check that the position really landed behind THIS launch's
        // hook rather than behind none or behind another.
        if (keccak256(abi.encode(got)) != poolIdFor(b.token, b.hook, b.quoteAsset)) revert PositionPoolMismatch();

        // Packing is `200 bits poolId | 24 tickUpper | 24 tickLower | 8 flags`.
        // forge-lint: disable-start(unsafe-typecast)
        int24 lo = int24(int256(info >> 8));
        int24 hi = int24(int256(info >> 32));
        // forge-lint: disable-end(unsafe-typecast)

        (int24 wantLo, int24 wantHi) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);
        if (lo != wantLo || hi != wantHi) revert PositionRangeMismatch();

        if (positionManager.getPositionLiquidity(b.positionId) != b.liquidity) {
            revert PositionLiquidityMismatch();
        }
    }

    function _record(Built memory b, V4HookedLaunchParams7 calldata p) private {
        launches[b.token] = Launch({
            creator: msg.sender,
            tickStart: b.tickStart,
            tokenIsToken0: b.tokenIsToken0,
            locker: b.locker,
            hook: b.hook,
            splitter: b.splitter,
            buyTaxBps: p.buyTaxBps,
            sellTaxBps: p.sellTaxBps,
            positionId: b.positionId,
            tickBond: b.tickBond,
            quoteAsset: b.quoteAsset
        });
        allTokens.push(b.token);

        emit CurveOpened(b.token, b.poolId, b.locker, b.positionId, b.liquidity, b.tickLower, b.tickUpper);
        emit FeeConfigured(
            b.token,
            b.hook,
            TOTAL_FEE_FLOOR_BPS,
            p.buyTaxBps,
            p.sellTaxBps,
            treasuryBps,
            p.creatorBps,
            p.burnBps,
            p.dividendBps,
            p.liquidityBps
        );
    }

    function _emitCreated(Built memory b, V4HookedLaunchParams7 calldata p, V4TokenMeta memory meta)
        private
    {
        emit TokenCreated(
            b.token,
            msg.sender,
            p.name,
            p.symbol,
            b.poolId,
            meta.imageURI,
            meta.website,
            meta.twitter,
            meta.telegram
        );
    }

    // -------------------------------------------------- the creator's buy --

    /// @dev The opening buy, executed inside the launch that opened the pool.
    ///
    ///      NOT `msg.value` HERE. `launch` is not payable - the dev buy is
    ///      `p.devBuyQuote` of `ref.quoteAsset`, `safeTransferFrom`'d by
    ///      {ArgusV4DevBuyERC20} in the SAME uniform path regardless of which
    ///      quote was admitted. For Arc's `0x3600` this moves the same
    ///      underlying balance a native `msg.value` would have; for anything
    ///      else it is an ordinary ERC-20 pull, and the pull IS the
    ///      fee-on-transfer probe (see that library's `FeeOnTransferQuote`).
    ///
    ///      NOTHING THE VENUE SAYS IS TAKEN ON TRUST. The Portal snapshots its
    ///      own balances, unlocks, and then reconciles the swap against the
    ///      chain: the quote it actually lost must equal what the callback said
    ///      it spent, and the tokens handed over are counted from a balance
    ///      delta rather than read off a delta struct.

    /// @dev v4's lock callback. This Portal is inside its own {launch} when this
    ///      runs, and nowhere else.
    ///
    ///      TWO INDEPENDENT CONDITIONS, and the first is complete on its own:
    ///      `unlock` calls back on ITS OWN CALLER, so a stranger who calls
    ///      `unlock` is called back at their address, not here. The guard flag is
    ///      ANDed anyway because that first argument is a claim about a contract
    ///      this repository did not write, and re-reading a slot already warm
    ///      costs nothing.
    ///
    ///      THE HOOK CROSSES THE FRAME, AND THE FROZEN PORTAL'S VERSION OF THIS
    ///      COMMENT DOES NOT CARRY OVER UNCHANGED. There, the whole `PoolKey` is
    ///      re-derived from the token because every field is a constant of the
    ///      contract. Here the hook address is MINED PER LAUNCH, so it cannot be
    ///      derived from anything and has to be carried. What is still derived
    ///      rather than trusted is everything else: the currency ORDERING, the
    ///      fee and the tick spacing all come from this contract's own
    ///      constants, so a payload cannot name a pool of a different shape.
    ///      And the payload is not reachable to begin with - it is built by
    ///      {_devBuy} in the same call frame and arrives only through a
    ///      `PoolManager.unlock` this contract itself made, behind both guards
    ///      above.
    ///
    ///      NOT `nonReentrant`. It is reached from inside a `nonReentrant`
    ///      function, so the modifier would revert every dev buy. The guard is
    ///      READ here, not taken.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {
            revert UnexpectedCallback();
        }
        // The quote rides `data` - built by {ArgusV4DevBuyERC20-devBuy} in the
        // same call frame - rather than being read off a Portal immutable,
        // because under a per-launch quote there is no single immutable to
        // read. See that library's `unlockBody`.
        return ArgusV4DevBuyERC20.unlockBody(data, poolManager, stateView);
    }

    /// @dev The price the opening buy may walk to and no further, from the
    ///      pool's OWN opening tick rather than from the tick this Portal
    ///      intended.
    ///
    ///      READ LIVE, and that is the point. The launch is still in flight and
    ///      nothing has traded, so the tick here IS the opening tick - but it is
    ///      the one the venue actually holds, which after the spacing alignment
    ///      is not always the one the FDV maths returned.
    ///
    ///      CLAMPED, because `getSqrtRatioAtTick` reverts outside the domain and
    ///      a launch near the edge of it would otherwise fail for a reason that
    ///      has nothing to do with the creator.

    // ------------------------------------------------------------ approvals --

    function _armApprovals(address token, uint256 supply) private {
        IERC20(token).forceApprove(PERMIT2, supply);
        // forge-lint: disable-next-line(unsafe-typecast)
        IPermit2(PERMIT2).approve(token, address(positionManager), uint160(supply), type(uint48).max);
    }

    function _disarmApprovals(address token) private {
        IPermit2(PERMIT2).approve(token, address(positionManager), 0, 0);
        IERC20(token).forceApprove(PERMIT2, 0);
    }

    // ---------------------------------------------- the three miner-facing views --

    /// @notice The exact init code hash a caller must mine `hookSalt` against.
    ///
    /// @dev THE THREE READS A FRONT END NEEDS, AND THEY ARE VIEWS SO THE MINER
    ///      NEVER RECONSTRUCTS THEM. A miner that rebuilt this init code itself
    ///      would be mining against its own copy of the hook's constructor
    ///      arguments, and would produce a salt this Portal rejects for a reason
    ///      no error message could explain. Ask the contract instead:
    ///
    ///        splitter = predictSplitter(creator, salt)
    ///        hash     = hookInitCodeHash(splitter, taxBps)
    ///        find `hookSalt` such that CREATE2(this, hookCreate2Salt(creator,
    ///          hookSalt), hash) has low 14 bits == 0x2044
    ///
    ///      Mean 16,384 tries; Q2.1 measured 2,795-41,508 over n = 8, and the
    ///      mining itself is 8ms of keccak.
    function hookInitCodeHash(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps, address quote)
        public
        view
        returns (bytes32)
    {
        return keccak256(_hookInitCode(splitter_, buyTaxBps, sellTaxBps, quote));
    }

    /// @notice The CREATE2 salt this Portal will actually use.
    /// @dev `msg.sender` is mixed in here rather than at the miner. See H-1.
    function hookCreate2Salt(address creator, bytes32 hookSalt) public pure returns (bytes32) {
        return _hookCreate2Salt(creator, hookSalt);
    }

    /// @notice The splitter address a launch by `creator` with token salt `salt`
    ///         will produce. Independent of `hookSalt` - see H-2.
    function predictSplitter(address creator, bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(splitterImpl, _splitterSalt(creator, salt), address(this));
    }

    /// @notice The hook address a launch will produce for these four inputs.
    /// @dev The whole miner-facing chain in one call, so a front end can verify
    ///      a candidate salt against THIS contract rather than against its own
    ///      reconstruction of the CREATE2 preimage.
    function predictHook(
        address creator,
        bytes32 salt,
        bytes32 hookSalt,
        uint16 buyTaxBps,
        uint16 sellTaxBps,
        address quote
    )
        external
        view
        returns (address hook, uint160 mask, bool valid)
    {
        bytes32 h = hookInitCodeHash(predictSplitter(creator, salt), buyTaxBps, sellTaxBps, quote);
        hook = _create2Address(h, _hookCreate2Salt(creator, hookSalt));
        mask = uint160(hook) & ArgusV4HookFlags.ALL_MASK;
        valid = mask == ArgusV4HookFlags.REQUIRED;
    }

    // ---------------------------------------------------------------- views --

    /// @notice The address {launch} would produce for this caller, salt, hook
    ///         and admitted quote.
    /// @dev The grind's pool predicate depends on both the hook AND the quote
    ///      (via {poolIdFor}), so unlike `ArgusV4Portal.predictToken` this one
    ///      needs both. A front end calls {predictHook} first.
    function predictToken(address creator, bytes32 salt, address hook, address quote)
        external
        view
        returns (address token)
    {
        (token,) = _grindSalt(creator, salt, hook, quote);
    }

    /// @notice The `PoolId` a launch of `token` behind `hook`, quoted in
    ///         `quote`, uses.
    /// @dev NOT a pure function of the token, which is one of two places this
    ///      diverges from `ArgusV4Portal.poolIdFor`: the hook is the key's
    ///      fifth field and the quote is per-launch, so both have to be
    ///      arguments. That is also why {Launch} stores both, where the
    ///      hookless line stores neither.
    function poolIdFor(address token, address hook, address quote) public pure returns (bytes32) {
        (address c0, address c1) =
            uint160(token) < uint160(quote) ? (token, quote) : (quote, token);
        return keccak256(
            abi.encode(
                V4PoolKey({
                    currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: hook
                })
            )
        );
    }

    /// @notice The total a trader pays on a launched token, in bps.
    /// @dev {TOTAL_FEE_FLOOR_BPS} plus the tax. Published so the ceiling is a
    ///      number the chain answers rather than a claim in a document.
    function totalFeeBpsOf(address token) external view returns (uint256 onBuy, uint256 onSell) {
        Launch storage l = launches[token];
        return (
            uint256(TOTAL_FEE_FLOOR_BPS) + l.buyTaxBps,
            uint256(TOTAL_FEE_FLOOR_BPS) + l.sellTaxBps
        );
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function getTokens(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = allTokens.length;
        if (offset >= n) return new address[](0);
        uint256 end = offset + limit;
        if (end > n) end = n;
        page = new address[](end - offset);
        for (uint256 i; i < page.length; ++i) {
            page[i] = allTokens[offset + i];
        }
    }

    // ------------------------------------------------------------- internal --

    /// @dev 🔴 `internal virtual` FOR ONE REASON: SO {HookSaltInvalid} CAN BE
    ///      SHOWN TO FIRE. F-6. With the shipped hook that refusal has n = 0 -
    ///      the hook's own constructor asserts its address first, so a wrong salt
    ///      reverts inside the CREATE2 and the caller sees {HookDeployFailed}.
    ///      The mask re-read below it is kept deliberately, to catch a hook whose
    ///      constructor no longer performs its own check, and a refusal nothing
    ///      can reach is a claim about behaviour rather than behaviour. Overriding
    ///      this one function with the init code of a hook that does NOT check
    ///      itself is the only way to reach it, and `HookedPortalUncheckedHook`
    ///      in the test tree does exactly that.
    ///
    ///      COSTS NOTHING IN PRODUCTION: nothing overrides it here, so the call is
    ///      still resolved at compile time. Measured at +0 runtime bytes.
    ///
    ///      🔴 THE BLOB IS NO LONGER A LITERAL IN THIS FUNCTION AND THE OVERRIDE
    ///      IS UNAFFECTED. This used to read `type(ArgusV4TaxHook).creationCode`
    ///      inline, which put 6,078 bytes into the Portal's runtime and into the
    ///      runtime of every contract that inherits it. It now EXTCODECOPYs the
    ///      same bytes out of the store the constructor built and proved. The
    ///      signature, the mutability and the `virtual` are untouched, so the four
    ///      `internal pure override`s in `test/utils/ArgusV4HookedPortalHarness.sol`
    ///      - including the one that exists solely so {HookSaltInvalid} can be
    ///      shown to fire - still compile and still mean the same thing. That is
    ///      asserted, not assumed: `AuditHookedPortalMiningTest` still reaches
    ///      {HookSaltInvalid} through {ArgusV4HookedPortalUncheckedHookHarness}.
    ///
    ///      THE RETURNED BYTES ARE BYTE-IDENTICAL to what the literal produced.
    ///      Proven twice over: once in the constructor, by round-tripping the
    ///      store through {_readHookCode} against `type(ArgusV4TaxHook)
    ///      .creationCode` before either immutable is written, and once in
    ///      `test/PortalHookBlobIdentity.t.sol`, which rebuilds the preimage from
    ///      the compiler's own copy and requires {hookInitCodeHash} to equal it.
    ///      NO HOOK ADDRESS MOVES.
    ///
    ///      COST: one EXTCODECOPY and one memory allocation per call, i.e. once
    ///      per launch. Measured in `EXTRACTION_REPORT.md` §5.
    ///
    /// @dev THE NINE-ARGUMENT `abi.encode` IS SPLIT IN TWO, AND THE SPLIT
    ///      PRODUCES IDENTICAL BYTES - every value here is a STATIC type
    ///      (`address`/`uint16`/`uint24`), so `abi.encode(a,...,i)` is exactly
    ///      `abi.encodePacked(abi.encode(a,...,e), abi.encode(f,...,i))`: no
    ///      dynamic type reorders anything. `quote` moving from a free
    ///      immutable read to a real function parameter (SPEC_PORTAL6_ADMISSION.md's
    ///      per-launch quote) added one genuinely live stack value at this
    ///      exact site and that was enough to trip the legacy-codegen limit;
    ///      splitting the encode is the same fix `_initSplitter` already
    ///      demonstrates for this class of problem.
    function _hookInitCode(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps, address quote)
        internal
        view
        virtual
        returns (bytes memory)
    {
        bytes memory head = abi.encode(address(poolManager), address(this), splitter_, treasury, quote);
        bytes memory tail = abi.encode(POOL_FEE, TICK_SPACING, buyTaxBps, sellTaxBps);
        return abi.encodePacked(_readHookCode(hookStore, hookCodeLength), head, tail);
    }

    function _hookCreate2Salt(address creator, bytes32 hookSalt) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, hookSalt));
    }

    function _splitterSalt(address creator, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, salt, SPLITTER_SALT_DOMAIN));
    }

    function _create2Address(bytes32 initCodeHash, bytes32 salt) private view returns (address) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))));
    }

    /// @dev 🔴 F-4. THERE IS NO LOOP HERE ANY MORE, AND THERE NEVER WAS ONE IN
    ///      EFFECT. It iterated up to `MAX_SALT_TRIES = 64` and reverted
    ///      {LaunchGriefed} on exhaustion, and on the launch path it could not
    ///      reach `tries == 1`: the only way candidate 0 is occupied is a previous
    ///      launch on the same `(creator, salt)`, and that launch cloned the
    ///      SPLITTER at `_splitterSalt(creator, salt)` first, in the same atomic
    ///      transaction, so the repeat dies at step 1 of {_deployParts} long
    ///      before the grind is reached. Candidates 1..63 are therefore addresses
    ///      only a keccak collision could occupy, and {LaunchGriefed} named a
    ///      condition no caller could ever see.
    ///
    ///      🔴 AND THE LOOP WAS NOT MERELY INERT, IT MADE THE VIEW LIE. Measured:
    ///      after a launch, {predictToken} on the same salt skipped to candidate 1
    ///      and returned an address, while no launch could ever produce it. A
    ///      front end asking "what will my token's address be?" was answered with
    ///      an address, for a launch that would revert. It now refuses, with the
    ///      contract's own named error, and the view and {launch} agree again.
    ///
    ///      Both predicates are KEPT as refusals. H-3 records why the second is
    ///      worth having although it cannot fail as shipped; what changed is that
    ///      neither is a `continue` any more.
    function _grindSalt(address creator, bytes32 userSalt, address hook, address quote)
        private
        view
        returns (address predicted, bytes32 salt)
    {
        salt = keccak256(abi.encode(creator, userSalt));
        predicted = Clones.predictDeterministicAddress(tokenImpl, salt, address(this));
        if (predicted.code.length != 0) revert LaunchGriefed();
        (uint160 sqrtPriceX96,,,) = stateView.getSlot0(poolIdFor(predicted, hook, quote));
        if (sqrtPriceX96 != 0) revert LaunchGriefed();
    }

    // ---------------------------------------------------------- curve maths --
    //
    // 🔴 COPIED VERBATIM FROM `ArgusV4Portal`, WHICH IS FROZEN. See H-4: these
    // are `internal`/`private` there, extracting them would mean editing an
    // audited contract with an open deploy PR, and the duplication is held
    // honest by `HookedMathParityTest` driving both bodies over the same inputs
    // rather than by anyone promising not to let them drift.
    /// Moved to {ArgusV4Curve-sqrtPriceX96FromFdv} for EIP-170. See that
    /// library's header.

    /// @dev A FORWARDER, NOT A BODY, and the difference is what keeps
    ///      `HookedMathParityTest` honest. The arithmetic moved to
    ///      {ArgusV4Curve-alignToSpacing} together with the tick derivation that
    ///      was its only production caller, so the launch path no longer reaches
    ///      this function at all - and an `internal` nothing calls is stripped
    ///      from the deployed runtime by the optimiser. Had the body been left
    ///      here, the parity fuzz would have gone on comparing the frozen
    ///      Portal against code that is not in this Portal, which is a green
    ///      test about nothing.
    ///
    ///      Kept rather than deleted because `ArgusV4HookedPortalCurveHarness`
    ///      exposes it, and through it the parity fuzz now measures the library
    ///      the launch actually delegatecalls. Costs the Portal zero bytes: it
    ///      is `internal`, no production path calls it, and the only build in
    ///      which it survives is the harness that does.
    function _alignToSpacing(int24 tick, int24 spacing) internal pure returns (int24) {
        return ArgusV4Curve.alignToSpacing(tick, spacing);
    }

    // NO `receive()`, deliberately, for `ArgusV4Portal`'s reason verbatim: this
    // contract is never payable and never holds quote.
}
