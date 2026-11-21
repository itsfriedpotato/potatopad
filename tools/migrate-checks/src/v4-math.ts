/**
 * Uniswap v4 exact-input swap math in BigInt, both directions, with Portal 9's fee model: the hook overrides the LP fee to
 * 0 on every swap and takes the buy tax out of the input first (R-HOOK-1, R-HOOK-2). Same rounding as SwapMath, SqrtPriceMath
 * and FeeMath, so the result can be held to the raw unit against a real swap. The Portal 9 fork test does exactly that.
 */
import { MAX_TICK, MIN_TICK, Q96, sqrtRatioAtTick } from "./v3-math.js";

const divUp = (a: bigint, b: bigint) => a / b + (a % b === 0n ? 0n : 1n);
const PIPS = 1_000_000n;
const BPS = 10_000n;

export interface V4Pool {
  sqrtPriceX96: bigint;
  tick: number;
  tickSpacing: number;
  liquidity: bigint;
  /** Every initialized tick on the side the swap moves towards. */
  ticks: ReadonlyArray<{ tick: number; liquidityNet: bigint }>;
}

/** ArgusV6FeeMath.quoteFeeFromGross with pips = bps * 100: ceil(gross * pips / 1e6). */
export function taxOnGross(gross: bigint, taxBps: number): bigint {
  return divUp(gross * BigInt(taxBps) * 100n, PIPS);
}

/** ArgusV6TaxHook._surcharge: floor(gross * snipeBps / 10,000), capped so tax + surcharge <= 9,900 bps. */
export function surchargeOnGross(gross: bigint, snipeBps: number, taxBps: number): bigint {
  const capped = taxBps + snipeBps > 9_900 ? 9_900 - taxBps : snipeBps;
  return (gross * BigInt(capped)) / BPS;
}

const amount1Delta = (lower: bigint, upper: bigint, l: bigint, up: boolean) => {
  const n = l * (upper - lower);
  return up ? divUp(n, Q96) : n / Q96;
};
const amount0Delta = (lower: bigint, upper: bigint, l: bigint, up: boolean) => {
  const n = (l << 96n) * (upper - lower);
  return up ? divUp(divUp(n, upper), lower) : n / upper / lower;
};

export interface V4SwapResult {
  amountIn: bigint;
  amountOut: bigint;
  /** Input the pool couldn't take. Portal 9's hook refuses that swap (PartialFill), so anything but 0 means it would revert. */
  unfilled: bigint;
  endSqrtPriceX96: bigint;
}

/**
 * Exact-input with an LP fee of 0. `zeroForOne` moves the price down. The pool also stops at the edge of every bitmap word
 * (TickBitmap.nextInitializedTickWithinOneWord), and each stop floors its output separately, so those stops are modelled.
 */
export function exactInputNoFee(pool: V4Pool, zeroForOne: boolean, amount: bigint): V4SwapResult {
  const { tickSpacing: spacing } = pool;
  const net = new Map(pool.ticks.map((t) => [t.tick, t.liquidityNet]));
  const stops = new Set<number>();
  for (const t of pool.ticks) if (zeroForOne ? t.tick <= pool.tick : t.tick > pool.tick) stops.add(t.tick);
  const firstWord = Math.floor(pool.tick / spacing) >> 8;
  if (zeroForOne) {
    for (let word = firstWord; ; word--) {
      const start = word * 256 * spacing;
      if (start <= MIN_TICK) break;
      if (start <= pool.tick) stops.add(start);
    }
    stops.add(MIN_TICK);
  } else {
    for (let word = firstWord; ; word++) {
      const end = (word * 256 + 255) * spacing;
      if (end >= MAX_TICK) break;
      if (end > pool.tick) stops.add(end);
    }
    stops.add(MAX_TICK);
  }
  const ordered = [...stops].sort((a, b) => (zeroForOne ? b - a : a - b));

  let price = pool.sqrtPriceX96;
  let l = pool.liquidity;
  let remaining = amount;
  let out = 0n;
  for (const next of ordered) {
    if (remaining === 0n) break;
    const target = sqrtRatioAtTick(next);
    if (zeroForOne ? target < price : target > price) {
      const toTarget = zeroForOne ? amount0Delta(target, price, l, true) : amount1Delta(price, target, l, true);
      const reaches = remaining >= toTarget;
      let nextPrice: bigint;
      if (reaches) nextPrice = target;
      else if (l === 0n) nextPrice = price;
      else if (zeroForOne) {
        // SqrtPriceMath.getNextSqrtPriceFromAmount0RoundingUp, adding.
        const numerator = l << 96n;
        nextPrice = divUp(numerator * price, numerator + remaining * price);
      } else nextPrice = price + (remaining << 96n) / l;
      const stepIn = reaches ? toTarget : remaining;
      const stepOut = l === 0n ? 0n : zeroForOne ? amount1Delta(nextPrice, price, l, false) : amount0Delta(price, nextPrice, l, false);
      remaining -= stepIn;
      out += stepOut;
      price = nextPrice;
      if (!reaches) break;
    }
    if (next === MAX_TICK || next === MIN_TICK) break;
    const delta = net.get(next);
    if (delta !== undefined) l += zeroForOne ? -delta : delta;
  }
  return { amountIn: amount - remaining, amountOut: out, unfilled: remaining, endSqrtPriceX96: price };
}
