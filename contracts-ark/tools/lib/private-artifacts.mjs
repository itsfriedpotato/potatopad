// PRIVATE BUILD DIRECTORIES FOR ANY HARNESS THAT MUTATES `src/`.
//
// ---------------------------------------------------------------------------
// WHY THIS EXISTS
// ---------------------------------------------------------------------------
// `foundry.toml` sets `out = "out"` and names no cache path. A mutation harness
// that shells out to `forge` therefore writes the SAME `out/` and `cache/` as an
// ordinary `forge test`. If such a harness dies between foundry's artifact write
// and its cache write - Ctrl-C, an OOM kill, a laptop lid - it leaves a MUTANT
// ARTIFACT behind that every ordinary instrument calls clean:
//
//     git status of tracked files: []                        <- clean
//     source == committed:         YES                       <- byte-identical
//     artifact on disk:            2dac49f6879493c90c291fda  <- the MUTANT
//     forge build:                 No files changed, compilation skipped
//     forge test test_C2:          [FAIL: the fee rounded UP ...]
//
// That is reproduced, not hypothesised - `AUDIT_V4_TAX_HOOK.md` F-5. Recovery is
// `forge clean`, which nothing tells you to run because nothing reports a fault.
//
// ---------------------------------------------------------------------------
// HOW BAD IT IS: BOUNDED, AND STILL NOT ACCEPTABLE
// ---------------------------------------------------------------------------
// The independent Portal audit found the same defect and found the window
// BOUNDED, which is a real and load-bearing qualification and is repeated here
// rather than dropped: foundry keys its cache on CONTENT HASH, so the next build
// that actually recompiles the file self-heals the artifact, and `make census`
// passes `--force`, so the census cannot be fooled by a stale artifact at all.
//
// Bounded is not the same as harmless. Inside the window the failure is SILENT
// and points at the wrong thing: the reader is looking at correct source, a
// clean `git status` and a red test. What that window costs is the time between
// seeing the red test and thinking to run `forge clean` - which is unbounded,
// because nothing on the screen suggests it. The fix below is nine lines and
// removes the window entirely; "it heals eventually" is a reason not to panic,
// not a reason not to fix it.
//
// ---------------------------------------------------------------------------
// HOW TO ADOPT IT (two lines at the top, one at the bottom)
// ---------------------------------------------------------------------------
//   import {privateArtifacts, dirFingerprint} from "../lib/private-artifacts.mjs";
//   const {ENV, REPO_OUT} = privateArtifacts("my-harness");
//   const repoOutBefore = dirFingerprint(REPO_OUT);
//   ... execFileSync("forge", args, {env: ENV})       <- the whole fix
//   if (dirFingerprint(REPO_OUT) !== repoOutBefore) { /* the isolation failed */ }
//
// ---------------------------------------------------------------------------
// 🔴 THE ONE INTERACTION TO KNOW ABOUT BEFORE ADOPTING
// ---------------------------------------------------------------------------
// Seven tests in this repo read compiled artifacts with `vm.readFile("out/...")`,
// and `foundry.toml`'s `fs_permissions` pins the LITERAL `./out`. Under a
// redirected `FOUNDRY_OUT` those tests read a directory the run is not writing:
// they pass if `out/` independently holds what they want and fail on a missing
// file if it does not. Measured both ways - 1016/0 from a freshly built `out/`,
// 1008/8 from a stale one, with the mutated run identical to its own baseline in
// each case.
//
// So a harness adopting this MUST NOT assert an absolute "0 failed". Compare a
// mutated run against a PRISTINE BASELINE TAKEN IN THE SAME CONDITIONS, which is
// what makes the verdict independent of a directory the harness does not control.
// The alternative is to exclude those suites, or to widen `fs_permissions` - both
// are changes to committed build settings and neither is done here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/// The repo's own artifact directories, as `foundry.toml` names them.
export const REPO_OUT = path.resolve("out");
export const REPO_CACHE = path.resolve("cache");

/// @notice Private `out/` and `cache/` for a harness, plus the env that points
///         `forge` at them.
/// @dev REFUSES rather than returns if the private directories resolve to the
///      repo's own. A harness that silently fell back to the shared directory
///      would reintroduce exactly the defect this module exists to remove, and
///      would look identical from the outside while doing it.
export function privateArtifacts(name, {exitOnRefusal = true} = {}) {
  if (!name || /[/\\]/.test(name)) {
    throw new Error(`privateArtifacts: '${name}' must be a bare directory-name stem`);
  }
  const OUT = path.resolve(`out-${name}`);
  const CACHE = path.resolve(`cache-${name}`);
  if (OUT === REPO_OUT || CACHE === REPO_CACHE) {
    const msg = "*** REFUSING: the mutation build directory is the repo's own.";
    if (!exitOnRefusal) throw new Error(msg);
    console.error(msg);
    process.exit(3);
  }
  return {
    OUT,
    CACHE,
    REPO_OUT,
    REPO_CACHE,
    ENV: {...process.env, FOUNDRY_OUT: OUT, FOUNDRY_CACHE_PATH: CACHE},
  };
}

/// @notice A cheap content-independent fingerprint of a directory tree: every
///         path and its mtime. Enough to answer "was anything written here",
///         which is the only question asked of it.
export function dirFingerprint(dir) {
  if (!fs.existsSync(dir)) return "absent";
  const h = crypto.createHash("sha256");
  const walk = (p) => {
    for (const e of fs.readdirSync(p, {withFileTypes: true}).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const q = path.join(p, e.name);
      if (e.isDirectory()) walk(q);
      else h.update(q).update(String(fs.statSync(q).mtimeMs));
    }
  };
  walk(dir);
  return h.digest("hex");
}

/// @notice The end-of-run assertion. Returns true if the repo's own `out/` is
///         byte-for-byte where it started.
export function repoOutUntouched(before) {
  return dirFingerprint(REPO_OUT) === before;
}
