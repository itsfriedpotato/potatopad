#!/usr/bin/env node
// THE HOOK-BLOB EXTRACTION, SHOWN RED FIRST.
//
// `test/PortalHookBlobIdentity.t.sol` asserts that moving the hook's creation
// code out of the Portal's runtime changed NOTHING about the bytes the Portal
// hands to CREATE2. An invariance test is the easiest kind of test to write
// vacuously: a body that always returns the same thing as itself passes every
// equality in that file. So each case here breaks the extraction in ONE way and
// requires the named tests to go red - and requires the tests that must NOT move
// to stay green in the same run, which is what makes the red a statement about
// the mutation rather than about a broken tree.
//
// 🔴 TWO INSTRUMENTS ARE UNDER TEST HERE, NOT ONE, AND THE MANIFEST SAYS WHICH
// CATCHES WHICH. The Portal's CONSTRUCTOR checks the store two ways before it
// records the address; the identity SUITE checks the bytes the reader produces.
// A mutation that dies in the constructor never reaches the suite, and a
// mutation the constructor cannot see is exactly what the suite is for. Cases
// that kill in the constructor set `killedInConstructor` and are asserted by the
// error NAME, so "the deploy failed" cannot be confused with "the deploy failed
// for the reason claimed".
//
// SECONDS, NOT HOURS. Every case runs one unit suite with no RPC and no fork,
// which is the difference between a mutation run that is made and one that is
// described. `tools/hooked-line/prove-hooked-mutants.mjs` is the several-hour
// fork-bound sibling this borrows its restore machinery from, verbatim, because
// that machinery was written after two separate incidents in which a mutation
// was left applied to a tracked source file.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const PORTAL = "src/ArgusV4HookedPortal.sol";
const MUTABLE = [PORTAL];
const SWEEP_DIRS = ["src", "test", "test/unit", "test/fork"];
// THE SUITE A CASE IS SCORED AGAINST, and it is per-case since the guard
// mutants landed. AUDIT F-7 noted that this prover's greens are statements about
// the ELEVEN tests in `PortalHookBlobIdentityTest`, not about the 614-test
// suite. That is still true and it is now explicit: every case names the suite
// it was scored against, and the banner prints it.
//
// 🔴 THE SUITES ARE NOT MERGED INTO ONE `--match-contract` REGEX, AND THE REASON
// IS A FALSE VERDICT THAT WOULD HAVE FOLLOWED. `killedInConstructor` asserts
// that NO test passed, because every test in the identity suite deploys a Portal
// in `setUp` and a refusing constructor takes all of them. The guard suite's
// source-pin tests deploy no Portal in `setUp`, so under MB1 they would pass
// while the identity suite died - and the checker would report "a test still
// passed - the constructor did not refuse" about a constructor that refused
// exactly as designed. Scoring each case against one suite keeps that signal
// meaningful.
const DEFAULT_SUITE = "PortalHookBlobIdentityTest";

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

// The mutants compile into their OWN artifact and cache directories, so a run
// killed between foundry's artifact write and its cache write cannot leave a
// poisoned artifact where the ordinary suite reads one. See
// `tools/lib/private-artifacts.mjs` for the measurement that motivated this.
const MUT_ENV = {
  ...process.env,
  FOUNDRY_OUT: "out-blob-mutants",
  FOUNDRY_CACHE_PATH: "cache-blob-mutants",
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

// 🔴 WHAT FOUNDRY ACTUALLY PRINTS WHEN A `setUp` REVERTS, MEASURED RATHER THAN
// REMEMBERED. This was first written as `/setup failed/i` - which is what forge
// prints when a setUp reverts inside a FORK - and every constructor-killed case
// reported "setUp did not fail - the constructor accepted the mutant" while the
// constructor was in fact refusing exactly as designed. The real line is
//
//     [FAIL: HookStoreUnreadable()] setUp() (gas: 0)
//
// so the harness was reporting a WEAK TEST when the fault was in the harness.
// Three of seven cases were wrong that way on the first run.
const SETUP_DIED = /\[FAIL[^\]]*\]\s*setUp\(\)/;

// A COMPILE FAILURE IS NOT A DEAD MUTANT. It proves the mutation was malformed,
// not that the test is strong. Checked for by name.
function isCompileFailure(out) {
  return /Compiler run failed|Error \(\d+\):|Stack too deep/.test(out);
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

const ARGS = process.argv.slice(2);
if (ARGS.some((a) => a === "--help" || a === "-h")) {
  console.log("prove-blob-mutants - break the hook-blob extraction one way at a time");
  console.log("                     and prove an instrument catches each one.");
  console.log("");
  console.log("  --only=ID[,ID...]   run only these cases. An unknown id is fatal.");
  console.log("  --help, -h          this text");
  console.log("");
  console.log("It EDITS src/ArgusV4HookedPortal.sol transiently and restores it, including");
  console.log("on SIGINT. Do not run anything else against this tree while it runs.");
  process.exit(0);
}
const UNKNOWN = ARGS.filter((a) => !a.startsWith("--only="));
if (UNKNOWN.length) {
  console.error(`*** unrecognised argument(s): ${UNKNOWN.join(", ")}`);
  console.error("    Refusing to run. This program edits a tracked source file, so an");
  console.error("    argument it does not understand must not fall through to a real run.");
  process.exit(3);
}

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
const CASES = only.size ? ALL_CASES.filter((c) => only.has(c.id)) : ALL_CASES;

console.log(`blob-extraction mutation prover: ${CASES.length} cases`
  + (only.size ? ` (SUBSET of ${ALL_CASES.length})` : ""));
for (const [p, h] of pristine) console.log(`  pristine ${p} ${short(h)}`);
console.log("");

// 🔴 THE CLOSING GIT CHECK COMPARES AGAINST THE PRE-RUN STATUS, NOT AGAINST
// CLEAN. Requiring a clean tree at the end means this harness cannot be run
// while the change it is proving is being written - which is the only time
// anybody runs it. What matters is that the run changed nothing, and that is a
// DIFFERENCE, not an absolute. `verifyPristine` above is the sha-level check;
// this is the one that can see a file the harness never knew about.
const gitStatus = () =>
  execFileSync("git", ["status", "--porcelain", "--", "src", "test", "tools"], {encoding: "utf8"})
    .split("\n").filter((l) => l.trim()).sort().join("\n");
const GIT_BEFORE = gitStatus();

// THE BASELINE IS MEASURED, NOT ASSUMED, AND ONCE PER SUITE. If a suite is not
// green before the first mutation, every red below it means nothing. A case
// scored against a suite whose baseline was never taken is refused rather than
// run: an unmeasured baseline is exactly how "3 red" stops being a statement
// about the mutation.
const SUITES = [...new Set(CASES.map((c) => c.suite || DEFAULT_SUITE))];
for (const suite of SUITES) {
  const r = runTests(suite);
  const green = /(\d+) tests passed, 0 failed/.test(r.out) && !r.failed;
  if (!green) {
    console.error(`*** BASELINE IS NOT GREEN for ${suite}. Every red below would be meaningless.`);
    console.error(r.out.split("\n").slice(-25).join("\n"));
    process.exit(2);
  }
  const m = r.out.match(/(\d+) tests passed, 0 failed/);
  console.log(`baseline ${suite}: ${m[1]} tests passed, 0 failed`);
}
console.log("");

let failures = 0;
let caseFailures = 0;
for (const c of CASES) {
  const suite = c.suite || DEFAULT_SUITE;
  process.stdout.write(`[${c.id}] ${c.why}\n`);

  // 🔴 THE MUTATED VALUE IS PRINTED BEFORE ANYTHING IS SCORED. A case that did
  // not apply and a case nothing catches produce byte-identical green, so the
  // log has to carry what actually changed on disk. `apply` already refuses an
  // anchor that does not match exactly once; this is what a reader sees when it
  // DID match, so "the mutant ran" is read off the transcript rather than
  // assumed from the absence of an error.
  for (const [f, from, to] of c.edits) {
    console.log(`  scored against  ${suite}`);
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
  const r = runTests(suite);
  liveUndo = null;
  undo();

  if (!verifyPristine(c.id)) { failures++; caseFailures++; continue; }

  if (isCompileFailure(r.out)) {
    console.error(`  DID NOT COMPILE - the mutant is malformed, not the test weak.`);
    console.error(r.out.split("\n").filter((l) => /Error|-->/.test(l)).slice(0, 6).join("\n"));
    failures++; caseFailures++;
    continue;
  }

  const bad = [];

  // A case that dies in the Portal's CONSTRUCTOR takes the whole suite with it,
  // because every test in it deploys a Portal in `setUp`. That is a kill, and it
  // is the kill the constructor guards are FOR - but "everything is red" is a
  // weak signal on its own, so the error NAME is required as well.
  if (c.killedInConstructor) {
    if (!SETUP_DIED.test(r.out)) bad.push("setUp did not fail - the constructor accepted the mutant");
    if (/\[PASS\]/.test(r.out)) bad.push("a test still passed - the constructor did not refuse");
  } else {
    if (SETUP_DIED.test(r.out)) {
      bad.push("setUp failed - this case is meant to survive construction and be caught by the suite");
    }
    for (const t of c.mustFail || []) {
      if (!new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not fail`);
    }
    for (const t of c.mustPass || []) {
      if (!new RegExp(`\\[PASS\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not stay green`);
    }
  }

  // RED FOR THE RIGHT REASON. At least one named string must appear, or the run
  // went red for something that has nothing to do with the property.
  if (c.mustSay && c.mustSay.length) {
    if (!c.mustSay.some((m) => r.out.includes(m))) {
      bad.push(`none of the expected messages appeared: ${c.mustSay.join(" | ")}`);
    }
  }

  if (bad.length) {
    console.error(`  WEAK: ${bad.join("; ")}`);
    failures++; caseFailures++;
  } else {
    const how = c.killedInConstructor
      ? `killed in the constructor (${(c.mustSay || []).join(", ")})`
      : `${(c.mustFail || []).length} red, ${(c.mustPass || []).length} held green`;
    console.log(`  ok - ${how}\n`);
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

console.log(`\n${CASES.length - caseFailures}/${CASES.length} cases proved the guard`
  + (only.size ? ` (SUBSET of ${ALL_CASES.length}: ${[...only].join(", ")}).` : "."));
process.exit(failures ? 1 : 0);
