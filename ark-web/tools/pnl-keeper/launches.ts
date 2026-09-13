/**
 * WHICH LAUNCHES THE KEEPER MAY INDEX, and the one rule it enforces whatever the
 * board hands it: A ROW IS INDEXED WHEN ITS QUOTE LEG CAN BE TURNED INTO DOLLARS
 * HONESTLY, AND NEVER OTHERWISE.
 *
 * 🔴 THIS FILE USED TO SAY "USDC-QUOTED ONLY", AND WHAT CHANGED IS NOT THE
 * HAZARD BUT THE ABILITY TO PRICE. The hazard is unchanged and is worth
 * restating, because it is the reason every line below is shaped the way it is:
 * `argus_fills.usdc6` is a 6dp DOLLAR column, an ARGUS-quoted pool reports its
 * quote leg in 18dp ARGUS wei, and one whole ARGUS written into that column as
 * though it were dollars is a trillion-dollar fill that upserts CLEANLY onto
 * `fillKey`. No error anywhere, a wrong cost basis forever, and the 24h volume
 * inflated by the same factor. Refusing beat corrupting, and it still does.
 *
 * What is new is ./quoteSeries.ts, which prices a quote asset AT A GIVEN BLOCK
 * out of that quote's own pool logs. So the quote leg no longer has to be
 * reinterpreted as dollars - it is COMPOSED into dollars through a rate that was
 * true when the trade happened - and the raw leg, the rate and the block the
 * rate came from are all stored beside the result. The refusal that is gone is
 * "we cannot price this"; it is gone because we can, and only where we can.
 *
 * THREE THINGS STILL REFUSE HERE, and each is the old rule narrowed rather than
 * dropped:
 *
 *   1. A row with NO quote asset. Absent is refused and is NEVER read as USDC.
 *      Absent-means-USDC is precisely how a row that lost its quote would have
 *      its 18dp leg written as dollars, which is the original hazard arriving
 *      through a different door.
 *   2. A non-USDC quote when the STORE cannot record provenance. See
 *      `FillStore.quoteProvenance`: composed dollars with no record of the rate
 *      that made them are invisible and permanent, because the checkpoint moves
 *      past them and nothing re-walks them later.
 *   3. A row whose quote has no price at the row's own block. That one cannot be
 *      decided from a board row - it is a fact about the chain - so it is
 *      enforced where the row is written, in index.ts, and it stops that token's
 *      walk rather than writing an unpriced fill.
 *
 * WHY IT IS HERE AND UNCONDITIONAL, rather than trusting the board. The board
 * carries non-USDC rows now. This process runs in production and writes to the
 * database, so it checks each row's own `quoteAsset` itself. And `--token
 * <addr>` selects rows by address, so the rule sits AFTER that selection: naming
 * a launch cannot get it past.
 *
 * Its own module because tools/pnl-keeper/index.ts runs `main()` on import, and
 * a test must be able to hold this rule without starting the keeper.
 */
import type {BoardEntry} from "@/lib/board";
import {isUsdcQuote} from "@/lib/quoteListing";

/// A launch the keeper will not write rows for, and WHY.
///
/// THE REASON IS CARRIED RATHER THAN LOGGED AT THE POINT OF REFUSAL, because
/// the three refusals above are different sentences: "this row has no quote" is
/// a decoding problem, "the store has no columns for it" is a migration nobody
/// has run, and only the operator can tell which of those they are looking at.
/// A single "skipped" line would collapse all three into a shrug.
export type Skipped = {entry: BoardEntry; reason: string};

export type Indexable = {
  /// Launches the walk may write fills for.
  wanted: BoardEntry[];
  /// Launches that were asked for and refused. Reported by the keeper so a
  /// refusal is never a silent absence.
  skipped: Skipped[];
};

/// What the store can hold, which is half of what may be indexed.
export type IndexOptions = {
  /// From `FillStore.quoteProvenance`. False withholds every non-USDC launch.
  quoteProvenance: boolean;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/// Whether this row names a quote asset at all.
///
/// 🔴 A ROW WITH NO QUOTE IS NOT A USDC ROW. It is a row this keeper cannot
/// describe: it has no idea what the pool's second leg is denominated in, so it
/// can neither store it raw nor compose it. Defaulting to USDC would take an
/// 18dp leg and call it dollars, which is the exact failure this whole module
/// exists to prevent, so the default is a refusal.
export function hasQuoteAsset(e: Pick<BoardEntry, "quoteAsset"> | {quoteAsset?: unknown}): boolean {
  const quote = (e as {quoteAsset?: unknown}).quoteAsset;
  return typeof quote === "string" && ADDRESS.test(quote);
}

/// Whether this row trades against USDC's 6dp view. A row with NO quote does
/// not: see {hasQuoteAsset}.
///
/// STILL EXPORTED AND STILL USED, because USDC is the one quote that needs no
/// price lookup and no series - it composes as the identity. It is the fast path
/// on about 97% of this pad's launches, not a gate.
export function quotedInUsdc(e: Pick<BoardEntry, "quoteAsset"> | {quoteAsset?: unknown}): boolean {
  const quote = (e as {quoteAsset?: unknown}).quoteAsset;
  return typeof quote === "string" && isUsdcQuote(quote);
}

/// The launches to walk, out of a board already read.
///
/// `tokens` is `--token`, lowercased; empty means every launch. The rules are
/// applied AFTER that selection, so naming a launch cannot get it past.
export function indexableLaunches(
  entries: readonly BoardEntry[],
  tokens: readonly string[],
  opts: IndexOptions,
): Indexable {
  const asked = tokens.length > 0 ? entries.filter((e) => tokens.includes(e.address.toLowerCase())) : entries;
  const wanted: BoardEntry[] = [];
  const skipped: Skipped[] = [];
  for (const e of asked) {
    if (!hasQuoteAsset(e)) {
      skipped.push({
        entry: e,
        reason: "the board row names no quote asset, so its second leg cannot be described. Never assumed to be USDC.",
      });
      continue;
    }
    if (!quotedInUsdc(e) && !opts.quoteProvenance) {
      skipped.push({
        entry: e,
        reason:
          `quoted in ${e.quoteAsset}, and this store has no quote provenance columns. ` +
          `Run the MIGRATIONS block of lib/portfolio/fills.sql and it will index on the next pass.`,
      });
      continue;
    }
    wanted.push(e);
  }
  return {wanted, skipped};
}
