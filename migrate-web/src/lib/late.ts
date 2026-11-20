/**
 * The late claim's guards, pure so they are unit-tested (M1.10).
 *
 * R9-11: a quote is only today's if the RPC's head is. `staleHeadProblem` is the tools' own rule (imported, not copied), so the page and
 * `late-quote` refuse the same head; the page asks it before quoting and again before sending.
 *
 * R9-13: the margin is applied to each swap (v4-math.ts `computeLateQuote`): minUsdcOut is the sale less the margin, and minNewOut is what
 * the buy pays for minUsdcOut, less the margin again. So the two compound: 1,000 bps per swap let a holder receive about 19% less than the
 * quote. The page caps the margin at MAX_SLIPPAGE_BPS per swap and shows the combined floor, "as little as X, Y% below this quote".
 */
import { MAX_HEAD_AGE_SECONDS, staleHeadProblem } from "@tools/late-quote-lib.js";

/** The largest margin per swap the page accepts. Both swaps use it, so the combined floor is about 1 - (1 - m)^2: 300 bps is about 5.9%. */
export const MAX_SLIPPAGE_BPS = 300;

/** The typed margin in bps, or why it's refused. */
export function parseSlippage(text: string): { ok: true; bps: number } | { ok: false; problem: string } {
  if (!/^\d+$/.test(text.trim())) return { ok: false, problem: `The margin must be a whole number of bps, from 0 to ${MAX_SLIPPAGE_BPS} per swap.` };
  const bps = Number(text.trim());
  if (bps > MAX_SLIPPAGE_BPS) return { ok: false, problem: `The margin must be at most ${MAX_SLIPPAGE_BPS} bps per swap. It applies to both swaps, so it compounds: ${MAX_SLIPPAGE_BPS} bps already lets you receive about ${floorPercent(MAX_SLIPPAGE_BPS)} less than the quote.` };
  return { ok: true, bps };
}

/** The combined floor of two swaps at `bps` each, as a percentage, rounded up: 1 - (1 - bps/10,000)^2. */
export function floorPercent(bps: number): string {
  const keep = 10_000n - BigInt(bps);
  const below = 100_000_000n - keep * keep; // in 1e-8 of the whole
  const hundredths = (below + 9_999n) / 10_000n; // in 0.01%, rounded up
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}%`;
}

/**
 * How far below the quoted payout the minimum lets the claim land: minNewOut against payout, in bps, rounded up so it never reads smaller
 * than it is.
 */
export function combinedFloorBps(q: { payout: bigint; minNewOut: bigint }): bigint {
  if (q.payout <= 0n || q.minNewOut >= q.payout) return 0n;
  const gap = (q.payout - q.minNewOut) * 10_000n;
  return (gap + q.payout - 1n) / q.payout;
}

/** "as little as X, Y% below this quote". `label` formats the raw new-token amount. */
export function floorSentence(q: { payout: bigint; minNewOut: bigint }, label: (raw: bigint) => string): string {
  const b = combinedFloorBps(q);
  return `as little as ${label(q.minNewOut)}, ${(Number(b) / 100).toFixed(2)}% below this quote`;
}

/** The head's age in seconds, by the visitor's clock (the only clock that can tell a stale endpoint). */
export const headAgeSeconds = (headTimestamp: bigint, nowMs: number = Date.now()) => BigInt(Math.floor(nowMs / 1000)) - headTimestamp;

/**
 * R9-11: null when the head is fresh enough to quote or send on, else the sentence the page shows instead of a quote. The rule is the
 * tools' `staleHeadProblem` (chain 5042, MAX_HEAD_AGE_SECONDS); the page is never a rehearsal. R10-04: it is the absolute age that is
 * held to the limit, because a head "from the future" by more than the limit means this device's clock is wrong, and then the age of the
 * data can't be told either. The sentence names both causes.
 */
export function staleDataSentence(chainId: number, headTimestamp: bigint, nowMs: number = Date.now()): string | null {
  const age = headAgeSeconds(headTimestamp, nowMs);
  const abs = age < 0n ? -age : age;
  if (staleHeadProblem({ chainId, headAge: abs, rehearsal: false }) === null) return null;
  const when = age < 0n ? `${abs} seconds ahead of this device's clock` : `${abs} seconds old`;
  return `The data is ${when}, refresh. Either the chain's RPC is behind or this device's clock is wrong (more than ${MAX_HEAD_AGE_SECONDS} seconds either way), so no quote is shown and nothing is sent on it.`;
}

/** What a late claim pays against doing the same two swaps by hand: 1 - the penalty. "3/4" at the pinned 2,500 bps. */
export function byHandShare(latePenaltyBps: number): string {
  const keep = 10_000 - latePenaltyBps;
  return keep === 7_500 ? "3/4" : `${(keep / 100).toFixed(2)}%`;
}
