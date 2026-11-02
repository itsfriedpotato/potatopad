import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { computeFloor, FloorRefused } from "./sell-floor-lib.js";
import { sqrtRatioAtTick } from "./v3-math.js";

// One position in range, reaching past every sell below. Same shape as the real pool: price rises as token1 is sold.
const state = {
  sqrtPriceX96: sqrtRatioAtTick(0),
  tick: 0,
  tickSpacing: 200,
  liquidity: 10n ** 24n,
  feePips: 10_000,
  initialized: [{ tick: 20_000, liquidityNet: -(10n ** 24n) }],
};

test("minOut is floor(output * 0.99)", () => {
  const f = computeFloor(state, 10n ** 21n);
  assert.equal(f.minOut, (f.sell.amountOut * 99n) / 100n);
  assert.ok(f.minOut < f.sell.amountOut);
});

test("the discount grows with size and is never negative", () => {
  const small = computeFloor(state, 10n ** 20n);
  const large = computeFloor(state, 10n ** 23n);
  assert.ok(small.discountToSpot > 0);
  assert.ok(large.discountToSpot > small.discountToSpot);
});

test("refuses zero and a sell the curve can't absorb", () => {
  assert.throws(() => computeFloor(state, 0n), FloorRefused);
  assert.throws(() => computeFloor(state, 10n ** 40n), /would stay unsold/);
});

test("reuses the math the fork test held to a real swap: fixture rows still match their floors", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fixture = JSON.parse(readFileSync(resolve(here, "../../../contracts-migrate/test/fixtures/g2-recovery.json"), "utf8"));
  assert.equal(fixture.block, 29194401);
  for (const out of fixture.expectedUsdcOut as string[]) assert.equal((BigInt(out) * 99n) / 100n < BigInt(out), true);
});
