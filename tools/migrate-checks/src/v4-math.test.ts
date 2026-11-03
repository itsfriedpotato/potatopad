import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLateQuote, exactInputNoFee, surchargeOnGross, taxOnGross, type V4Pool } from "./v4-math.js";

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

test("the minimums bound the worst case: minNewOut is what the buy pays for minUsdcOut, less the margin again", () => {
  const usdcOut = 10n ** 18n;
  const q = computeLateQuote({ usdcOut, pool, quoteIsCurrency0: true, buyTaxBps: 100, surchargeBps: 0, latePenaltyBps: 2_500, slippageBps: 100 });
  assert.equal(q.tax, 10n ** 16n);
  assert.equal(q.netIn, usdcOut - q.tax);
  assert.equal(q.payout, (q.newGross * 7_500n) / 10_000n);
  assert.equal(q.payout + q.penalty, q.newGross);
  assert.equal(q.minUsdcOut, (usdcOut * 9_900n) / 10_000n);
  const atMin = computeLateQuote({ usdcOut: q.minUsdcOut, pool, quoteIsCurrency0: true, buyTaxBps: 100, surchargeBps: 0, latePenaltyBps: 2_500, slippageBps: 0 });
  assert.equal(q.minNewOut, (atMin.payout * 9_900n) / 10_000n);
  assert.ok(q.minNewOut < q.payout);
});

test("a zero margin asks for exactly what the numbers say", () => {
  const q = computeLateQuote({ usdcOut: 10n ** 18n, pool, quoteIsCurrency0: false, buyTaxBps: 100, surchargeBps: 0, latePenaltyBps: 2_500, slippageBps: 0 });
  assert.equal(q.minUsdcOut, q.usdcOut);
  assert.equal(q.minNewOut, q.payout);
});

test("the surcharge comes out of the input when the window is live", () => {
  const q = computeLateQuote({ usdcOut: 10_000n, pool, quoteIsCurrency0: true, buyTaxBps: 100, surchargeBps: 9_900, latePenaltyBps: 2_500, slippageBps: 0 });
  assert.equal(q.surcharge, 9_800n);
  assert.equal(q.netIn, 100n);
});

test("a margin of 100% or more is refused", () => {
  assert.throws(() => computeLateQuote({ usdcOut: 1n, pool, quoteIsCurrency0: true, buyTaxBps: 100, surchargeBps: 0, latePenaltyBps: 2_500, slippageBps: 10_000 }));
});
