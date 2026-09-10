import type {Address} from "viem";

import type {BoardEntry} from "@/lib/board";
import type {Portfolio} from "@/lib/portfolio/holdings";

/* ------------------------------------------------------------------------- *
 * Average cost basis, folded from one wallet's fills in one token.
 *
 * PURE, and the heart of PnL for the same reason every fold in this directory
 * is split from its read: a cost basis is arithmetic over a LEDGER, and the two
 * ways it goes wrong are both silent. It can be wrong in the integers, and it
 * can be wrong because the ledger is short. Neither raises anything.
 *
 * 🔴 A BASIS COMPUTED OVER A PARTIAL WINDOW IS NOT AN APPROXIMATION, IT IS A
 * FALSE STATEMENT ABOUT SOMEBODY'S MONEY. Arc produces about 2 blocks a second
 * and `eth_getLogs` is capped at 10,000 blocks, so one day of history is ~17
 * requests PER TOKEN and a page render cannot read a wallet's history at all.
 * Everything here therefore folds rows an out-of-band keeper wrote, and every
 * way the row set can be short has a named field on the way out. The one thing
 * this module will never do is answer with a number that looks whole.
 *
 * 🔴 MULTIPLY BEFORE YOU DIVIDE, EVERY TIME. The average cost of one raw unit
 * of an 18dp token is `costUsdc6 / qty`, and for any position under about a
 * million dollars that integer is EXACTLY ZERO. An implementation that forms a
 * per-unit average and multiplies it back would release zero cost on every sell
 * and book the entire proceeds as profit, on a page that otherwise looks
 * completely normal. So a sell releases `cost * q / qty` in that order, which is
 * also the floor-division convention `pricedUsdc6` follows: a share of a
 * position can never price above the whole of it, and a full exit releases
 * `cost * qty / qty`, which is `cost` exactly and leaves no dust behind a zero
 * balance.
 * ------------------------------------------------------------------------- */

/// What one row DID to the position. Four kinds, and the third is why this is a
/// union rather than a signed quantity.
///
/// 🔴 A TRANSFER IN IS NOT A BUY. Tokens arrive by airdrop, by a launch
/// allocation, by somebody else's wallet, and none of those has a purchase
/// price. Folding one in as a buy at the market invents a cost that was never
/// paid, which moves realised P&L on every later sell. The owner-approved rule
/// is to price it at RECEIPT and label it an estimate, so the kind is carried
/// all the way to the fold and the estimated share of the cost comes out as its
/// own field.
export type FillKind =
  /// Paid the quote asset, received the token. `usdc6` is what was paid.
  | "buy"
  /// Sent the token, received the quote asset. `usdc6` is the proceeds.
  | "sell"
  /// The token arrived without a purchase. `usdc6` is the writer's estimate of
  /// what it was worth AT RECEIPT, and 0 means the writer could not establish
  /// one - see {Basis.unpricedInQty}, which is where that lands. It is never
  /// treated as a gift worth nothing.
  | "transfer-in"
  /// The token left without a sale. There are no proceeds, so nothing is
  /// realised: see {Basis.transferredOutCostUsdc6}.
  | "transfer-out";

/// The part of a fill this fold reads.
///
/// NARROWER THAN THE STORED ROW ON PURPOSE, the same way `BalanceReader` is
/// narrower than a viem client. The stored row carries a wallet, a token, a
/// transaction hash and a source discriminator (see lib/portfolio/fills.ts);
/// none of that changes an integer here, and a fold that took the full row
/// would make every test fixture a full row.
export type BasisFill = {
  kind: FillKind;
  /// The token leg, in the token's OWN base units. Raw, matching
  /// `BalanceSweep.answered`, so a quantity out of this fold can be compared
  /// with a live `balanceOf` without a conversion in between.
  qtyRaw: bigint;
  /// The quote leg in 6dp USDC, ALWAYS AS A MAGNITUDE. Never native 18dp. On
  /// Arc the gas token is USDC and the two views are one balance exactly 1e12
  /// apart, so a native figure arriving here is a basis a trillion times too
  /// large and it will not look wrong anywhere on the way.
  usdc6: bigint;
  /// Execution order. Both, because two fills in one block are ordered only by
  /// the log index and a sell folded before its buy manufactures a hole.
  block: number;
  logIndex: number;
};

/// One wallet's position in one token, and every way the ledger behind it can
/// be short.
export type Basis = {
  /// Raw token units the fills account for. Compare with a live `balanceOf`:
  /// see {Position.driftQty}, which is the cheapest completeness check there is.
  qty: bigint;
  /// What `qty` cost, in 6dp USDC. Not a per-unit average: see the header.
  costUsdc6: bigint;
  /// How much of `costUsdc6` came from receipt-priced arrivals rather than from
  /// purchases. Carried pro rata through every sell, so a position half bought
  /// and half airdropped still reports the estimated half after a partial exit.
  ///
  /// A page showing a cost that is mostly this must say so. It is an estimate
  /// of what something was worth on the day it turned up, not a price anyone
  /// was charged.
  estimatedCostUsdc6: bigint;
  /// Booked gain and loss on sells the ledger had a cost for. Signed.
  realisedUsdc6: bigint;
  /// 🔴 TOKEN UNITS SOLD THAT THE LEDGER HAD NO BASIS FOR. Non-zero means the
  /// index MISSED a fill: the wallet sold more than it is recorded as having
  /// acquired. The alternative implementations are both worse than saying so -
  /// going negative propagates a nonsense cost into every later figure, and
  /// clamping to zero silently reports the whole proceeds of those units as
  /// profit. A basis with this set is INCOMPLETE and a page must say so rather
  /// than print a total.
  unbasedQty: bigint;
  /// What those unbased units fetched. Deliberately NOT folded into
  /// `realisedUsdc6`: their cost is unknown, so their gain is unknown, and
  /// booking the proceeds as pure profit is the exact error this field exists
  /// to keep out of the total.
  unbasedProceedsUsdc6: bigint;
  /// Token units that arrived with no receipt price the writer could establish.
  /// They hold a cost of zero, so any sale of them looks like pure profit; this
  /// is the count that lets a page refuse to say that.
  unpricedInQty: bigint;
  /// Cost released by tokens that LEFT without being sold. Not a loss and not a
  /// gain: nothing was received. It is here so a page can explain why a cost
  /// basis dropped with no realised figure to match it.
  transferredOutCostUsdc6: bigint;
  /// Rows folded. Zero is a real answer and it is not the same fact as "this
  /// wallet never traded": see {foldPnl}, where no rows at all is the case that
  /// nulls a total.
  fills: number;
};

/// Whether a basis is a complete account of the position.
///
/// THREE WAYS TO BE SHORT AND ONE FUNCTION THAT KNOWS ALL THREE, so a page
/// cannot check two of them and forget the third. Exported rather than inlined
/// for the reason `launchStage` is: the same condition written out at four call
/// sites is four chances to disagree.
export function basisComplete(b: Basis): boolean {
  return b.unbasedQty === 0n && b.unpricedInQty === 0n;
}

const EMPTY: Basis = {
  qty: 0n,
  costUsdc6: 0n,
  estimatedCostUsdc6: 0n,
  realisedUsdc6: 0n,
  unbasedQty: 0n,
  unbasedProceedsUsdc6: 0n,
  unpricedInQty: 0n,
  transferredOutCostUsdc6: 0n,
  fills: 0,
};

/// Chronological: block ascending, then log index ascending.
///
/// PURE AND EXPORTED because it is the half a live read cannot exercise, and it
/// is the mirror image of `byNewestFirst` in lib/trades.ts - a ledger folds
/// forwards while a table renders backwards, and the two orders living in one
/// codebase is exactly how a fold acquires the wrong one.
export function byOldestFirst(a: BasisFill, b: BasisFill): number {
  if (a.block !== b.block) return a.block - b.block;
  return a.logIndex - b.logIndex;
}

/// Fold one wallet's fills in one token into a position.
///
/// 🔴 IT SORTS RATHER THAN REQUIRING SORTED INPUT, and that is not politeness.
/// Rows come back from a JSON file in insertion order and from Postgres in
/// whatever order the planner chose, and a keeper that re-walked a window writes
/// them again out of sequence. A sell folded before its buy does not throw: it
/// reports `unbasedQty`, which is this module's word for "the index is broken",
/// on a ledger that is in fact complete. The sort costs one pass and removes a
/// whole class of false alarms.
///
/// DUPLICATES ARE NOT THE FOLD'S PROBLEM. A fill is identified by wallet,
/// transaction and log index, and the STORE enforces that on write - see
/// `fillKey` in lib/portfolio/fills.ts. De-duplicating here as well would mean
/// two owners of one rule, and the fold would then quietly repair a store that
/// had stopped being idempotent instead of the store being fixed.
export function foldBasis(fills: readonly BasisFill[]): Basis {
  if (fills.length === 0) return {...EMPTY};

  const rows = [...fills].sort(byOldestFirst);
  let qty = 0n;
  let cost = 0n;
  let estCost = 0n;
  let realised = 0n;
  let unbasedQty = 0n;
  let unbasedProceeds = 0n;
  let unpricedIn = 0n;
  let transferredOutCost = 0n;

  for (const f of rows) {
    // A row with no quantity moves nothing. It is not an error and it is not
    // counted against completeness: the pool's own internal moves decode this
    // way, and lib/trades.ts already drops the ones with no dollar leg.
    const q = f.qtyRaw > 0n ? f.qtyRaw : 0n;
    const usd = f.usdc6 > 0n ? f.usdc6 : 0n;

    if (f.kind === "buy" || f.kind === "transfer-in") {
      qty += q;
      cost += usd;
      if (f.kind === "transfer-in") {
        estCost += usd;
        // Priced at zero is "we could not price it", NEVER "it was free". Left
        // unrecorded it would show as a 100% gain the moment it was sold.
        if (usd === 0n) unpricedIn += q;
      }
      continue;
    }

    // Sells and transfers out both RELEASE cost, and they differ only in
    // whether anything came back. Sharing the release keeps the one line that
    // must never be written two ways from being written two ways.
    if (q === 0n) continue;

    if (q <= qty) {
      // `cost * q / qty` and not `(cost / qty) * q`. See the header: the second
      // form is zero for any ordinary 18dp position.
      const released = qty === 0n ? 0n : (cost * q) / qty;
      const releasedEst = qty === 0n ? 0n : (estCost * q) / qty;
      // The unpriced units leave in the same proportion, so a wallet that sells
      // half an airdrop stops carrying the whole of it as unpriced.
      const releasedUnpriced = qty === 0n ? 0n : (unpricedIn * q) / qty;
      qty -= q;
      cost -= released;
      estCost -= releasedEst;
      unpricedIn -= releasedUnpriced;
      if (f.kind === "sell") realised += usd - released;
      else transferredOutCost += released;
      // A full exit must land on exactly zero. `cost * qty / qty === cost`, so
      // it does, and this assertion of it is what stops a later "simplify" from
      // reintroducing a per-unit average that leaves cost stranded on an empty
      // position.
      if (qty === 0n) {
        cost = 0n;
        estCost = 0n;
        unpricedIn = 0n;
      }
      continue;
    }

    // 🔴 SOLD MORE THAN THE LEDGER KNOWS ABOUT. The known part is closed at its
    // real cost and the rest is recorded as unbased rather than being invented.
    // Splitting the proceeds pro rata is what keeps the realised figure honest:
    // the whole proceeds against a partial cost would print a gain nobody made.
    const knownProceeds = q === 0n ? 0n : (usd * qty) / q;
    if (f.kind === "sell") {
      realised += knownProceeds - cost;
      unbasedProceeds += usd - knownProceeds;
    } else {
      transferredOutCost += cost;
    }
    unbasedQty += q - qty;
    qty = 0n;
    cost = 0n;
    estCost = 0n;
    unpricedIn = 0n;
  }

  return {
    qty,
    costUsdc6: cost,
    estimatedCostUsdc6: estCost,
    realisedUsdc6: realised,
    unbasedQty,
    unbasedProceedsUsdc6: unbasedProceeds,
    unpricedInQty: unpricedIn,
    transferredOutCostUsdc6: transferredOutCost,
    fills: rows.length,
  };
}

/// What the position is worth now, minus what it cost. Signed.
///
/// THE CALLER SUPPLIES THE MARKET VALUE, and it must be the value of exactly
/// `basis.qty` rather than of a live balance. The two differ whenever the index
/// is short, and subtracting the cost of 600 tokens from the value of 1,000 is
/// wrong in the direction nobody can see. {foldPnl} is where that comparison is
/// made and refused; this function is the arithmetic underneath it.
export function unrealised(basis: Basis, marketValueUsdc6: bigint): bigint {
  return marketValueUsdc6 - basis.costUsdc6;
}

/// One token's line on a PnL page.
export type Position = {
  entry: BoardEntry;
  /// The LIVE balance from the sweep, raw. Zero on a position that has been
  /// fully exited and is here only for its realised figure.
  raw: bigint;
  /// The live balance priced by the board, in 6dp USDC.
  marketValueUsdc6: bigint;
  /// Null when the index holds NO fills for this wallet and token. That is a
  /// missing leg rather than a zero, and it is what nulls the total below.
  basis: Basis | null;
  /// Live balance minus what the fills account for.
  ///
  /// 🔴 THE FREE COMPLETENESS CHECK, AND THE ONLY ONE THE CHAIN ITSELF CAN
  /// SETTLE. A complete ledger reproduces the balance exactly. A non-zero drift
  /// means tokens moved by a route the keeper does not index - a transfer, an
  /// airdrop, a launch allocation - so the cost is for a different number of
  /// tokens than the value, and no honest unrealised figure exists for the row.
  ///
  /// Null when there is no basis to compare against, AND when the balance
  /// itself never arrived: a token whose `balanceOf` was refused is not a token
  /// held in zero quantity, and treating it as one would report the whole
  /// recorded position as drift.
  driftQty: bigint | null;
  /// The `balanceOf` for this token did not answer. `raw` and
  /// `marketValueUsdc6` are then zero because there is nothing to put in them,
  /// not because the wallet holds none.
  balanceUnreadable: boolean;
  /// Market value minus cost. NULL when there is no basis, or when `driftQty`
  /// is non-zero. See the field above for why the second case is a refusal
  /// rather than a small error.
  unrealisedUsdc6: bigint | null;
  /// Booked gain and loss, which survives a fully closed position and does not
  /// depend on the drift: a sell that happened, happened.
  realisedUsdc6: bigint | null;
};

/// A wallet's PnL, composed with the portfolio the page already read.
export type Pnl = {
  /// Every token the wallet holds or has fills for, most valuable first, then
  /// closed positions.
  positions: Position[];
  /// Unrealised across every position. NULL WHEN ANY POSITION COULD NOT PRODUCE
  /// ONE, following the rule `Portfolio.totalUsdc6` already sets for the cash
  /// leg: a total short one leg is not a smaller number, it is a wrong one, and
  /// nothing on screen looks unusual about it.
  unrealisedUsdc6: bigint | null;
  /// Realised across every token with fills, held or not. Not nulled by an
  /// unindexed token, because an unindexed token contributes no sells either;
  /// it IS reduced by `incomplete`, which is reported beside it.
  realisedUsdc6: bigint;
  /// Held tokens the index has never written a fill for. The reason a total is
  /// null is one of these or an `incomplete`, and they are counted apart
  /// because only the first is fixed by waiting for the keeper.
  unindexed: number;
  /// Positions whose fills are present and demonstrably short: a sell with no
  /// basis, an arrival with no price, or a drift against the live balance.
  incomplete: number;
  /// Positions whose `balanceOf` never answered. A THIRD state, apart from the
  /// two above, because it is the only one that is not the keeper's fault and
  /// the only one that fixes itself on the next render. A page told nothing but
  /// "the total is null" would send somebody to look at an indexer that is
  /// working.
  unreadableBalances: number;
  /// 🔴 THE CASH LEG IS NOT IN ANY OF THIS. On Arc the gas token IS USDC, so a
  /// wallet's cash has a cost equal to its value by definition and a PnL over
  /// it is always zero. `Portfolio.cashUsdc6` stays a holdings figure. Stated
  /// here because the obvious next edit is to add it, and adding it would
  /// double-count every dollar that has ever been through a trade.
  excludesCash: true;
};

/* ------------------------------------------------------------------------- *
 * 🔴 THERE IS DELIBERATELY NO PERIOD PnL ON THE TYPE ABOVE, AND THIS IS WHERE
 * SOMEBODY WILL TRY TO ADD ONE.
 *
 * The reference design the profile page is built from carries a headline like
 * "-$27.40 - -9.9% PNL - 1D", so a `periodUsdc6` and `changePct` pair beside
 * `unrealisedUsdc6` looks like the one obviously missing field. It was
 * considered with the owner on 2026-09-09 and REFUSED, and the reason is not
 * that the inputs are expensive to fetch.
 *
 * IT LOSES THE GUARD THAT MAKES THE TOTAL SAFE. Every honest number on this type
 * rests on one check: the fills must reproduce the live balance, `driftQty === 0`
 * - see {Position.driftQty}. When they do not, the position refuses to produce
 * an unrealised figure and the page says which positions it lost. That check is
 * WHOLE-HISTORY. It can say a movement was missed. It cannot say WHEN.
 *
 * A window figure needs exactly the fact the check cannot supply. Value at the
 * start of the window against value now is a GAIN only if nothing entered or
 * left the wallet in between, and a deposit inside the window is
 * indistinguishable from a rise. Somebody who tops up reads as up 9.9% on money
 * they just put in. There is no partial version to degrade into either: it is
 * ONE number, either right or silently wrong, with no honest null to return.
 * Every other figure on this type has a visible failure mode. This one has none,
 * which is what makes it worse than absent.
 *
 * WHAT WOULD ACTUALLY FIX IT is a per-wallet FLOW record - deposits and
 * withdrawals per period - not a longer price series and not a balance snapshot.
 * `CashSnapshot` in lib/portfolio/fills.ts is a SAMPLE of the balance and says
 * nothing about what moved it, so pointing a period figure at that table
 * produces precisely the wrong number described above, with a chart underneath
 * it making it look researched. Bring the flows first, or leave this out.
 * ------------------------------------------------------------------------- */

/// Fold a portfolio and a set of bases into a PnL.
///
/// `bases` is keyed by LOWERCASED token address, matching `BalanceSweep.answered`
/// and for the same reason: the board hands back checksummed addresses and a
/// mixed-case lookup silently finds nothing, which here would report every
/// position unindexed on a wallet whose ledger is perfectly complete.
///
/// `entries` is the same list the portfolio was built from, and it is a separate
/// argument because a FULLY EXITED position has no holding to carry its token's
/// name. A wallet that bought and sold has realised P&L and nothing in its
/// balance sweep, and dropping those rows would silently shrink the only figure
/// on the page that is not an estimate.
///
/// `unreadable` is `BalanceSweep.unreadable`, which the caller is already
/// holding when it builds the portfolio. `Portfolio` carries only the COUNT of
/// those, so without the list a token whose `balanceOf` was refused is
/// indistinguishable here from one held in zero quantity, and it would report
/// its entire recorded position as drift. Omitting it says every balance was
/// read.
export function foldPnl(
  portfolio: Portfolio,
  bases: ReadonlyMap<string, Basis>,
  entries: readonly BoardEntry[],
  unreadable: readonly Address[] = [],
): Pnl {
  const positions: Position[] = [];
  const seen = new Set<string>();
  const blind = new Set(unreadable.map((a) => a.toLowerCase()));

  for (const h of portfolio.holdings) {
    const key = h.entry.address.toLowerCase();
    seen.add(key);
    positions.push(positionFor(h.entry, h.raw, h.valueUsdc6, bases.get(key) ?? null, false));
  }

  // Closed positions, in the board's own order. They price to zero and exist
  // for their realised figure alone.
  for (const e of entries) {
    const key = e.address.toLowerCase();
    if (seen.has(key)) continue;
    const b = bases.get(key);
    if (!b) continue;
    seen.add(key);
    positions.push(positionFor(e, 0n, 0n, b, blind.has(key)));
  }

  let unrealisedTotal: bigint | null = 0n;
  let realisedTotal = 0n;
  let unindexed = 0;
  let incomplete = 0;
  let unreadableBalances = 0;

  for (const p of positions) {
    if (p.balanceUnreadable) unreadableBalances++;
    if (!p.basis) {
      unindexed++;
      unrealisedTotal = null;
      continue;
    }
    // A drift of NULL is an unread balance, not a short ledger, and it is
    // counted above. Only a drift that was measured and came out non-zero says
    // anything about the index.
    if (!basisComplete(p.basis) || (p.driftQty !== null && p.driftQty !== 0n)) incomplete++;
    realisedTotal += p.basis.realisedUsdc6;
    if (p.unrealisedUsdc6 === null) unrealisedTotal = null;
    else if (unrealisedTotal !== null) unrealisedTotal += p.unrealisedUsdc6;
  }

  return {
    positions,
    unrealisedUsdc6: unrealisedTotal,
    realisedUsdc6: realisedTotal,
    unindexed,
    incomplete,
    unreadableBalances,
    excludesCash: true,
  };
}

/// One row, with the drift decided once.
///
/// The market value handed in is the LIVE balance's, priced by `foldPortfolio`
/// with `pricedUsdc6`, because that is what the holder owns. The unrealised
/// figure is only formed when the drift is zero, which is exactly the case
/// where that value belongs to the same quantity the cost does - so the
/// subtraction is over one set of tokens rather than two.
function positionFor(
  entry: BoardEntry,
  raw: bigint,
  marketValueUsdc6: bigint,
  basis: Basis | null,
  balanceUnreadable: boolean,
): Position {
  if (!basis) {
    return {
      entry,
      raw,
      marketValueUsdc6,
      basis: null,
      driftQty: null,
      balanceUnreadable,
      unrealisedUsdc6: null,
      realisedUsdc6: null,
    };
  }
  const driftQty = balanceUnreadable ? null : raw - basis.qty;
  return {
    entry,
    raw,
    marketValueUsdc6,
    basis,
    driftQty,
    balanceUnreadable,
    unrealisedUsdc6: driftQty === 0n ? unrealised(basis, marketValueUsdc6) : null,
    realisedUsdc6: basis.realisedUsdc6,
  };
}
