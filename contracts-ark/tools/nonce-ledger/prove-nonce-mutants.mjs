#!/usr/bin/env node
// THE TWO NONCE INSTRUMENTS, SHOWN RED FIRST.
//
// `test/VerifyNonceLedger.t.sol` and `test/fork/VerifyLockerNonce.t.sol` were
// written to settle F-3: CREATE2 consumes the creator's nonce, so the first
// locker is at nonce 4 and not the 2 the report named. Their mutation evidence
// existed - eleven cases, each run - but it was driven from a THROWAWAY HARNESS
// and survives only as prose in a commit message. That is an assertion about a
// measurement, not a measurement anybody else can make. This file is that
// harness, committed, so the claim is reproducible from the tree instead of from
// a sentence.
//
// 🔴 WHY THESE TWO FILES NEED A PROVER MORE THAN MOST. Both are SOLVERS: they
// search every nonce for the one whose derived address matches, rather than
// asserting a number. That is the right shape - it is what lets one file report
// 4 here and 3 on the frozen line without being edited - and it is also the
// shape that fails silently. A solver stuck on a constant passes every positive
// assertion in both files (F8), and a solver stuck on NOT FOUND passes every
// "is at no nonce" assertion in the fork file (F4/U5). Neither shows up as
// anything but green. The controls that catch them are the whole value of the
// files, so the controls are what this proves.
//
// TWO LANES, AND ONLY ONE OF THEM IS IN `make prove`.
//
//   UNIT (U1-U5)  `VerifyNonceLedgerTest`. No RPC, no fork. This is the default
//                 and it is what `make prove` runs.
//   FORK (F1-F8)  `VerifyLockerNonceTest`. Needs ARC_RPC_URL and a live Arc
//                 fork, and each case is a full launch. Behind `--fork`.
//
// The split follows this tree's existing convention rather than inventing one:
// `prove-blob-mutants.mjs` is in `make prove` because it is seconds and needs no
// network, and the fork-bound `prove-hooked-mutants.mjs` is in no target at all.
// A fork lane in `make prove` would also put a make target at the mercy of
// `rpc.arc-scan.org`, which answers `edge_rate_limited` under exactly this
// access pattern - and a rate-limited fork failure reads EXACTLY like a mutant
// nothing catches. That was measured on this branch, not anticipated.
//
// 🔴 F2 AND F6 ARE DELIBERATELY ABSENT AND THAT IS A DISCLOSED GAP. The obvious
// source-side attacks on the three "must be at NO nonce" assertions - plain-
// CREATE the splitter (F2), give every launch one fixed locker slot (F6) - do
// go red, and they go red for a reason they do not name: the hook is mined
// against the PREDICTED splitter address, so a splitter that moves reverts the
// launch before any assertion is reached. Red for the wrong reason is not
// evidence, so they are recorded here and not counted. F7 is what carries those
// three assertions instead, from the test side, where nothing reverts first.
//
// 🔴 PROVED ABLE TO FAIL, WHICH IS THE ONLY THING THAT MAKES THE GREEN WORTH
// PRINTING. A prover that cannot go red is the defect it exists to catch, one
// level up. Measured, by weakening the instrument rather than the mutant: in
// `test/VerifyNonceLedger.t.sol`, U1's sole catcher
//
//     assertEq(n1 - n0, 1, "a high-level CREATE2 did not consume a nonce")
//
// was changed to `assertGe(n1, n0, ...)`, which is still true when the nonce
// does not move at all. U1 then SURVIVED and this file reported
//
//     WEAK: test_P1_create2ConsumesTheCreatorsNonce did not fail;
//           none of the expected messages appeared: a high-level CREATE2 ...
//
// and EXITED 1. U2, the untouched sibling, stayed `ok` in the same run - which
// is what says the defang was surgical rather than a broken suite. Restoring the
// one line returned it to exit 0. Both directions were run; neither is inferred.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING - it edits
// tracked sources under src/ and test/ transiently.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// Everything any case may touch. Listed rather than derived from the manifest so
// that a case naming a file nobody remembered is a refusal, not a silent widening
// of what this program is allowed to write to.
const MUTABLE = [
  "src/ArgusV4HookedPortal.sol",
  "src/ArgusV4HookedLocker.sol",
  "test/VerifyNonceLedger.t.sol",
  "test/fork/VerifyLockerNonce.t.sol",
];
const SWEEP_DIRS = ["src", "test", "test/fork"];

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const short = (h) => h.slice(0, 16);

// -- stale-backup sweep, before anything --------------------------------------
for (const dir of SWEEP_DIRS) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(".mutbak")) {
      console.error(`\n*** STALE BACKUP ${path.join(dir, f)} - a previous run did not restore.`);
      console.error(`*** Compare it against the working file, then delete it. Refusing to run.\n`);
      process.exit(3);
    }
  }
}

const pristine = new Map(MUTABLE.map((p) => [p, sha(p)]));

// -- process-level traps -------------------------------------------------------
// Borrowed verbatim from `prove-blob-mutants.mjs`, which borrowed them from
// `prove-hooked-mutants.mjs`, which grew them after two incidents in which a
// mutation was left applied to a tracked source file.
let liveUndo = null;
function emergencyRestore(why) {
  if (liveUndo) {
    console.error(`\n*** ${why} WITH A MUTANT APPLIED - restoring.`);
    try { liveUndo(); } catch (e) { console.error(`*** RESTORE FAILED: ${e.message}`); }
    liveUndo = null;
  }
  for (const dir of SWEEP_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".mutbak")) continue;
      const bak = path.join(dir, f);
      const orig = bak.slice(0, -".mutbak".length);
      console.error(`*** sweeping ${bak} -> ${orig}`);
      fs.copyFileSync(bak, orig);
      fs.unlinkSync(bak);
    }
  }
}
process.on("SIGINT", () => { emergencyRestore("TRAP=SIGINT INTERRUPTED"); process.exit(130); });
process.on("SIGTERM", () => { emergencyRestore("TRAP=SIGTERM TERMINATED"); process.exit(143); });
process.on("uncaughtException", (e) => {
  emergencyRestore(`TRAP=uncaughtException ${e && e.message}`);
  console.error(e);
  process.exit(1);
});
process.on("exit", () => emergencyRestore("TRAP=exit EXITING"));

function apply(edits) {
  const backups = [];
  const seen = new Set();
  for (const [p] of edits) {
    if (!MUTABLE.includes(p)) throw new Error(`REFUSING: ${p} is not in MUTABLE`);
    const bak = p + ".mutbak";
    if (seen.has(p)) continue;
    if (fs.existsSync(bak)) throw new Error(`REFUSING: ${bak} exists`);
    fs.copyFileSync(p, bak);
    backups.push([p, bak]);
    seen.add(p);
  }
  const undo = () => {
    for (const [p, bak] of backups) {
      if (fs.existsSync(bak)) { fs.copyFileSync(bak, p); fs.unlinkSync(bak); }
    }
  };
  try {
    for (const [p, from, to] of edits) {
      const s = fs.readFileSync(p, "utf8");
      const n = s.split(from).length - 1;
      if (n !== 1) throw new Error(`MUTANT NOT APPLIED to ${p}: anchor matched ${n} times, expected 1`);
      fs.writeFileSync(p, s.replace(from, to));
    }
  } catch (e) { undo(); throw e; }
  return undo;
}

// Private artifact + cache dirs, so a run killed between foundry's artifact write
// and its cache write cannot leave a poisoned artifact where the ordinary suite
// reads one. Both are gitignored alongside the other `out-*`/`cache-*` pairs.
const MUT_ENV = {
  ...process.env,
  FOUNDRY_OUT: "out-nonce-mutants",
  FOUNDRY_CACHE_PATH: "cache-nonce-mutants",
};

function runTests(suite) {
  const args = ["test", "--match-contract", suite, "--threads", "1", "-vv"];
  try {
    return {failed: false, out: execFileSync("forge", args, {
      encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: MUT_ENV,
    })};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

const SETUP_DIED = /\[FAIL[^\]]*\]\s*setUp\(\)/;

// A COMPILE FAILURE IS NOT A DEAD MUTANT. It proves the mutation was malformed,
// not that the test is strong. Checked for by name.
function isCompileFailure(out) {
  return /Compiler run failed|Error \(\d+\):|Stack too deep/.test(out);
}

// 🔴 AND NEITHER IS A RATE-LIMITED ENDPOINT, WHICH IS THE FORK LANE'S VERSION OF
// THE SAME MISTAKE. `rpc.arc-scan.org` answers 429 `edge_rate_limited` under
// repeated fork instantiation; foundry surfaces it as `EVM error; database
// error: failed to get account for 0x...`, every test in the suite goes red, and
// a checker that only asks "did mustFail go red" reports a PASS. Measured on this
// branch: four suites back to back produced exactly that. It is a hard refusal
// rather than a warning, because the alternative is a green transcript.
function isRateLimited(out) {
  return /edge_rate_limited|rate limiting requests|database error: failed to get account/.test(out);
}

function verifyPristine(label) {
  let ok = true;
  for (const [p, h] of pristine) {
    const now = sha(p);
    if (now !== h) {
      console.error(`*** ${label}: ${p} DID NOT RESTORE (${short(h)} -> ${short(now)})`);
      ok = false;
    }
  }
  return ok;
}

// ------------------------------------------------------------------- args --
const ARGS = process.argv.slice(2);
if (ARGS.some((a) => a === "--help" || a === "-h")) {
  console.log("prove-nonce-mutants - defang the two F-3 nonce instruments one way at a");
  console.log("                      time and require each defanging to be caught.");
  console.log("");
  console.log("  (no flags)          the UNIT lane only: U1-U5, VerifyNonceLedgerTest.");
  console.log("                      No RPC, no fork. This is what `make prove` runs.");
  console.log("  --fork              ALSO run F1-F8 against VerifyLockerNonceTest.");
  console.log("                      Needs ARC_RPC_URL and a live Arc fork.");
  console.log("  --only=ID[,ID...]   run only these cases. An unknown id is fatal.");
  console.log("  --help, -h          this text");
  console.log("");
  console.log("It EDITS tracked files under src/ and test/ transiently and restores them,");
  console.log("including on SIGINT. Do not run anything else against this tree while it runs.");
  process.exit(0);
}
const UNKNOWN = ARGS.filter((a) => a !== "--fork" && !a.startsWith("--only="));
if (UNKNOWN.length) {
  console.error(`*** unrecognised argument(s): ${UNKNOWN.join(", ")}`);
  console.error("    Refusing to run. This program edits tracked source files, so an");
  console.error("    argument it does not understand must not fall through to a real run.");
  process.exit(3);
}
const WANT_FORK = ARGS.includes("--fork");

// The repo root contains a space ("Agent Mac"), so the manifest is resolved with
// fileURLToPath and never with `new URL(...).pathname`, which percent-encodes it
// and produces an ENOENT that reads like a missing file. See CLAUDE.md.
const MANIFEST = path.join(path.dirname(fileURLToPath(import.meta.url)), "mutants.json");
const ALL_CASES = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));

const only = new Set(
  (ARGS.find((a) => a.startsWith("--only=")) || "").split("=").slice(1).join("=")
    .split(",").map((x) => x.trim()).filter(Boolean)
);
if (only.size) {
  const known = new Set(ALL_CASES.map((c) => c.id));
  const unknown = [...only].filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(`*** --only names ${unknown.length} id(s) not in the manifest: ${unknown.join(", ")}`);
    console.error("    Refusing to run. A filter that matches nothing exits 0 and reads as a pass.");
    process.exit(3);
  }
}

let CASES = ALL_CASES.filter((c) => WANT_FORK || !c.fork);
if (only.size) CASES = ALL_CASES.filter((c) => only.has(c.id));

// A LANE THAT SELECTS NOTHING IS A REFUSAL, NOT A PASS. `--only=F1` without
// `--fork` would otherwise print 0/0 and exit 0.
if (!CASES.length) {
  console.error("*** no cases selected. Refusing: an empty run exits 0 and reads as a pass.");
  process.exit(3);
}
const skipped = ALL_CASES.length - CASES.length;

console.log(`nonce-ledger mutation prover: ${CASES.length} cases`
  + (skipped ? `  (${skipped} NOT RUN` + (WANT_FORK || only.size ? "" : " - the FORK lane; pass --fork") + ")" : ""));
for (const [p, h] of pristine) console.log(`  pristine ${p} ${short(h)}`);
console.log("");

// The closing git check compares against the PRE-RUN status, not against clean,
// so this can be run while the change it proves is being written.
const gitStatus = () =>
  execFileSync("git", ["status", "--porcelain", "--", "src", "test", "tools"], {encoding: "utf8"})
    .split("\n").filter((l) => l.trim()).sort().join("\n");
const GIT_BEFORE = gitStatus();

// THE BASELINE IS MEASURED, NOT ASSUMED, AND ONCE PER SUITE.
const SUITES = [...new Set(CASES.map((c) => c.suite))];
for (const suite of SUITES) {
  const r = runTests(suite);
  if (isRateLimited(r.out)) {
    console.error(`*** BASELINE for ${suite} HIT THE RPC RATE LIMIT. Not a result. Wait and retry.`);
    process.exit(2);
  }
  const m = r.out.match(/(\d+) tests passed, 0 failed/);
  if (!m || r.failed) {
    console.error(`*** BASELINE IS NOT GREEN for ${suite}. Every red below would be meaningless.`);
    console.error(r.out.split("\n").slice(-25).join("\n"));
    process.exit(2);
  }
  console.log(`baseline ${suite}: ${m[1]} tests passed, 0 failed`);
}
console.log("");

let failures = 0;
let caseFailures = 0;
for (const c of CASES) {
  process.stdout.write(`[${c.id}] ${c.why}\n`);

  // The mutated value is printed BEFORE anything is scored: a case that did not
  // apply and a case nothing catches produce byte-identical green, so the log
  // carries what actually changed on disk.
  console.log(`  scored against  ${c.suite}${c.fork ? "   (FORK)" : ""}`);
  for (const [f, from, to] of c.edits) {
    console.log(`  mutating ${f}`);
    console.log(`      from  ${JSON.stringify(from.length > 110 ? from.slice(0, 110) + "..." : from)}`);
    console.log(`      to    ${JSON.stringify(to.length > 110 ? to.slice(0, 110) + "..." : to)}`);
  }

  let undo;
  try {
    undo = apply(c.edits.map((e) => [e[0], e[1], e[2]]));
  } catch (e) {
    console.error(`  ANCHOR FAILED: ${e.message}`);
    failures++; caseFailures++;
    continue;
  }
  liveUndo = undo;
  const r = runTests(c.suite);
  liveUndo = null;
  undo();

  if (!verifyPristine(c.id)) { failures++; caseFailures++; continue; }

  if (isCompileFailure(r.out)) {
    console.error(`  DID NOT COMPILE - the mutant is malformed, not the test weak.`);
    console.error(r.out.split("\n").filter((l) => /Error|-->/.test(l)).slice(0, 6).join("\n"));
    failures++; caseFailures++;
    continue;
  }
  if (isRateLimited(r.out)) {
    console.error(`  RPC RATE LIMITED - this is NOT a dead mutant and is NOT scored. Retry later.`);
    failures++; caseFailures++;
    continue;
  }

  const bad = [];
  if (SETUP_DIED.test(r.out)) {
    bad.push("setUp failed - every case here is meant to survive setUp and be caught by an assertion");
  }
  for (const t of c.mustFail || []) {
    if (!new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not fail`);
  }
  for (const t of c.mustPass || []) {
    if (!new RegExp(`\\[PASS\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not stay green`);
  }

  // RED FOR THE RIGHT REASON. At least one named string must appear, or the run
  // went red for something with nothing to do with the property. This is the
  // check that separates "the solver is defanged" from "the fork fell over".
  if (c.mustSay && c.mustSay.length) {
    if (!c.mustSay.some((m) => r.out.includes(m))) {
      bad.push(`none of the expected messages appeared: ${c.mustSay.join(" | ")}`);
    }
  }

  if (bad.length) {
    console.error(`  WEAK: ${bad.join("; ")}`);
    failures++; caseFailures++;
  } else {
    console.log(`  ok - ${(c.mustFail || []).length} red, ${(c.mustPass || []).length} held green`
      + `, named: ${JSON.stringify((c.mustSay || [])[0] || "")}\n`);
  }
}

if (!verifyPristine("FINAL")) failures++;

try {
  const after = gitStatus();
  if (after !== GIT_BEFORE) {
    console.error(`\n*** FINAL: git status CHANGED across this run.`);
    console.error(`    before:\n${GIT_BEFORE || "      (clean)"}`);
    console.error(`    after:\n${after || "      (clean)"}`);
    failures++;
  } else {
    console.log(`FINAL: git status is unchanged across the run${GIT_BEFORE ? " (tree was already dirty; that is recorded, not required)" : " (tree clean)"}.`);
  }
} catch (e) {
  console.error(`*** FINAL: could not ask git (${e.message})`);
  failures++;
}

console.log(`\n${CASES.length - caseFailures}/${CASES.length} cases proved the instrument`
  + (skipped ? `  (${skipped} not run)` : "") + ".");
if (skipped && !WANT_FORK && !only.size) {
  console.log(`The FORK lane is NOT covered by this exit code. Run with --fork.`);
}
process.exit(failures ? 1 : 0);
