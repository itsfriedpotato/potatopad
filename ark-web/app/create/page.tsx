"use client";

import Link from "next/link";
import {useRouter} from "next/navigation";

import {track, usdBucket} from "@/components/Analytics";
import {useCallback, useEffect, useId, useMemo, useRef, useState} from "react";
import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  decodeEventLog,
  getAddress,
  formatUnits,
  isAddress,
  parseAbi,
  parseUnits,
  toHex,
  type Address,
  type Hex,
} from "viem";

import {ARC, ARGUS_LAUNCH_PORTAL, arc, formatUsd, toNative18, toUsdc6} from "@/lib/arc";
import {
  curveReserves,
  formatSupplyShare,
  formatTokenCount,
  previewDevBuy,
} from "@/lib/devBuy";
import {recordShape, structWordsAbi} from "@/lib/portals";
import {
  PORTAL7_LAUNCH_ERRORS,
  PORTAL7_LAUNCH_SIGNATURES,
  expectConvertFor,
  payoutNote,
  portal7LaunchBatch,
  portal7LaunchParams,
  portal7ProbeAbi,
  quoteRouteRegistryAbi,
  type ExpectConvert,
} from "@/lib/portal7";
import {
  QUOTED_LAUNCH_ERRORS,
  QUOTED_LAUNCH_SIGNATURES,
  approvalShortfall,
  atomicSupportOn,
  batchOutcome,
  devBuyPath,
  isRejection,
  quoteTokenAbi,
  quotedLaunchBatch,
  quotedLaunchParams,
  type AtomicSupport,
  type DevBuyPath,
  type ReceiptLog,
} from "@/lib/quotedLaunch";

import {ensureArc, publicClient, walletClient, walletPublicClient} from "@/lib/swap";
import {FUNDING_ROUTES, fundingQuote, quoteUnitsForUsdc} from "@/lib/quoteFunding";
import {LaunchAssetPicker} from "@/components/LaunchAssetPicker";
import {INITIAL_LAUNCH_ASSETS, assetAmount, isUsdcAsset, launchAssetAbi, launchValuations, sameAsset, type LaunchAsset} from "@/lib/launchAssets";
import {useWallet} from "@/lib/wallet";

/* ------------------------------------------------------------------ *
 * The Portal
 * ------------------------------------------------------------------ */

/// `ARGUS_LAUNCH_PORTAL` comes from `lib/arc.ts`, and it is deliberately NOT the
/// list of Portals the rest of the site reads. This screen sends a transaction,
/// and a transaction goes to exactly one address: launching must never iterate,
/// and it must never be the first element of a list that some other caller could
/// reorder or filter for its own reasons - the transaction would still build,
/// still succeed, and land in the wrong pad. Reading iterates; launching does
/// not; the two are separate exports so they cannot be confused here.

/// Every custom error a launch can revert with, on either Portal. Shared by
/// `portalAbi` and `quotedPortalAbi` below, and the note on the first says why
/// they are not decoration.
const LAUNCH_ERRORS = [
  // ArgusPortal
  "error InvalidConfig()",
  "error TickRangeInvalid()",
  "error PriceOutOfRange()",
  "error PoolMispriced()",
  "error LaunchGriefed()",
  "error NotSingleSided()",
  "error SeedFailed()",
  "error DevBuyFailed()",
  "error DevBuyExceedsCap()",
  // The hook, the splitter and the registry. A launch CREATE2s a hook and
  // clones a splitter, so any of them can be the one that rejects, and without
  // these viem shows a bare selector for the two failures a creator can
  // actually cause: an unmined salt and an unconfigured reward mode.
  "error HookSaltInvalid(address produced, uint160 mask)",
  "error HookDeployFailed()",
  "error HookAddressNotValid(address self)",
  "error HookPermissionsRejected(uint160 mask)",
  "error InvalidAllocation()",
  "error DividendWithoutRewardTracker()",
  "error RewardTrackerWithoutDividend()",
  "error InvalidTreasuryShare()",
  "error QuoteConsumed()",
  "error RefundFailed()",
  "error SupplyTooLarge()",
  "error PoolShapeRejected()",
  // ArgusTaxToken / ArkTaxProcessor / ArgusDividendTracker, via initialize
  "error TaxTooHigh()",
  "error ZeroTaxNotAllowed()",
  "error ZeroTaxNotAllowed()",
  "error AllocationMustSumTo10000()",
  "error CreatorWalletRequired()",
  "error ZeroAddress()",
  "error AlreadyInitialized()",
  "error FeeTooHigh()",
] as const;

/// The launch surface, plus the two immutables this screen quotes to the
/// creator, plus every custom error a launch can revert with.
///
/// Written as `struct` declarations rather than one flattened tuple string
/// BECAUSE field order is the whole risk here. `launch` takes two structs and a
/// nested third; a tuple written inline is a comma-separated list that nothing
/// checks against `ArgusTypes.sol`, and swapping two adjacent `uint16` fields
/// there would encode a 10% burn as a 10% creator cut and revert nowhere. In
/// this form each struct sits next to its Solidity original and drift is
/// visible by reading down the line. Mirrors, in order:
///
///   TokenMeta    ArgusPortal.sol, `struct TokenMeta`
///   TaxConfig    types/ArgusTypes.sol, `struct TaxConfig`
///   LaunchParams ArgusPortal.sol, `struct LaunchParams`
///   launch()     ArgusPortal.sol, `function launch`
///
/// Cited by DECLARATION, not by line. These four references were written as
/// line ranges and were stale inside a day, because the same change that adds
/// a field to `TokenMeta` also moves every line under it - so the numbers rot
/// exactly when the mirror most needs re-reading, which is the one job this
/// list has.
///
/// The errors are not decoration. viem can only name a custom revert whose
/// selector is in the ABI it was given; without these a bad tax split comes
/// back as an unreadable `0x...` hex string. The list spans three contracts
/// because one `launch` call initializes four clones and any of them can be the
/// one that rejects.
const portalAbi = parseAbi([
  // 🔴 THE HOOKED LINE'S SHAPES, AND EVERY ONE OF THEM DIFFERS FROM THE
  // HOOKLESS LINE'S. `meta` gained `description`; `LaunchParams` is FLAT, with
  // one `taxBps` where there were two rates and a FOUR-way allocation where
  // there were three; `launch` takes a fourth argument, the mined hook salt;
  // and `TokenCreated` carries a `bytes32 poolId` rather than an `address pool`
  // because v4 has no per-pool contract to name.
  "struct TokenMeta { string imageURI; string website; string twitter; string telegram; string description; }",
  "struct LaunchParams { string name; string symbol; uint256 totalSupply; uint256 startFdvUsdc6; uint256 bondFdvUsdc6; uint16 buyTaxBps; uint16 sellTaxBps; uint16 creatorBps; uint16 burnBps; uint16 dividendBps; uint16 liquidityBps; }",
  "function launch(LaunchParams p, TokenMeta meta, bytes32 salt, bytes32 hookSalt) payable returns (address token)",
  "function TOTAL_FEE_FLOOR_BPS() view returns (uint16)",
  "function treasuryBps() view returns (uint16)",
  // THE REGISTRY SEAM, DERIVED RATHER THAN NAMED. The hooked line has its OWN
  // ArgusV4LaunchConfig and a creator configured on the hookless line's is NOT
  // configured here - the Portal reverts and cannot say why. Reaching it as
  // Portal -> tokenImpl -> launchConfig means this screen can never write a
  // reward mode into a registry that belongs to a different Portal.
  "function tokenImpl() view returns (address)",
  "function launchConfig() view returns (address)",
  "struct RewardConfig { uint8 mode; uint96 minimumShareBalance; }",
  "function configFor(address creator) view returns (uint8 mode, uint96 minimumShareBalance)",
  "function setConfig(RewardConfig cfg)",
  "event TokenCreated(address indexed token, address indexed creator, string name, string symbol, bytes32 poolId, string imageURI, string website, string twitter, string telegram)",
  ...LAUNCH_ERRORS,
]);

/// PORTAL #6's launch, with every error above plus the ones only #6 raises.
///
/// A SEPARATE ABI, NOT A SECOND `launch` IN THE ONE ABOVE. The two launches
/// share a name and differ in their tuple, and one ABI holding both would
/// leave viem to pick an overload by matching argument shapes - which is the
/// choice this screen makes explicitly, off `LAUNCH_STRUCT_WORDS()`, instead.
/// The encoding lives in lib/quotedLaunch.ts, where a test holds it against the
/// compiled Portal.
const quotedPortalAbi = parseAbi([...QUOTED_LAUNCH_SIGNATURES, ...LAUNCH_ERRORS, ...QUOTED_LAUNCH_ERRORS]);

/// PORTAL #7's launch: #6's params with `expectConvert` appended, which MOVES
/// THE SELECTOR, plus every error #6 can raise and the ones only #7 can.
///
/// A THIRD ABI RATHER THAN A THIRD `launch` IN EITHER OF THE OTHERS, for the
/// reason given above: one ABI holding two `launch` entries leaves viem to pick
/// an overload by matching argument shapes, and which Portal this screen is
/// talking to is a question it answers explicitly - here, off `registry()`.
const portal7PortalAbi = parseAbi([
  ...PORTAL7_LAUNCH_SIGNATURES,
  ...LAUNCH_ERRORS,
  ...QUOTED_LAUNCH_ERRORS,
  ...PORTAL7_LAUNCH_ERRORS,
]);

/// Human sentences for the reverts a creator can actually cause. Anything not
/// here is shown by its raw error name, which is still far better than a hex
/// selector and tells us something real if it ever appears.
const REVERT_COPY: Record<string, string> = {
  // PORTAL #7. The first is the one a creator can actually meet: the keep-list
  // is instant, so the Safe can change what this launch pays out in between the
  // moment this page read it and the moment the wallet signs. The launch is
  // refused before anything is deployed, and the page says what changed.
  PayoutAssetChanged:
    "What this launch pays out in changed while you were on this page, so nothing was sent. Reload and check the payout before launching.",
  QuoteNotConvertible:
    "This quote cannot be launched against yet: its conversion route or its keeper is not set. Nothing was sent.",
  NoRoute: "This quote has no conversion route, so nothing was sent.",
  TierDisabled: "This quote's pool tier is not enabled for conversion, so nothing was sent.",
  NoKeeper: "No conversion keeper is set, so nothing was sent.",
  // The rest of #7's refusals are pad bugs: this page cannot produce them from
  // any input a creator can give it.
  ExpectConvertOutOfRange: "The page sent an invalid payout choice. This is a pad bug, not your input.",
  PayoutAssetMismatch: "The Portal and its splitter disagree about the payout asset. This is a pad bug.",
  PayoutAssetNotAllowed: "The Portal offered the token a payout asset it refuses. This is a pad bug.",
  QuoteDividendCannotConvert: "A converted launch cannot pay dividends in its quote. This is a pad bug.",
  RegistryUnreadable: "The quote registry could not be read, so nothing was sent. Try again in a moment.",
  SplitterRegistryMismatch: "The Portal's splitter names a different registry. This is a pad bug.",
  InvalidConfig: "The Portal rejected the supply or the valuations. This is a pad bug, not your input.",
  TickRangeInvalid: "The opening and bond valuations land on the same price tick. This is a pad bug.",
  LaunchGriefed:
    "Every candidate address for your token already has a pool standing on it. Submit again to grind a fresh salt.",
  PoolMispriced: "Someone created and priced your token's pool first. Submit again for a new address.",
  NotSingleSided: "The launch would have consumed quote liquidity, so it was refused. Report this.",
  AllocationMustSumTo10000: "Creator, buyback and dividends must add up to exactly 100%.",
  CreatorWalletRequired: "A creator share above 0% needs a creator funds wallet.",
  ZeroAddress: "An address the launch needs came through as zero.",
  HookSaltInvalid:
    "The hook salt was refused. Submit again to mine a fresh one; if it keeps happening the pad has been redeployed and this page is holding a stale address.",
  HookDeployFailed:
    "The hook could not be created at the address the salt was mined for. Submit again for a fresh salt.",
  InvalidAllocation: "Creator, buyback, dividends and liquidity must add up to exactly 100%.",
  DividendWithoutRewardTracker:
    "A dividend share needs a reward mode set first. This screen writes it for you, so seeing this means that step did not land.",
  RewardTrackerWithoutDividend:
    "You have a reward mode set but no dividend share. Give dividends a share, or clear the reward mode.",
  TaxTooHigh: "A tax leg is above the 9% ceiling this line allows.",
  ZeroTaxNotAllowed:
    "A token has to tax at least one side. Set a buy tax, a sell tax, or both.",
  // The two the OPENING BUY can cause, and neither of them says anything
  // legible on its own. `QuoteConsumed` is raised in three unrelated places in
  // `ArgusV4DevBuy` - a value below the 1e12 grid, a venue that reports
  // spending more than it was offered, and a balance that does not reconcile -
  // but only the first is reachable from this form, and the form refuses it one
  // step earlier, so seeing this is a pad fault rather than a typo.
  QuoteConsumed:
    "The opening buy was refused before it spent anything, and no token was created. Try again without an opening buy, and report it if it happens twice.",
  RefundFailed:
    "The opening buy could not return the part it did not spend, so the whole launch was rolled back. That happens when the launching wallet is a contract that refuses USDC. Launch from an ordinary wallet, or send a smaller opening buy.",
  // Portal #6 only: its quote checks, and the dev buy's ERC-20 pull.
  QuoteNotApproved: "This Portal does not accept the selected pairing asset right now. Nothing was launched.",
  QuoteShape: "The quote token failed the Portal's checks. Nothing was launched.",
  FeeOnTransferQuote:
    "The quote token delivered less than was sent, so the launch was refused. Nothing was launched.",
  SafeERC20FailedOperation:
    "The paired asset for the dev buy could not be moved. Check your balance and the approval, then try again.",
};

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

/* ------------------------------------------------------------------ *
 * Fixed pad terms
 * ------------------------------------------------------------------ */

/// Not creator inputs. Every Argus launch opens on the same curve, and these are
/// the values the contracts' own tests assert round-trip within 2%
/// (`ArkPortalTest.test_Launch_PricesTheRequestedFdv_BothOrderings`, against the
/// START_FDV / BOND_FDV constants at the top of that contract, which are these
/// two numbers).
///
/// THE UNITS ARE THE TRAP. `startFdvUsdc6` and `bondFdvUsdc6` are QUOTE-side
/// numbers in the 6-decimal USDC view, and they are fully-diluted valuations of
/// the WHOLE supply - not per-token prices. $2,500 is `2_500n * 10n ** 6n`. A
/// per-token price here would be off by nine orders of magnitude and would
/// still launch, silently, at a valuation nobody chose.
///
/// The SPREAD matters, but far less than an earlier version of this comment
/// claimed. It said "the 27x spread is load-bearing", which read as though the
/// curve were shaped by it. It is not. `ArgusPortal` mints the position from
/// `tickStart` to MAX_USABLE_TICK, deliberately - "the curve does not stop at
/// the bond tick: bond() is a milestone, so liquidity has to keep existing
/// above it or the pool would simply run out of tokens at the moment a launch
/// succeeds." So the position's shape depends on START_FDV and the supply, and
/// on nothing else.
///
/// What the spread genuinely constrains is two things. `_openPool` snaps both
/// FDVs to a multiple of the 200 tick spacing (~2%) and reverts
/// `TickRangeInvalid` if they collide, so valuations set close together are
/// rejected on chain. And BOND_FDV is the price limit on the in-launch dev buy,
/// which on this Portal is the ONLY limit: `devBuyMaxBps` is 10000, so a
/// creator's opening buy is bounded by the bond tick and by nothing else.
///
/// BOND_FDV WAS $69,000 AND IS NOW $45,000, decided 2026-09-04 against measured
/// numbers rather than feel. The curve is sqrt-shaped, so an FDV target runs
/// about 5x ahead of the money that reaches it: the live pool put $69,000 FDV
/// at roughly $13,300 of net buying, which is within a few hundred dollars of
/// pump.fun's 85 SOL. The bar was never absurd, it just reads that way quoted
/// as a valuation instead of as money raised. $45,000 moves it to roughly
/// $10,100 - about $3,200 easier, not $24,000 - and takes the supply sold on
/// the way from ~81% to ~76%, which is also the new ceiling on a dev buy.
const SUPPLY = 1_000_000_000n * 10n ** 18n; // 1,000,000,000 tokens, 18dp
const START_FDV_USDC6 = 2_500n * 10n ** 6n; // $2,500

/// The bond milestone, sent with every launch on the bonded Portal.
///
/// 🔴 THIS FIELD IS NOT OPTIONAL AND ITS ABSENCE IS WHY LAUNCHES REVERTED.
/// `V4HookedLaunchParams` gained `bondFdvUsdc6` between `startFdvUsdc6` and
/// `buyTaxBps`. The struct here was missing it, so every field after the start
/// FDV encoded one slot early - the Portal read the tax rates out of the bond
/// valuation's slot - and `launch` reverted with a bare `execution reverted`
/// that named nothing. A missing field in a struct ABI does not fail to
/// encode; it encodes something else.
///
/// `ArgusV4HookedPortal:819` refuses `bondFdvUsdc6 <= startFdvUsdc6`, and
/// :1244 refuses the case where both valuations snap to the SAME tick - two
/// FDVs closer together than one spacing (about 2%) are one tick, and a
/// milestone already met is not a milestone. 45,000 against 2,500 is 18x, so
/// it clears both by a wide margin.
///
/// It matches `V4_CURVE_TARGET_USDC6` in lib/v4Curve.ts, and now the two are
/// the SAME number for a different reason than before: that constant used to
/// be a product figure nothing on chain knew, and this Portal records the
/// milestone per launch and latches `bonded` on it inside the hook. The board
/// reads the chain's `tickBond` rather than this constant.
const BOND_FDV_USDC6 = 45_000n * 10n ** 6n; // $45,000

/// Taxes on Argus are permanent. There is no expiry, so this is a constant
/// the write path passes through, never a control on this screen.
const TAX_DURATION_SECONDS = 0;

/// 🔴 THESE ARE THE CREATOR'S OWN CUT, NOT WHAT A TRADER PAYS, and the
/// distinction is the whole reason they read 1 and 10. The pool's own 1% LP
/// fee is charged on every trade on TOP of this, so a trader pays 2% to 11%,
/// and `ArgusV4HookedPortal.MAX_TAX_BPS` is 1000 to make the creator's own
/// number reach 10.
///
/// The screen briefly showed the total instead, which made the floor read 2
/// and meant 1 would have been no tax at all. What the creator sets is their
/// own revenue, so that is what the slider holds and what goes to the chain
/// unchanged.
const MAX_TAX = 10;
/// Every launch carries a tax. The contract only requires buy + sell > 0, so
/// this floor is a product decision rather than a constraint: a token with a 0%
/// leg is a plain token wearing the tax launch mode, and the mode should not
/// offer that shape. Both legs therefore start AT the floor, so the default is
/// the gentlest real configuration rather than the loudest one.
const MIN_TAX = 1;

/// The pool's own fee, in whole percent. Charged on every trade on top of the
/// creator's tax, shared with liquidity, and never the creator's.
const POOL_FEE_PCT = 1;

/// The same fee in the unit v4 states it in, which is hundredths of a basis
/// point: `ArgusV4Portal7.POOL_FEE` is the literal 10_000 and the Portal's own
/// constructor asserts `POOL_FEE / 100 == TOTAL_FEE_FLOOR_BPS`, so the two
/// numbers on this screen cannot drift apart without that assertion firing.
const POOL_FEE_PIPS = POOL_FEE_PCT * 10_000;

/// The pool's tick spacing and the extreme its curve runs to, both
/// `ArgusV4Portal7` constants (`TICK_SPACING`, `MAX_USABLE_TICK`).
///
/// 🔴 THE SPACING IS NOT COSMETIC HERE, IT MOVES THE OPENING VALUATION. The
/// Portal snaps the opening tick to a multiple of it, and 200 ticks is about
/// 2% of price, so the pool opens at a valuation up to one percent away from
/// the one that was asked for. On this pad's numbers it opens at $2,480.74
/// rather than $2,500, and lib/devBuy.ts derives that rather than assuming it.
const TICK_SPACING = 200;
const MAX_USABLE_TICK = 887_200;

/* ------------------------------------------------------------------ *
 * The opening buy
 * ------------------------------------------------------------------ */

/// How far the creator's own opening buy may walk the price, as a multiple.
///
/// 🔴 IT IS A REFUND, NOT A CAP, AND THE COPY BELOW HAS TO SAY SO. The
/// Portal does carry a supply cap - `devBuyMaxBps`, which reverts
/// `DevBuyExceedsCap` - and on this deployment it is DISABLED: reading
/// `devBuyMaxBps()` off 0x7A17…8338 returns 10000, which is 100% of supply and
/// therefore unreachable. So the only bound that binds is
/// `DEV_BUY_MAX_TICK_MOVE`, and `DEV_BUY_MAX_TICK_MOVE()` on the same Portal
/// returns 13,863 ticks: `1.0001 ** 13863` is 4.00x.
///
/// That number is a `sqrtPriceLimitX96` on the swap rather than a require, so a
/// buy bigger than the curve absorbs does not fail - v4 stops filling at the
/// limit and `ArgusV4DevBuy.devBuy` sends `msg.value - toNative18(spent)` back
/// to the creator in the same transaction. The Portal's own note on the
/// constant puts it plainly: "A revert is the wrong instrument for a creator
/// who simply sent too much."
///
/// So the screen must never present this as a maximum to stay under. Told it is
/// a cap, a creator guesses at a number they cannot compute; told the truth,
/// they send what they are willing to spend and get the rest back.
const DEV_BUY_MAX_MULTIPLE = 4;

/// The ceiling as the swap actually carries it: a tick move, not a multiple.
///
/// 🔴 THE MULTIPLE ABOVE IS THE ROUNDED, READABLE VIEW OF THIS NUMBER, and the
/// preview below cannot use it. `ArgusV4DevBuyERC20._priceLimit` builds a
/// `sqrtPriceLimitX96` from `tickNow +/- 13_863`, so the exact stopping price is
/// a tick, and going through "4x" and back loses the agreement with the chain
/// that lib/devBuy.ts is measured against.
const DEV_BUY_MAX_TICK_MOVE = 13_863;

/// USDC held back from an opening buy so the launch can still pay for itself.
///
/// 🔴 NOT `GAS_BUFFER_USDC6` FROM lib/swap, AND THE DIFFERENCE IS AN ORDER OF
/// MAGNITUDE. That constant is $0.25 and its comment sizes it against "the
/// ~$0.01 a swap costs here". A launch is not a swap: MEASURED on the live
/// line, JOAN's launch (tx 0x35d289…8fbf, block 19,674,581) used 3,127,041 gas
/// at 29.52 gwei, which is 0.0923 USDC, and that transaction carried NO opening
/// buy - one that does adds the unlock/swap/settle/take path on top. The
/// measurement is a floor, not a typical cost.
///
/// $0.50 is roughly five times it, which leaves room for a busier chain without
/// scolding a creator who is spending sensibly.
///
/// IT WARNS AND NEVER BLOCKS. It is measured against a balance read that can
/// fail and that is stale the moment it lands, and the rule this screen already
/// follows for the creator-wallet probe applies unchanged: only an answer
/// blocks. A gas estimate is not an answer.
const LAUNCH_GAS_RESERVE_NATIVE18 = 500_000_000_000_000_000n; // $0.50 at 18dp

/// `TaxConfig.minimumShareBalance` is a `uint96`. Past this the ABI encoder
/// throws in the browser, which would read as a broken button rather than a bad
/// number, so it is a form blocker.
const UINT96_MAX = 2n ** 96n - 1n;

/// `ArgusDividendTracker.MAX_MINIMUM_SHARE_BPS` is 10, so the dust filter's
/// EFFECT is clamped at 0.1% of supply no matter what is set here. The clamp is
/// applied at payout rather than at initialize, so a larger number does not
/// revert - it just quietly does nothing extra. That makes it a hint, not an
/// error.
const MIN_SHARE_EFFECTIVE_CAP = (SUPPLY / 10n ** 18n) / 1_000n; // 1,000,000 tokens

/// The upload route's own gates, restated so they can be applied at PICK time.
/// Same numbers on purpose: `app/api/upload/route.ts` answers 415 for anything
/// outside these four types and 413 for anything over 10 MB.
///
/// This exists because the DROP ZONE bypasses the file input's `accept`
/// attribute completely - a drag carries whatever the user dragged, and
/// `accept` only ever filtered the file dialog. Without a check here a dropped
/// PDF renders as a broken thumbnail, sits there looking chosen, and only
/// fails after the creator has filled in the rest of the form and pressed
/// Launch. Catching it at the moment of the drop is the difference between a
/// typo and a wasted form.
const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/* ------------------------------------------------------------------ */

type Alloc = {creator: number; buyback: number; dividends: number; liquidity: number};

/// Where the allocation starts, and where "Custom" puts it back.
///
/// Named rather than written twice: the Custom button restores this, the form
/// initialises to it, and the two drifting apart would make the button land on
/// a split the form never offers.
///
/// It deliberately matches no preset - every destination gets a share - which
/// is what makes it the honest neutral. Anything that matched one would mean
/// picking Custom selected a preset.
///
/// 🔴 THE PORTAL TAKES FOUR SHARES; THIS SCREEN OFFERS THREE. `liquidity`
/// is the share that goes back into the pool instead of being paid out, and the
/// Portal requires all four to sum to exactly 10000 (`InvalidAllocation`).
///
/// IT IS PINNED AT ZERO AND HAS NO CONTROL, deliberately, so that it can ship
/// as its own thing rather than arriving unannounced in a row of sliders. Three
/// shares summing to 100 with a fourth at zero is a legal split, so nothing is
/// worked around here: the field is sent, it is sent as 0, and the sum still
/// closes. Turning it on is re-adding one `SliderField` - the type, the launch
/// params and the donut segment are all already carrying it.
const DEFAULT_ALLOC: Alloc = {creator: 50, buyback: 25, dividends: 25, liquidity: 0};

/// Ready-made tax configurations, and the one thing they must not do is lie.
///
/// NO DEFAULT. None of these is selected when the form loads: the form's own
/// defaults stay what they were, and the row reads as "Custom" until somebody
/// picks something. A preset selected for you is a recommendation you did not
/// ask for, on a decision that is permanent once the token launches.
///
/// EACH ONE SETS EVERY FIELD IT NAMES. Picking a preset writes both rates and
/// all three allocation shares, so there is no half-applied state where the
/// rates came from a preset and the split from whatever was there before.
const TAX_PRESETS = [
  {
    id: "creator",
    label: "Creator-Backed",
    blurb: "1% to the creator",
    buyTax: 1,
    sellTax: 1,
    alloc: {creator: 100, buyback: 0, dividends: 0, liquidity: 0},
  },
  {
    id: "diamond",
    label: "Diamond Hands",
    blurb: "3% to dividends",
    buyTax: 3,
    sellTax: 3,
    alloc: {creator: 0, buyback: 0, dividends: 100, liquidity: 0},
  },
  {
    id: "deflationary",
    label: "Deflationary",
    blurb: "3% to buyback",
    buyTax: 3,
    sellTax: 3,
    alloc: {creator: 0, buyback: 100, dividends: 0, liquidity: 0},
  },
  {
    // 🔴 THE ONE PRESET WHERE NOBODY IS PAID. The other three route the
    // tax to a party - the creator, holders, or the burn address. This one
    // routes all of it back into the pool, so the tax never leaves the token:
    // every trade permanently deepens the book it was charged on.
    //
    // "Permanently" is the load-bearing word and it is a property of the
    // LOCKER, not of this preset. The position was locked at launch and the
    // lock prevents withdrawal, not addition, so liquidity added here can only
    // ever grow. Nobody can pull it out later, including the creator.
    id: "autolp",
    label: "Auto-LP",
    blurb: "3% back into the pool",
    buyTax: 3,
    sellTax: 3,
    alloc: {creator: 0, buyback: 0, dividends: 0, liquidity: 100},
  },
] as const;

/// Which preset the form currently matches, or null for none.
///
/// DERIVED, NEVER STORED, and that is the whole design. A remembered selection
/// goes stale the instant somebody nudges a slider: the chip would keep
/// claiming "Diamond Hands" over a split that is no longer it. Reading the
/// selection back out of the values means the row cannot disagree with the form
/// underneath it, and "Custom" needs no bookkeeping at all - it is simply what
/// no match looks like.
function activePreset(buyTax: number, sellTax: number, alloc: Alloc): string | null {
  const hit = TAX_PRESETS.find(
    (p) =>
      p.buyTax === buyTax &&
      p.sellTax === sellTax &&
      p.alloc.creator === alloc.creator &&
      p.alloc.buyback === alloc.buyback &&
      p.alloc.dividends === alloc.dividends &&
      // The fourth share is compared like the other three. Leaving it out would
      // let a split that differs ONLY in liquidity claim a preset's name.
      p.alloc.liquidity === alloc.liquidity
  );
  return hit ? hit.id : null;
}

type FormState = {
  name: string;
  ticker: string;
  description: string;
  website: string;
  x: string;
  telegram: string;
  buyTax: number;
  sellTax: number;
  alloc: Alloc;
  creatorWallet: string;
  minShareBalance: string;
  /// The opening buy, in whole units of the selected quote as typed. Kept as TEXT and parsed at the
  /// point of use, like `minShareBalance`, because a number here cannot hold
  /// "0." mid-keystroke and a bigint cannot hold an empty field - and empty is
  /// the default and the most common answer.
  ///
  /// Inside `FormState` rather than beside it so Reset clears it for free. A
  /// piece of the form kept in its own `useState` is a piece Reset forgets.
  devBuy: string;
};

/// Fresh copy every call so Reset can never hand back a mutated object.
///
/// `creatorWallet` starts EMPTY unless a real connected account is passed in.
/// It used to be seeded from a hardcoded placeholder address, which passed the
/// 0x-shape check and would have routed the creator share of every tax inflow
/// to a stranger, permanently: `TaxConfig.creatorWallet` is written at
/// initialize and there is no setter.
function initialState(wallet = ""): FormState {
  return {
    name: "",
    ticker: "",
    description: "",
    website: "",
    x: "",
    telegram: "",
    // Both start at the floor. It can never be changed after launch.
    buyTax: MIN_TAX,
    sellTax: MIN_TAX,
    alloc: {...DEFAULT_ALLOC},
    creatorWallet: wallet,
    minShareBalance: "1000",
    // EMPTY, which is the launch this screen sent before the field existed:
    // `ArgusV4HookedPortal.launch` only reaches the dev buy behind
    // `if (msg.value != 0)`, so an untouched field is byte-identical to the
    // hardcoded zero it replaced.
    devBuy: "",
  };
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/// A bare domain is what people actually type, so assume https rather than
/// rejecting it. Returns "" for empty input; both fields are optional.
const normaliseUrl = (raw: string): string => {
  const v = raw.trim();
  if (v === "") return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
};

/// Reduces @name, name, x.com/name and twitter.com/name to the bare handle, so
/// whatever the creator pastes indexes the same way.
const normaliseHandle = (raw: string): string => {
  const v = raw.trim().replace(/^@/, "");
  if (v === "") return "";
  const m = v.match(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})/i);
  return m ? m[1] : v;
};

/// Same job for Telegram: @name, name, or a t.me link all reduce to the handle.
const normaliseTelegram = (raw: string): string => {
  const v = raw.trim().replace(/^@/, "");
  if (v === "") return "";
  const m = v.match(/^(?:https?:\/\/)?(?:www\.)?t(?:elegram)?\.me\/@?([A-Za-z0-9_]{1,64})/i);
  return m ? m[1] : v;
};

const round = (n: number, dp: number) => Number(n.toFixed(dp));

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

/// Digits and at most one separator, applied at the keystroke.
///
/// Both characters it removes are ones `parseUnits` mishandles QUIETLY rather
/// than by throwing, which is why they are stopped here instead of explained by
/// an error line. viem splits on the first "." and keeps the first two pieces,
/// so "1.2.3" parses as 1.2 - a launch spending a number the creator never
/// typed. And "-5" parses to a negative bigint that survives every check on
/// this page and throws deep inside the ABI encoder, which reads as a broken
/// button rather than a bad amount.
///
/// The comma is dropped rather than translated. A decimal comma is what much of
/// the world types, but "1,000" is also what much of the world means by a
/// thousand, and there is no way to tell the two apart in a field where both
/// are plausible amounts. Dropping it leaves a visible, correctable number
/// instead of guessing which one was meant and spending accordingly.
const sanitiseAmount = (raw: string): string => {
  const kept = raw.replace(/[^\d.]/g, "");
  const dot = kept.indexOf(".");
  return dot === -1 ? kept : `${kept.slice(0, dot + 1)}${kept.slice(dot + 1).replace(/\./g, "")}`;
};

/* ------------------------------------------------------------------ *
 * Addresses
 * ------------------------------------------------------------------ */

/// Why this is not a regex.
///
/// viem's ABI encoder runs `isAddress` on every `address` argument and THROWS
/// on a failure, and its rules are narrower than "40 hex characters" in one
/// direction and wider in another. Verified against viem 2.56:
///
///   0x8f3c...ab7  all lowercase   accepted
///   0x8F3C...AB7  ALL UPPERCASE   REJECTED, though it is a real address
///   0x8F3c...aB7  mixed, wrong    rejected, which is EIP-55 doing its job
///
/// A shape-only regex therefore passes two inputs the encoder will refuse, and
/// the creator would get a raw `InvalidAddressError` from deep inside viem
/// instead of a form error. And `getAddress` cannot be used as the validator:
/// it normalises all three of the above without complaint, so leaning on it
/// alone would launder a genuine typo into a valid-looking payout address that
/// can never be changed.
///
/// So: check the shape, then demand a correct checksum ONLY from an input that
/// claims to have one by mixing case. A single-case address is unchecksummed by
/// convention and is normalised rather than rejected.
const HEX40 = /^0x[0-9a-fA-F]{40}$/;

function addressProblem(raw: string): "shape" | "checksum" | "zero" | null {
  const v = raw.trim();
  if (!HEX40.test(v)) return "shape";
  // The zero address is well formed and unchecksummed, so both tests above wave
  // it through, and `ArgusTaxToken.initialize` then reverts
  // CreatorWalletRequired. That revert arrives at the simulation, which runs
  // AFTER the image has been pinned, so a creator who leaves this at zero pays
  // for a pin to be told something the form already knew.
  if (v.toLowerCase() === ZERO_ADDRESS) return "zero";
  const body = v.slice(2);
  const claimsChecksum = /[A-F]/.test(body) && /[a-f]/.test(body);
  if (claimsChecksum && !isAddress(v)) return "checksum";
  return null;
}

/* ------------------------------------------------------------------ *
 * Image pinning
 * ------------------------------------------------------------------ */

/// Every failure the upload route can return, said in a way a person can act
/// on. 501 is not a corner case: it is what the route returns when no
/// PINATA_JWT is configured, which is the state of this deployment until
/// somebody sets that variable, so it is the FIRST thing a real creator hits.
function uploadMessage(status: number, detail?: string): string {
  switch (status) {
    case 501:
      return "Image pinning is not configured on this deployment, so the launch was not sent. A token's image is written at launch and can never be set afterwards, so this has to be fixed server-side (PINATA_JWT) before anyone launches.";
    case 429:
      return "Too many uploads in the last minute. Wait a moment and submit again.";
    case 413:
      return "That image is over the 10 MB limit. Use a smaller file.";
    case 415:
      return "That file type was rejected. Use PNG, JPG, GIF or WebP.";
    case 400:
      return "The upload was rejected as malformed. Choose the file again.";
    case 502:
      return "The IPFS pinning service did not accept the image. Nothing was launched. Try again in a moment.";
    default:
      return detail ? `Image upload failed: ${detail}` : `Image upload failed (HTTP ${status}).`;
  }
}

/// Multipart field name is `file`, matching the sibling route in `web/` that
/// this one is modelled on (`web/app/api/upload/route.ts:77`). One name, not a
/// belt-and-braces double append: two readers disagreeing about which key is
/// real is how the next person reads one call site and is wrong.
async function pinImage(file: File, description = ""): Promise<{uri: string; cid?: string}> {
  const fd = new FormData();
  fd.append("file", file);
  // Carried on the image pin because the deployed pad has no field for it. See
  // the note in `app/api/upload/route.ts`. It is keyed to the image CID, which
  // is the one identifier the chain already publishes for a launch.
  if (description) fd.append("description", description);

  let res: Response;
  try {
    res = await fetch("/api/upload", {method: "POST", body: fd});
  } catch {
    throw new Error("Could not reach the upload endpoint. Check your connection and try again.");
  }

  let body: {uri?: string; cid?: string; error?: string} = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // A non-JSON body is itself a failure; fall through to the status message.
  }

  if (!res.ok || !body.uri) throw new Error(uploadMessage(res.status, body.error));
  return {uri: body.uri, cid: body.cid};
}

/* ------------------------------------------------------------------ *
 * Wallet
 * ------------------------------------------------------------------ */

/// The NAME of a custom revert, not the first line of viem's message. The
/// message for a reverted simulation is a paragraph of ABI detail; the name is
/// the one token that maps to something a creator can fix.
function revertName(err: unknown): string | null {
  if (!(err instanceof BaseError)) return null;
  const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError)) return null;
  return revert.data?.errorName ?? revert.reason ?? null;
}

function launchErrorMessage(err: unknown): string {
  if (err instanceof BaseError && err.walk((e) => e instanceof UserRejectedRequestError)) {
    return "You rejected the transaction in your wallet. Nothing was launched.";
  }
  const name = revertName(err);
  if (name) return REVERT_COPY[name] ?? `The Portal reverted with ${name}.`;
  if (err instanceof BaseError) return err.shortMessage || err.message.split("\n")[0].slice(0, 200);
  if (err instanceof Error) return err.message.split("\n")[0].slice(0, 200);
  return "The launch failed.";
}

/* ------------------------------------------------------------------ */

type Phase =
  | {kind: "idle"}
  | {kind: "busy"; step: string; note?: string}
  | {kind: "error"; message: string}
  | {kind: "done"; token: Address};

type PortalState = "checking" | "live" | "missing" | "unreachable";

/// What the creator funds wallet turned out to be. See the probe effect for the
/// two reads that produce it and for why a revert is the only thing that blocks.
///
///   idle      nothing to check yet: the field is empty or not an address
///   checking  a read is in flight
///   wallet    no code at that address: an ordinary account
///   accepts   a contract, and it took a call carrying no calldata
///   refuses   a contract, and that call reverted: it cannot be paid
///   unknown   the chain could not be reached, so nothing was learned
type CreatorProbe = "idle" | "checking" | "wallet" | "accepts" | "refuses" | "unknown";

export default function CreatePage() {
  /// This page already did the silent `eth_accounts` read on mount, and that
  /// read is now the shared one in lib/wallet.tsx: same call, same guarantee
  /// that no prompt opens on load, but the answer is visible to the nav and to
  /// every panel on every other route instead of dying with this component.
  /// `balanceUsdc6` is TAKEN FROM THE CONTEXT RATHER THAN READ AGAIN, and that
  /// is the same decision as the account above it. The context already asks
  /// `eth_getBalance` on every account change and already carries the three
  /// states this screen needs - undefined for "not read yet", null for "the
  /// read failed", a bigint for the answer. A second read here would be a
  /// second request per connect, a second cache to go stale, and a second place
  /// for the 1e12 boundary to be crossed wrongly.
  const {chosen, account, balanceUsdc6, connect: connectWallet} = useWallet();
  /// For the one navigation this screen performs, on a successful launch. See
  /// the end of `handleSubmit`.
  const router = useRouter();

  const [form, setForm] = useState<FormState>(() => initialState());
  const [selectedAsset, setSelectedAsset] = useState<LaunchAsset>(INITIAL_LAUNCH_ASSETS[0]);
  const [assetStatus, setAssetStatus] = useState<{address: Address; account: Address | null; approved: boolean; balance: bigint | null} | null>(null);
  const [quoteTerms, setQuoteTerms] = useState<{address: Address; start: string; bond: string} | null>(null);
  /// 🔴 ONLY THE FAILURE IS KEPT. The valuation inputs are gone, so there is no
  /// progress line to show and no prefill message to confirm: the numbers are
  /// computed and used without ever being shown. But the prefill is the ONLY
  /// thing that sets them, so its failure has to stay visible or the submit
  /// throws "Missing terms" and the reason is nowhere on the page.
  const [termsError, setTermsError] = useState("");
  const quoteApproved = !!assetStatus && sameAsset(assetStatus.address, selectedAsset.address) && assetStatus.approved;
  const quoteBalance = assetStatus && sameAsset(assetStatus.address, selectedAsset.address) && assetStatus.account === (account ?? null) ? assetStatus.balance : null;
  const quoteIsUsdc = isUsdcAsset(selectedAsset);
  const quoteValue = (amount: bigint) => `${formatUnits(amount, selectedAsset.decimals)} ${selectedAsset.symbol}`;
  const activeContext = useRef({account, asset: selectedAsset}); activeContext.current = {account, asset: selectedAsset};
  const [image, setImage] = useState<{file: File; name: string; url: string} | null>(null);
  /// The pin is cached against the exact File it came from, so a launch that
  /// fails at the signature step and is retried does not pin the same bytes to
  /// IPFS a second time.
  /// `description` is part of the KEY, not just cargo. The pin is reused when
  /// the same File comes back, and the description now rides that pin - so
  /// keying on the File alone meant editing the description after pinning
  /// silently launched with the old one, with nothing on screen to say so.
  const [pinned, setPinned] = useState<
    {file: File; description: string; uri: string; cid?: string} | null
  >(null);
  const [imageFault, setImageFault] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [phase, setPhase] = useState<Phase>({kind: "idle"});
  const [txHash, setTxHash] = useState<Hex | null>(null);
  const [portalState, setPortalState] = useState<PortalState>("checking");
  const [creatorProbe, setCreatorProbe] = useState<CreatorProbe>("idle");
  /// WHICH PORTAL LINE THIS SCREEN LAUNCHES AGAINST. #6 and #7 both declare an
  /// eleven-word record, so the width does not separate them and their `launch`
  /// selectors differ; `registry()` does - see lib/portal7.ts. "checking" until
  /// the load effect answers, and "unreadable" when the chain could not be
  /// asked, which STOPS a launch rather than defaulting to either encoding.
  const [portalLine, setPortalLine] = useState<"checking" | "six" | "seven" | "unreadable">(
    "checking"
  );
  /// What Portal #7 says this launch will pay its creator, its treasury and its
  /// holders in, read ONCE here so that the value on screen is the value sent as
  /// `expectConvert`. Null on #6, which has no such choice.
  const [payout, setPayout] = useState<{
    asset: Address;
    symbol: string;
    expectConvert: ExpectConvert;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /* -- wallet ------------------------------------------------------ */

  /// Prefill only into an EMPTY field. Overwriting on every account change
  /// would silently undo a creator who deliberately typed a different payout
  /// address and then switched accounts in their wallet.
  useEffect(() => {
    if (!account) return;
    // ALWAYS the connected account on this line, not just when the field is
    // blank. The hooked Portal takes the creator from `msg.sender`, so a
    // `creatorWallet` that is anything else is a number this screen would show
    // and the chain would ignore.
    setForm((f) => (f.creatorWallet === account ? f : {...f, creatorWallet: account}));
  }, [account]);

  /// The `ensureArc` here is kept deliberately and is NOT something the shared
  /// context does: this screen is about to ask for a launch signature, and
  /// putting the wallet on Arc at the moment of connecting is kinder than
  /// letting a creator fill the whole form before finding out. It stays a
  /// belt-and-braces move either way, since the write path asserts the chain
  /// again as it signs.
  const connect = useCallback(async () => {
    setPhase({kind: "idle"});
    try {
      await connectWallet();
      await ensureArc(walletClient(chosen?.provider));
    } catch (e) {
      setPhase({kind: "error", message: launchErrorMessage(e)});
    }
  }, [connectWallet]);

  /* -- pad terms, read rather than asserted ------------------------ */

  /// Two claims this screen makes about money are Portal immutables, so they
  /// are read off the deployed Portal instead of being typed here. The screen
  /// previously stated a 1% protocol fee and a $5 launch fee as constants; the
  /// second does not exist at all - `launch` takes no fee and the only use of
  /// `msg.value` is the dev buy.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const pc = publicClient();
      let code: string | undefined;
      try {
        code = await pc.getCode({address: ARGUS_LAUNCH_PORTAL});
      } catch {
        if (alive) setPortalState("unreachable");
        return;
      }
      if (!alive) return;
      if (!code || code === "0x") {
        setPortalState("missing");
        return;
      }
      setPortalState("live");

      // 🔴 WHICH LINE, AND WHAT IT PAYS OUT IN, READ HERE RATHER THAN AT
      // SIGNING TIME. Portal #7 lets a creator refuse a payout asset that
      // changed under them (`expectConvert`), and that protection only works if
      // the value sent is the value this page SHOWED. Read in the submit
      // handler instead, the two would agree by construction and the Portal
      // could never refuse - see lib/portal7.ts.
      let line: "six" | "seven" | "unreadable" = "unreadable";
      let registryRead = false;
      if (alive) {setPortalLine("checking"); setPayout(null);}
      try {
        const registry = await pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: portal7ProbeAbi, functionName: "registry"});
        registryRead = true;
        const defaultQuote = await pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: portal7ProbeAbi, functionName: "defaultQuoteAsset"});
        // THE PORTAL'S OWN RULE, ASKED THE WAY THE PORTAL ASKS IT. The default
        // quote answers itself with no registry call, exactly as
        // `_payoutAssetFor` does; any other quote is asked of the registry.
        const asset =
          selectedAsset.address.toLowerCase() === defaultQuote.toLowerCase()
            ? selectedAsset.address
            : await pc.readContract({
                address: registry,
                abi: quoteRouteRegistryAbi,
                functionName: "payoutAssetFor",
                args: [selectedAsset.address],
              });
        line = "seven";
        const symbol = await pc.readContract({address: asset, abi: launchAssetAbi, functionName: "symbol"});
        if (alive) {
          setPayout({
            asset,
            symbol: symbol.slice(0, 24),
            expectConvert: expectConvertFor({quote: selectedAsset.address, payoutAsset: asset}),
          });
        }
      } catch {
        if (registryRead) {
          if (alive) {setPayout(null); setPortalLine("unreadable");}
          return;
        }
        // `registry()` did not answer, and that is TWO different facts: Portal
        // #6 has no such function, and an RPC that is rate limiting has no
        // opinion about the Portal at all. A read every hooked Portal answers
        // separates them, so a blinking endpoint is never recorded as "#6".
        try {
          await pc.readContract({
            address: ARGUS_LAUNCH_PORTAL,
            abi: structWordsAbi,
            functionName: "LAUNCH_STRUCT_WORDS",
          });
          line = "six";
        } catch {
          line = "unreadable";
        }
      }
      if (!alive) return;
      setPortalLine(line);

    })();
    return () => {
      alive = false;
    };
  }, [selectedAsset.address]);

  /* -- can the creator funds wallet actually be paid? -------------- */

  /// 🔴 A CREATOR FUNDS WALLET THAT IS A CONTRACT WHICH CANNOT BE PAID
  /// NATIVELY LOSES THE LP-FEE HALF OF ITS INCOME PERMANENTLY, and until this
  /// probe nothing anywhere said so. Audit finding A-6.
  ///
  /// This exact field becomes `ArgusFeeLocker.creator` - `ArgusPortal`
  /// initializes the locker with `p.tax.creatorWallet` - and the locker pays it
  /// by pushing native with a gas stipend. A push that fails DOES NOT REVERT:
  /// the amount parks in `claimableNative18` and the harvest carries on, so the
  /// treasury is paid normally and nothing reports a problem. The creator then
  /// calls `claim()`, which sends to `msg.sender` at full gas and reverts
  /// `NativeTransferFailed()` ON THE SAME ABSENCE. The locker has no `claimTo`,
  /// so the redirect that rescues the tax processor's parked payouts does not
  /// rescue this one. Measured on an Arc fork: 1,172,286 usdc6 lost, against an
  /// identical amount paid in full to a creator that could receive.
  ///
  /// There is no owner, no pause and no setter on any of it, so this refuses
  /// before the launch is signed rather than warning after it.
  ///
  /// TWO READS, AND THE FIRST ONE IS WHY AN ORDINARY WALLET IS NEVER DELAYED.
  ///
  ///   1. `getCode`. Empty means an ordinary account, which cannot fail this
  ///      way, and the probe stops. Nothing renders and nothing blocks.
  ///   2. For an address that HAS code, an `eth_call` carrying empty calldata
  ///      and no value. Solidity dispatches empty calldata to `receive()`, or to
  ///      `fallback()` when there is no `receive()`, and REVERTS when there is
  ///      neither. That revert is the same absence `claim()` would hit.
  ///
  /// It survives a spent `eth_call` budget. `lib/rpc.ts` re-asks as `trace_call`
  /// and preserves reverts, and its own table names this exact case: "contract,
  /// bad selector -> output=0x, trace[0].error=Reverted -> throw".
  ///
  /// MEASURED ON ARC MAINNET, and through that fallback rather than the direct
  /// path, because the keyed endpoint's `eth_call` budget was spent at the time:
  ///
  ///   0xBed9…246C  the live Portal, which has no `receive()` and no fallback
  ///                by deliberate design -> trace[0].error "Reverted", 45 gas
  ///   0xeCe5…cb3c  the ARGUS token, whose `receive()` is an empty payable
  ///                -> no error, output 0x
  ///
  /// So both halves of the branch below are an observation on this chain rather
  /// than a reading of the Solidity dispatcher.
  ///
  /// WHAT IT CANNOT DO is prove the opposite. A pass is not a promise, and the
  /// copy below says so rather than implying a clean bill of health.
  useEffect(() => {
    const raw = form.creatorWallet.trim();
    if (raw === "" || addressProblem(raw) !== null) {
      setCreatorProbe("idle");
      return;
    }
    // Normalised for the same reason the launch path normalises: viem rejects
    // an all-uppercase address on `call`, and `addressProblem` has already
    // rejected the mixed-case input whose checksum does not verify.
    const target = getAddress(raw);

    let alive = true;
    let settled = false;
    const finish = (result: CreatorProbe) => {
      if (!alive || settled) return;
      settled = true;
      setCreatorProbe(result);
    };

    setCreatorProbe("checking");

    // Debounced, because this reads the address field's live value: without a
    // pause every keystroke of a typed address is its own pair of RPC reads.
    const timer = setTimeout(() => {
      void (async () => {
        const pc = publicClient();
        let code: string | undefined;
        try {
          code = await pc.getCode({address: target});
        } catch {
          finish("unknown");
          return;
        }
        if (!code || code === "0x") {
          finish("wallet");
          return;
        }
        try {
          await pc.call({to: target, data: "0x"});
          finish("accepts");
        } catch (e) {
          // A REVERT IS AN ANSWER. ANYTHING ELSE IS A MISSING ANSWER, and the
          // two must never be confused here: a spent quota, a rate limit or a
          // dead endpoint reading as "this address refuses" would block a
          // launch on the state of an RPC rather than on the state of the
          // chain. Only the word the node itself uses counts.
          finish(/revert/i.test(String(e)) ? "refuses" : "unknown");
        }
      })();
    }, 400);

    // BOUNDED, and it has to be, because "checking" holds the launch button
    // down. `lib/rpc.ts` posts with `fetch` and no timeout of its own, so an
    // endpoint that accepts the connection and never answers would disable
    // launching for the rest of the session with nothing on screen to say why.
    // A read that has not come back in eight seconds is an unanswered one, and
    // unanswered is "unknown", which warns and does not block.
    const deadline = setTimeout(() => finish("unknown"), 8_000);

    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(deadline);
    };
  }, [form.creatorWallet]);

  /* -- form -------------------------------------------------------- */

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({...f, [key]: value}));

  /// The three shares must sum to EXACTLY 10000bps or `launch` reverts, and the
  /// old setter let them sum to 300%. That is a validation error the creator can
  /// only fix by arithmetic, discovered after filling the whole form.
  ///
  /// So the slider being moved is capped at whatever is left. It cannot push the
  /// total over 100, which makes the remaining error one-directional: the only
  /// way to be wrong is to be UNDER, and "Total allocation must be 100%" then
  /// names a gap the creator can see rather than an overflow they have to hunt.
  ///
  /// The other two are deliberately NOT rebalanced. Silently moving a slider the
  /// creator did not touch is how a fee split ends up somewhere nobody chose.
  const setAlloc = (key: keyof Alloc, value: number) =>
    setForm((f) => {
      const others = (Object.keys(f.alloc) as (keyof Alloc)[])
        .filter((k) => k !== key)
        .reduce((sum, k) => sum + f.alloc[k], 0);
      const headroom = Math.max(0, 100 - others);
      return {...f, alloc: {...f.alloc, [key]: Math.min(value, headroom)}};
    });

  /// Object URLs are revoked here rather than in an effect cleanup: React
  /// StrictMode runs mount cleanups immediately in dev, which would revoke a
  /// live preview the instant it appeared.
  const applyFile = (file: File | null) => {
    // Return EARLY on a rejection rather than clearing: a creator who drops the
    // wrong file by accident keeps the good image they had already chosen.
    if (file && !ACCEPTED_IMAGE_TYPES.has(file.type)) {
      setImageFault("That file type is not supported. Use PNG, JPG, GIF or WebP.");
      return;
    }
    if (file && file.size > MAX_IMAGE_BYTES) {
      setImageFault("That image is over the 10 MB limit. Use a smaller file.");
      return;
    }
    setImageFault(null);
    setImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return file ? {file, name: file.name, url: URL.createObjectURL(file)} : null;
    });
    // A new file invalidates any pin held for the old one.
    setPinned(null);
  };

  const reset = () => {
    setForm(initialState(account ?? ""));
    applyFile(null);
    setShowAdvanced(false);
    setPhase({kind: "idle"});
    setTxHash(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  /* -- validation, mirrored from chain ----------------------------- */

  // The sliders hold the creator's own cut, and the chain takes it unchanged.
  const buyTaxBps = Math.round(form.buyTax * 100);
  const sellTaxBps = Math.round(form.sellTax * 100);
  const creatorBps = form.alloc.creator * 100;
  const burnBps = form.alloc.buyback * 100;
  const dividendBps = form.alloc.dividends * 100;
  const liquidityBps = form.alloc.liquidity * 100;

  // 🔴 ONE RATE, AND ZERO IS LEGAL. The hooked line charges a single
  // `taxBps` on both sides rather than separate buy and sell legs, it is capped
  // at 900 (9%), and `0` means NO TAX AT ALL rather than an unset field - the
  // Portal accepts it deliberately (`TOTAL_FEE_FLOOR_BPS` is the pool's own 1%,
  // which stands whatever the creator picks). So there is no "both legs zero"
  // error to raise here any more, and raising one would refuse a launch the
  // chain would have accepted.
  const taxTooHigh = buyTaxBps > 1_000 || sellTaxBps > 1_000;
  // 🔴 A UI FLOOR OVER A LEGAL VALUE, WHICH IS WHY IT IS CHECKED RATHER THAN
  // LEFT TO THE SLIDER'S `min`. The Portal accepts `taxBps == 0` deliberately -
  // it means no tax at all - so nothing on chain refuses it, and the number box
  // beside the slider takes typed input. A launch at 0% earns the creator
  // nothing for the life of the token and cannot be changed afterwards, so it
  // is refused here, on purpose, as a product decision rather than a contract
  // one.
  // 🔴 THE CONTRACT REFUSES ONLY A ZERO PAIR; THIS SCREEN REFUSES A ZERO
  // LEG. `ZeroTaxNotAllowed` fires when BOTH legs are zero, so a 0% buy with a
  // 5% sell is a launch the pad would accept. It is not offered here: the
  // sliders floor at 1% each, and this is what enforces that against a value
  // typed into the number box rather than dragged. Both are permanent.
  const taxTooZero = buyTaxBps < 100 || sellTaxBps < 100;
  // ArgusV4HookedPortal, InvalidAllocation: exact equality, and FOUR shares.
  const allocTotal =
    form.alloc.creator + form.alloc.buyback + form.alloc.dividends + form.alloc.liquidity;
  // Read back out of the form rather than remembered - see `activePreset`.
  const active = activePreset(form.buyTax, form.sellTax, form.alloc);
  const allocError = creatorBps + burnBps + dividendBps + liquidityBps !== 10_000;
  // ArgusTaxToken.initialize, CreatorWalletRequired: a creator share needs
  // somewhere to send it.
  const walletRequired = creatorBps > 0;
  const walletMissing = walletRequired && form.creatorWallet.trim() === "";
  const walletFault =
    form.creatorWallet.trim() === "" ? null : addressProblem(form.creatorWallet);
  const walletMalformed = walletFault !== null;
  // A-6. Gated on `walletRequired` for the same reason every other check on
  // this field is: at a zero creator share the launch sends the ZERO ADDRESS
  // and this value is discarded, so blocking on an address that never reaches
  // the chain would refuse a launch over a field nobody used.
  const walletCannotBePaid = quoteIsUsdc && walletRequired && creatorProbe === "refuses";
  // AND ONLY THE ANSWER BLOCKS, never the read that is fetching it. `blocked`
  // deliberately does not include "checking", which is the same rule
  // `portalMissing` follows one field up: an in-flight read is not a fault, and
  // a launch button that goes dead whenever an RPC is slow would be a worse
  // failure on this chain than the one this check prevents. The window is small
  // in any case, because `handleSubmit` pins the image to IPFS before it asks
  // for a signature and that round trip outlasts this one several times over.

  const minShareRaw = form.minShareBalance.trim();
  let minShareUnits: bigint | null;
  try {
    minShareUnits = minShareRaw === "" ? 0n : parseUnits(minShareRaw, 18);
  } catch {
    minShareUnits = null;
  }
  const minShareTooLarge = minShareUnits === null || minShareUnits > UINT96_MAX;
  const minShareClamped =
    minShareUnits !== null && minShareUnits > MIN_SHARE_EFFECTIVE_CAP * 10n ** 18n;

  /* -- the opening buy --------------------------------------------- */

  const devBuyRaw = form.devBuy.trim();
  let devBuyAmount: bigint | null;
  try {devBuyAmount = assetAmount(devBuyRaw, selectedAsset.decimals);} catch {devBuyAmount = null;}
  // Legacy payable Portals only accept native USDC; quoted Portals use the asset's raw units.
  const devBuyNative18 = quoteIsUsdc && devBuyAmount !== null ? toNative18(devBuyAmount) : devBuyAmount;
  const devBuyMalformed = devBuyAmount === null;
  const devBuyOverBalance = quoteBalance !== null && devBuyAmount !== null && devBuyAmount > quoteBalance;
  const devBuyLeavesNoGas = typeof balanceUsdc6 === "bigint" &&
    balanceUsdc6 - (quoteIsUsdc ? (devBuyAmount ?? 0n) : 0n) < toUsdc6(LAUNCH_GAS_RESERVE_NATIVE18);
  let valuations = launchValuations(INITIAL_LAUNCH_ASSETS[0]);
  let valuationError = false;
  if (!quoteIsUsdc) {
    try {
      if (!quoteTerms || !sameAsset(quoteTerms.address, selectedAsset.address)) throw new Error("Missing terms");
      valuations = {startFdvUsdc6: assetAmount(quoteTerms.start, selectedAsset.decimals), bondFdvUsdc6: assetAmount(quoteTerms.bond, selectedAsset.decimals)};
      if (valuations.startFdvUsdc6 <= 0n || valuations.bondFdvUsdc6 <= valuations.startFdvUsdc6) throw new Error("Invalid terms");
    } catch {valuationError = true;}
  }
  useEffect(() => {
    let alive = true;
    setQuoteTerms(null); setTermsError("");
    if (!quoteIsUsdc && FUNDING_ROUTES[selectedAsset.address.toLowerCase()]) {
      void fundingQuote(publicClient(), selectedAsset, "0x0000000000000000000000000000000000000000", 1_000_000n).then(q => {
        if (!alive) return;
        setQuoteTerms({address: selectedAsset.address, start: formatUnits(quoteUnitsForUsdc(START_FDV_USDC6, q.sqrtPriceX96, q.usdcFirst), selectedAsset.decimals),
          bond: formatUnits(quoteUnitsForUsdc(BOND_FDV_USDC6, q.sqrtPriceX96, q.usdcFirst), selectedAsset.decimals)});
        // No success message. The numbers are the pool's, not the reader's, and
        // there is nothing here for them to review any more.
      }).catch(() => {
        // The old copy ended "or enter valuations in the paired asset's units",
        // which is now impossible. It says what to do instead.
        if (alive) setTermsError(`Could not read the ${selectedAsset.symbol} price, so this launch cannot be priced yet. Try again in a moment, or pick USDC.`);
      });
    }
    return () => {alive = false;};
  }, [selectedAsset.address, selectedAsset.symbol, selectedAsset.decimals, quoteIsUsdc]);
  const quoteCurve = useMemo(() => valuationError ? null : curveReserves({supply18: SUPPLY, startFdvUsdc6: valuations.startFdvUsdc6,
    tickSpacing: TICK_SPACING, maxUsableTick: MAX_USABLE_TICK, maxTickMove: DEV_BUY_MAX_TICK_MOVE}), [valuations.startFdvUsdc6, valuationError]);

  /// WHAT THE AMOUNT ACTUALLY BUYS, IN SUPPLY.
  ///
  /// 🔴 A DOLLAR FIGURE ON ITS OWN TELLS A CREATOR NOTHING ABOUT THEIR OWN
  /// TOKEN. Typing 100 into this box, they have no way to know whether that is
  /// half a percent of the supply or forty percent of it, and the two are
  /// entirely different launches. The one number they cannot get anywhere else
  /// is the share, so it leads.
  ///
  /// NOT `amount / openingPrice`. The opening buy is a real v4 swap inside the
  /// launch transaction, so it walks the curve it is buying from, and dividing
  /// by the opening price overstates the tokens by more and more as the buy
  /// grows. lib/devBuy.ts carries the derivation and the measurements it agrees
  /// with; everything below just renders its answer.
  ///
  /// Preview and calldata use the same raw quote units, including 18dp assets.
  const devBuyPreview = useMemo(() => {
    if (quoteCurve === null || devBuyAmount === null || devBuyAmount <= 0n) return null;
    return previewDevBuy(quoteCurve, {
      offered6: devBuyAmount,
      supply18: SUPPLY,
      buyTaxBps,
      poolFeePips: POOL_FEE_PIPS,
    });
  }, [devBuyAmount, buyTaxBps, quoteCurve]);

  /// The ticker the figure is denominated in, only once it is one. An empty
  /// ticker would render "38.38M " with a hole in it, and this field is
  /// deliberately reachable before the basics are filled in.
  const devBuyUnit = form.ticker.trim().toUpperCase() || "tokens";

  const basicsMissing = form.name.trim() === "" || form.ticker.trim() === "";
  // A token's imageURI is written at initialize and has no setter, so a launch
  // with no art is permanently art-less. That is precisely the failure this
  // screen exists to prevent, so it blocks rather than warns.
  const imageMissing = image === null;
  const portalMissing = portalState === "missing";

  const blocked =
    !quoteApproved || valuationError ||
    allocError ||
    taxTooHigh ||
    taxTooZero ||
    walletMissing ||
    walletMalformed ||
    walletCannotBePaid ||
    minShareTooLarge ||
    // The two INPUT faults, and neither is a fact about the chain. A balance is
    // deliberately not in this list.
    devBuyMalformed ||
    basicsMissing ||
    imageMissing ||
    portalMissing;

  const busy = phase.kind === "busy";

  /// Name, ticker and image have no inline error of their own, so on a fresh
  /// page the generic line would point at errors that are not on screen yet.
  /// Naming the blocker keeps the disabled button from being a dead end.
  const blockReason = valuationError ? "Enter an opening valuation and a larger milestone in the paired asset." : !quoteApproved ? "The paired asset must be approved on this Portal before launch." : portalMissing
    ? "The Portal address has no code on Arc."
    : basicsMissing
      ? "Name and ticker are required."
      : imageMissing
        ? "A token image is required."
        : blocked
          ? "Resolve the errors above to launch."
          : null;

  /* -- submit ------------------------------------------------------ */

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked || busy || !image) return;

    setTxHash(null);
    // The other end of the funnel. Started minus completed minus failed is the
    // number of people who walked away mid-flow, which no on-chain data shows.
    track("launch_started", {
      buy_tax_bps: buyTaxBps,
      sell_tax_bps: sellTaxBps,
      dev_buy: (devBuyNative18 ?? 0n) > 0n,
    });
    setPhase({kind: "busy", step: "Preparing"});

    // Read by the catch below. `approvalStands` is true while a #6 dev buy's
    // approval has landed and the launch that would spend it has not;
    // `batchRefused` is true once the wallet has refused the one-confirmation
    // batch and this submit has fallen back to two transactions.
    let approvalStands = false;
    let batchRefused = false;
    try {
      // 1. Wallet and chain, before anything irreversible or billable.
      // The CHOSEN provider, not window.ethereum. See lib/providers.ts.
      const wc = walletClient(chosen?.provider);
      const pc = publicClient();
      const [addr] = await wc.requestAddresses();
      await ensureArc(wc);
      const assertLaunchContext = async () => {
        const [current] = await wc.getAddresses();
        if (!current || !sameAsset(current, addr) || !activeContext.current.account || !sameAsset(activeContext.current.account, addr)
          || !sameAsset(activeContext.current.asset.address, selectedAsset.address) || await wc.getChainId() !== arc.id) throw new Error("Wallet or paired asset changed. Review the form and try again.");
        // 🔴 THE SAME EXEMPTION AS THE PICKER, AND IT MATTERS MORE HERE.
        // This runs in the seconds before a launch is signed. USDC is the
        // Portal's `defaultQuoteAsset` and `revokeQuote` reverts
        // `DefaultQuoteNotRevocable()` for it, so the read has one possible
        // answer and one possible failure, and the failure aborts a launch the
        // chain would have accepted. Every other asset is still re-checked here
        // rather than trusted from the tile, because any of those CAN be revoked
        // between choosing one and signing.
        const [approved, decimals] = await Promise.all([
          sameAsset(selectedAsset.address, ARC.USDC)
            ? Promise.resolve(true)
            : pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: launchAssetAbi, functionName: "quoteApproved", args: [selectedAsset.address]}),
          pc.readContract({address: selectedAsset.address, abi: launchAssetAbi, functionName: "decimals"}),
        ]);
        if (decimals !== selectedAsset.decimals) throw new Error("Asset decimals changed. Reload and review the amounts.");
        if (!approved) throw new Error("This paired asset is no longer approved. No launch was sent.");
      };
      await assertLaunchContext();
      // `addr` is re-read here rather than taken from the shared context on
      // purpose, and that has not changed: this is the address the launch is
      // signed with, and it must come from the wallet at the moment of signing.
      // What went is the `setAccount(addr)` that used to follow, which was this
      // component pushing the wallet's answer into state it no longer owns. The
      // context learns an account change from `accountsChanged`, and reaching
      // this line at all requires the button below to have been enabled, which
      // requires an account already.

      // 1b. WHICH LAUNCH THIS PORTAL TAKES, asked before anything is pinned
      //     or signed. #5 takes the dev buy as `msg.value`. #6 is not
      //     payable, pulls the dev buy as USDC with `transferFrom`, and its
      //     params carry two more fields. The Portal says which it is through
      //     `LAUNCH_STRUCT_WORDS()` - 10 on #5, 11 on #6 - and nothing is
      //     guessed: no answer, or one this page does not know, sends nothing.
      //     A wrong guess could not launch anyway, because the two launches
      //     have different selectors, but it would fail as a bare revert after
      //     the image had been pinned.
      setPhase({kind: "busy", step: "Reading the Portal"});
      const shape = await pc
        .readContract({address: ARGUS_LAUNCH_PORTAL, abi: structWordsAbi, functionName: "LAUNCH_STRUCT_WORDS"})
        .then((words) => recordShape(Number(words)))
        .catch(() => null);
      if (shape !== "bonded" && shape !== "quoted") {
        throw new Error(
          shape === null
            ? "Could not read which launch this Portal takes, so nothing was sent. Try again in a moment."
            : "This Portal takes a launch this page does not know, so nothing was sent."
        );
      }
      const quoted = shape === "quoted";
      if (!quoted && !quoteIsUsdc) throw new Error("This Portal only supports USDC launches.");

      // 🔴 WHICH LINE, AND IT IS A SEPARATE QUESTION FROM THE WIDTH. Portal #6
      //     and Portal #7 BOTH answer 11, so `shape` cannot tell them apart and
      //     their `launch` selectors differ. `registry()` answers on #7 and
      //     reverts on #6; it was asked in the load effect, beside the terms,
      //     because what it leads to - the payout asset - has to be on SCREEN
      //     before it can be sent.
      //
      //     A FAILED READ STOPS THE LAUNCH RATHER THAN ASSUMING #6. Assuming
      //     would encode #6's selector against #7, which reverts, or send #7's
      //     `expectConvert` to a Portal that has no such field.
      //     "checking" counts as unread: an effect that has not landed is not
      //     evidence that this is #6.
      if (portalLine !== "six" && portalLine !== "seven") {
        throw new Error(
          "Could not read which Portal this is, so nothing was sent. Reload the page and try again."
        );
      }
      // 🔴 THE PAYOUT COMES FROM THE READ THAT FED THE SCREEN, NOT FROM A
      //     FRESH ONE HERE, and that is the whole point of `expectConvert`. The
      //     keep-list flip is instant, so re-reading it at signing time would
      //     make the page agree with the chain by construction and the Portal
      //     could never refuse - which is exactly the surprise the field exists
      //     to prevent. See lib/portal7.ts.
      const p7 = portalLine === "seven" ? payout : null;
      if (portalLine === "seven" && p7 === null) {
        throw new Error(
          "Could not read what this launch pays out in, so nothing was sent. Reload the page and try again."
        );
      }

      // 2. Art. The launch does NOT proceed if this fails: `imageURI` is fixed
      //    at initialize, so "launch anyway" would mint a permanently art-less
      //    token, which is worse than not launching.
      const wantDescription = form.description.trim();
      let art =
        pinned && pinned.file === image.file && pinned.description === wantDescription
          ? pinned
          : null;
      if (!art) {
        setPhase({kind: "busy", step: "Pinning image to IPFS"});
        const {uri, cid} = await pinImage(image.file, wantDescription);
        art = {file: image.file, description: wantDescription, uri, cid};
        setPinned(art);
      }

      // 3. Params. Field order lives in `portalAbi` above; this object is keyed
      //    by name, so the two cannot silently disagree about position.
      //
      //    🔴 FLAT, AND WITH NO CREATOR WALLET. The hooked Portal takes the
      //    creator from `msg.sender` (`ArgusV4HookedPortal:1027` and `:1191`),
      //    so there is no address to pass and no way to send the creator share
      //    somewhere the launching wallet is not. `bondFdvUsdc6`, `taxDuration`
      //    and `minimumShareBalance` are gone from the launch entirely: the
      //    first has no bonding on this line, and the last lives in the reward
      //    registry, written by the step below rather than passed here.
      const params = {
        name: form.name.trim(),
        symbol: form.ticker.trim(),
        totalSupply: SUPPLY,
        startFdvUsdc6: valuations.startFdvUsdc6,
        bondFdvUsdc6: valuations.bondFdvUsdc6,
        buyTaxBps,
        sellTaxBps,
        creatorBps,
        burnBps,
        dividendBps,
        liquidityBps,
      } as const;

      const meta = {
        imageURI: art.uri,
        website: normaliseUrl(form.website),
        twitter: normaliseHandle(form.x),
        telegram: normaliseTelegram(form.telegram),
        // Rides the event, is never stored, and is the reason `V4TokenMeta`
        // grew a fifth field on this line.
        description: wantDescription,
      } as const;

      // A fresh 32 bytes per attempt. The Portal grinds from
      // `keccak(creator, salt)` for an address with no pool already on it, so a
      // retry after `LaunchGriefed` or `PoolMispriced` must not reuse the seed
      // that just lost.
      const salt = toHex(crypto.getRandomValues(new Uint8Array(32)));

      // 4. THE REWARD MODE, WRITTEN BEFORE THE LAUNCH AND ONLY WHEN NEEDED.
      //
      //    A launch with `dividendBps != 0` reverts unless this creator already
      //    carries a reward mode in THIS line's registry, and the Portal cannot
      //    say which of its reasons applied. Day-one population is zero, so
      //    every creator hits this on their first dividend launch.
      //
      //    The registry is DERIVED from the Portal rather than named here, so
      //    it cannot be written into the hookless line's registry by mistake -
      //    being configured there does not count here.
      if (dividendBps > 0) {
        setPhase({kind: "busy", step: "Checking your reward mode"});
        const tokenImpl = await pc.readContract({
          address: ARGUS_LAUNCH_PORTAL,
          abi: portalAbi,
          functionName: "tokenImpl",
        });
        const registry = await pc.readContract({
          address: tokenImpl,
          abi: portalAbi,
          functionName: "launchConfig",
        });
        const [mode] = await pc.readContract({
          address: registry,
          abi: portalAbi,
          functionName: "configFor",
          args: [addr],
        });
        // 0 is RewardMode.NONE. Anything else is a mode this creator already
        // chose, and it is NOT overwritten: a creator who picked IN_KIND on a
        // previous launch keeps it.
        if (Number(mode) === 0) {
          setPhase({kind: "busy", step: "Set your reward mode", note: "One transaction, once per wallet."});
          const cfgSim = await pc.simulateContract({
            address: registry,
            abi: portalAbi,
            functionName: "setConfig",
            // QUOTE: dividends paid in USDC. `minimumShareBalance` is the
            // holder floor, and it lives here rather than on the launch.
            args: [{mode: 1, minimumShareBalance: minShareUnits ?? 0n}],
            account: addr,
          });
          await assertLaunchContext();
          const cfgHash = await wc.writeContract(cfgSim.request);
          await pc.waitForTransactionReceipt({hash: cfgHash});
        }
      }

      // 5. THE HOOK SALT, MINED SERVER-SIDE, AND THERE IS NO DEFAULT.
      //
      //    The hook's constructor refuses to exist at an address whose low 14
      //    bits are not 0x2044, so an unmined salt does not open an untaxed
      //    pool - it REVERTS. The miner reads the Portal for the splitter
      //    address and the init code hash rather than rebuilding either, and
      //    then asks the Portal to agree with what it found, so a stale hash is
      //    refused here with a sentence instead of on chain as a bare
      //    `HookDeployFailed()`.
      //
      //    🔴 THE TOKEN SALT IS FIXED FIRST AND IS AN INPUT TO THIS. The
      //    splitter's address derives from (creator, tokenSalt) and the
      //    splitter's address is inside the hook's init code, so mining before
      //    the token salt is settled mines for a hook that this launch will
      //    never deploy.
      setPhase({kind: "busy", step: "Mining the hook address"});
      const mineRes = await fetch("/api/hook-salt", {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({
          portal: ARGUS_LAUNCH_PORTAL,
          creator: addr,
          tokenSalt: salt,
          // BOTH, because both enter the hook's creation code and therefore
          // its address. Mining against one rate and launching with the
          // other produces a salt the Portal refuses.
          buyTaxBps,
          sellTaxBps,
          // #6 ONLY, FOR THE SAME REASON. Its hook's creation code carries the
          // launch's quote, so the miner reads #6's four-argument hash with
          // the quote this launch will send. Absent on #5, whose hooks bake in
          // the quote that Portal pinned.
          ...(quoted ? {quoteAsset: selectedAsset.address} : {}),
        }),
      });
      const mined = await mineRes.json();
      if (!mineRes.ok || !mined?.hookSalt) {
        throw new Error(
          mined?.detail ?? mined?.error ?? "The hook address could not be mined, so nothing was sent."
        );
      }
      const hookSalt = mined.hookSalt as `0x${string}`;

      // 5b. HOW THE DEV BUY IS APPROVED, #6 ONLY, AND ONLY WHAT IS MISSING.
      //
      //     #6 pulls the dev buy with `transferFrom(creator, portal, amount)`,
      //     so the Portal needs an allowance on USDC first. The allowance is
      //     READ before one is asked for, so a creator retrying a launch that
      //     never landed already has it and is not asked to sign it twice. It
      //     is EXACTLY the dev buy, never a standing approval - see
      //     `approvalShortfall`. After the mine rather than before it, so a
      //     salt that cannot be mined costs no signature.
      //
      //     In the quote's own 6dp, floored through `toUsdc6`. That loses
      //     nothing the form lets through: `devBuyDust` already refuses any
      //     amount under one 6dp unit, and whatever part of a larger amount
      //     sits below 0.000001 USDC is left unspent rather than rounded up.
      //
      //     WHEN AN APPROVAL IS NEEDED, THE WALLET IS ASKED WHETHER IT CAN SEND
      //     IT AND THE LAUNCH AS ONE. The owner kept the contract as it is,
      //     approve then launch, and had the site bundle the two where the
      //     wallet can: EIP-5792's `wallet_sendCalls`, one confirmation, both
      //     calls landing or neither. The choice is `devBuyPath`, where a test
      //     holds it; this only gathers its three inputs. The wallet is not
      //     asked at all when nothing needs approving, so a launch with no dev
      //     buy never meets the question.
      const devBuyQuote = devBuyAmount ?? 0n;
      let path: DevBuyPath = "launch";
      if (quoted && devBuyQuote > 0n) {
        setPhase({kind: "busy", step: `Checking your ${selectedAsset.symbol} approval`});
        const [allowance, balance] = await Promise.all([
          pc.readContract({
            address: selectedAsset.address,
            abi: quoteTokenAbi,
            functionName: "allowance",
            args: [addr, ARGUS_LAUNCH_PORTAL],
          }),
          pc.readContract({address: selectedAsset.address, abi: quoteTokenAbi, functionName: "balanceOf", args: [addr]}),
        ]);
        // THE BALANCE, READ FRESH OFF THE TOKEN THE DEV BUY IS PULLED FROM,
        // before anything is signed. The form only warns on a balance
        // (`devBuyOverBalance`), on purpose, because its figure can be stale;
        // this is the moment it becomes a fact. #5 gets this from its
        // simulation, which carries the dev buy as `value`. #6 cannot: the
        // two-step path simulates the launch only after the approval is
        // signed, and the batch's pre-flight runs with no dev buy at all. So
        // without this, a creator short of the dev buy would sign an approval
        // for nothing, or send a batch that can only revert.
        if (balance < devBuyQuote) {
          throw new Error(`Your wallet holds less ${selectedAsset.symbol} than the dev buy. Fund it first, lower the amount or leave it empty.`);
        }
        let atomic: AtomicSupport = "unsupported";
        if (approvalShortfall(allowance, devBuyQuote)) {
          // Asked for Arc by id through the raw request rather than viem's
          // `getCapabilities({chainId})`, which returns the one chain's entry
          // and drops the `0x0` entry a wallet files all-chain support under;
          // `atomicSupportOn` reads both. A wallet without the method throws,
          // and one that never answers gets ten seconds rather than the
          // launch. Either reads as unsupported, which costs a creator one
          // extra confirmation and nothing else.
          const capabilities = await Promise.race([
            wc.request({method: "wallet_getCapabilities", params: [addr, [toHex(arc.id)]]}),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
          ]).catch(() => null);
          atomic = atomicSupportOn(capabilities, arc.id);
        }
        path = devBuyPath({devBuy: devBuyQuote, allowance, atomic});
      }

      // 6. THE LAUNCH, BY THE PATH ABOVE. Every path ends by handing step 7
      //    the same two things: the token address the simulation predicted,
      //    and the logs to read the Portal's own answer from.
      let landed: {predicted: Address; logs: readonly ReceiptLog[]} | null = null;

      // 6a. ONE CONFIRMATION: [approve, launch] as one atomic batch.
      //
      //     🔴 THE PRE-FLIGHT SIMULATES THE LAUNCH WITH NO DEV BUY. The real
      //     launch cannot be simulated here: the allowance is short by
      //     definition on this path, so its `transferFrom` would revert the
      //     simulation of a batch that would succeed. At zero the simulation
      //     still checks everything the creator's inputs decide - the salt,
      //     the hook salt, the allocation, the reward mode, the ticks - and
      //     still predicts the token address, which comes from the creator and
      //     the salt and not from the buy. What only the dev-buy leg can fail
      //     on is covered twice: its likeliest failure, a balance that cannot
      //     cover it, was refused in 5b off a fresh read before anything was
      //     signed, and a leg that fails anyway fails the WHOLE batch,
      //     approval included, because it is sent atomic.
      if (path === "batch") {
        setPhase({kind: "busy", step: "Checking the launch"});
        const preflight = p7
          ? await pc.simulateContract({
              address: ARGUS_LAUNCH_PORTAL,
              abi: portal7PortalAbi,
              functionName: "launch",
              args: [
                portal7LaunchParams(params, 0n, selectedAsset.address, p7.expectConvert),
                meta,
                salt,
                hookSalt,
              ],
              account: addr,
            })
          : await pc.simulateContract({
              address: ARGUS_LAUNCH_PORTAL,
              abi: quotedPortalAbi,
              functionName: "launch",
              args: [quotedLaunchParams(params, 0n, selectedAsset.address), meta, salt, hookSalt],
              account: addr,
            });
        setPhase({
          kind: "busy",
          step: "Confirm in your wallet",
          note: "One confirmation approves the dev buy and launches.",
        });
        // `forceAtomic` is what rules out a batch failing half way for a wallet
        // that honours it: viem sends `atomicRequired: true`, and a wallet that
        // cannot keep that promise has to refuse the batch rather than send the
        // two calls one after the other.
        //
        // 🔴 ANY REFUSAL BUT THE CREATOR'S FALLS BACK TO TWO TRANSACTIONS, IN
        // THIS SAME SUBMIT. What makes that safe is the chain, not the wallet:
        // the fallback launches with the SAME token salt, and the Portal
        // reverts `LaunchGriefed` when `predictSplitter(creator, salt)` already
        // has code. So a wallet that errored AFTER sending the batch still
        // cannot turn one submit into two tokens. `isRejection` is the
        // creator's no, and it stops everything. A creator declining the
        // account upgrade a `ready` wallet asks for (5750) is not that: it is a
        // no to the upgrade, and the two plain transactions need none.
        await assertLaunchContext();
        const sent = await wc
          .sendCalls({
            account: addr,
            forceAtomic: true,
            calls: p7
              ? portal7LaunchBatch({
                  portal: ARGUS_LAUNCH_PORTAL,
                  quote: selectedAsset.address,
                  devBuy: devBuyQuote,
                  params,
                  meta,
                  salt,
                  hookSalt,
                  // The value the page SHOWED, carried from the load effect.
                  expectConvert: p7.expectConvert,
                })
              : quotedLaunchBatch({
                  portal: ARGUS_LAUNCH_PORTAL,
                  quote: selectedAsset.address,
                  devBuy: devBuyQuote,
                  params,
                  meta,
                  salt,
                  hookSalt,
                }),
          })
          .catch((err: unknown) => {
            if (isRejection(err)) throw err;
            return null;
          });
        if (sent) {
          setPhase({kind: "busy", step: "Launching", note: "Waiting for the approval and the launch to be mined."});
          // Timed, for the reason the receipt wait below gives. A failed batch
          // RESOLVES here rather than throwing, and `batchOutcome` reads it;
          // only the timeout throws, and it arrives as null.
          const outcome = batchOutcome(
            await wc
              .waitForCallsStatus({id: sent.id, timeout: 120_000, pollingInterval: 1_000})
              .catch(() => null)
          );
          if (outcome.kind === "failed") {
            throw new Error(
              "The approval and the launch failed together, so nothing was approved and nothing was launched."
            );
          }
          if (outcome.kind === "approvedOnly") {
            approvalStands = true;
            throw new Error(`Your wallet landed the ${selectedAsset.symbol} approval but not the launch, so no token was created.`);
          }
          if (outcome.kind === "unknown") {
            throw new Error(
              "The launch was sent but we could not confirm it from here. Check your wallet's activity to see whether it landed before launching again. Sending it twice would create two tokens."
            );
          }
          // A wallet may report success with no receipts, so there may be no
          // hash to link. The token then comes from the prediction.
          if (outcome.hash) setTxHash(outcome.hash);
          landed = {predicted: preflight.result, logs: outcome.logs};
        } else {
          batchRefused = true;
          path = "approve-then-launch";
        }
      }

      // 6b. TWO CONFIRMATIONS: the approval on its own, for a wallet that
      //     cannot batch and for one that just refused to.
      if (path === "approve-then-launch") {
        setPhase({
          kind: "busy",
          step: `Approve ${selectedAsset.symbol} for the dev buy`,
          note: batchRefused
            ? "Your wallet could not bundle this, so the launch follows as a second step."
            : "Lets the Portal take exactly this amount.",
        });
        const approveSim = await pc.simulateContract({
          address: selectedAsset.address,
          abi: quoteTokenAbi,
          functionName: "approve",
          args: [ARGUS_LAUNCH_PORTAL, devBuyQuote],
          account: addr,
        });
        await assertLaunchContext();
        const approveHash = await wc.writeContract(approveSim.request);
        // The wallet is asked first and the wait is timed, for the reason
        // the launch's own receipt wait gives below.
        const approved = await (walletPublicClient(chosen?.provider) ?? pc)
          .waitForTransactionReceipt({hash: approveHash, timeout: 120_000})
          .catch(() => null);
        if (!approved || approved.status !== "success") {
          throw new Error(`The ${selectedAsset.symbol} approval did not confirm. Check the transaction before retrying.`);
        }
        // From here until the launch lands, a failure leaves this approval
        // standing, and the catch tells the creator so.
        approvalStands = true;
      }

      // 6c. THE LAUNCH ON ITS OWN, for every path but a batch that landed.
      if (!landed) {
        // Simulate first. This is where a revert becomes a NAME instead of a
        // failed transaction the creator has already paid for. `account` is
        // passed because the salt grind keys off `msg.sender`, so simulating
        // anonymously would predict a different token address.
        setPhase({kind: "busy", step: "Checking the launch"});
        let hash: Hex;
        let predicted: Address;
        if (p7) {
          // #7. #6's launch with `expectConvert` appended, so the selector
          // differs and this encoding cannot reach #6 by accident. Not payable
          // either: the dev buy rides `devBuyQuote` and was approved above.
          const sim = await pc.simulateContract({
            address: ARGUS_LAUNCH_PORTAL,
            abi: portal7PortalAbi,
            functionName: "launch",
            args: [
              portal7LaunchParams(params, devBuyQuote, selectedAsset.address, p7.expectConvert),
              meta,
              salt,
              hookSalt,
            ],
            account: addr,
          });
          setPhase({kind: "busy", step: "Confirm in your wallet"});
          await assertLaunchContext();
          hash = await wc.writeContract(sim.request);
          predicted = sim.result;
        } else if (quoted) {
          // #6. NO `value`, AND ITS ABSENCE IS THE POINT: `launch` is not
          // payable, so a value would revert it. The dev buy rides
          // `devBuyQuote` and was approved above, and zero there runs no dev
          // buy at all, exactly as a zero `msg.value` does on #5.
          const sim = await pc.simulateContract({
            address: ARGUS_LAUNCH_PORTAL,
            abi: quotedPortalAbi,
            functionName: "launch",
            args: [quotedLaunchParams(params, devBuyQuote, selectedAsset.address), meta, salt, hookSalt],
            account: addr,
          });
          setPhase({kind: "busy", step: "Confirm in your wallet"});
          await assertLaunchContext();
          hash = await wc.writeContract(sim.request);
          predicted = sim.result;
        } else {
          const sim = await pc.simulateContract({
            address: ARGUS_LAUNCH_PORTAL,
            abi: portalAbi,
            functionName: "launch",
            args: [params, meta, salt, hookSalt],
            account: addr,
            // 🔴 `msg.value` IS THE OPENING BUY. This was a hardcoded `0n`
            // under a comment saying this screen offered none, and that stopped
            // being true when the field above shipped.
            //
            // An empty field is still exactly the old launch, and by the
            // contract's own construction rather than by resemblance: `launch`
            // reaches the buy only through `if (msg.value != 0)
            // ArgusV4DevBuy.devBuy(...)`, so a zero here does not run a cheaper
            // dev buy, it runs none.
            //
            // STATED ON THE SIMULATION, WHICH IS WHERE IT EARNS ITS SECOND JOB.
            // The value rides `sim.request` into `writeContract`, so it is
            // written once and the two cannot disagree - and an amount the
            // wallet cannot actually cover fails HERE, as a message, instead of
            // at the wallet after the image has already been pinned and paid for.
            value: devBuyNative18 ?? 0n,
          });
          setPhase({kind: "busy", step: "Confirm in your wallet"});
          await assertLaunchContext();
          hash = await wc.writeContract(sim.request);
          predicted = sim.result;
        }
        setTxHash(hash);

        setPhase({kind: "busy", step: "Launching", note: "Waiting for the transaction to be mined."});
        /*
         * The WALLET is asked about the wallet's own transaction, and the wait is
         * TIMED. Nothing else in this handler changes.
         *
         * This was `pc.waitForTransactionReceipt({hash})` with no timeout: our
         * proxy is one upstream behind /api/rpc, and a single `null` for a receipt
         * that exists leaves the wait polling forever with nothing to stop it. The
         * screen then sits on "Launching" while the wallet has long since shown
         * the transaction mined. The wallet broadcast it, so it is the one witness
         * guaranteed to have it; the proxy stays as the fallback rather than the
         * only asker.
         *
         * 120s rather than the swap paths' 90s. A launch deploys the parts, opens
         * the pool and mints the position - the heaviest transaction this pad
         * sends - and the cost of giving up early is worse here than on a swap,
         * because the reader's next instinct is to press launch again and that
         * would create a second token.
         */
        const receiptOn = walletPublicClient(chosen?.provider) ?? pc;
        const receipt = await receiptOn
          .waitForTransactionReceipt({hash, timeout: 120_000})
          .catch(() => null);
        if (!receipt) {
          // Unknown either way, so nothing is said about the approval either:
          // if the launch landed, it spent it.
          approvalStands = false;
          throw new Error(
            "The launch was sent but we could not confirm it from here. Open the transaction to see whether it landed before launching again - sending it twice would create two tokens."
          );
        }
        if (receipt.status !== "success") {
          // A revert undoes the dev buy's `transferFrom`, so an approval made
          // for it still stands, and the catch still says so.
          throw new Error("The launch transaction reverted on chain. No token was created.");
        }
        approvalStands = false;
        landed = {predicted, logs: receipt.logs};
      }

      // 7. The token address, from the Portal's own log. Filtered by EMITTER
      //    first: a launch also emits the pool's Initialize and Mint, four
      //    ERC-20 Transfers and the position NFT's, and trying to decode each
      //    as TokenCreated is a try/catch storm that can only get luckier than
      //    it deserves. A batch's logs come from the wallet's call receipts,
      //    which type `topics` as a plain array, hence the cast.
      let token: Address | null = null;
      for (const log of landed.logs) {
        if (log.address.toLowerCase() !== ARGUS_LAUNCH_PORTAL.toLowerCase()) continue;
        try {
          const ev = decodeEventLog({
            abi: portalAbi,
            eventName: "TokenCreated",
            data: log.data,
            topics: log.topics as [Hex, ...Hex[]],
          });
          token = ev.args.token;
          break;
        } catch {
          // Another Portal event from the same launch (PartsDeployed, CurveOpened).
        }
      }

      const launched = token ?? landed.predicted;

      // 🔴 THE CREATOR GOES TO THEIR TOKEN NOW. This used to end here, on
      // /create, with a link out to the block explorer, because
      // /token/[address] was served from a block of placeholder constants -
      // a name, a price chart, a holder count - that rendered under WHATEVER
      // address was in the URL. That is fixed: the route reads every figure
      // from a contract at request time (app/token/[address]/chain.ts) and
      // renders an absence where it cannot, so there is nothing left to
      // protect a new creator from.
      //
      // THE DONE PANEL IS SET FIRST AND DELIBERATELY, and it is not
      // redundant with this. `push` is a navigation, not a jump: the
      // destination is a server component that reads the chain before it can
      // render, so the panel below is what stands in the meantime, and it is
      // the only thing holding the transaction hash - the token page knows
      // the token, not the transaction that made it.
      setPhase({kind: "done", token: launched});
      // The shape of what people actually launch, and it is the single most
      // useful event on the site: which allocation, what taxes, whether the
      // creator opened with a buy. Token address is public and identifies an
      // asset; the dev buy is bucketed because an exact figure beside a
      // timestamp narrows a trade to one wallet on a public chain.
      track("launch_completed", {
        token: launched,
        buy_tax_bps: buyTaxBps,
        sell_tax_bps: sellTaxBps,
        creator_bps: creatorBps,
        burn_bps: burnBps,
        dividend_bps: dividendBps,
        liquidity_bps: liquidityBps,
        dev_buy: (devBuyNative18 ?? 0n) > 0n,
        dev_buy_bucket: quoteIsUsdc ? usdBucket(Number(devBuyAmount ?? 0n) / 1_000_000) : "non-usdc",
      });
      if (quoteIsUsdc) router.push(`/token/${launched}`);
    } catch (err) {
      // `LaunchGriefed` after a refused batch is the one revert that may mean
      // the batch DID land: the fallback reused its salt, which is the guard
      // against a second token, and the guard firing is what this reads. The
      // usual copy says "submit again", which here could make that second
      // token, so this is the one place it is not used.
      const mayHaveLanded = batchRefused && revertName(err) === "LaunchGriefed";
      const said = mayHaveLanded
        ? "Your wallet may have launched this token already from the bundled request. Check your wallet's activity before launching again."
        : launchErrorMessage(err);
      // An approval that landed on its own is the one thing a failed launch
      // leaves behind, and a creator told "nothing was launched" after signing
      // one would not believe the rest of the sentence. Not said beside the
      // warning above: an invitation to retry is the opposite of its point.
      const message =
        approvalStands && !mayHaveLanded
          ? `${said} Your ${selectedAsset.symbol} approval stands, so retrying the same dev buy asks only for the launch.`
          : said;
      // WHY launches fail is the question this answers, and it is the one the
      // funnel cannot: a drop-off between started and completed says nothing
      // about whether the wallet was rejected, the chain refused the params, or
      // we shipped a bad encoding. The message is ours - launchErrorMessage
      // maps to a fixed set of strings - so no wallet or user text reaches GA.
      track("launch_failed", {reason: message.slice(0, 100)});
      setPhase({kind: "error", message});
    }
  };

  /* ---------------------------------------------------------------- */

  return (
    <main className="mx-auto max-w-[720px] px-4 sm:px-10 pb-24 pt-14">
      <header className="mb-10">
        {/* The kicker was "Board the ark". What replaces it is the half of
            the promise that belongs on THIS page: a creator standing here is
            weighing whether anyone can stop them, and the answer is the same
            one that makes the board worth watching. */}
        <p className="mb-3 text-[10px] uppercase tracking-[0.09em] text-gold">Open to anyone</p>
        <h1 className="font-display text-[40px] leading-[1.05] text-bone">Launch a token</h1>
        <p className="mt-3 text-[15px] text-muted">Anyone can launch, everyone can watch.</p>

        {/* 🔴 THE "10% to treasury / 90% to creators" LINE WAS HERE AND IS
            GONE BY REQUEST. It stated the Portal's LP fee split, read off the
            Portal rather than typed, and it was accurate. It is not needed on
            the page where someone is deciding what to launch.

            🔴 AND THE READ BEHIND IT WENT WITH IT. This line was the ONLY
            consumer of the `terms` state, so once it was gone the two
            TOTAL_FEE_FLOOR_BPS / treasuryBps calls on every /create load fed
            nothing. A first draft of this comment claimed `terms` was "still
            read and still used below"; it was not, and leaving the state in
            would have been two wasted contract reads per page view. If it ever
            comes back,
            read it off the Portal the way this did rather than hardcoding a
            number: it is a Portal immutable with no setter, and a typed copy
            would be wrong for any Portal that ships with a different one. */}

        {/* 🔴 WHAT THIS LAUNCH PAYS OUT IN, ON SCREEN BEFORE IT IS SIGNED.
            Portal #7 pays out in USDC for a quote that is not keep-listed, and
            the Safe can flip that list at any moment - so the value shown here
            is the value sent as `expectConvert`, and a flip between reading this
            line and signing refuses the launch instead of quietly changing what
            everyone is paid in. Nothing renders on #6, which has no such
            choice. */}
        {payout && (
          <p className="mt-3 text-[13px] text-muted">
            {payoutNote({quoteSymbol: selectedAsset.symbol, payoutSymbol: payout.symbol})}
          </p>
        )}

        {portalState === "missing" && (
          <p
            role="alert"
            className="mt-4 rounded-[6px] border border-loss/40 bg-nav px-3 py-2 text-[13px] leading-relaxed text-loss"
          >
            No contract at {short(ARGUS_LAUNCH_PORTAL)} on Arc. Launching is disabled until the Portal
            address is updated.
          </p>
        )}
        {portalState === "unreachable" && (
          <p className="mt-4 text-[12px] text-muted">
            Could not reach an Arc RPC to read the pad terms. The launch itself will still be
            checked before it is sent.
          </p>
        )}
      </header>

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {/* 1 ---------------------------------------------------------- */}
        <Section>
          <div className="grid gap-5 sm:grid-cols-[1fr_180px]">
            <Field label="Name">
              <input
                type="text"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Arcadia"
                maxLength={32}
                className={inputClass}
              />
            </Field>
            <Field label="Ticker">
              <input
                type="text"
                value={form.ticker}
                // Uppercased and whitespace-stripped at the source. Tickers are
                // shouted everywhere the site renders them, and a ticker
                // containing a space is not a ticker.
                onChange={(e) => set("ticker", e.target.value.toUpperCase().replace(/\s/g, ""))}
                placeholder="ARCADIA"
                maxLength={10}
                className={`${inputClass} font-display text-[17px] tracking-[0.04em]`}
              />
            </Field>
          </div>


          {/* AFTER NAME AND TICKER, BEFORE THE IMAGE AND THE SOCIALS. It is the
              second thing a creator knows about their token and the first thing
              a reader wants after the name, so it sits where the eye already is
              rather than at the end of a form. */}
          <Field label="Description" className="mt-5">
            <textarea
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              placeholder="A short description of the token"
              maxLength={280}
              rows={3}
              // `resize-y`: a description can be one line or five and the box
              // should not fight either, but horizontal resize would break the
              // grid it sits in.
              className={`${inputClass} resize-y leading-relaxed`}
            />
            <p className="mt-1.5 text-right text-[11px] tabular-nums text-muted">
              {form.description.length}/280
            </p>
          </Field>

          <Field label="Token image" className="mt-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                applyFile(e.dataTransfer.files[0] ?? null);
              }}
              // Wraps rather than crushing the filename to a few pixels once the
              // 64px thumb and both buttons have taken their width on a phone.
              className={`flex flex-wrap items-center gap-3 rounded-[6px] border border-dashed px-3 py-2.5 transition-colors ${
                dragging ? "border-gold bg-page" : "border-line bg-page"
              }`}
            >
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element -- blob: preview of a
                // local file, never a remote asset, so next/image has nothing to optimise.
                <img
                  src={image.url}
                  alt=""
                  // Bigger than the empty slot on purpose. Before choosing, that
                  // square is a drop target; after choosing it is the artwork the
                  // creator is deciding whether to keep, and it goes on chain
                  // permanently. 64px is too small to judge one at.
                  className="h-14 w-14 shrink-0 rounded-[6px] border border-line object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border border-line bg-card text-[15px] text-gold">
                  &#9633;
                </div>
              )}

              {/* A real min-width, not min-w-0: shrinking to nothing would let the
                  row stay on one line and truncate the filename to a few pixels
                  instead of wrapping the buttons underneath it. */}
              <div className="min-w-[150px] flex-1">
                {/* `truncate` ONLY on the filename, which is the case it was
                    written for: a name of arbitrary length has to end somewhere
                    and an ellipsis is the honest way to end it. Applied to the
                    prompt as well it clipped a fixed string that is only just
                    too long - 206px of text in 205px at a 320px viewport - so
                    the phone that most needs the instruction read "Drop an
                    image, or choose a f...". The prompt now wraps instead, which
                    costs a line on the narrowest screens and nothing anywhere
                    else. */}
                <p className={`text-[14px] text-bone ${image ? "truncate" : ""}`}>
                  {image ? image.name : "Drop an image, or choose a file"}
                </p>
              </div>

              <div className="flex shrink-0 gap-3">
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  disabled={busy}
                  className={ghostBtn}
                >
                  {image ? "Replace" : "Choose"}
                </button>
                {image && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      applyFile(null);
                      if (fileInput.current) fileInput.current.value = "";
                    }}
                    className={ghostBtn}
                  >
                    Remove
                  </button>
                )}
              </div>

              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={(e) => applyFile(e.target.files?.[0] ?? null)}
              />
            </div>
            {/* BELOW THE BOX, NOT INSIDE IT. Three stacked lines of guidance beside
                a 64px thumbnail made the image the tallest control on the card,
                which is backwards: it is one decision out of six. The permanence
                warning still gets its own line, because it is the only
                irreversible thing on this screen and at the tail of a paragraph
                it reads as filler. */}
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              Square, 400px or larger. PNG, JPG, GIF or WebP.
            </p>
          </Field>

          {imageFault && <ErrorLine>{imageFault}</ErrorLine>}

          {/* The CID, surfaced because it is the one thing a creator can check
              for themselves - paste it into any gateway and confirm their own
              art pinned - before committing money to a launch. */}
          {pinned && image && pinned.file === image.file && pinned.description === form.description.trim() && (
            <p className="mt-2 text-[12px] text-muted">
              Pinned.{" "}
              {pinned.cid ? (
                <a
                  href={`https://ipfs.io/ipfs/${pinned.cid}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={`text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
                >
                  {pinned.cid}
                </a>
              ) : (
                pinned.uri
              )}
            </p>
          )}

          {/* SOCIALS LAST. They are optional, they are the only fields
              here that can be changed after launch by changing the account
              they point at, and putting them above the image pushed the one
              irreversible decision on this card below the fold. */}
          <div className="mt-5 grid gap-5 sm:grid-cols-3">
            <Field label="Website (optional)">
              <input
                type="text"
                inputMode="url"
                value={form.website}
                onChange={(e) => set("website", e.target.value.trim())}
                placeholder="https://arcadia.com"
                maxLength={100}
                className={inputClass}
              />
            </Field>
            <Field label="X (optional)">
              <input
                type="text"
                value={form.x}
                // Accepts @handle, a bare handle, or a full URL; normalising is
                // left to submit so the field never fights the person typing.
                onChange={(e) => set("x", e.target.value.trim())}
                placeholder="x.com/arcadia"
                maxLength={100}
                className={inputClass}
              />
            </Field>
            <Field label="Telegram (optional)">
              <input
                type="text"
                value={form.telegram}
                onChange={(e) => set("telegram", e.target.value.trim())}
                placeholder="t.me/arcadia"
                maxLength={100}
                className={inputClass}
              />
            </Field>
          </div>
          {/* 🔴 THE PAIRED ASSET SITS WITH THE TOKEN'S IDENTITY, NOT ABOVE IT.
              It used to open the form, which put a choice almost nobody changes
              in front of the two fields everybody fills in, and gave the page a
              section that was one control wide. Down here it reads as what it
              is: another property of the token being described, in the card that
              already describes it. */}
          <LaunchAssetPicker selected={selectedAsset} account={account} disabled={busy}
            onSelect={asset => {setSelectedAsset(asset); setAssetStatus(null); setForm(f => ({...f, devBuy: ""})); setPhase({kind: "idle"});}}
            onStatus={(address, approved, balance) => setAssetStatus({address, account: account ?? null, approved, balance})} />
          {/* 🔴 THE VALUATION INPUTS ARE GONE AND THIS LINE IS WHAT REPLACES THEM.
              They asked for an opening valuation and a milestone in the quote's
              own units, prefilled from the pool price, which for ARGUS meant
              showing somebody 1297927.846152399800876539 and inviting them to
              review it. The prefill still runs and still feeds the launch; only
              the boxes are gone.

              What could NOT go is the failure. The prefill is the only thing
              that sets those valuations, and when it cannot read the pool the
              submit throws "Missing terms" with no reason attached. So the error
              survives on its own, and only the error: a reader sees nothing here
              until there is something they need to know. */}
          {!quoteIsUsdc && termsError && <p role="status" className="mt-3 text-xs text-loss">{termsError}</p>}
        </Section>

        {/* 2 ---------------------------------------------------------- */}
        <Section title="Tax (Fees)">
          {/* Rates and allocation are one decision, not two: the split is
              meaningless until there is a rate, and a rate with nowhere to go is
              not a configuration. They were two cards and read as two unrelated
              steps. Order is rates then allocation, which is the order the
              creator actually decides in. */}
          {/* THE PRESETS, ABOVE THE CONTROLS THEY FILL. A creator who knows what
              shape of token they want should not have to derive it from five
              sliders; a creator who does not can ignore the row and set them
              directly, and either way the sliders below are the truth.

              SELECTION IS DERIVED, NOT STORED - see `activePreset`. Nudge any
              slider after picking one and the row falls back to Custom on its
              own, because there is no remembered choice to go stale. That is
              also why Custom is not a button: it is not something you pick, it
              is what the form looks like when it matches nothing. */}
          <div className="mb-6">
            <h3 className="mb-3 text-[11px] uppercase tracking-[0.09em] text-gold">Preset</h3>
            <div role="group" aria-label="Tax presets" className="flex flex-wrap gap-2">
              {TAX_PRESETS.map((preset) => {
                const on = active === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      set("buyTax", preset.buyTax);
                      set("sellTax", preset.sellTax);
                      set("alloc", {...preset.alloc});
                    }}
                    className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${FOCUS} ${
                      on
                        ? "border-gold bg-gold/10"
                        : "border-line hover:border-gold-lo"
                    }`}
                  >
                    <span className={`block text-[12px] ${on ? "text-gold-hi" : "text-bone"}`}>
                      {preset.label}
                    </span>
                    <span className="mt-0.5 block text-[10px] tabular-nums text-muted">
                      {preset.blurb}
                    </span>
                  </button>
                );
              })}
              {/* A REAL BUTTON, and it was not. It rendered as a chip beside
                  three that respond, lit up on its own when the form stopped
                  matching a preset, and ignored every click.

                  The argument for that was that a click had nothing to do -
                  every value it would set was already on screen. That is a
                  designer's argument and it loses to what people actually do,
                  which is click the thing that looks clickable and conclude the
                  page is broken.

                  So it does something, and something predictable: it puts the
                  allocation back to the neutral default, which by construction
                  matches no preset. NOTHING IS LOST TO IT, because it is only
                  reachable as an action while a preset is selected - once the
                  form is already custom the button is the active one and the
                  handler returns. A creator who hand-tuned 40/30/30 cannot
                  destroy it by mis-clicking here. */}
              <button
                type="button"
                aria-pressed={active === null}
                onClick={() => {
                  if (active === null) return;
                  set("buyTax", MIN_TAX);
                  set("sellTax", MIN_TAX);
                  set("alloc", {...DEFAULT_ALLOC});
                }}
                className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${FOCUS} ${
                  active === null ? "border-gold bg-gold/10" : "border-line hover:border-gold-lo"
                }`}
              >
                <span className={`block text-[12px] ${active === null ? "text-gold-hi" : "text-bone"}`}>
                  Custom
                </span>
                {/* 🔴 ONE STRING, BECAUSE THE OTHER ONE MOVED THE ROW. This
                    read "your own split" when Custom was active and "start from
                    defaults" when it was not, which are different WIDTHS - and
                    with a fifth preset the row sits right on its wrap
                    threshold, so selecting any other preset lengthened this
                    card and pushed Custom onto a second line. Clicking a
                    preset made the control it was in jump.

                    The fix is not a min-width. Every other card here describes
                    WHAT IT IS - "1% to the creator", "3% back into the pool" -
                    and this one alone described what clicking it would do. Now
                    it says what it is too, which is both consistent and a
                    constant. */}
                <span className="mt-0.5 block text-[10px] text-muted">your own split</span>
              </button>
            </div>
          </div>

          <h3 className="mb-4 text-[11px] uppercase tracking-[0.09em] text-gold">Rates</h3>
          {/* SIDE BY SIDE, not stacked. The two are read together and set
              against each other - a creator picking a buy rate is picking it
              relative to the sell rate - and stacked they were never both in
              view with their values. One column below sm, because a slider
              needs width more than a phone needs two of them side by side. */}
          <div className="grid gap-6 sm:grid-cols-2 sm:gap-5">
          <SliderField
            label="Buy tax"
            value={form.buyTax}
            onChange={(v) => set("buyTax", v)}
            min={MIN_TAX}
            max={MAX_TAX}
            // WHOLE PERCENTS. The slider stepped by 0.01 and the box showed two
            // decimals, so dragging it landed on 5.81% - a number nobody chooses
            // and every holder then reads on the token forever. The contract
            // stores basis points and 5% is 500 either way, so nothing
            // downstream cares; the precision only ever existed to be hit by
            // accident.
            step={1}
            decimals={0}
            bounds
          />
          <SliderField
            label="Sell tax"
            value={form.sellTax}
            onChange={(v) => set("sellTax", v)}
            min={MIN_TAX}
            max={MAX_TAX}
            step={1}
            decimals={0}
            bounds
          />
          </div>
          {taxTooHigh && <ErrorLine>Neither tax may exceed 10%.</ErrorLine>}

          <hr className="my-7 border-0 border-t border-gold-lo/20" />

          {/* The heading alone. A sentence about the protocol fee used to sit
              here, and it was true and in the wrong place: someone moving three
              sliders that must total 100% does not want a second percentage
              introduced in the same breath. The fee is still read from the
              Portal and still shown on the review step, where a number is what
              the reader is there for. */}
          <h3 className="mb-6 text-[11px] uppercase tracking-[0.09em] text-gold">Allocation</h3>

          <div className="flex flex-col-reverse gap-8 sm:flex-row sm:items-center">
            <div className="flex-1 space-y-6">
              <SliderField
                label="Creator Funds Wallet"
                swatch="bg-gold"
                value={form.alloc.creator}
                onChange={(v) => setAlloc("creator", v)}
                max={100}
                step={1}
                decimals={0}
              />
              <SliderField
                label="Buyback and Burn"
                swatch="bg-bone"
                value={form.alloc.buyback}
                onChange={(v) => setAlloc("buyback", v)}
                max={100}
                step={1}
                decimals={0}
              />
              <SliderField
                label="Dividends"
                swatch="bg-gold-hi"
                value={form.alloc.dividends}
                onChange={(v) => setAlloc("dividends", v)}
                max={100}
                step={1}
                decimals={0}
              />
              {/* 🔴 THE FOURTH DESTINATION, UNHIDDEN. It was held back so it
                  could ship as a feature rather than appear as a slider nobody
                  announced, and it was supported end to end the whole time:
                  `Alloc` carries it, `launch` sends it, the donut has an arc
                  for it, and the splitter has always paid it.

                  Audited before this was shown. It is not dead code - it is the
                  fallback a launch already takes when its dividend share cannot
                  be delivered (`liq += div` when there is no reachable
                  tracker), and it has run on mainnet: LOCK's splitter parked
                  two wei of principal through this path with `liquidityBps` at
                  zero. The delivery fails SAFE - a reverting `addLiquidity`
                  parks rather than reverting, so the creator, burn and dividend
                  legs are untouched - and parked principal is retried on the
                  next `distribute()` rather than stranded.

                  Still true and worth knowing: no test asserts the position's
                  liquidity actually GREW. The suite checks the amounts that
                  left the splitter, and `PrincipalDelivered`'s third field,
                  the liquidity added, is decoded and discarded. So this is
                  proven to move money out; it is not proven to land it. */}
              <SliderField
                label="Liquidity"
                swatch="bg-muted"
                value={form.alloc.liquidity}
                onChange={(v) => setAlloc("liquidity", v)}
                max={100}
                step={1}
                decimals={0}
              />
            </div>

            <div className="shrink-0 self-center">
              <AllocationDonut alloc={form.alloc} total={allocTotal} />
            </div>
          </div>

          {allocError && <ErrorLine>Total allocation must be 100%</ErrorLine>}

          {/* ADVANCED, inside this card rather than beside it. It was its own
              top-level section, which put the dust filter as far from the
              allocation sliders as the form allows - and the only thing it
              holds is `minimumShareBalance`, a field of the same TaxConfig
              struct those sliders fill, which decides who is small enough to
              skip when the dividend those sliders sized is paid out. It was
              never a separate subject; it was the same subject, filed
              elsewhere.

              Still collapsed by default, because the default is right for
              almost everyone and an open numeric field invites a number that
              did not need choosing. A rule and a smaller heading rather than a
              second bordered card: nested cards read as a different kind of
              thing, and this is the same thing, further in.

              GONE ENTIRELY AT ZERO DIVIDENDS, which follows from what it holds.
              `minimumShareBalance` is the dust filter on the DIVIDEND TRACKER,
              and the Portal only clones a tracker when `dividendBps > 0` - so
              at a zero allocation the field configures a contract that will not
              exist. Showing it there offers a decision that has no effect, which
              is worse than offering none.

              It reappears the moment the dividend slider leaves zero, and it
              reappears CLOSED: `showAdvanced` is reset with the rest of the form
              rather than persisted, so nobody comes back to a section they did
              not open. */}
          {form.alloc.dividends > 0 && (
          <div className="mt-7 border-t border-line pt-5">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className={`flex w-full items-center gap-3 text-left ${FOCUS}`}
            >
              <span className="text-[11px] uppercase tracking-[0.09em] text-gold">Advanced</span>
              <span className="ml-auto text-[12px] text-muted">
                {showAdvanced ? "Hide" : "Show"}
              </span>
            </button>

            {showAdvanced && (
              <div className="mt-5">
                <Field label="Minimum share balance">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.minShareBalance}
                    onChange={(e) => set("minShareBalance", e.target.value.replace(/[^\d]/g, ""))}
                    className={`${inputClass} sm:max-w-[220px]`}
                  />
                </Field>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  Wallets holding less than this are skipped when dividends are paid. A dust
                  filter: without one, distribution gas is spent on balances too small to pay out.
                </p>
                {minShareTooLarge && (
                  <ErrorLine>
                    Too large to encode. The dust filter is a uint96, so it cannot exceed about
                    79,228,162,514 tokens.
                  </ErrorLine>
                )}
                {!minShareTooLarge && minShareClamped && (
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    Above {MIN_SHARE_EFFECTIVE_CAP.toLocaleString("en-US")} tokens this has no
                    further effect: the tracker clamps the filter at 0.1% of supply so it can never
                    be used to funnel dividends to one holder.
                  </p>
                )}
              </div>
            )}
          </div>
          )}
        </Section>

        {/* 3 ---------------------------------------------------------- */}
        <Section title="Creator funds wallet">
          {/* 🔴 READ-ONLY, BECAUSE THE CHAIN DOES NOT TAKE AN ADDRESS HERE.
              `ArgusV4HookedPortal.launch` records `creator: msg.sender`, so the
              creator share goes to the wallet that signs the launch and there is
              no field to send it anywhere else. An editable box would be a
              control over nothing: a creator could type a second address, watch
              it validate, launch, and find the money arriving somewhere else -
              permanently, with no setter to correct it.

              The probe below is kept and still earns its place. It now asks
              whether THIS wallet can be paid, which is a real question: the
              splitter pushes the creator's quote with a 100,000 gas stipend and
              parks it to `claimableQuote6` when the push fails.

              🔴 THE PROBE IS NECESSARY AND, ON A CLAIM-ONLY
              SPLITTER, NO LONGER SUFFICIENT - and it is not fixed here, because
              fixing it is a behaviour change and this pass is copy. Claim-only
              never sends the creator's quote at all, so the requirement on the
              address moves from "can accept a transfer" to "can ORIGINATE a
              call to `claim()`". A contract with a payable `receive` and no way
              to make calls passes this probe and is permanently unpayable
              there. `creator` is written once with no setter and no rescue, so
              that is forever. The wording below no longer describes a push that
              would not happen; the TEST behind it still only asks the old
              question. */}
          {/* 🔴 THE WHOLE WALLET BLOCK IS HIDDEN AT A 0% CREATOR SHARE, not
              just annotated. It used to render the address, the permanence
              warning and a note saying "Not required while the creator share is
              0%" - three pieces of furniture explaining why the thing above
              them does not apply. Nothing is paid to this wallet at 0%, so
              there is nothing to decide and nothing to warn about.

              🔴 THE GATE STOPS HERE AND DOES NOT WRAP THE SECTION. The opening
              buy lives in this same card, deliberately - it is the same
              decision as the wallet being paid - and it is available at ANY
              creator share, including zero. Hiding the Section would take the
              dev buy with it. */}
          {walletRequired && (
          <>
          <Field label="Address">
            <input
              type="text"
              value={form.creatorWallet || "connect a wallet"}
              readOnly
              spellCheck={false}
              autoComplete="off"
              className={`${inputClass} cursor-default text-muted`}
              aria-describedby="creator-wallet-note"
            />
          </Field>
          <p id="creator-wallet-note" className="mt-2 text-[13px] text-muted">
            The creator share is paid in {payout?.symbol ?? selectedAsset.symbol} to the wallet that signs the launch. It is written
            into the token permanently and cannot be changed afterwards, so launch from the wallet
            you want paid.
          </p>
          {walletMissing && (
            <ErrorLine>Connect the wallet you want the creator share paid to.</ErrorLine>
          )}
          {walletFault === "shape" && <ErrorLine>That is not a valid 0x address.</ErrorLine>}
          {walletFault === "zero" && (
            <ErrorLine>
              The zero address cannot receive the creator share. The chain rejects it, and it would
              burn every payout.
            </ErrorLine>
          )}
          {walletFault === "checksum" && (
            <ErrorLine>
              That address fails its own checksum, so at least one character is wrong. Paste it
              again rather than correcting it by hand.
            </ErrorLine>
          )}
          {/* THE PROBE'S ANSWER, and only "refuses" is an error. See the probe
              effect above for what the two reads are and why a revert is the
              only result that blocks a launch.

              Ordered so the blocking case is first and the rest are quiet. An
              ordinary wallet renders NOTHING here: `creatorProbe` is "wallet",
              no branch matches, and a creator launching from their own account
              never sees a line about a hazard that cannot reach them. That is
              deliberate. The prefill seeds this field from the connected
              account, so the probe runs on page load with the form untouched,
              and a warning there would be the first thing every creator read. */}
          {walletCannotBePaid && (
            <ErrorLine>
              That address is a contract that cannot be sent USDC. Your share of this token&rsquo;s
              trading fees would end up sitting in the vault with your name on it, and the claim
              that recovers such a balance fails on the same thing, so there is no way to send it
              anywhere else. The creator address is fixed at launch and cannot be changed
              afterwards. Use a wallet, or a contract with a payable receive function.
            </ErrorLine>
          )}
          {quoteIsUsdc && walletRequired && creatorProbe === "accepts" && (
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              That address holds contract code, and it accepted a call carrying no USDC. That is
              the whole of what this page can check, and it is not proof: a contract can take a
              call carrying no USDC and still reject one carrying USDC. Confirm it can hold USDC
              before you launch.
            </p>
          )}
          {quoteIsUsdc && walletRequired && creatorProbe === "checking" && (
            <p className="mt-2 text-[12px] text-muted">Checking that address can be paid.</p>
          )}
          {quoteIsUsdc && walletRequired && creatorProbe === "unknown" && (
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              Could not reach an Arc RPC to check that address. If it is a contract, confirm it can
              hold USDC before you launch.
            </p>
          )}
          </>
          )}

          {/* THE OPENING BUY LIVES HERE, in the same card as the wallet that
              receives it, because they are one decision: this is the address
              being paid and this is what it puts in. They were two cards and
              read as two unrelated questions.

              It stays LAST inside the card and after every permanent choice. It
              is the only control on this page that spends money now rather than
              configuring how money moves later, and the only one that can be
              left alone with no consequence at all. */}
          <h3 className="mb-4 mt-8 text-[11px] uppercase tracking-[0.09em] text-gold">
            Dev buy
          </h3>

          {/* 🔴 THE "GET <QUOTE> WITH USDC" STEP IS GONE, AND IT WAS TWO
              PROBLEMS AT ONCE.

              It offered to swap USDC for the paired asset inside the launch
              form, then answered "USDC funding is not available for this asset"
              for the one asset anybody was launching against. So the first thing
              on the dev buy card was a control that did not work.

              And it did not need to exist. Buying the quote asset is an ordinary
              swap a creator can make anywhere, including on this site's own
              token page, and funding and launching were always two separate
              transactions, so nothing was saved by putting the first one here.
              What it cost was a numbered two-step flow, a second failure mode
              between a creator and their launch, and a lock that could hold the
              launch button while a funding transaction it started was in flight.

              The dev buy itself stays, unchanged: type an amount of the paired
              asset you already hold. lib/quoteFunding.ts stays too, because the
              valuation prefill above reads the pool through it. */}
          <Field label="Amount (optional)">
            {/* The USDC suffix rides inside the box, the way the sliders'
                percent sign does, so the unit is attached to the figure rather
                than stated in a label the creator has already scrolled past.
                Narrow, because this is an amount and not a sentence. */}
            <div className="relative sm:max-w-[220px]">
              <input
                type="text"
                inputMode="decimal"
                value={form.devBuy}
                onChange={(e) => set("devBuy", sanitiseAmount(e.target.value))}
                placeholder="0"
                disabled={busy}
                className={`${inputClass} pr-24 tabular-nums disabled:opacity-40`}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 max-w-20 -translate-y-1/2 truncate text-[13px] text-muted">
                {selectedAsset.symbol}
              </span>
            </div>
          </Field>

          {/* WHAT THE AMOUNT BUYS, DIRECTLY UNDER THE AMOUNT, and ahead of the
              balance because it is the only figure here the creator cannot get
              anywhere else. The balance is a convenience; this is the decision.

              THE SHARE LEADS AND THE TOKEN COUNT FOLLOWS. "40% of supply" is a
              sentence about the launch; "400,000,000 tokens" is a number that
              needs the supply looked up before it means anything.

              IT RENDERS BEHIND THE BALANCE WARNINGS TOO, deliberately. An
              amount larger than the wallet holds is still an amount, and what
              it would buy is still true of it - the warning below says the
              wallet cannot send it, which is a different fact.

              NOTHING AT ALL FOR NOTHING TYPED, a zero, or an amount that cannot
              be parsed. `previewDevBuy` returns null for each, and the two that
              are errors already have an `ErrorLine` of their own below. */}
          {devBuyPreview !== null && (
            <p className="mt-2 text-[12px] leading-relaxed text-bone">
              <span className="tabular-nums">
                {formatSupplyShare(devBuyPreview.supplyBps)} of supply,{" "}
                {formatTokenCount(devBuyPreview.tokens18)} {devBuyUnit}
              </span>
              {/* 🔴 THE TAX IS NAMED HERE BECAUSE THE FIGURE IS NET OF IT, and
                  a creator who does the division themselves will find this
                  number lower than theirs and want to know why. The opening buy
                  pays the creator's own buy tax: see the note at the foot of
                  this card for the exemption that does NOT cover it. */}
              <span className="text-muted"> after your {form.buyTax}% buy tax</span>
            </p>
          )}

          {/* THE REFUND, NOT THE CAP. `DEV_BUY_MAX_MULTIPLE`'s note says the
              ceiling must never be presented as a maximum to stay under, so
              this appears only once it actually binds, and it leads with the
              money coming back rather than with the rule.

              🔴 `capped` ALONE IS THE WRONG TRIGGER, BY ABOUT A CENT. The
              ceiling is a price, not a round number, so it starts binding at
              $2,505.65 and the first dollar past it refunds fractions of a
              cent. On that amount `capped` is true and the sentence would read
              "the other $0.00 comes straight back", which describes a refund
              that is not happening and makes the ceiling sound like it stopped
              something. So the line waits until there is a cent to name; below
              that the figure above it is already complete and true. */}
          {devBuyPreview?.capped && devBuyPreview.refund6 >= 10n ** BigInt(Math.max(0, selectedAsset.decimals - 2)) && (
            <p className="mt-1.5 text-[12px] leading-relaxed tabular-nums text-muted">
              The opening price ceiling stops this at {quoteValue(devBuyPreview.spent6)}. The other{" "}
              {quoteValue(devBuyPreview.refund6)} comes straight back in the same transaction.
            </p>
          )}

          {/* The balance, only once it is a number. `undefined` is "not read
              yet" and null is "the read failed", and neither is worth a line of
              its own here: this is a convenience beside a field that is
              optional, not a figure anybody is deciding on. */}
          {quoteBalance !== null && (
            <p className="mt-1.5 text-[11px] tabular-nums text-muted">
              Wallet balance {quoteValue(quoteBalance)}
            </p>
          )}

          {devBuyMalformed && (
            <ErrorLine>Enter a nonnegative amount with at most {selectedAsset.decimals} decimal places.</ErrorLine>
          )}


          {/* WARNINGS, NOT ERRORS, and they read as warnings: muted rather than
              red, and the launch button stays live behind them. Both are
              computed from a balance that was true when it was read and may not
              be by the time the wallet signs. */}
          {devBuyOverBalance && (
            <p className="mt-3 text-[13px] leading-relaxed text-muted">
              That is more than this wallet holds. Your wallet will refuse to send it, and nothing
              will be launched.
            </p>
          )}
          {devBuyLeavesNoGas && (
            <p className="mt-3 text-[13px] leading-relaxed text-muted">
              That leaves under {formatUsd(toUsdc6(LAUNCH_GAS_RESERVE_NATIVE18))} for gas. A launch
              on this pad measured about $0.09 of gas and an opening buy adds to that, so leave
              yourself room: a wallet that cannot cover both does not send the launch at all.
            </p>
          )}

          {/* 🔴 "UNTAXED" IS THE WORD THIS PARAGRAPH EXISTS TO KEEP OFF THE
              SCREEN, and it was in the brief this field was built from. The
              hook's exemption is `if (sender != portal && sender != splitter)`
              and it sits BELOW `rate = buyTaxBps`, so it covers the opening tax
              and nothing else. The contracts' own fork test says so twice:
              `test_D1_theOpeningBuyPaysNoOpeningTax` next to
              `test_D1_theOpeningBuyStillPaysTheCreatorsOwnTax`, which asserts
              the take on a 5% launch lands between 400 and 600 bps. A creator
              told their buy is untaxed would find a tenth of a large opening buy
              gone and no sentence anywhere explaining it. */}
        </Section>


        {/* submit ----------------------------------------------------- */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-2">
          {account ? (
            <button
              type="submit"
              disabled={blocked || busy}
              className={`rounded-[6px] bg-gold px-7 py-3 text-[15px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-gold ${FOCUS}`}
            >
              {phase.kind === "busy" ? phase.step : "Launch token"}
            </button>
          ) : (
            <button
              type="button"
              onClick={connect}
              className={`rounded-[6px] border border-gold-lo px-7 py-3 text-[15px] font-medium text-gold transition-colors hover:border-gold hover:text-gold-hi ${FOCUS}`}
            >
              Connect wallet
            </button>
          )}

          <button
            type="button"
            onClick={reset}
            disabled={busy}
            className={`text-[13px] text-muted underline-offset-4 transition-colors hover:text-bone hover:underline disabled:opacity-40 ${FOCUS}`}
          >
            Reset
          </button>

          <span className="ml-auto text-[12px] text-muted">
            {account
              ? (blockReason ?? "No launch fee. Gas only.")
              : "Connect a wallet on Arc to launch."}
          </span>
        </div>

        {/* progress --------------------------------------------------- */}
        <LaunchStatus phase={phase} txHash={txHash} tokenPageSupported={quoteIsUsdc} />
      </form>
    </main>
  );
}

/* ------------------------------------------------------------------ *
 * Progress
 * ------------------------------------------------------------------ */

/// Says which of the four steps is running, rather than one spinner for all of
/// them. The distinction is not cosmetic: "pinning" failing costs nothing,
/// "confirm in your wallet" is waiting on the person, and "launching" means
/// money has already been spent and the only honest thing to show is the hash.
function LaunchStatus({phase, txHash, tokenPageSupported}: {phase: Phase; txHash: Hex | null; tokenPageSupported: boolean}) {
  if (phase.kind === "idle") return null;

  const explorer = txHash ? `${arc.blockExplorers.default.url}/tx/${txHash}` : null;

  if (phase.kind === "done") {
    return (
      <section className="rounded-card border border-gold-lo/40 bg-card px-6 py-6">
        <h2 className="font-display text-[21px] leading-none text-bone">Launched</h2>
        <p className="mt-3 break-all text-[13px] text-muted">
          Token <span className="text-bone">{phase.token}</span>
        </p>
        {/* WHAT THIS PANEL IS FOR CHANGED WHEN THE REDIRECT SHIPPED. It used to
            be the destination, and the explorer link led it because our own
            /token/[address] was served from placeholder constants and would
            have shown a creator invented figures under their own address. That
            page reads from chain now, `handleSubmit` pushes to it, and this is
            the transition: it stands while the destination renders, and it
            carries the one thing that page does not know, which is the
            transaction. The token link stays for the case where the push does
            not land at all. */}
        <p className="mt-2 text-[13px] text-muted" aria-live="polite">
          {tokenPageSupported ? "Opening your token page." : "Launch confirmed. This site’s trading pages do not yet support this pairing; view the token and launch transaction on Arcscan."}
        </p>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
          {tokenPageSupported && <Link
            href={`/token/${phase.token}`}
            className={`text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
          >
            Open it here
          </Link>}
          <a
            href={`${arc.blockExplorers.default.url}/token/${phase.token}`}
            target="_blank"
            rel="noreferrer noopener"
            className={`text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
          >
            View the token on Arcscan
          </a>
          {explorer && (
            <a
              href={explorer}
              target="_blank"
              rel="noreferrer noopener"
              className={`text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
            >
              View the transaction
            </a>
          )}
        </div>
      </section>
    );
  }

  if (phase.kind === "error") {
    return (
      <section
        role="alert"
        className="rounded-card border border-loss/40 bg-card px-6 py-5 text-[13px] leading-relaxed text-loss"
      >
        {phase.message}
        {explorer && (
          <a
            href={explorer}
            target="_blank"
            rel="noreferrer noopener"
            className={`mt-3 block text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
          >
            View the transaction
          </a>
        )}
      </section>
    );
  }

  return (
    <section
      aria-live="polite"
      className="rounded-card border border-line bg-card px-6 py-5 text-[13px] text-muted"
    >
      <span className="text-bone">{phase.step}</span>
      {phase.note ? ` ${phase.note}` : ""}
      {explorer && (
        <a
          href={explorer}
          target="_blank"
          rel="noreferrer noopener"
          className={`mt-3 block text-gold underline-offset-4 transition-colors hover:text-gold-hi hover:underline ${FOCUS}`}
        >
          View the transaction
        </a>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * Pieces
 * ------------------------------------------------------------------ */

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

const inputClass =
  "w-full rounded-[6px] border border-line bg-page px-3 py-2.5 text-[15px] text-bone " +
  "placeholder:text-hint focus:border-gold focus:outline-none transition-colors";

const ghostBtn =
  "rounded-[5px] border border-line bg-card px-3 py-1.5 text-[12px] text-bone " +
  "transition-colors hover:border-gold hover:text-gold disabled:opacity-40";

/// A titled block of the form.
///
/// THE "ONE / TWO / THREE" MARKERS ARE GONE. They sat in each section's top
/// right corner and looked like a stepper without being one: nothing showed
/// which step you were on, nothing moved as you filled the form, and there was
/// no order they were enforcing - the whole form is on one page and every field
/// is reachable at any time. A number that names a position in a sequence, on a
/// surface with no sequence, is a control that does not control anything.
///
/// A REAL stepper would have to track which section the reader is in and say so,
/// which is worth building for a long multi-page flow and is not what this is.
/// Three headings on one page do not need a map.
/// `title` is OPTIONAL, and the first card on /create has none. A heading earns
/// its line by telling a reader something the fields below do not, and "Token
/// basics" over a name and a ticker does not. The cards that follow still carry
/// one, because "Tax (Fees)" is a claim about what the numbers under it mean.
function Section({title, children}: {title?: string; children: React.ReactNode}) {
  return (
    <section className="rounded-card border border-line bg-card px-6 py-6">
      {title && (
        <h2 className="mb-5 font-display text-[21px] leading-none text-bone">{title}</h2>
      )}
      {children}
    </section>
  );
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-2 block text-[12px] text-muted">{label}</span>
      {children}
    </label>
  );
}

function ErrorLine({children}: {children: React.ReactNode}) {
  return (
    <p role="alert" className="mt-4 text-[13px] text-loss">
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ */

type SliderFieldProps = {
  label: string;
  value: number;
  onChange: (n: number) => void;
  /// Floor. Defaults to 0 so the allocation sliders are unaffected; the tax
  /// sliders pass MIN_TAX.
  min?: number;
  max: number;
  step: number;
  decimals: number;
  hint?: string;
  swatch?: string;
  /// Print the floor and the ceiling under the track.
  ///
  /// The range was only discoverable by dragging: a slider sitting at 1% gives
  /// no indication whether the far end is 10% or 100%, which is the first thing
  /// a creator setting a tax wants to know. Off by default because the
  /// allocation sliders are all 0-100 and say so in their own labels.
  bounds?: boolean;
};

function SliderField({label, value, onChange, min = 0, max, step, decimals, hint, swatch, bounds}: SliderFieldProps) {
  const id = useId();
  /// Non-null only while the user is typing. Without a raw draft the field
  /// reformats on every keystroke and "0." collapses to "0", making a value
  /// like 0.5 impossible to type.
  ///
  /// `pushed` records the value this draft last sent upward. The draft is only
  /// honoured while the prop still equals it, so any change that did NOT come
  /// from this field wins: Reset while the box is focused would otherwise leave
  /// a stale "7" in the input with the thumb parked at 10.
  const [draft, setDraft] = useState<{raw: string; pushed: number} | null>(null);

  const commit = (rawIn: string) => {
    // DECIMALS ARE REFUSED, NOT ROUNDED, when the field is a whole-number one.
    //
    // `decimals={0}` used to control only the DISPLAY and the rounding, so the
    // slider stepped in whole percents while the box beside it still accepted
    // "1.53" - typed, held while focused, and only snapped on blur. A field that
    // takes a value and silently changes it later is worse than one that never
    // took it.
    //
    // Stripping the separator rather than rejecting the keystroke: typing "1.5"
    // leaves "15" mid-edit, which is visible and correctable, where swallowing
    // the character makes the keyboard feel broken. `,` as well as `.`, because
    // a decimal comma is what a large part of the world types.
    const raw = decimals === 0 ? rawIn.replace(/[.,]/g, "") : rawIn;
    const n = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(n)) {
      const next = round(clamp(n, min, max), decimals);
      setDraft({raw, pushed: next});
      onChange(next);
    } else {
      // Unparseable so far ("", "0.", "-"). Keep the text, pin it to the value
      // already on screen so an outside change still overrides it.
      setDraft({raw, pushed: value});
    }
  };

  const shown = draft && draft.pushed === value ? draft.raw : value.toFixed(decimals);
  // Fill measured from the floor, not from zero, or a slider sitting at its
  // minimum shows a stub of gold that reads as "nearly nothing" when it is
  // actually the lowest legal value.
  const pct = ((value - min) / (max - min)) * 100;

  return (
    <div>
      <div className="mb-2 flex items-center gap-2.5">
        {swatch && <span className={`h-2.5 w-2.5 shrink-0 rounded-[2px] ${swatch}`} aria-hidden />}
        <label htmlFor={id} className="text-[13px] text-bone">
          {label}
        </label>

        <div className="relative ml-auto w-[86px]">
          <input
            type="text"
            // "numeric" when the field takes no decimals, so a phone keypad
            // does not offer a separator this input will not keep.
            inputMode={decimals === 0 ? "numeric" : "decimal"}
            value={shown}
            onChange={(e) => commit(e.target.value)}
            onBlur={() => setDraft(null)}
            aria-label={`${label} percent`}
            className="w-full rounded-[5px] border border-line bg-page py-1.5 pl-3 pr-7 text-right text-[14px] tabular-nums text-bone focus:border-gold focus:outline-none transition-colors"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted">
            %
          </span>
        </div>
      </div>

      <div className="relative flex h-5 items-center rounded-[3px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-gold">
        {/* The brand's gold bar is the slider track, so the control matches the
            BOARDING bar it sits next to elsewhere on the site. */}
        <div className="ark-bar pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2" aria-hidden>
          <i style={{width: `${pct}%`}} />
        </div>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          // A live draft would otherwise keep showing the typed number while the
          // thumb moves underneath it.
          onChange={(e) => {
            setDraft(null);
            onChange(Number(e.target.value));
          }}
          className="relative w-full cursor-pointer appearance-none bg-transparent focus:outline-none
            [&::-webkit-slider-runnable-track]:h-5 [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:mt-[2.5px] [&::-webkit-slider-thumb]:h-[15px] [&::-webkit-slider-thumb]:w-[15px]
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full
            [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:bg-gold
            [&::-moz-range-track]:h-5 [&::-moz-range-track]:border-none [&::-moz-range-track]:bg-transparent
            [&::-moz-range-thumb]:h-[15px] [&::-moz-range-thumb]:w-[15px] [&::-moz-range-thumb]:rounded-full
            [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-card [&::-moz-range-thumb]:bg-gold"
        />
      </div>

      {/* The ends of the track, named. Same tabular figures as the input, so
          the floor, the ceiling and the current value all read as the same kind
          of number. aria-hidden because the input itself already carries min
          and max, and a screen reader announcing them twice is worse than not
          seeing them at all. */}
      {bounds && (
        <div
          aria-hidden="true"
          className="mt-1 flex justify-between text-[10px] tabular-nums text-muted"
        >
          <span>{min}%</span>
          <span>{max}%</span>
        </div>
      )}

      {hint && <p className="mt-2 text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/// Gold, ash and pale gold. All three clear 3:1 against the card, which matters
/// more than hue variety here: a segment that sinks into the background reads as
/// a gap, and the chart's whole job is showing that the parts close into a whole.
const SEGMENTS: {key: keyof Alloc; stroke: string}[] = [
  {key: "creator", stroke: "stroke-gold"},
  {key: "buyback", stroke: "stroke-bone"},
  {key: "dividends", stroke: "stroke-gold-hi"},
  // The fourth destination. `stroke-line` is the ring's own colour, which would
  // make this arc invisible against the empty track, so liquidity takes the
  // muted foreground instead: distinct from all three above and still inside
  // the warm palette.
  // 🔴 `ash` IS NOT A COLOUR. It is in neither tailwind.config.ts nor
  // globals.css, so this arc has never had a stroke - it inherited whatever the
  // SVG default is. Nobody saw it because `liquidity` was pinned at 0, which
  // gave the arc zero length: a styling bug hidden behind a feature flag, and it
  // would have shipped the moment the slider was unhidden. `muted` is a real
  // token and is the fourth distinct value in this set after gold, bone and
  // gold-hi.
  {key: "liquidity", stroke: "stroke-muted"},
];

/// Arc gap in pathLength units. Gold and pale gold are the weak adjacent pair;
/// separating every arc reads as deliberate and matte rather than fixing it with
/// a hue that would leave the warm palette.
const GAP = 1.4;

function AllocationDonut({alloc, total}: {alloc: Alloc; total: number}) {
  // A ring cannot draw more than one turn, so an over-100 split is scaled to fit.
  // The true numbers stay visible in the centre readout and the error line.
  const scale = total > 100 ? 100 / total : 1;

  let cursor = 0;
  const arcs = SEGMENTS.map((seg) => {
    const drawn = alloc[seg.key] * scale;
    const start = cursor;
    cursor += drawn;
    // Keep a sliver visible for tiny shares rather than letting the gap eat them.
    return {...seg, start, len: drawn > 0 ? Math.max(drawn - GAP, 0.6) : 0};
  });

  return (
    <div className="relative w-[172px]">
      <svg viewBox="0 0 120 120" className="w-full" role="img" aria-label={`Allocation total ${total}%`}>
        {/* The empty ring, so a total of 0 reads as unallocated, not as broken. */}
        <circle cx="60" cy="60" r="46" fill="none" strokeWidth="14" className="stroke-line" />
        <g transform="rotate(-90 60 60)">
          {arcs
            .filter((a) => a.len > 0)
            .map((a) => (
              <circle
                key={a.key}
                cx="60"
                cy="60"
                r="46"
                fill="none"
                strokeWidth="14"
                // Round caps overlap their neighbours and misreport proportions.
                strokeLinecap="butt"
                // pathLength normalises the circumference so dashes are percentages.
                pathLength={100}
                strokeDasharray={`${a.len} ${100 - a.len}`}
                strokeDashoffset={-a.start}
                className={a.stroke}
              />
            ))}
        </g>
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div
          className={`text-[26px] leading-none tabular-nums ${total === 100 ? "text-gold" : "text-loss"}`}
        >
          {total}%
        </div>
        <div className="mt-1.5 text-[10px] uppercase tracking-[0.09em] text-gold">Allocated</div>
      </div>
    </div>
  );
}
