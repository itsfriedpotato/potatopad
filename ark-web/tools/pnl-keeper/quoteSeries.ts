/**
 * WHAT A QUOTE ASSET WAS WORTH AT A BLOCK, out of that quote's OWN pool logs.
 *
 * 🔴 THIS MODULE IS WHAT MAKES INDEXING A NON-USDC LAUNCH SAFE, AND IT EXISTS
 * BECAUSE THE OBVIOUS ALTERNATIVE IS THE ERROR THIS REPOSITORY HAS REFUSED
 * THREE TIMES. `argus_fills` stores a 6dp dollar figure per swap, and an
 * ARGUS-quoted pool reports its quote leg in 18dp ARGUS wei. Turning one into
 * the other needs a dollar price for ARGUS. Reading that price NOW and applying
 * it to a fill from three weeks ago is "converting history at today's rate":
 * lib/quotePricing.ts says so in its own header, the token page withholds its
 * chart for it, and it is not a small error here. Measured on this chain on
 * 2026-09-13, ARGUS was $0.00047 at block 20,258,435 and $0.00194 at block
 * 20,683,668 - a factor of 4.1 across the span the alt-quoted launches live in.
 * A head-priced backfill would have put every early BABYARGUS fill four times
 * too high, forever, with nothing downstream able to notice.
 *
 * So the price is taken AT THE ROW'S OWN BLOCK, and the source is the one place
 * a historical price is free: the quote asset's own Swap logs. ARGUS is itself a
 * launch on this pad quoted in USDC, so each of its swaps carries the dollar
 * price it executed at, `Trade.priceWad` is already exactly `priceUsdc6X18`, and
 * the keeper is already a log walker. No archive node, no historical `eth_call`,
 * and no second price derivation that could disagree with how ARGUS's own fills
 * are priced in the same table.
 *
 * 🔴 NOT THE LOG'S `sqrtPriceX96`, and lib/trades.ts owns the reason: the sqrt
 * is the pool's price AFTER the swap. A price taken from it would disagree with
 * the legs-derived price on every ARGUS row already in this table, by whatever
 * depth that trade ate through.
 *
 * ONE LEVEL OF COMPOSITION, matching `readOneQuoteUsd`. A quote that is itself
 * quoted in something other than USDC is refused rather than recursed: a chain
 * of quotes is a chain of multiplied truncations, and nothing bounds it - A
 * quoted in B quoted in A is a pair of ordinary launches.
 */
import type {Address} from "viem";

import {composeUsdc6X18, USDC_QUOTE, type QuoteUsd} from "@/lib/quotePricing";
import {PAGE_BLOCKS, decodeTradePage, tradeLogFilter, type TradeLog, type TradeVenue} from "@/lib/trades";

/// One observation of a quote asset's dollar price.
///
/// `logIndex` IS PART OF THE POSITION AND NOT DECORATION. Two pools' logs share
/// one block-wide `logIndex` sequence, so an ARGUS swap at index 3 and an
/// ARGUS-quoted launch's swap at index 7 in the same block are genuinely
/// ordered, and the launch's fill must be priced at the ARGUS price that existed
/// when it executed rather than at one set later in the same block.
export type QuotePoint = {
  block: number;
  logIndex: number;
  /// USDC 6dp units per ONE WHOLE unit of the quote, scaled by 1e18. The same
  /// scale and meaning as `QuoteUsd.priceUsdc6X18` and `BoardEntry.priceUsdc6X18`.
  priceUsdc6X18: bigint;
};

/// A quote's dollar price as at a position, and WHERE that price was observed.
///
/// `block` is carried out rather than discarded because it is the whole claim
/// this module makes. A composed figure whose quote price came from 400 blocks
/// earlier is still historical and still honest; one whose price came from head
/// is not, and a reader auditing a row can only tell the two apart if the row
/// says which block the rate is from.
export type QuoteAt = {
  quote: QuoteUsd;
  block: number;
};

/// What the keeper asks for a quote leg, and the only thing it may ask.
///
/// `at` RETURNS NULL RATHER THAN A FALLBACK. There is no honest fallback: the
/// alternatives are head's price, which is the error above, and zero, which
/// would write a fill somebody paid real money for as a free acquisition. The
/// caller refuses the row and stops that token's walk, which is the same
/// discipline a refused `eth_getLogs` window already gets.
export interface QuoteResolver {
  /// Lowercase.
  readonly asset: string;
  /// Make `at` answerable for every position in `[lo, hi]`. Costs requests.
  cover(lo: bigint, hi: bigint): Promise<void>;
  at(block: number, logIndex: number): QuoteAt | null;
}

/* ------------------------------- the pure part ---------------------------- */

/// Points in position order, with a later observation at one position winning.
///
/// PURE AND EXPORTED so the search below can be asserted without a chain. A
/// walk that re-reads a window - which this keeper does on every restart - hands
/// the same points in again, so the de-duplication is what stops the series
/// growing without bound across a `--loop` that runs for a week.
export function sortQuotePoints(points: readonly QuotePoint[]): QuotePoint[] {
  const byPosition = new Map<string, QuotePoint>();
  for (const p of points) byPosition.set(`${p.block}:${p.logIndex}`, p);
  return [...byPosition.values()].sort((a, b) =>
    a.block !== b.block ? a.block - b.block : a.logIndex - b.logIndex,
  );
}

/// The last observation at or before a position, or null.
///
/// 🔴 AT OR BEFORE, NEVER THE NEAREST. The nearest point can be in the FUTURE of
/// the row being priced, which is a rate nobody could have known - the same
/// defect as pricing at head, just smaller and harder to see. A row with no
/// earlier observation has no honest price and gets null.
///
/// Binary search rather than a scan: a backfill prices thousands of rows against
/// one series and a linear scan per row is quadratic.
export function quotePriceAt(
  sorted: readonly QuotePoint[],
  block: number,
  logIndex: number,
): QuotePoint | null {
  let lo = 0;
  let hi = sorted.length - 1;
  let found: QuotePoint | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = sorted[mid];
    const before = p.block !== block ? p.block < block : p.logIndex <= logIndex;
    if (before) {
      found = p;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/// A raw quote leg as 6dp dollars.
///
/// 🔴 IT IS `composeUsdc6X18` AND NOT A SECOND ARITHMETIC, deliberately. That
/// function divides by the quote's own unit and by the price's 1e18 scale, which
/// is exactly what turns a raw amount into dollars as well as what turns a raw
/// ratio into a dollar price - the two differ only in what the caller means by
/// the number. One divisor chain means the amount on a row and the price on the
/// same row cannot drift apart, and it means the USDC case is provably the
/// identity: `USDC_QUOTE` is `{decimals: 6, priceUsdc6X18: 1e24}`, so
/// `raw * 1e24 / 1e6 / 1e18 = raw`.
///
/// A leg small enough to compose to zero stays zero, and that is the behaviour
/// the USDC path already has rather than a new hazard: both truncate at the same
/// place, one millionth of a dollar, because both land in the same 6dp column.
export function composeQuoteLeg(quoteRaw: bigint, quote: QuoteUsd): bigint {
  return composeUsdc6X18(quoteRaw, quote);
}

/* --------------------------------- USDC ----------------------------------- */

/// Arc USDC, which needs no series and no request.
///
/// It is the quote on about 97% of this pad's launches, so a walk of some pool
/// to re-learn that a dollar is a dollar would be the single largest cost this
/// module added. {USDC_QUOTE} is the identity through {composeQuoteLeg}, and
/// `block` is the ROW'S OWN block because that answer is exactly true at every
/// block: there is no rate here to be stale about.
export function usdcResolver(): QuoteResolver {
  return {
    asset: USDC_QUOTE.address.toLowerCase(),
    async cover() {},
    at: (block: number) => ({quote: USDC_QUOTE, block}),
  };
}

/* ------------------------------- the walker ------------------------------- */

/// How the resolver reaches the chain. INJECTED rather than imported so the walk
/// is drivable from a fixture: the keeper owns the retrying, pacing, batching
/// transport and this module must not grow a second one.
export type LogReader = (filter: unknown) => Promise<TradeLog[]>;

/// Pages the seed may walk BACKWARD looking for a first observation.
///
/// 64 pages is 576,000 blocks, about four days at Arc's cadence. Measured
/// 2026-09-13: seeding the earliest ARGUS-quoted launch (deployed at block
/// 20,258,488) found an ARGUS trade in ONE page, and the ARGUS pool's first swap
/// is at block 18,819,901 - 1.44M blocks before the earliest alt launch exists.
/// So the cap is not a limit anything real approaches; it is there so that a
/// quote whose pool has genuinely never traded ends the walk with an error
/// instead of reading the whole chain backwards.
const SEED_PAGES = 64;

/// A quote priced from its own pool's swap history.
///
/// STATEFUL AND HELD FOR THE LIFE OF THE PROCESS, exactly as the keeper's
/// `txCache` is. The seven ARGUS-quoted launches are all walked against ONE
/// ARGUS series, and a `--loop` pass re-walks the same recent blocks every five
/// minutes: without the cache the same pages would be fetched seven times a
/// pass. With it, the union of the seven spans is walked once and each later
/// pass extends it by one page.
export class PoolQuoteResolver implements QuoteResolver {
  readonly asset: string;
  private readonly venue: TradeVenue;
  private readonly quoteFor: (priceUsdc6X18: bigint) => QuoteUsd;
  private readonly readLogs: LogReader;
  private readonly floor: bigint;

  private points: QuotePoint[] = [];
  /// The contiguous span walked so far. Null until the first `cover`.
  private coveredLo: bigint | null = null;
  private coveredHi: bigint | null = null;
  /// The seed has reached {floor} and there is nothing further back to find.
  ///
  /// LATCHED, because without it a quote whose pool has genuinely never traded
  /// costs a full seed budget on EVERY window of EVERY launch quoted in it. The
  /// walk down is monotonic - each attempt resumes below the last - so once it
  /// has touched the floor the answer cannot change, and asking again is the
  /// same wasted pages a second time. Same reasoning as the keeper latching its
  /// batch support off after one refusal.
  private seedExhausted = false;

  constructor(opts: {
    asset: Address;
    symbol: string | null;
    /// The quote asset's OWN pool, oriented by ITS OWN launch record. Getting
    /// `tokenIsToken0` wrong here does not throw: it reads the dollar leg as the
    /// ARGUS leg and prices every alt fill by the square of the error. ARGUS
    /// sorts ABOVE Arc USDC, measured, so this is `false` for it and an
    /// address-sorting guess would have been right by luck rather than by read.
    venue: TradeVenue;
    readLogs: LogReader;
    /// The lowest block a seed may walk down to.
    floor: bigint;
  }) {
    this.asset = opts.asset.toLowerCase();
    this.venue = opts.venue;
    this.readLogs = opts.readLogs;
    this.floor = opts.floor;
    const address = opts.asset;
    const symbol = opts.symbol;
    const decimals = opts.venue.decimals;
    this.quoteFor = (priceUsdc6X18) => ({address, symbol, decimals, priceUsdc6X18});
  }

  /// Observations held. For the keeper's own reporting, so a run says how much
  /// history it actually walked rather than implying a complete one.
  get observations(): number {
    return this.points.length;
  }

  at(block: number, logIndex: number): QuoteAt | null {
    const p = quotePriceAt(this.points, block, logIndex);
    if (!p || p.priceUsdc6X18 <= 0n) return null;
    return {quote: this.quoteFor(p.priceUsdc6X18), block: p.block};
  }

  async cover(wantLo: bigint, wantHi: bigint): Promise<void> {
    // SEED FIRST, BACKWARDS, and only when there is nothing to price the bottom
    // of the range with. The alt-quoted launches are recent Portal #6 tokens and
    // the quote has traded for over a million blocks before them, so this is one
    // page in practice. Walking the quote from ITS OWN deployment instead would
    // be about 131 `eth_getLogs` on every process start for no gain.
    if (!this.seedExhausted && !this.hasPointAtOrBefore(wantLo)) {
      let cursor = this.coveredLo !== null ? this.coveredLo - 1n : wantLo;
      for (let page = 0; page < SEED_PAGES; page++) {
        if (cursor < this.floor) {
          this.seedExhausted = true;
          break;
        }
        const lo = cursor - PAGE_BLOCKS + 1n < this.floor ? this.floor : cursor - PAGE_BLOCKS + 1n;
        await this.walk(lo, cursor);
        this.coveredLo = lo;
        if (this.coveredHi === null || cursor > this.coveredHi) this.coveredHi = cursor;
        if (this.hasPointAtOrBefore(wantLo)) break;
        if (lo <= this.floor) {
          this.seedExhausted = true;
          break;
        }
        cursor = lo - 1n;
      }
    }

    // FORWARD FROM THE TOP OF WHAT IS ALREADY WALKED, AND NEVER FROM `wantLo`.
    // A `--loop` pass therefore costs one page rather than the whole span again.
    //
    // 🔴 IT MUST RESUME AT `coveredHi + 1` EVEN WHEN `wantLo` IS FAR ABOVE IT,
    // and jumping to `wantLo` instead is a hole this class would then claim to
    // have read. The keeper walks its launches in board order, so the second
    // alt-quoted launch routinely asks for a window hundreds of thousands of
    // blocks above where the first one stopped - `--windows`, a refused
    // `eth_getLogs`, or simply a newer token all leave `coveredHi` low. Skipping
    // to `wantLo` would leave the blocks between unwalked while `coveredLo..
    // coveredHi` spanned them, and the seed would not fix it: `hasPointAtOrBefore`
    // is satisfied by the FIRST point, which sits below the hole. The row would
    // then be priced from the last observation before the gap - measured, ARGUS
    // moves 4.1x over 425,000 blocks - and the checkpoint advances past it, so
    // nothing ever revisits it. Filling the gap costs pages; not filling it costs
    // a wrong number nobody can see.
    let from = this.coveredHi !== null ? this.coveredHi + 1n : wantLo;
    if (this.coveredLo === null) this.coveredLo = from;
    for (; from <= wantHi; from += PAGE_BLOCKS) {
      const hi = from + PAGE_BLOCKS - 1n > wantHi ? wantHi : from + PAGE_BLOCKS - 1n;
      await this.walk(from, hi);
      this.coveredHi = hi;
    }
  }

  private hasPointAtOrBefore(block: bigint): boolean {
    return this.points.length > 0 && BigInt(this.points[0].block) <= block;
  }

  /// One page of the quote's own pool into price observations.
  ///
  /// 🔴 A REFUSED WINDOW THROWS RATHER THAN BEING SKIPPED, for the same reason
  /// the keeper's own walk stops rather than skips: a silently missing page here
  /// does not produce an error, it produces a stale price applied to every row
  /// after the hole. The caller turns the throw into a stopped token.
  private async walk(lo: bigint, hi: bigint): Promise<void> {
    const logs = await this.readLogs(tradeLogFilter(this.venue, lo, hi));
    const page = decodeTradePage(logs, this.venue);
    const fresh: QuotePoint[] = [];
    for (const t of page.trades) {
      // A trade with no usable price contributes no observation. It is not an
      // error: a zero leg is a real log and simply says nothing about price.
      if (t.priceWad <= 0n) continue;
      fresh.push({block: t.block, logIndex: t.logIndex, priceUsdc6X18: t.priceWad});
    }
    if (fresh.length > 0) this.points = sortQuotePoints([...this.points, ...fresh]);
  }
}
