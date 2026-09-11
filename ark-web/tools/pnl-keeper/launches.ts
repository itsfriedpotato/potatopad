/**
 * WHICH LAUNCHES THE KEEPER MAY INDEX, and the one rule it enforces whatever
 * the board hands it: USDC-QUOTED ONLY.
 *
 * 🔴 A NON-USDC QUOTE LEG IS NEVER WRITTEN INTO `argus_fills.usdc6`. The walk
 * reads each swap's quote leg and stores it as 6dp dollars. On a pair quoted in
 * an 18dp token that leg is 18dp, and one whole token stored as `usdc6` is a
 * trillion-dollar fill that upserts CLEANLY onto `fillKey` - no error anywhere,
 * a wrong cost basis forever, and the 24h volume inflated by the same factor.
 *
 * WHY IT IS HERE AND UNCONDITIONAL, rather than trusting the board. The board
 * leaves non-USDC rows out today, but that is a filter in another module that
 * a later change can move, and Portal #6 already accepts quotes other than
 * USDC. This process runs in production and writes to the database, so it
 * checks each row's own `quoteAsset` itself. And `--token <addr>` selects rows
 * by address, so the rule sits AFTER that selection: naming a launch cannot
 * get it past.
 *
 * Its own module because tools/pnl-keeper/index.ts runs `main()` on import,
 * and a test must be able to hold this rule without starting the keeper.
 */
import type {BoardEntry} from "@/lib/board";
import {isUsdcQuote} from "@/lib/quoteListing";

export type Indexable = {
  /// Launches the walk may write fills for.
  wanted: BoardEntry[];
  /// Launches that were asked for, and refused because they are not quoted in
  /// USDC. Reported by the keeper so a refusal is never a silent absence.
  skipped: BoardEntry[];
};

/// Whether this row trades against USDC's 6dp view. A row with NO quote does
/// not: absent-means-USDC is how a row that lost its quote would be indexed as
/// dollars.
export function quotedInUsdc(e: Pick<BoardEntry, "quoteAsset"> | {quoteAsset?: unknown}): boolean {
  const quote = (e as {quoteAsset?: unknown}).quoteAsset;
  return typeof quote === "string" && isUsdcQuote(quote);
}

/// The launches to walk, out of a board already read.
///
/// `tokens` is `--token`, lowercased; empty means every launch. The USDC rule
/// is applied AFTER that selection, so naming a launch cannot get it past.
export function indexableLaunches(entries: readonly BoardEntry[], tokens: readonly string[]): Indexable {
  const asked = tokens.length > 0 ? entries.filter((e) => tokens.includes(e.address.toLowerCase())) : entries;
  const wanted: BoardEntry[] = [];
  const skipped: BoardEntry[] = [];
  for (const e of asked) (quotedInUsdc(e) ? wanted : skipped).push(e);
  return {wanted, skipped};
}
