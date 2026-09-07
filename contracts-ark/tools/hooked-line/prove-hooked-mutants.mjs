#!/usr/bin/env node
// EVERY GUARD ON THE HOOKED LINE, SHOWN RED FIRST.
//
// A test that has never been red is not a test. Each case below applies a
// transient mutation to a guard, runs the suite, and asserts that the named
// tests FAIL - and that at least one of them fails on the assertion that names
// the property, not on an unrelated one and not by reverting somewhere else. It
// also asserts the tests that MUST NOT move stay green in the same run, which is
// what makes each red a statement about the mutation rather than about a broken
// tree.
//
// ---------------------------------------------------------------------------
// RESTORE SAFETY IS BUILT BEFORE THE FIRST MUTANT, NOT AFTER THE FIRST LOSS.
// ---------------------------------------------------------------------------
// This program has twice lost work to a mutation left applied - once to a stale
// /tmp backup, once to a crash. So the restore path here is defended five ways,
// and each defends against a different failure:
//
//   1. BACKUPS SIT BESIDE THE FILE, never in /tmp. A backup in a temp directory
//      is one reboot or one cleanup job away from being the only copy of the
//      original that no longer exists.
//   2. A STALE `.mutbak` ANYWHERE IN THE MUTABLE TREE IS A HARD REFUSAL before
//      any case runs. A leaked backup means a previous run did not restore, and
//      continuing would compare a mutant against a mutant.
//   3. THE UNDO IS DEFINED BEFORE THE FIRST EDIT and runs if an edit fails
//      part-way. An anchor that stops matching must not leave the tree dirty.
//   4. PROCESS-LEVEL TRAPS. `exit`, SIGINT, SIGTERM and an uncaught exception
//      all run the same restore. This is the one the crash cost us: a harness
//      that only restores on the happy path restores exactly when it did not
//      need to.
//   5. VERIFIED, NOT ASSUMED. Every file's sha256 is recorded before anything is
//      touched and re-checked after every case AND at exit; the final check also
//      asks git whether any tracked file is modified. A restore that silently did
//      not happen is the failure mode being defended against, so it is measured
//      rather than trusted.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HOOK = "src/ArgusV4TaxHook.sol";
const SPLITTER = "src/ArgusV4HookedSplitter.sol";
const LOCKER = "src/ArgusV4HookedLocker.sol";
const PORTAL = "src/ArgusV4HookedPortal.sol";

// 🔴 A TEST FILE IS IN THE MUTABLE SET, DELIBERATELY. MP19/MP20 mutate the
// INSTRUMENT rather than the code, because the defect they guard against is an
// instrument defect: the retracted 13,702/4,184 figure came from metering the
// wrong transaction shape, not from a wrong contract. `apply()` already worked
// on any path and the emergency sweep already covered `test/fork`; what was
// missing was the sha-verified pristine check, which is the one that catches a
// restore that silently did not happen. Adding the file here closes that.
const COST_SUITE = "test/fork/AuditV4HookedPortal.t.sol";

const MUTABLE = [HOOK, SPLITTER, LOCKER, PORTAL, COST_SUITE];
const SWEEP_DIRS = ["src", "test/unit", "test/fork"];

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
// One restore function, reachable from every way this process can end.
let liveUndo = null;
function emergencyRestore(why) {
  if (liveUndo) {
    console.error(`\n*** ${why} WITH A MUTANT APPLIED - restoring.`);
    try { liveUndo(); } catch (e) { console.error(`*** RESTORE FAILED: ${e.message}`); }
    liveUndo = null;
  }
  // Belt and braces: any `.mutbak` still on disk is put back regardless of
  // whether `liveUndo` knew about it.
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

// ONE BACKUP PER FILE, NOT ONE PER EDIT. A case with two edits to the SAME
// source used to refuse itself: the second edit found the first edit's own
// `.mutbak` on disk and treated it as a leak from an earlier run. The refusal
// is right - a stale backup IS a leak - and the bug was counting edits where
// files were meant. Found by MS12, which is the first two-edit-one-file case in
// the set; the guard it proves was reported as an anchor failure until this was
// fixed, which is an instrument defect wearing a code defect's error message.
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

// 🔴 THE MUTANTS COMPILE SOMEWHERE ELSE. I-1, found by BOTH independent audits.
//
// `foundry.toml` sets no `paths.artifacts` and no `cache_path`, and this script
// used to invoke `forge test` with no `--out` either - so every mutation compiled
// into the SAME `out/` and `cache/` that the ordinary suite reads. Measured, in
// both directions:
//
//   artifact BEFORE                     96911a9e9291ba48
//   mutation applied, forge build       6964df1b8f46af15
//   source restored (git status clean)  6964df1b8f46af15   <- poisoned, invisible
//   next plain `forge build`            96911a9e9291ba48   <- self-healed
//
// SO THE WINDOW IS REAL AND IT IS ALSO BOUNDED, AND BOTH AUDITS SAID THE
// ORIGINAL FRAMING WAS TOO STRONG. Foundry keys its cache on source CONTENT
// HASH, so the very next compile of that file rewrites the artifact: `forge
// build` dissents, not only a failing test. The one tool here that reads `out/`
// WITHOUT compiling - the ordering census - already runs `forge build --ast
// --force` first and was never exposed. Nothing was ever measured wrong because
// of it. It is a hazard, not a blocker.
//
// It is still two lines, so it is closed rather than documented: this run gets
// its own artifact and cache directories, and a killed run can leave nothing
// behind that anything else reads.
const MUT_ENV = {
  ...process.env,
  FOUNDRY_OUT: "out-mutants",
  FOUNDRY_CACHE_PATH: "cache-mutants",
};

function runTests(matchContract, matchTest) {
  const args = ["test", "--match-contract", matchContract, "--threads", "1", "-vv"];
  if (matchTest) args.push("--match-test", matchTest);
  try {
    const out = execFileSync("forge", args, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      env: MUT_ENV,
    });
    return {failed: false, out};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

// A COMPILE FAILURE IS NOT A DEAD MUTANT. A mutation that does not compile
// proves nothing about the test - it proves the mutation was malformed. The old
// harness in this repo counted `forge` exiting non-zero as red; that is exactly
// the instrument defect this file exists to avoid, so it is checked for by name.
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
// modes apply a REAL mutation to a REAL file and then end the process the two
// ways that have actually cost this program work - an uncaught exception and a
// signal - so `prove-restore-safety.sh` can check the file came back. A restore
// path that has never been exercised is the same kind of instrument as a test
// that has never been red.
// ---------------------------------------------------------------------------
// AN UNRECOGNISED ARGUMENT IS FATAL, BEFORE ANY MUTATION IS APPLIED.
// ---------------------------------------------------------------------------
// This was reported from a real incident rather than imagined. Someone typed
// `--help`, which this program does not accept and therefore IGNORED, so it
// started a genuine several-hour mutation run. They killed it mid-case, and
// that left a mutation applied to a source file with a `.mutbak` beside it.
// The tree was recovered from the backup, but a program whose response to "what
// are your options" is to start editing contracts is a hazard, and the person
// most likely to type it is the one who has never run it before.
//
// The five restore defences downstream all assume the run was INTENDED. None of
// them can help with a run that should never have started, which is why this
// check sits above every one of them and exits before `apply` is ever reached.
//
// Bare `--help` and `-h` are answered rather than refused, since a program that
// refuses to explain itself is how the incident started.
const ARGS = process.argv.slice(2);
if (ARGS.some((a) => a === "--help" || a === "-h")) {
  console.log("prove-hooked-mutants - apply each mutant in mutants.json and prove a test catches it.");
  console.log("");
  console.log("  --only=ID[,ID...]   run only these cases. An unknown id is fatal.");
  console.log("  --self-test=MODE    exercise the restore path: crash | signal | exit");
  console.log("  --help, -h          this text");
  console.log("");
  console.log("With no arguments it runs the WHOLE manifest, which takes hours and edits");
  console.log("tracked source files while it does. It restores them, including on SIGINT.");
  process.exit(0);
}
const UNKNOWN = ARGS.filter((a) => !a.startsWith("--only=") && !a.startsWith("--self-test="));
if (UNKNOWN.length) {
  console.error(`*** unrecognised argument(s): ${UNKNOWN.join(", ")}`);
  console.error("    Refusing to run. This program edits tracked source files, so an");
  console.error("    argument it does not understand must not fall through to a real run.");
  console.error("    Try --help.");
  process.exit(3);
}

const selfTest = (process.argv.find((a) => a.startsWith("--self-test=")) || "").split("=")[1];
if (selfTest) {
  const undo = apply([[HOOK,
    "        if (taxBps == 0) return (this.afterSwap.selector, 0);",
    "        if (taxBps == 99999) return (this.afterSwap.selector, 0);"]]);
  liveUndo = undo;
  if (sha(HOOK) === pristine.get(HOOK)) {
    console.error("SELF-TEST BROKEN: the mutation did not change the file.");
    process.exit(4);
  }
  console.log(`self-test ${selfTest}: mutation applied, ${HOOK} is now ${short(sha(HOOK))}`);
  if (selfTest === "crash") throw new Error("deliberate crash with a mutant applied");
  if (selfTest === "signal") {
    // The signal is delivered asynchronously, so the process has to reach the
    // event loop for the handler to run. Without this timer the script falls
    // through to `process.exit`, the `exit` trap restores, and the run would
    // report the SIGINT path proven when SIGINT never ran it - the exact shape
    // of instrument defect this harness exists to catch.
    process.kill(process.pid, "SIGINT");
    setTimeout(() => { console.error("SELF-TEST BROKEN: SIGINT never arrived."); process.exit(5); }, 5000);
    await new Promise(() => {});
  }
  if (selfTest === "exit") process.exit(7);
  console.error(`unknown self-test mode ${selfTest}`);
  process.exit(4);
}

const ALL_CASES = JSON.parse(fs.readFileSync(new URL("./mutants.json", import.meta.url), "utf8"));

// ---------------------------------------------------------------------------
// --only=ID[,ID...] - RUN A SUBSET.
// ---------------------------------------------------------------------------
// The manifest is a several-hour job end to end, and the practical effect of
// that was a merge round in which 47 of 52 entries were validated by READING
// their anchors rather than by executing them. A subset is not a weaker run,
// it is the only run anybody makes when they have changed two entries.
//
// It touches ONLY which entries iterate. The five restore defences, the stale
// `.mutbak` sweep, the process traps and the closing `git status` check are all
// upstream of this line and all still run, which is what makes a filtered run
// as safe as a full one rather than merely faster.
//
// TWO PROPERTIES, AND BOTH ARE ABOUT THE INSTRUMENT RATHER THAN THE FILTER.
//
// AN UNKNOWN ID IS FATAL. Without this, `--only=MR11` selects nothing, prints
// `0/0 cases proved the guard` and exits 0 - a green light for a run that did
// nothing, which is exactly the class of defect the header of this file is
// about. A typo in an id is the likeliest way anybody reaches that state.
//
// THE FILTER IS ECHOED, in the header and in the closing line. `10/10 cases
// proved the guard` is true of a filtered run and reads, later and out of
// context, as the whole manifest passing.
const only = new Set(
  (process.argv.find((a) => a.startsWith("--only=")) || "").split("=").slice(1).join("=")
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

console.log(
  `hooked-line mutation prover: ${CASES.length} cases`
  + (only.size ? ` (SUBSET of ${ALL_CASES.length})` : "")
);
for (const [p, h] of pristine) console.log(`  pristine ${p} ${short(h)}`);
console.log("");

// TWO COUNTERS, BECAUSE ONE OF THEM WAS ANSWERING A QUESTION IT WAS NOT ASKED.
// `failures` used to absorb both the per-case verdicts AND the three FINAL
// harness-integrity checks below, while the closing line reported
// `CASES.length - failures` as the number of cases that proved their guard. So a
// run in a tree with any uncommitted tracked change, which is the NORMAL state
// while a fix is being written, printed "3/4" after four cases had each reported
// `ok`. It was not wrong by one; it was wrong by however many harness checks had
// fired, and it read as a case having silently not proved its guard.
//
// `caseFailures` decides the sentence. `failures` still decides the exit code,
// because a restore that did not restore is a failed run whatever the cases did.
let failures = 0;
let caseFailures = 0;
for (const c of CASES) {
  process.stdout.write(`[${c.id}] ${c.why}\n`);
  let undo;
  try {
    undo = apply(c.edits.map((e) => [e[0], e[1], e[2]]));
  } catch (e) {
    console.error(`  ANCHOR FAILED: ${e.message}`);
    failures++; caseFailures++;
    continue;
  }
  liveUndo = undo;

  const r = runTests(c.contract, c.matchTest || null);

  liveUndo = null;
  undo();

  if (!verifyPristine(c.id)) { failures++; caseFailures++; continue; }

  if (isCompileFailure(r.out)) {
    console.error(`  DID NOT COMPILE - the mutant is malformed, not the test weak.`);
    console.error(r.out.split("\n").filter((l) => /Error|-->/.test(l)).slice(0, 6).join("\n"));
    failures++; caseFailures++;
    continue;
  }

  let bad = [];
  for (const t of c.mustFail) {
    if (!new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not fail`);
  }
  for (const t of c.mustPass || []) {
    if (!new RegExp(`\\[PASS\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not stay green`);
  }
  // RED FOR THE RIGHT REASON. At least one of the named messages has to appear,
  // or the test failed for a reason that has nothing to do with the property.
  if (c.mustSay && c.mustSay.length) {
    if (!c.mustSay.some((m) => r.out.includes(m))) {
      bad.push(`none of the expected assertion messages appeared`);
    }
  }

  if (bad.length) {
    console.error(`  WEAK: ${bad.join("; ")}`);
    failures++; caseFailures++;
  } else {
    console.log(`  ok - ${c.mustFail.length} red, ${(c.mustPass || []).length} held green\n`);
  }
}

if (!verifyPristine("FINAL")) failures++;

// The last word is git's, not this script's. A file restored to different bytes
// that happen to hash the same is not a thing, but a file this harness never
// knew about being modified is - and only git can see that.
try {
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "src", "test", "tools"],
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

console.log(`\n${CASES.length - caseFailures}/${CASES.length} cases proved the guard`
  + (only.size ? ` (SUBSET of ${ALL_CASES.length}: ${[...only].join(", ")}).` : ".")
);
process.exit(failures ? 1 : 0);
