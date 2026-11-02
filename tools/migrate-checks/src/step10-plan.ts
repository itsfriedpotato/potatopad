/**
 * The arithmetic of runbook step 10 (ruling W2, closes audit F-1), with no I/O, so it can be unit tested.
 *
 * The one rule: `amount` comes from holdings and the rate comes from `amount`, never the other way round. The rate is
 * not an input anywhere in this file, and nothing here can take one.
 */
export const WAD = 10n ** 18n;
export const BPS = 10_000n;
/** Ruling W1. plan-step10 reads the contract's MAX_INITIAL_SURPLUS_BPS and refuses any other value. */
export const MAX_INITIAL_SURPLUS_BPS = 2_000n;

/**
 * The least of the new token's supply the Safe can hold in a real KAIRO plan. PRD section 4: the opening buy alone is
 * 76.4% at the cap, and step 8 targets the cap less 3%. Anything lower means tokens are somewhere else, and the rate
 * would be too low for good. --operator can't catch that alone, because it is a typed value.
 */
export const MIN_SAFE_SUPPLY_BPS = 7_000n;
/** Below this, a balance on the operator can only be dust or someone's grief, and barely moves the rate. */
export const OPERATOR_DUST_BPS = 1n;

export class PlanRefused extends Error {}

export interface PlanInput {
  newTokensHeld: bigint;
  reserveInDeposit: bigint;
  topUpLater: bigint;
  totalDeposited: bigint;
  /** The caller's statement of what share of holdings goes to late claims in total. See totalReserveBps. */
  ackTotalReserveBps?: bigint;
}

export interface Plan {
  /** What the Safe approves and deposits: holdings less what it keeps back for topUp. */
  amount: bigint;
  rateWad: bigint;
  /** floor(totalDeposited * rateWad / 1e18). What the contract must set as `outstanding`. */
  outstanding: bigint;
  /** ceil(totalDeposited * rateWad / 1e18). The contract's coverage requirement. */
  required: bigint;
  /** amount - outstanding: the late reserve right after the deposit, before any topUp. */
  lateReserveAfterDeposit: bigint;
  /** lateReserveAfterDeposit - reserveInDeposit: the rate's rounding, which lands in the reserve. */
  roundingToReserve: bigint;
  /** The most rounding can add: one rate unit across totalDeposited, rounded up. */
  roundingBound: bigint;
  /** (reserveInDeposit + topUpLater) as bps of holdings, rounded up. */
  totalReserveBps: bigint;
  /** outstanding as bps of holdings, rounded down: what depositors get of everything the Safe holds. */
  depositorShareBps: bigint;
}

const ceilDiv = (a: bigint, b: bigint) => a / b + (a % b === 0n ? 0n : 1n);

/** Throws PlanRefused on anything the plan must not proceed with. */
export function computePlan(input: PlanInput): Plan {
  const { newTokensHeld: held, reserveInDeposit: reserve, topUpLater, totalDeposited } = input;
  const maxBps = MAX_INITIAL_SURPLUS_BPS;
  if (held <= 0n) throw new PlanRefused("newTokensHeld must be positive");
  if (reserve < 0n || topUpLater < 0n) throw new PlanRefused("reserveInDeposit and topUpLater cannot be negative");
  if (totalDeposited <= 0n) throw new PlanRefused("totalDeposited is zero, so there is no rate to work out: nothing here applies");
  if (topUpLater >= held) throw new PlanRefused(`topUpLater ${topUpLater} leaves nothing to deposit out of ${held}`);

  const amount = held - topUpLater;
  // W1. Exact in integers: reserve / amount > 2000 / 10000.
  if (reserve * BPS > amount * maxBps) {
    throw new PlanRefused(`reserveInDeposit ${reserve} is above ${maxBps} bps of amount ${amount} (W1). A larger reserve goes in through topUp, in the open`);
  }
  const rateWad = ((amount - reserve) * WAD) / totalDeposited;
  if (rateWad === 0n) throw new PlanRefused(`the rate rounds to zero: amount less reserve ${amount - reserve} is too small against totalDeposited ${totalDeposited}`);

  const outstanding = (totalDeposited * rateWad) / WAD;
  const required = ceilDiv(totalDeposited * rateWad, WAD);
  // The contract's own check, with credited = amount. Rounding the rate down moves value into the surplus, so a reserve
  // at exactly the limit fails here even though it passes W1 above.
  const surplusLimit = (amount * maxBps) / BPS;
  if (amount - required > surplusLimit) {
    throw new PlanRefused(`surplus ${amount - required} would be above the contract's limit ${surplusLimit}: the rate's rounding adds ${amount - reserve - required} to the reserve. Lower reserveInDeposit by at least ${amount - required - surplusLimit}`);
  }

  // The F-1 door that W2's wording leaves open. amount = held - topUpLater, so a large topUpLater lowers the rate by any
  // factor, and every check above and in the contract passes. It is legitimate for a large late reserve and it is also
  // how a wrong rate would get through, so above W1's share of holdings the number must be stated twice.
  const totalReserveBps = ceilDiv((reserve + topUpLater) * BPS, held);
  if (input.ackTotalReserveBps !== undefined && input.ackTotalReserveBps !== totalReserveBps) {
    throw new PlanRefused(`--ack-total-reserve-bps ${input.ackTotalReserveBps} is not this plan's share of holdings. Work it out again from the amounts you meant`);
  }
  if (totalReserveBps > maxBps && input.ackTotalReserveBps !== totalReserveBps) {
    // The number is deliberately not printed: a refusal that hands over the answer would be one paste, not a second check.
    throw new PlanRefused(`this plan sends more than ${maxBps} bps of holdings to late claims instead of depositors. If that is really the plan, work out (reserveInDeposit + topUpLater) / newTokensHeld in bps, rounded up, and pass it as --ack-total-reserve-bps`);
  }

  return {
    amount,
    rateWad,
    outstanding,
    required,
    lateReserveAfterDeposit: amount - outstanding,
    roundingToReserve: amount - outstanding - reserve,
    roundingBound: ceilDiv(totalDeposited, WAD),
    totalReserveBps,
    depositorShareBps: (outstanding * BPS) / held,
  };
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
