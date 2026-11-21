/**
 * The arithmetic of the set-the-rate step (PRD v1.4 runbook step 9; ruling W2, closes audit F-1), with no I/O, so it can be
 * unit tested.
 *
 * The one rule: `amount` comes from holdings and the rate comes from `amount`, never the other way round. The rate is
 * not an input anywhere in this file, and nothing here can take one. HH5 (PRD v2.2): the denominator is D + L, L the latest eligibility
 * root's lateTotal read from the migration, and the contract does the same arithmetic.
 */
import { getAddress } from "viem";
import { refundProblem, type SafeCall, type SafeTx } from "./safe-tx.js";

export const WAD = 10n ** 18n;
export const BPS = 10_000n;

/**
 * The least of the new token's supply the Safe can hold in a real KAIRO plan (ruling X2). The dev buy alone delivers 81.18% to 91.37%
 * for 10% to 100% turnout, as this branch's rehearse:live measured it on the live pool at Arc block 31,977,957 (M1.10b GG3; R9-18;
 * PRD v1.4's 90.7% to 94.9% is stale).
 * Anything below 70% means tokens are somewhere else, and the rate would be too low for good.
 * HH5 (M1.12) leaves this unchanged: the reserve is not a second buy. The one dev buy delivers C to the Safe as before, the Safe deposits
 * all of it as before, and the contract splits it D : L. What the Safe should hold is what it held under M1.11.
 */
export const MIN_SAFE_SUPPLY_BPS = 7_000n;

export class PlanRefused extends Error {}

export interface PlanInput {
  /** Every new token the Safe holds: the dev buy's whole output (Y3). */
  newTokensHeld: bigint;
  totalDeposited: bigint;
  /** HH5: L, the latest eligibility root's lateTotal, read from the migration. */
  lateTotal: bigint;
  /** The contract's latePenaltyBps (2,500 pinned), for the late rate printed beside the on-time one. */
  latePenaltyBps: bigint;
}

export interface Plan {
  /** What the Safe approves and deposits: everything it holds. */
  amount: bigint;
  /** HH5: floor(amount * 1e18 / (totalDeposited + lateTotal)). The contract computes the same and refuses any other (RateMismatch). */
  rateWad: bigint;
  totalDeposited: bigint;
  lateTotal: bigint;
  /** floor(totalDeposited * rateWad / 1e18). What the contract sets as `outstanding`: on-time claims draw only this. */
  outstanding: bigint;
  /** HH5: floor(lateTotal * rateWad / 1e18). What the contract sets as `lateReserve`: late claims draw only this. */
  lateReserve: bigint;
  /** HH5: the late payout per old token, scaled by 1e18: floor(rateWad * (10,000 - latePenaltyBps) / 10,000). */
  lateRateWad: bigint;
  /** amount - outstanding - lateReserve: the rate's rounding, the only surplus there is. It stays in the contract and burns at day 90. */
  roundingDust: bigint;
  /** The most rounding can leave: floor((D + L) / 1e18) + 2 base units. */
  roundingBound: bigint;
}

/**
 * PRD v2.2 runbook step 9 (HH5): amount = every new token the Safe holds, rateWad = floor(amount * 1e18 / (D + L)), the same rate for
 * every KAIRO held through the sale. On-time claims are paid rateWad per KAIRO from outstanding; late claims 75% of it from lateReserve.
 */
export function computePlan(input: PlanInput): Plan {
  const { newTokensHeld: amount, totalDeposited, lateTotal, latePenaltyBps } = input;
  if (amount <= 0n) throw new PlanRefused("newTokensHeld must be positive");
  if (lateTotal < 0n || totalDeposited < 0n) throw new PlanRefused("totalDeposited and lateTotal can't be negative");
  const denominator = totalDeposited + lateTotal;
  if (denominator === 0n) throw new PlanRefused("NOTHING_TO_MIGRATE: totalDeposited + lateTotal is 0: nobody deposited and the root says nobody held through the sale, and the contract refuses this (NothingToMigrate)");
  const rateWad = (amount * WAD) / denominator;
  if (rateWad === 0n) throw new PlanRefused(`the rate rounds to zero: ${amount} is too small against totalDeposited ${totalDeposited} + lateTotal ${lateTotal}`);
  const outstanding = (totalDeposited * rateWad) / WAD;
  const lateReserve = (lateTotal * rateWad) / WAD;
  const roundingDust = amount - outstanding - lateReserve;
  const roundingBound = denominator / WAD + 2n;
  if (roundingDust < 0n || roundingDust > roundingBound) throw new PlanRefused(`rounding left ${roundingDust}, outside 0..${roundingBound}: this arithmetic isn't the contract's`);
  return { amount, rateWad, totalDeposited, lateTotal, outstanding, lateReserve, lateRateWad: (rateWad * (BPS - latePenaltyBps)) / BPS, roundingDust, roundingBound };
}

/** Throws unless holdings look complete. Stating the share by hand is the only way past a low one. */
export function checkHoldingsComplete(held: bigint, supply: bigint, ackBps: bigint | undefined): bigint {
  const shareBps = (held * BPS) / supply;
  if (ackBps !== undefined && ackBps !== shareBps) throw new PlanRefused(`--ack-safe-supply-bps ${ackBps} is not the Safe's share of the new token's supply`);
  if (shareBps < MIN_SAFE_SUPPLY_BPS && ackBps === undefined) {
    throw new PlanRefused(`the Safe holds less than ${MIN_SAFE_SUPPLY_BPS} bps of the new token's supply, and a real plan holds more. Tokens left out lower the rate for good: find them first. If this is really everything, work out the share in bps, rounded down, and pass it as --ack-safe-supply-bps`);
  }
  return shareBps;
}

/** A decimal count of base units and nothing else: "1e18", "1.5", "0x10", "-1" and "" are all typos here. */
export function parseBaseUnits(name: string, text: string | undefined): bigint {
  if (text === undefined || !/^\d+$/.test(text)) throw new PlanRefused(`--${name} must be a whole number of base units, digits only (got ${text ?? "nothing"})`);
  return BigInt(text);
}

/**
 * M1.10 R9-26: why a proposed depositNewToken transaction isn't this plan's transaction 2, or null. `approveDone` means the Safe's
 * allowance to the migration is already exactly `amount`, so the approve has executed and the deposit is the Safe's next nonce.
 */
export function depositTxProblem(t: SafeTx, want: { deposit: SafeCall; safeNonce: bigint; approveDone: boolean }): string | null {
  const d = want.deposit;
  if (getAddress(t.to) !== getAddress(d.to)) return `it calls ${t.to}, and the plan's deposit calls the migration ${d.to}`;
  if (t.operation !== 0) return `operation ${t.operation}: the deposit is a CALL (0)`;
  if (t.value !== 0n) return `value ${t.value}: on Arc native value is USDC, and depositNewToken takes none`;
  const refund = refundProblem(t);
  if (refund) return refund;
  if (t.safeTxGas !== 0n) return `safeTxGas ${t.safeTxGas}: step 9's transactions are signed with safeTxGas 0 (R9-09's measured safeTxGas is for the sale batch and the launch only)`;
  if (t.data.toLowerCase() !== d.data.toLowerCase()) return "its calldata isn't this plan's depositNewToken(newToken, amount, rateWad), byte for byte. A different amount is set for good, and a different rate is refused by the contract (RateMismatch)";
  const nonce = want.approveDone ? want.safeNonce : want.safeNonce + 1n;
  if (t.nonce !== null && t.nonce !== nonce) return `its nonce is ${t.nonce}, and the deposit's is ${nonce} (${want.approveDone ? "the approve has executed, so the deposit is next" : "the approve comes first, at the Safe's nonce"})`;
  return null;
}
