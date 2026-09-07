#!/usr/bin/env node
// PROVE THE INSTRUMENT, NOT THE FIX.
//
// A green census is not evidence that a census works. This applies transient
// mutations to `src/`, rebuilds, runs the census, and asserts the verdict each
// one MUST produce. The count is printed at the end rather than written here,
// because a count in a comment is the thing that drifts.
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
// THE LIBRARY CASES, added with library coverage. Each is the positive control
// for one piece of it, and L1 is the one that matters: the FIRST draft of that
// coverage - deleting the `contractKind` filter and nothing else - passed L1's
// mutant with `SAFE (parks, and nothing was committed before the send)`, which
// is a verdict of safety on a planted defect rather than a blind spot.
//
//   L1    the RULE 1 shape INSIDE a library, written through the
//         only thing library code can write: a `storage` pointer
//         parameter                                             -> RED (rule 1)
//   L2    a library send whose success the CALLER branches on -
//         the `via:` row must be examined, not merely disclosed  -> RED (rule 1)
//   L3    the commit made BY the library through a pointer the
//         caller handed it, mapped back by argument position     -> RED (rule 1)
//   L4    a comment-only edit inside the library                 -> GREEN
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
import {privateArtifacts, dirFingerprint, repoOutUntouched, REPO_OUT} from "../lib/private-artifacts.mjs";

const SRC = "src";
const TRACKER = `${SRC}/ArgusV4RewardTracker.sol`;
const V3 = `${SRC}/ArgusDividendTracker.sol`;
const DEVBUY = `${SRC}/libraries/ArgusV4DevBuy.sol`;
const HPORTAL = `${SRC}/ArgusV4HookedPortal.sol`;
const CENSUS = "tools/remediate-v4-token/ordering-census.mjs";

// 🔴 THE PINS ARE READ FROM THE MAKEFILE, NOT RETYPED HERE, AND THAT IS THE FIX
// FOR A DEFECT THIS FILE WAS CARRYING RATHER THAN A FLOURISH.
//
// `EXPECT_CONTRACTS` was the string "10" while `make census` had long since
// moved to 14. Every case therefore ran a census that exited 2 before it
// reported anything, and `make prove` was 0/7 - measured, not inferred:
//
//     FAIL  BASE  expect GREEN got ERROR(2)
//     FAIL  M1    expect RED   got RED-WRONG-REASON
//     ... 0/7 cases behaved as required
//
// A prover with its own copy of a number the gate also holds is a count-drift
// defect waiting for the next commit that adds a contract. Parsing the gate's
// own line makes the two physically incapable of disagreeing.
function makefilePins() {
  const mk = fs.readFileSync("Makefile", "utf8");
  const line = mk.split("\n").find((l) => l.includes("ordering-census.mjs") && l.includes("--expect-"));
  if (!line) throw new Error("cannot find the census invocation in ./Makefile - refusing to guess its pins");
  const grab = (flag) => {
    const m = line.match(new RegExp(`${flag}\\s+(\\d+)`));
    if (!m) throw new Error(`Makefile census line carries no ${flag} - refusing to guess it`);
    return m[1];
  };
  return {contracts: grab("--expect-contracts"), libraries: grab("--expect-libraries")};
}
const PINS = makefilePins();

// `--expect-untested` is DELIBERATELY NOT passed to the mutant runs. A mutation
// that adds a paying function legitimately moves that count (M3 and L1 both
// do), so pinning it here would turn a correct mutation into an instrument
// refusal and hide the verdict the case exists to assert. The discovery pins
// are passed, because no mutation here adds or removes a contract or a library.
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const pristine = new Map([[TRACKER, sha(TRACKER)], [V3, sha(V3)],
  [DEVBUY, sha(DEVBUY)], [HPORTAL, sha(HPORTAL)]]);

// PRIVATE BUILD DIRECTORIES. This harness mutates `src/` and shells out to
// `forge`; without this it writes the same `out/` an ordinary `forge test`
// reads, and a run killed between foundry's artifact write and its cache write
// leaves a MUTANT artifact behind that every other instrument calls clean. See
// `tools/lib/private-artifacts.mjs`.
const {ENV, OUT} = privateArtifacts("census-prove");
const repoOutBefore = dirFingerprint(REPO_OUT);   // ABSOLUTE: `dirFingerprint` hashes each
                                                 // file PATH, so a relative root never matches
                                                 // `repoOutUntouched`, which resolves. Caught by
                                                 // the check firing on a run that leaked nothing.

// `--skip test/**`: the census reads only `src/` artifacts, and building the
// test tree would make an unrelated TEST compile failure look like an
// instrument result. M2b is the case that proves the point - arc-chain's
// remediation suite references `CLEAR_PAID_OWN_ADDRESS`, which the
// pre-remediation tracker does not have, so the historical control could not
// be compiled at all with tests in scope.
function build() {
  execFileSync("forge", ["build", "--ast", "--skip", "test/**"], {stdio: "pipe", env: ENV});
}
function census() {
  try {
    const out = execFileSync("node", [CENSUS, "--out", OUT,
      "--expect-contracts", PINS.contracts, "--expect-libraries", PINS.libraries],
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
//
// 🔴 THE SCAN IS NOW RECURSIVE. It read only the top level of `src/`, which was
// correct while every mutated file sat there and became wrong the moment the
// library cases arrived: `src/libraries/ArgusV4DevBuy.sol.mutbak` is exactly
// the leak this check exists to catch, and the check could not see it. A guard
// that stops covering the files added after it was written is the same class of
// dead instrument as the census this file proves.
for (const f of (function scan(d) {
  const out = [];
  for (const e of fs.readdirSync(d, {withFileTypes: true})) {
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) out.push(...scan(p)); else out.push(p);
  }
  return out;
})("src")) {
  if (f.endsWith(".mutbak")) {
    console.error(`\n*** STALE BACKUP ${f} - a previous run did not restore.`);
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

  // ---- THE LIBRARY CASES -------------------------------------------------
  // Added with library coverage, and each one is the positive control for a
  // piece of it. Without these, "the census can see libraries now" is a claim
  // about a code path nothing has ever driven - and the naive version of that
  // change PASSED L1 while the defect was sitting in front of it.
  {
    id: "L1", expect: "RED", rule: 1, mustSay: "owed is NOT restored",
    why: "THE SHIPPED DEFECT'S SHAPE, INSIDE A LIBRARY: committed before a parking send, never restored",
    // A library has no state variables - Solidity forbids them - so the ONLY
    // way library code writes anything is a `storage` pointer parameter. That
    // is what makes this the honest shape of the defect here, and it is exactly
    // what the filter-deletion-only version of the fix could not see: it
    // printed `SAFE (parks, and nothing was committed before the send)`.
    edits: [[DEVBUY,
      `    function devBuy(`,
      `    /// @notice MUTANT L1 - the RULE 1 defect shape, planted inside the library.
    function sweepRefund(mapping(address => uint256) storage owed, address to, uint256 amount)
        external
    {
        owed[to] = 0;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) {
            emit DevBuy(address(0), to, 0, amount);
        }
    }

    function devBuy(`]],
  },
  {
    id: "L2", expect: "RED", rule: 1, mustSay: "mutantOwed is NOT restored",
    why: "FIX (B): a library send the CALLER branches on - the via: row is examined, not merely disclosed",
    // `sendSites` must produce a `via:ArgusV4DevBuy.payOut` row for the caller
    // AND `findFailurePath` must resolve the `if (!...)` around it. Without the
    // library half of `sendSites` there is no send site here at all and the
    // function does not appear in the census.
    edits: [
      [DEVBUY, `    function devBuy(`,
        `    /// @notice MUTANT L2 - a library send whose success the caller reads.
    function payOut(address to, uint256 amount) external returns (bool ok) {
        (ok,) = to.call{value: amount}("");
    }

    function devBuy(`],
      [HPORTAL, `    function unlockCallback(bytes calldata data) external returns (bytes memory) {`,
        `    mapping(address => uint256) private mutantOwed;

    /// @notice MUTANT L2 - commits, sends THROUGH THE LIBRARY, parks, forgets.
    function mutantPay(address user) external {
        uint256 amount = mutantOwed[user];
        mutantOwed[user] = 0;
        if (!ArgusV4DevBuy.payOut(user, amount)) {
            emit MutantParked(user);
        }
    }

    event MutantParked(address indexed user);

    function unlockCallback(bytes calldata data) external returns (bytes memory) {`],
    ],
  },
  {
    id: "L3", expect: "RED", rule: 1, mustSay: "mutantOwed is NOT restored",
    why: "FIX (B), the write half: the LIBRARY writes the caller's state through a storage pointer",
    // The caller's own commit block is EMPTY here - it writes nothing itself.
    // The zeroing happens inside the library, through the pointer the caller
    // handed it, and the census only sees it by mapping parameter POSITION 0
    // back to the argument `mutantOwed`. Delete that mapping and this case
    // reports `SAFE (parks, and nothing was committed before the send)`, which
    // is the same false green L1 catches one layer down.
    edits: [
      [DEVBUY, `    function devBuy(`,
        `    /// @notice MUTANT L3 - the library zeroes a mapping it was handed.
    function markPaid(mapping(address => uint256) storage owed, address who) external {
        owed[who] = 0;
    }

    function devBuy(`],
      [HPORTAL, `    function unlockCallback(bytes calldata data) external returns (bytes memory) {`,
        `    mapping(address => uint256) private mutantOwed;

    /// @notice MUTANT L3 - the commit is made BY THE LIBRARY, then a parking send.
    function mutantPay2(address user) external {
        uint256 amount = mutantOwed[user];
        ArgusV4DevBuy.markPaid(mutantOwed, user);
        (bool ok,) = user.call{value: amount}("");
        if (!ok) {
            emit MutantParked(user);
        }
    }

    event MutantParked(address indexed user);

    function unlockCallback(bytes calldata data) external returns (bytes memory) {`],
    ],
  },
  {
    id: "L4", expect: "GREEN",
    why: "A COMMENT-ONLY edit INSIDE THE LIBRARY - the library verdicts must not move either",
    edits: [[DEVBUY, `    function devBuy(`,
      `    // L4: a comment inside the library, changing every byte offset after it
    // and nothing else. The offset-sensitivity control M4 applies to a
    // contract; the library rows are computed by the same code and get the
    // same control rather than inheriting M4's result by assumption.
    function devBuy(`]],
  },
];

// A PLAIN `forge build` STRIPS THE AST OUT OF EVERY ARTIFACT IT REWRITES, and
// an incremental `--ast` build will not put it back for a source that has not
// changed. The census would then silently see fewer contracts than exist -
// which its `--expect-contracts` guard turns into a hard error rather than a
// green run. One forced build here removes the ambiguity.
console.log("\nPROVING THE ORDERING CENSUS");
console.log("  (forcing a full --ast build first; a plain `forge build` strips ASTs)\n");
execFileSync("forge", ["build", "--ast", "--force", "--skip", "test/**"], {stdio: "pipe", env: ENV});
let failures = 0;
for (const c of CASES) {
  let restore = () => {};
  let verdict, detail = "";
  try {
    restore = apply(c.edits);
    build();
    const r = census();
    verdict = r.code === 0 ? "GREEN" : r.code === 1 ? "RED" : `ERROR(${r.code})`;
    // 🔴 THE ERROR CHECK COMES FIRST, AND IT DID NOT USED TO. `mustSay` ran
    // before the exit code was consulted, so a census that REFUSED TO RUN
    // (exit 2, e.g. a stale `--expect-contracts`) was relabelled
    // `RED-WRONG-REASON` - which reads as "the census fired and named the wrong
    // field" when what happened is that it never fired at all. Four of the
    // seven lines in the 0/7 run said that, and the one-line cause was a number
    // in this file. An instrument's failure report must not disguise a refusal
    // as a wrong answer.
    if (String(verdict).startsWith("ERROR")) {
      detail = `  <-- the census REFUSED TO RUN; this is not a verdict about the mutant`
        + `\n           ${(r.out.split("\n").find((l) => /^INSTRUMENT|^NO ARTIFACT/.test(l)) || "").trim()}`;
    } else if (c.mustSay && !r.out.includes(c.mustSay)) {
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
console.log(`  pins read from ./Makefile: --expect-contracts ${PINS.contracts} `
  + `--expect-libraries ${PINS.libraries}`);
if (!repoOutUntouched(repoOutBefore)) {
  console.error(`\n*** ISOLATION FAILED: this harness wrote the repo's own out/. `
    + `A mutant artifact may be sitting where the ordinary suite reads one; run \`forge clean\`.\n`);
  process.exit(3);
}
console.log(`  repo out/ verified untouched (harness built into ${OUT})`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
