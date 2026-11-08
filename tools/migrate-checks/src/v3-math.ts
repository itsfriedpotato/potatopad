/**
 * Uniswap V3 swap math in BigInt, for one direction only: exact-in of token1, price rising (zeroForOne = false). That
 * is a KAIRO sell in the KAIRO pool, where USDC is token0. Same rounding as TickMath, SqrtPriceMath and SwapMath, so
 * the result can be held to the raw unit against a real pool.swap on a fork.
 */
export const Q96 = 1n << 96n;
export const MAX_TICK = 887272;
export const MIN_TICK = -MAX_TICK;
const MAX_UINT256 = (1n << 256n) - 1n;
const FEE_DENOMINATOR = 1_000_000n;

/** TickMath.getSqrtRatioAtTick. */
export function sqrtRatioAtTick(tick: number): bigint {
  const absTick = BigInt(Math.abs(tick));
  if (absTick > BigInt(MAX_TICK)) throw new Error(`tick ${tick} out of range`);
  const factors: Array<[bigint, bigint]> = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  let ratio = absTick & 0x1n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n;
  for (const [bit, factor] of factors) if (absTick & bit) ratio = (ratio * factor) >> 128n;
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

const divUp = (a: bigint, b: bigint) => a / b + (a % b === 0n ? 0n : 1n);

/** SqrtPriceMath.getAmount1Delta(lower, upper, L, roundUp). */
function amount1Delta(lower: bigint, upper: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const n = liquidity * (upper - lower);
  return roundUp ? divUp(n, Q96) : n / Q96;
}

/** SqrtPriceMath.getAmount0Delta(lower, upper, L, roundUp). */
function amount0Delta(lower: bigint, upper: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const n = (liquidity << 96n) * (upper - lower);
  return roundUp ? divUp(divUp(n, upper), lower) : n / upper / lower;
}

export interface SellResult {
  /** token1 consumed from the seller, swap fee included. */
  amountIn: bigint;
  /** token0 paid to the seller. */
  amountOut: bigint;
  /** The part of amountIn taken as the LP fee. */
  fee: bigint;
  /** token1 the seller asked to sell that the pool's liquidity could not take. */
  unsold: bigint;
  endTick: number;
  endSqrtPriceX96: bigint;
  ticksCrossed: number;
}

/**
 * Exact-in sell of token1 across initialized ticks.
 *
 * The pool also stops at the last tick of every bitmap word, initialized or not (TickBitmap.nextInitializedTickWithinOneWord),
 * and each stop floors the output separately, so those stops are modelled too. Without them the result drifts from a
 * real swap by a raw unit (measured against a fork, d = 100%).
 *
 * @param ticks every initialized tick above the current one, ascending, with its liquidityNet
 */
export function sellToken1(
  sqrtPriceX96: bigint,
  currentTick: number,
  tickSpacing: number,
  liquidity: bigint,
  feePips: bigint,
  ticks: ReadonlyArray<{ tick: number; liquidityNet: bigint }>,
  amount: bigint,
): SellResult {
  const net = new Map(ticks.map((t) => [t.tick, t.liquidityNet]));
  const stops = new Set(ticks.map((t) => t.tick));
  for (let word = Math.floor(currentTick / tickSpacing) >> 8; ; word++) {
    const end = (word * 256 + 255) * tickSpacing;
    if (end >= MAX_TICK) break;
    if (end > currentTick) stops.add(end);
  }
  stops.add(MAX_TICK);

  let price = sqrtPriceX96;
  let L = liquidity;
  let remaining = amount;
  let out = 0n;
  let fees = 0n;
  let crossed = 0;
  let endTick = NaN;
  for (const next of [...stops].sort((a, b) => a - b)) {
    if (remaining === 0n) break;
    const target = sqrtRatioAtTick(next);
    const lessFee = (remaining * (FEE_DENOMINATOR - feePips)) / FEE_DENOMINATOR;
    const toTarget = amount1Delta(price, target, L, true);
    const reaches = lessFee >= toTarget;
    const nextPrice = reaches ? target : L === 0n ? price : price + (lessFee << 96n) / L;
    const stepIn = reaches ? toTarget : amount1Delta(price, nextPrice, L, true);
    const stepOut = L === 0n ? 0n : amount0Delta(price, nextPrice, L, false);
    const stepFee = reaches ? divUp(stepIn * feePips, FEE_DENOMINATOR - feePips) : remaining - stepIn;
    remaining -= stepIn + stepFee;
    out += stepOut;
    fees += stepFee;
    price = nextPrice;
    if (!reaches) break;
    endTick = next;
    if (next === MAX_TICK) break;
    const delta = net.get(next);
    if (delta !== undefined) {
      L += delta;
      crossed++;
    }
  }
  return { amountIn: amount - remaining, amountOut: out, fee: fees, unsold: remaining, endTick, endSqrtPriceX96: price, ticksCrossed: crossed };
}
