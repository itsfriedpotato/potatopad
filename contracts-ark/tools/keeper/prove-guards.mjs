#!/usr/bin/env node
/**
 * EVERY GUARD IN THE KEEPER, SHOWN RED FOR THE RIGHT REASON.
 *
 *   node tools/keeper/prove-guards.mjs        (from contracts-ark/)
 *
 * A green test is not evidence that a test works. Each case below applies ONE
 * transient mutation to the keeper's source, runs `keeper.test.mjs`, and asserts
 * three things:
 *
 *   1. the NAMED test fails,
 *   2. a NAMED CONTROL test in the same run stays green - which is what makes
 *      the red a statement about the mutation rather than about a broken tree,
 *   3. the tree is restored byte-for-byte afterwards.
 *
 * It also runs the unmutated suite first and last and requires it green both
 * times, so a prover that leaves the tree damaged fails loudly instead of
 * poisoning the next thing anybody runs.
 *
 * 🔴 DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE THIS IS RUNNING - AND
 * `git add` COUNTS AS SOMETHING ELSE.
 *
 * This file edits sources IN PLACE and restores them a few seconds later. A
 * `git add` issued inside that window stages whatever is on disk at that
 * instant, which is by construction a mutant: a plausible-looking line the suite
 * exists to reject. It has happened once, on 2026-09-07 - `c5e01f6` committed
 * `holders.mjs` carrying M31, the v3 selector on a v4 tracker, which is the
 * silent one that reports "no holder is owed anything" with exit 0. The restore
 * worked; the WORKING TREE was correct within seconds and only the commit was
 * wrong.
 *
 * `git status` looks entirely normal throughout, because the file is modified
 * and modified is exactly what it should be. In a shared worktree the two agents
 * involved need not be the same one, so "I am not running a prover" is not
 * enough - check for `*.mutbak` before staging, and compare a commit against a
 * known-good copy afterwards rather than trusting that it went in clean.
 */

import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// `fileURLToPath`, never `.pathname` - this tree lives under a directory with a
// space in its name and `.pathname` percent-encodes it.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const SUITE = path.relative(ROOT, path.join(HERE, "keeper.test.mjs"));

const F = {
  keeper: path.join(HERE, "keeper.mjs"),
  abi: path.join(HERE, "lib", "abi.mjs"),
  lines: path.join(HERE, "lib", "lines.mjs"),
  rpc: path.join(HERE, "lib", "rpc.mjs"),
  discover: path.join(HERE, "lib", "discover.mjs"),
  economics: path.join(HERE, "lib", "economics.mjs"),
  holders: path.join(HERE, "lib", "holders.mjs"),
  plan: path.join(HERE, "lib", "plan.mjs"),
  send: path.join(HERE, "lib", "send.mjs"),
  broadcast: path.join(HERE, "lib", "broadcast.mjs"),
};

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const pristine = new Map(Object.values(F).map((p) => [p, sha(p)]));

// Fail fast on a leaked backup rather than once per case: one stale file
// otherwise makes every remaining case report REFUSING, which reads like many
// defects and is one.
for (const p of Object.values(F)) {
  if (fs.existsSync(p + ".mutbak")) {
    console.error(`\n*** STALE BACKUP ${p}.mutbak - a previous run did not restore.`);
    console.error(`*** Compare it against the working file, then delete it. Refusing to run.\n`);
    process.exit(3);
  }
}

function apply(file, from, to) {
  const bak = file + ".mutbak";
  fs.copyFileSync(file, bak);
  const undo = () => {
    if (fs.existsSync(bak)) {
      fs.copyFileSync(bak, file);
      fs.unlinkSync(bak);
    }
  };
  try {
    const s = fs.readFileSync(file, "utf8");
    const n = s.split(from).length - 1;
    if (n !== 1) throw new Error(`MUTANT NOT APPLIED: anchor matched ${n} times in ${path.basename(file)}, expected 1`);
    fs.writeFileSync(file, s.replace(from, to));
  } catch (e) {
    undo();
    throw e;
  }
  return undo;
}

/** Run the suite and return which named tests passed and which failed. */
function runSuite() {
  let out;
  let failed = false;
  try {
    out = execFileSync("node", ["--test", "--test-reporter=tap", SUITE], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (e) {
    failed = true;
    out = (e.stdout || "") + (e.stderr || "");
  }
  const passed = new Set();
  const broke = new Set();
  for (const line of out.split("\n")) {
    let m = line.match(/^\s*ok \d+ - (.+?)\s*$/);
    if (m) passed.add(m[1].trim());
    m = line.match(/^\s*not ok \d+ - (.+?)\s*$/);
    if (m) broke.add(m[1].trim());
  }
  return {failed, passed, broke, out};
}

/**
 * The mutants. `kills` must go red; `control` must stay green.
 *
 * The control is chosen to be a test that exercises the SAME MODULE but not the
 * mutated line wherever possible, so "the whole suite fell over" cannot pass for
 * "this guard fired".
 */
const MUTANTS = [
  {
    id: "M1-keccak-padding",
    file: F.abi,
    from: "  buf[msg.length] |= 0x01;",
    to: "  buf[msg.length] |= 0x06;",
    kills: "keccak agrees with the published vectors and the ERC-20 selector",
    control: "encodes an address[] argument the way the ABI does",
    note: "sha3's pad byte instead of keccak's: every selector silently becomes a different four bytes",
  },
  {
    id: "M2-rlp-zero-nonce",
    file: F.abi,
    from: "    nb = Buffer.from([0x80]); // the empty string, NOT 0x00",
    to: "    nb = Buffer.from([0x00]);",
    kills: "derives contract addresses across the RLP nonce boundaries",
    control: "keccak agrees with the published vectors and the ERC-20 selector",
    note: "pad discovery would miss every deployer's first contract",
  },
  {
    id: "M3-rate-limit-is-an-answer",
    file: F.rpc,
    from: "export function isExecutionAnswer(error) {\n  if (!error) return false;",
    to: "export function isExecutionAnswer(error) {\n  if (!error) return false;\n  return true;",
    kills: "does not treat a rate-limit as a contract's answer",
    control: "hides a keyed endpoint's credential when printing itself",
    note: "THE ORIGINAL DEFECT: a rate-limited probe reads as a contract that lacks the function",
  },
  {
    id: "M4-pad-kind-one-sided",
    file: F.discover,
    from: '  const lb = await rpc.call(address, SEL.lockerTreasuryBps);\n  if (lb.ok && lb.ret.length >= 66) {',
    to: '  const lb = await rpc.call(address, SEL.lockerTreasuryBps);\n  if (true) {',
    kills: "refuses to call something a pad on one negative alone",
    control: "reads the v3 locker from word 8 and the v4 locker from word 3",
    note: "anything with a tokenCount() would be cranked as a v3 pad",
  },
  {
    id: "M5-launch-word-count-unchecked",
    file: F.discover,
    from: "  if (words !== LAUNCH_WORDS[kind]) {",
    to: "  if (false) {",
    kills: "refuses a launch struct whose word count does not match the line",
    control: "reads the v3 locker from word 8 and the v4 locker from word 3",
    note: "a v3 struct read at the v4 offset yields tokenIsToken0 as an address",
  },
  {
    id: "M6-shim-correction-pairs-warm-with-warm",
    file: F.economics,
    from: "  const live = recipientHoldsQuote ? GAS.shim.liveTransferWarm : GAS.shim.liveTransferCold;\n  return live - GAS.shim.forkTransferCold;",
    to: "  return recipientHoldsQuote\n    ? GAS.shim.liveTransferWarm - GAS.shim.forkTransferWarm\n    : GAS.shim.liveTransferCold - GAS.shim.forkTransferCold;",
    kills: "corrects the fork figure by subtracting what the fork actually measured",
    control: "names which constraint binds the batch size, and MAX_BATCH binds today",
    note: "corrects a measurement that was never taken; OVERSTATES the realistic per-holder cost by 25.8% (78,156 vs 62,142)",
  },
  {
    id: "M7-batch-ignores-the-chain",
    file: F.economics,
    from: "  if (byChain <= size) {\n    size = byChain;\n    binding = \"chain block gas limit\";\n  }",
    to: "  if (false) {\n    size = byChain;\n    binding = \"chain block gas limit\";\n  }",
    kills: "names which constraint binds the batch size, and MAX_BATCH binds today",
    control: "never cranks a harvest that is worth less than its own gas",
    note: "a batch that cannot fit in a block would still be planned at 200",
  },
  {
    id: "M8-min-share-ignores-the-cap",
    file: F.economics,
    from: "  if (floorTokens > capTokens) {",
    to: "  if (false) {",
    kills: "reports when no minimumShareBalance can clear the payout cost",
    control: "rounds the floor UP, because rounding down admits a holder who does not clear the bar",
    note: "a creator is handed a floor the tracker silently clips to a tenth of it",
  },
  {
    id: "M9-crank-at-a-loss",
    file: F.economics,
    from: "  if (value < cost) {",
    to: "  if (false) {",
    kills: "never cranks a harvest that is worth less than its own gas",
    control: "cranks on value, and on staleness only when the harvest still clears its cost",
    note: "a dead launch is cranked forever at a loss",
  },
  {
    id: "M10-zero-quote-reads-as-nothing",
    file: F.economics,
    from: '    return {act: false, reason: "no QUOTE accrued (the trigger is quote-only: this tool has no price for the token leg)", value, cost};',
    to: '    return {act: false, reason: "nothing accrued", value, cost};',
    kills: "says WHY a zero-value harvest is being skipped",
    control: "never cranks a harvest that is worth less than its own gas",
    note: "a token-only harvest is reported as if the position had earned nothing",
  },
  {
    id: "M11-skips-are-dropped",
    file: F.economics,
    from: "  return {pay, skip, costPerHolder: cost};",
    to: "  return {pay, skip: [], costPerHolder: cost};",
    kills: "returns every holder it declines to pay, with a reason",
    control: "formats native 18dp as USDC without inventing a price",
    note: "the keeper declines the same addresses forever and prints a clean report",
  },
  {
    id: "M12-holders-from-the-to-side-only",
    file: F.holders,
    from: "    if (from !== ZERO) set.add(from);\n    if (to !== ZERO) set.add(to);",
    to: "    if (to !== ZERO) set.add(to);",
    kills: "takes both sides of every Transfer",
    control: "scales a payout figure to native 18dp from its own decimals",
    note: "a holder who only appears as a sender in the scan window is never paid",
  },
  {
    id: "M13-scale-ignored",
    file: F.holders,
    from: "  return BigInt(raw) * 10n ** (18n - d);",
    to: "  return BigInt(raw);",
    kills: "scales a payout figure to native 18dp from its own decimals",
    control: "takes both sides of every Transfer",
    note: "every v4 QUOTE holder looks 1e12 times poorer and nobody clears the payout bar",
  },
  {
    id: "M14-skip-ledger-resets-first-seen",
    file: F.holders,
    from: "      firstSeen: prior?.firstSeen ?? now,",
    to: "      firstSeen: now,",
    kills: "remembers when it first declined a holder, and escalates",
    control: "scales a payout figure to native 18dp from its own decimals",
    note: "nothing ever escalates; a holder declined for a year is declined silently",
  },
  {
    id: "M15-assume-quote-is-token0",
    file: F.plan,
    from: "export async function quoteSide(rpc, kind, locker) {\n  if (line(kind).quoteSideFromLocker) {",
    to: "export async function quoteSide(rpc, kind, locker) {\n  return {ok: true, quoteIsToken0: true, from: \"assumed\"};\n  if (line(kind).quoteSideFromLocker) {",
    kills: "reads the pair ordering rather than assuming it, on both lines",
    control: "corrects the fork figure by subtracting what the fork actually measured",
    note: "reads the 18dp token leg as a 6dp quote amount on roughly one launch in five",
  },
  {
    id: "M16-armed-by-default",
    file: F.send,
    from: "  if (!send) return {armed: false, why: \"dry run (no --send)\"};",
    to: "  if (false) return {armed: false, why: \"dry run (no --send)\"};",
    kills: "is not armed without --send",
    control: "never puts key material in the printable flags",
    note: "the safety default inverts: a run with a keystore configured broadcasts",
  },
  {
    id: "M17-arm-without-a-key",
    file: F.send,
    from: "  if (!f.real) {\n    throw new Error(",
    to: "  if (false) {\n    throw new Error(",
    kills: "refuses to arm without a key source rather than failing later",
    control: "is not armed without --send",
    note: "an armed run with no key prints exactly what a dry run prints",
  },
  // ---------------------------------------------------------------------
  // M18-M25: THE AUDIT'S FINDINGS, EACH RESTORED AS A MUTANT.
  //
  // 🔴 EVERY ONE OF THESE MUTATIONS IS THE LITERAL PRE-FIX SOURCE. That is the
  // point: a remediation whose test passes against the ORIGINAL defect has
  // fixed nothing, and this engagement has already caught two such tests
  // (S120's A3 and A9, which passed with the footgun restored because they
  // probed from the wrong address). So the mutants below are not invented
  // sabotage - they are `git show 4b87bc5` for the exact lines that were wrong.
  // ---------------------------------------------------------------------
  {
    id: "M18-a-failed-read-is-address-zero",
    file: F.discover,
    from: "    const a = readAddr(rt, \"rewardTracker()\");\n    out.tracker = a.ok ? a.value : null;\n    out.trackerUnreadable = a.ok ? null : fail(a.why);",
    to: "    const tracker = rt.ok && rt.ret.length >= 66 ? addrWord(rt.ret, 0) : null;\n    out.tracker = tracker && tracker !== ZERO ? tracker : null;\n    out.trackerUnreadable = null;",
    kills: "refuses to call a failed rewardTracker() read an address(0)",
    control: "still reports a genuine address(0) tracker as an ordinary absence",
    note: "the pre-fix line, verbatim. A reverted read becomes 'this launch has no reward tracker', ok:true, exit 0",
  },
  {
    id: "M19-every-revert-is-nothing-deposited",
    file: F.plan,
    from: "    if (sim.data && sim.data.startsWith(NOTHING_DEPOSITED)) {",
    to: "    if (true) {",
    kills: "tells NothingDeposited() apart from every other revert",
    control: "refuses to call a failed rewardTracker() read an address(0)",
    note: "the pre-fix behaviour: four structurally different reverts print one sentence",
  },
  {
    id: "M20-the-walk-forgets-what-it-finds",
    file: F.discover,
    from: "  const remembered = {...(state.discoveredPads ?? {})};",
    to: "  const remembered = {};",
    kills: "still reports a discovered pad on the SECOND run, with nothing changed on chain",
    control: "refuses a launch struct whose word count does not match the line",
    note: "THE SEVERE ONE. The high-water mark advances, nothing remembers the pad, run 2 is silently clean",
  },
  {
    id: "M21-in-kind-creator-does-not-strand",
    file: F.plan,
    from: "  if (mode === 2) {",
    to: "  if (false) {",
    kills: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    control: "does NOT refuse a QUOTE tracker in the same slot",
    note: "the trap sensor blinded: every creator share of every harvest parks unreachably and nothing says so",
  },
  {
    id: "M22-recheck-reads-only-ok",
    file: F.broadcast,
    from: "  if (action.action === \"collect\") {",
    to: "  if (false) {",
    kills: "sees a lost collect race, which an ok-only recheck cannot",
    control: "treats a lost syncDeposit race as ordinary and any other revert as a problem",
    note: "the pre-fix race handling. collect() on a harvested position succeeds, so ok is always true",
  },
  {
    id: "M23-a-receipt-is-proof-of-payment",
    file: F.broadcast,
    from: "  if (action.action !== \"distribute\") return {paid, payFailed, why: null};",
    to: "  return {paid, payFailed, why: null};",
    kills: "reads Paid/PayFailed off the receipt instead of trusting status 1",
    control: "survives an RPC death mid-loop and keeps the record of what it already sent",
    note: "a status-1 receipt counted as N holders paid, which is what it was before TOPIC.paid was ever read",
  },
  {
    id: "M24-in-kind-sizes-on-the-observation",
    file: F.economics,
    from: "  if (mode === \"IN_KIND\") return GAS.v4.distributePerHolderInKindBound;",
    to: "  if (mode === \"IN_KIND\") return GAS.v4.distributePerHolderInKind;",
    kills: "sizes an IN_KIND batch on the bound and a QUOTE batch on MAX_BATCH",
    control: "names which constraint binds the batch size, and MAX_BATCH binds today",
    note: "sizing on the observation again: a 200-holder in-kind batch that needs 58.2M gas in a 30M block",
  },
  {
    id: "M25-max-idle-band-ignores-the-multiple",
    file: F.economics,
    from: "  out.multipleAboveBand = accrualHi > 0n && r >= accrualHi ? Number((r * 100n) / accrualHi) / 100 : null;",
    to: "  out.multipleAboveBand = null;",
    kills: "computes the band, and says a live launch sits above it",
    control: "says a near-dead pad is inside the band",
    note: "the band without the multiple is the shrug the report already gave: true, and it decides nothing",
  },
  // 🔴 THE TWO BELOW ARE THE PRE-FIX SOURCE OF THE 2026-09-06 SELECTOR DEFECT.
  // The refusal they guard was green for its whole life and could never fire:
  // the probe sent `rewardMode()`, which is the TOKEN's getter, and the tracker
  // reverts on it. What made that survivable was the MOCK - it answered
  // `rewardMode()` on the creator address, so the suite proved the refusal
  // against a contract that does not exist. Both mutants restore the exact
  // pre-fix line; neither can be killed by a mock that is not derived from the
  // compiled artifact.
  {
    id: "M26-probe-the-tokens-getter",
    file: F.plan,
    from: "  const [rm, pa] = await Promise.all([rpc.call(creator, SEL.trackerMode), rpc.call(creator, SEL.payoutAsset)]);",
    to: "  const [rm, pa] = await Promise.all([rpc.call(creator, SEL.rewardMode), rpc.call(creator, SEL.payoutAsset)]);",
    kills: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "the pre-fix line, verbatim. A real IN_KIND tracker reads as 'not a reward tracker' and the keeper cranks it",
  },
  {
    id: "M27-the-selector-is-not-checked-against-the-abi",
    file: F.abi,
    from: '  trackerMode: sig4("mode()"),',
    to: '  trackerMode: sig4("rewardMode()"),',
    kills: "probes a getter the real tracker actually has",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "proves the artifact check is live: point the probe at a selector the compiled tracker lacks and it must say so",
  },
  // ---------------------------------------------------------------------
  // M28-M34: THE THIRD LINE. `ArgusV4HookedPortal` answers `poolManager()` just
  // as the hookless Portal does, so it was classified `v4` and every token on it
  // was refused for returning nine words instead of five. The mutants below
  // restore each half of that - plus the two shapes the FIX could have taken and
  // got wrong: a struct offset pinned to a comment, and a `kind` string with an
  // else that is the v3 path.
  // ---------------------------------------------------------------------
  {
    id: "M28-hooked-struct-offsets-drift",
    file: F.lines,
    // 🔴 THE WIDTH IS PART OF THE ANCHOR NOW, AND IT HAS TO BE.
    // `positionIdWord: 8` alone matched once while there was one hooked line and
    // matches TWICE now that there are two: the nine-word Portal and the
    // ten-word bonded one put `positionId` at the SAME offset, which is exactly
    // why they cannot be told apart by their contents. `apply` refuses an anchor
    // that matches other than once, so this failed loudly rather than mutating
    // whichever row came first.
    from: "    launchWords: 9,\n    lockerWord: 3,\n    positionIdWord: 8,",
    to: "    launchWords: 9,\n    lockerWord: 3,\n    positionIdWord: 4,",
    kills: "pins every line's launch struct offsets to the compiled ABI, by name",
    control: "separates the two v4 lines, in both directions",
    note: "positionId read at the hookless offset returns the HOOK address as a position id",
  },
  {
    id: "M29-unknown-line-defaults-to-v3",
    file: F.lines,
    from: "  const l = LINES[kind];\n  if (!l) {",
    to: "  const l = LINES[kind];\n  if (false) {",
    kills: "throws on a line it does not know rather than defaulting to one it does",
    control: "pins every line's launch struct offsets to the compiled ABI, by name",
    note: "a line nobody described answers undefined for every selector, and undefined is the other branch",
  },
  {
    id: "M30-v4-lines-not-separated",
    file: F.discover,
    from: "    const poolManager = addrWord(pm.ret, 0);",
    to: '    const poolManager = addrWord(pm.ret, 0);\n    return {kind: "v4", why: "poolManager() answers", poolManager};',
    kills: "separates the two v4 lines, in both directions",
    control: "refuses to call something a pad on one negative alone",
    note: "the pre-fix line verbatim: one v4 verdict for two v4 lines, and readLaunch then refuses every hooked token",
  },
  {
    id: "M31-hooked-owed-selector-falls-to-v3",
    file: F.holders,
    from: "  const sel = L.owedSel;",
    to: '  const sel = kind === "v4" ? SEL.withdrawableOf : SEL.withdrawableDividendOf;',
    kills: "asks the hooked tracker what it owes with the v4 selector, not the v3 one",
    control: "takes both sides of every Transfer",
    note: "THE SILENT ONE: withdrawableDividendOf reverts on a v4 tracker, every holder reads null, planDistribute filters nulls, and the row says 'no holder is owed anything' with exit 0",
  },
  {
    id: "M32-creator-always-on-the-locker",
    file: F.plan,
    from: '  const subject = L.creatorSource === "splitter" ? (launch.splitter ?? null) : locker;',
    to: "  const subject = locker;",
    kills: "reads the hooked creator off the splitter, and the parked balance in 6dp",
    control: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    note: "ArgusV4HookedLocker declares no creator(), so the stranding trap could never fire on the only line with a tax",
  },
  {
    id: "M33-splitter-parked-principal-is-idleness",
    file: F.plan,
    from: "  const hasPrincipal = row.pendingPrincipalQuote6 > 0n || row.pendingPrincipalToken18 > 0n;",
    to: "  const hasPrincipal = false;",
    kills: "tells an unbound splitter, an idle one and a parked principal apart",
    control: "is inert on the two lines that split inside collect()",
    note: "distribute() returns (0,0) while retrying a parked add, so reading the return alone holds that harvest forever",
  },
  {
    id: "M34-unbound-splitter-reads-as-idle",
    file: F.plan,
    from: "  if (!row.rangeBound) {",
    to: "  if (false) {",
    kills: "tells an unbound splitter, an idle one and a parked principal apart",
    control: "is inert on the two lines that split inside collect()",
    note: "an unbound splitter returns (0,0) too, and everything the locker forwards to it is stuck until bindRange()",
  },
  {
    id: "M35-splitter-sends-to-the-tracker-slot",
    file: F.broadcast,
    from: "          ? a.splitter",
    to: "          ? a.tracker",
    kills: "sends a splitter crank to the splitter, and refuses a row with no target at all",
    control: "sees a lost collect race, which an ok-only recheck cannot",
    note: "the pre-fix two-way conditional: a splitter row carries no tracker, so an armed keeper built to: undefined",
  },
  {
    id: "M36-splitter-lost-race-sends-anyway",
    file: F.broadcast,
    // TWO functions in this file open on that same condition, so this anchor
    // carries the first line of the branch body to say which one is meant.
    from: '  if (action.action === "splitter-distribute") {\n    // \u{1F534} THE SECOND ONE THAT RACES',
    to: '  if (false) {\n    // \u{1F534} THE SECOND ONE THAT RACES',
    kills: "sees a lost splitter race, and still retries a parked principal through one",
    control: "sees a lost collect race, which an ok-only recheck cannot",
    note: "distribute() succeeds on nothing, so the fall-through 're-simulation succeeded' can never see a lost race",
  },
  {
    id: "M37-a-splitter-receipt-is-proof-of-a-split",
    file: F.broadcast,
    from: "    if (distributed === 0) {",
    to: "    if (false) {",
    kills: "reads Distributed and the splitter's own PayFailed off a splitter receipt",
    control: "reads Paid/PayFailed off the receipt instead of trusting status 1",
    note: "distribute() returns early on an unbound range and on an empty splitter, and both are status 1",
  },
  {
    id: "M38-splitter-payfailed-counted-with-the-trackers-topic",
    file: F.broadcast,
    from: "  const payFailed = count(TOPIC.payFailed) + count(TOPIC.splitterPayFailed);",
    to: "  const payFailed = count(TOPIC.payFailed);",
    kills: "reads Distributed and the splitter's own PayFailed off a splitter receipt",
    control: "reads Paid/PayFailed off the receipt instead of trusting status 1",
    note: "the splitter's PayFailed carries a currency, so the tracker's topic counts 0 parked payouts every time",
  },
  {
    id: "M39-lost-splitter-race-reads-as-a-principal-retry",
    file: F.broadcast,
    from: "    if (!action.principalOnly) {",
    to: "    if (false) {",
    kills: "sees a lost splitter race, and still retries a parked principal through one",
    control: "sees a lost collect race, which an ok-only recheck cannot",
    note: "collapses the two meanings of a (0,0) recheck into the one that always sends",
  },
  {
    id: "M40-splitter-tracker-taken-on-trust",
    file: F.discover,
    from: "  const fromToken = launch.tracker ?? null;",
    to: "  const fromToken = a.value ?? null;",
    kills: "reports when the token and the splitter disagree about who pays the holders",
    control: "refuses to call a failed rewardTracker() read an address(0)",
    note: "compares the splitter's answer with itself, so the two halves of a launch can never be seen to disagree",
  },
  {
    id: "M41-payout-scale-defaulted-not-read",
    file: F.plan,
    from: "  const scaleFromTracker = !line(launch.kind).owedIsNative18 && launch.rewardMode !== 2;",
    to: "  const scaleFromTracker = false;",
    kills: "reads the payout scale off the tracker, and refuses when it cannot",
    control: "tells NothingDeposited() apart from every other revert",
    note: "the pre-fix state: payoutDecimals was never set by anything and `?? 6` was right for 0x3600 by luck",
  },
  {
    id: "M42-unreadable-holders-are-owed-nothing",
    file: F.plan,
    from: "  const unreadable = holders.holders.filter((h) => h.owedRaw === null);",
    to: "  const unreadable = [];",
    kills: "will not call a holder it could not read a holder who is owed nothing",
    control: "reads the payout scale off the tracker, and refuses when it cannot",
    note: "the pre-fix state: every consumer filtered owedRaw !== null, so an unmeasured holder left no trace",
  },
  {
    id: "M43-a-rehearsal-broadcasts",
    file: F.broadcast,
    from: "      if (rehearse) {",
    to: "      if (false) {",
    kills: "runs the whole send path and calls the sender exactly never",
    control: "sees a lost collect race, which an ok-only recheck cannot",
    note: "a rehearsal that reaches the sender is a keeper broadcasting on a flag the operator chose BECAUSE it does not",
  },
  {
    id: "M44-rehearse-and-send-can-be-combined",
    file: F.keeper,
    from: "  if (o.send && o.rehearse) {",
    to: "  if (false) {",
    kills: "refuses --send and --rehearse together rather than picking one",
    control: "parses the flags that decide whether anything is sent",
    note: "--send --rehearse is a sentence with two meanings and whoever typed it believes one of them",
  },
  // ---------------------------------------------------------------------
  // M45-M47: THE FOURTH LINE, WHICH IS THE THIRD LINE PLUS ONE APPENDED WORD.
  // `ArgusV4HookedPortal` was redeployed on 2026-09-07 with `tickBond` added at
  // word 9, under the SAME CONTRACT NAME, so `splitterImpl()` answers on both
  // and the two shapes are indistinguishable from their contents - a decoder for
  // either succeeds against the other's bytes. The Portal publishes
  // `LAUNCH_STRUCT_WORDS()` for that reason; these restore the states in which
  // it is not asked, is asked and ignored, or is answered with a flag read out
  // of a price.
  // ---------------------------------------------------------------------
  {
    id: "M45-hooked-lines-not-separated",
    file: F.discover,
    from: "      if (lsw.ok && lsw.ret.length >= 66) {",
    to: "      if (false) {",
    kills: "separates the two HOOKED lines on the width the Portal declares, in both directions",
    control: "refuses to call something a pad on one negative alone",
    note: "the pre-fix state: one hooked verdict for two hooked lines, so readLaunch refuses every launch on the ten-word pad and the newest line cannot be cranked at all",
  },
  {
    id: "M46-bonded-flag-read-out-of-the-tick",
    file: F.lines,
    // The trailing comment is what makes this anchor the BONDED row's rather
    // than the nine-word row's: every field line above it appears in both.
    from: "    bondedWord: null,\n    poolWord: null,\n    processorWord: null,\n    trackerWord: null,\n    hookWord: 4,\n    splitterWord: 5,\n    buyTaxWord: 6,\n    sellTaxWord: 7,\n    // SAME PARTS AS THE NINE-WORD HOOKED LINE",
    to: "    bondedWord: 9,\n    poolWord: null,\n    processorWord: null,\n    trackerWord: null,\n    hookWord: 4,\n    splitterWord: 5,\n    buyTaxWord: 6,\n    sellTaxWord: 7,\n    // SAME PARTS AS THE NINE-WORD HOOKED LINE",
    kills: "reads the ten-word bonded struct at the SAME offsets, and refuses each width under the other kind",
    control: "separates the two v4 lines, in both directions",
    note: "word 9 is tickBond, an int24 PRICE - 376,400 on the live CURVE - so `=== 1n` on it answers 'not bonded' for every token forever while looking like a read",
  },
  {
    id: "M47-hook-bond-read-drops-bondbound",
    file: F.discover,
    from: "    fields: {hookBonded: bound ? rb.value === 1n : null, hookBondBound: bound, hookBondUnreadable: null},",
    to: "    fields: {hookBonded: rb.value === 1n, hookBondBound: bound, hookBondUnreadable: null},",
    kills: "reads the bond milestone off the hook, and will not call an unbound hook 'not bonded'",
    control: "reports when the token and the splitter disagree about who pays the holders",
    note: "ArgusV4TaxHook.sol:471 says `bonded` is meaningless until `bondBound`, so an unbound hook's storage default gets reported as the considered answer 'has not bonded yet'",
  },
  {
    id: "M48-tickbond-shifted-positionid",
    file: F.lines,
    // Unique to the BONDED row: the v3 line is ten words too, but puts the
    // locker at word 8, so the first two lines of this anchor pick out one row.
    from: "    launchWords: 10,\n    lockerWord: 3,\n    positionIdWord: 8,",
    to: "    launchWords: 10,\n    lockerWord: 3,\n    positionIdWord: 9,",
    kills: "decodes the LIVE CURVE record off 0xa36c443A, field for field, and still refuses it as nine words",
    control: "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
    note: "THE BELIEF THIS ROUND STARTED FROM - that appending tickBond shifted positionId. It did not, and a table written on that belief reads the milestone TICK 376400 as CURVE's position id, where the locker itself answers 181",
  },
];

// ------------------------------------------------------------------- run --

let bad = 0;
console.log(`\nPROVING ${MUTANTS.length} GUARDS IN ${SUITE}\n`);

const base = runSuite();
if (base.failed) {
  console.error("the UNMUTATED suite is already red. Fix that before proving anything.");
  console.error(base.out.slice(-2000));
  process.exit(1);
}
console.log(`  baseline: ${base.passed.size} tests green, 0 red\n`);

for (const m of MUTANTS) {
  let undo;
  try {
    undo = apply(m.file, m.from, m.to);
  } catch (e) {
    console.log(`  ${m.id.padEnd(42)} ANCHOR LOST - ${e.message}`);
    bad++;
    continue;
  }
  const r = runSuite();
  undo();

  const killed = r.broke.has(m.kills);
  const controlHeld = r.passed.has(m.control);
  const ok = killed && controlHeld;
  if (!ok) bad++;
  console.log(
    `  ${m.id.padEnd(42)} ${ok ? "ok  " : "FAIL"}  kills=${killed ? "red" : "STILL GREEN"}` +
      `  control=${controlHeld ? "green" : "ALSO RED"}`
  );
  if (!ok) {
    console.log(`      expected red : ${m.kills}`);
    console.log(`      expected green: ${m.control}`);
    console.log(`      ${m.note}`);
  }
}

// Restoration, checked rather than assumed.
let drifted = 0;
for (const [p, want] of pristine) {
  if (sha(p) !== want) {
    console.error(`\n*** ${p} WAS NOT RESTORED. Check it against git before doing anything else.`);
    drifted++;
  }
  if (fs.existsSync(p + ".mutbak")) {
    console.error(`*** ${p}.mutbak was left behind.`);
    drifted++;
  }
}

const after = runSuite();
console.log(
  `\n  ${MUTANTS.length - bad}/${MUTANTS.length} guards proven` +
    `  |  tree restored: ${drifted === 0 ? "yes" : "NO"}` +
    `  |  suite after: ${after.failed ? "RED" : "green"}\n`
);
process.exit(bad === 0 && drifted === 0 && !after.failed ? 0 : 1);
