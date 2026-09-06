#!/usr/bin/env node
// PROVE THE INSTRUMENT, NOT THE FIX.
//
// A green census is not evidence that a census works. This applies seven
// transient mutations to `src/`, rebuilds, runs the census, and asserts the
// verdict each one MUST produce. The five the brief requires are M1..M5; the
// baseline and the historical control bracket them.
//
//   BASE  clean tree                                          -> GREEN
//   M1    the shipped defect: clear BEFORE a non-reverting send -> RED (rule 1)
//   M2    the INVERSE defect: a paying path that never clears   -> RED (rule 2)
//   M2b   the REAL pre-remediation v3 tracker from the merge
//         base - instances four and five, as they actually
//         shipped, not a synthesised stand-in                   -> RED (rule 2)
//   M3    a NEW function that commits a field before a send and
//         forgets to restore it on the park branch              -> RED (rule 1)
//   M4    a comment-only edit                                   -> GREEN
//   M5    a whitespace-only edit                                -> GREEN
//
// SAFETY. Every mutation is written through `apply()`, which refuses to start
// if a backup already exists and restores unconditionally in a `finally`. The
// sha256 of every mutated file is re-verified against the pristine copy after
// each case, and the run aborts if one does not match - a mutation harness that
// leaves the tree dirty is worse than no harness.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING. The auditor
// ran concurrent `forge test` commands against a tree its own harness was
// mutating and silently lost 6 of 25 mutants to NOT_APPLIED.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const SRC = "src";
const TRACKER = `${SRC}/ArgusV4RewardTracker.sol`;
const V3 = `${SRC}/ArgusDividendTracker.sol`;
const CENSUS = "tools/remediate-v4-token/ordering-census.mjs";
const EXPECT_CONTRACTS = "10";

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const pristine = new Map([[TRACKER, sha(TRACKER)], [V3, sha(V3)]]);

// `--skip test/**`: the census reads only `src/` artifacts, and building the
// test tree would make an unrelated TEST compile failure look like an
// instrument result. M2b is the case that proves the point - arc-chain's
// remediation suite references `CLEAR_PAID_OWN_ADDRESS`, which the
// pre-remediation tracker does not have, so the historical control could not
// be compiled at all with tests in scope.
function build() {
  execFileSync("forge", ["build", "--ast", "--skip", "test/**"], {stdio: "pipe"});
}
function census() {
  try {
    const out = execFileSync("node", [CENSUS, "--expect-contracts", EXPECT_CONTRACTS],
      {encoding: "utf8", stdio: ["pipe", "pipe", "pipe"]});
    return {code: 0, out};
  } catch (e) {
    return {code: e.status, out: (e.stdout || "") + (e.stderr || "")};
  }
}

// `edits` is [path, from, to][]; `from` === null means "replace whole file".
// Fail FAST and LOUD on a stale backup rather than once per case. A leaked
// `.mutbak` used to make every remaining case report "REFUSING", which reads
// like five defects and is one stale file.
for (const f of fs.readdirSync("src")) {
  if (f.endsWith(".mutbak")) {
    console.error(`\n*** STALE BACKUP src/${f} - a previous run did not restore.`);
    console.error(`*** Compare it against the working file, then delete it. Refusing to run.\n`);
    process.exit(3);
  }
}

function apply(edits) {
  const backups = [];
  for (const [p] of edits) {
    const bak = p + ".mutbak";
    if (fs.existsSync(bak)) throw new Error(`REFUSING: ${bak} already exists - a previous run did not restore`);
    fs.copyFileSync(p, bak);
    backups.push([p, bak]);
  }
  // Undo is defined BEFORE the first edit, and a failure to apply runs it.
  // Without this an anchor that stops matching leaves a `.mutbak` behind, and
  // every later case then refuses to start - one stale anchor took four cases
  // down with it, which reads like four defects and is one.
  const undo = () => {
    for (const [p, bak] of backups) {
      if (fs.existsSync(bak)) { fs.copyFileSync(bak, p); fs.unlinkSync(bak); }
    }
  };
  try {
    for (const [p, from, to] of edits) {
      if (from === null) { fs.writeFileSync(p, to); continue; }
      const s = fs.readFileSync(p, "utf8");
      const n = s.split(from).length - 1;
      if (n !== 1) throw new Error(`MUTANT NOT APPLIED to ${p}: anchor matched ${n} times, expected 1`);
      fs.writeFileSync(p, s.replace(from, to));
    }
  } catch (e) { undo(); throw e; }
  return undo;
}

const v3PreRemediation = execFileSync("git",
  ["show", "1bee81a:contracts-ark/src/ArgusDividendTracker.sol"], {encoding: "utf8", maxBuffer: 1 << 26});

const CASES = [
  {
    id: "BASE", edits: [], expect: "GREEN",
    why: "the committed tree, with the fix applied",
  },
  {
    id: "M1", expect: "RED", rule: 1, mustSay: "strandedSince is NOT restored",
    why: "THE SHIPPED DEFECT: clear moved back BEFORE a send that does not revert",
    edits: [[TRACKER,
      `        accountedBalance -= amount;\n\n        if (_transfer(payoutAsset, destination, amount)) {\n            _clearStranded(user);\n`,
      `        accountedBalance -= amount;\n        _clearStranded(user);\n\n        if (_transfer(payoutAsset, destination, amount)) {\n`]],
  },
  {
    id: "M2", expect: "RED", rule: 2, mustSay: "never clears strandedSince",
    why: "THE INVERSE DEFECT: _payOrPark pays in full and never clears the marker",
    edits: [[TRACKER,
      `        if (_transfer(payoutAsset, destination, amount)) {\n            _clearStranded(user);\n`,
      `        if (_transfer(payoutAsset, destination, amount)) {\n`]],
  },
  {
    id: "M2b", expect: "RED", rule: 2, mustSay: "never clears strandedSince",
    why: "INSTANCES FOUR AND FIVE, AS THEY REALLY SHIPPED: the v3 tracker at the merge base",
    edits: [[V3, null, v3PreRemediation]],
  },
  {
    id: "M3", expect: "RED", rule: 1, mustSay: "totalPaid is NOT restored",
    why: "A NEW payout function that commits a field before the send and forgets it on the park branch",
    edits: [[TRACKER,
      `    function _clearStranded(address user) internal {`,
      `    /// @notice MUTANT M3 - a new payout surface with an incomplete park branch.
    function sweepTo(address user, address to) external nonReentrant returns (uint256 amount) {
        _settle(user);
        amount = pending[user];
        if (amount == 0) return 0;

        pending[user] = 0;
        totalPaid += amount;
        accountedBalance -= amount;

        if (_transfer(payoutAsset, to, amount)) {
            _clearStranded(user);
            return amount;
        }
        pending[user] = amount;
        accountedBalance += amount;
        return 0;
    }

    function _clearStranded(address user) internal {`]],
  },
  {
    id: "M4", expect: "GREEN",
    why: "A COMMENT-ONLY edit - the verdicts must not move",
    edits: [[TRACKER,
      `    function _clearStranded(address user) internal {`,
      `    // M4: a comment inserted directly above the clear, changing every byte
    // offset in the rest of the file and nothing else.
    function _clearStranded(address user) internal {`]],
  },
  {
    id: "M5", expect: "GREEN",
    why: "A WHITESPACE-ONLY edit - the verdicts must not move",
    edits: [[TRACKER,
      `        if (_transfer(payoutAsset, destination, amount)) {\n            _clearStranded(user);\n`,
      `        if (_transfer(payoutAsset, destination, amount)) {\n\n\n            _clearStranded(user);\n\n`]],
  },
];

// A PLAIN `forge build` STRIPS THE AST OUT OF EVERY ARTIFACT IT REWRITES, and
// an incremental `--ast` build will not put it back for a source that has not
// changed. The census would then silently see fewer contracts than exist -
// which its `--expect-contracts` guard turns into a hard error rather than a
// green run. One forced build here removes the ambiguity.
console.log("\nPROVING THE ORDERING CENSUS");
console.log("  (forcing a full --ast build first; a plain `forge build` strips ASTs)\n");
execFileSync("forge", ["build", "--ast", "--force", "--skip", "test/**"], {stdio: "pipe"});
let failures = 0;
for (const c of CASES) {
  let restore = () => {};
  let verdict, detail = "";
  try {
    restore = apply(c.edits);
    build();
    const r = census();
    verdict = r.code === 0 ? "GREEN" : r.code === 1 ? "RED" : `ERROR(${r.code})`;
    if (c.mustSay && !r.out.includes(c.mustSay)) {
      detail = `  <-- RED, but NOT for the right reason: never said "${c.mustSay}"`;
      verdict = "RED-WRONG-REASON";
    } else if (c.rule) {
      const line = r.out.split("\n").find((l) => l.includes("[RULE " + c.rule + "]"));
      detail = line ? `\n           ${line.trim()}` : "";
    }
  } catch (e) {
    verdict = "HARNESS-ERROR";
    detail = "  " + String(e.message).split("\n")[0];
  } finally {
    restore();
  }
  for (const [p, want] of pristine) {
    if (sha(p) !== want) { console.error(`\n*** TREE NOT RESTORED: ${p} ***`); process.exit(3); }
  }
  const ok = verdict === c.expect;
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${c.id.padEnd(5)} expect ${c.expect.padEnd(5)} got ${verdict.padEnd(5)}  ${c.why}${detail}`);
}

// Restore the tree to the committed build so nothing downstream sees a mutant.
build();
console.log(`\n  src/ verified byte-identical after every case`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
