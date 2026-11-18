/**
 * R9-33: v3-math against anchors it doesn't compute itself. Uniswap's published MIN and MAX sqrt ratios; 1.0001^(t/2) at every tick bit,
 * computed here in 90-digit decimal fixed point; sells worked by hand from SqrtPriceMath's formulas; and the real KAIRO pool's state at
 * block 29,194,401, replayed offline, against the USDC that KairoSell.fork.t.sol measured from a real pool.swap at that block
 * (contracts-migrate/test/fixtures/g2-recovery.json and sell-floor.json).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_TICK, MIN_TICK, Q96, sellToken1, sqrtRatioAtTick } from "./v3-math.js";

const here = dirname(fileURLToPath(import.meta.url));
const json = (p: string) => JSON.parse(readFileSync(join(here, p), "utf8"));

// TickMath.sol: MIN_SQRT_RATIO and MAX_SQRT_RATIO, as Uniswap v3-core publishes them.
const MIN_SQRT_RATIO = 4295128739n;
const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;
const TWO_96 = 79228162514264337593543950336n;

test("Q96 and the tick range are Uniswap's", () => {
  assert.equal(Q96, TWO_96);
  assert.equal(MAX_TICK, 887272);
  assert.equal(MIN_TICK, -887272);
});

test("sqrtRatioAtTick at the ends of the range is Uniswap's MIN_SQRT_RATIO and MAX_SQRT_RATIO exactly, and one past either throws", () => {
  assert.equal(sqrtRatioAtTick(MIN_TICK), MIN_SQRT_RATIO);
  assert.equal(sqrtRatioAtTick(MAX_TICK), MAX_SQRT_RATIO);
  assert.equal(sqrtRatioAtTick(0), TWO_96);
  assert.throws(() => sqrtRatioAtTick(887273), /out of range/);
  assert.throws(() => sqrtRatioAtTick(-887273), /out of range/);
});

// 1.0001^(t/2) * 2^96, independently: sqrt(1.0001) by integer square root at 90 decimal digits, then square-and-multiply.
const SCALE = 10n ** 90n;
const isqrt = (n: bigint) => {
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) [x, y] = [y, (y + n / y) / 2n];
  return x;
};
const ROOT = isqrt((10_001n * SCALE * SCALE) / 10_000n);
const power = (e: number) => {
  let r = SCALE;
  let x = ROOT;
  for (; e > 0; e >>= 1) {
    if (e & 1) r = (r * x) / SCALE;
    x = (x * x) / SCALE;
  }
  return r;
};
/** floor(1.0001^(t/2) * 2^96), to far better than one unit. */
const exactFloor = (t: number) => (t >= 0 ? (power(t) << 96n) / SCALE : (SCALE << 96n) / power(-t));

test("1.0001^(t/2) at every tick bit, t = ±2^k for k = 0..19: rounded up to the unit, as TickMath rounds, through 2^17 either way", () => {
  // Precision stated: for every negative bit, and positive bits up to 2^17, the result is the exact value rounded up (floor + 1; the
  // exact value is irrational). At +2^18 and +2^19 the Q128 reciprocal TickMath takes loses low bits, so those are held to 2^-90 relative.
  let n = 0;
  for (let k = 0; k <= 19; k++) {
    for (const t of [2 ** k, -(2 ** k)]) {
      const exact = exactFloor(t);
      const got = sqrtRatioAtTick(t);
      if (t <= 2 ** 17) assert.equal(got, exact + 1n, `tick ${t}`);
      else assert.ok((got > exact ? got - exact : exact - got) <= exact >> 90n, `tick ${t}: ${got} vs ${exact}`);
      n++;
    }
  }
  assert.equal(n, 40);
});

test("ticks combining many bits match too: ±887,271, ±123,457, ±200", () => {
  for (const t of [-887_271, 123_457, -123_457, 200, -200]) assert.equal(sqrtRatioAtTick(t), exactFloor(t) + 1n, `tick ${t}`);
  // At the top of the range the Q128 reciprocal is of a number near 2^64, so TickMath is good to about 2^-65 there (measured 2.4e-20
  // relative at 887,271 and 2.9e-20 at MAX_TICK, whose exact value Uniswap publishes and the test above pins). Held to 2^-64.
  const exact = exactFloor(887_271);
  const got = sqrtRatioAtTick(887_271);
  assert.ok((got > exact ? got - exact : exact - got) <= exact >> 64n);
  assert.ok(got < MAX_SQRT_RATIO);
});

// Sells worked by hand. With L = 2^96 and the price at 2^96 (tick 0), SqrtPriceMath's formulas reduce to integers you can check on paper.
test("a sell inside one range, worked by hand: L = 2^96 at price 1, 1,000,000 in at a 0.3% fee", () => {
  const r = sellToken1(TWO_96, 0, 1, TWO_96, 3_000n, [], 1_000_000n);
  // amountRemainingLessFee = 1,000,000 * 997,000 / 1,000,000 = 997,000. Next price = P + 997,000 * 2^96 / L = 2^96 + 997,000.
  assert.equal(r.endSqrtPriceX96, TWO_96 + 997_000n);
  // token1 in = ceil(L * 997,000 / 2^96) = 997,000; the fee is the rest of the input: 3,000.
  assert.equal(r.amountIn, 1_000_000n);
  assert.equal(r.fee, 3_000n);
  assert.equal(r.unsold, 0n);
  // token0 out = floor(L * 2^96 * 997,000 / (2^96 + 997,000) / 2^96) = floor(997,000 * 2^96 / (2^96 + 997,000)) = 996,999.
  assert.equal(r.amountOut, 996_999n);
  assert.equal(r.ticksCrossed, 0);
  assert.ok(Number.isNaN(r.endTick), "no stop reached");
});

test("a sell that reaches an initialized tick and crosses it, worked by hand from SqrtPriceMath and SwapMath", () => {
  const fee = 10_000n;
  const P0 = TWO_96;
  const P1 = exactFloor(256) + 1n; // tick 256 = 2^8, anchored above
  assert.equal(sqrtRatioAtTick(256), P1);
  // Step 1, L = 2^96 up to tick 256: token1 needed = ceil(L * (P1 - P0) / 2^96) = P1 - P0; the fee on a step that reaches its target
  // is ceil(in * fee / (1e6 - fee)); out = floor(floor(L * 2^96 * (P1 - P0) / P1) / P0).
  const in1 = P1 - P0;
  const fee1 = (in1 * fee + (1_000_000n - fee) - 1n) / (1_000_000n - fee);
  const out1 = ((TWO_96 * TWO_96 * in1) / P1) / P0;
  // At tick 256, liquidityNet +2^96: L doubles. Step 2 doesn't reach the word's end (255 * 128 = 32,640).
  const L2 = 2n * TWO_96;
  const amount = in1 + fee1 + 10n ** 9n;
  const rest = amount - in1 - fee1;
  const less = (rest * (1_000_000n - fee)) / 1_000_000n;
  const P2 = P1 + (less * TWO_96) / L2;
  const in2 = (L2 * (P2 - P1) + TWO_96 - 1n) / TWO_96;
  const out2 = ((L2 * TWO_96 * (P2 - P1)) / P2) / P1;
  const r = sellToken1(P0, 0, 128, TWO_96, fee, [{ tick: 256, liquidityNet: TWO_96 }], amount);
  assert.equal(r.ticksCrossed, 1);
  assert.equal(r.endTick, 256);
  assert.equal(r.endSqrtPriceX96, P2);
  assert.equal(r.amountIn, amount);
  assert.equal(r.unsold, 0n);
  assert.equal(r.fee, fee1 + (rest - in2));
  assert.equal(r.amountOut, out1 + out2);
  // The same tick with liquidityNet -2^96/2 halves L instead: the second step's price moves twice as far as with +2^96 doubling it...
  const half = sellToken1(P0, 0, 128, TWO_96, fee, [{ tick: 256, liquidityNet: -(TWO_96 / 2n) }], amount);
  assert.equal(half.endSqrtPriceX96, P1 + (less * TWO_96) / (TWO_96 / 2n));
});

test("a sell that only just reaches a tick stops there with nothing left", () => {
  const P1 = sqrtRatioAtTick(256);
  const in1 = P1 - TWO_96;
  const r = sellToken1(TWO_96, 0, 128, TWO_96, 0n, [{ tick: 256, liquidityNet: -TWO_96 }], in1);
  assert.equal(r.unsold, 0n);
  assert.equal(r.endSqrtPriceX96, P1);
  assert.equal(r.endTick, 256);
  const less = sellToken1(TWO_96, 0, 128, TWO_96, 0n, [{ tick: 256, liquidityNet: -TWO_96 }], in1 - 1n);
  assert.ok(less.endSqrtPriceX96 < P1);
  assert.ok(Number.isNaN(less.endTick));
});

test("past all liquidity the sell stops at MAX_TICK and reports what it couldn't sell: L = 2^96 takes exactly MAX_SQRT_RATIO - 2^96", () => {
  const amount = 10n ** 60n;
  const r = sellToken1(TWO_96, 0, 200, TWO_96, 0n, [], amount);
  assert.equal(r.endTick, MAX_TICK);
  assert.equal(r.endSqrtPriceX96, MAX_SQRT_RATIO);
  assert.equal(r.amountIn, MAX_SQRT_RATIO - TWO_96, "each step takes L * dP / 2^96 = dP exactly, so the steps sum to the whole range");
  assert.equal(r.unsold, amount - (MAX_SQRT_RATIO - TWO_96));
  // Out: the constant-product integral, L * 2^96 * (1/P0 - 1/Pmax), less at most one unit per stop (one per bitmap word, 18 here).
  const ideal = TWO_96 - (TWO_96 * TWO_96) / MAX_SQRT_RATIO;
  assert.ok(r.amountOut <= ideal && r.amountOut >= ideal - 20n, `${r.amountOut} vs ${ideal}`);
});

test("with no liquidity at all nothing sells; with none below the first tick, the price jumps there for free and sells from it", () => {
  const none = sellToken1(TWO_96, 0, 200, 0n, 3_000n, [], 1_000n);
  assert.equal(none.unsold, 1_000n);
  assert.equal(none.amountOut, 0n);
  assert.equal(none.endTick, MAX_TICK);
  const P1 = sqrtRatioAtTick(256);
  const jump = sellToken1(TWO_96, 0, 128, 0n, 3_000n, [{ tick: 256, liquidityNet: TWO_96 }], 1_000_000n);
  assert.equal(jump.endSqrtPriceX96, P1 + 997_000n);
  assert.equal(jump.fee, 3_000n);
  assert.equal(jump.amountOut, (((TWO_96 * TWO_96 * 997_000n) / (P1 + 997_000n)) / P1));
});

test("the bitmap word's last tick is a stop that floors separately: crossing tick 255 (spacing 1) costs exactly what reaching it costs plus the rest", () => {
  // At spacing 1 word 0 ends at tick 255. Reaching it takes ceil(L * (P255 - P0) / 2^96) = P255 - P0 exactly at L = 2^96, fee 0.
  const P255 = sqrtRatioAtTick(255);
  const r = sellToken1(TWO_96, 0, 1, TWO_96, 0n, [], P255 - TWO_96 + 1_000n);
  assert.equal(r.endTick, 255);
  assert.equal(r.endSqrtPriceX96, P255 + 1_000n);
  assert.equal(r.amountOut, ((TWO_96 * TWO_96 * (P255 - TWO_96)) / P255) / TWO_96 + ((TWO_96 * TWO_96 * 1_000n) / (P255 + 1_000n)) / P255);
});

const pool = json("test-support/kairo-pool-29194401.json");
const sell = (amount: bigint) => sellToken1(BigInt(pool.sqrtPriceX96), pool.tick, pool.tickSpacing, BigInt(pool.liquidity), BigInt(pool.feePips), pool.initialized.map((t: { tick: number; liquidityNet: string }) => ({ tick: t.tick, liquidityNet: BigInt(t.liquidityNet) })), amount);

test("the real KAIRO pool at block 29,194,401: every sell the fork test measured from a real pool.swap, to the raw unit", () => {
  assert.equal(pool.blockNumber, 29_194_401);
  const g2 = json("../../../contracts-migrate/test/fixtures/g2-recovery.json");
  const floor = json("../../../contracts-migrate/test/fixtures/sell-floor.json");
  assert.equal(g2.block, pool.blockNumber);
  assert.equal(floor.block, pool.blockNumber);
  const cases: Array<[string, string]> = [...g2.sells.map((s: string, i: number) => [s, g2.expectedUsdcOut[i]]), ...floor.amounts.map((s: string, i: number) => [s, floor.expectedUsdcOut[i]])];
  assert.equal(cases.length, 8);
  for (const [amount, usdc] of cases) {
    const r = sell(BigInt(amount));
    assert.equal(r.amountOut, BigInt(usdc), `sell ${amount}`);
    assert.equal(r.unsold, 0n, "the pool took the whole sell");
    assert.equal(r.amountIn, BigInt(amount));
  }
});

// The bitmap-word stops, and each step's rounding, with L = 10^18 (< 2^96 and not a multiple of it) so that every rounding shows.
const L18 = 10n ** 18n;
const up = (from: bigint, tick: number, L = L18) => (L * (sqrtRatioAtTick(tick) - from) + TWO_96 - 1n) / TWO_96;

test("from inside word 1 (tick 300, spacing 1), the stop is word 1's last tick, 511", () => {
  const P = sqrtRatioAtTick(300);
  const r = sellToken1(P, 300, 1, L18, 0n, [], up(P, 511) + 10n ** 9n);
  assert.equal(r.endTick, 511);
  assert.equal(r.unsold, 0n);
});

test("from a negative tick (-300, word -2), the first stop is word -2's last tick, -257", () => {
  const P = sqrtRatioAtTick(-300);
  const r = sellToken1(P, -300, 1, L18, 0n, [], up(P, -257) + 10n ** 9n);
  assert.equal(r.endTick, -257);
});

test("sitting on a word's last tick (255) with the price inside it, the next stop is the next word's, and the price only rises", () => {
  const P = sqrtRatioAtTick(255) + 10n ** 22n;
  const r = sellToken1(P, 255, 1, L18, 0n, [], 10n ** 6n);
  assert.ok(Number.isNaN(r.endTick));
  assert.equal(r.endSqrtPriceX96, P + (10n ** 6n << 96n) / L18);
});

test("exactly the input to reach a stop, rounded up: it reaches it with nothing left and no fee taken from a remainder", () => {
  const amount = up(TWO_96, 255);
  const r = sellToken1(TWO_96, 0, 1, L18, 0n, [], amount);
  assert.equal(r.endTick, 255);
  assert.equal(r.endSqrtPriceX96, sqrtRatioAtTick(255));
  assert.equal(r.fee, 0n);
  assert.equal(r.unsold, 0n);
});

test("a partial step's input is rounded up, and the fee is the rest: worked from SqrtPriceMath at L = 10^18, 10^15 in, 1%", () => {
  const amount = 10n ** 15n;
  const less = (amount * 990_000n) / 1_000_000n;
  const next = TWO_96 + (less << 96n) / L18;
  const stepIn = (L18 * (next - TWO_96) + TWO_96 - 1n) / TWO_96;
  const r = sellToken1(TWO_96, 0, 1, L18, 10_000n, [], amount);
  assert.equal(r.endSqrtPriceX96, next);
  assert.equal(r.fee, amount - stepIn);
  assert.equal(r.amountOut, ((L18 << 96n) * (next - TWO_96)) / next / TWO_96);
});

test("one liquidity unit still moves the price and still pays: L = 1", () => {
  const r = sellToken1(TWO_96, 0, 10_000, 1n, 0n, [], 10n);
  assert.equal(r.endSqrtPriceX96, 11n * TWO_96, "P + 10 * 2^96 / 1, nothing to reach before MAX_TICK");
  // At MIN_TICK one unit of input reaches tick -10,000 (word -1's last at spacing 10,000), and pays floor(floor(2^96 * dP / T) / Pmin).
  const T = sqrtRatioAtTick(-10_000);
  const low = sellToken1(MIN_SQRT_RATIO, MIN_TICK, 10_000, 1n, 0n, [], 1n);
  assert.equal(low.endTick, -10_000);
  assert.equal(low.amountOut, ((1n << 96n) * (T - MIN_SQRT_RATIO)) / T / MIN_SQRT_RATIO);
  assert.ok(low.amountOut > 0n);
});
