import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAgainstReference, computeFloor, FloorRefused } from "./sell-floor-lib.js";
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

// Round 1 H-1: the floor followed an attacker's pre-read sell down, 14% to 60% below the unmanipulated output, at exit 0.
test("an output over 5% below the snapshot's is refused, and the refusal doesn't work out the statement", () => {
  assert.equal(checkAgainstReference(9_500n, 10_000n, undefined), 500n);
  assert.throws(() => checkAgainstReference(9_499n, 10_000n, undefined), /BELOW_REFERENCE/);
  assert.throws(() => checkAgainstReference(8_570n, 10_000n, undefined), (e: Error) => !e.message.includes("1430"));
});
test("the statement must be the exact shortfall, rounded up", () => {
  assert.equal(checkAgainstReference(8_570n, 10_000n, 1430n), 1430n);
  assert.equal(checkAgainstReference(9_499n, 10_000n, 501n), 501n);
  assert.throws(() => checkAgainstReference(8_570n, 10_000n, 1429n), /is not the shortfall/);
  assert.throws(() => checkAgainstReference(10_000n, 10_000n, 1n), /is not the shortfall/);
});
test("a higher output has no shortfall, and a zero reference is refused", () => {
  assert.equal(checkAgainstReference(11_000n, 10_000n, undefined), 0n);
  assert.throws(() => checkAgainstReference(1n, 0n, undefined), FloorRefused);
});
