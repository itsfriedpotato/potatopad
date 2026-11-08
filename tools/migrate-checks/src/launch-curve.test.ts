import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress } from "viem";
import { openingBuyCurve, openLaunchPool, tickAtSqrtRatio } from "./launch-curve.js";
import { sqrtRatioAtTick } from "./v3-math.js";

const USDC = getAddress("0x3600000000000000000000000000000000000000");
const AFTER = getAddress("0x9000000000000000000000000000000000000000");
const BEFORE = getAddress("0x1000000000000000000000000000000000000000");
const curve = (token: `0x${string}`, openingBuy: bigint) => openingBuyCurve({ token, quote: USDC, priceUsd: 10n ** 18n, decimals: 6, seed: 10_000n, openingBuy, buyTaxBps: 100 });

test("tickAtSqrtRatio inverts sqrtRatioAtTick", () => {
  for (const t of [-887272, -200000, -1, 0, 1, 200000, 887271]) {
    assert.equal(tickAtSqrtRatio(sqrtRatioAtTick(t)), t);
    if (t < 887271) assert.equal(tickAtSqrtRatio(sqrtRatioAtTick(t + 1) - 1n), t);
  }
});

test("the pool opens on spacing, mirrored by orientation, with the whole supply in one range", () => {
  const q0 = openLaunchPool(AFTER, USDC, 10n ** 18n, 6);
  const q1 = openLaunchPool(BEFORE, USDC, 10n ** 18n, 6);
  assert.equal(q0.quoteIsCurrency0, true);
  assert.equal(q1.quoteIsCurrency0, false);
  for (const p of [q0, q1]) {
    assert.equal(Math.abs(p.tickStart % 200), 0);
    assert.equal(Math.abs(p.tickBond % 200), 0);
    assert.equal(p.pool.ticks.length, 2);
  }
  assert.ok(q0.tickBond < q0.tickStart, "the quote is currency0, so the token's price rises as the tick falls");
  assert.ok(q1.tickBond > q1.tickStart);
  assert.equal(q0.pool.liquidity, 0n, "the price sits on the range's edge");
  assert.ok(q1.pool.liquidity > 0n);
});

test("the opening buy's output: taxed, in the supply, increasing, saturating, close in both orientations", () => {
  const big = curve(AFTER, 47_000n * 10n ** 6n);
  assert.equal(big.tax, 470n * 10n ** 6n);
  assert.equal(big.netIn, 46_530n * 10n ** 6n);
  assert.equal(big.unfilled, 0n);
  assert.ok(big.tokensOut > (94n * 10n ** 27n) / 100n && big.tokensOut < 95n * 10n ** 25n, "PRD section 4: about 94.9% at this size");
  assert.ok(curve(AFTER, 24_000n * 10n ** 6n).tokensOut < big.tokensOut);
  const other = curve(BEFORE, 47_000n * 10n ** 6n);
  const gap = big.tokensOut > other.tokensOut ? big.tokensOut - other.tokensOut : other.tokensOut - big.tokensOut;
  assert.ok(gap * 100n < big.tokensOut, "the orientations differ only by the tick's rounding");
});
