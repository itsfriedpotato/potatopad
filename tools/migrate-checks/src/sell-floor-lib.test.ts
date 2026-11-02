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

test("the fork test's fixture holds the floor rule: minOut is floor(output * 0.99) at all three sizes", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fixture = JSON.parse(readFileSync(resolve(here, "../../../contracts-migrate/test/fixtures/sell-floor.json"), "utf8"));
  assert.equal(fixture.block, 29194401);
  assert.equal(fixture.minOuts.length, 3);
  fixture.minOuts.forEach((minOut: string, i: number) => assert.equal(BigInt(minOut), (BigInt(fixture.expectedUsdcOut[i]) * 99n) / 100n));
});
