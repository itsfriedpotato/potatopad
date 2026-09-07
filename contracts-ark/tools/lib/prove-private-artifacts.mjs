#!/usr/bin/env node
// PROVE THE ISOLATION, NOT THE CODE IT PROTECTS.
//
// `private-artifacts.mjs` exists to stop a mutation harness writing the repo's
// `out/`. Its refusal branch is the kind of guard this engagement has twice
// found UNTESTED while looking correct (AUDIT_V4_TAX_HOOK.md F-4), so it is
// driven here, with controls, rather than trusted.
//
// Five cases. Each states the verdict it must produce before it runs.
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {privateArtifacts, dirFingerprint, repoOutUntouched, REPO_OUT} from "./private-artifacts.mjs";

let failures = 0;
const ok = (id, what) => console.log(`  ok   ${id}  ${what}`);
const bad = (id, what) => { console.error(`  FAIL ${id}  ${what}`); failures++; };

console.log("PROVING tools/lib/private-artifacts.mjs\n");

// -- 1. THE REFUSAL FIRES. A name of "" resolves out-<name> to the repo's own.
{
  let threw = null;
  try {
    privateArtifacts("", {exitOnRefusal: false});
  } catch (e) { threw = e.message; }
  // `""` is rejected by the name check; the DIRECTORY collision is what matters,
  // so force it directly by asking for the repo's own stem.
  let collided = null;
  const realResolve = path.resolve;
  try {
    // A stem that resolves to `out` exactly: monkeypatching is the only way to
    // reach the branch without renaming the repo's directories, and reaching it
    // is the entire point.
    path.resolve = (p) => (p === "out-COLLIDE" ? realResolve("out") : realResolve(p));
    privateArtifacts("COLLIDE", {exitOnRefusal: false});
  } catch (e) { collided = e.message; } finally { path.resolve = realResolve; }

  if (threw) ok("R1", `a malformed stem is refused: ${threw.slice(0, 60)}`);
  else bad("R1", "a malformed stem was accepted");

  if (collided && collided.includes("REFUSING")) ok("R2", "a stem colliding with the repo's out/ is REFUSED");
  else bad("R2", `the collision branch did NOT refuse (got: ${collided})`);
}

// -- 2. CONTROL: an ordinary stem is accepted, or R2 proves nothing.
{
  const a = privateArtifacts("prove-lib-tmp", {exitOnRefusal: false});
  if (a.OUT !== REPO_OUT && a.ENV.FOUNDRY_OUT === a.OUT && a.ENV.FOUNDRY_CACHE_PATH === a.CACHE) {
    ok("R3", "an ordinary stem is accepted and sets both env vars");
  } else {
    bad("R3", "an ordinary stem did not produce a usable env");
  }
}

// -- 3. THE FINGERPRINT CAN SEE A WRITE. Without this, "untouched" is vacuous.
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pa-"));
  fs.writeFileSync(path.join(d, "a"), "1");
  const before = dirFingerprint(d);
  const same = dirFingerprint(d);
  fs.writeFileSync(path.join(d, "b"), "2");
  const after = dirFingerprint(d);
  fs.rmSync(d, {recursive: true, force: true});

  if (before === same) ok("R4a", "the fingerprint is stable when nothing changes");
  else bad("R4a", "the fingerprint moved with no write - it would cry wolf");

  if (before !== after) ok("R4b", "the fingerprint DETECTS a new file");
  else bad("R4b", "the fingerprint MISSED a write - 'untouched' means nothing");
}

// -- 4. END TO END. A real `forge build` under the env must fill the private
//       directory and leave the repo's `out/` alone.
{
  const {OUT, CACHE, ENV} = privateArtifacts("prove-lib", {exitOnRefusal: false});
  fs.rmSync(OUT, {recursive: true, force: true});
  fs.rmSync(CACHE, {recursive: true, force: true});
  const before = dirFingerprint(REPO_OUT);
  try {
    execFileSync("forge", ["build", "--skip", "test/**", "--skip", "script/**"],
      {encoding: "utf8", env: ENV, stdio: ["pipe", "pipe", "pipe"]});
  } catch (e) {
    bad("R5", `the isolated build failed: ${(e.stdout || e.message).slice(0, 200)}`);
  }
  const filled = fs.existsSync(OUT) && fs.readdirSync(OUT).length > 0;
  if (filled) ok("R5a", `the private out/ received ${fs.readdirSync(OUT).length} entries`);
  else bad("R5a", "the private out/ is empty - the env did not redirect anything");

  if (repoOutUntouched(before)) ok("R5b", "the repo's out/ is untouched by an isolated build");
  else bad("R5b", "THE REPO'S out/ WAS WRITTEN during an isolated build");

  fs.rmSync(OUT, {recursive: true, force: true});
  fs.rmSync(CACHE, {recursive: true, force: true});
}

console.log(`\n${failures ? "FAILURES: " + failures : "5/5 cases proved the isolation."}`);
process.exit(failures ? 1 : 0);
