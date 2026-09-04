/// What the live layer on an Arc token page is entitled to CLAIM.
///
/// Separated from components/ArcTokenLive.tsx for the same reason `decodePage`
/// and `foldWindow` are separated from the walk in lib/padStats.ts: the rules
/// below are invisible to a typecheck and to a 200, and the way they fail is a
/// page that prints a four-day-old price under a green dot. So they have to be
/// assertable without a renderer and without a socket.
///
/// Nothing here fetches. It is a fold over one answer from /api/live-prices.

export type LiveQuote = {
  priceUsdc6X18: string;
  marketCapUsdc6: string;
  block: number;
};

export type LiveState = {
  quotes: Map<string, LiveQuote>;
  /// null until the first answer. Three states rather than two, carried through
  /// from the route verbatim: a cold process that has not finished its first
  /// chain read is not a failure, and collapsing the two would make the page
  /// either claim to be live before it is or report an outage that is not
  /// happening.
  live: boolean | null;
  /// The earliest block the quotes are founded on, and 0 before the first walk
  /// of the route's has finished.
  coveredFrom: number;
  indexBlock: number;
};

/// Whether the live layer really does reach back to the index pass.
///
/// This is the single load-bearing test in the file, because it is what licenses
/// reading "this pool has no quote" as "this pool has not traded". The route's
/// catch-up walk is capped at 24 pages, about 30 hours of Arc, and the index
/// pass it is catching up to is manual: measured on 2026-09-04 the pass was at
/// block 18,366,526 and the chain at 19,141,943, which is 775,417 blocks and
/// four and a half days. So coverage started at 18,842,907 and there is a
/// 476,000-block HOLE between the pass and the walk. A pool that traded only
/// inside that hole has no quote and has certainly traded, and is indistinguish-
/// able from one that has not - so when this returns false the page must fall
/// back to stating the snapshot's age rather than blessing it.
///
/// Zero means no walk has finished yet, which is not a truncation and must not
/// read as one. The +1 is because coverage starts at the block AFTER the pass:
/// the pass itself priced everything up to and including its own block.
export function reachesIndexPass(s: Pick<LiveState, "coveredFrom" | "indexBlock">): boolean {
  return s.coveredFrom === 0 || s.coveredFrom <= s.indexBlock + 1;
}

/// FIVE OUTCOMES, not two, and the distinctions are the whole point.
///
/// A quote means a swap has been replayed for this pool, so the figure on screen
/// is that swap's price and the line names ITS block. Whether the layer is still
/// following the chain is a SEPARATE question, answered by `live`, and a feed
/// that has stopped answering must not go on saying "live" over a price that is
/// now ageing - but neither may it revert to the index line, because the number
/// beside it is no longer the index's.
///
/// No quote and a walk that reached the pass means the pool has genuinely not
/// traded since, so the snapshot's price IS current. That is the one case where
/// an old index block is not a stale number, and before this existed it rendered
/// identically to an unreachable chain.
///
/// Everything else states the snapshot's age, including - and this is the case
/// that will not be reachable in a test against a healthy chain - a walk that
/// hit its page cap, because a hole in the coverage is exactly what makes "has
/// not traded" unearned.
export type Freshness =
  | {kind: "live"; block: number}
  | {kind: "lost"; block: number}
  | {kind: "checking"; block: number}
  | {kind: "untraded"; block: number}
  | {kind: "index"};

export function freshness(
  state: Pick<LiveState, "live" | "coveredFrom" | "indexBlock">,
  quote: LiveQuote | undefined
): Freshness {
  if (quote) {
    if (state.live === true) return {kind: "live", block: quote.block};
    if (state.live === false) return {kind: "lost", block: quote.block};
    return {kind: "checking", block: quote.block};
  }
  if (state.live === true && reachesIndexPass(state)) {
    return {kind: "untraded", block: state.indexBlock};
  }
  return {kind: "index"};
}

/// The line under the price, in four words or fewer. Empty for `index`, which
/// renders the snapshot's block and age instead - see components/IndexAge.
export const FRESHNESS_WORD: Record<Freshness["kind"], string> = {
  live: "live",
  lost: "not updating",
  checking: "checking",
  untraded: "no trades since",
  index: "",
};

/// The same claim in a sentence, for a screen reader and for the title
/// attribute. Every one of these is a statement about how far a reader should
/// trust the largest number on the page, and four words at 11px cannot carry it.
export const FRESHNESS_SENTENCE: Record<Freshness["kind"], string> = {
  live: "Following Uniswap swaps. This is the price of the most recent trade.",
  lost: "The live feed stopped answering. This is the last trade we saw, not necessarily the latest.",
  checking: "Still reaching the chain. This is the last trade we saw.",
  untraded: "This pool has not traded since the index pass, so the indexed price is still current.",
  index: "From the index pass. Nothing has confirmed it since.",
};
