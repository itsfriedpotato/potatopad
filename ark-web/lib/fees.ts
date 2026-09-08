import type {Address} from "viem";

import {formatUsd, toUsdc6} from "./arc";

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
  /// Parked in the locker because a direct payment failed. Native 18dp.
  parkedCreatorNative18: bigint;
  parkedTreasuryNative18: bigint;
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
 *   - `parked*` is money a push already failed to deliver, sitting in the
 *     locker, withdrawable only by the address it belongs to.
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

/* ------------------------------ lifetime paid ------------------------------ */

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
 * THE SCALES, NAMED, because the quote leg here is SIX decimals and every other
 * figure the card handles is native eighteen. `Paid(to, quoteAsset, amount)`
 * carries `amountUsdc6` - see `_pushQuote` - so it goes through {usd} and never
 * {usdFromNative18}, which would render $197.80 as $197,803,814.00.
 */
export type CreatorPayout = {
  /// Lifetime received: `Paid` plus `Claimed`, both currencies. NULL when the
  /// log walk did not cover the launch's whole history - never zero. See
  /// lib/payouts.ts for why a partial walk is withheld rather than shown.
  paidQuote6: bigint | null;
  paidToken18: bigint | null;
  /// How many separate payments those sums are made of - distinct transactions,
  /// not log rows. It is here because it is what turns a figure into a receipt:
  /// "$223.44 across 13 payments" says the stream is RUNNING, which "$223.44"
  /// alone does not, and it is the thing a creator checks when they want to know
  /// whether the last one arrived. Null when the walk did not complete.
  payments: number | null;
  /// Waiting in the splitter because a push could not land. Native 18dp for the
  /// quote leg, to match {LockerView.parkedCreatorNative18} which is the same
  /// money. Null is "not read".
  parkedNative18: bigint | null;
  /// The token leg of the same park, 18dp of the LAUNCHED token, not money.
  parkedToken18: bigint | null;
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
  return p.paidQuote6 !== null;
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
/// ORDER IS THE ARGUMENT. A parked balance outranks everything, because it is
/// the only state with an action in it. An unread balance is withheld rather
/// than called zero - the same rule {yoursNote} follows, and for the same
/// reason: a balance that failed to read is exactly the one most likely to have
/// something in it, since parking IS the failure path.
export function paidNote(p: CreatorPayout): string {
  if (p.paidQuote6 === null) return "";
  if ((p.parkedNative18 ?? 0n) > 0n || (p.parkedToken18 ?? 0n) > 0n) {
    return "A payout could not be delivered";
  }
  if (p.parkedNative18 === null) return "Could not be read";
  // NOTHING, because the tile beside this one has already said it and two
  // sentences about one launch paying its creator nothing is the wordiness
  // this pass exists to remove.
  if (p.creatorBps === 0) return "";
  if (p.paidQuote6 > 0n || (p.paidToken18 ?? 0n) > 0n) return "All sent, nothing waiting";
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
  if (p.paidQuote6 === null) return "";
  if (p.paidQuote6 > 0n || (p.paidToken18 ?? 0n) > 0n) {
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


/// The two dollar figures of the lifetime block, as strings.
///
/// `paid` is 6dp and `parked` is native 18dp, and they are converted by
/// different functions on purpose - see the note on {CreatorPayout}. "-" for a
/// figure that was not read, the same placeholder {FeeFigures.yours} uses.
export function paidFigures(p: CreatorPayout): {paid: string; parked: string} {
  return {
    paid: p.paidQuote6 === null ? "-" : usd(p.paidQuote6),
    parked: p.parkedNative18 === null ? "-" : usdFromNative18(p.parkedNative18),
  };
}

/// Which rows the "Parked in the vault" section shows, given that the block
/// above may already have shown the creator's side.
///
/// WITHOUT THIS THE SAME NUMBER APPEARS TWICE. "Still to be claimed: $5.00" and
/// "Parked in the vault - Creator: $5.00" are one balance, and a creator reading
/// both concludes there are two of them. So when the lifetime block is on
/// screen it owns the creator's row, and this section falls back to what it
/// alone can say: the treasury's.
export function parkedRows(
  view: LockerView,
  creatorShownAbove: boolean
): {show: boolean; creator: boolean; treasury: boolean} {
  const creator = !creatorShownAbove && view.parkedCreatorNative18 > 0n;
  const treasury = view.parkedTreasuryNative18 > 0n;
  return {show: creator || treasury, creator, treasury};
}

/* ------------------------------ the parked claim --------------------------- */

/// Whether the card may offer to withdraw a parked payout, and what the control
/// says.
///
/// 🔴 `claim()` PAYS `msg.sender` AND NOBODY ELSE. The hooked splitter's
/// claim takes NO ARGUMENTS - `claim()`, selector 0x4e71d92d - unlike the v3
/// processor's `claim(address)`, which names its beneficiary and is therefore
/// safe to offer to a passing visitor. Here a stranger pressing it sends a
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
  /// The verb of a transaction in flight, or null.
  busy: string | null;
}): ParkedClaim {
  const {splitter, creator, account, parkedNative18, parkedToken18, busy} = input;
  const hidden = {show: false, label: "", disabled: true};

  if (splitter === null) return hidden;
  // Null is NOT a balance. See rule 2.
  if ((parkedNative18 ?? 0n) <= 0n && (parkedToken18 ?? 0n) <= 0n) return hidden;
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
  if (isCreator(view, account) || claimable) {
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
/// have something parked in it, since parking is itself the failure path.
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
