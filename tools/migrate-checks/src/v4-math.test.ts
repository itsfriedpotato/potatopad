import assert from "node:assert/strict";
import { test } from "node:test";
import { openingBuyCurve } from "./launch-curve.js";
import { sqrtRatioAtTick } from "./v3-math.js";
import { exactInputNoFee, surchargeOnGross, taxOnGross, type V4Pool } from "./v4-math.js";

const pool: V4Pool = { sqrtPriceX96: 2n ** 96n, tick: 0, tickSpacing: 200, liquidity: 10n ** 24n, ticks: [{ tick: -6000, liquidityNet: -(10n ** 24n) }, { tick: 6000, liquidityNet: -(10n ** 24n) }] };

test("the tax is the hook's: ceil(gross * bps / 10,000), and a 1-unit gross can't pay it", () => {
  assert.equal(taxOnGross(10_000n, 100), 100n);
  assert.equal(taxOnGross(10_001n, 100), 101n);
  assert.equal(taxOnGross(1n, 100), 1n);
});

test("the surcharge floors and is capped so tax plus surcharge stay at or under 9,900 bps", () => {
  assert.equal(surchargeOnGross(10_001n, 100, 100), 100n);
  assert.equal(surchargeOnGross(10_000n, 9_900, 100), 9_800n);
});

test("a swap that fits takes everything, and both directions pay less than the input at parity because price moves against it", () => {
  for (const zeroForOne of [true, false]) {
    const r = exactInputNoFee(pool, zeroForOne, 10n ** 18n);
    assert.equal(r.unfilled, 0n);
    assert.equal(r.amountIn, 10n ** 18n);
    assert.ok(r.amountOut < 10n ** 18n && r.amountOut > (10n ** 18n * 999n) / 1000n);
  }
});

test("past the last liquidity it reports what it couldn't take, which R-7 would see as a revert", () => {
  const r = exactInputNoFee(pool, false, 10n ** 30n);
  assert.ok(r.unfilled > 0n);
});

// R9-33: anchors these functions don't compute themselves.
const TWO_96 = 79228162514264337593543950336n;
const MIN_SQRT_RATIO = 4295128739n;
const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;
/** L = 2^96 at price 2^96 (tick 0): SqrtPriceMath's formulas reduce to integers you can check on paper. */
const unit = (ticks: V4Pool["ticks"] = [], liquidity = TWO_96): V4Pool => ({ sqrtPriceX96: TWO_96, tick: 0, tickSpacing: 128, liquidity, ticks });

test("the hook's tax worked by hand: ceil(gross * bps * 100 / 1e6)", () => {
  assert.equal(taxOnGross(9_999n, 100), 100n, "99.99 rounds up");
  assert.equal(taxOnGross(0n, 100), 0n);
  assert.equal(taxOnGross(12_345n, 250), 309n, "308.625 rounds up");
  assert.equal(taxOnGross(20_000n, 0), 0n);
  assert.equal(taxOnGross(25_304_101_548n, 100), 253_041_016n, "253,041,015.48 rounds up");
  assert.equal(taxOnGross(19_894_138_495n, 100), 198_941_385n, "the rehearsal's dev buy: 198,941,384.95 rounds up");
});

test("the surcharge worked by hand: floor(gross * bps / 10,000), and the cap starts only above 9,900 bps together", () => {
  assert.equal(surchargeOnGross(9_999n, 100, 100), 99n, "99.99 floors");
  assert.equal(surchargeOnGross(10_000n, 9_799, 100), 9_799n);
  assert.equal(surchargeOnGross(10_000n, 9_800, 100), 9_800n, "9,900 together: not capped");
  assert.equal(surchargeOnGross(10_000n, 9_801, 100), 9_800n, "9,901 together: capped to 9,900 - 100");
  assert.equal(surchargeOnGross(10_000n, 9_900, 0), 9_900n);
  assert.equal(surchargeOnGross(10_000n, 0, 100), 0n);
});

test("one step each way, worked by hand at L = 2^96, price 1, 1,000,000 in", () => {
  // oneForZero: next price = P + 1e6 * 2^96 / L = 2^96 + 1e6; out0 = floor(2^96 * 1e6 / (2^96 + 1e6)) = 999,999.
  const up = exactInputNoFee(unit(), false, 1_000_000n);
  assert.equal(up.endSqrtPriceX96, TWO_96 + 1_000_000n);
  assert.equal(up.amountOut, 999_999n);
  assert.equal(up.amountIn, 1_000_000n);
  assert.equal(up.unfilled, 0n);
  // zeroForOne: next price = ceil(L*2^96*P / (L*2^96 + a*P)) = ceil(2^192 / (2^96 + a)) = 2^96 - a + 1 (a^2 < 2^96 + a); out1 = a - 1.
  const down = exactInputNoFee(unit(), true, 1_000_000n);
  assert.equal(down.endSqrtPriceX96, TWO_96 - 1_000_000n + 1n);
  assert.equal(down.amountOut, 999_999n);
  assert.equal(down.amountIn, 1_000_000n);
});

test("to the ends of the range: L = 2^96 takes exactly MAX_SQRT_RATIO - 2^96 going up, and pays exactly 2^96 - MIN_SQRT_RATIO going down", () => {
  const big = 10n ** 70n;
  const up = exactInputNoFee(unit(), false, big);
  assert.equal(up.endSqrtPriceX96, MAX_SQRT_RATIO);
  assert.equal(up.amountIn, MAX_SQRT_RATIO - TWO_96, "each step takes ceil(L * dP / 2^96) = dP");
  assert.equal(up.unfilled, big - (MAX_SQRT_RATIO - TWO_96));
  const down = exactInputNoFee(unit(), true, big);
  assert.equal(down.endSqrtPriceX96, MIN_SQRT_RATIO);
  assert.equal(down.amountOut, TWO_96 - MIN_SQRT_RATIO, "each step pays floor(L * dP / 2^96) = dP");
  // In: the integral L * 2^96 * (1/Pmin - 1/P0), plus at most two units of rounding up per stop (one stop per bitmap word, 55 here).
  const ideal = (TWO_96 * TWO_96) / MIN_SQRT_RATIO - TWO_96;
  assert.ok(down.amountIn >= ideal && down.amountIn <= ideal + 120n, `${down.amountIn} vs ${ideal}`);
  assert.equal(down.unfilled, big - down.amountIn);
});

test("crossing a tick, worked by hand both ways: liquidityNet is added going up and subtracted going down", () => {
  const P = sqrtRatioAtTick(256);
  const Pd = sqrtRatioAtTick(-256);
  // Up: L = 2^96 to tick 256 takes P - 2^96 and pays floor(floor(2^192 * (P - 2^96) / P) / 2^96); liquidityNet +2^96 doubles L.
  const extra = 10n ** 12n;
  const up = exactInputNoFee(unit([{ tick: 256, liquidityNet: TWO_96 }]), false, P - TWO_96 + extra);
  const P2 = P + (extra * TWO_96) / (2n * TWO_96);
  assert.equal(up.endSqrtPriceX96, P2);
  assert.equal(up.amountOut, (TWO_96 * TWO_96 * (P - TWO_96)) / P / TWO_96 + (2n * TWO_96 * TWO_96 * (P2 - P)) / P2 / P);
  assert.equal(up.unfilled, 0n);
  // Down from L = 2*2^96: tick -256's liquidityNet +2^96 is subtracted, leaving 2^96. Step 1 pays 2 * (2^96 - Pd).
  const L = 2n * TWO_96;
  const in1 = ((((L << 96n) * (TWO_96 - Pd) + TWO_96 - 1n) / TWO_96) + Pd - 1n) / Pd;
  const down = exactInputNoFee({ ...unit([{ tick: -256, liquidityNet: TWO_96 }], L) }, true, in1 + extra);
  const n = TWO_96 << 96n;
  const Pn = (n * Pd + (n + extra * Pd) - 1n) / (n + extra * Pd);
  assert.equal(down.endSqrtPriceX96, Pn);
  assert.equal(down.amountOut, 2n * (TWO_96 - Pd) + (Pd - Pn));
  assert.equal(down.amountIn, in1 + extra);
});

test("no liquidity: nothing fills, and the whole input is reported unfilled", () => {
  for (const zeroForOne of [true, false]) {
    const r = exactInputNoFee(unit([], 0n), zeroForOne, 1_000n);
    assert.equal(r.unfilled, 1_000n);
    assert.equal(r.amountOut, 0n);
  }
});

test("the rehearsal's measured dev buy: 19,894.138495 USDC buys 886,127,214.57 new tokens on Portal 9's opening curve, in either orientation", () => {
  // rehearse:live asserts on the fork that the Safe received exactly openingBuyCurve's tokensOut (scripts/rehearse-live.ts:488) and
  // Review 9 prints that measurement as 886,127,214.57 for this buy: price $1 (check-launch's PRICE_NOT_ONE), seed 0.01 USDC, 1% tax.
  // The raw figure isn't recorded in the repo, so this is anchored at the 0.01-token precision Review 9 prints.
  const USDC = "0x3600000000000000000000000000000000000000" as const;
  for (const token of ["0x9000000000000000000000000000000000000000", "0x1000000000000000000000000000000000000000"] as const) {
    const c = openingBuyCurve({ token, quote: USDC, priceUsd: 10n ** 18n, decimals: 6, seed: 10_000n, openingBuy: 19_894_138_495n, buyTaxBps: 100 });
    assert.equal(c.tax, 198_941_385n);
    assert.equal(c.unfilled, 0n);
    assert.equal((c.tokensOut + 5n * 10n ** 15n) / 10n ** 16n, 88_612_721_457n, `${token}: ${c.tokensOut}`);
  }
});

// The bitmap-word stops and the rounding direction of each step. The reference below is SqrtPriceMath and SwapMath written out (LP fee
// 0), and each test lists its stops by hand from TickBitmap.nextInitializedTickWithinOneWord: going up, the last tick of every word
// ((w * 256 + 255) * spacing) above the current tick; going down, the first tick of every word (w * 256 * spacing) at or below it.
// L = 10^18 (< 2^96, not a multiple of it), so every rounding shows.
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
function reference(P0: bigint, L0: bigint, zeroForOne: boolean, amount: bigint, stops: Array<{ tick: number; net?: bigint }>) {
  let P = P0;
  let L = L0;
  let rem = amount;
  let out = 0n;
  for (const s of stops) {
    if (rem === 0n) break;
    const T = sqrtRatioAtTick(s.tick);
    const need = zeroForOne ? ceilDiv(ceilDiv((L << 96n) * (P - T), P), T) : ceilDiv(L * (T - P), TWO_96);
    const reached = rem >= need;
    const next = reached ? T : L === 0n ? P : zeroForOne ? ceilDiv((L << 96n) * P, (L << 96n) + rem * P) : P + (rem << 96n) / L;
    out += L === 0n ? 0n : zeroForOne ? (L * (P - next)) / TWO_96 : ((L << 96n) * (next - P)) / next / P;
    rem -= reached ? need : rem;
    P = next;
    if (!reached) break;
    L += zeroForOne ? -(s.net ?? 0n) : s.net ?? 0n;
  }
  return { amountIn: amount - rem, amountOut: out, unfilled: rem, endSqrtPriceX96: P };
}
const L18 = 10n ** 18n;
const at = (tick: number, spacing: number, sqrtPriceX96 = sqrtRatioAtTick(tick), liquidity = L18, ticks: V4Pool["ticks"] = []): V4Pool => ({ sqrtPriceX96, tick, tickSpacing: spacing, liquidity, ticks });
const needUp = (P: bigint, tick: number, L = L18) => ceilDiv(L * (sqrtRatioAtTick(tick) - P), TWO_96);

test("going up, word 0's last tick (255 at spacing 1) is a stop, and one unit past it still fills", () => {
  const amount = needUp(TWO_96, 255) + 1n;
  assert.deepEqual(exactInputNoFee(at(0, 1), false, amount), reference(TWO_96, L18, false, amount, [{ tick: 255 }, { tick: 511 }]));
  const more = needUp(TWO_96, 255) + 10n ** 12n;
  assert.deepEqual(exactInputNoFee(at(0, 1), false, more), reference(TWO_96, L18, false, more, [{ tick: 255 }, { tick: 511 }]));
  assert.equal(exactInputNoFee(at(0, 1), false, amount).unfilled, 0n);
});

test("going up from inside word 1 at spacing 2 (tick 600, compressed 300): the first stop is 511 * 2 = 1,022", () => {
  const P = sqrtRatioAtTick(600);
  const amount = needUp(P, 1_022) + 10n ** 12n;
  assert.deepEqual(exactInputNoFee(at(600, 2), false, amount), reference(P, L18, false, amount, [{ tick: 1_022 }, { tick: 1_534 }]));
});

test("going up from a negative tick (-300, word -2): the first stop is word -2's last tick, -257", () => {
  const P = sqrtRatioAtTick(-300);
  const amount = needUp(P, -257) + 10n ** 12n;
  assert.deepEqual(exactInputNoFee(at(-300, 1), false, amount), reference(P, L18, false, amount, [{ tick: -257 }, { tick: -1 }]));
});

test("going down from tick -300: the first stop is word -2's first tick, -512, then -768", () => {
  const P = sqrtRatioAtTick(-300);
  const T = sqrtRatioAtTick(-512);
  const amount = ceilDiv(ceilDiv((L18 << 96n) * (P - T), P), T) + 10n ** 12n;
  assert.deepEqual(exactInputNoFee(at(-300, 1), true, amount), reference(P, L18, true, amount, [{ tick: -512 }, { tick: -768 }]));
});

test("going down from inside tick 256, the first tick of word 1: 256 itself is a stop, below the price", () => {
  const P = sqrtRatioAtTick(256) + 10n ** 22n;
  const T = sqrtRatioAtTick(256);
  const amount = ceilDiv(ceilDiv((L18 << 96n) * (P - T), P), T) + 10n ** 9n;
  const r = exactInputNoFee(at(256, 1, P), true, amount);
  assert.ok(r.endSqrtPriceX96 < T, "the swap goes past 256");
  assert.deepEqual(r, reference(P, L18, true, amount, [{ tick: 256 }, { tick: 0 }]));
});

test("going up from a word's last tick (255), already initialized and active: it isn't crossed again", () => {
  const P = sqrtRatioAtTick(255) + 10n ** 22n;
  const r = exactInputNoFee(at(255, 1, P, L18, [{ tick: 255, liquidityNet: L18 / 2n }]), false, 10n ** 9n);
  assert.deepEqual(r, reference(P, L18, false, 10n ** 9n, [{ tick: 511 }]));
});

test("the stops are taken in price order even when an initialized tick comes before a word's end in the list", () => {
  const amount = 10n ** 40n;
  const ends = Array.from({ length: 28 }, (_, w) => (w * 256 + 255) * 128).filter((t) => t < 887_272);
  const stops = [...ends.map((tick) => ({ tick })), { tick: 40_064, net: L18 }, { tick: 887_272 }].sort((a, b) => a.tick - b.tick);
  const r = exactInputNoFee(at(0, 128, TWO_96, L18, [{ tick: 40_064, liquidityNet: L18 }]), false, amount);
  assert.deepEqual(r, reference(TWO_96, L18, false, amount, stops));
});

test("one liquidity unit still moves the price: L = 1, 10 in, nothing to cross before MAX_TICK at spacing 10,000", () => {
  const r = exactInputNoFee(at(0, 10_000, TWO_96, 1n), false, 10n);
  assert.equal(r.endSqrtPriceX96, 11n * TWO_96, "P + 10 * 2^96 / 1");
  assert.equal(r.unfilled, 0n);
});

test("an exact-to-the-target input going down reaches it, rounding the input up twice (L chosen so that matters)", () => {
  // P = T + 1 at tick -256's ratio T. Input to reach T = ceil(ceil(L * 2^96 * 1 / P) / T). L is chosen so that the inner ceil lands on
  // m*T + 1 with m = 1: the input is 2, where rounding either step down would ask for 1 and leave a unit to move the price past T.
  const T = sqrtRatioAtTick(-256);
  const P = T + 1n;
  const L = ceilDiv(T * P + 1n, TWO_96);
  const x = ceilDiv((L << 96n) * (P - T), P);
  assert.equal(x % T, 1n, "the inner rounding lands one past a multiple of T");
  const r = exactInputNoFee(at(-256, 1, P, L), true, 2n);
  assert.equal(r.endSqrtPriceX96, T);
  assert.equal(r.amountIn, 2n);
  assert.equal(r.unfilled, 0n);
  assert.equal(r.amountOut, L / TWO_96, "out = floor(L * (P - T) / 2^96), rounded down");
});

test("an exact-to-the-target input going up reaches it exactly: with L < 2^96 a partial step would overshoot", () => {
  const amount = needUp(TWO_96, 255);
  const r = exactInputNoFee(at(0, 1), false, amount);
  assert.equal(r.endSqrtPriceX96, sqrtRatioAtTick(255));
  assert.deepEqual(r, reference(TWO_96, L18, false, amount, [{ tick: 255 }]));
});

test("a partial step down rounds the output down: floor(L * (P - next) / 2^96)", () => {
  const amount = 10n ** 9n;
  assert.deepEqual(exactInputNoFee(at(0, 1), true, amount), reference(TWO_96, L18, true, amount, [{ tick: 0 }, { tick: -256 }]));
});

test("one liquidity unit still pays going down, near the top of the range: L = 1 from tick 887,000 at spacing 8", () => {
  // Word 433 starts at 433 * 256 * 8 = 886,784: one unit of token0 reaches it, and pays floor(1 * (P - T) / 2^96), over 10^17.
  const P = sqrtRatioAtTick(887_000);
  const r = exactInputNoFee(at(887_000, 8, P, 1n), true, 1n);
  assert.deepEqual(r, reference(P, 1n, true, 1n, [{ tick: 886_784 }]));
  assert.ok(r.amountOut > 10n ** 17n);
});
