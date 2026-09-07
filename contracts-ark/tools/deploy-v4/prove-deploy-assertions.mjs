#!/usr/bin/env node
// THE ASSERTIONS IN `script/DeployArgusV4.s.sol` THAT CAN BE SHOWN TO FIRE.
//
// 🔴 READ THE COUNT, NOT THE TITLE. The counts are PRINTED BY THE RUN rather
// than written here, because the two that were written here went stale the day
// the dev buy added two guards: it said 31 `require` statements and 29 covered,
// and kept saying so while the script had 33. The uncovered ones are named
// below and that list is still maintained by hand. The two not covered are
// UNREACHABLE rather than untested - no set exists that reaches either, which
// `test_C21` and `test_C22` measure rather than assert - and §4 item 6's
// behavioural probe is covered by a case (Q6) that is honestly recorded as
// turning NOTHING red, for the reason `test_C23` measures. An assertion that
// cannot be shown to fire is not evidence, and the remediation record names all
// three rather than letting a headline round them off.
//
// A green negative control is not evidence that a control works. Each case
// below DELETES OR WEAKENS exactly one assertion in the deploy script, runs the
// fork suite, and asserts that the named tests go RED **and that they go red
// ABOUT THAT ASSERTION** - not on an unrelated one, and not by reverting
// somewhere else.
//
// 🔴 HOW THE SECOND CLAUSE IS ENFORCED, because the first version of this file
// claimed it and did not implement it. `mustSay` used the SAME predicate as
// `mustFail` - a regex for a test NAME on a `[FAIL...]` line, ignoring the
// reason entirely - so it could not be non-empty unless `missingRed` already
// was, and its diagnostic was unreachable. It now reads the FAIL REASON and
// compares it against `say`, the exact message of the assertion under test.
// Two reasons are accepted, and they are the only two a correct mutation
// produces (both measured, not assumed):
//
//   "next call did not revert as expected"        - the mutated assertion was
//                                                   the only thing catching it
//   "Error != expected error: <other> != <say>"   - something else caught it,
//                                                   and the test still expected
//                                                   the mutated message
//   "call reverted as expected, but without data" - the deletion left a call to
//                                                   a codeless address, so the
//                                                   compiler's extcodesize guard
//                                                   reverted with NO data
//
// 🔴 THE THIRD SHAPE WAS FOUND BY THIS CHECK, NOT PREDICTED BY IT. The first
// two were measured before it was written; the third turned up on P3 the first
// time it ran and is the reason `no v4 StateView at the pinned address` earns
// its place - delete it and the run still refuses, but on an UNNAMED revert
// from `IV4StateView(STATE_VIEW).poolManager()` hitting a codeless address.
// That is a worse refusal, not an absent one, and it is what the operator would
// have to diagnose. The check firing on its own first run is also the answer to
// "can it fail": it did, immediately, on a case that had passed for years under
// the predicate it replaced.
//
// Anything else - a setup revert, an RPC failure, an unrelated assertion - is
// a PROBLEM rather than a pass. `--self-test` plants a wrong `say` and requires
// this check to reject every case, so it is shown to be able to fail on demand
// as well as by accident.
//
// It also asserts that the tests which MUST NOT move stay green in the same
// run. That is what makes each red a statement about the mutation rather than
// about a broken tree, and it is the thing that would have caught the two dead
// instruments this engagement has already shipped.
//
// THE WEAKENING CASE IS THE INTERESTING ONE. W1 replaces the `extcodehash`
// identity check with the `code.length > 0` check that the gap document calls
// "weaker than it looks", and asserts that the dead-tracker control STAYS GREEN
// while the impostor control goes RED. A deletion mutant cannot show that;
// only a substitution can.
//
// Needs ARC_RPC_URL. DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT RUNS.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";

const SCRIPT = "script/DeployArgusV4.s.sol";
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const pristine = new Map([[SCRIPT, sha(SCRIPT)]]);

if (!process.env.ARC_RPC_URL) {
  console.error("\n*** ARC_RPC_URL is not set. These are fork tests. Refusing to run.\n");
  process.exit(3);
}

// Fail FAST and LOUD on a stale backup rather than once per case: a leaked
// `.mutbak` makes every remaining case report REFUSING, which reads like N
// defects and is one stale file.
for (const dir of ["script", "src", "test/fork"]) {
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
    fs.copyFileSync(p, bak);
    backups.push([p, bak]);
  }
  // Undo is defined BEFORE the first edit, and a failure to apply runs it, so
  // an anchor that stops matching cannot leave a `.mutbak` behind and take
  // every later case down with it.
  const undo = () => {
    for (const [p, bak] of backups) {
      if (fs.existsSync(bak)) {
        fs.copyFileSync(bak, p);
        fs.unlinkSync(bak);
      }
    }
  };
  try {
    for (const [p, from, to] of edits) {
      const s = fs.readFileSync(p, "utf8");
      const n = s.split(from).length - 1;
      if (n !== 1) throw new Error(`MUTANT NOT APPLIED to ${p}: anchor matched ${n} times, expected 1`);
      fs.writeFileSync(p, s.replace(from, to));
    }
  } catch (e) {
    undo();
    throw e;
  }
  return undo;
}

function runTests(matchContract) {
  try {
    const out = execFileSync(
      "forge",
      ["test", "--match-contract", matchContract, "--threads", "1", "-vv"],
      {encoding: "utf8", stdio: ["pipe", "pipe", "pipe"]}
    );
    return {failed: false, out};
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

/// Deleting a `require` line. The whole statement is replaced by a comment so
/// the surrounding code still compiles and the line count barely moves.
const del = (from) => [SCRIPT, from, "// MUTANT: assertion deleted"];

/// The two FAIL reasons a correct mutation can produce. Measured against this
/// suite, not assumed: deleting the treasury read-back gives the first, and
/// deleting item 6's length half gives the second (the codehash check catches
/// the same defeat on its own message).
const NO_REVERT = "next call did not revert as expected";
const NO_DATA = "call reverted as expected, but without data";
const MISMATCH = /^Error != expected error:\s*.*?\s*!=\s*(.*)$/;

const PRE = "DeployArgusV4PreflightTest";
const POST = "DeployArgusV4PostflightTest";

const CASES = [
  // ------------------------------------------------ PREFLIGHT, §4 group A --
  {
    id: "P1", contract: PRE, why: "gap doc §4 item 1 - the chain-id assertion deleted",
    edits: [del(`require(block.chainid == ARC_CHAIN_ID, "wrong chain: expected Arc 5042");`)],
    mustFail: ["test_B2_preflightRefusesTheWrongChain"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig", "test_B8_preflightRefusesAnUnfundedDeployer"],
    mustSay: ["test_B2_preflightRefusesTheWrongChain"],
    say: "wrong chain: expected Arc 5042",
  },
  {
    id: "P2", contract: PRE, why: "§4 item 2 - the PoolManager code check deleted",
    edits: [del(`require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");`)],
    mustFail: ["test_B3_preflightRefusesACodelessPoolManager"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B3_preflightRefusesACodelessPoolManager"],
    say: "no v4 PoolManager at the pinned address",
  },
  {
    id: "P3", contract: PRE, why: "§4 item 2 - the StateView code check deleted",
    edits: [del(`require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");`)],
    mustFail: ["test_B4_preflightRefusesACodelessStateView"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B4_preflightRefusesACodelessStateView"],
    say: "no v4 StateView at the pinned address",
  },
  {
    id: "P4", contract: PRE,
    why: "🔴 §4 item 3 - the StateView cross-link deleted. This is the assertion that tells the two 24,009-byte venues apart",
    edits: [[SCRIPT,
      `        require(
            IV4StateView(STATE_VIEW).poolManager() == POOL_MANAGER,
            "StateView names a different PoolManager: wrong venue?"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_B5_preflightRefusesAStateViewNamingAnotherPoolManager"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig", "test_B6_preflightRefusesAPositionManagerNamingAnotherPoolManager"],
    mustSay: ["test_B5_preflightRefusesAStateViewNamingAnotherPoolManager"],
    say: "StateView names a different PoolManager: wrong venue?",
  },
  {
    id: "P5", contract: PRE, why: "the PositionManager cross-link deleted",
    edits: [[SCRIPT,
      `        require(
            _poolManagerOf(POSITION_MANAGER) == POOL_MANAGER,
            "PositionManager names a different PoolManager: wrong venue?"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_B6_preflightRefusesAPositionManagerNamingAnotherPoolManager"],
    mustPass: ["test_B5_preflightRefusesAStateViewNamingAnotherPoolManager"],
    mustSay: ["test_B6_preflightRefusesAPositionManagerNamingAnotherPoolManager"],
    say: "PositionManager names a different PoolManager: wrong venue?",
  },
  {
    id: "P6", contract: PRE, why: "the zero-treasury refusal deleted",
    edits: [del(`require(c.treasury != address(0), "ARGUS_V4_TREASURY is the zero address");`)],
    mustFail: ["test_B7_preflightRefusesAZeroTreasury"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B7_preflightRefusesAZeroTreasury"],
    say: "ARGUS_V4_TREASURY is the zero address",
  },
  {
    id: "P6a", contract: PRE,
    why: "the zero DEV-BUY refusal deleted. _checkBps has no floor because 0 is legal for lockerTreasuryBps; devBuyMaxBps inherits that and the Portal refuses 0 only mid-broadcast, four contracts too late",
    edits: [del(`require(c.devBuyMaxBps != 0, "ARGUS_V4_DEV_BUY_MAX_BPS is zero: the Portal refuses that");`)],
    mustFail: ["test_B7a_preflightRefusesAZeroDevBuyCeiling"],
    mustPass: ["test_B7_preflightRefusesAZeroTreasury", "test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B7a_preflightRefusesAZeroDevBuyCeiling"],
    say: "ARGUS_V4_DEV_BUY_MAX_BPS is zero: the Portal refuses that",
  },
  {
    id: "P7", contract: PRE, why: "the deployer-funding floor deleted",
    edits: [del(`require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");`)],
    mustFail: ["test_B8_preflightRefusesAnUnfundedDeployer"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B8_preflightRefusesAnUnfundedDeployer"],
    say: "deployer underfunded for gas",
  },
  {
    id: "P8", contract: PRE,
    why: "the bps bound deleted - which is also the uint16 TRUNCATION guard, so 65536 would become 0",
    edits: [[SCRIPT,
      `        require(raw <= max, string.concat(key, " is above its maximum of ", vm.toString(max)));`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_B9_checkBpsRefusesAValueThatWouldTruncateToZero"],
    mustPass: ["test_B10_checkBpsAcceptsAValueInRange"],
    mustSay: ["test_B9_checkBpsRefusesAValueThatWouldTruncateToZero"],
    say: "ARGUS_V4_LOCKER_TREASURY_BPS is above its maximum of 10000",
  },

  // ----------------------------------------------- POSTFLIGHT, §4 group B --
  {
    id: "Q1", contract: POST,
    why: "🔴 §4 item 4 DELETED - 'the single highest-value assertion in the list'. Both venue defeats must go red",
    edits: [[SCRIPT,
      `        require(
            t.poolManager() == address(p.poolManager()),
            "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C1_postflightRefusesATokenWiredToTheOtherVenue",
      "test_C2_postflightRefusesATokenWiredToACodelessVenue"],
    mustPass: ["test_C3_postflightRefusesAForeignQuoteAsset", "test_C5_postflightRefusesACodelessTrackerImpl"],
    mustSay: ["test_C1_postflightRefusesATokenWiredToTheOtherVenue"],
    say: "token.poolManager() != portal.poolManager(): the token would exclude the wrong venue",
  },
  {
    id: "Q2", contract: POST, why: "§4 item 5 - the quote-asset identity check deleted",
    edits: [del(`require(t.quoteAsset() == QUOTE_ASSET, "token.quoteAsset() is not the asset the Portal pools against");`)],
    mustFail: ["test_C3_postflightRefusesAForeignQuoteAsset"],
    mustPass: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
    mustSay: ["test_C3_postflightRefusesAForeignQuoteAsset"],
    say: "token.quoteAsset() is not the asset the Portal pools against",
  },
  {
    id: "Q3", contract: POST,
    why: "§4 item 5 second half - the DECIMALS check deleted. The gap doc calls it 'not redundant'; this is why",
    edits: [del(`require(_decimalsOf(QUOTE_ASSET) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");`)],
    mustFail: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
    mustPass: ["test_C3_postflightRefusesAForeignQuoteAsset"],
    mustSay: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
    say: "quote asset does not report 6 decimals",
  },
  {
    id: "Q4", contract: POST,
    why: "🔴 §4 item 6, the LENGTH half deleted - the dead-proxy case from §3.2",
    edits: [del(`require(d.trackerImpl.code.length > 0, "token.trackerImpl() has no code: a clone of it would be DEAD");`)],
    // The codehash check catches it too, so the test still refuses - but on a
    // DIFFERENT message. `mustSay` is what makes this case mean something:
    // the test must go red on its own named message and it will not.
    mustFail: ["test_C5_postflightRefusesACodelessTrackerImpl"],
    mustPass: ["test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    mustSay: ["test_C5_postflightRefusesACodelessTrackerImpl"],
    say: "token.trackerImpl() has no code: a clone of it would be DEAD",
  },
  {
    id: "Q5", contract: POST,
    why: "🔴 §4 item 6, the IDENTITY half deleted - an impostor with code is admitted",
    edits: [[SCRIPT,
      `        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "token.trackerImpl() is not this repository's ArgusV4RewardTracker"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    mustPass: ["test_C5_postflightRefusesACodelessTrackerImpl"],
    mustSay: ["test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    say: "token.trackerImpl() is not this repository's ArgusV4RewardTracker",
  },
  {
    id: "Q6", contract: POST, why: "§4 item 6, the behavioural probe deleted",
    edits: [[SCRIPT,
      `        require(
            _answersWith32Bytes(d.trackerImpl, "payoutAsset()"),
            "token.trackerImpl() does not answer payoutAsset(): a clone of it would be DEAD"
        );`,
      `        // MUTANT: assertion deleted`]],
    // Nothing goes red: the probe is REDUNDANT against the two checks beside
    // it on every defeat this suite can construct. That is recorded here as a
    // measured fact rather than claimed as coverage - see the report.
    mustFail: [],
    mustPass: ["test_C5_postflightRefusesACodelessTrackerImpl",
      "test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    mustSay: [],
    say: null, // nothing goes red; see the header and test_C23
    expectNoRed: true,
  },
  {
    id: "Q7", contract: POST, why: "§4 item 7 first half - the launchConfig code check deleted",
    edits: [del(`require(address(t.launchConfig()).code.length > 0, "token.launchConfig() has no code");`)],
    mustFail: ["test_C7_postflightRefusesACodelessLaunchConfig"],
    mustPass: ["test_C8_postflightRefusesALaunchConfigThatCannotAnswer"],
    mustSay: ["test_C7_postflightRefusesACodelessLaunchConfig"],
    say: "token.launchConfig() has no code",
  },
  {
    id: "Q8", contract: POST, why: "§4 item 7 second half - the configFor probe deleted",
    edits: [[SCRIPT,
      `        require(
            _configForAnswers(address(d.launchConfig)),
            "token.launchConfig() does not answer configFor(address)"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C8_postflightRefusesALaunchConfigThatCannotAnswer"],
    mustPass: ["test_C7_postflightRefusesACodelessLaunchConfig"],
    mustSay: ["test_C8_postflightRefusesALaunchConfigThatCannotAnswer"],
    say: "token.launchConfig() does not answer configFor(address)",
  },
  {
    id: "Q9", contract: POST, why: "the Portal-to-token binding check deleted",
    edits: [del(`require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");`)],
    mustFail: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    mustPass: ["test_C10_postflightRefusesAWrongTreasury"],
    mustSay: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    say: "portal.tokenImpl() is not the token this script deployed",
  },
  {
    id: "Q10", contract: POST, why: "the treasury read-back deleted",
    edits: [del(`require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_TREASURY");`)],
    mustFail: ["test_C10_postflightRefusesAWrongTreasury"],
    mustPass: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    mustSay: ["test_C10_postflightRefusesAWrongTreasury"],
    say: "portal.treasury() is not ARGUS_V4_TREASURY",
  },

  // ------------------- THE TWELVE THAT HAD NO CASE AT ALL (remediation) --
  //
  // 🔴 THESE ARE THE F-6 GAP. The independent audit deleted each of these one
  // at a time and NOTHING went red - measured, and reproduced by this
  // remediation before a line was changed: 0 of 14 fired. They were not
  // reasoned to be safe; they were simply never mutated, and the report's
  // headline said "every assertion" over them. Each now has a defeat built
  // from real, correctly compiled contracts.
  {
    id: "N1", contract: PRE, why: "the PositionManager code check deleted - B3/B4's sibling, which had no case",
    edits: [del(`require(POSITION_MANAGER.code.length > 0, "no v4 PositionManager at the pinned address");`)],
    mustFail: ["test_B11_preflightRefusesACodelessPositionManager"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig", "test_B6_preflightRefusesAPositionManagerNamingAnotherPoolManager"],
    mustSay: ["test_B11_preflightRefusesACodelessPositionManager"],
    say: "no v4 PositionManager at the pinned address",
  },
  {
    id: "N2", contract: PRE, why: "the quote-asset code check deleted",
    edits: [del(`require(QUOTE_ASSET.code.length > 0, "no quote asset at the pinned address");`)],
    mustFail: ["test_B12_preflightRefusesACodelessQuoteAsset"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B12_preflightRefusesACodelessQuoteAsset"],
    say: "no quote asset at the pinned address",
  },
  {
    id: "N3", contract: POST, why: "§4 item 4's SECOND half - the token's venue code check, distinct from the identity check beside it",
    edits: [del(`require(t.poolManager().code.length > 0, "token.poolManager() has no code");`)],
    mustFail: ["test_C11_postflightRefusesAVenueThatBothSidesAgreeOnAndThatHasNoCode"],
    mustPass: ["test_C1_postflightRefusesATokenWiredToTheOtherVenue", "test_C2_postflightRefusesATokenWiredToACodelessVenue"],
    mustSay: ["test_C11_postflightRefusesAVenueThatBothSidesAgreeOnAndThatHasNoCode"],
    say: "token.poolManager() has no code",
  },
  {
    id: "N4", contract: POST, why: "the token-to-tracker BINDING check deleted - a second real tracker passes every other half of item 6",
    edits: [[SCRIPT,
      `        require(
            t.trackerImpl() == d.trackerImpl, "token.trackerImpl() is not the tracker this script deployed"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C12_postflightRefusesATokenBoundToATrackerThisRunDidNotDeploy"],
    mustPass: ["test_C5_postflightRefusesACodelessTrackerImpl", "test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    mustSay: ["test_C12_postflightRefusesATokenBoundToATrackerThisRunDidNotDeploy"],
    say: "token.trackerImpl() is not the tracker this script deployed",
  },
  {
    id: "N5", contract: POST, why: "the token-to-registry BINDING check deleted",
    edits: [[SCRIPT,
      `        require(
            address(t.launchConfig()) == address(d.launchConfig),
            "token.launchConfig() is not the registry this script deployed"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C13_postflightRefusesATokenBoundToARegistryThisRunDidNotDeploy"],
    mustPass: ["test_C7_postflightRefusesACodelessLaunchConfig", "test_C8_postflightRefusesALaunchConfigThatCannotAnswer"],
    mustSay: ["test_C13_postflightRefusesATokenBoundToARegistryThisRunDidNotDeploy"],
    say: "token.launchConfig() is not the registry this script deployed",
  },
  {
    id: "N6", contract: POST, why: "the Portal-to-locker binding check deleted",
    edits: [[SCRIPT,
      `        require(
            p.feeLockerImpl() == d.lockerImpl, "portal.feeLockerImpl() is not the locker this script deployed"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C14_postflightRefusesAPortalWiredToADifferentLockerImpl"],
    mustPass: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    mustSay: ["test_C14_postflightRefusesAPortalWiredToADifferentLockerImpl"],
    say: "portal.feeLockerImpl() is not the locker this script deployed",
  },
  {
    id: "N7", contract: POST,
    why: "🔴 F-4 - the lockerTreasuryBps read-back deleted. The ONLY permanent value on the set for which ZERO IS LEGAL, and it had no case in EITHER instrument",
    edits: [[SCRIPT,
      `        require(
            p.lockerTreasuryBps() == c.lockerTreasuryBps,
            "portal.lockerTreasuryBps() is not the configured split"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C15_postflightRefusesAConfiguredSplitThePortalDidNotTake",
      "test_C16_postflightRefusesAPortalThatTookZeroWhenASplitWasConfigured",
      "test_C15b_postflightRefusesTheTransposedUint16Pair"],
    mustPass: ["test_C10_postflightRefusesAWrongTreasury"],
    mustSay: ["test_C16_postflightRefusesAPortalThatTookZeroWhenASplitWasConfigured"],
    say: "portal.lockerTreasuryBps() is not the configured split",
  },
  {
    id: "N7a", contract: POST,
    why: "the devBuyMaxBps read-back deleted. It arrived with the dev buy and its read-back did not, so of the constructor's two adjacent uint16s one was verified after deployment and one was not",
    edits: [[SCRIPT,
      `        require(
            p.devBuyMaxBps() == c.devBuyMaxBps,
            "portal.devBuyMaxBps() is not the configured dev-buy ceiling"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C15a_postflightRefusesADevBuyCeilingThePortalDidNotTake"],
    mustPass: ["test_C15_postflightRefusesAConfiguredSplitThePortalDidNotTake",
      "test_C15b_postflightRefusesTheTransposedUint16Pair"],
    mustSay: ["test_C15a_postflightRefusesADevBuyCeilingThePortalDidNotTake"],
    say: "portal.devBuyMaxBps() is not the configured dev-buy ceiling",
  },
  {
    id: "N8", contract: POST, why: "the pinned-StateView check deleted - the Portal's own constructor cannot catch this one",
    edits: [del(`require(address(p.stateView()) == STATE_VIEW, "portal.stateView() is not the pinned StateView");`)],
    mustFail: ["test_C17_postflightRefusesAPortalWiredToAnUnpinnedStateView"],
    mustPass: ["test_C18_postflightRefusesAPortalWiredToAnUnpinnedPositionManager"],
    mustSay: ["test_C17_postflightRefusesAPortalWiredToAnUnpinnedStateView"],
    say: "portal.stateView() is not the pinned StateView",
  },
  {
    id: "N9", contract: POST, why: "the pinned-PositionManager check deleted - the Portal's constructor checks only that it is non-zero",
    edits: [[SCRIPT,
      `        require(
            address(p.positionManager()) == POSITION_MANAGER,
            "portal.positionManager() is not the pinned PositionManager"
        );`,
      `        // MUTANT: assertion deleted`]],
    mustFail: ["test_C18_postflightRefusesAPortalWiredToAnUnpinnedPositionManager"],
    mustPass: ["test_C17_postflightRefusesAPortalWiredToAnUnpinnedStateView"],
    mustSay: ["test_C18_postflightRefusesAPortalWiredToAnUnpinnedPositionManager"],
    say: "portal.positionManager() is not the pinned PositionManager",
  },
  {
    id: "N10", contract: POST, why: "the token/locker collision check deleted",
    edits: [del(`require(d.tokenImpl != d.lockerImpl, "token and locker implementations collide");`)],
    mustFail: ["test_C19_postflightRefusesATokenAndLockerImplementationThatCollide"],
    mustPass: ["test_C20_postflightRefusesATrackerAndLockerImplementationThatCollide"],
    mustSay: ["test_C19_postflightRefusesATokenAndLockerImplementationThatCollide"],
    say: "token and locker implementations collide",
  },
  {
    id: "N11", contract: POST, why: "the tracker/locker collision check deleted",
    edits: [del(`require(d.trackerImpl != d.lockerImpl, "tracker and locker implementations collide");`)],
    mustFail: ["test_C20_postflightRefusesATrackerAndLockerImplementationThatCollide"],
    mustPass: ["test_C19_postflightRefusesATokenAndLockerImplementationThatCollide"],
    mustSay: ["test_C20_postflightRefusesATrackerAndLockerImplementationThatCollide"],
    say: "tracker and locker implementations collide",
  },

  // ------------------------------------------------------- THE WEAKENING --
  {
    id: "W1", contract: POST,
    why: "🔴 THE GAP DOC'S CLAIM, AS A MUTANT: item 6's identity check REPLACED by 'a length check alone'",
    edits: [[SCRIPT,
      `        require(
            d.trackerImpl.codehash == keccak256(type(ArgusV4RewardTracker).runtimeCode),
            "token.trackerImpl() is not this repository's ArgusV4RewardTracker"
        );`,
      `        require(d.trackerImpl.code.length > 0, "token.trackerImpl() is not this repository's ArgusV4RewardTracker");`]],
    // THE ASYMMETRY IS THE POINT. The codeless case still refuses; the impostor
    // walks through. "A length check alone is weaker than it looks" is measured
    // here rather than quoted.
    mustFail: ["test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    mustPass: ["test_C5_postflightRefusesACodelessTrackerImpl"],
    mustSay: ["test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks"],
    say: "token.trackerImpl() is not this repository's ArgusV4RewardTracker",
  },
];

// 🔴 `--self-test` MAKES THE MESSAGE CHECK UNSATISFIABLE and requires it to
// reject EVERY case that names a test. A check that cannot fail is not a check,
// and the thing being replaced here was exactly that - so this file does not
// get to assert its own soundness.
//
// It corrupts the ACCEPTED REASONS, not `say`. Corrupting `say` alone would be
// a weak self-test and it is worth saying why: only the mismatch shape compares
// against `say` at all, so most cases would pass a corrupted `say` unchanged and
// the run would look like the check was half-broken. Making every accepted
// reason unreachable is the version that exercises the whole predicate.
const SELF_TEST = process.argv.includes("--self-test");

/// A string no forge output can produce, so nothing satisfies the check.
const IMPOSSIBLE = "\u0000 no forge output is ever this string \u0000";

for (const c of CASES) {
  if (typeof c.say !== "string" && c.mustSay.length) {
    console.error(`\n*** case ${c.id} names tests in mustSay but declares no 'say'. Refusing to run.\n`);
    process.exit(3);
  }
}

console.log(
  SELF_TEST
    ? "\nSELF-TEST: the message check is made unsatisfiable. EVERY case naming a test MUST report FAIL.\n"
    : "\nTHE ASSERTIONS IN script/DeployArgusV4.s.sol THAT CAN BE SHOWN TO FIRE\n"
);
let failures = 0;
for (const c of CASES) {
  const say = SELF_TEST ? IMPOSSIBLE : c.say;
  const okNoRevert = SELF_TEST ? IMPOSSIBLE : NO_REVERT;
  const okNoData = SELF_TEST ? IMPOSSIBLE : NO_DATA;
  let restore = () => {}, verdict = "", notes = [];
  try {
    restore = apply(c.edits);
    const r = runTests(c.contract);
    const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out);
    const green = (t) => new RegExp(`\\[PASS\\][^\\n]*${t}`).test(r.out);

    // THE REASON, not merely the name. This is the whole of the F-7 fix: the
    // old `mustSay` re-used `red` and so could never disagree with `mustFail`.
    const failReason = (t) => {
      const m = r.out.match(new RegExp(`\\[FAIL:\\s*([^\\]]*)\\]\\s*${t}\\(`));
      return m ? m[1].trim() : null;
    };
    // Red, and red BECAUSE the mutated assertion stopped refusing.
    const saysIt = (t) => {
      const why = failReason(t);
      if (why === null) return false;
      if (why === okNoRevert || why === okNoData) return true;
      const m = why.match(MISMATCH);
      return m ? m[1].trim() === say : false;
    };

    const missingRed = c.mustFail.filter((t) => !red(t));
    const missingGreen = c.mustPass.filter((t) => !green(t));
    const missingSay = c.mustSay.filter((t) => !saysIt(t));
    if (missingRed.length) notes.push(`did NOT go red: ${missingRed.join(", ")}`);
    if (missingGreen.length) notes.push(`did NOT stay green: ${missingGreen.join(", ")}`);
    if (missingSay.length) {
      for (const t of missingSay) {
        notes.push(`red, but NOT on its own property: ${t} failed with ${JSON.stringify(failReason(t))}, expected ${JSON.stringify(NO_REVERT)}, ${JSON.stringify(NO_DATA)}, or a mismatch against ${JSON.stringify(say)}`);
      }
    }
    if (c.expectNoRed && r.failed) notes.push(`expected NOTHING to go red and something did`);
    verdict = notes.length === 0 ? "OK" : "PROBLEM";
  } catch (e) {
    verdict = "HARNESS-ERROR";
    notes.push(String(e.message).split("\n")[0]);
  } finally {
    restore();
  }
  for (const [p, want] of pristine) {
    if (sha(p) !== want) {
      console.error(`\n*** TREE NOT RESTORED: ${p} ***`);
      process.exit(3);
    }
  }
  if (verdict !== "OK") failures++;
  console.log(`  ${verdict === "OK" ? "PASS" : "FAIL"}  ${c.id.padEnd(4)} ${c.why}`);
  console.log(`         red:   ${c.mustFail.join(", ") || "(none expected)"}`);
  if (c.mustPass.length) console.log(`         green: ${c.mustPass.join(", ")}`);
  for (const n of notes) console.log(`         !! ${n}`);
}
execFileSync("forge", ["build"], {stdio: "pipe"});
console.log(`\n  ${SCRIPT} verified byte-identical after every case`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required`);

const covered = new Set(CASES.filter((c) => c.mustSay.length).map((c) => c.say)).size;
// COUNTED FROM THE SCRIPT, NOT WRITTEN DOWN. This line and the header both
// carried the literal `31`, and the dev buy's two new guards made it 33 while
// the harness went on reporting 31 and passing - a stale citation inside the
// instrument whose whole job is to refuse stale claims about coverage. A number
// that has to be maintained by hand to stay true is the thing this file exists
// to distrust everywhere else.
const total = (fs.readFileSync(SCRIPT, "utf8").match(/require\(/g) || []).length;
console.log(`  ${covered} DISTINCT assertion messages shown to fire, of ${total} require statements in the script`);
console.log(`  the remainder: 2 unreachable (test_C21, test_C22) + 1 redundant probe (Q6, test_C23) -- see the remediation record\n`);

if (SELF_TEST) {
  const expected = CASES.filter((c) => c.mustSay.length).length;
  console.log(`  SELF-TEST: ${failures} of ${expected} cases were REJECTED by the message check`);
  console.log(`  (the ${CASES.length - expected} not counted declare no mustSay: Q6, which is honestly recorded as turning nothing red)`);
  process.exit(failures === expected ? 0 : 1);
}
process.exit(failures === 0 ? 0 : 1);
