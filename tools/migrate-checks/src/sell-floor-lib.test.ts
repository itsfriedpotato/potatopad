import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as lib from "./sell-floor-lib.js";
import { computeFloor, FloorRefused, sellFloorTerms } from "./sell-floor-lib.js";
import { BundleRefused, floorFor, MAX_FLOOR_BPS } from "./bundle-sell-lib.js";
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
  assert.deepEqual(Object.keys(lib).sort(), ["FloorRefused", "computeFloor", "sellFloorTerms", "spotUsdcPerKairo"]);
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

// R10-08: bundle-sell's --floor-bps, tighten-only, and --multi-send beside --verify-tx for a builder export.
test("R10-08: --floor-bps only tightens W3's 1%: 100 and below pass, 101 is FLOOR_TOO_WIDE, and the default is W3's", () => {
  const sign = { verify: false, rehearsal: false };
  assert.deepEqual(sellFloorTerms(sign), { floorBps: MAX_FLOOR_BPS, deadlineSeconds: 900n });
  assert.equal(MAX_FLOOR_BPS, 100n);
  for (const bps of ["0", "50", "100"]) assert.equal(sellFloorTerms({ ...sign, floorBps: bps }).floorBps, BigInt(bps), bps);
  for (const bps of ["101", "10000"]) assert.throws(() => sellFloorTerms({ ...sign, floorBps: bps }), (e: unknown) => e instanceof BundleRefused && e.code === "FLOOR_TOO_WIDE", bps);
  for (const bps of ["-1", "1.5", "0x10", ""]) assert.throws(() => sellFloorTerms({ ...sign, floorBps: bps }), /must be digits only/, JSON.stringify(bps));
  // The default floor is computeFloor's own number.
  const f = computeFloor(state, 10n ** 21n);
  assert.equal(floorFor(f.sell.amountOut, MAX_FLOOR_BPS), f.minOut);
  assert.ok(floorFor(f.sell.amountOut, 50n) > f.minOut, "--floor-bps 50 is tighter");
});

test("R10-08: --verify-tx takes the floor and the deadline from the file and allows --multi-send; --rehearsal takes neither", () => {
  const verify = { verify: true, rehearsal: false };
  assert.deepEqual(sellFloorTerms({ ...verify, multiSend: "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D" }), { floorBps: MAX_FLOOR_BPS, deadlineSeconds: 900n }, "--multi-send with a builder file");
  assert.throws(() => sellFloorTerms({ ...verify, floorBps: "50" }), /takes the floor and the deadline from the file/);
  assert.throws(() => sellFloorTerms({ ...verify, deadlineSeconds: "600" }), /takes the floor and the deadline from the file/);
  for (const o of [{ floorBps: "50" }, { deadlineSeconds: "60" }]) assert.throws(() => sellFloorTerms({ verify: false, rehearsal: true, ...o }), /doesn't apply to --rehearsal/, JSON.stringify(o));
  for (const d of ["0", "3601"]) assert.throws(() => sellFloorTerms({ verify: false, rehearsal: false, deadlineSeconds: d }), /--deadline-seconds must be from 1 to 3600/, d);
});

test("R10-08: sell-floor refuses any floor flag but --floor-bps by name, before anything is read", () => {
  for (const flag of ["--min-out", "--minout", "--slippage-bps", "--floor"]) {
    const r = runOffline(["--amount", "1", flag, "1"]);
    assert.equal(r.status, 2, `${flag}: ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`FLOOR_TOO_WIDE: ${flag} isn't a flag here`), flag);
  }
  // --floor-bps itself parses, so the run gets as far as the URL.
  assert.match(runOffline(["--amount", "1", "--floor-bps", "50"]).stderr, /ARC_RPC_URL is not set/);
});
