import {formatUnits, type Address} from "viem";

import {formatUsd, toUsdc6} from "./arc";
import type {PayoutSums} from "./payouts";
import {isUsdcQuote} from "./quoteListing";
import {composeUsdc6X18} from "./quotePricing";

/* --------------------------------------------------------------------------- *
 * Every decision components/FeeClaimCard.tsx makes about a creator's money,
 * with no React in it.
 *
 * WHY THIS FILE EXISTS. The card tells somebody how much they have earned and
 * whether they can take it. Every one of those answers used to be an expression
 * inside a component body, which meant the only way to check any of them was to
 * connect a wallet to a live launch and look. Three of the answers are the kind
 * that are wrong by a factor of 1e12 and still look plausible, and one of them
 * is a sentence asserting there are no fees.
 *
 * THE THREE SCALES. Arc's gas token IS USDC. The native balance is 18dp and the
 * ERC-20 view at 0x3600 is the SAME MONEY at 6dp, exactly 1e12 apart. Every
 * value here carries its scale in its name:
 *
 *   ...Usdc6      raw 0x3600 units, which is what {formatUsd} expects.
 *   ...Native18   the native balance. {ArgusFeeLocker-claimableNative18} is this
 *                 one, and its field name says so.
 *   ...QuoteRaw   raw base units of WHATEVER THIS LAUNCH IS QUOTED IN, whose
 *                 decimals are a chain fact rather than a constant.
 *
 * A native figure handed to {formatUsd} without {toUsdc6} renders a trillion
 * times too large: 5 USDC of parked fees prints as $5,000,000. Nothing in this
 * file mixes the two without a conversion on the same line.
 *
 * 🔴 THE THIRD SCALE IS THE ONE THAT WAS MISSING, AND ITS ABSENCE IS WHY THIS
 * CARD WAS REFUSED OUTRIGHT. A Portal #6 launch records its own quote, and
 * governance has approved one that is not USDC: ARGUS (0xece5ca8b), an 18dp
 * ERC-20. SIX LAUNCHES USE IT, not one - BABYARGUS (0xe4894ec0) is the one
 * this was found on, and PANOPTES, SUGRA, GIANT and two called PAD are on the
 * board beside it. Every quote-leg figure their vaults report - `collect()`'s
 * harvest, `claimableQuote6`, the waiting pot - is RAW UNITS OF THAT QUOTE, so
 * the old names were wrong on those launches rather than merely imprecise:
 * 6,895 ARGUS read as 6dp dollars prints $6,895,075,641,746,288.00. The site's
 * answer was to withhold the whole card, which was safe and also said the
 * wrong thing about the launch.
 *
 * WHAT MAKES IT SAFE TO SHOW NOW is that the quote's unit is READ and its
 * dollar price is COMPOSED, both through code that already exists and is
 * tested: {QuoteUnit} carries the decimals and symbol off the asset itself, and
 * {composeUsdc6X18} turns a raw quote amount into USDC 6dp through the same
 * arithmetic lib/board.ts prices every alt-quote row with. For Arc USDC that
 * composition is the IDENTITY - `raw6 * 1e24 / 1e6 / 1e18 == raw6` - which is
 * what lets one path serve both and lets a test prove the USDC rendering did
 * not move rather than assert it.
 *
 * 🔴 SPOT ONLY, AND THE LINE IS THE SAME ONE lib/quotePricing.ts DRAWS. A
 * BALANCE can be converted at today's rate: it exists now and is worth that
 * now. A HISTORY cannot - a payment made last month was not made at today's
 * ARGUS price - which is why {CreatorPayout.paidQuoteRaw} is reported in the
 * quote's own units beside its symbol and is never turned into dollars here.
 * --------------------------------------------------------------------------- */

/// Basis-point denominator. The same 10000 as {ArgusConstants-BPS}.
export const BPS = 10_000n;

/**
 * Everything the card needs about one launch's locker.
 *
 * Defined here rather than in the component so the shape the tests exercise is
 * the shape the component renders, instead of two declarations that agree until
 * one of them is edited.
 */
export type LockerView = {
  locker: Address;
  /// From the locker, not the Portal. They agree, but the locker is what pays.
  creator: Address;
  treasury: Address;
  treasuryBps: number;

  /* --------------------------- what the quote IS --------------------------- */

  /// WHAT EVERY `...QuoteRaw` FIGURE BELOW IS DENOMINATED IN. Arc USDC on the
  /// v3 line by construction and on every hooked Portal before #6; whatever the
  /// launch named on #6 and later.
  ///
  /// IT IS AN ADDRESS AND NOT A BOOLEAN because it is the one field that is
  /// always known. The unit and the price below are both reads that can fail,
  /// and the card still has to decide whether a figure is dollars - which for
  /// Arc USDC it is, with no read at all.
  quoteAsset: Address;
  /// The quote's own decimals and ticker, READ FROM THE ASSET, never assumed.
  ///
  /// 🔴 THIS IS THE 1e12 BUG AS A FIELD. ARGUS is 18dp against USDC's 6dp view,
  /// so a quote-leg balance formatted at the wrong one of those is out by a
  /// million million while still looking like a number somebody could have.
  ///
  /// NULL IS "NOT READ", AND IT WITHHOLDS. A raw amount with no decimals beside
  /// it cannot be printed at all - not as units, not as dollars - so
  /// {quoteMoney} renders "-" rather than guessing six. Non-null on every USDC
  /// launch without a read, because a dollar's unit is not in doubt.
  quote: QuoteUnit | null;
  /// USDC 6dp per ONE WHOLE unit of the quote, scaled by 1e18: the same scale
  /// and meaning as {QuoteUsd.priceUsdc6X18}, which is where it comes from.
  ///
  /// NULL IS A SEPARATE AND WEAKER FAILURE THAN A NULL UNIT. Without a price a
  /// balance still has a truthful rendering - "2,637.46 ARGUS" - and only the
  /// dollar line beside it is withheld. `10**24` for Arc USDC, which is one
  /// dollar in this scale and makes the composition the identity.
  quotePriceUsdc6X18: bigint | null;
  /// False when `positionId == 0`, i.e. the position was never bound and
  /// {collect} reverts. Distinct from "accrued nothing", and shown differently.
  positionBound: boolean;
  /// Whether the two pending figures below actually came back. THREE outcomes,
  /// not two: a bound position that accrued nothing, a position that was never
  /// bound, and a harvest simulation that did not complete. The last one must
  /// never render as zero - "no fees have accrued" on the strength of a call
  /// that failed is exactly the lie this card exists to not tell.
  pendingKnown: boolean;
  /// Quote leg accrued in the Uniswap position and NOT yet harvested. Nobody can
  /// claim this: it is still in the pool. RAW UNITS OF {quoteAsset}.
  pendingQuoteRaw: bigint;
  /// Launched-token leg accrued in the position. Burned by {collect}, never paid
  /// to anyone. Token 18dp.
  pendingTokenRaw18: bigint;
  /// Sitting in the vault rather than in the wallet it is owed to. RAW UNITS OF
  /// {quoteAsset}, which is `claimableQuote6`'s own scale.
  ///
  /// 🔴 THEY USED TO BE LIFTED TO NATIVE 18dp ON THE WAY IN, and the lift was a
  /// hardcoded `* 1e12` - correct only because every quote was USDC. It is gone
  /// rather than generalised to `* 10**(18 - decimals)`: a second scale earns
  /// nothing here, and carrying the vault's own units all the way to
  /// {quoteMoney} means there is exactly one place where a quote figure becomes
  /// a string, and one place to get the decimals wrong.
  ///
  /// TWO FIELDS, TWO MEANINGS, AND ONLY ONE OF THEM IS FIXED. The treasury's is
  /// always a payment that FAILED - it is the one named recipient the splitter
  /// still pushes to on every build. The creator's is a failed payment on the
  /// deployed splitter and an ordinary accrual on the claim-only one, which is
  /// what {claimOnly} below exists to say.
  parkedCreatorQuoteRaw: bigint;
  parkedTreasuryQuoteRaw: bigint;
  /// PORTAL #7's THIRD BUCKET: the creator's USDC, 6dp, or null on every line
  /// that has no such mapping - which is every Portal before #7.
  ///
  /// 🔴 IT IS A THIRD POT, NOT A SECOND NAME FOR THE QUOTE ONE, and 6dp
  /// rather than native 18dp. On a #7 launch quoted in something that is not
  /// keep-listed, the splitter SELLS the quote and credits USDC here, while
  /// `claimableQuote6` keeps holding raw units of the launch's own quote - so
  /// the two mappings on one splitter carry different currencies at different
  /// scales, and `claim(account)` pays all three legs in one transaction.
  /// Reading this one as native 18dp is the 1e12 error this file names
  /// elsewhere, pointed at the one figure that is genuinely dollars.
  parkedCreatorUsdc6: bigint | null;
  /// The treasury's side of the same bucket. Null for the same reasons.
  parkedTreasuryUsdc6: bigint | null;
  /// The creator's parked LAUNCHED-TOKEN leg, 18dp, or null where the line has
  /// no such mapping to read.
  ///
  /// NOT MONEY, and it is a separate field rather than a second native figure
  /// for that reason: `claimableToken18` is a token balance, so it is rendered
  /// with the symbol beside it and never passed to a dollar formatter. Only the
  /// hooked line parks a token leg - `ArgusFeeLocker` has one currency - so null
  /// is "this line does not have one", which reads the same as "not read" to
  /// every consumer: withhold, do not print a zero.
  parkedCreatorToken18: bigint | null;
  /// The hooked line's fee vault, which is the contract that actually holds a
  /// parked payout and the only one with a `claim()` to withdraw it. NULL ON
  /// THE v3 LINE, where the locker plays that part and `locker` above is the
  /// address to call. Kept as its own field rather than overwriting `locker`
  /// because the two are different contracts with different ABIs on the same
  /// launch - `collect()` and `positionId()` are the locker's on BOTH lines,
  /// and claiming against the wrong one of them is the defect this field was
  /// added to fix.
  splitter: Address | null;

  /// Whether this launch's splitter CREDITS the creator's quote share instead
  /// of sending it.
  ///
  /// 🔴 IT COMES FROM THE PORTAL, NOT FROM THE VAULT, and that is
  /// the whole difficulty. The claim-only splitter adds one event and one
  /// private function and no public getter, so NO VIEW CALL answers it - the
  /// two builds read the same across `claimableQuote6`, `claimableToken18` and
  /// `claim()`. (The runtime bytecode does differ; the ABI does not.) Its
  /// `Accrued` event WOULD answer it from logs, and is the documented upgrade
  /// path - see {portalIsClaimOnly}. What partitions them without a walk is
  /// that `ArgusV4HookedPortal.splitterImpl` is `immutable` with no setter and no
  /// upgrade path, and the splitter is a clone of it, so a new splitter build
  /// can only arrive as a new Portal. {portalIsClaimOnly} is the lookup, and
  /// `resolveLaunch` already returns which Portal answered.
  ///
  /// FALSE on the v3 line, where `ArgusFeeLocker._push` parks only on failure
  /// and always has.
  claimOnly: boolean;

  /// The launch's tax processor, or null when the Portal reports none.
  ///
  /// A SECOND, UNRELATED POT. The locker fields above are Uniswap LP fees; this
  /// is the buy/sell TAX, and on this pad the tax is the larger stream by two
  /// orders of magnitude. The card read only the locker until now, which meant a
  /// creator could be looking at $23 of LP fees while $3,780 of tax sat
  /// somewhere the site never mentioned.
  processor: Address | null;

  /// The creator's tax, swept to USDC and waiting for them to claim it.
  ///
  /// NULL IS A REAL STATE and must not render as zero. Two different things
  /// produce a null here and neither means "you have earned nothing": a read
  /// that failed, and a launch old enough that its processor pushes the
  /// creator's tax straight to their wallet instead of parking it. Both
  /// behaviours exist on chain permanently - processors are immutable clones -
  /// so the card has to be able to say "there is nothing to claim here" without
  /// implying "you were not paid".
  parkedTaxCreatorNative18: bigint | null;

  /* ------------------------------------------------------------------------ *
   * THE THIRD POT: COLLECTED, AND NOT YET SPLIT.
   *
   * 🔴 THE CARD HAD NO STATE FOR THIS AND IT COST A CREATOR THEIR NERVE. HERA's
   * keeper collected 19.759799 USDC out of the position at block 20,374,017 and
   * the locker forwarded it to the splitter, which HELD it until the next crank
   * at 20,380,660. In the window between those two blocks the card showed
   * "Earned, not yet paid out: $0.00" - honest, because that figure is
   * UNCOLLECTED fees still in the Uniswap position and they had just been
   * collected - above "Held here for your wallet: -". Two true statements that
   * together read as "you have nothing", at the exact moment the money was
   * sitting in the splitter with the creator's name most of the way onto it.
   *
   * It is a THIRD pot and not a third rendering of either existing one:
   *
   *   pending*  still in the Uniswap position. A crank harvests it.
   *   waiting*  in the splitter, harvested, undivided. A crank splits it.
   *   parked*   divided, credited, and waiting for its owner to claim it.
   *
   * Money moves pending -> waiting -> parked, so at any moment a launch can
   * have something in all three, and they must never be summed: they have
   * different owners, different movers and different next steps.
   * ------------------------------------------------------------------------ */

  /// The splitter's quote balance beyond what it already owes somebody, which
  /// is exactly `balanceOf(quoteAsset) - accountedQuote6`. RAW UNITS OF
  /// {quoteAsset} - the balance is read off that asset, so it is in that
  /// asset's decimals - so it goes through {quoteMoney} and never
  /// {usdFromNative18}.
  ///
  /// `accountedQuote6` is parked claims PLUS undelivered principal, so
  /// subtracting it is what keeps this figure "new revenue" rather than a
  /// balance that double-counts money already promised to a claimant.
  ///
  /// NULL IS "NOT READ" AND NEVER ZERO. Both inputs are needed and a pot is
  /// known only if BOTH came back: a `balanceOf` that answered while
  /// `accountedQuote6` failed is not a small pot, it is an unknown one. The
  /// component also maps a NEGATIVE difference to null, which is reachable
  /// without either read failing - Arc blocks are ~0.5s and a crank landing
  /// between two separate `eth_call`s returns a balance from one block and an
  /// `accounted` from the next. Read at a pinned block they cannot cross, and
  /// the guard is kept anyway because a minus sign here is the one rendering
  /// this card must never produce.
  waitingQuoteRaw: bigint | null;
  /// The launched-token leg of the same pot, 18dp. NOT MONEY: it is rendered
  /// with the symbol beside it and never reaches a dollar formatter.
  waitingTokenRaw18: bigint | null;

  /// The creator's slice of what the allocation divides, in basis points, read
  /// from the splitter's own `creatorBps`.
  ///
  /// SEPARATE FROM {CreatorPayout.creatorBps}, which is the TAX allocation. This
  /// one governs LP fee revenue inside the splitter. They are different streams
  /// and a launch can weight them differently, so they are two fields.
  ///
  /// Null where it could not be read, or on the v3 line, which has no such
  /// getter: the locker splits treasury-versus-creator and nothing else.
  splitCreatorBps: number | null;

  /// The HOLDERS' slice of the same allocation, from the splitter's
  /// `dividendBps`.
  ///
  /// 🔴 IT IS READ BECAUSE THE CREATOR'S SHARE BEING ZERO IS NOT THE SAME NEWS
  /// AS THERE BEING NO REVENUE, AND THE CARD COULD NOT TELL THEM APART.
  /// BABYARGUS reads `creatorBps 0` and `dividendBps 10000`: every cent the
  /// allocation divides goes to holders. With only `creatorBps` on this type
  /// the card hid its share row and said nothing else, so a pot of 2,637 ARGUS
  /// sat under a heading promising a crank would split it and no statement
  /// anywhere of who it would be split to. Six other live launches have the
  /// same shape for the tax stream.
  ///
  /// Null on the v3 line and wherever the read failed, which both render as
  /// silence rather than as a claim about the allocation.
  splitDividendBps: number | null;

  /// Whether a crank can run at all. `distribute()` returns `(0,0)` without
  /// touching anything while `rangeBound` is false, so on a launch whose range
  /// has never been bound "a crank splits it" is a promise nobody can keep.
  /// Null is "not read", which takes the neutral copy rather than either claim.
  rangeBound: boolean | null;

  /// Whether this splitter implements the third pot AT ALL.
  ///
  /// 🔴 "THIS BUILD HAS NO SUCH POT" AND "THE READ FAILED" ARE OPPOSITE NEWS
  /// AND BOTH ARRIVE AS A NULL BALANCE. Only two splitter sources exist in the
  /// tree and both carry `accountedQuote6`, but Portals #3 and #4 are clones of
  /// an impl this repo may no longer hold, and a build without the getter makes
  /// every one of those reads revert. Keyed on the balances alone the card would
  /// then print "-" under "Could not read what the vault is holding" FOREVER, on
  /// all 23 of those launches: a permanent invented outage, which is the same
  /// defect the v3 guard in {waitingPot} exists to prevent, one line further
  /// down.
  ///
  /// THE DISTINGUISHER IS THE MULTICALL'S OWN SHAPE, not the values. A multicall
  /// that THREW answered nothing and is a transient, so the figures are unknown.
  /// A multicall that RETURNED while every splitter getter inside it reverted is
  /// a contract without that surface, and the truthful rendering of a pot that
  /// cannot exist is silence. True is the safe default: it withholds.
  waitingSupported: boolean;
};

/* ---------------------------------- split --------------------------------- */

/// The quote side of one harvest, divided the way the vault will actually
/// divide it. Both legs in the QUOTE'S OWN RAW UNITS, because that is the scale
/// the split happens in on chain.
export type FeeSplitQuoteRaw = {treasuryQuoteRaw: bigint; creatorQuoteRaw: bigint};

/**
 * Mirrors {ArgusFeeLocker-_splitQuote} exactly. Not approximately.
 *
 * Three properties are load-bearing and all three are easy to lose to a
 * "cleanup" that looks equivalent:
 *
 *  1. THE TREASURY SIDE IS THE MULTIPLICATION, the creator side is the
 *     REMAINDER. `quote - treasury`, never `quote * (BPS - bps) / BPS`. Two
 *     independent floors do not sum to the whole: at `quote = 1` and 10% the
 *     second form pays 0 and 0, and a unit disappears on a stream that runs
 *     forever. Rounding may only ever go to the creator.
 *
 *  2. IT HAPPENS IN THE QUOTE'S OWN RAW UNITS, WHICH IS WHATEVER THE VAULT
 *     MOVES. This rule used to read "in 6dp, before any scaling to native", and
 *     the reason it gave survives the correction intact: splitting a figure
 *     that has been scaled UP leaves residue the real balance cannot represent,
 *     the books promise out more than the vault can move, and the last claimer
 *     reverts. What changed is only which scale is the vault's - 6dp for a USDC
 *     launch, 18dp for an ARGUS one - so naming the unit rather than the number
 *     is what keeps the rule true on both.
 *
 *  3. It is fed THIS harvest's proceeds, never a balance. The vault's balance
 *     also contains everybody's parked claim.
 *
 * @param quoteRaw the harvest's quote leg, in raw units of the launch's quote
 * @param treasuryBps the locker's `treasuryBps`, read from the locker
 */
export function splitQuote(quoteRaw: bigint, treasuryBps: number): FeeSplitQuoteRaw {
  // Unreachable against a real locker: `initialize` reverts above BPS and there
  // is no setter, so the value on chain is always 0..10000. It is checked
  // anyway because the failure is silent otherwise - a bps over 10000 produces
  // a NEGATIVE creator share, which renders as a minus sign on a card whose
  // whole argument is that its numbers are the real ones. Loud beats plausible.
  if (!Number.isInteger(treasuryBps) || treasuryBps < 0 || treasuryBps > 10_000) {
    throw new RangeError(`treasuryBps out of range: ${treasuryBps}`);
  }
  const treasuryQuoteRaw = (quoteRaw * BigInt(treasuryBps)) / BPS;
  return {treasuryQuoteRaw, creatorQuoteRaw: quoteRaw - treasuryQuoteRaw};
}

/* -------------------------------- formatting ------------------------------- */

/// Sub-cent amounts round to "$0.00" through {formatUsd}, which reads as "there
/// is nothing here" when there is. Name the smallness instead, the same way
/// {formatCompactUsd} names its own floor.
export function usd(amountUsdc6: bigint): string {
  if (amountUsdc6 > 0n && amountUsdc6 < 10_000n) return "<$0.01";
  return formatUsd(amountUsdc6, 2);
}

/// Native 18dp in, dollars out.
///
/// THE ONLY SANCTIONED ROUTE for a `...Native18` figure to reach the screen.
/// Every parked balance the locker reports is native, and handing one straight
/// to {usd} renders it 1e12 times too large. Existing as a named function is
/// the point: `usd(toUsdc6(x))` written by hand at four call sites is three
/// chances to drop the conversion.
export function usdFromNative18(amountNative18: bigint): string {
  return usd(toUsdc6(amountNative18));
}

/// A raw quote amount as the card prints it: a headline, and the dollar line
/// that may sit under it.
export type QuoteMoney = {
  /// The headline. DOLLARS when the quote is Arc USDC, whole quote units with
  /// the symbol otherwise, and "-" when the quote's unit was not read.
  value: string;
  /// The composed dollar figure, for the line UNDER a units headline. EMPTY
  /// STRING and not "-" when there is none, so a caller's check stays a falsy
  /// test and an absent line renders as nothing rather than as a dash.
  usd: string;
};

/**
 * The one place a quote-leg figure becomes a string.
 *
 * 🔴 THREE RENDERINGS, AND WHICH ONE IS HONEST IS A FACT ABOUT THE CHAIN.
 *
 *   Arc USDC          the amount IS dollars. `usd()` exactly as before, and no
 *                     second line: "3.58 USDC" over "$3.58" is one number said
 *                     twice, and all but six launches on this pad take this
 *                     branch.
 *   a priced quote    whole quote units with the ticker, and the dollar value
 *                     beside them. BOTH, not either: the units are what the
 *                     vault will actually move and the dollars are what the
 *                     reader wants, and printing only the dollars would hide
 *                     that the payout arrives in ARGUS.
 *   an unread unit    "-". A raw amount with no decimals beside it cannot be
 *                     printed at any scale, and guessing six is the 1e12 error
 *                     this whole module is named after.
 *
 * 🔴 THE USDC BRANCH IS NOT AN OPTIMISATION AND MUST NOT BE "SIMPLIFIED" AWAY.
 * {composeUsdc6X18} through a USDC quote is the exact identity, so routing USDC
 * down the units branch would produce the same NUMBER - and a different
 * STRING, on every launch on the pad. The branch is what makes "nothing changes
 * for a USDC launch" a property this file can be tested for.
 *
 * @param raw the amount, in raw base units of the launch's quote
 */
export function quoteMoney(
  raw: bigint,
  view: Pick<LockerView, "quoteAsset" | "quote" | "quotePriceUsdc6X18">
): QuoteMoney {
  if (isUsdcQuote(view.quoteAsset)) return {value: usd(raw), usd: ""};

  const unit = view.quote;
  if (unit === null) return {value: "-", usd: ""};

  const price = view.quotePriceUsdc6X18;
  // A price that is absent or non-positive leaves the units standing on their
  // own. That is a smaller failure than an unread unit and gets a smaller
  // withholding: the reader still learns what is there, just not what it is
  // worth. See {LockerView.quotePriceUsdc6X18}.
  const dollars =
    price === null || price <= 0n
      ? ""
      : // lib/quotePricing.ts's own function, fed an AMOUNT rather than a
        // price. The arithmetic is identical - `v * price / 10**decimals /
        // 1e18` - because a price is just an amount per whole token, and
        // reusing it is what keeps one price path on this site rather than two.
        usd(
          composeUsdc6X18(raw, {
            address: view.quoteAsset,
            symbol: unit.symbol,
            decimals: unit.decimals,
            priceUsdc6X18: price,
          })
        );
  return {value: quoteAmount(raw, unit), usd: dollars};
}

/// Basis points as a percentage, with a decimal ONLY where the value needs one.
///
/// `lockerTreasuryBps` is set per deployment anywhere in 0..10000 and nothing
/// rounds it to a whole percent - `DeployArkInfra` only bounds it by
/// `ArgusConstants.BPS` - so a fixed zero-decimal render prints 250 bps as "3%"
/// beside the exact dollar figure that 2.5% produced, and the two disagree on a
/// card whose whole argument is that its numbers are the real ones.
export function pct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
}

/* --------------------------------- figures -------------------------------- */

/**
 * Every dollar figure the card prints, as strings, in one place.
 *
 * FIVE FIELDS AND NO TOTAL, deliberately. The two piles are different kinds of
 * money and summing them is a lie in the direction that costs a creator a
 * failed transaction to discover:
 *
 *   - `earned*` is still inside the Uniswap position. Nobody can claim it.
 *     Somebody has to run `collect()` first, and `collect()` PUSHES, so on the
 *     normal path it never becomes claimable at all - it lands in the wallet.
 *   - `parked*` is money sitting in the vault, withdrawable only by the address
 *     it belongs to. For the TREASURY that is always a push that failed. For
 *     the CREATOR it depends on the build: a failed push on the deployed
 *     splitter, and the ordinary result of a crank on the claim-only one. See
 *     {CreatorPayout.claimOnly}, which is what tells the two apart.
 *
 * The sibling `web/components/HarvestCard.tsx` computes
 * `claimableWeth + accrued / 2` and labels the result "Claimable", which tells
 * a creator they can withdraw money that is still in the pool. Do not add a
 * total field here to make this card look like that one.
 */
export type FeeFigures = {
  earnedCreator: string;
  earnedTreasury: string;
  parkedCreator: string;
  parkedTreasury: string;
  /// PORTAL #7's USDC bucket, per recipient, IN USDC AND AT ITS OWN SCALE.
  /// These come from `claimableUsdc6`, which is 6dp DOLLARS on every launch -
  /// it is the bucket the splitter credits after SELLING a quote it does not
  /// keep - while the two above are raw units of the launch's own quote. So
  /// they go through {usd} directly and never {quoteMoney}, which on an
  /// ARGUS launch would print dollars as ARGUS. "-" when the line has no such
  /// mapping or it was not read, which is every Portal before #7.
  parkedCreatorUsdc: string;
  parkedTreasuryUsdc: string;
  /// The connected wallet's OWN parked balance, and nothing else. "-" when it
  /// is not known - the read has not landed, or it failed.
  yours: string;
};

export function feeFigures(view: LockerView, yoursNative18: bigint | null): FeeFigures {
  const split = splitQuote(view.pendingQuoteRaw, view.treasuryBps);
  return {
    earnedCreator: quoteMoney(split.creatorQuoteRaw, view).value,
    earnedTreasury: quoteMoney(split.treasuryQuoteRaw, view).value,
    parkedCreator: quoteMoney(view.parkedCreatorQuoteRaw, view).value,
    parkedTreasury: quoteMoney(view.parkedTreasuryQuoteRaw, view).value,
    parkedCreatorUsdc: view.parkedCreatorUsdc6 === null ? "-" : usd(view.parkedCreatorUsdc6),
    parkedTreasuryUsdc: view.parkedTreasuryUsdc6 === null ? "-" : usd(view.parkedTreasuryUsdc6),
    yours: yoursNative18 === null ? "-" : usdFromNative18(yoursNative18),
  };
}

/// Whether the "Parked in the vault" block appears at all. Both sides, because
/// a visitor who is neither should still see that the vault is holding
/// somebody's money.
/// Expressed through {parkedRows} rather than beside it, so the question "is
/// there anything to show" and the question "which rows" cannot drift into
/// disagreeing - a section that renders with every row hidden is an empty box
/// with a heading on it.
export function anyParked(view: LockerView): boolean {
  return parkedRows(view, false).show;
}

/* ------------------------- collected, not yet split ------------------------ */

/// The third pot as a STATE rather than a number, because the number alone
/// cannot carry the difference between "nothing is waiting" and "we could not
/// find out", and those are the two readings the HERA incident turned on.
export type WaitingPot =
  /// At least one of the two reads did not land, or they landed across a crank
  /// and disagreed. Withhold: see {LockerView.waitingQuoteRaw}.
  | {kind: "unknown"}
  /// Both legs read cleanly and both are zero. The splitter is holding nothing.
  | {kind: "none"}
  | {kind: "some"; quoteRaw: bigint; tokenRaw18: bigint};

/// A pot is known only if BOTH its legs are. Half a reading is not a small
/// pot, and rendering it as one is the same defect as calling a failed read
/// zero - it is just harder to notice, because the figure looks plausible.
export function waitingPot(view: LockerView): WaitingPot {
  // THE v3 LINE HAS NO THIRD POT AT ALL, and that is not the same fact as a
  // failed read. `ArgusFeeLocker.collect()` splits and pushes inside the one
  // transaction, so nothing is ever held undivided and there is no splitter to
  // ask. Without this guard every v3 launch renders "-" under "Could not read
  // what the vault is holding", which invents an outage on a card whose whole
  // job is not inventing claims. Silence is the truthful rendering of a pot
  // that does not exist, and `none` is what the component renders as silence.
  if (view.splitter === null) return {kind: "none"};
  // AND THE SAME ARGUMENT FOR A SPLITTER BUILD THAT HAS NO SUCH POT. A Portal
  // #3/#4 clone without `accountedQuote6` reverts every read behind this
  // figure, which is indistinguishable from an outage if only the balances are
  // consulted - and reporting it as one would put a permanent "could not read"
  // on 23 healthy launches. See {LockerView.waitingSupported}.
  if (!view.waitingSupported) return {kind: "none"};

  const quoteRaw = view.waitingQuoteRaw;
  const tokenRaw18 = view.waitingTokenRaw18;
  if (quoteRaw === null || tokenRaw18 === null) return {kind: "unknown"};
  if (quoteRaw <= 0n && tokenRaw18 <= 0n) return {kind: "none"};
  return {kind: "some", quoteRaw, tokenRaw18};
}

/// What the next crank will credit the creator out of the waiting pot.
///
/// 🔴 A DOLLAR FIGURE ONLY WHERE ONE IS HONEST, AND ON HERA IT WOULD NOT HAVE
/// BEEN. The splitter takes `treasuryBps` of TOTAL VALUE and the allocation
/// divides the rest, so
///
///     creator credit = V * (BPS - treasuryBps) * creatorBps / BPS^2
///
/// where `V` is BOTH legs valued at spot. (`wQuote` cancels: the treasury's cut
/// leaves `potQuote6 = V*(BPS-t)*wQuote/BPS^2` and the creator takes
/// `creatorBps/wQuote` of it. See {ArgusV4HookedSplitter6-_net} and `_shares`.)
/// Checked against HERA's crank at block 20,380,660: treasury 5.599114 puts
/// `V` at 55.99, and 27.715207/50.392 is 55.00% with 10.078257/50.392 at
/// 20.00%, which is `creatorBps 5500` and `dividendBps 2000` to four figures.
///
/// THE TOKEN LEG IS THE WHOLE DIFFICULTY. This card cannot price it without the
/// pool key and `stateView`, which is two more reads and two more ways to be
/// wrong, and it is still approximate after the netting's slippage. So:
///
///   token leg zero      the quote pot IS `V`, and the figure is exact to the
///                       unit. Print it.
///   token leg non-zero  `V` is larger than anything this card can see, so a
///                       figure derived from the quote leg alone UNDERSTATES.
///                       On HERA it would have printed $9.78 against the
///                       27.715207 actually credited - a 2.8x understatement,
///                       which is the same lie as "$0.00" with more digits.
///                       Print the SHARE, which is exact, and withhold the
///                       amount.
export type CreatorShare =
  /// Nothing waiting, or no `creatorBps` to divide by. Say nothing at all.
  | {kind: "hidden"}
  /// The pot itself is unknown, so its share is too.
  | {kind: "unknown"}
  /// `bps` is the creator's share of total value, treasury already removed.
  | {kind: "amount"; value: string; bps: number}
  | {kind: "percent"; value: string; bps: number};

/// One recipient's slice of the waiting pot. The arithmetic above, with the
/// allocation's basis points as a parameter, because the creator's share and
/// the holders' share are the SAME sum over a different `bps` - and writing it
/// twice is how the two come to disagree about the treasury's cut.
///
/// @param bps the recipient's slice of what the allocation divides, in basis
///        points off the splitter. Null is "no such field or it did not read".
/// @param label the field's name, for the RangeError only.
function shareOfWaiting(view: LockerView, bps: number | null, label: string): CreatorShare {
  const pot = waitingPot(view);
  if (pot.kind === "none") return {kind: "hidden"};

  // Null is the v3 line, which has no allocation to read, and a failed read.
  // Neither permits an estimate, and neither is worth a sentence.
  if (bps === null) return {kind: "hidden"};
  // A RECIPIENT WITH NO SLICE HAS NO SHARE TO ESTIMATE.
  // POTATO is 100% burn: creatorBps is 0, and the card printed "0%" over a
  // paragraph explaining that it was an estimate of what the next crank would
  // credit and that it would wait for the creator to claim it. Three sentences
  // about the handling of nothing, on a token whose whole design is that the
  // fees are burned. The pot above still shows, because the money is real and
  // the burn is what happens to it; only that slice of it is absent, which is
  // the truthful rendering of a slice that does not exist.
  if (bps === 0) return {kind: "hidden"};
  // Loud beats plausible, exactly as in {splitQuote}: an out-of-range bps
  // silently yields a share over 100% or a negative one, on a card whose whole
  // argument is that its numbers are the real ones.
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError(`${label} out of range: ${bps}`);
  }
  if (!Number.isInteger(view.treasuryBps) || view.treasuryBps < 0 || view.treasuryBps > 10_000) {
    throw new RangeError(`treasuryBps out of range: ${view.treasuryBps}`);
  }
  if (pot.kind === "unknown") return {kind: "unknown"};

  const afterTreasury = BPS - BigInt(view.treasuryBps);
  const shareBps = Number((afterTreasury * BigInt(bps)) / BPS);

  if (pot.tokenRaw18 > 0n) return {kind: "percent", value: pct(shareBps), bps: shareBps};

  // ONE division at the end, not two. `quote * afterTreasury / BPS` followed by
  // `* bps / BPS` truncates twice and drifts a unit low on small pots.
  const shareQuoteRaw = (pot.quoteRaw * afterTreasury * BigInt(bps)) / (BPS * BPS);
  // THROUGH {quoteMoney} AND NOT {usd}, which is the whole of the alt-quote fix
  // at this call site: on an ARGUS launch this slice is raw 18dp ARGUS, and
  // `usd()` would print it as dollars a million million times too large.
  return {kind: "amount", value: quoteMoney(shareQuoteRaw, view).value, bps: shareBps};
}

export function creatorShareOfWaiting(view: LockerView): CreatorShare {
  return shareOfWaiting(view, view.splitCreatorBps, "splitCreatorBps");
}

/// What the next crank will pay HOLDERS out of the waiting pot.
///
/// 🔴 THE CASE THE CARD HAD NO WORDS FOR, AND IT IS NOT A RARE ONE. BABYARGUS
/// reads `creatorBps 0` and `dividendBps 10000`: the creator is paid nothing
/// and holders are paid everything the allocation divides. With only the
/// creator's share on the card, a launch like that showed a pot, a sentence
/// saying a crank would split it, and no statement anywhere of who it goes to -
/// so the only thing a reader could conclude from a hidden creator row was that
/// something was missing.
///
/// IT IS A DIFFERENT KIND OF SHARE FROM THE CREATOR'S, and the note beside it
/// says so: the creator's is CREDITED and then waits for them to claim it, and
/// this one is PAID by the crank itself. Same arithmetic, opposite ending.
export function dividendShareOfWaiting(view: LockerView): CreatorShare {
  return shareOfWaiting(view, view.splitDividendBps, "splitDividendBps");
}

/// The line under the waiting figure: where the money is, and who moves it.
///
/// 🔴 IT MUST NOT PROMISE A DELIVERY. The keeper cranks, and the crank pays the
/// dividend, the burn and the liquidity add on its own. It does NOT deliver the
/// creator's share: that is credited by the crank and then waits for the
/// creator to claim it with the button on this card. Copy saying otherwise is
/// the same false promise that had a creator pressing a button that could not
/// pay them.
export function waitingNote(view: LockerView): string {
  const pot = waitingPot(view);
  if (pot.kind === "none") return "";
  if (pot.kind === "unknown") {
    return "Could not read what the vault is holding, so the figure is withheld rather than shown as zero.";
  }
  // `distribute()` returns without touching anything while this is false, so
  // "a crank splits it" would be a promise nobody can keep. Null is "not read"
  // and takes the ordinary sentence rather than either claim.
  if (view.rangeBound === false) {
    return "Collected out of the pool and held by the vault. No crank can split it until this launch's range is bound.";
  }
  return "Collected out of the pool and held by the vault until a crank splits it. Anyone can run a crank, and nobody needs to.";
}

/// The line under the creator's estimated share.
///
/// NEUTRAL AS TO THE READER, like every other sentence in this file: anybody can
/// open this page and for all but one wallet "you" is false.
export function creatorShareNote(share: CreatorShare): string {
  if (share.kind === "hidden") return "";
  if (share.kind === "unknown") return "Withheld until the figure above can be read.";
  const base =
    "An estimate of what the next crank credits, not a balance anyone can claim yet. Once credited it waits for the creator to claim it here.";
  if (share.kind === "percent") {
    return `A token leg is waiting too, so the share is shown rather than a dollar figure it would understate. ${base}`;
  }
  return base;
}

/// The line under the holders' share.
///
/// SHORTER THAN THE CREATOR'S ON PURPOSE. The creator's slice needs three
/// clauses because its ending is unusual: it is credited and then waits to be
/// claimed. A dividend has no such step - the crank pays it - so the only thing
/// worth saying is that the figure is an estimate of the next one.
export function dividendShareNote(share: CreatorShare): string {
  if (share.kind === "hidden") return "";
  if (share.kind === "unknown") return "Withheld until the figure above can be read.";
  const base = "An estimate of what the next crank pays out, not a balance.";
  if (share.kind === "percent") {
    return `A token leg is waiting too, so the share is shown rather than a figure it would understate. ${base}`;
  }
  return base;
}

/* ------------------------------ lifetime paid ------------------------------ */

/// A quote's unit, which a raw amount of it cannot be printed without.
export type QuoteUnit = {symbol: string; decimals: number};

/// The lifetime payout as it crosses from the server walk to the card:
/// decimal strings, because bigints do not cross into a client component.
///
/// THREE CURRENCIES, each in its own raw units, and the quote's unit rides
/// with its amount. `usdc6` is USDC; `quoteRaw` is the launch's quote when that
/// is not USDC (ARGUS on Portal #6, 18dp); `token18` is the launched token.
export type CreatorPaidRead = {
  nativeUsdc18?: string;
  usdc6: string;
  quoteRaw: string;
  token18: string;
  payments: number;
  /// What `quoteRaw` is counted in. Null only while `quoteRaw` is zero.
  quote: QuoteUnit | null;
};

/// The walk's sums as {CreatorPaidRead}, or null.
///
/// NULL, NOT A SMALLER FIGURE, when there is a quote leg and nothing names its
/// unit: a raw amount with no decimals beside it is the 1e12 error waiting for
/// a formatter. A USDC launch always names its unit, so this only withholds on
/// a quote the site does not know.
export function creatorPaidRead(
  sums: Pick<PayoutSums, "usdc6" | "quoteRaw" | "token18" | "payments" | "nativeUsdc18"> | null,
  quote: QuoteUnit | null
): CreatorPaidRead | null {
  if (!sums) return null;
  if (sums.quoteRaw > 0n && quote === null) return null;
  return {
    ...(sums.nativeUsdc18!==undefined?{nativeUsdc18:sums.nativeUsdc18.toString()}:{}),
    usdc6: sums.usdc6.toString(),
    quoteRaw: sums.quoteRaw.toString(),
    token18: sums.token18.toString(),
    payments: sums.payments,
    quote,
  };
}

/// The lifetime figures of a {CreatorPaidRead}, parsed, or all null when the
/// walk did not complete. The card's other fields come from its own reads.
export function paidFromRead(
  read: CreatorPaidRead | null | undefined
): Pick<CreatorPayout, "paidUsdc6" | "paidQuoteRaw" | "paidQuote" | "paidToken18" | "payments"> {
  if (!read) return {paidUsdc6: null, paidQuoteRaw: null, paidQuote: null, paidToken18: null, payments: null};
  return {
    paidUsdc6: BigInt(read.usdc6),
    paidQuoteRaw: BigInt(read.quoteRaw),
    paidQuote: read.quote,
    paidToken18: BigInt(read.token18),
    payments: read.payments,
  };
}

/**
 * What a launch has actually paid its creator, and what is still waiting.
 *
 * WHY THESE TWO SIT TOGETHER. A creator pressed "Claim tax", nothing happened,
 * and they reported the site as broken. Nothing was broken: their tax had
 * already been pushed to their wallet, so the claimable figure was correctly
 * zero. A zero with no history beside it cannot tell the difference between
 * "you were already paid" and "nothing has ever accrued", and those are opposite
 * pieces of news. Neither number answers on its own; the pair does.
 *
 * THE SCALES, NAMED, because the USDC leg here is SIX decimals and every other
 * dollar figure the card handles is native eighteen. `Paid(to, 0x3600, amount)`
 * carries `amountUsdc6` - see `_pushQuote` - so it goes through {usd} and never
 * {usdFromNative18}, which would render $197.80 as $197,803,814.00.
 *
 * 🔴 THE QUOTE LEG IS DOLLARS ONLY WHEN THE QUOTE IS USDC. `_pushQuote`
 * names its amount `amountUsdc6` on every build, and on an ARGUS launch that
 * amount is 18dp ARGUS. So a launch's quote leg lands in `paidUsdc6` only when
 * its quote is USDC, and in `paidQuoteRaw` otherwise; Portal #7's USDC payouts
 * on such a launch land in `paidUsdc6` beside it. The card never converts one
 * into the other: a quote paid last month is not worth today's price.
 */
export type CreatorPayout = {
  /// Lifetime received in USDC: `Paid` plus `Claimed`, 6dp. NULL when the
  /// log walk did not cover the launch's whole history - never zero. See
  /// lib/payouts.ts for why a partial walk is withheld rather than shown.
  paidUsdc6: bigint | null;
  /// Lifetime received in the launch's quote when that quote is not USDC, in
  /// RAW units of it. Zero on a USDC launch. Null exactly when `paidUsdc6` is.
  paidQuoteRaw: bigint | null;
  /// The unit `paidQuoteRaw` is counted in. Null when there is no quote leg.
  paidQuote: QuoteUnit | null;
  paidToken18: bigint | null;
  /// How many separate payments those sums are made of - distinct transactions,
  /// not log rows. It is here because it is what turns a figure into a receipt:
  /// "$223.44 across 13 payments" says the stream is RUNNING, which "$223.44"
  /// alone does not, and it is the thing a creator checks when they want to know
  /// whether the last one arrived. Null when the walk did not complete.
  payments: number | null;
  /// The creator's balance sitting in the vault rather than in their wallet.
  /// RAW UNITS OF THE LAUNCH'S QUOTE, to match
  /// {LockerView.parkedCreatorQuoteRaw} which is the same money. Null is "not
  /// read".
  ///
  /// 🔴 WHY IT IS THERE IS NOT IN THIS NUMBER. It is one mapping
  /// with two meanings, and {claimOnly} is the only thing that separates them:
  /// on the push build a balance here is money a transfer FAILED to deliver, on
  /// the claim-only build it is the ordinary result of a healthy crank. Read on
  /// its own the figure cannot tell a creator which happened, and for a year it
  /// was described as only ever the first.
  parkedQuoteRaw: bigint | null;
  /// The creator's PORTAL #7 USDC balance, 6dp, or null where there is no such
  /// mapping to read. It is the same money as {LockerView.parkedCreatorUsdc6}.
  ///
  /// 🔴 IT IS NOT ADDED TO `parkedQuoteRaw`, AND THAT IS NOT CAUTION. The two
  /// are different mappings in different currencies: on a #7 launch quoted in
  /// something that is not keep-listed, `parkedQuoteRaw` holds raw units of
  /// THAT quote and this one holds dollars, so a sum would be the 1e12 error
  /// with a plausible answer. `claim(account)` pays both in one transaction,
  /// which is why they appear together and are still counted apart.
  parkedUsdc6: bigint | null;
  /// The token leg of the same balance, 18dp of the LAUNCHED token, not money.
  ///
  /// 🔴 IT HAS NO WRITER AT ALL ON THE HOOKED LINE, and the first
  /// version of this comment said it was "only ever called with the treasury",
  /// which is wrong on BOTH builds. MEASURED on the merged splitter and on its
  /// parent: `claimableToken18` is written in exactly one place,
  /// `_pushToken`'s failure branch, and `_pushToken` HAS ZERO CALL SITES - it
  /// is `private`, so that is the whole search. The token pot's named slot is
  /// the BURN, sent straight to `0x…dEaD` by {_allocate}, and the treasury is
  /// paid in quote only. So this figure is permanently zero on the hooked line
  /// and its branch below is unreachable rather than rare.
  ///
  /// KEPT AND READ ANYWAY, not deleted. A future splitter that calls
  /// `_pushToken` makes it live again with no change here, and the cost of
  /// reading a mapping that answers zero is one word. What is NOT kept is the
  /// claim that a non-zero value here would be evidence about which build is
  /// running: it would be a failed delivery on either.
  ///
  /// 🔴 NULL MEANS "NOT READ" HERE AND NOTHING ELSE, which is NARROWER than
  /// {LockerView.parkedCreatorToken18}, where null also covers "this line has
  /// no such mapping". The card collapses that second meaning to `0n` before it
  /// builds this type, because on the v3 line zero is the TRUE answer to "how
  /// much of the token is waiting" rather than an absence of one. Keeping both
  /// meanings in one null is what let {paidNote} print "All sent, nothing
  /// waiting" over a leg it had failed to read.
  parkedToken18: bigint | null;
  /// Whether this launch's vault CREDITS the creator's quote share instead of
  /// sending it, so that {parkedQuoteRaw} being non-zero is normal rather than
  /// a failure.
  ///
  /// 🔴 IT IS A PROPERTY OF THE BUILD, NOT OF THE BALANCE, and it
  /// cannot be derived from anything else on this type. See
  /// {portalIsClaimOnly}: the two splitter builds are identical across the
  /// whole ABI, so the answer comes from which Portal the launch was found on.
  /// FALSE is the safe default and is what every launch on chain today is.
  claimOnly: boolean;
  /// The launch's CREATOR SHARE of the tax, in basis points, or null when it
  /// could not be read.
  ///
  /// 🔴 ZERO IS A REAL AND COMMON SETTING, AND WITHOUT IT THIS BLOCK
  /// LIES. Six of the eighteen live launches send their creator nothing at all -
  /// $ARK splits its tax 50/50 between buybacks and dividends and gives the
  /// creator none of it - so "nothing has been paid out yet" under a $0.00 is
  /// true only in the way that a promise of future payment is false. The money
  /// is not late; it is never coming, and the allocation above the fold already
  /// says so. Null is "not read", which reads as the ordinary case rather than
  /// as a claim about the configuration.
  creatorBps: number | null;
};

/// Whether the lifetime block has anything to say. It needs the walk to have
/// completed; a parked balance on its own is already covered by the "Parked in
/// the vault" section and does not need a second home.
export function hasPaidHistory(p: CreatorPayout): boolean {
  return p.paidUsdc6 !== null;
}

/// Whether ANY currency has been paid. Every one counts: a creator paid only
/// in ARGUS, or only in the token, has been paid.
function anythingPaid(p: CreatorPayout): boolean {
  return (p.paidUsdc6 ?? 0n) > 0n || (p.paidQuoteRaw ?? 0n) > 0n || (p.paidToken18 ?? 0n) > 0n;
}

/// A raw amount of a quote, in whole tokens with its symbol: "5,723.58 ARGUS".
/// Through a float, which is exact far past the two places shown.
export function quoteAmount(raw: bigint, unit: QuoteUnit): string {
  const n = Number(formatUnits(raw, unit.decimals));
  return `${n.toLocaleString("en-US", {maximumFractionDigits: 2})} ${unit.symbol}`;
}

/// The line under the CLAIMABLE figure.
///
/// 🔴 THE DISTINCTION IS CARRIED BY THE PAIR OF TILES, NOT BY
/// EITHER LINE ALONE, and that is what makes four words enough. Read together
/// the three states are unambiguous:
///
///   Across 13 payments   /  All sent, nothing waiting   -> paid, and up to date
///   Nothing paid yet     /  Nothing waiting             -> nothing has accrued
///   Pays its creator nothing /  (silent)                -> and never will
///
/// That is the distinction this whole card exists for: a creator pressed
/// "Claim tax", nothing moved, and they reported the site as broken, because a
/// zero with nothing beside it cannot say whether the money already arrived.
/// Shortening the words is fine; collapsing any two of those three rows is not.
///
/// 🔴 A FOURTH ROW, AND IT IS THE ONE THAT USED TO BE WRONG. A
/// balance in the vault has two causes and they are opposite news:
///
///   Waiting for the creator to withdraw  -> claim-only: normal, nothing failed
///   A payout could not be delivered      -> push build: a transfer bounced
///
/// The card said the second for both, and under claim-only the second is false
/// for every creator with anything unclaimed - which, since the crank credits
/// them on every trade, is the ordinary state rather than a rare one. It is
/// {CreatorPayout.claimOnly} that separates them, and that field is a fact
/// about the launch's Portal rather than about the figure.
///
/// ORDER IS THE ARGUMENT. A vault balance outranks everything, because it is
/// the only state with an action in it - on both builds, and for opposite
/// reasons. An unread balance is withheld rather than called zero - the same
/// rule {yoursNote} follows, and the reason survives the change with a second
/// one added: on the push build a balance that failed to read is exactly the
/// one most likely to hold something, because failing IS how money lands
/// there, and on the claim-only build it is likelier still, because money
/// lands there on every crank.
export function paidNote(p: CreatorPayout): string {
  if (p.paidUsdc6 === null) return "";
  if ((p.parkedQuoteRaw ?? 0n) > 0n || (p.parkedToken18 ?? 0n) > 0n) {
    // NEUTRAL AS TO THE READER, like every other sentence this function
    // returns: it is prose about a launch and does not know which wallet is
    // connected. {claimParkedButton} carries the invitation to withdraw.
    return p.claimOnly
      ? "Waiting for the creator to withdraw"
      : "A payout could not be delivered";
  }
  // 🔴 EITHER LEG UNREAD WITHHOLDS, AND ONLY THE QUOTE ONE USED TO. The guard
  // below was `parkedQuoteRaw === null` alone, so a launch whose TOKEN leg
  // failed to read while its quote leg answered zero fell through to "All sent,
  // nothing waiting" - a positive claim about somebody's money made from a read
  // that did not complete, which is the one thing this whole card exists not to
  // do. It is reachable: `claimableToken18` is fetched with `.catch(() => null)`
  // in FeeClaimCard, so a single failed `eth_call` produced it.
  //
  // The v3 line does NOT reach this. It has no token mapping at all, so the
  // card passes 0n rather than null - see {CreatorPayout.parkedToken18} - and
  // null here now means "not read" and nothing else.
  if (p.parkedQuoteRaw === null || p.parkedToken18 === null) return "Could not be read";
  // NOTHING, because the tile beside this one has already said it and two
  // sentences about one launch paying its creator nothing is the wordiness
  // this pass exists to remove.
  if (p.creatorBps === 0) return "";
  if (anythingPaid(p)) return "All sent, nothing waiting";
  return "Nothing waiting";
}


/// The line under the LIFETIME figure: what it counts.
///
/// "Across 13 payments" and not a sentence. The heading says who was paid and
/// the figure says how much, so the only thing left worth a reader's eye is
/// that the stream RAN - thirteen times, not once. See {paidNote} for the
/// three-state distinction the two lines carry between them.
///
/// The count is DISTINCT PAYMENTS, so it is the number of times money moved,
/// not the number of log rows it took to record it.
export function paidLifetimeNote(p: CreatorPayout): string {
  if (p.paidUsdc6 === null) return "";
  if (anythingPaid(p)) {
    const n = p.payments;
    // NOTHING rather than a sentence when the count is missing. The figure
    // above is already the whole claim; "since this launch opened" is what a
    // lifetime total MEANS, and the heading already says who it went to. This
    // branch is defensive anyway - the count comes off the same walk as the
    // money, so money without a count is not reachable from the card.
    if (n === null || n <= 0) return "";
    return `Across ${n} ${n === 1 ? "payment" : "payments"}`;
  }
  if (p.creatorBps === 0) return "This launch pays its creator nothing";
  return "Nothing paid yet";
}


/// The two figures of the lifetime block, as strings, and what else was paid.
///
/// `paid` is a HISTORY and `parked` is a BALANCE, and that is why they are
/// converted by different functions - see the note on {CreatorPayout}. "-" for
/// a figure that was not read, the same placeholder {FeeFigures.yours} uses.
///
/// `paid` IS DOLLARS UNLESS THE LAUNCH HAS ONLY EVER PAID IN ITS QUOTE. A
/// Portal #6 ARGUS launch pays its creator ARGUS and nothing else, and "$0.00"
/// over three ARGUS payments reads as no money. So that one case heads with
/// the ARGUS amount, and every other quote leg goes to `alsoPaidInQuote`, for
/// the line under the tiles. Nothing is ever converted between the two.
///
/// 🔴 AND `paid` IS NEVER COMPOSED INTO DOLLARS, THOUGH `parked` NOW IS. The
/// two look like the same kind of figure and are not: a balance exists NOW and
/// today's quote price is the right one for it, while a payment made three
/// weeks ago was not made at today's ARGUS price and nothing in the sum knows
/// what it was made at. Same rule lib/quotePricing.ts draws between a spot
/// price and a series, applied to one card's two tiles.
///
/// `parkedUsdc` IS ITS OWN LINE FOR THE SAME REASON `alsoPaidInQuote` IS: the
/// tile above it is one figure in one currency, and Portal #7's USDC bucket is
/// a second currency on the same launch. Empty string when there is none, which
/// is every launch before #7.
///
/// @param quote the launch's quote, for the BALANCE only. Taken as a parameter
///        rather than added to {CreatorPayout} because it is a fact about the
///        launch and that type is a fact about one recipient's money.
export function paidFigures(
  p: CreatorPayout,
  quote: Pick<LockerView, "quoteAsset" | "quote" | "quotePriceUsdc6X18">
): {
  paid: string;
  parked: string;
  parkedUsd: string;
  parkedUsdc: string;
  alsoPaidInQuote: string;
} {
  const money = p.parkedQuoteRaw === null ? null : quoteMoney(p.parkedQuoteRaw, quote);
  const parked = money === null ? "-" : money.value;
  const parkedUsd = money === null ? "" : money.usd;
  const parkedUsdc = (p.parkedUsdc6 ?? 0n) > 0n ? usd(p.parkedUsdc6 ?? 0n) : "";
  const rest = {parked, parkedUsd, parkedUsdc};
  if (p.paidUsdc6 === null) return {paid: "-", ...rest, alsoPaidInQuote: ""};
  const quoteLeg = p.paidQuote && (p.paidQuoteRaw ?? 0n) > 0n ? quoteAmount(p.paidQuoteRaw ?? 0n, p.paidQuote) : "";
  if (quoteLeg && p.paidUsdc6 === 0n) return {paid: quoteLeg, ...rest, alsoPaidInQuote: ""};
  return {paid: usd(p.paidUsdc6), ...rest, alsoPaidInQuote: quoteLeg};
}

/// Which rows the "Parked in the vault" section shows, given that the block
/// above may already have shown the creator's side.
///
/// WITHOUT THIS THE SAME NUMBER APPEARS TWICE. "Still to be claimed: $5.00" and
/// "Parked in the vault - Creator: $5.00" are one balance, and a creator reading
/// both concludes there are two of them. So when the lifetime block is on
/// screen it owns the creator's row, and this section falls back to what it
/// alone can say: the treasury's.
/// PORTAL #7 ADDS A SECOND ROW PER RECIPIENT RATHER THAN A SECOND NUMBER IN
/// THE FIRST. `claimableQuote6` and `claimableUsdc6` are two mappings holding
/// two currencies, and on a converted launch only the second one has anything
/// in it, so folding them into one row would either print dollars over raw
/// quote units or hide the money that is actually there.
export function parkedRows(
  view: LockerView,
  creatorShownAbove: boolean
): {show: boolean; creator: boolean; treasury: boolean; creatorUsdc: boolean; treasuryUsdc: boolean} {
  const creator = !creatorShownAbove && view.parkedCreatorQuoteRaw > 0n;
  // The creator's USDC hides on the same condition the quote row does: when the
  // lifetime block is on screen it owns the creator's side, and it carries this
  // bucket too - see {paidFigures.parkedUsdc}. Otherwise the same balance would
  // be counted twice on one card.
  const creatorUsdc = !creatorShownAbove && (view.parkedCreatorUsdc6 ?? 0n) > 0n;
  const treasury = view.parkedTreasuryQuoteRaw > 0n;
  const treasuryUsdc = (view.parkedTreasuryUsdc6 ?? 0n) > 0n;
  return {
    show: creator || treasury || creatorUsdc || treasuryUsdc,
    creator,
    treasury,
    creatorUsdc,
    treasuryUsdc,
  };
}

/// The sentence under the vault rows, which is a different sentence depending on
/// WHICH rows are showing.
///
/// 🔴 ONE HEADING OVER TWO KINDS OF MONEY, AND ONLY ONE OF THEM
/// FAILED. This block said "A collect could not pay these directly, so they
/// wait here" over whatever it happened to be showing. On a claim-only launch
/// the creator's row is not a failure at all - it is the crank doing its job -
/// while the TREASURY's row still is one on every build, because the treasury
/// is the one named recipient the splitter still pushes to. So the two rows
/// need two clauses, and the block can show either or both.
///
/// THE CREATOR'S ROW APPEARS HERE ONLY WHEN THE LIFETIME BLOCK IS ABSENT - see
/// {parkedRows} - which today means the log walk did not complete. So on a
/// claim-only launch this is the failure-copy path a reader reaches by way of
/// an RPC hiccup, and it would have told them their healthy accrual was
/// stranded.
///
/// The second sentence is unconditional because it is true of every row here on
/// every build: `claim()` pays `msg.sender`, so a balance can only ever leave
/// to the address it is recorded against.
export function parkedNote(input: {
  creator: boolean;
  treasury: boolean;
  claimOnly: boolean;
}): string {
  const {creator, treasury, claimOnly} = input;
  if (!creator && !treasury) return "";

  const ownership = "Only the wallet a balance belongs to can withdraw it.";
  const accrued =
    "The creator's share is credited here as it accrues, rather than sent out automatically.";
  const failed = (subject: string) => `A payout could not be delivered to ${subject}, so it waits here.`;

  if (creator && claimOnly) {
    return treasury ? `${accrued} ${failed("the treasury")} ${ownership}` : `${accrued} ${ownership}`;
  }
  if (creator && treasury) return `${failed("these addresses")} ${ownership}`;
  return `${failed(creator ? "the creator" : "the treasury")} ${ownership}`;
}

/* ------------------------------ the parked claim --------------------------- */

/// Whether the card may offer to withdraw a parked payout, and what the control
/// says.
///
/// 🔴 `claim()` PAYS `msg.sender` AND NOBODY ELSE - ON EVERY SPLITTER THAT IS
/// ON CHAIN TODAY, WHICH IS WHAT THIS GATE IS ABOUT. The four deployed
/// `ArgusV4HookedSplitter` implementations take NO ARGUMENTS - `claim()`,
/// selector 0x4e71d92d - unlike the v3 processor's `claim(address)`, which
/// names its beneficiary and is therefore safe to offer to a passing visitor.
///
/// ⚠️ THE SPLITTER IN `src/` NOW TAKES THE ACCOUNT TOO, so on a claim-only
/// Portal the reason below stops applying: a stranger pressing it would pay the
/// CREATOR rather than read its own empty balance, and would be doing the
/// creator a favour. THE GATE IS KEPT ANYWAY AND THE REASON IS NOT THE
/// CONTRACT'S. Whether this card invites a visitor to spend gas settling
/// somebody else's fees is a product question, and `DEPLOYED_CLAIM_ONLY_PORTALS`
/// is still empty, so loosening it today would widen a control over a
/// population of zero. `FeeClaimCard.claimParked` dispatches on the build and
/// records the same gap at its own definition. Here a stranger pressing it sends a
/// transaction that reads THEIR empty balance, reverts `NothingToClaim()`, and
/// costs them gas to learn nothing. Verified on chain by `eth_call` against
/// $LOCK's splitter from three different addresses: all three revert with
/// 0x969bf728, which is `NothingToClaim()`.
///
/// So the control EXISTS ONLY WHERE PRESSING IT WORKS. Not disabled, not
/// explained - absent. That is the rule this whole card was rewritten around:
/// a creator pressed a claim button, nothing moved, and they reported the site
/// as broken. A button that cannot pay the person looking at it is that bug
/// with a different label.
///
/// FOUR THINGS MUST ALL HOLD, and each of them fails closed:
///
///  1. A splitter to call. Null on the v3 line, whose parked balances are the
///     locker's and are already served by the button at the foot of the card.
///  2. Something actually parked, in EITHER leg. `claim()` pays both and
///     reverts only when both are zero, so a creator with only tokens waiting
///     still gets the control. A leg that could not be READ counts as nothing
///     here - null is not a balance, and offering to spend gas on a maybe is
///     the one direction that costs the reader money.
///  3. The connected wallet IS the creator. This is the `msg.sender` rule
///     above, and it is why the card reads the creator off the splitter rather
///     than off the Portal: the address that gates the button and the address
///     the parked balance was read for have to be the same one.
///  4. No transaction already in flight.
export type ParkedClaim = {show: boolean; label: string; disabled: boolean};

export function claimParkedButton(input: {
  /// The hooked line's fee vault, or null where there is none to call.
  splitter: Address | null;
  /// The creator as the VAULT reports it, not as the Portal does.
  creator: Address;
  account: Address | null;
  /// Raw units of the launch's quote, the same scale
  /// {LockerView.parkedCreatorQuoteRaw} carries.
  ///
  /// THE GATE BELOW COMPARES IT TO ZERO AND NOTHING ELSE, so the rescale from
  /// "native 18dp" to "the quote's own units" cannot move it: a balance is
  /// positive or it is not, whatever the decimals.
  parkedQuoteRaw: bigint | null;
  /// 18dp of the launched token.
  parkedToken18: bigint | null;
  /// PORTAL #7's USDC leg, 6dp. Null on every earlier line, which has no such
  /// mapping - and on a converted #7 launch it is the ONLY leg with anything in
  /// it, so a gate that ignored it would hide the button from the one creator
  /// whose money is actually waiting.
  parkedUsdc6: bigint | null;
  /// The verb of a transaction in flight, or null.
  busy: string | null;
}): ParkedClaim {
  const {splitter, creator, account, parkedQuoteRaw, parkedToken18, parkedUsdc6, busy} = input;
  const hidden = {show: false, label: "", disabled: true};

  if (splitter === null) return hidden;
  // Null is NOT a balance. See rule 2. `claim` pays all three legs and reverts
  // only when every one of them is zero, so ANY of them being non-zero is a
  // press that moves money.
  if ((parkedQuoteRaw ?? 0n) <= 0n && (parkedToken18 ?? 0n) <= 0n && (parkedUsdc6 ?? 0n) <= 0n) {
    return hidden;
  }
  // Case-insensitive for the same reason {isCreator} is: `readContract` answers
  // checksummed and `requestAddresses` may answer lowercase, and a `===` here
  // would hide the button from the one wallet that can press it.
  if (!account || account.toLowerCase() !== creator.toLowerCase()) return hidden;

  if (busy !== null) return {show: true, label: `${busy}...`, disabled: true};
  return {show: true, label: "Claim what is waiting", disabled: false};
}

/* --------------------------------- states --------------------------------- */

/// True when `collect()` would actually move something.
///
/// `collect()` succeeds on an empty position by design - keepers call it
/// speculatively and a revert would turn "nothing to do" into a failed
/// transaction. That makes the UI the only thing standing between a visitor and
/// a transaction that costs gas and moves nothing. Both legs count: a zero quote
/// side with a non-zero token side still has a burn to perform.
export function hasPending(view: LockerView | null): boolean {
  return (
    !!view &&
    view.positionBound &&
    view.pendingKnown &&
    // BOTH COMPARISONS ARE AGAINST ZERO, which is why this gate - and the
    // creator branch of {feeButton} that reads it - is unmoved by the quote's
    // decimals. See {claimParkedButton}'s `parkedQuoteRaw`.
    (view.pendingQuoteRaw > 0n || view.pendingTokenRaw18 > 0n)
  );
}

/// A position IS bound and the harvest simulation did not complete.
///
/// NOT the same as `!pendingKnown`. `pendingKnown` is initialised FROM
/// `positionBound`, so an unbound vault also has it false, and collapsing the
/// two tells a creator with a brand new launch that the network is broken.
export function pendingUnreadable(view: LockerView | null): boolean {
  return !!view && view.positionBound && !view.pendingKnown;
}

/// Whether the connected wallet has parked money to withdraw.
///
/// `null` is NOT ZERO, it is "not known" - either the read has not landed yet
/// or it failed. It is treated as not-claimable because the button it gates
/// sends a real transaction, and `claim()` reverts with `NothingToClaim` on a
/// zero balance. Guessing yes costs a failed transaction; guessing no costs a
/// refresh. This is the only direction that is safe to guess in.
export function canClaim(yoursNative18: bigint | null): boolean {
  return (yoursNative18 ?? 0n) > 0n;
}

/// Case-insensitive, and that is not fussiness. `readContract` hands back a
/// checksummed address and `requestAddresses()` may hand back a lowercase one,
/// so a `===` here tells a creator looking at their own launch that they are
/// not the creator, on the one card where that matters.
export function isCreator(view: LockerView | null, account: Address | null): boolean {
  return !!account && !!view && account.toLowerCase() === view.creator.toLowerCase();
}

/* --------------------------------- button --------------------------------- */

/// What pressing the button does. `collect-and-claim` runs `collect()` first and
/// then `claim()`, but only if the post-collect re-read shows a parked balance:
/// on the normal path `collect()` pushed the money straight to the wallet and a
/// `claim()` behind it reverts with `NothingToClaim`.
export type FeeButtonAction = "connect" | "none" | "collect" | "collect-and-claim" | "claim";

export type FeeButton = {label: string; disabled: boolean; action: FeeButtonAction};

/**
 * The card's whole button state machine.
 *
 * SIX INPUT DIMENSIONS, and the reason this is a function rather than a chain
 * of ternaries in a component body is that they interact: bound or not, the
 * harvest read landing or not, either accrual leg being non-zero, a parked
 * balance for the connected wallet or not, that wallet being the creator or
 * not, and a transaction in flight.
 *
 * TWO RULES THAT ARE NOT OBVIOUS FROM THE LABELS.
 *
 * `claim()` IS NOT GATED ON BEING THE CREATOR. It pays `msg.sender` and reads
 * `claimableNative18[msg.sender]`, and a push can fail for the treasury, for a
 * redirected payout, for anybody. A stranger with a parked balance is entitled
 * to it and must get an enabled button.
 *
 * "No fees to collect" IS A POSITIVE CLAIM ABOUT THE FEES. It may only be made
 * when a read succeeded and returned zero. When the harvest simulation failed
 * the honest answer is that the figures are unknown, and saying "no fees" on the
 * strength of a call that did not complete is the exact defect this card was
 * rewritten to stop making. `hasPending` folds those two states together
 * because both must disable the button; the LABEL must not fold them.
 */
export function feeButton(input: {
  view: LockerView | null;
  account: Address | null;
  /// Native 18dp, or null when not known. See {canClaim}.
  yoursNative18: bigint | null;
  /// The verb of a transaction in flight, or null.
  busy: string | null;
}): FeeButton {
  const {view, account, yoursNative18, busy} = input;

  if (!account) return {label: "Connect wallet", disabled: false, action: "connect"};

  // Answered before anything is computed about the fees, because a transaction
  // in flight overrides all of it. `!== null` rather than truthiness so the test
  // matches the type this field actually has - a verb, or nothing - instead of
  // treating an empty verb as "not busy" and re-enabling the button mid-send.
  if (busy !== null) return {label: `${busy}...`, disabled: true, action: "none"};

  const pending = hasPending(view);
  const claimable = canClaim(yoursNative18);
  const disabled = !pending && !claimable;

  if (!pending && !claimable) {
    return {
      label: pendingUnreadable(view) ? "Cannot read fees" : "No fees to collect",
      disabled,
      action: "none",
    };
  }
  if (!pending) return {label: "Claim your fees", disabled, action: "claim"};

  /*
   * 🔴 A CREATOR IS NEVER OFFERED collect() OR distribute(), AND THIS IS THE
   * WHOLE OF THE "DEV SELL" FIX.
   *
   * Both calls are permissionless on chain and that is deliberate - the hosting
   * doc's argument that a stolen keeper key loses nothing rests on neither being
   * a privilege - so there is nothing to gate in the contracts and nothing here
   * is a security boundary. It is purely about WHOSE WALLET SENDS THE SWAP.
   *
   * distribute() sells the collected tax through the launch's own pool.
   * Explorers and trading bots attribute that swap to the EOA whose transaction
   * triggered it, so a creator who presses this is recorded as the seller and
   * badged "Dev". The tokens come out of the split contract and never touch
   * their balance, but nobody reading a bot feed can see that.
   *
   * Measured on ARGOS (0xe86688...) over 28 hours: the keeper cranked 13 times
   * and the creator cranked 13 times beside it. All thirteen of theirs were
   * reported as dev sells to their own holders. The keeper had been doing the
   * job correctly the entire time; the button was the only reason they were in
   * the loop at all.
   *
   * So the creator keeps claim(), which moves ONLY their own credited share and
   * sells nothing, and the keeper does the rest on its own. A non-creator may
   * still crank: they are pushing somebody else's fees along at their own gas
   * cost, and no feed is going to call that a dev sell.
   */
  if (isCreator(view, account)) {
    return claimable
      ? {label: "Claim your fees", disabled: false, action: "claim"}
      : {label: "Nothing to claim yet", disabled: true, action: "none"};
  }
  if (claimable) {
    return {label: "Collect & claim", disabled, action: "collect-and-claim"};
  }
  return {label: "Collect fees", disabled, action: "collect"};
}

/// The line under the "Earned, still in the pool" rows, or NOTHING when there
/// is nothing wrong.
///
/// IT USED TO EXPLAIN THE HEALTHY STATE, and that was the noise. "Not claimable
/// yet. Collect moves it out of the pool and pays both sides in the same
/// transaction" described the ordinary case, which is the case the button
/// directly beneath it already describes by being labelled "Collect". A card
/// that narrates its own normal state has spent three lines to say nothing
/// happened.
///
/// The two states that remain are the ones a reader cannot work out from what
/// is on screen: no position bound, and a read that failed. Both explain why a
/// figure is missing or a control is disabled, which is the only thing a note
/// under a number is for.
///
/// Empty string rather than null so the caller's check stays a falsy test and
/// no call site has to learn a new shape.
export function pendingNote(view: LockerView): string {
  if (!view.positionBound) {
    return "No position is bound to this vault yet, so there is nothing to harvest.";
  }
  if (!view.pendingKnown) {
    return "Could not read what the position has earned. The figures are withheld rather than shown as zero, and collecting is disabled until the read succeeds.";
  }
  return "";
}

/// The line under the "Yours" headline. FOUR states, and the first one is the
/// reason this is a function at all.
///
/// `yoursNative18 === null` is "no number came back", which happens two ways:
/// the read has not landed yet, or it threw and the component caught it. The
/// card correctly renders the headline itself as "-" in that case, but the
/// sentence under it used to fall through to "Nothing parked for this wallet."
/// That is a positive claim about somebody's money made from the absence of any
/// information about it, and it is the same defect as saying "No fees to
/// collect" on a failed harvest read - the one {feeButton} is written to avoid.
/// A wallet whose balance failed to read is exactly the wallet most likely to
/// have something in it: on the push build because failing is how money lands
/// there, and on the claim-only build because a crank puts it there every time.
/// The rule is unchanged by that change; it gained a second reason.
///
/// Both readings of `null` are covered by one sentence rather than split into a
/// third state in the component: "has not been read" is true whether the read is
/// still in flight or already failed, and neither reading permits the claim that
/// there is nothing there.
///
/// @param who the connected address, ALREADY SHORTENED. Formatting stays in the
///        component; which of the four sentences to show is the decision, and
///        that is what lives here.
export function yoursNote(input: {
  yoursNative18: bigint | null;
  isCreator: boolean;
  who: string;
}): string {
  const {yoursNative18, isCreator, who} = input;

  if (yoursNative18 === null) {
    return "This wallet's parked balance has not been read, so the figure above is withheld rather than shown as zero.";
  }
  if (canClaim(yoursNative18)) return `Waiting for ${who} to withdraw.`;
  // NOTHING, for the same reason as `pendingNote`. Both remaining cases said a
  // version of "nothing is parked, which is fine" under a figure already
  // reading $0.00 - and the section they sit in is now hidden entirely when
  // that is true, so these were describing a state the reader cannot see.
  return "";
}

/** Normal withdrawal control: no state can select a processing call. */
export function claimOnlyFeeButton(input: Parameters<typeof feeButton>[0]): FeeButton {
  if (!input.account) return {label: "Connect wallet", disabled: false, action: "connect"};
  if (input.busy !== null) return {label: `${input.busy}...`, disabled: true, action: "none"};
  if (input.yoursNative18 === null) return {label: "Claim balance unavailable", disabled: true, action: "none"};
  return input.yoursNative18 > 0n
    ? {label: "Claim your fees", disabled: false, action: "claim"}
    : {label: "Nothing to claim yet", disabled: true, action: "none"};
}
