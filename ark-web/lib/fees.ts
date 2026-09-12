import {formatUnits, type Address} from "viem";

import {formatUsd, toUsdc6} from "./arc";
import type {PayoutSums} from "./payouts";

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
 * THE TWO SCALES. Arc's gas token IS USDC. The native balance is 18dp and the
 * ERC-20 view at 0x3600 is the SAME MONEY at 6dp, exactly 1e12 apart. Every
 * value here carries its scale in its name:
 *
 *   ...Usdc6      raw 0x3600 units, which is what the pool pays the position
 *                 and what {formatUsd} expects.
 *   ...Native18   the native balance. {ArgusFeeLocker-claimableNative18} is this
 *                 one, and its field name says so.
 *
 * A native figure handed to {formatUsd} without {toUsdc6} renders a trillion
 * times too large: 5 USDC of parked fees prints as $5,000,000. Nothing in this
 * file mixes the two without a conversion on the same line.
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
  /// claim this: it is still in the pool. USDC 6dp.
  pendingQuoteUsdc6: bigint;
  /// Launched-token leg accrued in the position. Burned by {collect}, never paid
  /// to anyone. Token 18dp.
  pendingTokenRaw18: bigint;
  /// Sitting in the vault rather than in the wallet it is owed to. Native 18dp.
  ///
  /// TWO FIELDS, TWO MEANINGS, AND ONLY ONE OF THEM IS FIXED. The treasury's is
  /// always a payment that FAILED - it is the one named recipient the splitter
  /// still pushes to on every build. The creator's is a failed payment on the
  /// deployed splitter and an ordinary accrual on the claim-only one, which is
  /// what {claimOnly} below exists to say.
  parkedCreatorNative18: bigint;
  parkedTreasuryNative18: bigint;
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
  /// is exactly `balanceOf(quoteAsset) - accountedQuote6`. SIX DECIMALS, like
  /// every other raw 0x3600 figure, so it goes through {usd} and never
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
  waitingQuoteUsdc6: bigint | null;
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
/// divide it. Both legs 6dp, because that is the scale the split happens in.
export type FeeSplitUsdc6 = {treasuryUsdc6: bigint; creatorUsdc6: bigint};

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
 *  2. IT HAPPENS IN 6dp, BEFORE any scaling to native. Splitting a native
 *     figure instead leaves sub-1e12 residue that the ERC-20 view cannot
 *     represent, which is the classic residual-carry bug: the books promise out
 *     more than the vault can move and the last claimer reverts.
 *
 *  3. It is fed THIS harvest's proceeds, never a balance. The locker's native
 *     balance also contains everybody's parked {claimableNative18}.
 *
 * @param quoteUsdc6 the harvest's quote leg, 6dp
 * @param treasuryBps the locker's `treasuryBps`, read from the locker
 */
export function splitQuote(quoteUsdc6: bigint, treasuryBps: number): FeeSplitUsdc6 {
  // Unreachable against a real locker: `initialize` reverts above BPS and there
  // is no setter, so the value on chain is always 0..10000. It is checked
  // anyway because the failure is silent otherwise - a bps over 10000 produces
  // a NEGATIVE creator share, which renders as a minus sign on a card whose
  // whole argument is that its numbers are the real ones. Loud beats plausible.
  if (!Number.isInteger(treasuryBps) || treasuryBps < 0 || treasuryBps > 10_000) {
    throw new RangeError(`treasuryBps out of range: ${treasuryBps}`);
  }
  const treasuryUsdc6 = (quoteUsdc6 * BigInt(treasuryBps)) / BPS;
  return {treasuryUsdc6, creatorUsdc6: quoteUsdc6 - treasuryUsdc6};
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
  /// These come from `claimableUsdc6`, which is 6dp dollars, while the two
  /// above are native 18dp - so they go through {usd} and never
  /// {usdFromNative18}. "-" when the line has no such mapping or it was not
  /// read, which is every Portal before #7.
  parkedCreatorUsdc: string;
  parkedTreasuryUsdc: string;
  /// The connected wallet's OWN parked balance, and nothing else. "-" when it
  /// is not known - the read has not landed, or it failed.
  yours: string;
};

export function feeFigures(view: LockerView, yoursNative18: bigint | null): FeeFigures {
  const split = splitQuote(view.pendingQuoteUsdc6, view.treasuryBps);
  return {
    earnedCreator: usd(split.creatorUsdc6),
    earnedTreasury: usd(split.treasuryUsdc6),
    parkedCreator: usdFromNative18(view.parkedCreatorNative18),
    parkedTreasury: usdFromNative18(view.parkedTreasuryNative18),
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
  /// and disagreed. Withhold: see {LockerView.waitingQuoteUsdc6}.
  | {kind: "unknown"}
  /// Both legs read cleanly and both are zero. The splitter is holding nothing.
  | {kind: "none"}
  | {kind: "some"; quoteUsdc6: bigint; tokenRaw18: bigint};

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

  const quoteUsdc6 = view.waitingQuoteUsdc6;
  const tokenRaw18 = view.waitingTokenRaw18;
  if (quoteUsdc6 === null || tokenRaw18 === null) return {kind: "unknown"};
  if (quoteUsdc6 <= 0n && tokenRaw18 <= 0n) return {kind: "none"};
  return {kind: "some", quoteUsdc6, tokenRaw18};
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

export function creatorShareOfWaiting(view: LockerView): CreatorShare {
  const pot = waitingPot(view);
  if (pot.kind === "none") return {kind: "hidden"};

  const creatorBps = view.splitCreatorBps;
  // Null is the v3 line, which has no allocation to read, and a failed read.
  // Neither permits an estimate, and neither is worth a sentence.
  if (creatorBps === null) return {kind: "hidden"};
  // A LAUNCH THAT CREDITS ITS CREATOR NOTHING HAS NO SHARE TO ESTIMATE.
  // POTATO is 100% burn: creatorBps is 0, and the card printed "0%" over a
  // paragraph explaining that it was an estimate of what the next crank would
  // credit and that it would wait for the creator to claim it. Three sentences
  // about the handling of nothing, on a token whose whole design is that the
  // fees are burned. The pot above still shows, because the money is real and
  // the burn is what happens to it; only the creator's slice of it is absent,
  // which is the truthful rendering of a slice that does not exist.
  if (creatorBps === 0) return {kind: "hidden"};
  // Loud beats plausible, exactly as in {splitQuote}: an out-of-range bps
  // silently yields a share over 100% or a negative one, on a card whose whole
  // argument is that its numbers are the real ones.
  if (!Number.isInteger(creatorBps) || creatorBps < 0 || creatorBps > 10_000) {
    throw new RangeError(`splitCreatorBps out of range: ${creatorBps}`);
  }
  if (!Number.isInteger(view.treasuryBps) || view.treasuryBps < 0 || view.treasuryBps > 10_000) {
    throw new RangeError(`treasuryBps out of range: ${view.treasuryBps}`);
  }
  if (pot.kind === "unknown") return {kind: "unknown"};

  const afterTreasury = BPS - BigInt(view.treasuryBps);
  const shareBps = Number((afterTreasury * BigInt(creatorBps)) / BPS);

  if (pot.tokenRaw18 > 0n) return {kind: "percent", value: pct(shareBps), bps: shareBps};

  // ONE division at the end, not two. `quote * afterTreasury / BPS` followed by
  // `* creatorBps / BPS` truncates twice and drifts a unit low on small pots.
  const creatorUsdc6 = (pot.quoteUsdc6 * afterTreasury * BigInt(creatorBps)) / (BPS * BPS);
  return {kind: "amount", value: usd(creatorUsdc6), bps: shareBps};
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
  sums: Pick<PayoutSums, "usdc6" | "quoteRaw" | "token18" | "payments"> | null,
  quote: QuoteUnit | null
): CreatorPaidRead | null {
  if (!sums) return null;
  if (sums.quoteRaw > 0n && quote === null) return null;
  return {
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
  /// Native 18dp for the quote leg, to match {LockerView.parkedCreatorNative18}
  /// which is the same money. Null is "not read".
  ///
  /// 🔴 WHY IT IS THERE IS NOT IN THIS NUMBER. It is one mapping
  /// with two meanings, and {claimOnly} is the only thing that separates them:
  /// on the push build a balance here is money a transfer FAILED to deliver, on
  /// the claim-only build it is the ordinary result of a healthy crank. Read on
  /// its own the figure cannot tell a creator which happened, and for a year it
  /// was described as only ever the first.
  parkedNative18: bigint | null;
  /// The creator's PORTAL #7 USDC balance, 6dp, or null where there is no such
  /// mapping to read. It is the same money as {LockerView.parkedCreatorUsdc6}.
  ///
  /// 🔴 IT IS NOT ADDED TO `parkedNative18`, AND THAT IS NOT CAUTION. The two
  /// are different mappings in different currencies: on a #7 launch quoted in
  /// something that is not keep-listed, `parkedNative18` holds raw units of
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
  /// sending it, so that {parkedNative18} being non-zero is normal rather than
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
  if ((p.parkedNative18 ?? 0n) > 0n || (p.parkedToken18 ?? 0n) > 0n) {
    // NEUTRAL AS TO THE READER, like every other sentence this function
    // returns: it is prose about a launch and does not know which wallet is
    // connected. {claimParkedButton} carries the invitation to withdraw.
    return p.claimOnly
      ? "Waiting for the creator to withdraw"
      : "A payout could not be delivered";
  }
  // 🔴 EITHER LEG UNREAD WITHHOLDS, AND ONLY THE QUOTE ONE USED TO. The guard
  // below was `parkedNative18 === null` alone, so a launch whose TOKEN leg
  // failed to read while its quote leg answered zero fell through to "All sent,
  // nothing waiting" - a positive claim about somebody's money made from a read
  // that did not complete, which is the one thing this whole card exists not to
  // do. It is reachable: `claimableToken18` is fetched with `.catch(() => null)`
  // in FeeClaimCard, so a single failed `eth_call` produced it.
  //
  // The v3 line does NOT reach this. It has no token mapping at all, so the
  // card passes 0n rather than null - see {CreatorPayout.parkedToken18} - and
  // null here now means "not read" and nothing else.
  if (p.parkedNative18 === null || p.parkedToken18 === null) return "Could not be read";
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
/// `paid` is 6dp and `parked` is native 18dp, and they are converted by
/// different functions on purpose - see the note on {CreatorPayout}. "-" for a
/// figure that was not read, the same placeholder {FeeFigures.yours} uses.
///
/// `paid` IS DOLLARS UNLESS THE LAUNCH HAS ONLY EVER PAID IN ITS QUOTE. A
/// Portal #6 ARGUS launch pays its creator ARGUS and nothing else, and "$0.00"
/// over three ARGUS payments reads as no money. So that one case heads with
/// the ARGUS amount, and every other quote leg goes to `alsoPaidInQuote`, for
/// the line under the tiles. Nothing is ever converted between the two.
///
/// `parkedUsdc` IS ITS OWN LINE FOR THE SAME REASON `alsoPaidInQuote` IS: the
/// tile above it is one figure in one currency, and Portal #7's USDC bucket is
/// a second currency on the same launch. Empty string when there is none, which
/// is every launch before #7.
export function paidFigures(p: CreatorPayout): {
  paid: string;
  parked: string;
  parkedUsdc: string;
  alsoPaidInQuote: string;
} {
  const parked = p.parkedNative18 === null ? "-" : usdFromNative18(p.parkedNative18);
  const parkedUsdc = (p.parkedUsdc6 ?? 0n) > 0n ? usd(p.parkedUsdc6 ?? 0n) : "";
  if (p.paidUsdc6 === null) return {paid: "-", parked, parkedUsdc, alsoPaidInQuote: ""};
  const quoteLeg = p.paidQuote && (p.paidQuoteRaw ?? 0n) > 0n ? quoteAmount(p.paidQuoteRaw ?? 0n, p.paidQuote) : "";
  if (quoteLeg && p.paidUsdc6 === 0n) return {paid: quoteLeg, parked, parkedUsdc, alsoPaidInQuote: ""};
  return {paid: usd(p.paidUsdc6), parked, parkedUsdc, alsoPaidInQuote: quoteLeg};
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
  const creator = !creatorShownAbove && view.parkedCreatorNative18 > 0n;
  // The creator's USDC hides on the same condition the quote row does: when the
  // lifetime block is on screen it owns the creator's side, and it carries this
  // bucket too - see {paidFigures.parkedUsdc}. Otherwise the same balance would
  // be counted twice on one card.
  const creatorUsdc = !creatorShownAbove && (view.parkedCreatorUsdc6 ?? 0n) > 0n;
  const treasury = view.parkedTreasuryNative18 > 0n;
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
  /// Native 18dp, the same scale {LockerView.parkedCreatorNative18} carries.
  parkedNative18: bigint | null;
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
  const {splitter, creator, account, parkedNative18, parkedToken18, parkedUsdc6, busy} = input;
  const hidden = {show: false, label: "", disabled: true};

  if (splitter === null) return hidden;
  // Null is NOT a balance. See rule 2. `claim` pays all three legs and reverts
  // only when every one of them is zero, so ANY of them being non-zero is a
  // press that moves money.
  if ((parkedNative18 ?? 0n) <= 0n && (parkedToken18 ?? 0n) <= 0n && (parkedUsdc6 ?? 0n) <= 0n) {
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
    (view.pendingQuoteUsdc6 > 0n || view.pendingTokenRaw18 > 0n)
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
