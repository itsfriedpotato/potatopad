/**
 * HH2 (M, 2026-11-20): one shared module is the only source of the fee rules.
 *
 * 1. Every consumer computes the same launch spend for the same plan: check-launch's approval and launch check, plan-step10's step-9
 *    check, bundle-sell's projection, and the page's e2e kit (which imports launchSpendOf itself).
 * 2. No hard-coded fee rate anywhere in the tools', the page's or the e2e kit's sources: a grep over them fails on one outside
 *    src/fee.ts. The patterns are a fee written as bps (250n, FEE_BPS = ...), as a percentage (2.5%), or as the fee's own product
 *    (x * 250 / 10_000). A hit that is not a fee is allowed only with a stated reason, by file and the exact line text.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { approveSpend, saleDifferenceFor } from "./check-launch-lib.js";
import { projectedDevBuy } from "./bundle-sell-lib.js";
import { launchSpendOf } from "./fee.js";
import { checkDevBuySpend } from "./own-launch.js";

test("HH2: every consumer computes the same launch spend for the same plan, at 0, 1, 250 and 500 bps", () => {
  for (const proceeds of [1n, 39n, 10_000n, 39_999_999_999n, 31_764_803_139n, 53_094_000_000n]) {
    for (const feeBps of [0n, 1n, 250n, 500n]) {
      const spend = launchSpendOf(proceeds, feeBps);
      // check-launch, step 8: the approval and the launch take exactly this, with no difference.
      assert.deepEqual(saleDifferenceFor(spend, proceeds, undefined, feeBps), { saleAfterFee: spend, saleDifference: 0n }, `${proceeds} at ${feeBps}`);
      assert.equal(approveSpend({ safeUsdc: spend, saleProceeds: proceeds, feeBps }).spend, spend);
      // plan-step10, step 9: no shortfall.
      assert.equal(checkDevBuySpend(proceeds, spend, undefined, feeBps), 0n);
      // bundle-sell, step 5's projection: the same spend, less the seed and the launch fee.
      assert.equal(projectedDevBuy(proceeds, feeBps, 7n, 3n), spend - 10n);
    }
  }
});

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
/** The sources: the tools, the page and the e2e kit. Tests and proofs state example fees as inputs, so they are not scanned. */
const ROOTS = ["tools/migrate-checks/src", "tools/migrate-checks/scripts/rehearse-live.ts", "tools/migrate-checks/scripts/measure-z3.ts", "migrate-web/src", "migrate-web/e2e", "migrate-web/demo", "migrate-web/scripts"];
const FEE_RATE = [/\b250n\b/, /\bFEE_BPS\s*=\s*\d/, /\b2\.5\s?%/, /\*\s*250n?\s*\)?\s*\//, /\b250n?\s*\/\s*10_?000\b/, /\bfeeBps\s*[:=]\s*[1-9]\d*n?\b/, /\bfee\s*[:=]\s*[1-9]\d{0,2}n?\b/];
/** Every allowed hit, with why it is not a fee rate. Keep this short. */
const ALLOWED: ReadonlyArray<readonly [string, string, string]> = [
  ["tools/migrate-checks/src/fee.ts", "", "the module itself"],
  ["tools/migrate-checks/src/g2-recovery.ts", "PRD v1.0 section 4, DexScreener-based, with v1.0's 2.5% fee.", "a historical table's label: v1.0's figures, printed beside the measured ones"],
  ["tools/migrate-checks/src/g2-recovery.ts", "v1.0 net (2.5%)", "the same historical column's header"],
  ["tools/migrate-checks/scripts/rehearse-live.ts", "feeBps: 501", "a refusal case's input: the rehearsal proves 501 is refused"],
];

function files(p: string): string[] {
  const abs = join(REPO, p);
  if (statSync(abs).isFile()) return [p];
  return readdirSync(abs).flatMap((n) => (n === "node_modules" || n === "dist" ? [] : files(join(p, n))));
}

test("HH2: no hard-coded fee rate outside src/fee.ts in the tools, the page or the e2e kit", () => {
  const scanned = ROOTS.flatMap(files).filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !/\.test\.tsx?$/.test(f) && !/\.spec\.ts$/.test(f));
  // n=0 would make this a vacuous pass.
  assert.ok(scanned.length >= 60, `scanned only ${scanned.length} files`);
  const hits: string[] = [];
  for (const f of scanned) {
    const lines = readFileSync(join(REPO, f), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!FEE_RATE.some((r) => r.test(line))) return;
      if (ALLOWED.some(([file, text]) => file === f && (text === "" || line.includes(text)))) return;
      hits.push(`${relative(REPO, join(REPO, f))}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], `hard-coded fee rates:\n${hits.join("\n")}`);
});

test("HH2: the grep catches a planted fee rate (the test is not blind)", () => {
  for (const planted of ["const FEE_BPS = 250n;", "after the 2.5% fee", "recovered * 250 / 10_000n", "feeBps: 250n,"]) assert.ok(FEE_RATE.some((r) => r.test(planted)), planted);
  for (const clean of ["const DEFAULT_FEE_BPS = 0n;", "feeOf(proceeds, plan.feeBps)", "latePenaltyBps 2_500", "feeBps: 0n,"]) assert.ok(!FEE_RATE.some((r) => r.test(clean)), clean);
});
