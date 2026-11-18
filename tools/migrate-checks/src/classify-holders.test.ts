/**
 * M1.10 R9-07: classify-holders' review, with no chain. --holders is the snapshot's holder-contracts.csv, which lists included holders
 * only, so a review row for an excluded pool or for an address that now holds 0 can never appear there. The tool used to throw on such
 * a row after gathering evidence for every holder, before writing anything. Now it reports them, and writes the output first.
 *
 * M1.10 R9-18: every caller of lib.ts's clientOrSkip exits non-zero without ARC_RPC_URL.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress, type Address } from "viem";
import { applyReview, parseReview } from "./classify-holders.js";

const here = dirname(fileURLToPath(import.meta.url));
const review = parseReview(readFileSync(join(here, "../holder-review.kairo.csv"), "utf8"));
/** The owner-listed exclusions, without comments, as the snapshot reads them. */
const exclusions = new Set(
  readFileSync(join(here, "../../migrate-snapshot/exclusions.kairo.txt"), "utf8")
    .split("\n")
    .map((l) => l.split("#")[0].trim())
    .filter(Boolean)
    .map((a) => getAddress(a)),
);
/** Review 9's eight: seven excluded pools (read from the review file, not from Review 9's printout) and one that now holds 0. */
const EXCLUDED_POOLS = [
  "0xE0d05c1FF11f663e36E2D1bffE62B73879FebFA7",
  "0x22dd64c418410f726CCBd9fb63C29f6D412F67Ea",
  "0x152db6379e2ee6041c4d5b5162a200c2067C0d7C",
  "0x7bA4D11C87885Df6958f423FE5dA35031123Bb74",
  "0x2a1402ECD940a3bAF498f8ba29B58345f0A53681",
  "0x3f0fa3bA79E1E58D831cD2d8D0FADeca7cC9aaC1",
  "0x238a358808379702088667322f80aC48bAd5e6c4",
].map((a) => getAddress(a));
const NOW_ZERO = getAddress("0x4F9fE131AB6d029441A0f38d7b80ce34ec8D2c9C");

test("R9-07: the review file names 29 addresses, and exactly the seven excluded pools among them are in exclusions.kairo.txt", () => {
  assert.equal(review.size, 29);
  const inExclusions = [...review.keys()].filter((a) => exclusions.has(a));
  assert.deepEqual(new Set(inExclusions), new Set(EXCLUDED_POOLS));
  for (const a of [...EXCLUDED_POOLS, NOW_ZERO]) assert.ok(review.has(a), `${a} is a review row`);
});

test("R9-07: review rows that aren't in --holders are reported, not thrown, and every holder still gets its verdict", () => {
  // --holders as the snapshot writes it at a recent block: every reviewed address but the eight.
  const absent = new Set<Address>([...EXCLUDED_POOLS, NOW_ZERO]);
  const evidence = [...review.keys()].filter((a) => !absent.has(a)).map((address) => ({ address, class: "AMBIGUOUS", reason: "no positive signal from this tool" }));
  const result = applyReview(evidence, review);
  assert.deepEqual(new Set(result.notHolders), absent);
  assert.equal(result.notHolders.length, 8);
  assert.deepEqual(result.contradictions, []);
  for (const e of evidence) assert.equal(e.class, review.get(e.address)!.class, `${e.address} takes the review's class`);
});

test("R9-07: a review that contradicts a live pool answer is reported, and the live answer stays in the output", () => {
  const pool = getAddress("0x00000000000000000000000000000000000000d1");
  const reviewed = new Map([[pool, { class: "PROVEN NOT A POOL OR LOCKER", reason: "router: by hand" }]]);
  const evidence = [{ address: pool, class: "PROVEN POOL OR LOCKER", reason: "pool interface: token0 0x1 token1 0x2" }];
  const result = applyReview(evidence, reviewed);
  assert.equal(result.contradictions.length, 1);
  assert.equal(result.contradictions[0].address, pool);
  assert.equal(evidence[0].class, "PROVEN POOL OR LOCKER", "the live answer wins");
  assert.match(evidence[0].reason, /REVIEW CONTRADICTED/);
});

test("R9-07 / G2-9: a review address with a wrong EIP-55 checksum, or named twice, is refused", () => {
  const header = "address,class,identity,evidence";
  const row = (a: string) => `${a},PROVEN POOL OR LOCKER,fixed-product market maker,"dust"`;
  // The case Review 9 and round 8 point at: 0x3f0f with E1E where EIP-55 has e1E.
  assert.throws(() => parseReview(`${header}\n${row("0x3f0fa3bA79E1E58D831cD2d8D0FADeca7cC9aaC1")}`), /wrong checksum: write it as 0x3f0fa3bA79e1E58D831cD2d8D0FADeca7cC9aaC1/);
  assert.equal(parseReview(`${header}\n${row("0x3f0fa3ba79e1e58d831cd2d8d0fadeca7cc9aac1")}`).size, 1, "all lower case carries no checksum, and passes");
  assert.throws(() => parseReview(`${header}\n${row("0x3f0fa3bA79e1E58D831cD2d8D0FADeca7cC9aaC1")}\n${row("0x3f0fa3ba79e1e58d831cd2d8d0fadeca7cc9aac1")}`), /twice/);
});

test("R9-18: every caller of clientOrSkip exits non-zero and says so when ARC_RPC_URL is unset", () => {
  const root = join(here, "..");
  const sources = [...readdirSync(join(root, "src")).map((f) => `src/${f}`), ...readdirSync(join(root, "scripts")).map((f) => `scripts/${f}`)].filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const callers = sources.filter((f) => f !== "src/lib.ts" && /clientOrSkip\(/.test(readFileSync(join(root, f), "utf8")));
  // Counted 2026-11-18 at b107da57 with grep: g1-block-timing, g2-pool-check, g2-recovery, classify-holders, g2-scan-logs, explain-pool-inflow.
  assert.equal(callers.length, 6, `callers: ${callers.join(", ")}`);
  const env = { ...process.env };
  delete env.ARC_RPC_URL;
  for (const f of callers) {
    const r = spawnSync(process.execPath, ["--import", "tsx", f], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
    assert.notEqual(r.status, 0, `${f} exited ${r.status} without ARC_RPC_URL`);
    assert.match(r.stdout + r.stderr, /ARC_RPC_URL is not set, so nothing was measured/, f);
  }
});
