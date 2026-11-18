import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as lib from "./sell-floor-lib.js";
import { computeFloor, FloorRefused } from "./sell-floor-lib.js";
import { TSX_NODE } from "../scripts/children.js";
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

// R9-04 (M's ruling, 2026-11-18): the 5% below-reference check is removed from the day-14 sale. The 1% minOut from the current pool stays.
test("R9-04: sell-floor-lib has no below-reference check, limit or hour", () => {
  for (const name of ["checkAgainstReference", "MAX_BELOW_REFERENCE_BPS", "RECENT_REFERENCE_BLOCKS"]) assert.equal(name in lib, false, name);
  assert.deepEqual(Object.keys(lib).sort(), ["FloorRefused", "computeFloor", "spotUsdcPerKairo"]);
});

// A flag that's gone must not be read as a no-op. Run with no ARC_RPC_URL: parseArgs runs first, so nothing reaches a network.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function runOffline(args: string[]) {
  const env = { ...process.env };
  delete env.ARC_RPC_URL;
  return spawnSync(process.execPath, [...TSX_NODE, "src/sell-floor.ts", ...args], { cwd: root, env, encoding: "utf8" });
}
test("R9-04: sell-floor refuses --recent-reference-blocks and --ack-below-reference-bps as unknown", () => {
  for (const flag of ["--recent-reference-blocks", "--ack-below-reference-bps"]) {
    for (const args of [["--amount", "1", flag, "1"], ["--amount", "1", `${flag}=1`]]) {
      const r = runOffline(args);
      assert.equal(r.status, 1, `${args.join(" ")}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`Unknown option '${flag}'`), args.join(" "));
    }
  }
  assert.match(runOffline(["--amount", "1"]).stderr, /ARC_RPC_URL is not set/, "with no removed flag, the run gets as far as the URL");
});
