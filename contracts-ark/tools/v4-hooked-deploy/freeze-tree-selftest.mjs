#!/usr/bin/env node
/**
 * freeze-tree-selftest.mjs - proves freeze-tree.mjs refuses, in a clone.
 *
 * WHY THIS IS NOT A UNIT TEST. Every gate in `freeze-tree.mjs` is a statement
 * about a WHOLE CHECKOUT: a dirty tree, a SHA that is not on a remote, an `out/`
 * that was built from other files, a `.env` with the wrong thing in it. A mock
 * of any of those is a mock of the thing under test. So this builds a real git
 * clone in a temp directory, breaks it one way at a time, and reads the exit
 * code and the gate name back.
 *
 * 🔴 IT NEVER WRITES TO THE REPOSITORY IT CLONES FROM. Every mutation happens
 * inside the temp clone. The source tree is opened read only, and `lib/`, `out/`
 * and `.env` are COPIED rather than linked: a junction or a symlink into a live
 * checkout is a directory that `rm -rf` deletes THROUGH, and this file ends by
 * deleting its own workspace.
 *
 * The clone's `origin` is the source repository on disk, so gate G3's
 * `git ls-remote` is a real one against a real remote with no network. That is
 * what lets the PASS case run at all: on the live branch G3 refuses, correctly,
 * because arc-chain is ahead of what has been pushed.
 *
 * USAGE
 *   node tools/v4-hooked-deploy/freeze-tree-selftest.mjs
 *   node tools/v4-hooked-deploy/freeze-tree-selftest.mjs --keep   leave the clone
 *
 * EXIT 0 every case behaved. EXIT 1 one did not, and it is named.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync, spawnSync} from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS_DIR = path.resolve(HERE, "..", "..");
const SRC_REPO = execFileSync("git", ["rev-parse", "--show-toplevel"], {cwd: CONTRACTS_DIR, encoding: "utf8"}).trim();
const PREFIX = path.relative(SRC_REPO, CONTRACTS_DIR).split(path.sep).join("/");
const BRANCH = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {cwd: SRC_REPO, encoding: "utf8"}).trim();

const KEEP = process.argv.includes("--keep");
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "freeze-selftest-"));
const CLONE = path.join(WORK, "clone");
const CLONE_CONTRACTS = path.join(CLONE, PREFIX);

const results = [];
const say = (s) => process.stdout.write(s + "\n");

/**
 * 🔴 `process.exit` DOES NOT RUN A `finally`, AND THIS FILE MAKES A 15MB
 * DIRECTORY. Every exit here used to skip the cleanup block below it, so a green
 * run leaked its clone into the temp directory exactly like a red one. Found by
 * counting the leftovers rather than by reading the code: four runs, four
 * workspaces, including the ones that had reported success and said nothing.
 * `cleanup` is idempotent so the `finally` and an explicit `bail` can both call
 * it, and `bail` is the only way out of this file.
 */
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (KEEP) {
    say(`kept ${WORK}`);
    return;
  }
  try {
    fs.rmSync(WORK, {recursive: true, force: true, maxRetries: 3});
  } catch {
    say(`could not remove ${WORK}`);
  }
}
function bail(code) {
  cleanup();
  process.exit(code);
}

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, {cwd, encoding: "utf8", env: {...process.env, GIT_TERMINAL_PROMPT: "0"}});
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed in ${cwd}:\n${r.stderr || r.stdout}`);
  return r.stdout;
}

/** Run the tool in the clone and return {code, gate, stderr, stdout}. */
function freeze(extra = []) {
  const r = spawnSync(process.execPath, [path.join(CLONE_CONTRACTS, "tools", "v4-hooked-deploy", "freeze-tree.mjs"), ...extra], {
    cwd: CLONE_CONTRACTS,
    encoding: "utf8",
    // 🔴 The three immutables must NOT be inherited from whatever shell runs
    // this, or the G9 case would compare a value against itself and the G7 case
    // would never see a missing variable.
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("ARGUS_V4_HOOKED_"))),
  });
  const m = (r.stderr || "").match(/REFUSED \[(G\d+)\]/);
  return {code: r.status, gate: m ? m[1] : null, stderr: r.stderr || "", stdout: r.stdout || ""};
}

function expect(name, want, got, extra = "") {
  const ok = want === got;
  results.push({name, ok, want, got, extra});
  say(`${ok ? "  ok  " : "  FAIL"} ${name.padEnd(46)} want ${String(want).padEnd(10)} got ${got}${extra ? "   " + extra : ""}`);
}

/** Copy a directory tree. Plain copy, never a link: see the header. */
function copyDir(from, to) {
  fs.cpSync(from, to, {recursive: true, dereference: true, force: true});
}

try {
  say(`workspace ${WORK}`);
  say(`cloning ${SRC_REPO} at ${BRANCH} (local, hardlinked objects, read only on the source)`);
  sh("git", ["clone", "--quiet", "--branch", BRANCH, "--no-checkout", SRC_REPO, CLONE], WORK);
  sh("git", ["checkout", "--quiet", BRANCH], CLONE);
  sh("git", ["config", "user.email", "selftest@localhost"], CLONE);
  sh("git", ["config", "user.name", "freeze selftest"], CLONE);

  // The gitignored half of the compilation unit, which no clone carries. WHAT
  // gets copied is derived from the artifacts themselves rather than listed, so
  // a tenth shipping contract or a new dependency does not silently produce a
  // clone that fails G4 or G5 for a reason that is this file's fault. `out/` is
  // 52MB and `lib/` 32MB in full; this copies about a fifth of that.
  // Read out of the tool's own SHIPPING table by regex rather than by import:
  // freeze-tree.mjs runs its main() at module load, so importing it here would
  // freeze the wrong checkout as a side effect of reading a list.
  const tool = fs.readFileSync(path.join(HERE, "freeze-tree.mjs"), "utf8");
  const table = tool.match(/const SHIPPING = \[([\s\S]*?)\n\];/);
  if (!table) throw new Error("could not find the SHIPPING table in freeze-tree.mjs");
  const shipping = [...table[1].matchAll(/name:\s*"([^"]+)"/g)].map((m) => m[1]);
  if (!shipping.length) throw new Error("the SHIPPING table parsed to zero contracts");
  const libRoots = new Set();
  for (const name of shipping) {
    const rel = path.join("out", `${name}.sol`);
    const from = path.join(CONTRACTS_DIR, rel);
    if (!fs.existsSync(from)) throw new Error(`out/${name}.sol is missing; run 'forge build' first`);
    copyDir(from, path.join(CLONE_CONTRACTS, rel));
    const a = JSON.parse(fs.readFileSync(path.join(from, `${name}.json`), "utf8"));
    for (const p of Object.keys(a.metadata.sources)) {
      if (p.startsWith("lib/")) libRoots.add(p.split("/")[1]);
    }
  }
  say(`copied ${shipping.length} artifact dir(s) from out/`);
  for (const root of [...libRoots].sort()) {
    const from = path.join(CONTRACTS_DIR, "lib", root);
    if (!fs.existsSync(from)) throw new Error(`lib/${root} is missing; run 'make setup' first`);
    say(`copying lib/${root} into the clone`);
    copyDir(from, path.join(CLONE_CONTRACTS, "lib", root));
  }
  const envSrc = path.join(CONTRACTS_DIR, ".env");
  if (!fs.existsSync(envSrc)) throw new Error(".env is missing from the source checkout");
  fs.copyFileSync(envSrc, path.join(CLONE_CONTRACTS, ".env"));

  const cleanEnv = fs.readFileSync(path.join(CLONE_CONTRACTS, ".env"), "utf8");
  const envPath = path.join(CLONE_CONTRACTS, ".env");
  const setEnv = (text) => fs.writeFileSync(envPath, text);
  const restoreEnv = () => setEnv(cleanEnv);

  // ------------------------------------------------------------ PRECONDITION -
  // 🔴 THE ONE STATE THAT MAKES THIS FILE LIE, AND IT IS NOT RARE. Every case
  // below needs a clone where only the thing under test is broken. The clone
  // carries the COMMITTED sources and an `out/` copied from the source
  // checkout, so if somebody ran `forge build` there against uncommitted edits,
  // G5 fires on every case and 12 of them report the wrong gate. That is not a
  // flake and it is not this file's business to work around: it is the exact
  // condition the tool exists to refuse, happening in the checkout the test is
  // reading. It gets ONE clear message and exit 2, because it is a fact about
  // the environment rather than a verdict about the tool.
  //
  // Seen for real on arc-chain: a second worker ran a build against a dirty
  // tree four minutes into this file's first green run, and out/ went from
  // matching HEAD to matching a working tree with one source in no commit.
  {
    const probe = freeze();
    if (probe.gate === "G5") {
      say("");
      say("PRECONDITION FAILED. The source checkout's out/ was not built from its HEAD commit,");
      say("so a clone of HEAD cannot be a clean baseline. This is the tool working, not failing.");
      say("");
      say(probe.stderr.trim());
      say("");
      say("Commit or stash the source edits, run 'forge build', then re-run this file.");
      bail(2);
    }
  }

  say("");
  say("CASE                                           expected   actual");

  // ---------------------------------------------------------------- PASS ----
  // The clone's HEAD is the branch tip of its own origin, so G3 is satisfied by
  // a real ls-remote rather than by being skipped.
  const pass = freeze();
  expect("pass: clean clone, SHA on its own origin", 0, pass.code, pass.gate || pass.stderr.split("\n")[1] || "");
  let record = null;
  if (pass.code === 0) {
    record = JSON.parse(pass.stdout);
    expect("pass: nine shipping contracts hashed", 9, record.contracts.length);
    expect("pass: three immutables recorded", 3, record.immutables.length);
    expect("pass: solc pinned", "0.8.24+commit.e11b9ed9", record.compiler.solc);
    expect("pass: optimizer runs", 200, record.compiler.optimizer_runs);
    expect("pass: evm_version", "cancun", record.compiler.evm_version);
    expect("pass: remote proof is a real ref", true, typeof record.git.remote_proof.ref === "string");
    expect(
      "pass: freeze SHA resolves to the tree on disk",
      sh("git", ["rev-parse", `${record.git.freeze_sha}:${PREFIX}`], CLONE).trim(),
      record.git.contracts_tree,
    );
    // 🔴 THE ONE ASSERTION THIS FILE EXISTS FOR AS MUCH AS THE GATES. The
    // record must carry the three immutable VALUES and must not carry a value
    // for any other name in .env.
    const body = JSON.stringify(record);
    const names = [...cleanEnv.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/gm)];
    let leaked = 0;
    for (const [, name, value] of names) {
      if (name.startsWith("ARGUS_V4_HOOKED_")) continue;
      if (value.trim() && body.includes(value.trim())) leaked++;
    }
    expect("pass: no non-allowlisted .env value in output", 0, leaked);
    expect(
      "pass: allowlisted values ARE in output",
      3,
      record.immutables.filter((i) => i.value && body.includes(i.value)).length,
    );
    expect(
      "pass: other .env names listed by name only",
      true,
      record.secrets_policy.names_present_but_never_read.includes("ARC_RPC_URL"),
    );
    // A dependency directory that contributes no source must not read as a
    // third dependency of the build. `lib/lib` exists on this checkout, 16MB,
    // and nothing in the manifest comes out of it.
    expect(
      "pass: every used dependency contributes sources",
      true,
      record.dependencies
        .filter((d) => d.used_in_compilation)
        .every((d) => record.sources.manifest.some((r) => r.startsWith(`lib/${d.name}/`))),
    );
    expect(
      "pass: unused dependencies are flagged, not hidden",
      true,
      record.dependencies.every(
        (d) => d.used_in_compilation === record.sources.manifest.some((r) => r.startsWith(`lib/${d.name}/`)),
      ),
    );
  }

  // --------------------------------------------------------------- --out ----
  // The write path has its own mkdir, its own gitignore probe and its own
  // stderr line, and none of them is exercised by a run that prints to stdout.
  {
    const outFile = path.join(WORK, "nested", "freeze-record.json");
    const r = freeze(["--out", outFile]);
    expect("--out: writes and exits 0", 0, r.code);
    expect("--out: creates the file", true, fs.existsSync(outFile));
    if (fs.existsSync(outFile)) {
      const written = JSON.parse(fs.readFileSync(outFile, "utf8"));
      expect("--out: round-trips the same SHA", record ? record.git.freeze_sha : null, written.git.freeze_sha);
      expect("--out: nothing on stdout", "", r.stdout.trim());
    }
    // 🔴 The self-defeating case: an output file left inside the tree makes the
    // NEXT freeze refuse. It must warn on the way in and be legible on the way
    // back out.
    const inside = path.join(CLONE_CONTRACTS, "freeze-record.json");
    const r2 = freeze(["--out", inside]);
    expect("--out: warns when written inside the tree", true, /WARNING/.test(r2.stderr));
    const r3 = freeze();
    expect("--out: and the next freeze refuses on it", "G1", r3.gate);
    expect("--out: naming it as this tool's own output", true, /OWN OUTPUT/.test(r3.stderr));
    fs.unlinkSync(inside);
  }

  // ------------------------------------------------------------------ G1 ----
  // 🔴 THE LABELS ARE ASSERTED, NOT JUST THE GATE. G1 used to classify a dirty
  // path by its directory and print that as if it were a fact about the
  // compilation unit. The two cases below are the ones a prefix test gets wrong
  // in opposite directions: `test/` looks like source and solc never reads it,
  // and `src/ArgusV4Portal.sol` is the HOOKLESS Portal, which is under `src/`
  // and is not in any shipping artifact's source set on this line.
  const testFile = path.join(CLONE_CONTRACTS, "test", "fork", "AuditV4HookedPortal.t.sol");
  if (fs.existsSync(testFile)) {
    fs.appendFileSync(testFile, "\n// selftest\n");
    const r = freeze();
    expect("G1: a dirty test file refuses", "G1", r.gate);
    expect("G1: says solc did not read it", true, /solc did not read it/.test(r.stderr));
    expect("G1: counts against the measured set", true, /files solc named/.test(r.stderr));
    sh("git", ["checkout", "--", `${PREFIX}/test/fork/AuditV4HookedPortal.t.sol`], CLONE);
  }
  const srcFile = path.join(CLONE_CONTRACTS, "src", "ArgusV4HookedPortal.sol");
  fs.appendFileSync(srcFile, "\n// selftest\n");
  {
    const r = freeze();
    expect("G1: a dirty src file refuses", "G1", r.gate);
    expect("G1: says solc READ it", true, /solc READ THIS FILE/.test(r.stderr));
  }
  sh("git", ["checkout", "--", `${PREFIX}/src/ArgusV4HookedPortal.sol`], CLONE);
  {
    const untracked = path.join(CLONE_CONTRACTS, "src", "Selftest.sol");
    fs.writeFileSync(untracked, "// selftest\n");
    const r = freeze();
    expect("G1: an UNTRACKED .sol refuses", "G1", r.gate);
    expect("G1: calls it new and unseen by solc", true, /solc has not seen it yet/.test(r.stderr));
    fs.unlinkSync(untracked);
  }
  expect("G1: clean again", 0, freeze().code);

  // ------------------------------------------------------------------ G3 ----
  // A commit the origin has never seen. This is the live branch's state and the
  // reason a real run of this tool refuses today.
  fs.appendFileSync(path.join(CLONE_CONTRACTS, "src", "ArgusV4HookedPortal.sol"), "\n// selftest unpushed\n");
  sh("git", ["add", `${PREFIX}/src/ArgusV4HookedPortal.sol`], CLONE);
  sh("git", ["commit", "--quiet", "-m", "selftest: a commit the remote does not have"], CLONE);
  {
    const r = freeze();
    expect("G3: an unpushed SHA refuses", "G3", r.gate);
    expect("G3: says push, not shrug", true, /Push the branch/.test(r.stderr));
  }
  {
    const r = freeze(["--remote", "nosuchremote"]);
    expect("G3: an unreachable remote refuses", "G3", r.gate);
  }
  sh("git", ["reset", "--quiet", "--hard", "HEAD~1"], CLONE);
  expect("G3: clean again after reset", 0, freeze().code);

  // ------------------------------------------------------------------ G5 ----
  // Editing a source WITHOUT rebuilding is the stale-out/ case, and it is the
  // one that reaches the chain: git is clean because the edit is committed, and
  // out/ still holds the previous tree's bytecode.
  fs.appendFileSync(path.join(CLONE_CONTRACTS, "src", "ArgusV4HookedPortal.sol"), "\n// selftest stale\n");
  sh("git", ["add", `${PREFIX}/src/ArgusV4HookedPortal.sol`], CLONE);
  sh("git", ["commit", "--quiet", "-m", "selftest: committed but not rebuilt"], CLONE);
  {
    const r = freeze();
    // G3 fires first because the commit is also unpushed, which is itself worth
    // asserting: the gates run in the order a deploy would hit them.
    expect("G5: committed-but-not-rebuilt refuses", true, r.gate === "G3" || r.gate === "G5", `gate ${r.gate}`);
  }
  sh("git", ["reset", "--quiet", "--hard", "HEAD~1"], CLONE);
  {
    // Now the same damage with git clean: touch a GITIGNORED lib/ source, which
    // no SHA covers and only the source manifest can see.
    const libFile = path.join(CLONE_CONTRACTS, "lib", "openzeppelin-contracts", "contracts", "utils", "Panic.sol");
    const before = fs.readFileSync(libFile);
    fs.appendFileSync(libFile, "\n// selftest\n");
    const r = freeze();
    expect("G5: an edited gitignored lib/ source refuses", "G5", r.gate);
    expect("G5: git still reports clean", "", sh("git", ["status", "--porcelain", "-uall"], CLONE).trim());
    fs.writeFileSync(libFile, before);
  }
  expect("G5: clean again", 0, freeze().code);

  // ------------------------------------------------------------------ G7 ----
  setEnv(cleanEnv.replace(/^ARGUS_V4_HOOKED_TREASURY=.*$/m, ""));
  expect("G7: a missing immutable refuses", "G7", freeze().gate);
  restoreEnv();

  // ------------------------------------------------------------------ G8 ----
  // 🔴 THE CASE THE SECRETS RULE EXISTS FOR. A 66 character 0x-hex in the
  // treasury slot is a private key in the wrong variable. The tool must refuse
  // AND must not echo it.
  const FAKE_KEY = "0x" + "ab".repeat(32);
  setEnv(cleanEnv.replace(/^ARGUS_V4_HOOKED_TREASURY=.*$/m, `ARGUS_V4_HOOKED_TREASURY=${FAKE_KEY}`));
  {
    const r = freeze();
    expect("G8: a 32 byte key in the address slot refuses", "G8", r.gate);
    expect("G8: and the value is NOT echoed", false, (r.stderr + r.stdout).includes(FAKE_KEY));
  }
  setEnv(cleanEnv.replace(/^ARGUS_V4_HOOKED_TREASURY_BPS=.*$/m, "ARGUS_V4_HOOKED_TREASURY_BPS=65536"));
  expect("G8: bps above the uint16 cast refuses", "G8", freeze().gate);
  setEnv(cleanEnv.replace(/^ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS=.*$/m, "ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS=0"));
  expect("G8: a zero dev buy ceiling refuses", "G8", freeze().gate);
  restoreEnv();

  // ------------------------------------------------------------------ G9 ----
  {
    const r = spawnSync(process.execPath, [path.join(CLONE_CONTRACTS, "tools", "v4-hooked-deploy", "freeze-tree.mjs")], {
      cwd: CLONE_CONTRACTS,
      encoding: "utf8",
      env: {...process.env, ARGUS_V4_HOOKED_TREASURY_BPS: "2500"},
    });
    const m = (r.stderr || "").match(/REFUSED \[(G\d+)\]/);
    expect("G9: a shell export that beats .env refuses", "G9", m ? m[1] : null);
  }

  // ----------------------------------------------------------------- G10 ----
  // A legal, in-range value that nobody reviewed. The range check welcomes it
  // and the double entry against the script constant is the only thing that
  // does not.
  setEnv(cleanEnv.replace(/^ARGUS_V4_HOOKED_TREASURY_BPS=.*$/m, "ARGUS_V4_HOOKED_TREASURY_BPS=2000"));
  {
    const r = freeze();
    expect("G10: an in-range unreviewed bps refuses", "G10", r.gate);
    expect("G10: names the script constant", true, /INTENDED_TREASURY_BPS/.test(r.stderr));
  }
  restoreEnv();

  // ------------------------------------------------------------------ G4 ----
  {
    const art = path.join(CLONE_CONTRACTS, "out", "ArgusV4TaxHook.sol");
    const stash = path.join(WORK, "ArgusV4TaxHook.sol");
    fs.renameSync(art, stash);
    expect("G4: a missing artifact refuses", "G4", freeze().gate);
    fs.renameSync(stash, art);
  }

  // ------------------------------------------------------------- md format --
  {
    const r = freeze(["--format", "md"]);
    expect("md: renders", 0, r.code);
    if (r.code === 0 && record) {
      expect("md: carries the hook creation hash", true, r.stdout.includes(record.hook_provenance.creation_code_keccak));
      expect("md: carries the freeze SHA", true, r.stdout.includes(record.git.freeze_sha));
      expect("md: carries the source manifest hash", true, r.stdout.includes(record.sources.manifest_keccak));
    }
  }

  expect("final: the clone is still clean", "", sh("git", ["status", "--porcelain", "-uall"], CLONE).trim());

  say("");
  const failed = results.filter((r) => !r.ok);
  say(`${results.length - failed.length}/${results.length} cases behaved.`);
  if (failed.length) {
    for (const f of failed) say(`  FAILED ${f.name}: wanted ${f.want}, got ${f.got}`);
    bail(1);
  }
  bail(0);
} catch (e) {
  say(`selftest broke: ${e.stack || e}`);
  bail(2);
} finally {
  cleanup();
}
