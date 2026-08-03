/**
 * Quick-create pool helpers (the money path: the USER signs, we never hold keys).
 *
 * Creates + initializes a Uniswap v3 pool for a token pair in ONE transaction via
 * the NonfungiblePositionManager periphery helper
 * `createAndInitializePoolIfNecessary`, which deploys the pool AND sets its
 * starting price. Everything here is pure (ABI + bigint math + sorting); the React
 * flow lives in components/terminal/CreatePoolCard.tsx.
 *
 * All math is bigint-exact. The only float is the display-grade implied-price
 * readback shown for confirmation, which never feeds the on-chain args.
 */

import { parseAbi, type Address } from "viem";

/** Canonical NonfungiblePositionManager on Robinhood (same for every v3 pool). */
export const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
/** Canonical Uniswap v3 factory on Robinhood. */
export const V3_FACTORY = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa" as Address;
export const ZERO = "0x0000000000000000000000000000000000000000" as Address;

/**
 * NPM one-call create+initialize. Deploys the pool if it doesn't exist and seeds
 * slot0 with `sqrtPriceX96`. token0 MUST be the lower address, token1 the higher —
 * passing them unsorted reverts (the pool's constructor asserts token0 < token1).
 */
export const CREATE_POOL_ABI = parseAbi([
  "function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)",
]);

/**
 * Factory reads: resolve an existing pool for a triple, and check whether a fee
 * tier is even registered. `feeAmountTickSpacing` returns 0 for an unenabled tier,
 * and `createPool` reverts on such a tier — so we read it to disable those buttons
 * rather than let the user hit a mystery revert.
 */
export const FACTORY_ABI = parseAbi([
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
  "function feeAmountTickSpacing(uint24 fee) view returns (int24)",
]);

/**
 * Pool slot0 — used only to tell a real (priced) pool from one that was created
 * but never initialized (sqrtPriceX96 == 0). getPool returns non-zero for both.
 */
export const POOL_SLOT0_ABI = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

/** The four standard v3 fee tiers. Default is 1% — the tier every PotatoPad pool uses. */
export const FEE_TIERS: { fee: number; label: string }[] = [
  { fee: 100, label: "0.01%" },
  { fee: 500, label: "0.05%" },
  { fee: 3000, label: "0.3%" },
  { fee: 10_000, label: "1%" },
];

/** Uniswap TickMath bounds. initialize requires MIN <= sqrtPriceX96 < MAX. */
export const MIN_SQRT_RATIO = 4295128739n;
export const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;

const Q192 = 1n << 192n;

/** True for a well-formed 20-byte hex address (checksum-agnostic). */
export function isAddr(s: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(s.trim());
}

/** True when two addresses are the same (case-insensitive). */
export function sameAddr(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Sort two addresses into Uniswap's (token0 = lower, token1 = higher) order.
 * `aIsToken0` records whether the FIRST argument (token A) landed as token0, so
 * the price (given as tokenB-per-tokenA) can be oriented to token1/token0.
 */
export function sortTokens(
  a: Address,
  b: Address,
): { token0: Address; token1: Address; aIsToken0: boolean } {
  const aIsToken0 = BigInt(a) < BigInt(b);
  return aIsToken0
    ? { token0: a, token1: b, aIsToken0: true }
    : { token0: b, token1: a, aIsToken0: false };
}

/**
 * Parse a plain-or-scientific decimal string into an exact rational num/den.
 * Accepts "123.45", "0.0000000123", "1e-9", "5e6". Returns null for empty,
 * malformed, or zero input (a zero/undefined price can't seed a pool).
 */
export function parsePriceToRatio(input: string): { num: bigint; den: bigint } | null {
  const s = input.trim().toLowerCase();
  if (s === "" || s === "." || !/^\d*\.?\d*(e[+-]?\d+)?$/.test(s)) return null;
  const [mant, expPart] = s.split("e");
  const exp = expPart ? parseInt(expPart, 10) : 0;
  const [intP, fracP = ""] = mant.split(".");
  const digits = intP + fracP;
  if (!/\d/.test(digits)) return null;
  let num = BigInt(digits);
  if (num === 0n) return null;
  // value = digits * 10^(exp - fracP.length)
  const netExp = exp - fracP.length;
  let den = 1n;
  if (netExp >= 0) num *= 10n ** BigInt(netExp);
  else den = 10n ** BigInt(-netExp);
  return { num, den };
}

/** bigint integer square root (floor), via Newton's method. */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("isqrt of negative");
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) >> 1n;
  while (y < x) {
    x = y;
    y = (x + n / x) >> 1n;
  }
  return x;
}

export type SqrtResult = { sqrtPriceX96: bigint; clamped: "low" | "high" | null };

/**
 * Derive sqrtPriceX96 for a new pool from a human price and the sorted token
 * order. Fully bigint — no Number overflow at extreme decimals.
 *
 * price (token1/token0) in RAW units = humanPrice(token1/token0) * 10^(dec1-dec0),
 * and sqrtPriceX96 = floor(sqrt(priceRaw) * 2^96) = isqrt(priceRaw_num * 2^192 / priceRaw_den).
 *
 * `priceBperA` is tokenB-per-tokenA as a rational; `aIsToken0` flips it to
 * token1/token0. Clamped into [MIN_SQRT_RATIO, MAX_SQRT_RATIO) so initialize can't
 * revert on an out-of-range seed.
 */
export function computeSqrtPriceX96(params: {
  priceBperA: { num: bigint; den: bigint };
  aIsToken0: boolean;
  dec0: number;
  dec1: number;
}): SqrtResult {
  const { priceBperA, aIsToken0, dec0, dec1 } = params;
  // token1 per token0 (human), as a rational.
  let n10 = aIsToken0 ? priceBperA.num : priceBperA.den;
  let d10 = aIsToken0 ? priceBperA.den : priceBperA.num;
  // raw price = human * 10^(dec1 - dec0)
  const d = dec1 - dec0;
  if (d >= 0) n10 *= 10n ** BigInt(d);
  else d10 *= 10n ** BigInt(-d);
  // sqrtPriceX96 = floor(sqrt(n10/d10) * 2^96) = isqrt(n10 * 2^192 / d10)
  const inner = (n10 * Q192) / d10;
  let s = isqrt(inner);
  let clamped: "low" | "high" | null = null;
  if (s < MIN_SQRT_RATIO) {
    s = MIN_SQRT_RATIO;
    clamped = "low";
  } else if (s >= MAX_SQRT_RATIO) {
    s = MAX_SQRT_RATIO - 1n; // initialize requires strictly < MAX
    clamped = "high";
  }
  return { sqrtPriceX96: s, clamped };
}

/**
 * Read the implied prices back out of the final sqrtPriceX96 (round-trip), for the
 * confirmation line. Display-grade Number math — never used for on-chain args.
 * Returns both directions so a misplaced zero is caught by the readable side.
 */
export function impliedPrices(
  sqrtPriceX96: bigint,
  aIsToken0: boolean,
  dec0: number,
  dec1: number,
): { bPerA: number; aPerB: number } {
  const r = Number(sqrtPriceX96) / 2 ** 96;
  const priceRaw = r * r; // raw token1/token0
  const human10 = priceRaw * 10 ** (dec0 - dec1); // human token1/token0
  const bPerA = aIsToken0 ? human10 : human10 === 0 ? Infinity : 1 / human10;
  const aPerB = bPerA === 0 ? Infinity : 1 / bPerA;
  return { bPerA, aPerB };
}

/** Compact, non-scientific-where-sensible number formatting for the price readback. */
export function fmtNum(n: number): string {
  if (!isFinite(n)) return "∞";
  if (n === 0) return "0";
  const a = Math.abs(n);
  if (a >= 1e15 || a < 1e-6) return n.toExponential(4);
  if (a >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 6 });
  // sub-1: keep ~6 significant figures without a trailing-zero tail.
  return Number(n.toPrecision(6)).toString();
}
