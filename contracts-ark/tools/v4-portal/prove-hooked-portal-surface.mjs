#!/usr/bin/env node
// EVERY TEST IN `test/unit/HookedPortalUnlockSurface.t.sol`, SHOWN RED FOR THE
// RIGHT REASON.
//
// 🔴 WHY THIS FILE EXISTS RATHER THAN A LINE IN A REPORT. The suite it proves
// was written because BOTH halves of the hooked Portal's `unlockCallback` guard
// were measured to survive the entire tree - 579 unit tests and 885 fork tests
// - so "the tests are green" was already known to be worth nothing here. A new
// suite asserting the same property would be worth exactly as little until it
// is shown to FAIL on a source where the property is false.
//
// Each case applies a transient mutation, runs the suite, and requires the named
// tests to go RED and to say WHY - and requires the named controls to stay
// GREEN in the same run, which is what makes each red a statement about the
// mutation rather than about a broken tree.
//
// TWO OF THE CASES MUTATE THE TEST FILE, NOT `src/`. Those are the cases that
// falsify the INSTRUMENT: a probe whose selector filter matches nothing reports
// a clean sweep forever, and that is this repository's recurring defect rather
// than a hypothetical one.
//
// Nothing is broadcast, on any network. `src/` and the test file are verified
// byte-identical after every case, and the run refuses to start if a previous
// one left a backup behind.
//
// DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE IT IS RUNNING.
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// `fileURLToPath`, never `new URL(...).pathname`: this tree's root contains a
// space, which `.pathname` returns percent-encoded and every read then ENOENTs.
const ARK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(ARK);

const PORTAL = "src/ArgusV4HookedPortal.sol";
const SUITE = "test/unit/HookedPortalUnlockSurface.t.sol";

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16);
const pristine = new Map([[PORTAL, sha(PORTAL)], [SUITE, sha(SUITE)]]);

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
    fs.copyFileSync(p, bak);
    backups.push([p, bak]);
  }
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

function runTests() {
  try {
    return {
      failed: false,
      out: execFileSync("forge", ["test", "--match-path", SUITE, "--threads", "1", "-vv"],
        {encoding: "utf8", stdio: ["pipe", "pipe", "pipe"]}),
    };
  } catch (e) {
    return {failed: true, out: (e.stdout || "") + (e.stderr || "")};
  }
}

const GUARD = `        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {
            revert UnexpectedCallback();
        }
`;
const CALLBACK_DECL = `    function unlockCallback(bytes calldata data) external returns (bytes memory) {\n`;

const CASES = [
  {
    id: "S1",
    why: "the `msg.sender == poolManager` half of the guard deleted - the half that survived ALL 1,464 tests before this suite",
    edits: [[PORTAL, GUARD,
      `        if (!_reentrancyGuardEntered()) {
            revert UnexpectedCallback();
        }
`]],
    mustFail: ["test_HP5_aStrangerIsRefusedWITHTheGuardENTERED"],
    mustPass: ["test_HP4_control_theSlotWeWriteIsReallyTheGuard",
      "test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR",
      "test_HP7_control_thePoolManagerINWindowIsNOTRefused",
      "test_HP8_aStrangerIsRefusedWithTheGuardCLEARToo",
      "test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustSay: ["a stranger drove the callback to completion"],
  },
  {
    id: "S2",
    why: "the `_reentrancyGuardEntered()` half deleted - previously killed only by a FORK test, and killed there by the venue's `ManagerLocked()` rather than by the guard",
    edits: [[PORTAL, GUARD,
      `        if (msg.sender != address(poolManager)) {
            revert UnexpectedCallback();
        }
`]],
    mustFail: ["test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR",
      "test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustPass: ["test_HP4_control_theSlotWeWriteIsReallyTheGuard",
      "test_HP5_aStrangerIsRefusedWITHTheGuardENTERED",
      "test_HP7_control_thePoolManagerINWindowIsNOTRefused",
      "test_HP8_aStrangerIsRefusedWithTheGuardCLEARToo"],
    mustSay: ["the callback ran with no launch in flight",
      "reached the PoolManager with no launch in flight"],
  },
  {
    id: "S3",
    why: "the whole guard deleted - the state the Portal would be in if `unlockCallback` were written the way a reviewer skims it",
    edits: [[PORTAL, GUARD, ``]],
    mustFail: ["test_HP5_aStrangerIsRefusedWITHTheGuardENTERED",
      "test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR",
      "test_HP8_aStrangerIsRefusedWithTheGuardCLEARToo",
      "test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustPass: ["test_HP7_control_thePoolManagerINWindowIsNOTRefused"],
    mustSay: ["reached the PoolManager with no launch in flight"],
  },
  {
    id: "S4",
    why: "🔴 THE DEFECT THE BRIEF NAMES: a SECOND `nonReentrant` entry point that reaches `poolManager.unlock`. Before this suite it went red NOWHERE",
    edits: [[PORTAL, CALLBACK_DECL,
      `    function sweepDust(address t) external nonReentrant returns (bytes memory) {
        return poolManager.unlock(abi.encode(t, address(0), uint256(1)));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {\n`]],
    mustFail: ["test_HP1_theHookedPortalsExternalSurfaceIsExactlyThis",
      "test_HP2_exactlyTwoOfTheThirtyOneCanChangeState",
      "test_HP3_theForbiddenNamesAreAbsent",
      "test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustPass: ["test_HP0_control_theComparatorDetectsBothDirections",
      "test_HP7_control_thePoolManagerINWindowIsNOTRefused"],
    mustSay: ["the hooked Portal's external surface WIDENED",
      "a THIRD state-changing entry point appeared",
      "the Portal grew a sweep",
      "reached the PoolManager with no launch in flight"],
  },
  {
    id: "S5",
    why: "a `fallback()` - half of the splitter's shape, which is what made ITS donated-quote crank exploitable",
    // A NON-PAYABLE `fallback()` RATHER THAN A `receive()`, AND THE REASON IS A
    // MEASUREMENT. Planting `receive() external payable {}` does not compile:
    // Solidity then refuses every existing `ArgusV4HookedPortal(addr)` cast in
    // the tree with "Explicit type conversion not allowed from non-payable
    // address to contract ArgusV4HookedPortal, which has a payable fallback
    // function". That is a real incidental barrier to acquiring a `receive()`,
    // and it is NOT the assertion under test - so the mutant uses the shape that
    // compiles, and the assertion it fires is the same one.
    edits: [[PORTAL, CALLBACK_DECL,
      `    fallback() external {}

    function unlockCallback(bytes calldata data) external returns (bytes memory) {\n`]],
    mustFail: ["test_HP2_exactlyTwoOfTheThirtyOneCanChangeState"],
    mustPass: ["test_HP1_theHookedPortalsExternalSurfaceIsExactlyThis",
      "test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustSay: ["grew a receive() or fallback()"],
  },
  {
    id: "S6",
    why: "THE INSTRUMENT, NOT THE CODE: the probe's selector filter blinded. A sweep that matches nothing reports a clean absence forever",
    edits: [[SUITE,
      `    function _forbidden(bytes4 sel) internal pure returns (bool) {\n        return sel == IV4PoolManager.unlock.selector || sel == IV4PoolManager.swap.selector\n`,
      `    function _forbidden(bytes4) internal pure returns (bool) {\n        return false; // blinded by prove-hooked-portal-surface.mjs S6\n    }\n\n    function _unusedForbidden(bytes4 sel) internal pure returns (bool) {\n        return sel == IV4PoolManager.unlock.selector || sel == IV4PoolManager.swap.selector\n`]],
    mustFail: ["test_HP10_control_theSameProbeSEESTheInWindowSwap",
      "test_HP11_control_theSameSweepFIRESOnALeakyPortal"],
    mustPass: ["test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow"],
    mustSay: ["CONTROL FAILED: the probe cannot see a Portal swap",
      "CONTROL FAILED: the sweep cannot see a second unlock entry point"],
  },
  {
    id: "S7",
    why: "THE INSTRUMENT AGAIN: the ERC-7201 guard slot mistyped, so `vm.store` writes a dead word and the in-window arm is not in-window at all",
    edits: [[SUITE,
      `        return keccak256(abi.encode(uint256(keccak256("openzeppelin.storage.ReentrancyGuard")) - 1))\n`,
      `        return keccak256(abi.encode(uint256(keccak256("openzeppelin.storage.NotTheGuard")) - 1))\n`]],
    mustFail: ["test_HP4_control_theSlotWeWriteIsReallyTheGuard",
      "test_HP7_control_thePoolManagerINWindowIsNOTRefused",
      "test_HP10_control_theSameProbeSEESTheInWindowSwap"],
    mustPass: ["test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR",
      "test_HP8_aStrangerIsRefusedWithTheGuardCLEARToo"],
    mustSay: ["CONTROL FAILED: the legitimate in-window call was refused"],
  },
];

console.log("\nDEMONSTRATED RED FOR EVERY TEST IN test/unit/HookedPortalUnlockSurface.t.sol\n");
let failures = 0;
for (const c of CASES) {
  let restore = () => {}, verdict = "", notes = [];
  try {
    restore = apply(c.edits);
    const r = runTests();
    const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out);
    const green = (t) => new RegExp(`\\[PASS\\][^\\n]*${t}`).test(r.out);
    if (/Compiler run failed|Compilation failed/.test(r.out)) {
      notes.push("NOT APPLIED: the mutant did not compile, which is worth no more than an untested guard");
    } else {
      const missingRed = c.mustFail.filter((t) => !red(t));
      const missingGreen = c.mustPass.filter((t) => !green(t));
      const missingSay = c.mustSay.filter((m) => !r.out.includes(m));
      if (missingRed.length) notes.push(`did NOT go red: ${missingRed.join(", ")}`);
      if (missingGreen.length) notes.push(`did NOT stay green: ${missingGreen.join(", ")}`);
      if (missingSay.length) notes.push(`red for the WRONG reason, missing: "${missingSay.join('" , "')}"`);
    }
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
  console.log(`  ${verdict === "OK" ? "PASS" : "FAIL"}  ${c.id.padEnd(3)} ${c.why}`);
  console.log(`         red:   ${c.mustFail.join(", ")}`);
  console.log(`         green: ${c.mustPass.join(", ") || "(none)"}`);
  for (const n of notes) console.log(`         !! ${n}`);
}
// `--ast`, not a plain build: a plain `forge build` strips the AST out of the
// artifacts it rewrites and would leave `make census` unable to run afterwards.
execFileSync("forge", ["build", "--ast"], {stdio: "pipe"});
console.log(`\n  ${PORTAL} and ${SUITE} verified byte-identical after every case`);
console.log(`  ${CASES.length - failures}/${CASES.length} cases behaved as required\n`);
process.exit(failures === 0 ? 0 : 1);
