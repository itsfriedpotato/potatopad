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
const TOKEN = "src/ArgusV4LaunchToken.sol";
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const AUDIT_T = "test/unit/AuditV4LaunchToken.t.sol";
const pristine = new Map([[TRACKER, sha(TRACKER)], [TOML, sha(TOML)], [TOKEN, sha(TOKEN)],
  // M9c mutates a TEST file, so the restore check has to watch one too.
  [AUDIT_T, sha(AUDIT_T)]]);

// Fail FAST and LOUD on a stale backup rather than once per case. A leaked
// `.mutbak` used to make every remaining case report "REFUSING", which reads
// like five defects and is one stale file.
// `test/unit` is swept too: M9c mutates a test file, so a leaked backup can now
// land outside `src/`, and a guard that only looks where the old cases wrote is
// the same shape of blind spot this harness exists to catch.
for (const dir of ["src", "test/unit"]) {
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(".mutbak")) {
      console.error(`\n*** STALE BACKUP ${dir}/${f} - a previous run did not restore.`);
      console.error(`*** Compare it against the working file, then delete it. Refusing to run.\n`);
      process.exit(3);
    }
  }
}

function apply(edits) {
  const backups = [];
  for (const [p] of edits) {
    const bak = p + ".mutbak";
    if (fs.existsSync(bak)) throw new Error(`REFUSING: ${bak} exists`);
    fs.copyFileSync(p, bak); backups.push([p, bak]);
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
      `    function _clearStranded(address user) internal {`,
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

    function _clearStranded(address user) internal {`]],
    mustFail: ["test_S1_rewardTrackerSurfaceIsPinned", "test_S2_theValueMovingSurfaceIsSixFunctions"],
    mustPass: ["test_S0_control_theComparatorDetectsBothDirections",
      "test_S3_launchTokenSurfaceIsPinned", "test_S4_launchConfigSurfaceIsPinned"],
    mustSay: ["the external surface WIDENED", "a new payout surface appeared"],
  },
  {
    id: "M7", contract: "RemediateNatspec",
    why: "the header's departure count put back to FOUR while the code declares five",
    edits: [["src/ArgusV4RewardTracker.sol", "WITH FIVE\n///      DELIBERATE DEPARTURES", "WITH FOUR\n///      DELIBERATE DEPARTURES"]],
    mustFail: ["test_R1_theDeparturesAreFiveAndTheHeaderSaysFive",
      "test_R2_control_theDepartureScanCanSeeBothPresenceAndAbsence"],
    mustPass: ["test_R3_theTrackerCitesNoLineNumberAtAll"],
    mustSay: ["the header's spelled count does not match", "the header still says FOUR"],
  },
  {
    id: "M8", contract: "RemediateNatspec",
    why: "a SIXTH departure declared without touching the header sentence",
    edits: [["src/ArgusV4RewardTracker.sol",
      "///      ------------------------------------------------------------------\n///      P-4",
      "///      ------------------------------------------------------------------\n///      P-6  AN UNDECLARED SIXTH DEPARTURE.\n///      ------------------------------------------------------------------\n///      P-4"]],
    mustFail: ["test_R1_theDeparturesAreFiveAndTheHeaderSaysFive",
      "test_R2_control_theDepartureScanCanSeeBothPresenceAndAbsence"],
    mustPass: ["test_R3_theTrackerCitesNoLineNumberAtAll"],
    mustSay: ["the departure count changed", "CONTROL FAILED: P-6 found"],
  },
  {
    id: "M9", contract: "RemediateNatspec",
    why: "a line-number citation into the v3 tracker reintroduced - one of the FOUR the old blacklist knew",
    edits: [["src/ArgusV4RewardTracker.sol",
      "///      `reclaimStranded`.",
      "///      `reclaimStranded`, at `:724`."]],
    mustFail: ["test_R3_theTrackerCitesNoLineNumberAtAll"],
    mustPass: ["test_R1_theDeparturesAreFiveAndTheHeaderSaysFive"],
    mustSay: ["a line-number citation appeared"],
  },
  {
    // 🔴 THE CASE THE OLD TEST WOULD HAVE PASSED. `test_R3` used to check four
    // literals - :724, :737, :599, :988 - under a name and a record sentence
    // that both claimed universality. An independent close pass walked `:803`
    // past it: a REAL, CURRENT `_clearStranded` call site in the v3 tracker,
    // cited into this file, left the test green. M9 above proves the test
    // catches a citation it was told about; only this one proves it catches a
    // citation it was NOT told about, which is the whole difference between a
    // blacklist and a rule.
    id: "M9b", contract: "RemediateNatspec",
    why: "a line number the old four-literal blacklist did not know (:803) cited into the tracker",
    edits: [["src/ArgusV4RewardTracker.sol",
      "///      `reclaimStranded`.",
      "///      `reclaimStranded`, at `:803`."]],
    mustFail: ["test_R3_theTrackerCitesNoLineNumberAtAll"],
    mustPass: ["test_R1_theDeparturesAreFiveAndTheHeaderSaysFive",
      "test_R5_control_bothCitationDetectorsFireOnAPlantedCitation"],
    mustSay: ["a line-number citation appeared"],
  },
  {
    // C-3's class: the stale citation INSIDE a file this branch owns. `test_R3`
    // is scoped to the tracker source, so it is structurally blind to this;
    // `test_R4` is the guard, and this is the proof it fires. The mutation
    // targets a TEST file, which is why `foundry.toml` now permits reading
    // `./test` - without that the guard cannot see the tree it lives in.
    id: "M9c", contract: "RemediateNatspec",
    why: "a line-number citation into the tracker reintroduced in a test file the branch owns",
    edits: [["test/unit/AuditV4LaunchToken.t.sol",
      "    ///     ever claim.",
      "    ///     ever claim. See `ArgusV4RewardTracker" + ".sol:822`."]],
    mustFail: ["test_R4_noBranchOwnedFileCitesALineNumberIntoTheTracker"],
    mustPass: ["test_R3_theTrackerCitesNoLineNumberAtAll",
      "test_R5_control_bothCitationDetectorsFireOnAPlantedCitation"],
    mustSay: ["a line-number citation into the tracker appeared in"],
  },
  {
    id: "MF1", contract: "RemediateF2Timing",
    why: "deposit() stops distributing in the same call, so it no longer snapshots at arrival",
    edits: [[TRACKER,
      "        accountedBalance += received;\n        _deposit(received);",
      "        accountedBalance += received;"]],
    mustFail: ["test_F2c_depositSnapshotsAtArrivalAndAPlainTransferCannot"],
    mustPass: [],
    mustSay: ["the honest holder did not take it all"],
  },
  {
    id: "MF2", contract: "RemediateF2Timing",
    why: "the settle credits double, so the raider's take stops equalling its share fraction",
    // NOT `_settle`: `withdrawableOf` re-implements that arithmetic on its own
    // line, so mutating `_settle` alone is INVISIBLE to any test that reads the
    // view. That is finding F-4, and MF4 below is the mutant for it.
    edits: [[TRACKER,
      "        accPerShareX128 += (total << 128) / shares;",
      "        accPerShareX128 += (total << 127) / shares;"]],
    mustFail: ["test_F2a_theRaidersTakeIsExactlyItsShareFractionOfTheDeposit",
      "test_F2b_theProfitabilityThresholdIsIndependentOfPositionSize"],
    mustPass: [],
    mustSay: ["the take is not proportional to the share fraction"],
  },
  {
    id: "MF4", contract: "RemediateF3Unfunded",
    why: "the settle credits double while the view does not - the divergence F-4 closes",
    edits: [[TRACKER,
      "pending[account] += (shares * (perShare - debt)) >> 128;",
      "pending[account] += (shares * (perShare - debt)) >> 127;"]],
    mustFail: ["test_F4_theAdvertisedAmountEqualsTheAmountActuallyPaid"],
    mustPass: ["test_F3b_aShareExistsOnlyBecauseATransferCreatedIt"],
    mustSay: ["the view and the settle disagree"],
  },
  {
    id: "MF3", contract: "RemediateF3Unfunded",
    why: "the token stops syncing shares, which is the 'inert until funded' design F-3b argues against",
    edits: [[TOKEN,
      "        if (from != address(0)) _trySetShare(tracker, from);\n        if (to != address(0)) _trySetShare(tracker, to);",
      "        if (from != address(0) && false) _trySetShare(tracker, from);\n        if (to != address(0) && false) _trySetShare(tracker, to);"]],
    mustFail: ["test_F3a_theSurchargeReproduces", "test_F3b_aShareExistsOnlyBecauseATransferCreatedIt"],
    mustPass: [],
    mustSay: ["CONTROL: a transfer DOES create a share"],
  },
  {
    // The matcher covers RemediateNatspec too, because `test_R4` reads the
    // branch's own test sources and is therefore LOAD-BEARING on the `./test`
    // permission this pass added. Narrowing the permission must be loud in
    // every test that depends on it, not just the one that documented it.
    id: "M6", contract: "AuditP4Instrument|RemediateNatspec",
    why: "foundry.toml narrowed back to the subject branch's fs_permissions",
    // The anchor carries `./test` because the correction pass added it for
    // `RemediateNatspec.test_R4`. It broke this case when it landed, which is
    // the harness doing its job: an anchor that stops matching is reported as
    // NOT APPLIED rather than passing over a mutation that never happened.
    edits: [[TOML,
      `fs_permissions = [{ access = "read", path = "./out" }, { access = "read", path = "./src" }, { access = "read", path = "./test" }]`,
      `fs_permissions = [{ access = "read", path = "./out" }]`]],
    mustFail: ["test_A5_theSourceIsReadableSoTheOrderingCensusCanRunInCI",
      "test_R3_theTrackerCitesNoLineNumberAtAll",
      "test_R4_noBranchOwnedFileCitesALineNumberIntoTheTracker"],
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
// `--ast`, not a plain build: a plain `forge build` strips the AST out of the
// artifacts and would leave the ordering census unable to run afterwards.
execFileSync("forge", ["build", "--ast"], {stdio: "pipe"});
console.log(`\n  src/ and foundry.toml verified byte-identical after every case`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
