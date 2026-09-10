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
// The hooked splitter joined this harness with `claim(address)`. Every CF case
// below mutates it, so it has to be in the restore check too - a file that is
// mutated but not fingerprinted is exactly the leak the check exists to catch.
const SPLITTER = "src/ArgusV4HookedSplitter.sol";
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const AUDIT_T = "test/unit/AuditV4LaunchToken.t.sol";
const pristine = new Map([[TRACKER, sha(TRACKER)], [TOML, sha(TOML)], [TOKEN, sha(TOKEN)],
  [SPLITTER, sha(SPLITTER)],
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
  // 🔴 ONE BACKUP PER FILE, NOT PER EDIT. A case may apply several edits to the
  // SAME source - CF1 rewrites four separate anchors in the splitter - and
  // backing the file up once per edit made the second one collide with its own
  // first backup. Worse, that collision threw BEFORE `undo` was defined, so the
  // backup already written leaked and every later case then refused to start:
  // one case's bug reported as eight. Found by CF1 the day it grew a second
  // edit; the same shape the comment below already describes for anchors.
  const paths = [...new Set(edits.map(([p]) => p))];
  try {
    for (const p of paths) {
      const bak = p + ".mutbak";
      if (fs.existsSync(bak)) throw new Error(`REFUSING: ${bak} exists`);
      fs.copyFileSync(p, bak); backups.push([p, bak]);
    }
  } catch (e) {
    for (const [q, bak] of backups) { if (fs.existsSync(bak)) { fs.copyFileSync(bak, q); fs.unlinkSync(bak); } }
    throw e;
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

// The three reentrancy anchors, named once and shared by CF6/CF7/CF8 so a
// source edit that moves them breaks every case at the same time rather than
// leaving one silently un-applied.
const CLAIM_GUARDED = `    function claim(address account) external nonReentrant returns (uint256 amountUsdc6, uint256 amount18) {`;
const CLAIM_UNGUARDED = `    function claim(address account) external returns (uint256 amountUsdc6, uint256 amount18) {`;
const WRITES_BEFORE_SEND = `            claimableQuote6[account] = 0;
            // BOTH WRITES ARE BEFORE THE SEND, AND BOTH ARE DEFENCES. The
            // second one is the third defence described in the header: moving
            // it below the value call leaves the account's share still counted
            // as owed while the balance backing it has already gone, which both
            // opens the drain this decrement closes and underflows
            // {distribute}'s \`balanceOf(quoteAsset) - accountedQuote6\` - the
            // second of those masks the first as an unrelated panic.
            accountedQuote6 -= amountUsdc6;
            // Full gas, unlike the pushes in {distribute}: this is its own
            // transaction, the caller is paying for it, and the recipient is
            // named rather than assumed - so a \`receive()\` that costs more than
            // the old 100,000-gas stipend is payable here and nowhere else.
            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();`;
const WRITES_AFTER_SEND = `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            claimableQuote6[account] = 0;
            accountedQuote6 -= amountUsdc6;`;
const WRITES_AFTER_SEND_NO_ACCOUNTING = `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            claimableQuote6[account] = 0;`;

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

  // ------------------------------------------------------------------------
  // `claim(address account)` ON THE HOOKED SPLITTER. FIVE CASES, ONE PER LINE
  // THE CHANGE ADDED OR MOVED, AND EACH ONE NAMES A DIFFERENT PROPERTY.
  //
  // The splitter's contract regex covers BOTH suites on purpose. The positive
  // control for most of these is not a second assertion inside the same test -
  // it is the SIBLING suite, `HookedSplitterCreatorClaimTest`, which measures
  // the self-service case the fix did not change. A mutation that breaks the
  // permissionless path while leaving the self-service one green is the
  // strongest available evidence that the new tests are reading the new
  // behaviour rather than the payout in general.
  // ------------------------------------------------------------------------
  {
    id: "CF1", contract: "HookedSplitterClaimForTest|HookedSplitterCreatorClaimTest",
    why: "THE DEFECT RESTORED: claim reads, zeroes AND PAYS `msg.sender` again, so a beneficiary that cannot originate a call is stranded",
    // 🔴 THE EDIT USED TO STOP HALF WAY, AND AN AUDIT CAUGHT IT. It rewrote the
    // two reads and the first zeroing to `msg.sender` and left the value call
    // and the whole token branch paying `account` - a shape that has never
    // existed on this contract, so the case graded correctly while its `why`
    // described a mutant it was not applying. A reader auditing coverage from
    // this manifest would have concluded the pre-fix behaviour was under test.
    // It now is: every `account` in the function body becomes `msg.sender`,
    // which IS the old `claim()`.
    edits: [[SPLITTER,
      `        amountUsdc6 = claimableQuote6[account];
        amount18 = claimableToken18[account];
        if (amountUsdc6 == 0 && amount18 == 0) revert NothingToClaim();`,
      `        amountUsdc6 = claimableQuote6[msg.sender];
        amount18 = claimableToken18[msg.sender];
        if (amountUsdc6 == 0 && amount18 == 0) revert NothingToClaim();`],
      [SPLITTER,
      `            claimableQuote6[account] = 0;
            // BOTH WRITES`,
      `            claimableQuote6[msg.sender] = 0;
            // BOTH WRITES`],
      [SPLITTER,
      `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            emit Claimed(account, quoteAsset, amountUsdc6);`,
      `            (bool ok,) = msg.sender.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            emit Claimed(msg.sender, quoteAsset, amountUsdc6);`],
      [SPLITTER,
      `            claimableToken18[account] = 0;
            accountedToken18 -= amount18;
            if (!_transfer(token, account, amount18)) revert TransferFailed();
            emit Claimed(account, token, amount18);`,
      `            claimableToken18[msg.sender] = 0;
            accountedToken18 -= amount18;
            if (!_transfer(token, msg.sender, amount18)) revert TransferFailed();
            emit Claimed(msg.sender, token, amount18);`]],
    mustFail: ["test_N1_aStrangerCanPayTheCreatorAndCannotPayItself",
      "test_N2_aCreatorThatLosesItsAuthorityAfterLaunchIsStillPaid",
      "test_N2b_aReceiveOnlyCreatorIsNoLongerStranded",
      "test_N3_aReceiverTooExpensiveForTheOldStipendIsPaidAtFullGas",
      "test_C5_aReceiveOnlyCreatorIsNotCrankPaidButIsClaimableByAnybody"],
    // 🔴 THE CONTROL THAT MAKES THIS CASE MEAN ANYTHING. `test_C2` is the
    // SELF-SERVICE claim - the creator pranking as itself - which is exactly
    // what this mutant restores, so it must stay GREEN. If it went red too,
    // the mutant would only be showing that a broken claim breaks everything.
    mustPass: ["test_C2_claimPaysExactlyTheParkedAmountAndOnlyTheCreator",
      "test_C1_theCreatorAccruesAndTheTreasuryIsStillPushed"],
    // The stranded beneficiary's claim finds the CALLER's empty account. That
    // revert IS the defect, and it is what these tests exist to refuse.
    mustSay: ["NothingToClaim"],
  },
  {
    id: "CF2", contract: "HookedSplitterClaimForTest",
    why: "a failed payout RE-PARKS and returns success instead of reverting - the house pattern's choice, inverted",
    edits: [[SPLITTER,
      `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) revert TransferFailed();
            emit Claimed(account, quoteAsset, amountUsdc6);`,
      `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");
            if (!ok) {
                claimableQuote6[account] = amountUsdc6;
                accountedQuote6 += amountUsdc6;
                amountUsdc6 = 0;
            } else {
                emit Claimed(account, quoteAsset, amountUsdc6);
            }`]],
    mustFail: ["test_N4_aCreatorThatCannotReceiveRevertsAndKeepsTheCredit"],
    mustPass: ["test_N1_aStrangerCanPayTheCreatorAndCannotPayItself",
      "test_N2_aCreatorThatLosesItsAuthorityAfterLaunchIsStillPaid"],
    mustSay: ["a claim to an account that cannot receive returned success instead of reverting"],
  },
  {
    id: "CF3", contract: "HookedSplitterClaimForTest",
    why: "🔴 THE ONE THAT WOULD MAKE THIS CHANGE WRONG: the guard comes off claim, so the payout callback can re-enter distribute",
    edits: [[SPLITTER,
      `    function claim(address account) external nonReentrant returns (uint256 amountUsdc6, uint256 amount18) {`,
      `    function claim(address account) external returns (uint256 amountUsdc6, uint256 amount18) {`]],
    // 🔴 N7 GOES RED TOO NOW, AND THE OLD NOTE HERE SAYING IT SHOULD NOT WAS
    // THE F-1 DEFECT WRITTEN DOWN. It read: "N7 STAYS GREEN AND THAT IS THE
    // FINDING, NOT AN OVERSIGHT ... N6 against the shared guard, N7 against the
    // zero-before-send ordering, which this mutation does not touch." The first
    // half was a correct observation of what the old N7 did. The conclusion was
    // wrong: N7 was not graded against the ordering either - it was graded
    // against a splitter holding exactly one payout, which refuses a second
    // send for want of money. N7 now asserts the SELECTOR of the refusal, and
    // with the guard gone the ordering alone answers `NothingToClaim`, which is
    // a different defence and says so.
    mustFail: ["test_N6_thePayoutCallbackCannotReenterDistribute",
      "test_N7_thePayoutCallbackCannotReenterClaim"],
    // N8 stays green and THAT is the honest asymmetry: it grades the outcome,
    // and with the ordering still in place no double payment happens. A mutant
    // that took all three down would mean the three are one test.
    mustPass: ["test_N8_oneCreditPaysExactlyOnceOnASplitterThatCouldPayTwice",
      "test_N1_aStrangerCanPayTheCreatorAndCannotPayItself"],
    mustSay: ["the payout callback re-entered distribute: the window is open again",
      "NOT by the reentrancy guard"],
  },
  {
    id: "CF4", contract: "HookedSplitterClaimForTest",
    why: "the 100,000-gas push stipend reintroduced on the withdrawal, so an expensive receive() becomes unpayable again",
    edits: [[SPLITTER,
      `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6)}("");`,
      `            (bool ok,) = account.call{value: ArgusUnits.toNative18(amountUsdc6), gas: 100_000}("");`]],
    mustFail: ["test_N3_aReceiverTooExpensiveForTheOldStipendIsPaidAtFullGas"],
    // The CHEAP receivers still get paid under the stipend, which is what makes
    // N3 a statement about the receiver's cost rather than about the payout.
    mustPass: ["test_N1_aStrangerCanPayTheCreatorAndCannotPayItself",
      "test_N2b_aReceiveOnlyCreatorIsNoLongerStranded"],
    mustSay: ["TransferFailed"],
  },
  {
    id: "CF5", contract: "HookedSplitterClaimForTest|HookedSplitterCreatorClaimTest",
    why: "the claim stops releasing accountedQuote6, so paid-out money stays counted as owed and the next crank cannot see it",
    edits: [[SPLITTER, "\n            accountedQuote6 -= amountUsdc6;\n            // Full gas,",
      "\n            // Full gas,"]],
    mustFail: ["test_N1_aStrangerCanPayTheCreatorAndCannotPayItself",
      "test_N7_thePayoutCallbackCannotReenterClaim"],
    mustPass: ["test_C1_theCreatorAccruesAndTheTreasuryIsStillPushed",
      "test_N5_anEmptyAccountAndTheZeroAddressBothRevertNothingToClaim"],
    mustSay: ["the accounting was not released"],
  },
  // -------------------------------------------------------------------------
  // CF6 / CF7 / CF8 - THE THREE CASES AN ADVERSARIAL AUDIT USED TO SHOW THAT
  // THIS SUITE GRADED NEITHER OF THE DEFENCES IT NAMED.
  //
  // CF3 alone (the guard off) was the only reentrancy mutant here, and the
  // audit's finding was that a SECOND edit in the same function silences it:
  // with the two state writes moved below the send, `accountedQuote6` is stale
  // against a balance that has already fallen, {distribute} reverts Panic 0x11
  // on `balanceOf - accountedQuote6`, and a test asserting only "the re-entry
  // did not succeed" reads that as a guard. Guard off AND zeroing after left
  // all 643 unit tests green - measured, not argued.
  //
  // The three below are that audit's AX2, AX1 and AX5 promoted into this
  // manifest, so the mask is a permanently graded case rather than a paragraph
  // in a report.
  // -------------------------------------------------------------------------
  {
    id: "CF6", contract: "HookedSplitterClaimForTest",
    why: "the ordering alone: both state writes move BELOW the send, guard untouched",
    edits: [[SPLITTER, WRITES_BEFORE_SEND, WRITES_AFTER_SEND]],
    // Only N7 can see this, and only from inside the payout callback: after the
    // claim returns the mapping reads zero either way. That is why the old N7
    // could not see it and why the new one reads the splitter mid-send.
    mustFail: ["test_N7_thePayoutCallbackCannotReenterClaim"],
    // N6 MUST stay green: the guard is intact, so the window really is shut.
    // N8 MUST stay green: no double payment happens while the guard holds.
    mustPass: ["test_N6_thePayoutCallbackCannotReenterDistribute",
      "test_N8_oneCreditPaysExactlyOnceOnASplitterThatCouldPayTwice",
      "test_N1_aStrangerCanPayTheCreatorAndCannotPayItself"],
    mustSay: ["the zero-before-send ordering is gone"],
  },
  {
    id: "CF7", contract: "HookedSplitterClaimForTest",
    why: "🔴 THE AUDIT'S F-1 EXACTLY: guard off AND zeroing after the send - the pair that used to leave 643/643 green",
    edits: [[SPLITTER, CLAIM_GUARDED, CLAIM_UNGUARDED], [SPLITTER, WRITES_BEFORE_SEND, WRITES_AFTER_SEND]],
    mustFail: ["test_N6_thePayoutCallbackCannotReenterDistribute",
      "test_N7_thePayoutCallbackCannotReenterClaim",
      "test_N8_oneCreditPaysExactlyOnceOnASplitterThatCouldPayTwice"],
    // 🔴 THE CONTROL THAT MAKES THIS CASE MEAN SOMETHING RATHER THAN EVERYTHING.
    // If the pair simply broke the contract, every claim test would go red and
    // this would be a statement about a broken tree. An ordinary claim is
    // unaffected: it pays the right account exactly once.
    mustPass: ["test_N1_aStrangerCanPayTheCreatorAndCannotPayItself",
      "test_N2b_aReceiveOnlyCreatorIsNoLongerStranded"],
    mustSay: ["the window is open again", "the claim itself reverted"],
  },
  {
    id: "CF8", contract: "HookedSplitterClaimForTest",
    why: "CF7 plus the accounting release deleted - the only combination that actually drains the splitter",
    edits: [[SPLITTER, CLAIM_GUARDED, CLAIM_UNGUARDED], [SPLITTER, WRITES_BEFORE_SEND, WRITES_AFTER_SEND_NO_ACCOUNTING]],
    mustFail: ["test_N6_thePayoutCallbackCannotReenterDistribute",
      "test_N7_thePayoutCallbackCannotReenterClaim",
      "test_N8_oneCreditPaysExactlyOnceOnASplitterThatCouldPayTwice"],
    mustPass: ["test_N2b_aReceiveOnlyCreatorIsNoLongerStranded"],
    // 🔴 THIS STRING IS THE WHOLE POINT OF THE CASE. The audit's words were
    // "no assertion anywhere in the tree ever observes a double payment". This
    // is that assertion, going red, on an over-funded splitter, naming money.
    mustSay: ["THE ACCOUNT WAS PAID TWICE OUT OF ONE CREDIT"],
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
