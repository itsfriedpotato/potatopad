#!/usr/bin/env node
// THE #7 LINE'S GUARDS, SHOWN RED FIRST.
//
// `tools/*/prove-*.mjs` covered the v3 and hooked lines only, so nothing in
// this repository had ever shown a Portal #7 guard failing. Review C then found
// one that was not there at all: the keeper forwarder's route window was a lost
// update across its own external call, and the M-1 attack came back unbounded
// (299.99 sold against a ceiling of 100, 3 wei metered, in one block). The fix
// is one modifier and one re-read, and a modifier nobody has ever seen go red
// is not a guard. This is that instrument.
//
// It is deliberately SMALL. Each case mutates one property, runs ONE unit
// suite, and asserts the named tests fail - and that the ones which must not
// move stay green in the same run, which is what makes each red a statement
// about the mutation rather than about a broken tree. Seconds, not the hours
// `prove-hooked-mutants.mjs` costs, which is why this one is in `verify`.
//
// A CASE MAY EXPECT GREEN. MK4 mutates a line that no test can kill while the
// guard above it stands, and says so in the manifest. A mutant that does not
// kill is evidence about the code; dropping it would delete the evidence, and
// asserting it red would be a lie about the instrument.
//
// ---------------------------------------------------------------------------
// RESTORE SAFETY, THE SAME FIVE DEFENCES AS THE HOOKED LINE'S PROVER
// ---------------------------------------------------------------------------
//   1. BACKUPS SIT BESIDE THE FILE, never in /tmp.
//   2. A STALE `.mutbak` anywhere in the mutable tree is a hard refusal before
//      any case runs: it means a previous run did not restore.
//   3. THE UNDO IS DEFINED BEFORE THE FIRST EDIT and runs if an edit fails
//      part way.
//   4. PROCESS-LEVEL TRAPS: exit, SIGINT, SIGTERM and an uncaught exception all
//      run the same restore.
//   5. VERIFIED, NOT ASSUMED: every file's sha256 is recorded before anything is
//      touched and re-checked after every case and at exit, and git is asked at
//      the end whether any tracked file is modified.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const FORWARDER = "src/ArgusKeeperForwarder.sol";

const MUTABLE = [FORWARDER];
const SWEEP_DIRS = ["src", "test/unit", "test/fork"];

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const short = (h) => h.slice(0, 16);

// (2) stale-backup sweep, before anything -------------------------------------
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

// (5) pristine record ----------------------------------------------------------
const pristine = new Map(MUTABLE.map((p) => [p, sha(p)]));

// (4) process-level traps ------------------------------------------------------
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

// ONE BACKUP PER FILE, NOT ONE PER EDIT: MK2 edits the same file twice, and a
// per-edit backup would find its own and refuse itself as a leak.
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
  // (3) undo defined BEFORE the first edit ------------------------------------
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

// THE MUTANTS COMPILE SOMEWHERE ELSE, so a killed run cannot leave a poisoned
// artifact where the ordinary suite reads one. The hooked line's prover learned
// this the same way.
const MUT_ENV = {
  ...process.env,
  FOUNDRY_OUT: "out-mutants",
  FOUNDRY_CACHE_PATH: "cache-mutants",
};

function runTests(matchContract) {
  const args = ["test", "--match-contract", matchContract, "--threads", "1", "-vv"];
  try {
    return {failed: false, out: execFileSync("forge", args, {encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: MUT_ENV})};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

// A COMPILE FAILURE IS NOT A DEAD MUTANT: it proves the mutation was malformed,
// not that the test is strong.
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

// AN UNRECOGNISED ARGUMENT IS FATAL, BEFORE ANY MUTATION IS APPLIED. This
// program edits a tracked source file; "what are your options" must not start a
// run that does.
const ARGS = process.argv.slice(2);
if (ARGS.some((a) => a === "--help" || a === "-h")) {
  console.log("prove-portal7-mutants - apply each mutant in mutants.json and prove a test catches it.");
  console.log("");
  console.log("  --only=ID[,ID...]   run only these cases. An unknown id is fatal.");
  console.log("  --help, -h          this text");
  console.log("");
  console.log("It edits src/ArgusKeeperForwarder.sol transiently and restores it, including");
  console.log("on SIGINT. Each case runs one unit suite; the whole set is seconds.");
  process.exit(0);
}
const UNKNOWN = ARGS.filter((a) => !a.startsWith("--only="));
if (UNKNOWN.length) {
  console.error(`*** unrecognised argument(s): ${UNKNOWN.join(", ")}`);
  console.error("    Refusing to run. This program edits a tracked source file, so an");
  console.error("    argument it does not understand must not fall through to a real run.");
  console.error("    Try --help.");
  process.exit(3);
}

const ALL_CASES = JSON.parse(fs.readFileSync(new URL("./mutants.json", import.meta.url), "utf8"));

// AN UNKNOWN ID IS FATAL: a filter that matches nothing exits 0 and reads as a
// pass. The filter is echoed in the closing line for the same reason.
const only = new Set(
  (process.argv.find((a) => a.startsWith("--only=")) || "").split("=").slice(1).join("=")
    .split(",").map((x) => x.trim()).filter(Boolean)
);
if (only.size) {
  const known = new Set(ALL_CASES.map((c) => c.id));
  const unknown = [...only].filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(`*** --only names ${unknown.length} id(s) not in the manifest: ${unknown.join(", ")}`);
    process.exit(3);
  }
}
const CASES = only.size ? ALL_CASES.filter((c) => only.has(c.id)) : ALL_CASES;

console.log(`portal7-line mutation prover: ${CASES.length} cases` + (only.size ? ` (SUBSET of ${ALL_CASES.length})` : ""));
for (const [p, h] of pristine) console.log(`  pristine ${p} ${short(h)}`);
console.log("");

let failures = 0;
let caseFailures = 0;
for (const c of CASES) {
  process.stdout.write(`[${c.id}] expect ${c.expect}: ${c.why}\n`);
  let undo;
  try {
    undo = apply(c.edits.map((e) => [e[0], e[1], e[2]]));
  } catch (e) {
    console.error(`  ANCHOR FAILED: ${e.message}`);
    failures++; caseFailures++;
    continue;
  }
  liveUndo = undo;

  const r = runTests(c.contract);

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
  for (const t of c.mustFail) {
    if (!new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not fail`);
  }
  for (const t of c.mustPass || []) {
    if (!new RegExp(`\\[PASS\\][^\\n]*${t}\\b`).test(r.out)) bad.push(`${t} did not stay green`);
  }
  // RED FOR THE RIGHT REASON: at least one named assertion message has to
  // appear, or the test failed for something that has nothing to do with the
  // property. A green case names none and asserts none.
  if (c.mustSay && c.mustSay.length && !c.mustSay.some((m) => r.out.includes(m))) {
    bad.push("none of the expected assertion messages appeared");
  }

  if (bad.length) {
    console.error(`  WEAK: ${bad.join("; ")}\n`);
    failures++; caseFailures++;
  } else if (c.expect === "green") {
    console.log(`  ok - survived, as the manifest says, with ${(c.mustPass || []).length} held green\n`);
  } else {
    console.log(`  ok - ${c.mustFail.length} red, ${(c.mustPass || []).length} held green\n`);
  }
}

if (!verifyPristine("FINAL")) failures++;

// The last word is git's: a file this harness never knew about being modified
// is something only git can see.
try {
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "src", "test", "tools"], {encoding: "utf8"})
    .split("\n").filter((l) => l.trim() && !l.startsWith("??"));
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

console.log(`\n${CASES.length - caseFailures}/${CASES.length} cases behaved as the manifest says`
  + (only.size ? ` (SUBSET of ${ALL_CASES.length}: ${[...only].join(", ")}).` : "."));
process.exit(failures ? 1 : 0);
