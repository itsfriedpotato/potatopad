// Server-safe Uniswap V3 pool math + supply constant. NO "use client" here on
// purpose: these are pure functions with no React/client dependencies, so BOTH
// the client hooks in lib/pool.ts AND server routes (e.g. app/api/trades) can
// import them. lib/pool.ts re-exports them, so existing `@/lib/pool` imports are
// unchanged. (The trades route crashed at runtime importing these from the
// "use client" lib/pool.ts: "Attempted to call tokenIsToken0() from the server".)
import type { Address } from "viem";

/** Fixed launch supply: 1 billion whole tokens (18 decimals). */
export const TOTAL_SUPPLY_WHOLE = 1_000_000_000;

const Q96 = 2 ** 96;

/** True iff `token` sorts as token0 in a token/WETH pool (token address < weth). */
export function tokenIsToken0(token: Address, weth: Address): boolean {
  return BigInt(token) < BigInt(weth);
}

/**
 * WETH per whole token from a pool sqrtPriceX96. Uniswap's raw price is token1
 * per token0; both assets are 18-decimals, so the wei ratio equals the
 * whole-token ratio. Invert when the launched token is token1.
 */
export function priceWethPerToken(sqrtPriceX96: bigint, isToken0: boolean): number {
  if (sqrtPriceX96 <= 0n) return 0;
  const ratio = Number(sqrtPriceX96) / Q96; // sqrt(token1/token0)
  const p = ratio * ratio; // token1 per token0
  if (!Number.isFinite(p) || p <= 0) return 0;
  return isToken0 ? p : 1 / p;
}
