/**
 * The late claim's arithmetic and guards, pure so they are unit-tested.
 *
 * HH5 (PRD v2.2): a late claim swaps nothing. The contract pays it from a reserve bought at launch, at a rate fixed by depositNewToken:
 *   gross   = floor(amount * rateWad / 1e18)            (what leaves the reserve)
 *   payout  = floor(gross * (10,000 - latePenaltyBps) / 10,000)   (what the holder receives: 75% at the pinned 2,500 bps)
 *   penalty = gross - payout                            (stays in the contract, burned at day 90)
 * exactly ArgusMigration.latePayoutOf, so the page shows the amount the transaction will pay, with no quote, no slippage and no minimum.
 *
 * R9-11 / R10-04 kept: the page's figures (phase, burnAt, the limit, the reserve left) are only today's if the RPC's head is, so the head
 * is held to the tools' 60 s rule (`staleHeadProblem`, imported, not copied) before anything is asked of the wallet and again before sending.
 */
import { latePayout, MAX_HEAD_AGE_SECONDS, staleHeadProblem } from "@tools/late-quote-lib.js";

/** ArgusMigration.latePayoutOf, to the raw unit: the tools' own function (late-quote-lib), imported, not copied. */
export { latePayout };

/** The share of the on-time rate a late claim pays: "75%" at the pinned 2,500 bps. */
export function lateShare(latePenaltyBps: number): string {
  const keep = 10_000 - latePenaltyBps;
  return keep % 100 === 0 ? `${keep / 100}%` : `${(keep / 100).toFixed(2)}%`;
}

/**
 * Why the contract would refuse this amount before the wallet is asked, or null. The limit (HH3) is checked by the caller; this is the
 * payout and the reserve: a zero payout (ZeroPayout) and a draw above the reserve left (LateReserveExhausted).
 */
export function payoutProblem(amount: bigint, rateWad: bigint, latePenaltyBps: number, lateReserve: bigint): string | null {
  const { gross, payout } = latePayout(amount, rateWad, latePenaltyBps);
  if (payout === 0n) return "This amount pays nothing at the late rate. Try a larger amount.";
  if (gross > lateReserve) return "The late-claim reserve has too little left for this amount. Try a smaller amount.";
  return null;
}

/** The head's age in seconds, by the visitor's clock (the only clock that can tell a stale endpoint). */
export const headAgeSeconds = (headTimestamp: bigint, nowMs: number = Date.now()) => BigInt(Math.floor(nowMs / 1000)) - headTimestamp;

/**
 * R9-11: null when the head is fresh enough to send on, else the sentence the page shows instead. The rule is the tools' `staleHeadProblem`
 * (chain 5042, MAX_HEAD_AGE_SECONDS); the page is never a rehearsal. R10-04: it is the absolute age that is held to the limit, because a head
 * "from the future" by more than the limit means this device's clock is wrong, and then the age of the data can't be told either.
 */
export function staleDataSentence(chainId: number, headTimestamp: bigint, nowMs: number = Date.now()): string | null {
  const age = headAgeSeconds(headTimestamp, nowMs);
  const abs = age < 0n ? -age : age;
  if (staleHeadProblem({ chainId, headAge: abs, rehearsal: false }) === null) return null;
  const when = age < 0n ? `${abs} seconds ahead of this device's clock` : `${abs} seconds old`;
  return `The data is ${when}, refresh. Either the chain's RPC is behind or this device's clock is wrong (more than ${MAX_HEAD_AGE_SECONDS} seconds either way), so nothing is sent on it.`;
}
