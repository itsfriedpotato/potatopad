#!/usr/bin/env node
/**
 * MEASURE THE MINER. Not estimate it.
 *
 *   node tools/hook-salt-miner/measure-hook-salt-miner.mjs [--samples 500]
 *
 * The target is an EXACT 14-bit value, so each try is an independent Bernoulli
 * trial with p = 2**-14 and the number of tries is geometric with mean 16,384 -
 * REGARDLESS of which permission bits are set. That is arithmetic and it is not
 * what this script is for. What it measures is the part arithmetic cannot give:
 * how long that costs in JavaScript, on this machine, and how bad the tail gets.
 *
 * The distribution matters more than the mean. A geometric tail is unbounded,
 * so a front end that budgets for 16,384 tries is wrong about a quarter of the
 * time and badly wrong about once in a hundred launches. The percentiles below
 * are what a UI's timeout and progress indicator should be built against.
 *
 * Each sample uses a DIFFERENT creator address, which is both a fair model of a
 * real population of launches and the thing that makes the samples independent:
 * the creator is inside the CREATE2 salt, so it reseeds the entire search.
 *
 * The init code hash is the real one, taken off the fork by
 * `prove-hook-salt-miner.mjs`'s handshake and recorded in
 * `test/fixtures/hook-salt-miner.json`. Nothing here is synthetic except the
 * creators.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {mineHookSalt, REQUIRED, ALL_MASK} from "./hook-salt-miner.mjs";
import {keccak256 as fastKeccak} from "./keccak256.mjs";
import {keccak256 as slowKeccak} from "../remediate-v4-token/mini-keccak.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const FIXTURE = path.join(ROOT, "test", "fixtures", "hook-salt-miner.json");

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i === -1 ? dflt : argv[i + 1];
};
const SAMPLES = Number(arg("--samples", 500));

if (!fs.existsSync(FIXTURE)) {
  console.error(
    `no ${path.relative(ROOT, FIXTURE)} - run node tools/hook-salt-miner/prove-hook-salt-miner.mjs first`,
  );
  process.exit(2);
}
const fx = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const portal = fx.portal;
const initCodeHash = fx.binding.initCodeHash;

console.log("HOOK SALT MINING - MEASURED");
console.log(`  node            ${process.version}`);
console.log(`  platform        ${process.platform}/${process.arch}`);
console.log(`  portal          ${portal}`);
console.log(`  initCodeHash    ${initCodeHash}  (real, off the fork)`);
console.log(`  target          0x${REQUIRED.toString(16)} in the low 14 bits (mask 0x${ALL_MASK.toString(16)})`);
console.log(`  samples         ${SAMPLES}`);
console.log();

// ------------------------------------------------- keccak throughput first --
// The number that decides whether the loop form of keccak256 is fast enough,
// and the justification for not reusing the BigInt one.
{
  const buf = new Uint8Array(85);
  const N = 200_000;
  let t = Date.now();
  for (let i = 0; i < N; i++) {
    buf[0] = i & 0xff;
    fastKeccak(buf);
  }
  const fastMs = Date.now() - t;

  const M = 20_000;
  t = Date.now();
  for (let i = 0; i < M; i++) {
    buf[0] = i & 0xff;
    slowKeccak(buf);
  }
  const slowMs = Date.now() - t;

  const fastRate = N / (fastMs / 1000);
  const slowRate = M / (slowMs / 1000);
  console.log("keccak256 throughput on an 85-byte input (one block)");
  console.log(`  keccak256.mjs (Int32Array)          ${(fastRate / 1000).toFixed(0)}k hashes/s`);
  console.log(`  mini-keccak.mjs (BigInt)            ${(slowRate / 1000).toFixed(0)}k hashes/s`);
  console.log(`  ratio                               ${(fastRate / slowRate).toFixed(1)}x`);
  console.log(
    `  => a mean mine (2 x 16,384 hashes) costs ${((2 * 16384) / fastRate * 1000).toFixed(0)} ms ` +
      `on the fast one and ${((2 * 16384) / slowRate * 1000).toFixed(0)} ms on the BigInt one`,
  );
  console.log();
}

// --------------------------------------------------------------- the mines --
const tries = [];
const millis = [];
const t0 = Date.now();
for (let i = 0; i < SAMPLES; i++) {
  // A distinct creator per sample. Spread across the address space rather than
  // sequential, so nothing depends on low-byte structure.
  const creator =
    "0x" +
    [...fastKeccak(new TextEncoder().encode(`measure-creator-${i}`))]
      .slice(0, 20)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  const r = mineHookSalt({portal, creator, initCodeHash});
  tries.push(r.tries);
  millis.push(r.ms);
  if ((i + 1) % 100 === 0) process.stdout.write(`  ${i + 1}/${SAMPLES}\r`);
}
const totalMs = Date.now() - t0;

// ------------------------------------------------------------- statistics --
const sorted = [...tries].sort((a, b) => a - b);
const sortedMs = [...millis].sort((a, b) => a - b);
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const rows = [
  ["min", sorted[0], sortedMs[0]],
  ["p10", pct(sorted, 10), pct(sortedMs, 10)],
  ["p25", pct(sorted, 25), pct(sortedMs, 25)],
  ["median (p50)", pct(sorted, 50), pct(sortedMs, 50)],
  ["p75", pct(sorted, 75), pct(sortedMs, 75)],
  ["p90", pct(sorted, 90), pct(sortedMs, 90)],
  ["p95", pct(sorted, 95), pct(sortedMs, 95)],
  ["p99", pct(sorted, 99), pct(sortedMs, 99)],
  ["max (worst case)", sorted[sorted.length - 1], sortedMs[sortedMs.length - 1]],
];

console.log(`${SAMPLES} mines in ${(totalMs / 1000).toFixed(1)} s`);
console.log();
console.log("                      tries        ms");
console.log("  ------------------------------------");
for (const [label, t, ms] of rows) {
  console.log(`  ${label.padEnd(18)} ${String(t).padStart(7)}   ${String(ms).padStart(7)}`);
}
console.log(`  ${"mean".padEnd(18)} ${mean(tries).toFixed(0).padStart(7)}   ${mean(millis).toFixed(0).padStart(7)}`);
console.log();

const rate = tries.reduce((a, b) => a + b, 0) / (totalMs / 1000);
console.log(`  throughput          ${(rate / 1000).toFixed(0)}k tries/s`);
console.log();

// ------------------------------------------ the distribution against theory --
// A geometric with p = 2**-14 has mean 1/p and median ln(2)/p (to within a try).
// Printing both is the control on the sample: if the measurement disagrees with
// the arithmetic by much, the miner is not searching uniformly - which is what a
// biased salt increment or a reused search origin would look like.
const P = 2 ** -14;
console.log("against the geometric it should be (p = 2**-14)");
console.log(`  expected mean       ${(1 / P).toFixed(0)}      measured ${mean(tries).toFixed(0)}`);
console.log(`  expected median     ${(Math.log(2) / P).toFixed(0)}      measured ${pct(sorted, 50)}`);
console.log(
  `  expected P(>3x mean) ${(Math.exp(-3) * 100).toFixed(1)}%    measured ` +
    `${((sorted.filter((t) => t > 3 / P).length / SAMPLES) * 100).toFixed(1)}%`,
);
console.log(
  `  expected P(>5x mean) ${(Math.exp(-5) * 100).toFixed(2)}%   measured ` +
    `${((sorted.filter((t) => t > 5 / P).length / SAMPLES) * 100).toFixed(2)}%`,
);
console.log();

// ------------------------------------------------------------- histogram --
console.log("distribution of tries, in units of the 16,384 mean");
const buckets = new Array(10).fill(0);
for (const t of tries) buckets[Math.min(9, Math.floor(t / 16384))]++;
for (let i = 0; i < 10; i++) {
  const label = i === 9 ? "9x+" : `${i}-${i + 1}x`;
  const n = buckets[i];
  const barLen = Math.round((n / SAMPLES) * 60);
  console.log(`  ${label.padEnd(5)} ${String(n).padStart(4)}  ${"#".repeat(barLen)}`);
}
console.log();

const worstMs = sortedMs[sortedMs.length - 1];
console.log("verdict");
console.log(
  `  The median mine is ${pct(sortedMs, 50)} ms and the worst of ${SAMPLES} was ${worstMs} ms. ` +
    (worstMs > 400
      ? "That is past the ~100 ms a main thread may block without\n  a user noticing, and the tail is unbounded - so MINE IN A WEB WORKER and\n  show a determinate-looking progress indicator driven by onProgress."
      : "That is inside a single frame budget on this machine, but the tail is\n  unbounded and a phone is several times slower - so still mine in a Web Worker."),
);
