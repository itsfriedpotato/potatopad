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

/** HH1 (PRD v2.1): the fee, as the plan's feeBps (VITE_FEE_BPS) states it. */
export function feeWarning(feeBps: bigint): string {
  // "A", not "an": the fee is at most 5%, so it never reads as eight, eleven or eighteen.
  return feeBps === 0n ? "No fee: the fee is waived for this migration, so all of the USDC the sale recovers goes into the launch." : `A ${feePercent(feeBps)} fee on the sale's proceeds goes to Argus (${feeBps} bps of the USDC the sale recovers).`;
}

/** R9-29: where depositors' USDC goes besides the fee. HH1: the same three costs either way; only the first words follow the fee. */
export function usdcFlowWarning(feeBps: bigint): string {
  const lead = feeBps === 0n ? "There is no fee, but depositors' USDC still pays" : `Besides the ${feePercent(feeBps)} fee, depositors' USDC also pays`;
  return `${lead} the new token's 1% buy tax on the launch's opening (dev) buy (about $135 to $310), the pool seed (0.01 USDC, burned) and the launch fee (0 today). With the launch's tax allocation [10000, 0, 0, 0], the creator lane of every future tax goes to the KAIRO team's payout wallet for as long as the token trades.`;
}

/** R9-18: a late claim against doing the two swaps yourself. `share` is byHandShare(latePenaltyBps). */
export function byHandWarning(share: string, latePenaltyBps: number): string {
  return `A late claim pays ${share} of what doing the same two swaps by hand would: selling your old tokens on the old pool and buying the new token with the USDC yourself. The other ${bps(latePenaltyBps)} is the penalty, which burns.`;
}
