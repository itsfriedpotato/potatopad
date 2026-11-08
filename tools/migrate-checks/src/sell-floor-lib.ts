/** The arithmetic of runbook step 6 (ruling W3), with no I/O, so it can be unit tested. */
import type { PoolState } from "./pool-state.js";
import { Q96, sellToken1, type SellResult } from "./v3-math.js";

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

/**
 * The 1% floor only covers movement after the read. Anyone holding KAIRO can sell first, and the floor follows them down. So the
 * current output is compared to what this amount would have fetched at the migration's snapshot block, which nobody can move now
 * and which the announcement's numbers came from, and to what it would have fetched about an hour ago, because a price rise during
 * the window is otherwise room for a sell ahead of the read that the snapshot can't see. The higher of the two is the reference.
 * Past the limit the plan stops, and the shortfall must be stated by hand.
 */
export const MAX_BELOW_REFERENCE_BPS = 500n;
/** About an hour at Arc's measured 507 seconds per 1,000 blocks. */
export const RECENT_REFERENCE_BLOCKS = 7_200n;

/** Returns how far below the reference the current output is, in bps rounded up. */
export function checkAgainstReference(current: bigint, reference: bigint, ackBps: bigint | undefined): bigint {
  if (reference <= 0n) throw new FloorRefused("the reference output is zero: the pool had no liquidity for this at the snapshot block");
  const short = current >= reference ? 0n : ((reference - current) * 10_000n + reference - 1n) / reference;
  if (ackBps !== undefined && ackBps !== short) throw new FloorRefused(`BELOW_REFERENCE: --ack-below-reference-bps ${ackBps} is not the shortfall against the reference`);
  if (short > MAX_BELOW_REFERENCE_BPS && ackBps === undefined) {
    throw new FloorRefused(`BELOW_REFERENCE: this sale would pay ${current} raw USDC, and at the snapshot block or about an hour ago it would have paid ${reference}. That is over ${MAX_BELOW_REFERENCE_BPS} bps less. Someone may have sold into the pool just before this read, and they can buy back after you sell at the bottom. A re-run won't help: the floor follows the pool down. Look at the pool's recent swaps. If the fall is real, work out the shortfall in bps, rounded up, and pass it as --ack-below-reference-bps`);
  }
  return short;
}
