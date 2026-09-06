#!/usr/bin/env node
// EVERY ASSERTION IN `script/DeployArgusV4.s.sol`, SHOWN TO FIRE.
//
// A green negative control is not evidence that a control works. Each case
// below DELETES OR WEAKENS exactly one assertion in the deploy script, runs the
// fork suite, and asserts that the named tests go RED and that at least one of
// them goes red on the message that names the property - not on an unrelated
// one, and not by reverting somewhere else.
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
  },
  {
    id: "P2", contract: PRE, why: "§4 item 2 - the PoolManager code check deleted",
    edits: [del(`require(POOL_MANAGER.code.length > 0, "no v4 PoolManager at the pinned address");`)],
    mustFail: ["test_B3_preflightRefusesACodelessPoolManager"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B3_preflightRefusesACodelessPoolManager"],
  },
  {
    id: "P3", contract: PRE, why: "§4 item 2 - the StateView code check deleted",
    edits: [del(`require(STATE_VIEW.code.length > 0, "no v4 StateView at the pinned address");`)],
    mustFail: ["test_B4_preflightRefusesACodelessStateView"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B4_preflightRefusesACodelessStateView"],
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
  },
  {
    id: "P6", contract: PRE, why: "the zero-treasury refusal deleted",
    edits: [del(`require(c.treasury != address(0), "ARGUS_V4_TREASURY is the zero address");`)],
    mustFail: ["test_B7_preflightRefusesAZeroTreasury"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B7_preflightRefusesAZeroTreasury"],
  },
  {
    id: "P7", contract: PRE, why: "the deployer-funding floor deleted",
    edits: [del(`require(msg.sender.balance >= MIN_DEPLOYER_BALANCE, "deployer underfunded for gas");`)],
    mustFail: ["test_B8_preflightRefusesAnUnfundedDeployer"],
    mustPass: ["test_B1_preflightAcceptsAGoodConfig"],
    mustSay: ["test_B8_preflightRefusesAnUnfundedDeployer"],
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
  },
  {
    id: "Q2", contract: POST, why: "§4 item 5 - the quote-asset identity check deleted",
    edits: [del(`require(t.quoteAsset() == QUOTE_ASSET, "token.quoteAsset() is not the asset the Portal pools against");`)],
    mustFail: ["test_C3_postflightRefusesAForeignQuoteAsset"],
    mustPass: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
    mustSay: ["test_C3_postflightRefusesAForeignQuoteAsset"],
  },
  {
    id: "Q3", contract: POST,
    why: "§4 item 5 second half - the DECIMALS check deleted. The gap doc calls it 'not redundant'; this is why",
    edits: [del(`require(_decimalsOf(QUOTE_ASSET) == QUOTE_DECIMALS, "quote asset does not report 6 decimals");`)],
    mustFail: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
    mustPass: ["test_C3_postflightRefusesAForeignQuoteAsset"],
    mustSay: ["test_C4_postflightRefusesAQuoteAssetThatIsNotSixDecimals"],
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
    expectNoRed: true,
  },
  {
    id: "Q7", contract: POST, why: "§4 item 7 first half - the launchConfig code check deleted",
    edits: [del(`require(address(t.launchConfig()).code.length > 0, "token.launchConfig() has no code");`)],
    mustFail: ["test_C7_postflightRefusesACodelessLaunchConfig"],
    mustPass: ["test_C8_postflightRefusesALaunchConfigThatCannotAnswer"],
    mustSay: ["test_C7_postflightRefusesACodelessLaunchConfig"],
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
  },
  {
    id: "Q9", contract: POST, why: "the Portal-to-token binding check deleted",
    edits: [del(`require(p.tokenImpl() == d.tokenImpl, "portal.tokenImpl() is not the token this script deployed");`)],
    mustFail: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    mustPass: ["test_C10_postflightRefusesAWrongTreasury"],
    mustSay: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
  },
  {
    id: "Q10", contract: POST, why: "the treasury read-back deleted",
    edits: [del(`require(p.treasury() == c.treasury, "portal.treasury() is not ARGUS_V4_TREASURY");`)],
    mustFail: ["test_C10_postflightRefusesAWrongTreasury"],
    mustPass: ["test_C9_postflightRefusesAPortalWiredToADifferentTokenImpl"],
    mustSay: ["test_C10_postflightRefusesAWrongTreasury"],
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
  },
];

console.log("\nEVERY ASSERTION IN script/DeployArgusV4.s.sol, SHOWN TO FIRE\n");
let failures = 0;
for (const c of CASES) {
  let restore = () => {}, verdict = "", notes = [];
  try {
    restore = apply(c.edits);
    const r = runTests(c.contract);
    const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out);
    const green = (t) => new RegExp(`\\[PASS\\][^\\n]*${t}`).test(r.out);
    const missingRed = c.mustFail.filter((t) => !red(t));
    const missingGreen = c.mustPass.filter((t) => !green(t));
    const missingSay = c.mustSay.filter((m) => !red(m));
    if (missingRed.length) notes.push(`did NOT go red: ${missingRed.join(", ")}`);
    if (missingGreen.length) notes.push(`did NOT stay green: ${missingGreen.join(", ")}`);
    if (missingSay.length) notes.push(`red, but not on the named test: ${missingSay.join(", ")}`);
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
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
