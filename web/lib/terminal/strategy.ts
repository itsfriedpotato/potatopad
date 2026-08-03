/**
 * Strategy presets (Phase 5): split a range into N weighted sub-positions and
 * mint them in one NPM.multicall. Shapes:
 *   - spot   : uniform liquidity across the range
 *   - curve  : bell-weighted, concentrated at the current price
 *   - bidask : U-shaped, weighted to the range edges (mean-reversion / stables)
 *   - skew   : one-sided ladder, weighted toward spot or toward the far edge
 *
 * Money path, so the same rules as the single mint: exact bigint amounts off the
 * pool's real sqrtPriceX96, and a validation pass (computeStrategy returns `ok`
 * + the checks it ran). Positions mint DIRECTLY to the user's wallet; the perf-
 * fee vault is a separate contract, not in this path.
 */

import { sqrtRatioAtTick } from "@/lib/lp";
import { amountsForLiquidity, sidesForRange, type MintSide } from "@/lib/terminal/mintMath";

export type Shape = "spot" | "curve" | "bidask" | "optimize" | "skew";

/** One slice of the pool's live liquidity profile (for the "optimize" shape). */
export interface LiquidityCell {
  tickLower: number;
  tickUpper: number;
  liquidity: number;
}

export interface SubMint {
  tickLower: number;
  tickUpper: number;
  amount0: bigint;
  amount1: bigint;
}

export interface StrategyResult {
  mints: SubMint[]; // empty bins dropped
  total0: bigint; // sum of amount0 across mints (<= input when input is token0)
  total1: bigint;
  side: MintSide; // which token(s) the range needs
  requestedN: number;
  capacity: number; // sub-ranges the range can hold at requested N (after clamp, BEFORE funding)
  binCount: number; // sub-ranges actually FUNDED (after N clamp + empty-bin drop)
  ok: boolean;
  reason?: string;
}

/** Large relative-liquidity unit for precise intermediate amounts (not on-chain L). */
const BASE = 10n ** 24n;

/** Pool liquidity mass overlapping [a, b), tick-length-weighted across bins. */
function profileMass(profile: LiquidityCell[] | undefined, a: number, b: number): number {
  if (!profile) return 0;
  let m = 0;
  for (const c of profile) {
    const lo = Math.max(a, c.tickLower);
    const hi = Math.min(b, c.tickUpper);
    const span = c.tickUpper - c.tickLower;
    if (hi > lo && span > 0) m += ((hi - lo) / span) * c.liquidity;
  }
  return m;
}

function weights(
  shape: Shape,
  centers: number[],
  currentTick: number,
  tl: number,
  tu: number,
  bounds: number[],
  skew: number,
  profile?: LiquidityCell[],
): number[] {
  const mid = (tl + tu) / 2;
  const halfW = Math.max(1, (tu - tl) / 2);
  const sigma = Math.max(1, (tu - tl) / 4);
  const span = Math.max(1, tu - tl);
  // Ladder orientation: which end of the range is the one nearest the current
  // price. A range entirely ABOVE spot fills from its low end as price rises; a
  // range below spot fills from its high end as price falls. (For a two-sided
  // range tl < currentTick, so this reads as "below" and u still resolves.)
  const aboveSpot = tl >= currentTick;
  if (shape === "optimize") {
    // Mirror the pool's real liquidity: weight each sub-range by the pool's
    // liquidity mass there. Falls back to uniform if the range sits outside all
    // pool liquidity (nothing to mirror).
    const mass = centers.map((_, i) => profileMass(profile, bounds[i], bounds[i + 1]));
    return mass.reduce((s, x) => s + x, 0) > 0 ? mass : centers.map(() => 1);
  }
  return centers.map((c) => {
    if (shape === "spot") return 1;
    if (shape === "curve") return Math.exp(-0.5 * ((c - currentTick) / sigma) ** 2);
    if (shape === "skew") {
      // One-sided ladder. t is the sub-range's normalized position across the
      // range (0..1); u re-expresses it as distance FROM spot, so the same
      // parameter means the same thing on either side of the price.
      //   skew < 0 -> weight piles up NEAR spot  (fills sooner)
      //   skew = 0 -> every weight is exactly 1  (identical to "spot")
      //   skew > 0 -> weight piles up FAR from spot (fills only at better prices)
      const t = (c - tl) / span;
      const u = aboveSpot ? t : 1 - t;
      return Math.exp(skew * 3 * (u - 0.5));
    }
    // bidask: parabola, low in the middle, ~11x at the edges
    return 0.1 + ((c - mid) / halfW) ** 2;
  });
}

export interface PreviewCell {
  tickLower: number;
  tickUpper: number;
  weight: number; // 0..1, normalized so the tallest cell is 1
}

/**
 * Shape-only preview: how a strategy spreads liquidity across the range,
 * independent of any deposit amount (so the picker can render the shape before
 * the user types a number). Same tiling + weight curves as computeStrategy.
 */
export function strategyPreview(p: {
  tickLower: number;
  tickUpper: number;
  tickSpacing: number;
  currentTick: number;
  shape: Shape;
  n: number;
  /** Ladder bias in [-1, 1] for the "skew" shape; 0 (even) is the default. */
  skew?: number;
  profile?: LiquidityCell[];
}): PreviewCell[] {
  const { tickLower, tickUpper, tickSpacing, currentTick, shape, n, skew = 0, profile } = p;
  if (tickUpper <= tickLower) return [];
  const spacingsTotal = Math.round((tickUpper - tickLower) / tickSpacing);
  if (spacingsTotal < 1) return [];
  const clampedN = Math.max(1, Math.min(n, spacingsTotal));
  const base = Math.floor(spacingsTotal / clampedN);
  const rem = spacingsTotal - base * clampedN;
  const bounds: number[] = [tickLower];
  for (let i = 0; i < clampedN; i++) bounds.push(bounds[i] + (i < rem ? base + 1 : base) * tickSpacing);
  const centers: number[] = [];
  for (let i = 0; i < clampedN; i++) centers.push((bounds[i] + bounds[i + 1]) / 2);
  const w = weights(shape, centers, currentTick, tickLower, tickUpper, bounds, skew, profile);
  const maxW = Math.max(...w, 1e-9);
  return centers.map((_, i) => ({ tickLower: bounds[i], tickUpper: bounds[i + 1], weight: w[i] / maxW }));
}

export function computeStrategy(params: {
  tickLower: number;
  tickUpper: number;
  tickSpacing: number;
  currentTick: number;
  sqrtPriceX96: bigint;
  shape: Shape;
  n: number;
  /** Ladder bias in [-1, 1] for the "skew" shape; 0 (even) is the default. */
  skew?: number;
  /** Which token the deposit amount is in. */
  inputSide: "token0" | "token1";
  inputRaw: bigint;
  /** Pool liquidity profile — required for the "optimize" shape, ignored otherwise. */
  profile?: LiquidityCell[];
}): StrategyResult {
  const { tickLower, tickUpper, tickSpacing, currentTick, sqrtPriceX96, shape, n, skew = 0, inputSide, inputRaw, profile } = params;

  const empty: StrategyResult = { mints: [], total0: 0n, total1: 0n, side: "both", requestedN: n, capacity: 0, binCount: 0, ok: false };
  if (tickUpper <= tickLower) return { ...empty, reason: "empty range" };

  const spacingsTotal = Math.round((tickUpper - tickLower) / tickSpacing);
  if (spacingsTotal < 1) return { ...empty, reason: "range narrower than one tick spacing" };

  // Clamp N so every sub-range is at least one spacing wide.
  const clampedN = Math.max(1, Math.min(n, spacingsTotal));

  // Exact tiling: distribute the spacings across N bins; the first `rem` bins get
  // one extra spacing so the sub-ranges tile [tl, tu] with no gap or overlap.
  const base = Math.floor(spacingsTotal / clampedN);
  const rem = spacingsTotal - base * clampedN;
  const bounds: number[] = [tickLower];
  for (let i = 0; i < clampedN; i++) {
    const w = (i < rem ? base + 1 : base) * tickSpacing;
    bounds.push(bounds[i] + w);
  }
  // bounds[clampedN] must equal tickUpper by construction.

  const centers = [];
  for (let i = 0; i < clampedN; i++) centers.push((bounds[i] + bounds[i + 1]) / 2);
  const w = weights(shape, centers, currentTick, tickLower, tickUpper, bounds, skew, profile);

  // Relative amounts per bin at liquidity L_i = w_i * BASE.
  const a0: bigint[] = [];
  const a1: bigint[] = [];
  let A0 = 0n;
  let A1 = 0n;
  for (let i = 0; i < clampedN; i++) {
    const L = BigInt(Math.round(w[i] * 1e6)) * BASE / 1_000_000n;
    const sa = sqrtRatioAtTick(bounds[i]);
    const sb = sqrtRatioAtTick(bounds[i + 1]);
    const { amount0, amount1 } = amountsForLiquidity(sqrtPriceX96, sa, sb, L);
    a0.push(amount0);
    a1.push(amount1);
    A0 += amount0;
    A1 += amount1;
  }

  const side = sidesForRange(currentTick, tickLower, tickUpper);
  // Scale so the chosen input side sums to inputRaw. Guard the side the range
  // can't use (division by zero).
  const denom = inputSide === "token0" ? A0 : A1;
  if (denom === 0n) {
    return { ...empty, side, capacity: clampedN, reason: `range needs ${side === "token0" ? "token0" : "token1"}; enter that amount instead` };
  }

  // Floor each scaled amount so the totals never exceed the approved input.
  const mints: SubMint[] = [];
  let total0 = 0n;
  let total1 = 0n;
  for (let i = 0; i < clampedN; i++) {
    const s0 = (a0[i] * inputRaw) / denom;
    const s1 = (a1[i] * inputRaw) / denom;
    if (s0 === 0n && s1 === 0n) continue; // drop empty bins (e.g. far curve tails)
    mints.push({ tickLower: bounds[i], tickUpper: bounds[i + 1], amount0: s0, amount1: s1 });
    total0 += s0;
    total1 += s1;
  }

  // Validation: tiling exact, at least one mint, chosen side sums to input within
  // dust (floor loses at most binCount wei).
  const tiles = bounds[0] === tickLower && bounds[clampedN] === tickUpper;
  const summed = inputSide === "token0" ? total0 : total1;
  const dust = summed <= inputRaw && inputRaw - summed <= BigInt(mints.length) + 2n;
  const ok = tiles && mints.length > 0 && dust;

  return {
    mints,
    total0,
    total1,
    side,
    requestedN: n,
    capacity: clampedN,
    binCount: mints.length,
    ok,
    reason: ok ? undefined : !tiles ? "tiling error" : mints.length === 0 ? "no liquidity placed" : "sum mismatch",
  };
}
