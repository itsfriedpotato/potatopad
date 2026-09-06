#!/usr/bin/env node
// EVERY TEST ADDED OR CHANGED BY THIS REMEDIATION, SHOWN RED FOR THE RIGHT
// REASON.
//
// A green test is not evidence a test works. Each case below applies a
// transient mutation, runs the suite, and asserts that the named tests FAIL and
// that at least one of them fails on the assertion that names the property -
// not on an unrelated one, and not by reverting somewhere else.
//
// It also asserts the tests that MUST NOT move stay green in the same run,
// which is what makes each red a statement about the mutation rather than about
// a broken tree.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const TRACKER = "src/ArgusV4RewardTracker.sol";
const TOML = "foundry.toml";
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const pristine = new Map([[TRACKER, sha(TRACKER)], [TOML, sha(TOML)]]);

function apply(edits) {
  const backups = [];
  for (const [p] of edits) {
    const bak = p + ".mutbak";
    if (fs.existsSync(bak)) throw new Error(`REFUSING: ${bak} exists`);
    fs.copyFileSync(p, bak); backups.push([p, bak]);
  }
  for (const [p, from, to] of edits) {
    const s = fs.readFileSync(p, "utf8");
    const n = s.split(from).length - 1;
    if (n !== 1) throw new Error(`MUTANT NOT APPLIED to ${p}: anchor matched ${n} times`);
    fs.writeFileSync(p, s.replace(from, to));
  }
  return () => { for (const [p, bak] of backups) { fs.copyFileSync(bak, p); fs.unlinkSync(bak); } };
}

function runTests(matchContract) {
  try {
    const out = execFileSync("forge",
      ["test", "--match-contract", matchContract, "--threads", "1", "-vv"],
      {encoding: "utf8", stdio: ["pipe", "pipe", "pipe"]});
    return {failed: false, out};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

const CASES = [
  {
    id: "M1", contract: "AuditP4$",
    why: "THE SHIPPED DEFECT restored: _clearStranded moved back before the send",
    edits: [[TRACKER,
      `        accountedBalance -= amount;\n\n        if (_transfer(payoutAsset, destination, amount)) {\n            _clearStranded(user);\n`,
      `        accountedBalance -= amount;\n        _clearStranded(user);\n\n        if (_transfer(payoutAsset, destination, amount)) {\n`]],
    mustFail: ["test_A1_aFailedPayoutLeavesTheStrandedMarkerAlone",
      "test_A2_theGraceWindowCompletesDespiteTheSameGriefing",
      "test_A4_anHonestKeeperNoLongerResetsTheWindow",
      "test_A6_afterTheFoldTheUnpayableHolderStopsDilutingEveryoneElse"],
    mustPass: ["test_A3_control_withoutTheGriefingCallsItDoesRedistribute"],
    // A-2 fails at the IN-LOOP marker assertion, which fires before the
    // redistribution one. That is the right reason and an earlier one; the
    // first draft of this harness demanded the later message and reported a
    // correct test as "red for the wrong reason".
    mustSay: ["a payout that moved nothing changed the marker",
      "the marker moved in round",
      "a routine batch still wiped the marker",
      "the only post-launch exclusion path still cannot complete"],
  },
  {
    id: "M3", contract: "RemediateExternalSurface",
    why: "EV5's shape: a NEW external payout function is added to the tracker",
    edits: [[TRACKER,
      `    /// @dev P-4. Every path that actually moves value clears the marker`,
      `    function sweepTo(address user, address to) external nonReentrant returns (uint256 amount) {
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

    /// @dev P-4. Every path that actually moves value clears the marker`]],
    mustFail: ["test_S1_rewardTrackerSurfaceIsPinned", "test_S2_theValueMovingSurfaceIsSixFunctions"],
    mustPass: ["test_S0_control_theComparatorDetectsBothDirections",
      "test_S3_launchTokenSurfaceIsPinned", "test_S4_launchConfigSurfaceIsPinned"],
    mustSay: ["the external surface WIDENED", "a new payout surface appeared"],
  },
  {
    id: "M6", contract: "AuditP4Instrument",
    why: "foundry.toml narrowed back to the subject branch's fs_permissions",
    edits: [[TOML,
      `fs_permissions = [{ access = "read", path = "./out" }, { access = "read", path = "./src" }]`,
      `fs_permissions = [{ access = "read", path = "./out" }]`]],
    mustFail: ["test_A5_theSourceIsReadableSoTheOrderingCensusCanRunInCI"],
    mustPass: [],
    mustSay: [],
  },
];

console.log("\nDEMONSTRATED RED FOR EVERY TEST ADDED OR CHANGED\n");
let failures = 0;
for (const c of CASES) {
  let restore = () => {}, verdict = "", notes = [];
  try {
    restore = apply(c.edits);
    const r = runTests(c.contract);
    const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out)
      || new RegExp(`${t}[^\\n]*\\n[^\\n]*FAIL`).test(r.out);
    const green = (t) => new RegExp(`\\[PASS\\][^\\n]*${t}`).test(r.out);
    const missingRed = c.mustFail.filter((t) => !red(t));
    const missingGreen = c.mustPass.filter((t) => !green(t));
    const missingSay = c.mustSay.filter((m) => !r.out.includes(m));
    if (missingRed.length) notes.push(`did NOT go red: ${missingRed.join(", ")}`);
    if (missingGreen.length) notes.push(`did NOT stay green: ${missingGreen.join(", ")}`);
    if (missingSay.length) notes.push(`red for the WRONG reason, missing: "${missingSay.join('" , "')}"`);
    verdict = notes.length === 0 ? "OK" : "PROBLEM";
  } catch (e) {
    verdict = "HARNESS-ERROR"; notes.push(String(e.message).split("\n")[0]);
  } finally { restore(); }
  for (const [p, want] of pristine) {
    if (sha(p) !== want) { console.error(`\n*** TREE NOT RESTORED: ${p} ***`); process.exit(3); }
  }
  if (verdict !== "OK") failures++;
  console.log(`  ${verdict === "OK" ? "PASS" : "FAIL"}  ${c.id.padEnd(4)} ${c.why}`);
  console.log(`         red:   ${c.mustFail.join(", ") || "(none)"}`);
  if (c.mustPass.length) console.log(`         green: ${c.mustPass.join(", ")}`);
  for (const n of notes) console.log(`         !! ${n}`);
}
execFileSync("forge", ["build"], {stdio: "pipe"});
console.log(`\n  src/ and foundry.toml verified byte-identical after every case`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
