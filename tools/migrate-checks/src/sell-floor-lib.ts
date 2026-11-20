/** The arithmetic of runbook step 6 (ruling W3), with no I/O, so it can be unit tested. */
import type { PoolState } from "./pool-state.js";
import { Q96, sellToken1, type SellResult } from "./v3-math.js";
import { checkDeadlineSeconds, DEFAULT_DEADLINE_SECONDS, floorBpsFrom } from "./bundle-sell-lib.js";

export class FloorRefused extends Error {}

export interface Floor {
  sell: SellResult;
  /** floor(output * 0.99). */
  minOut: bigint;
  /** USDC per KAIRO, for reading only. */
  spot: number;
  averagePrice: number;
  /** How far the average price is below spot, as a fraction. */
  discountToSpot: number;
}

/** USDC per KAIRO at a price: token0 per token1 is (Q96 / sqrtP)^2, then 1e18 / 1e6 decimals. */
export function spotUsdcPerKairo(sqrtPriceX96: bigint): number {
  return (Number(Q96) / Number(sqrtPriceX96)) ** 2 * 1e12;
}

export function computeFloor(state: Pick<PoolState, "sqrtPriceX96" | "tick" | "tickSpacing" | "liquidity" | "feePips" | "initialized">, amount: bigint): Floor {
  if (amount <= 0n) throw new FloorRefused("the amount must be positive");
  const sell = sellToken1(state.sqrtPriceX96, state.tick, state.tickSpacing, state.liquidity, BigInt(state.feePips), state.initialized, amount);
  // An exact-in sell the curve cannot absorb leaves tokens behind, and W3 asks for one transaction.
  if (sell.unsold !== 0n) throw new FloorRefused(`the pool can only take ${sell.amountIn} of ${amount}: ${sell.unsold} would stay unsold`);
  if (sell.amountOut === 0n) throw new FloorRefused(`selling ${amount} pays nothing`);
  const spot = spotUsdcPerKairo(state.sqrtPriceX96);
  const averagePrice = Number(sell.amountOut) / 1e6 / (Number(amount) / 1e18);
  return { sell, minOut: (sell.amountOut * 99n) / 100n, spot, averagePrice, discountToSpot: 1 - averagePrice / spot };
}

// M1.10 R9-04 (M's ruling, 2026-11-18): the 5% check against the snapshot block and an hour earlier (checkAgainstReference,
// MAX_BELOW_REFERENCE_BPS, RECENT_REFERENCE_BLOCKS) is removed from the day-14 sale. The floor is the 1% above, from the pool at the read.

/**
 * R10-08: sell-floor's floor and deadline flags, as bundle-sell's. --floor-bps only tightens W3's 1% (bundle-sell-lib's floorBpsFrom and
 * MAX_FLOOR_BPS: over 100 is FLOOR_TOO_WIDE). --verify-tx takes the floor and the deadline from the file, so neither flag goes with it;
 * --multi-send does, for a Transaction Builder export, which names no MultiSend (a flat file naming its own is refused later, by
 * namedMultiSend). --rehearsal prints no Safe transaction and no deadline, so neither flag applies there.
 */
export function sellFloorTerms(a: { floorBps?: string; deadlineSeconds?: string; multiSend?: string; verify: boolean; rehearsal: boolean }): { floorBps: bigint; deadlineSeconds: bigint } {
  for (const [name, v] of [["floor-bps", a.floorBps], ["deadline-seconds", a.deadlineSeconds]] as const) {
    if (v === undefined) continue;
    if (!/^\d+$/.test(v)) throw new Error(`--${name} must be digits only`);
    if (a.rehearsal) throw new Error(`--${name} doesn't apply to --rehearsal: it prints no Safe transaction`);
  }
  if (a.verify && (a.floorBps !== undefined || a.deadlineSeconds !== undefined)) throw new Error("--verify-tx takes the floor and the deadline from the file");
  const floorBps = floorBpsFrom(a.floorBps === undefined ? undefined : BigInt(a.floorBps));
  const deadlineSeconds = a.deadlineSeconds === undefined ? DEFAULT_DEADLINE_SECONDS : BigInt(a.deadlineSeconds);
  checkDeadlineSeconds(deadlineSeconds);
  return { floorBps, deadlineSeconds };
}
