#!/usr/bin/env node
//
// The integrity checker for ARGUS_V4_DEPLOY_SCRIPT_PR_BODY.md.
//
// It reads the declared values OUT OF THE PR BODY ITSELF and compares each
// against git. A block that drifts from the tree it names therefore fails
// here rather than being believed.
//
// THE CHECKER IS PROVEN TO FIRE, not asserted to:
//   node tools/verify-v4/check-integrity.mjs                      -> exit 0
//   node tools/verify-v4/check-integrity.mjs --plant-wrong-hash   -> exit 1
//   node tools/verify-v4/check-integrity.mjs --plant-wrong-count  -> exit 1
// The two plants corrupt ONE declared hash and ONE declared count in memory,
// after parsing and before comparison, so they exercise the comparison rather
// than a separate code path.
//
// WHAT "THIS BRANCH'S TREE" MEANS HERE, AND WHY IT CARRIES THAT CONDITION.
// A commit cannot name its own tree hash: writing the hash in changes it. So
// the named tree is the branch's tree with `ARGUS_V4_DEPLOY_SCRIPT_PR_BODY.md`
// EXCLUDED - every other path at its exact blob, hashed as a sorted manifest.
// That is stable under edits to the PR body and covers everything else the
// branch delivers, including this file.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const BODY = "contracts-ark/ARGUS_V4_DEPLOY_SCRIPT_PR_BODY.md";
const EXCLUDE = BODY;
const git = (...a) => execFileSync("git", a, {encoding: "utf8"}).trim();
const REPO = git("rev-parse", "--show-toplevel");
process.chdir(REPO);

const PLANT_HASH = process.argv.includes("--plant-wrong-hash");
const PLANT_COUNT = process.argv.includes("--plant-wrong-count");

// ---- the manifest hash of this branch's tree, minus the PR body ------------
function branchManifest(rev) {
  const rows = git("ls-tree", "-r", rev)
    .split("\n")
    .map((l) => {
      const [meta, path] = l.split("\t");
      const [mode, type, oid] = meta.split(/\s+/);
      return {mode, type, oid, path};
    })
    .filter((r) => r.path !== EXCLUDE)
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const text = rows.map((r) => `${r.mode} ${r.oid} ${r.path}`).join("\n");
  return {hash: crypto.createHash("sha256").update(text).digest("hex"), n: rows.length};
}

// ---- parse the declared values out of the PR body -------------------------
if (!fs.existsSync(BODY)) {
  console.error(`*** ${BODY} not found. Nothing to check.`);
  process.exit(3);
}
const body = fs.readFileSync(BODY, "utf8");
const grab = (label) => {
  const m = body.match(new RegExp(`^\\|\\s*\`?${label}\`?\\s*\\|\\s*\`([^\`]+)\`\\s*\\|`, "m"));
  if (!m) { console.error(`*** the integrity block declares no "${label}"`); process.exit(3); }
  return m[1].trim();
};

const declared = {
  branchTree:   grab("branch tree \\(minus the PR body\\)"),
  branchFiles:  grab("paths in that tree"),
  subjectTree:  grab("subject tree \\(d3e6a20\\)"),
  srcTreeBase:  grab("src/ tree at the branch base"),
  srcTreeHead:  grab("src/ tree at HEAD"),
  srcLines:     grab("lines changed under src/"),
  requires:     grab("require statements in the deploy script"),
};
if (PLANT_HASH)  declared.srcTreeHead = "0000000000000000000000000000000000000000";
if (PLANT_COUNT) declared.requires = "99";

// ---- measure ---------------------------------------------------------------
const man = branchManifest("HEAD");
const script = "contracts-ark/script/DeployArgusV4.s.sol";
const measured = {
  branchTree:  man.hash,
  branchFiles: String(man.n),
  subjectTree: git("rev-parse", "d3e6a20^{tree}"),
  srcTreeBase: git("rev-parse", "9629386:contracts-ark/src"),
  srcTreeHead: git("rev-parse", "HEAD:contracts-ark/src"),
  srcLines: String(
    git("diff", "--numstat", "9629386", "HEAD", "--", "contracts-ark/src/")
      .split("\n")
      .filter(Boolean)
      .reduce((n, l) => {
        const [add, del] = l.split(/\s+/);
        return n + Number(add) + Number(del);
      }, 0)
  ),
  requires:    String((fs.readFileSync(script, "utf8").match(/\brequire\(/g) || []).length),
};

let bad = 0;
console.log("field                                    declared                          measured");
for (const k of Object.keys(declared)) {
  const ok = declared[k] === measured[k];
  if (!ok) bad++;
  console.log(
    `  ${k.padEnd(38)} ${declared[k].slice(0, 32).padEnd(34)}${measured[k].slice(0, 32)}  ${ok ? "ok" : "<<< MISMATCH"}`
  );
}
console.log(`\n  ${Object.keys(declared).length - bad}/${Object.keys(declared).length} declared values match the tree`);
if (PLANT_HASH || PLANT_COUNT) {
  console.log(`  (a value was PLANTED wrong on purpose; a non-zero exit is the checker working)`);
}
process.exit(bad === 0 ? 0 : 1);
