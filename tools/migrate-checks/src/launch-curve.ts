/**
 * The new token's curve before it exists, so a launch's minTokensOut can be judged before anything is signed. Portal 9 opens every
 * launch at a fixed start from the launch's own price, so with a $1 quote the opening buy's output is known exactly at any block. The
 * simulation holds this to the raw unit against the real pool.
 *
 * At the pinned Portal 9 (da459cd1):
 *  - start and bond ticks: src/libraries/ArgusV6LaunchMath.sol:116-131, _tickOf:156-167, spacing:169-180
 *  - the whole supply in one range from the start tick: seedRange, :135-152
 *  - the seed is fully exempt, and the opening buy is taxed and surcharge-exempt: src/ArgusV6Portal.sol:506-522, src/ArgusV6TaxHook.sol:564-580
 *  - the LP fee is 0 on every swap, and the buy tax comes out of the input first: src/ArgusV6TaxHook.sol:274-292
 */
import { getAddress, type Address } from "viem";
import { MAX_TICK, MIN_TICK, Q96, sqrtRatioAtTick } from "./v3-math.js";
import { exactInputNoFee, taxOnGross, type V4Pool } from "./v4-math.js";

const TICK_SPACING = 200;
const TOKEN_SUPPLY = 10n ** 27n;
const START_MCAP_USD = 2_500n * 10n ** 18n;
const BOND_MCAP_USD = 45_000n * 10n ** 18n;
const Q128 = 1n << 128n;

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** TickMath.getTickAtSqrtPrice: the greatest tick whose ratio is at or below this price. */
export function tickAtSqrtRatio(sqrtPriceX96: bigint): number {
  let lo = MIN_TICK;
  let hi = MAX_TICK;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (sqrtRatioAtTick(mid) <= sqrtPriceX96) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function tickOf(mcap: bigint, price: bigint, dec: number, up: boolean): number {
  const n = mcap * 10n ** BigInt(dec) * Q128;
  const d = TOKEN_SUPPLY * price;
  const ratioX128 = up ? (n + d - 1n) / d : n / d;
  let root = isqrt(ratioX128);
  if (up && root * root < ratioX128) root++;
  return tickAtSqrtRatio(root << 32n);
}
const floorSpacing = (t: number) => Math.floor(t / TICK_SPACING) * TICK_SPACING;
const ceilSpacing = (t: number) => Math.ceil(t / TICK_SPACING) * TICK_SPACING;

export interface LaunchPool {
  quoteIsCurrency0: boolean;
  tickStart: number;
  tickBond: number;
  pool: V4Pool;
}

/** ArgusV6LaunchMath.anchorTicks and seedRange, at a price of `priceUsd` (1e18 per whole quote). */
export function openLaunchPool(token: Address, quote: Address, priceUsd: bigint, decimals: number): LaunchPool {
  const quoteIsCurrency0 = BigInt(getAddress(quote)) < BigInt(getAddress(token));
  const up = tickOf(START_MCAP_USD, priceUsd, decimals, true);
  const down = tickOf(BOND_MCAP_USD, priceUsd, decimals, false);
  const tickStart = quoteIsCurrency0 ? floorSpacing(-(up + 1)) : ceilSpacing(up + 1);
  const tickBond = quoteIsCurrency0 ? ceilSpacing(-down) : floorSpacing(down);
  const sqrtStart = sqrtRatioAtTick(tickStart);
  const minUsable = Math.trunc(MIN_TICK / TICK_SPACING) * TICK_SPACING;
  const maxUsable = Math.trunc(MAX_TICK / TICK_SPACING) * TICK_SPACING;
  if (quoteIsCurrency0) {
    const lower = sqrtRatioAtTick(minUsable);
    const liquidity = (TOKEN_SUPPLY * Q96) / (sqrtStart - lower);
    // The price sits on the range's upper edge, so nothing is active until the first swap crosses it.
    return { quoteIsCurrency0, tickStart, tickBond, pool: { sqrtPriceX96: sqrtStart, tick: tickStart, tickSpacing: TICK_SPACING, liquidity: 0n, ticks: [{ tick: minUsable, liquidityNet: liquidity }, { tick: tickStart, liquidityNet: -liquidity }] } };
  }
  const upper = sqrtRatioAtTick(maxUsable);
  const intermediate = (sqrtStart * upper) / Q96;
  const liquidity = (TOKEN_SUPPLY * intermediate) / (upper - sqrtStart);
  return { quoteIsCurrency0, tickStart, tickBond, pool: { sqrtPriceX96: sqrtStart, tick: tickStart, tickSpacing: TICK_SPACING, liquidity, ticks: [{ tick: tickStart, liquidityNet: liquidity }, { tick: maxUsable, liquidityNet: -liquidity }] } };
}

export interface OpeningCurve extends LaunchPool {
  seedTokens: bigint;
  tax: bigint;
  netIn: bigint;
  tokensOut: bigint;
  unfilled: bigint;
}

/** The seed buy, then the opening buy against what the seed left: Portal 9's steps 11 and 12. */
export function openingBuyCurve(a: { token: Address; quote: Address; priceUsd: bigint; decimals: number; seed: bigint; openingBuy: bigint; buyTaxBps: number }): OpeningCurve {
  const opened = openLaunchPool(a.token, a.quote, a.priceUsd, a.decimals);
  const { pool, quoteIsCurrency0: zeroForOne } = opened;
  const seeded = exactInputNoFee(pool, zeroForOne, a.seed);
  const tick = tickAtSqrtRatio(seeded.endSqrtPriceX96);
  const active = pool.ticks.reduce((l, t) => l + (zeroForOne ? (t.tick >= tick + 1 ? -t.liquidityNet : 0n) : t.tick <= tick ? t.liquidityNet : 0n), 0n);
  const after: V4Pool = { ...pool, sqrtPriceX96: seeded.endSqrtPriceX96, tick, liquidity: active };
  const tax = taxOnGross(a.openingBuy, a.buyTaxBps);
  const netIn = a.openingBuy - tax;
  const bought = exactInputNoFee(after, zeroForOne, netIn);
  return { ...opened, seedTokens: seeded.amountOut, tax, netIn, tokensOut: bought.amountOut, unfilled: bought.unfilled + seeded.unfilled };
}
