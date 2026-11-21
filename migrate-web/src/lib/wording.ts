/**
 * Holder-view sentences that carry a finding's wording (M1.10), kept apart from rendering so a test holds them.
 *
 * R9-20: day 44 (depositEnd + cancelGrace) is the deadline for the Safe's withdrawal, and a race, not a stop: withdrawDeposits has no
 * upper time bound, so after it the withdrawal still works until someone calls cancelStale. The page treats day 44 as the deadline and
 * never says the withdrawal is impossible after it.
 * R9-24, R9-29: what the warnings list adds (PRD §5 step 4).
 */
import { feePercent } from "@tools/fee.js";
import { bps } from "./format";

/** The day number of the withdrawal deadline, counted from the day deposits open (day 0): (depositDuration + cancelGrace) / 1 day. */
export const deadlineDay = (depositDuration: bigint, cancelGrace: bigint) => Number((depositDuration + cancelGrace) / 86_400n);

/** The Status row's value. `when` is the deadline, already formatted (a countdown or a date). */
export function withdrawDeadlineText(day: number, when: string): string {
  return `${when}: day ${day}, the deadline for the Safe to withdraw the deposits. From then on anyone can cancel the migration (cancelStale) while it is still Open; the Safe can still withdraw until someone does, so it is a race, not a stop.`;
}

/** The warnings list's item. */
export function withdrawDeadlineWarning(day: number, whenUtc: string | null): string {
  return `The Safe's deadline to withdraw the deposits is ${whenUtc === null ? `day ${day} after deposits open` : `${whenUtc} (day ${day})`}. If it hasn't withdrawn by then, anyone can cancel the migration (cancelStale), and then every depositor can take a refund. Until someone does, the Safe can still withdraw: don't count on a cancellation after the deadline.`;
}

/** R9-24. */
export const LP_CREDIT_WARNING =
  "The snapshot credits Uniswap V3 liquidity providers only (O13). LPs of the prediction-market AMM 0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7 and of five fixed-product market makers get no credit: the KAIRO in those pools is excluded, and nobody can deposit it.";

/**
 * HH2 (PRD v2.1): the migration fee, as the plan's feeBps (VITE_FEE_BPS, default 0) states it. At 0 the sentence is exact and says
 * nothing about Argus: the Portal's treasury share of the new token's 1% buy tax still goes to the treasury, so "Argus takes no fee"
 * would be false.
 */
export function feeWarning(feeBps: bigint): string {
  // "A", not "an": the fee is at most 5%, so it never reads as eight, eleven or eighteen.
  return feeBps === 0n ? "No migration fee is taken from the USDC the sale recovers." : `A ${feePercent(feeBps)} migration fee (${feeBps} bps) is taken from the USDC the sale recovers, before the launch.`;
}

/**
 * R9-29: where depositors' USDC goes besides the migration fee. HH2: the same costs at every fee; only the first words follow it.
 * Review 10 (R10-02): the buy tax's dollar range is dropped, not hard-coded: it moves with the pool, and the page can't measure it.
 */
export function usdcFlowWarning(feeBps: bigint): string {
  const lead = feeBps === 0n ? "Depositors' USDC still pays" : `Besides the ${feePercent(feeBps)} migration fee, depositors' USDC also pays`;
  return `${lead} the new token's 1% buy tax on the launch's opening (dev) buy (1% of the USDC that goes in; part of it goes to the Portal's treasury), the pool seed (0.01 USDC, burned) and the launch fee (0 today). With the launch's tax allocation [10000, 0, 0, 0], the creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades.`;
}

/**
 * HH5 (PRD v2.2): the rate is shared with everyone who holds through the sale. depositNewToken divides the new tokens the launch's opening
 * buy delivered over the KAIRO deposited on time plus the KAIRO held through the sale and not deposited (the latest balance check's
 * lateTotal), so one rate applies to every KAIRO held through the sale: depositors claim it in full, late claimers get `share` of it
 * until the claim window closes, and at day 90 burnAll burns whatever is left. `share` is lateShare(latePenaltyBps).
 */
export function sharedRateWarning(share: string, claimDays: number): string {
  return `The on-time rate is shared with everyone who holds KAIRO through the migration sale: the new tokens the launch buys are divided over the KAIRO deposited on time plus the KAIRO held through the sale and not deposited. Depositors receive that rate. Holders who didn't deposit can late-claim ${share} of it, a fixed amount, until day ${claimDays} of the claim window; the rest of their share stays in the contract and burns at day ${claimDays}, with every unclaimed new token.`;
}

/** HH5: the late claim's one sentence about what it pays: no swap, no price, a fixed amount. */
export function lateRateSentence(share: string, penalty: string): string {
  return `A late claim swaps nothing: you send your KAIRO, which goes to the burn address, and receive new tokens at ${share} of the on-time rate, an amount fixed when claims opened. The ${penalty} penalty stays in the contract and burns at the end of the claim window.`;
}
