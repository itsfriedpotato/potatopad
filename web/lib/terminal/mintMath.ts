/**
 * Uniswap v3 mint amount math (the money path). Ports the canonical
 * LiquidityAmounts library in exact bigint Q96, using the pool's ACTUAL
 * sqrtPriceX96 from slot0 for the current price (never the float-derived
 * sqrtRatioAtTick, which is display-only and loses low bits at extreme ticks).
 * Range bounds use tick-derived sqrt ratios, which is acceptable per the plan
 * and confirmed by the round-trip test in computeMintAmounts.
 */

import { sqrtRatioAtTick } from "@/lib/lp";

const Q96 = 1n << 96n;

/** Which side of a straddling range a bin/deposit sits on. */
export type MintSide = "token0" | "token1" | "both";

function liquidityForAmount0(sa: bigint, sb: bigint, amount0: bigint): bigint {
  if (sa > sb) [sa, sb] = [sb, sa];
  const intermediate = (sa * sb) / Q96;
  return sb > sa ? (amount0 * intermediate) / (sb - sa) : 0n;
}
function liquidityForAmount1(sa: bigint, sb: bigint, amount1: bigint): bigint {
  if (sa > sb) [sa, sb] = [sb, sa];
  return sb > sa ? (amount1 * Q96) / (sb - sa) : 0n;
}
function amount0ForLiquidity(sa: bigint, sb: bigint, L: bigint): bigint {
  if (sa > sb) [sa, sb] = [sb, sa];
  return sa > 0n ? ((L * Q96 * (sb - sa)) / sb) / sa : 0n;
}
function amount1ForLiquidity(sa: bigint, sb: bigint, L: bigint): bigint {
  if (sa > sb) [sa, sb] = [sb, sa];
  return (L * (sb - sa)) / Q96;
}

/** getAmountsForLiquidity: what a position of liquidity L holds at sqrtP. */
export function amountsForLiquidity(
  sqrtP: bigint,
  sa: bigint,
  sb: bigint,
  L: bigint,
): { amount0: bigint; amount1: bigint } {
  if (sa > sb) [sa, sb] = [sb, sa];
  if (sqrtP <= sa) return { amount0: amount0ForLiquidity(sa, sb, L), amount1: 0n };
  if (sqrtP < sb) return { amount0: amount0ForLiquidity(sqrtP, sb, L), amount1: amount1ForLiquidity(sa, sqrtP, L) };
  return { amount0: 0n, amount1: amount1ForLiquidity(sa, sb, L) };
}

/** Which tokens a NEW position over [tickLower,tickUpper] needs, given price. */
export function sidesForRange(currentTick: number, tickLower: number, tickUpper: number): MintSide {
  if (currentTick < tickLower) return "token0"; // price below range -> all token0
  if (currentTick >= tickUpper) return "token1"; // price above range -> all token1
  return "both";
}

/**
 * Given one input token amount (raw), compute the paired raw amount + liquidity
 * for a mint over [tickLower,tickUpper]. `inputSide` is which token the amount
 * is. Returns both raw amounts (one is 0 for a single-sided range) plus a
 * `roundTripOk` flag: we feed the derived liquidity back through
 * amountsForLiquidity and confirm it recovers the inputs within dust.
 */
export function computeMintAmounts(params: {
  tickLower: number;
  tickUpper: number;
  sqrtPriceX96: bigint;
  inputSide: "token0" | "token1";
  inputRaw: bigint;
}): { amount0: bigint; amount1: bigint; liquidity: bigint; roundTripOk: boolean } {
  const { tickLower, tickUpper, sqrtPriceX96, inputSide, inputRaw } = params;
  const sa = sqrtRatioAtTick(tickLower);
  const sb = sqrtRatioAtTick(tickUpper);
  // Clamp the current price into the band (copy of positionAmounts, lp.ts:77-79).
  let sp = sqrtPriceX96;
  if (sp < sa) sp = sa;
  if (sp > sb) sp = sb;

  let L = 0n;
  if (inputSide === "token0") {
    // token0 provides liquidity over [max(sp,sa), sb]; useless if price >= upper.
    L = sp < sb ? liquidityForAmount0(sp, sb, inputRaw) : 0n;
  } else {
    // token1 provides liquidity over [sa, min(sp,sb)]; useless if price <= lower.
    L = sp > sa ? liquidityForAmount1(sa, sp, inputRaw) : 0n;
  }

  const { amount0, amount1 } = amountsForLiquidity(sp, sa, sb, L);

  // Round-trip: the side we typed must come back within a hair (integer-division
  // dust). If it doesn't, the ratio is wrong and the caller should not mint.
  const back = inputSide === "token0" ? amount0 : amount1;
  const diff = back > inputRaw ? back - inputRaw : inputRaw - back;
  const tol = inputRaw / 1_000_000n + 2n; // 1e-6 relative + a couple wei
  const roundTripOk = L > 0n && diff <= tol;

  return { amount0, amount1, liquidity: L, roundTripOk };
}

/** amount * (1 - bps/10000), floored — for amount*Min slippage guards. */
export function withSlippageFloor(amount: bigint, slippageBps: number): bigint {
  return (amount * BigInt(10_000 - slippageBps)) / 10_000n;
}
