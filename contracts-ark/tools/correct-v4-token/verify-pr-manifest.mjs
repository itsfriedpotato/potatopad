#!/usr/bin/env node
// VERIFY THE PR BODY'S INTEGRITY BLOCK AGAINST THE COMMITTED TREE.
//
// WHY THIS EXISTS. The PR body carries a manifest hash and a file count over the
// set this branch changes. That block was correct when it was written and went
// stale the moment the correction pass edited eight files and added two - which
// is the same class as every other drifted number in this engagement, except
// that this one is the block a reader uses to decide whether to trust the rest.
// A hash nobody recomputes is a decoration.
//
// WHAT IT CHECKS, and both halves matter independently:
//   1. THE HASH. sha256 over the sorted "<sha256>  <path>" lines for every file
//      the PR changes, each blob read from the COMMIT rather than the worktree.
//      A worktree read would pass while the commit was wrong, which is the
//      failure this is guarding against.
//   2. THE COUNT. A hash alone cannot fail on a file that was never in the set:
//      compute the manifest over 27 files, write 27, and the hash agrees with
//      itself perfectly while the 28th file goes unmeasured. The count is
//      therefore parsed out of the PR body and compared separately - a second
//      number that has to be right for a second reason.
//
// SELF-REFERENCE. The PR body cannot be inside its own manifest: writing the
// hash into the file changes the file. It is the ONLY exclusion, it is named in
// the PR body, and it is asserted here rather than assumed - if the body ever
// appears in the changed set the exclusion is applied, and if the exclusion ever
// stops being needed this prints so.
//
// USAGE
//   node tools/correct-v4-token/verify-pr-manifest.mjs [--rev <commit>] [--print]
// Exit 0 = the block matches the tree, 1 = it does not, 2 = could not run.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const argv = process.argv.slice(2);
const val = (f, d) => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] : d);
const REV = val("--rev", "HEAD");
const BASE = val("--base", "origin/arc-chain");
const BODY = "contracts-ark/ARGUS_V4_LAUNCH_TOKEN_PR_BODY.md";
const PRINT = argv.includes("--print");

const git = (...a) => execFileSync("git", a, {encoding: "utf8", maxBuffer: 1 << 28});
const gitBuf = (...a) => execFileSync("git", a, {encoding: "buffer", maxBuffer: 1 << 28});
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

let files;
try {
  files = git("diff", "--name-only", `${BASE}...${REV}`).split("\n").filter(Boolean).sort();
} catch (e) {
  console.error(`COULD NOT DIFF ${BASE}...${REV}: ${e.message}`);
  process.exit(2);
}
if (files.length === 0) {
  console.error(`INSTRUMENT SAW NO CHANGED FILES between ${BASE} and ${REV} - refusing to report.`);
  process.exit(2);
}

const hadBody = files.includes(BODY);
const manifestFiles = files.filter((f) => f !== BODY);

const lines = manifestFiles.map((f) => `${sha(gitBuf("show", `${REV}:${f}`))}  ${f}`);
const manifest = sha(Buffer.from(lines.join("\n") + "\n", "utf8"));
const tree = git("rev-parse", `${REV}^{tree}`).trim();

if (PRINT) {
  console.log(lines.join("\n"));
  console.log("");
}
console.log(`PR MANIFEST, recomputed from the committed tree`);
console.log(`  base            : ${BASE}  (${git("rev-parse", BASE).trim()})`);
console.log(`  rev             : ${REV}  (${git("rev-parse", REV).trim()})`);
console.log(`  changed files   : ${files.length}`);
console.log(`  PR body present : ${hadBody ? "yes - EXCLUDED from the manifest, it cannot contain itself" : "NO"}`);
console.log(`  manifest files  : ${manifestFiles.length}`);
console.log(`  manifest sha256 : ${manifest}`);
console.log(`  tree object     : ${tree}`);

// ---- compare against what the PR body claims --------------------------------
// `BODY` is repo-relative because the git paths are; resolve it against the repo
// root so the checker works from any directory rather than only from the root.
const ROOT = git("rev-parse", "--show-toplevel").trim();
const body = fs.readFileSync(`${ROOT}/${BODY}`, "utf8");

const mHash = body.match(/^([0-9a-f]{64})\s+\((\d+)\s+files\)/m);
if (!mHash) {
  console.error("\nCOULD NOT FIND the `<sha256>   (N files)` line in the PR body - refusing to report.");
  process.exit(2);
}
const claimedHash = mHash[1];
const claimedCount = Number(mHash[2]);

// The tree line names the commit it is ABOUT, because a commit cannot record
// its own tree object: writing the value changes the file that changes the tree.
// So the rev is parsed out of the sentence and resolved, rather than assumed to
// be HEAD - which is the difference between checking it and reprinting it.
const mTree = body.match(/\*\*Tree this correction is built on:\*\*\s*`([0-9a-f]{40})`\s*\(`git rev-parse ([0-9a-fA-F]{7,40})\^\{tree\}`\)/);
if (!mTree) {
  console.error("\nCOULD NOT FIND the tree-object line in the PR body - refusing to report.");
  process.exit(2);
}
const claimedTree = mTree[1];
const claimedTreeRev = mTree[2];
let actualClaimedTree;
try {
  actualClaimedTree = git("rev-parse", `${claimedTreeRev}^{tree}`).trim();
} catch {
  console.error(`\nTHE PR BODY NAMES A REV THAT DOES NOT RESOLVE: ${claimedTreeRev}`);
  process.exit(2);
}

let bad = 0;
const cmp = (label, got, want) => {
  const ok = got === want;
  if (!ok) ++bad;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${label}`);
  if (!ok) console.log(`          body says : ${want}\n          tree says : ${got}`);
};

console.log(`\nAGAINST THE PR BODY`);
cmp("manifest hash", manifest, claimedHash);
cmp("manifest file count", String(manifestFiles.length), String(claimedCount));
cmp(`tree object of ${claimedTreeRev}`, actualClaimedTree, claimedTree);

if (bad) {
  console.error(`\n${bad} MISMATCH(ES). The integrity block does not describe this commit. `
    + `Recompute it - do NOT edit the tree to match the block.`);
  process.exit(1);
}
console.log(`\nThe integrity block describes this commit. exit 0`);
