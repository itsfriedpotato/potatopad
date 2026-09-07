#!/usr/bin/env node
// EVERY ASSERTION IN THE HOOKED-LINE DEPLOY SCRIPT, SHOWN RED FIRST.
//
// THE DEPLOY SCRIPT IS THE ONE ARTIFACT IN THIS REPOSITORY THAT CANNOT BE
// AUDITED BY READING, BECAUSE ITS FAILURE MODE IS SILENCE. A miswired immutable
// produces a contract that deploys cleanly, passes every test written against
// it, and is wrong forever. So the question is never "is the assertion there" -
// it is "does anything change if the assertion is not there", and only a mutant
// answers that.
//
// Each case below DELETES one assertion from `script/DeployArgusV4Hooked.s.sol`,
// runs the suite, and asserts that the negative control aimed at that assertion
// FAILS - i.e. that a deliberately bad deploy is now accepted - while a control
// that must not move stays green in the same run. The second half is what makes
// each red a statement about the mutation rather than about a broken tree.
//
// 🔴 WHY THIS IS NOT OPTIONAL HERE. An independent audit of the HOOKLESS deploy
// script deleted thirteen of its assertions and NONE turned anything red, and
// the report's headline said "every assertion has been shown to fire" over that.
// Among the thirteen was the read-back of the only permanent value on the set
// for which zero is legal. Two instruments, one blind spot. This file is the
// answer to that, for the hooked line, written before the claim rather than
// after it.
//
// ---------------------------------------------------------------------------
// RESTORE SAFETY IS BUILT BEFORE THE FIRST MUTANT, NOT AFTER THE FIRST LOSS.
// ---------------------------------------------------------------------------
// This program has twice lost work to a mutation left applied - once to a stale
// /tmp backup, once to a crash - and has had six left-applied mutations in all.
// The restore path here is defended five ways and each defends against a
// different failure:
//
//   1. BACKUPS SIT BESIDE THE FILE, never in /tmp.
//   2. A STALE `.mutbak` ANYWHERE IN THE MUTABLE TREE IS A HARD REFUSAL before
//      any case runs. A leaked backup means a previous run did not restore, and
//      continuing would compare a mutant against a mutant.
//   3. THE UNDO IS DEFINED BEFORE THE FIRST EDIT and runs if an edit fails
//      part-way.
//   4. PROCESS-LEVEL TRAPS. `exit`, SIGINT, SIGTERM and an uncaught exception
//      all run the same restore. A trap cannot answer SIGKILL, which is why
//      defence 5 exists and why the artifacts live somewhere else.
//
//      🔴 AND ON WINDOWS THE SIGNAL HALF OF DEFENCE 4 DOES NOT WORK. MEASURED,
//      not inferred: `prove-restore-safety.sh` was run on win32 and its `signal`
//      mode fails. Windows has no POSIX signals, so `process.kill(pid, "SIGINT")`
//      against your own pid terminates the process rather than delivering
//      anything JavaScript can catch. No trap runs - not the SIGINT handler and
//      not the `exit` one - so BOTH the mutation and its `.mutbak` are left on
//      disk. The mutation left behind in that run was
//      `INTENDED_TREASURY_BPS = 1_000` edited to `1_001`, which is exactly the
//      silent permanent value this whole script exists to defend, so the hazard
//      is not academic.
//
//      WHAT STILL HOLDS, and it is why this is a note rather than a stop: the
//      leak is LOUD on the next run. Defence 2 finds the `.mutbak` and refuses
//      before mutating anything, confirmed on the same machine. The `crash` and
//      `exit` modes both pass on Windows, and a run that ENDS NORMALLY restores
//      through defence 4's `exit` trap and reports defence 5's git check, which
//      is what both full runs on this branch did.
//
//      SO, ON WINDOWS: do not Ctrl+C this program. If you do, run `git status`
//      before anything else and restore the script from git.
//   5. VERIFIED, NOT ASSUMED. Every file's sha256 is recorded before anything is
//      touched and re-checked after every case AND at exit; the final check also
//      asks git whether any tracked file is modified.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SCRIPT = "script/DeployArgusV4Hooked.s.sol";

const MUTABLE = [SCRIPT];
const SWEEP_DIRS = ["script", "src", "test/unit", "test/fork"];

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const short = (h) => h.slice(0, 16);

// -- 2. stale-backup sweep, before anything -----------------------------------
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

// -- 5. pristine record --------------------------------------------------------
const pristine = new Map(MUTABLE.map((p) => [p, sha(p)]));

// -- 4. process-level traps ----------------------------------------------------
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

// ONE BACKUP PER FILE, NOT ONE PER EDIT. `MP11` is the two-edit-one-file case
// here - it moves the reviewed constant AND deletes the check that compares it -
// and counting edits where files were meant makes such a case refuse itself.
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
  // -- 3. undo defined BEFORE the first edit ----------------------------------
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

// 🔴 THE MUTANTS COMPILE SOMEWHERE ELSE. SEPARATE BUILD PATHS ARE THE LAYER THAT
// HAS SAVED THIS PROGRAM EVERY TIME A MUTATION RUN DIED BADLY.
//
// `foundry.toml` sets no `paths.artifacts` and no `cache_path`, so without this
// every mutation would compile into the SAME `out/` and `cache/` the ordinary
// suite reads. The window is bounded - Foundry keys its cache on source content
// hash, so the next plain `forge build` self-heals - but a killed run must not be
// able to leave anything behind that another instrument calls clean. A trap
// cannot answer SIGKILL; a separate directory does not need to.
const MUT_ENV = {
  ...process.env,
  FOUNDRY_OUT: "out-deploy-mutants",
  FOUNDRY_CACHE_PATH: "cache-deploy-mutants",
};

// 🔴 TWO PATHS, AND THE SECOND ONE IS NOT A UNIT-TEST DIRECTORY BY ACCIDENT.
//
// Every negative control for this script used to live in one fork file, so the
// path was a single literal. `test/unit/DeployHookedDevBuyLibrary.t.sol` broke
// that: the guard on the DELEGATECALL library needs no chain state at all, and
// putting it behind an RPC would have meant `make verify` - which does not run
// fork tests - staying blind to the exact class of defect the guard closes.
//
// It cost a debugging round to find. `--match-path` and `--match-contract` are
// an AND, so a case naming a contract outside the single path selected ZERO
// tests, and zero tests reads as "every mustFail did not fail AND every mustPass
// did not stay green" - a WEAK verdict about the guard rather than a NOT_APPLIED
// verdict about the harness. If a future case reports every one of its tests
// missing at once, look here before looking at the mutation.
const MATCH_PATHS = "test/{fork/DeployArgusV4HookedScript.t.sol,unit/DeployHookedDevBuyLibrary.t.sol}";

function runTests(matchContract, matchTest) {
  const args = [
    "test", "--match-path", MATCH_PATHS,
    "--match-contract", matchContract, "--threads", "1", "-vv",
  ];
  if (matchTest) args.push("--match-test", matchTest);
  try {
    const out = execFileSync("forge", args, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: MUT_ENV,
      maxBuffer: 64 * 1024 * 1024,
    });
    return {failed: false, out};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

// A COMPILE FAILURE IS NOT A DEAD MUTANT. A mutation that does not compile proves
// nothing about the test - it proves the mutation was malformed.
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

// ---------------------------------------------------------------------------
// SELF-TEST: PROVE THE RESTORE PATH BEFORE TRUSTING IT.
// ---------------------------------------------------------------------------
// The five defences above are claims until something demonstrates them. These
// modes apply a REAL mutation to the REAL script and then end the process the two
// ways that have actually cost this program work, so `prove-restore-safety.sh`
// can check the file came back - from outside the process being tested.
const selfTest = (process.argv.find((a) => a.startsWith("--self-test=")) || "").split("=")[1];
if (selfTest) {
  const undo = apply([[SCRIPT,
    "    uint16 internal constant INTENDED_TREASURY_BPS = 1_000;",
    "    uint16 internal constant INTENDED_TREASURY_BPS = 1_001;"]]);
  liveUndo = undo;
  if (sha(SCRIPT) === pristine.get(SCRIPT)) {
    console.error("SELF-TEST BROKEN: the mutation did not change the file.");
    process.exit(4);
  }
  console.log(`self-test ${selfTest}: mutation applied, ${SCRIPT} is now ${short(sha(SCRIPT))}`);
  if (selfTest === "crash") throw new Error("deliberate crash with a mutant applied");
  if (selfTest === "signal") {
    // The signal is delivered asynchronously, so the process has to reach the
    // event loop for the handler to run. Without this timer the script falls
    // through to `process.exit`, the `exit` trap restores, and the run would
    // report the SIGINT path proven when SIGINT never ran it - the exact shape of
    // instrument defect this harness exists to catch.
    process.kill(process.pid, "SIGINT");
    setTimeout(() => { console.error("SELF-TEST BROKEN: SIGINT never arrived."); process.exit(5); }, 5000);
    await new Promise(() => {});
  }
  if (selfTest === "exit") process.exit(7);
  console.error(`unknown self-test mode ${selfTest}`);
  process.exit(4);
}

const CASES = JSON.parse(fs.readFileSync(new URL("./mutants.json", import.meta.url), "utf8"));
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").split("=")[1];
const RUN = only ? CASES.filter((c) => only.split(",").includes(c.id)) : CASES;

console.log(`hooked-line DEPLOY SCRIPT mutation prover: ${RUN.length} cases`);
for (const [p, h] of pristine) console.log(`  pristine ${p} ${short(h)}`);
console.log("");

let failures = 0;
for (const c of RUN) {
  process.stdout.write(`[${c.id}] ${c.why}\n`);
  let undo;
  try {
    undo = apply(c.edits.map((e) => [e[0], e[1], e[2]]));
  } catch (e) {
    console.error(`  ANCHOR FAILED: ${e.message}`);
    failures++;
    continue;
  }
  liveUndo = undo;

  const r = runTests(c.contract, c.matchTest || null);

  liveUndo = null;
  undo();

  if (!verifyPristine(c.id)) { failures++; continue; }

  if (isCompileFailure(r.out)) {
    console.error(`  DID NOT COMPILE - the mutant is malformed, not the test weak.`);
    console.error(r.out.split("\n").filter((l) => /Error|-->/.test(l)).slice(0, 6).join("\n"));
    failures++;
    continue;
  }

  let bad = [];
  for (const t of c.mustFail) {
    if (!new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not fail`);
  }
  for (const t of c.mustPass || []) {
    if (!new RegExp(`\\[PASS\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not stay green`);
  }
  // RED FOR THE RIGHT REASON.
  if (c.mustSay && c.mustSay.length) {
    if (!c.mustSay.some((m) => r.out.includes(m))) {
      bad.push(`none of the expected assertion messages appeared`);
    }
  }

  if (bad.length) {
    console.error(`  WEAK: ${bad.join("; ")}`);
    failures++;
  } else {
    console.log(`  ok - ${c.mustFail.length} red, ${(c.mustPass || []).length} held green\n`);
  }
}

if (!verifyPristine("FINAL")) failures++;

// The last word is git's, not this script's. A file this harness never knew about
// being modified is something only git can see.
try {
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "src", "script", "test", "tools"],
    {encoding: "utf8"}).split("\n").filter((l) => l.trim() && !l.startsWith("??"));
  if (dirty.length) {
    console.error(`\n*** FINAL: git reports tracked files modified:\n${dirty.join("\n")}`);
    failures++;
  } else {
    console.log("FINAL: git reports no tracked file modified.");
  }
} catch (e) {
  console.error(`*** FINAL: could not ask git (${e.message})`);
  failures++;
}

console.log(`\n${RUN.length - failures}/${RUN.length} cases proved the assertion.`);
process.exit(failures ? 1 : 0);
