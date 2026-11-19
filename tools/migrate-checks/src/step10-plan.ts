/**
 * The arithmetic of the set-the-rate step (PRD v1.4 runbook step 9; ruling W2, closes audit F-1), with no I/O, so it can be
 * unit tested.
 *
 * The one rule: `amount` comes from holdings and the rate comes from `amount`, never the other way round. The rate is
 * not an input anywhere in this file, and nothing here can take one.
 */
import { getAddress } from "viem";
import { refundProblem, type SafeCall, type SafeTx } from "./safe-tx.js";

export const WAD = 10n ** 18n;
export const BPS = 10_000n;
/** Ruling W1. plan-step10 reads the contract's MAX_INITIAL_SURPLUS_BPS and refuses any other value. */
export const MAX_INITIAL_SURPLUS_BPS = 2_000n;

/**
 * The least of the new token's supply the Safe can hold in a real KAIRO plan (ruling X2). The dev buy alone delivers 81.18% to 91.37%
 * for 10% to 100% turnout, as this branch's rehearse:live measured it on the live pool at Arc block 31,977,957 (M1.10b GG3; R9-18;
 * PRD v1.4's 90.7% to 94.9% is stale).
 * Anything below 70% means tokens are somewhere else, and the rate would be too low for good.
 */
export const MIN_SAFE_SUPPLY_BPS = 7_000n;

export class PlanRefused extends Error {}

export interface PlanInput {
  /** Every new token the Safe holds: the dev buy's whole output (Y3). */
  newTokensHeld: bigint;
  totalDeposited: bigint;
}

export interface Plan {
  /** What the Safe approves and deposits: everything it holds. */
  amount: bigint;
  rateWad: bigint;
  /** floor(totalDeposited * rateWad / 1e18). What the contract must set as `outstanding`. */
  outstanding: bigint;
  /** ceil(totalDeposited * rateWad / 1e18). The contract's coverage requirement. */
  required: bigint;
  /** amount - outstanding: the rate's rounding, the only surplus there is. It stays in the contract and burns at day 90. */
  roundingDust: bigint;
  /** The most rounding can leave: one rate unit across totalDeposited, rounded up. */
  roundingBound: bigint;
}

const ceilDiv = (a: bigint, b: bigint) => a / b + (a % b === 0n ? 0n : 1n);

/** PRD v1.4 runbook step 9: amount = every new token the Safe holds, rateWad = floor(amount * 1e18 / totalDeposited). */
export function computePlan(input: PlanInput): Plan {
  const { newTokensHeld: amount, totalDeposited } = input;
  if (amount <= 0n) throw new PlanRefused("newTokensHeld must be positive");
  if (totalDeposited <= 0n) throw new PlanRefused("totalDeposited is zero, so there is no rate to work out: nothing here applies");
  const rateWad = (amount * WAD) / totalDeposited;
  if (rateWad === 0n) throw new PlanRefused(`the rate rounds to zero: ${amount} is too small against totalDeposited ${totalDeposited}`);

  const outstanding = (totalDeposited * rateWad) / WAD;
  const required = ceilDiv(totalDeposited * rateWad, WAD);
  // The contract's own check, with credited = amount. It can only fail on an amount so small that rounding is most of it.
  const surplusLimit = (amount * MAX_INITIAL_SURPLUS_BPS) / BPS;
  if (amount - required > surplusLimit) throw new PlanRefused(`rounding alone leaves ${amount - required} above coverage, past the contract's limit ${surplusLimit}: the amount is too small against totalDeposited`);

  return { amount, rateWad, outstanding, required, roundingDust: amount - outstanding, roundingBound: ceilDiv(totalDeposited, WAD) };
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
  if (t.data.toLowerCase() !== d.data.toLowerCase()) return "its calldata isn't this plan's depositNewToken(newToken, amount, rateWad), byte for byte. A different amount or rate is set for good";
  const nonce = want.approveDone ? want.safeNonce : want.safeNonce + 1n;
  if (t.nonce !== null && t.nonce !== nonce) return `its nonce is ${t.nonce}, and the deposit's is ${nonce} (${want.approveDone ? "the approve has executed, so the deposit is next" : "the approve comes first, at the Safe's nonce"})`;
  return null;
}
