#!/usr/bin/env node
// PROVE THE ASSERTIONS IN `MeasureStaleConfigCost.t.sol` CAN GO RED.
//
// ---------------------------------------------------------------------------
// WHY
// ---------------------------------------------------------------------------
// That file is mostly a MEASUREMENT, and a measurement's numbers speak for
// themselves. But it also carries assertions, and an assertion nobody has ever
// seen fail is a claim about the code that is really a claim about nothing. This
// engagement has twice found a guard UNTESTED while looking correct, and once
// found two tests that PASSED WITH THE FOOTGUN RESTORED because they probed from
// the wrong address. So each mutation below states, before it runs, which test
// must go red and with which message - and a mutation that leaves the suite green
// is a FAILURE OF THIS PROVER, not a curiosity.
//
// ---------------------------------------------------------------------------
// RESTORE SAFETY: TWO LAYERS, AND THE ORDER MATTERS
// ---------------------------------------------------------------------------
// LAYER 1 - SEPARATE BUILD PATHS. Every `forge` call runs under
// `tools/lib/private-artifacts.mjs`, so a mutant compiles into `out-stale-mutants/`
// and NEVER into the repo's `out/`. This is the layer that survives SIGKILL,
// because it is not a handler that has to run - it is where the bytes go. A trap
// cannot answer SIGKILL; a directory does not have to.
//
// LAYER 2 - THE TRAP. `finally`, plus handlers for SIGINT/SIGTERM/uncaught, each
// restoring from the backup and PRINTING WHICH ONE FIRED. Whatever the exit path,
// the last thing printed is the restoration and its verification.
//
// 🔴 AND THE BACKUP IS DELIBERATELY *NOT* GITIGNORED. If this process is killed in
// a way neither layer can catch, the tree is left with a mutated source AND a
// stray `*.mutbak` beside it - two loud lines in `git status` instead of a silent
// one. Hiding the backup would make the failure quieter, which is backwards.
//
// The run ends by asserting the source is byte-identical to its backup AND that
// `git diff --quiet -- src/` is clean. Both, because the first proves this script
// put the file back and the second proves nothing else moved.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import {privateArtifacts, dirFingerprint, repoOutUntouched, REPO_OUT} from "../lib/private-artifacts.mjs";

const TARGET = "src/ArgusV4LaunchToken.sol";
const BACKUP = `${TARGET}.mutbak`;
const SUITE = "test/fork/MeasureStaleConfigCost.t.sol";

const {ENV} = privateArtifacts("stale-mutants");

/// Each case names the verdict it must produce BEFORE it runs.
const CASES = [
  {
    id: "M1",
    what: "the recipient leg is deleted from _update",
    from: "        if (to != address(0)) _trySetShare(tracker, to);",
    to: "        // MUTANT M1: recipient leg deleted",
    mustFail: "test_M1_theGasTable",
    mustSay: "w2w carries no second working leg over a sell",
  },
  {
    id: "M2",
    what: "the sender leg is deleted from _update",
    from: "        if (from != address(0)) _trySetShare(tracker, from);",
    to: "        // MUTANT M2: sender leg deleted",
    mustFail: "test_M1_theGasTable",
    // NOT "shape 3 shows no cost" - and working that out is the point of writing
    // the prediction down first. With the sender leg gone, a sell still makes the
    // RECIPIENT call, which early-outs on the exempt venue for ~9k, so
    // `assertGt(s3, n3)` stays green. What cannot stay green is the comparison of
    // a wallet-to-wallet transfer against a BUY: both are reduced to one
    // established-holder leg and their deltas become equal.
    mustSay: "w2w carries no second working leg over a buy",
  },
  {
    id: "M3",
    what: "a stale config no longer clones a tracker",
    from: "        if (m == RewardMode.NONE) return;",
    to: "        if (m == RewardMode.NONE) return;\n        return; // MUTANT M3: never clone",
    mustFail: "test_S0_aStaleConfigSurvivesIntoALaterLaunch",
    mustSay: "launch 1 has no tracker",
  },
  {
    id: "M4",
    what: "RewardMode.NONE clones a tracker too, so the control arm is not a control",
    from: "        if (m == RewardMode.NONE) return;",
    // Promoted to QUOTE rather than simply falling through: the tracker REFUSES
    // `initialize` with `RewardMode.NONE`, so a bare fall-through reverts the
    // launch and would prove only that the tracker's own guard works. This
    // mutation produces the state the control is actually guarding against - a
    // token that asked for no rewards and got a perfectly valid tracker anyway.
    to: "        if (m == RewardMode.NONE) m = RewardMode.QUOTE; // MUTANT M4",
    mustFail: "setUp",
    mustSay: "the NONE arm cloned a tracker",
  },
];

const original = fs.readFileSync(TARGET, "utf8");
const originalHash = crypto.createHash("sha256").update(original).digest("hex");
fs.writeFileSync(BACKUP, original);

let restoredBy = null;
function restore(who) {
  if (restoredBy) return;
  restoredBy = who;
  fs.writeFileSync(TARGET, fs.readFileSync(BACKUP));
  console.log(`\n*** RESTORED by: ${who}`);
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => { restore(`trap ${sig}`); process.exit(130); });
}
process.on("uncaughtException", (e) => { restore("trap uncaughtException"); console.error(e); process.exit(1); });

function runSuite() {
  try {
    const out = execFileSync("forge", ["test", "--match-path", SUITE, "-j", "4"],
      {encoding: "utf8", env: ENV, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024});
    return {green: true, out};
  } catch (e) {
    return {green: false, out: (e.stdout || "") + (e.stderr || "")};
  }
}

let failures = 0;
const ok = (id, w) => console.log(`  ok   ${id}  ${w}`);
const bad = (id, w) => { console.error(`  FAIL ${id}  ${w}`); failures++; };

const repoOutBefore = dirFingerprint(REPO_OUT);

try {
  console.log(`PROVING the shape assertions in ${SUITE}\n`);
  console.log("BASELINE FIRST. A prover whose baseline is red cannot attribute anything.");
  const base = runSuite();
  if (base.green) ok("B0", "the committed tree is green");
  else { bad("B0", "the COMMITTED tree is red - every verdict below is unattributable"); console.error(base.out.slice(-3000)); }

  for (const c of CASES) {
    const src = fs.readFileSync(BACKUP, "utf8");
    if (!src.includes(c.from)) { bad(c.id, `the anchor is gone from ${TARGET}: ${c.from.trim()}`); continue; }
    fs.writeFileSync(TARGET, src.replace(c.from, c.to));

    const r = runSuite();
    fs.writeFileSync(TARGET, src);

    if (r.green) {
      bad(c.id, `SURVIVED - ${c.what}, and the suite stayed GREEN`);
      continue;
    }
    // 🔴 THE TEST NAME MUST APPEAR ON A `[FAIL` LINE, NOT ANYWHERE IN THE OUTPUT.
    // The first version of this check was `r.out.includes(c.mustFail)`, and forge
    // prints the test name on its `[PASS]` lines too - so the check reported
    // "test:true" for a test that had PASSED, and the only reason the mutation was
    // not scored a survivor is that something ELSE in the file went red. A prover
    // that can be satisfied by a passing test is the defect it exists to find.
    const failLines = r.out.split("\n").filter((l) => l.includes("[FAIL"));
    const hitTest = failLines.some((l) => l.includes(c.mustFail));
    const hitMsg = failLines.some((l) => l.includes(c.mustSay));
    if (hitTest && hitMsg) { ok(c.id, `${c.what} -> ${c.mustFail} red with "${c.mustSay}"`); continue; }

    // 🔴 A MISSED PREDICTION MUST PRINT WHAT ACTUALLY HAPPENED. "died, but not
    // where predicted" is the least useful sentence a prover can emit: it tells
    // the reader a mutation was caught and hides the only fact that would let
    // them fix the prediction. The first version of this file said exactly that,
    // and the next thing anybody did was re-run the mutation by hand.
    const actual = r.out.split("\n").filter((l) => l.includes("[FAIL")).slice(0, 4);
    bad(c.id, `died, but not where predicted (test:${hitTest} message:${hitMsg}) - ${c.what}`);
    for (const l of actual) console.error(`         actual: ${l.trim().slice(0, 220)}`);
  }
} finally {
  restore("finally");
  const now = crypto.createHash("sha256").update(fs.readFileSync(TARGET, "utf8")).digest("hex");
  if (now === originalHash) ok("R1", `${TARGET} is byte-identical to where it started`);
  else bad("R1", `${TARGET} DID NOT RESTORE - recover it from ${BACKUP}`);

  let clean = false;
  try { execFileSync("git", ["diff", "--quiet", "--", "src/"]); clean = true; } catch { clean = false; }
  if (clean) ok("R2", "git diff -- src/ is clean");
  else bad("R2", "git sees a change under src/ - something else moved, or the restore failed");

  if (repoOutUntouched(repoOutBefore)) ok("R3", "the repo's own out/ was never written (layer 1 held)");
  else bad("R3", "THE REPO'S out/ WAS WRITTEN by a mutant build - layer 1 failed");

  if (fs.existsSync(BACKUP) && failures === 0) fs.rmSync(BACKUP);
  else if (fs.existsSync(BACKUP)) console.error(`*** ${BACKUP} LEFT IN PLACE because this run had failures.`);

  console.log(`\n${failures ? "FAILURES: " + failures : `${CASES.length}/${CASES.length} mutants died where predicted; 3/3 restore checks passed.`}`);
  process.exit(failures ? 1 : 0);
}
