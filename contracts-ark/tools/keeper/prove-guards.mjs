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
 * 🔴 DO NOT RUN ANYTHING ELSE AGAINST THIS TREE WHILE THIS IS RUNNING.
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
  price: path.join(HERE, "lib", "price.mjs"),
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
  // 🔴 TAP ESCAPES `#`, AND A MUTANT NAMING AN ESCAPED TEST MATCHED NOTHING.
  // `#` opens a comment in TAP, so node's reporter writes a test called
  // "reports a Portal #6 creator's ..." as `ok 7 - reports a Portal \#6 ...`.
  // Comparing a mutant's `kills` against the raw line therefore missed EVERY
  // test in this suite whose name carries a Portal number - and the miss prints
  // as `kills=STILL GREEN` or `control=ALSO RED`, which reads as an unproven
  // guard when it is the LOOKUP that failed. That is the worst way for this
  // tool to be wrong: it accuses the code under test of the prover's own bug.
  // Unescaped here, so a mutant may name any test in the file.
  const name = (s) => s.trim().replace(/\\#/g, "#");
  const passed = new Set();
  const broke = new Set();
  // 🔴 TAP ESCAPES `#`, AND HALF OF PORTAL #7's TEST NAMES CARRY ONE. `#` opens a
  // comment in TAP, so node's reporter writes `Portal \#7: ...`, and a `kills` or
  // `control` naming such a test could never match what was parsed here. The
  // suite went red for exactly the right reason and this prover still reported
  // the guard unproven: four of Portal #7's mutants failed that way, three of
  // them only because the CONTROL name had the `#`. A prover that cries wolf is
  // one whose next real red nobody believes, so unescape before comparing.
  const untap = (s) => s.replace(/\\(.)/g, "$1").trim();
  for (const line of out.split("\n")) {
    let m = line.match(/^\s*ok \d+ - (.+?)\s*$/);
    if (m) passed.add(untap(m[1]));
    m = line.match(/^\s*not ok \d+ - (.+?)\s*$/);
    if (m) broke.add(untap(m[1]));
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
    // RE-ANCHORED when the width moved from the line to the pad. The guard is
    // the same guard - "is this a width I have a layout for" - but it now asks
    // the shape table instead of a single number, so the old anchor
    // (`if (words !== LAUNCH_WORDS[kind])`) no longer occurs. It was killed
    // silently by that edit and nothing said so, because `make anchors` does not
    // read this file's manifest. See the report.
    // 🔴 EXTENDED DOWNWARD A SECOND TIME. `padShape` used to read `w.words`,
    // which made these two sites textually distinct; resolving the width from
    // two sources made both read `shape(kind, words)`. The first line of each
    // refusal - `token` here, `ok/words/widthSource` there - is what separates
    // them, and `apply` refuses an anchor that matches other than once, so the
    // collision failed loudly instead of mutating whichever came first.
    from: "  const S = shape(kind, words);\n  if (!S) {\n    return {\n      token,\n      ok: false,",
    to: "  const S = shape(kind, words) ?? line(kind).shapes[String(line(kind).abiPinnedWidth)];\n  if (false) {\n    return {\n      token,\n      ok: false,",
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
    // 🔴 THE MUTANT THAT PROVES THE PROBE IS A PROBE. Make the claim route
    // report "old generation" unconditionally, which is exactly what the keeper
    // did before it asked the chain anything. The refusal test must still pass
    // (the shipped splitter really does predate claim(address)), and the
    // artifact-bound test must go red, because it asserts the probe REPORTED
    // that rather than assumed it.
    id: "M57-claim-probe-never-asks",
    file: F.plan,
    from: "  const r = await rpc.call(subject, forData, ZERO);",
    to: "  const r = {ok: false, data: \"0x\"};",
    kills: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    control: "does NOT refuse a QUOTE tracker in the same slot",
    note: "the claim probe stops asking the chain and hardcodes the old generation, which is the defect it replaced",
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
    // RE-ANCHORED into SHAPES. `positionIdWord: 8` now occurs TWICE - the
    // nine-word and ten-word hooked shapes share it - and `String.replace` takes
    // the first, so the bare offset is no longer a unique anchor. This carries
    // the line above it to name the ten-word shape specifically, which is the
    // one the live bond pad uses for 17 of the chain's 20 launches.
    from: "      lockerWord: 3,\n      positionIdWord: 8,\n      tokenIsToken0Word: 2,\n      bondedWord: null,\n      poolWord: null,\n      processorWord: null,\n      trackerWord: null,\n      hookWord: 4,\n      splitterWord: 5,\n      buyTaxWord: 6,\n      sellTaxWord: 7,\n      // The bond milestone tick.",
    to: "      lockerWord: 3,\n      positionIdWord: 4,\n      tokenIsToken0Word: 2,\n      bondedWord: null,\n      poolWord: null,\n      processorWord: null,\n      trackerWord: null,\n      hookWord: 4,\n      splitterWord: 5,\n      buyTaxWord: 6,\n      sellTaxWord: 7,\n      // The bond milestone tick.",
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
  // M45-M47: THE WIDTH IS PER PORTAL, NOT PER LINE. `lines.mjs` declared the
  // hooked struct nine words wide; four hooked Portals are live at 8, 9, 9 and
  // 10, so `readLaunch` refused all 17 launches on `0xa36c443a` - every launch
  // on the pad carrying 17 of the chain's 20. The mutants below restore that,
  // plus the two shapes the FIX could have taken and got wrong: a repair that
  // refuses nothing, and a repair that trusts each token's own return.
  // ---------------------------------------------------------------------
  {
    id: "M45-pad-width-taken-from-the-line",
    file: F.discover,
    // The pre-fix behaviour exactly: ignore what the pad answered and decode at
    // the width this tree's own Portal compiles to.
    from: "  const sh = await padShape(rpc, pad, kind);",
    to: "  const sh = {ok: true, words: line(kind).abiPinnedWidth, shape: line(kind).shapes[String(line(kind).abiPinnedWidth)]};",
    kills: "decodes a hooked pad at the width the PAD returns, not the width the line pins",
    control: "reads the v3 locker from word 8 and the v4 locker from word 3",
    note: "17 live launches read as 17 problems and 0 plans, which is where this defect was found",
  },
  {
    id: "M46-unknown-width-falls-back-to-the-pinned-shape",
    file: F.discover,
    // The failure mode of a BAD repair. The old guard refused too much; the
    // obvious over-correction refuses nothing and decodes an unknown Portal at
    // a known Portal's offsets, which returns numbers rather than an error.
    // RE-ANCHORED when `padShape` grew its second width source: the probe's
    // `w.words` became the resolved `words`, which is the variable both sources
    // feed into.
    from: "  const S = shape(kind, words);\n  if (!S) {\n    return {\n      ok: false,\n      words,\n      widthSource,",
    to: "  const S = shape(kind, words) ?? line(kind).shapes[String(line(kind).abiPinnedWidth)];\n  if (false) {\n    return {\n      ok: false,\n      words,\n      widthSource,",
    kills: "refuses a pad whose launches() width no shape describes",
    control: "decodes a hooked pad at the width the PAD returns, not the width the line pins",
    note: "a 12-word Portal decoded at 10 yields a positionId that is a real position belonging to another launch",
  },
  {
    id: "M47-per-token-width-not-checked-against-the-pad",
    file: F.discover,
    from: "  if (padWidth !== null && words !== padWidth) {",
    to: "  if (false) {",
    kills: "refuses a token whose width disagrees with the pad's own probe",
    control: "refuses a pad whose launches() width no shape describes",
    note: "one getter cannot have two ABI widths; a disagreement means one read is not describing the pad it addressed",
  },

  // ---------------------------------------------------------------------
  // M48-M51: AND THE WIDTH IS NO LONGER A DISCRIMINATOR AT ALL. M45-M47 made
  // the keeper read the width from the pad; the same change made v3 and
  // v4hooked collide at TEN words, which retired the backstop `padKind`'s
  // header had been promising since it was written - "readLaunch re-checks the
  // returned WORD COUNT against the kind". Measured on live returndata: a v3
  // launch read as v4hooked returns ok:true, hook 0x…01, buyTaxBps 7.66e47 and
  // `shapeWitnessed: true`. These four restore each half of what replaced it.
  // ---------------------------------------------------------------------
  {
    id: "M48-decode-bounds-not-applied",
    file: F.discover,
    // The whole guard, gone: every decode that fits a width is returned.
    from: "  const bad = decodeBounds(out, S, L.bounds, ceiling);",
    to: "  const bad = null;",
    kills: "refuses a decode that fits the width and means nothing, in both directions",
    control: "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
    note: "this is the pre-fix behaviour exactly, and it is what the live probe reproduced",
  },
  {
    id: "M49-hook-permission-bits-unchecked",
    file: F.discover,
    // The half that catches a v3 struct at hooked offsets. A hook address is
    // asserted by the hook's own constructor, so this bound cannot be met by a
    // word that is not a hook.
    from: "    if (bits !== B.hookFlagsRequired) {",
    to: "    if (false) {",
    kills: "refuses a decode that fits the width and means nothing, in both directions",
    control: "bounds the tax legs against the ceiling the PAD publishes",
    note: "0x0001 is v3's `bonded` bool read as an address; without this it is reported as a hook",
  },
  {
    id: "M50-bool-words-unchecked",
    file: F.discover,
    // The half that catches the OTHER direction: a hooked struct read as v3
    // puts the hook ADDRESS in the `bonded` bool, and `word === 1n` reports
    // that as `false` rather than as impossible.
    from: "      if (raw !== undefined && raw !== 0n && raw !== 1n) {",
    to: "      if (false) {",
    kills: "refuses a decode that fits the width and means nothing, in both directions",
    control: "decodes a hooked pad at the width the PAD returns, not the width the line pins",
    note: "a bool that is not 0 or 1 is the cheapest impossible value on either line",
  },
  {
    id: "M51-tax-ceiling-taken-from-the-table",
    file: F.discover,
    // The failure mode of a HALF repair: bound the decode, but against this
    // repository's copy of the number instead of the pad's own. It passes every
    // test whose pad happens to publish 1000, which is every pad live today.
    from: "  const r = await rpc.call(pad, SEL.maxTaxBps);",
    to: "  const r = {ok: false};",
    kills: "bounds the tax legs against the ceiling the PAD publishes",
    control: "refuses a decode that fits the width and means nothing, in both directions",
    note: "live state beats the table, and a test whose fixture agrees with the table cannot tell",
  },

  // ---------------------------------------------------------------------
  // M52-M56: THE HALF THAT CAME FROM THE OTHER BRANCH. `LAUNCH_STRUCT_WORDS()`
  // is the Portal's own statement of its width, and the merge kept it BESIDE
  // the probe rather than instead of it. On today's chain the probe alone gets
  // all four hooked Portals right, so most of these mutants have to be aimed at
  // the DISAGREEMENT and at the bond milestone - the two places where the
  // declaration and the shape actually decide something.
  // ---------------------------------------------------------------------
  {
    id: "M52-declaration-not-asked",
    file: F.discover,
    // The declaration ignored entirely, so the probe is the only source. Every
    // pad live today still resolves correctly - which is exactly why the test
    // this kills is the one with the DISAGREEMENT arm in it.
    from: "  if (!line(kind).declaresStructWidth) return null;",
    to: "  if (true) return null;",
    kills: "resolves the struct width from the declaration where it exists and the probe where it does not",
    control: "decodes a hooked pad at the width the PAD returns, not the width the line pins",
    note: "the probe agrees with the declaration on all four live hooked pads, so only the two-source refusal can see this",
  },
  {
    id: "M53-width-disagreement-accepted",
    file: F.discover,
    // The refusal removed: the declaration wins and the probe is discarded
    // silently, which is picking one of two numbers that cannot both be true.
    from: "  if (declared !== null && probe.ok && probe.words !== declared) {",
    to: "  if (false) {",
    kills: "resolves the struct width from the declaration where it exists and the probe where it does not",
    control: "refuses a pad whose launches() width no shape describes",
    note: "one getter cannot have two ABI widths; preferring the more authoritative of two impossible answers is still an answer",
  },
  {
    id: "M54-bonded-flag-read-out-of-the-tick",
    file: F.lines,
    // The trailing comment is what makes this the TEN-word shape's row: every
    // field line above it appears in the nine-word shape too.
    from: "      bondedWord: null,\n      poolWord: null,\n      processorWord: null,\n      trackerWord: null,\n      hookWord: 4,\n      splitterWord: 5,\n      buyTaxWord: 6,\n      sellTaxWord: 7,\n      // The bond milestone tick.",
    to: "      bondedWord: 9,\n      poolWord: null,\n      processorWord: null,\n      trackerWord: null,\n      hookWord: 4,\n      splitterWord: 5,\n      buyTaxWord: 6,\n      sellTaxWord: 7,\n      // The bond milestone tick.",
    kills: "reads the ten-word bonded struct at the SAME offsets, and refuses a width the pad did not report",
    control: "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
    note: "word 9 is tickBond, an int24 PRICE - 376,400 on the live CURVE - so `=== 1n` on it answers 'not bonded' for every token forever while looking like a read",
  },
  {
    id: "M55-hook-bond-read-drops-bondbound",
    file: F.discover,
    from: "    fields: {hookBonded: bound ? rb.value === 1n : null, hookBondBound: bound, hookBondUnreadable: null},",
    to: "    fields: {hookBonded: rb.value === 1n, hookBondBound: bound, hookBondUnreadable: null},",
    kills: "reads the bond milestone off the hook, and will not call an unbound hook 'not bonded'",
    control: "reports when the token and the splitter disagree about who pays the holders",
    note: "ArgusV4TaxHook.sol:471 says `bonded` is meaningless until `bondBound`, so an unbound hook's storage default gets reported as the considered answer 'has not bonded yet'",
  },
  {
    id: "M56-hook-bond-gated-on-the-line",
    file: F.discover,
    // The pre-merge shape of this gate: a flag on the LINE rather than on the
    // SHAPE. All three hooked revisions are one line, so this asks a hook that
    // predates the milestone and turns its revert into a reported problem.
    from: "  const S = shape(kind, launch.launchWords);\n  if (!S || !S.hasHookBond) return {fields: {}, problems: []};",
    to: "  const S = shape(kind, launch.launchWords);\n  if (kind !== \"v4hooked\") return {fields: {}, problems: []};",
    kills: "reads the bond milestone off the hook, and will not call an unbound hook 'not bonded'",
    control: "decodes the LIVE CURVE record off 0xa36c443A, field for field, and still refuses it as nine words",
    note: "0x586824bF… (JOAN's hook, the nine-word revision) reverts on bonded(); asking it turns 'this hook predates the feature' into a problem on every launch of that pad",
  },

  // --- pricing a quote that is not the gas token (lib/price.mjs) ------------
  {
    id: "M57-price-no-depth-floor",
    file: F.price,
    from: "  if (best.depthUsdc18 < o.minDepthUsdc18) {",
    to: "  if (false) {",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP",
    note: "a dust pool prices the quote; BARC's empty v3 pool implied $676k against a true $522k",
  },
  {
    id: "M58-price-virtual-depth-only",
    file: F.price,
    from: "  c.depthUsdc18 = c.virtualDepthUsdc18 < c.heldDepthUsdc18 ? c.virtualDepthUsdc18 : c.heldDepthUsdc18;",
    to: "  c.depthUsdc18 = c.virtualDepthUsdc18;",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP",
    note: "a narrow position clears the floor on virtual depth with little USDC behind it",
  },
  {
    id: "M59-price-venues-never-disagree",
    file: F.price,
    from: "    if (s === null || s > o.maxSpreadBps) {",
    to: "    if (false) {",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "two markets 23% apart and the deeper one is trusted without a word",
  },
  {
    id: "M60-price-reads-never-disagree",
    file: F.price,
    from: "  if (spread === null || spread > o.maxSpreadBps) {",
    to: "  if (false) {",
    kills: "refuses a stale price, and one whose three reads disagree",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a price pushed for one block, or the real 15.7% spike at 20,360,454, is priced",
  },
  {
    id: "M61-price-newest-not-lowest",
    file: F.price,
    from: "  const low = samples.reduce((a, b) => (b.priceX18 < a.priceX18 ? b : a)).priceX18;",
    to: "  const low = samples[0].priceX18;",
    kills: "refuses a stale price, and one whose three reads disagree",
    control: "refuses a quote with no USDC pool at all",
    note: "the harvest is valued at the newest read, which a pump inside the window sets",
  },
  {
    id: "M62-price-never-stale",
    file: F.price,
    from: "  if (age.ageSeconds > o.maxAgeSeconds) {",
    to: "  if (false) {",
    kills: "refuses a stale price, and one whose three reads disagree",
    control: "refuses a quote with no USDC pool at all",
    note: "a pool nobody has traded in for a day prices the harvest",
  },
  {
    id: "M63-price-v4-no-swap-is-fresh",
    file: F.price,
    from: "  if (logs.length === 0) {",
    to: "  if (false) {",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "refuses a quote with no USDC pool at all",
    note: "a v4 pool with no swap in the last page is dated from a log that is not there",
  },
  {
    id: "M64-price-native-leg-dropped",
    file: F.price,
    from: '  Object.freeze({asset: NATIVE, decimals: 18, label: "native USDC"}),\n',
    to: "",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "refuses a quote with no USDC pool at all",
    note: "a deeper v4 pool against native USDC is never found, so 'deepest' is a claim about half a search",
  },
  {
    id: "M65-price-factory-trusted-over-pool",
    file: F.price,
    from: "  if (!pairOk || f !== fee) {",
    to: "  if (false) {",
    kills: "refuses a pool under the depth floor, a factory that disagrees with its pool, and two markets that disagree",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a pool that says it is another pair is priced as the quote's",
  },
  {
    id: "M66-price-token-pool-ids-trusted",
    file: F.price,
    from: "  if (id !== lockerId) {",
    to: "  if (false) {",
    kills: "says a token-only harvest is a harvest, in USDC, and does not trigger on it",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "the token leg is priced off a pool the Portal and the locker disagree about",
  },
  {
    id: "M67-collect-decided-at-parity",
    file: F.plan,
    from: "      quoteValueNative18: row.quoteValueUsdc18,",
    to: "      quoteValueNative18: row.quoteNative18,",
    kills: "says a token-only harvest is a harvest, in USDC, and does not trigger on it",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "one ARGUS weighed as one USDC: five ARGUS cranks at 370x when it is worth under half its gas",
  },
  {
    id: "M68-claim-decided-at-parity",
    file: F.plan,
    from: "    owedNative18 = row.quoteValueUsdc18;",
    to: "    owedNative18 = row.quoteNative18;",
    kills: "weighs BABYARGUS's creator claim in USDC, and refuses it without a price",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a creator claim clears the payout bar on a count of ARGUS, not on its value",
  },
  {
    id: "M69-collect-failed-price-used",
    file: F.plan,
    from:
      "    if (!px || !px.ok) {\n      const noPrice = px\n        ? `and no price between them could be established: ${px.why}`\n" +
      "        : \"and this keeper has no price between them\";\n      return {\n        ...row,\n        ok: true,\n" +
      "        act: false,\n        // What the report tags REFUSED: withheld for want of a price, which is\n" +
      "        // not the same row as one that simply found nothing to do.\n        priceRefused: true,\n        cost,\n" +
      "        why:\n          `this launch trades against ${q.symbol} (${q.asset}), not Arc's gas token, so \"is this harvest ` +",
    to:
      "    if (!px) {\n      const noPrice = px\n        ? `and no price between them could be established: ${px.why}`\n" +
      "        : \"and this keeper has no price between them\";\n      return {\n        ...row,\n        ok: true,\n" +
      "        act: false,\n        // What the report tags REFUSED: withheld for want of a price, which is\n" +
      "        // not the same row as one that simply found nothing to do.\n        priceRefused: true,\n        cost,\n" +
      "        why:\n          `this launch trades against ${q.symbol} (${q.asset}), not Arc's gas token, so \"is this harvest ` +",
    kills: "keeps today's refusal for BABYARGUS whenever its price is refused or was never read",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a price that failed its tests is decided on anyway",
  },
  {
    id: "M70-recheck-ignores-the-ok-flag",
    file: F.broadcast,
    from: "  if (!p || p.ok !== true) return null;",
    to: "  if (!p) return null;",
    kills: "collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "the sender re-values at a price the planner refused",
  },
  {
    id: "M71-recheck-at-parity",
    file: F.broadcast,
    from:
      "    const quoteNative18 = toNative18(quoteRaw, q.decimals);\n" +
      "    const value = px === null ? quoteNative18 : (quoteNative18 * px) / 10n ** 18n;",
    to: "    const quoteNative18 = toNative18(quoteRaw, q.decimals);\n    const value = quoteNative18;",
    kills: "collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "one ARGUS left after a lost race is sent as if it were one USDC",
  },
  {
    id: "M72-recheck-refuses-every-priced-row",
    file: F.broadcast,
    from: "  return px > 0n ? px : null;",
    to: "  return null;",
    kills: "collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "the planner cranks BABYARGUS and the sender never will",
  },

  // --- one harvest, one price: the steps after the collect ------------------
  {
    id: "M73-split-decided-at-parity",
    file: F.plan,
    from: "  const splitValue18 = splitPx ? row.quoteValueUsdc18 : row.quoteNative18;",
    to: "  const splitValue18 = row.quoteNative18;",
    kills: "splits BABYARGUS's harvest at the pool price, and not at one ARGUS to the USDC",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "the collect is decided at the pool price and the split of the same harvest at one ARGUS to the USDC, about 650x over",
  },
  {
    id: "M74-split-price-gate-removed",
    file: F.plan,
    from: "  if (!q.isGasToken && !splitPx) {",
    to: "  if (false) {",
    kills: "splits BABYARGUS's harvest at the pool price, and not at one ARGUS to the USDC",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a splitter on a quote with no accepted price is cranked anyway",
  },
  {
    id: "M75-payout-at-parity",
    file: F.plan,
    from: "      : owedQuote.map((h) => ({...h, owedQuote18: h.owedNative18, owedNative18: valueX18(h.owedNative18, payPx.usdcPerQuoteX18)}));",
    to: "      : owedQuote;",
    kills: "pays BABYARGUS's holders at the pool price, and refuses without one",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a holder owed 3 ARGUS is paid as if owed 3 USDC",
  },
  {
    id: "M76-payout-price-gate-removed",
    file: F.plan,
    from: "    if (!payPx) {",
    to: "    if (false) {",
    kills: "pays BABYARGUS's holders at the pool price, and refuses without one",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "holders of a launch with no accepted price are scanned and paid anyway",
  },
  {
    id: "M77-payout-asset-not-checked",
    file: F.plan,
    from: "    if (row.payoutAsset !== q.asset.toLowerCase()) {",
    to: "    if (false) {",
    kills: "pays BABYARGUS's holders at the pool price, and refuses without one",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a tracker paying some other asset is weighed at the quote's price",
  },
  {
    id: "M78-sync-price-gate-removed",
    file: F.plan,
    from: "    if (!syncPx) {",
    to: "    if (false) {",
    kills: "pays BABYARGUS's holders at the pool price, and refuses without one",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "the accounting crank runs on a launch whose every other step is refused for want of a price",
  },
  {
    id: "M79-sender-sends-unpriced-downstream",
    file: F.broadcast,
    from: "    if (dq.ok && !dq.isGasToken && pricedAt(action, dq) === null) {",
    to: "    if (false) {",
    kills: "pays BABYARGUS's holders at the pool price, and refuses without one",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a split, payout or accounting row with no price is sent because its re-simulation moved something",
  },
  {
    id: "M80-refused-price-accepted",
    file: F.plan,
    from: "  if (!px || px.ok !== true) return null;",
    to: "  if (!px) return null;",
    kills: "splits BABYARGUS's harvest at the pool price, and not at one ARGUS to the USDC",
    control: "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
    note: "a price that failed its tests, carrying a number, is used downstream",
  },

  // --- the keeper does not claim creator shares ------------------------------
  // 🔴 FOUR MUTANTS FOR THREE LAYERS, AND EACH IS PAIRED WITH A TEST THAT CAN
  // SEE IT ALONE. The layers cover one another by design, so a mutant aimed at
  // one of them while a test watches another would be masked and would print
  // STILL GREEN for the wrong reason: the planner's mutant is read off the ROW,
  // the sender's off a DIRECT `recheckVerdict` call, and the loop's off the
  // exact problem string only that path emits.
  {
    id: "M105-planner-plans-the-creator-claim-again",
    file: F.plan,
    from:
      "  return {\n    ...row,\n    ok: true,\n    act: false,\n    cost,\n    why:\n" +
      "      `${inQuote(row.quoteNative18, q)}${inUsdc} is WAITING for the creator ${creator}, at least ${ctx.minPayoutMultiple}x ` +",
    to:
      "  return {\n    ...row,\n    ok: true,\n    act: true,\n    calldata: data,\n    cost,\n    why:\n" +
      "      `${inQuote(row.quoteNative18, q)}${inUsdc} is WAITING for the creator ${creator}, at least ${ctx.minPayoutMultiple}x ` +",
    kills: "reports a Portal #6 creator's parked share and plans no claim for it, at any size",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "the crank is back in the plan: a parked creator share becomes a call the keeper intends to make",
  },
  {
    id: "M106-creator-claim-added-to-the-sendable-set",
    file: F.broadcast,
    from: "export const SENDABLE = new Set([\"collect\", \"syncDeposit\", \"splitter-distribute\", \"distribute\", \"convert\"]);",
    to: "export const SENDABLE = new Set([\"collect\", \"syncDeposit\", \"splitter-distribute\", \"distribute\", \"convert\", \"creator-claim\"]);",
    kills: "never sends a creator claim: not in the sendable set, refused at the recheck, refused in the loop",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "the one edit that would re-arm the claim, which is why the set is asserted directly and not inferred",
  },
  {
    id: "M107-sender-recheck-stops-refusing-claims",
    file: F.broadcast,
    from: "  if (action.action === \"creator-claim\") {\n    // 🔴 THE KEEPER DOES NOT CLAIM CREATOR SHARES, AND THIS REFUSAL IS",
    to: "  if (false) {\n    // 🔴 THE KEEPER DOES NOT CLAIM CREATOR SHARES, AND THIS REFUSAL IS",
    kills: "never sends a creator claim: not in the sendable set, refused at the recheck, refused in the loop",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "a forged claim row falls through to \"re-simulation succeeded\" and the sender agrees to send it",
  },
  {
    id: "M108-broadcast-loop-sends-anything-handed-to-it",
    file: F.broadcast,
    from: "    if (!SENDABLE.has(a.action)) {",
    to: "    if (false) {",
    kills: "never sends a creator claim: not in the sendable set, refused at the recheck, refused in the loop",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "the loop that spends the gas stops checking what it was handed, and leans entirely on its callers",
  },
  // --- Portal #7: the quote that is converted to USDC -----------------------
  {
    id: "M81-portal7-probe-skipped",
    file: F.discover,
    from: '  if (!S || !S.probesRegistry) {\n    return {ok: true, revision: null,',
    to: '  if (true) {\n    return {ok: true, revision: null,',
    kills: "tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "every #7 pad reads as a #6: its launches decode cleanly and pay USDC nobody plans for",
  },
  {
    id: "M82-portal6-read-as-portal7",
    file: F.discover,
    from: '    return {ok: true, revision: 6, why: "registry() reverts: a Portal #6, which holds no route registry"};',
    to: '    return {ok: true, revision: 7, registry: pad, forwarder: null, why: "registry() reverts"};',
    kills: "never sends a #7-only selector to a Portal #6 splitter",
    control: "tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one",
    note: "a #6 splitter is asked converts(), route() and the queue - selectors its bytecode does not have",
  },
  {
    id: "M83-payout-read-from-word-10",
    file: F.discover,
    from: "  fields.payoutAsset = FIXED_QUOTE.asset;",
    to: "  fields.payoutAsset = launch.quoteAsset ?? null;",
    kills: "reads a #7 launch's payout asset off the splitter, and never off word 10",
    control: "tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one",
    note: "the payout is taken from the POOL's pairing: an ARGUS price is demanded for payouts made in USDC",
  },
  {
    id: "M84-minout-ignores-the-surcharge",
    file: F.plan,
    from: "  const sale = ((amount - 1n) * BPS) / (BPS + s);",
    to: "  const sale = amount;",
    kills: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    control: "pins Portal #7's surfaces, and the #6 counterparts that lack them",
    note: "minOut asks for the proceeds of a sale bigger than the one the converter will make",
  },
  {
    id: "M85-minout-ignores-the-pool-fee",
    file: F.plan,
    from: "  const afterFeeUsdc18 = (saleValueUsdc18 * (PPM - f)) / PPM;",
    to: "  const afterFeeUsdc18 = saleValueUsdc18;",
    kills: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    control: "pins Portal #7's surfaces, and the #6 counterparts that lack them",
    note: "🔴 the term the brief omits: without it every conversion on the 1% tier reverts BelowMinOut and parks",
  },
  {
    id: "M86-minout-ignores-slippage",
    file: F.plan,
    from: "  const afterSlipUsdc18 = (afterFeeUsdc18 * (BPS - slip)) / BPS;",
    to: "  const afterSlipUsdc18 = afterFeeUsdc18;",
    kills: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    control: "pins Portal #7's surfaces, and the #6 counterparts that lack them",
    note: "minOut at the mid price: the real trade's own impact misses it",
  },
  {
    id: "M87-convert-price-gate-removed",
    file: F.plan,
    from: '  const px = acceptedPrice(q, ctx);\n  if (!px) {\n    return refusedForPrice(row, q, ctx, {\n      step: "conversion",',
    to: '  const px = acceptedPrice(q, ctx) ?? {ok: true, usdcPerQuoteX18: 1n, why: "invented"};\n  if (false) {\n    return refusedForPrice(row, q, ctx, {\n      step: "conversion",',
    kills: "refuses to convert a launch whose quote has no accepted price",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "a conversion is sized and floored against a price that failed every test there is",
  },
  {
    id: "M88-convert-ignores-the-budget",
    file: F.plan,
    from: "  const amountIn = c.queue.total < allowed ? c.queue.total : allowed;",
    to: "  const amountIn = c.queue.total;",
    kills: "offers no more than the window's budget, and shares one budget across a route",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the whole queue is offered whatever the window has left; the splitter clamps and the minOut no longer fits",
  },
  {
    id: "M89-window-never-expires",
    file: F.plan,
    from: "    const open = c.window.openedAt !== 0 && now - c.window.openedAt < CONVERT_WINDOW_S;",
    to: "    const open = c.window.openedAt !== 0;",
    kills: "offers no more than the window's budget, and shares one budget across a route",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "last week's spend is still counted against this hour: the keeper stops converting for good",
  },
  {
    id: "M90-route-budget-not-shared",
    file: F.plan,
    from: "    if (row.act && row.amountIn) {\n      left = left > row.amountIn ? left - row.amountIn : 0n;\n    }",
    to: "    if (false) {\n      left = left > row.amountIn ? left - row.amountIn : 0n;\n    }",
    kills: "offers no more than the window's budget, and shares one budget across a route",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "every launch on one route spends the whole ceiling: N launches move the pool N times as far in one hour",
  },
  {
    id: "M91-planner-sends-to-the-splitter",
    file: F.plan,
    from: "  const fwdData = SEL.forwarderConvert + encAddr(launch.splitter) + encUint(amountIn) + encUint(m.minOut6);",
    to: "  const fwdData = SEL.splitterConvert + encUint(amountIn) + encUint(m.minOut6);",
    kills: "plans the conversion through the forwarder, never the splitter, and only from an accepted key",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the crank routes around the one contract the Safe can switch off",
  },
  {
    id: "M92-sender-allows-the-splitter",
    file: F.broadcast,
    from: '    if (a.action === "convert") {\n      const t = String(target).toLowerCase();',
    to: '    if (false) {\n      const t = String(target).toLowerCase();',
    kills: "plans the conversion through the forwarder, never the splitter, and only from an accepted key",
    control: "treats a convert that simulates to (0,0) as a failure, in the plan and in the sender",
    note: "a convert row aimed at a splitter is broadcast because the planner said so",
  },
  {
    id: "M93-keeper-not-accepted-ignored",
    file: F.plan,
    from: "  if (word(ik.ret, 0) !== 1n) {",
    to: "  if (false) {",
    kills: "plans the conversion through the forwarder, never the splitter, and only from an accepted key",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "a key the Safe never accepted is planned as a crank, and every send reverts NotKeeper",
  },
  {
    id: "M94-minout-zero-is-sent",
    file: F.plan,
    from: "  if (m.minOut6 === 0n) {",
    to: "  if (false) {",
    kills: "refuses to convert a launch whose quote has no accepted price",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "a conversion with no floor at all - the stolen-key case, planned by the honest keeper",
  },
  {
    id: "M95-zero-zero-is-a-success",
    file: F.plan,
    from: "  if (spent === 0n && got === 0n) {",
    to: "  if (false) {",
    kills: "treats a convert that simulates to (0,0) as a failure, in the plan and in the sender",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "a conversion that the converter would refuse is planned as a crank at status 1",
  },
  {
    id: "M96-sender-sends-zero-zero",
    file: F.broadcast,
    from: "    if (spent === 0n && got === 0n) {",
    to: "    if (false) {",
    kills: "treats a convert that simulates to (0,0) as a failure, in the plan and in the sender",
    control: "plans the conversion through the forwarder, never the splitter, and only from an accepted key",
    note: "gas and a window's budget are spent to emit ConversionFailed",
  },
  {
    id: "M97-stuck-never-flagged",
    file: F.plan,
    from: "  if (age <= stuckAfterSeconds) {",
    to: "  if (true) {",
    kills: "flags a conversion queue that has not converted for a day, with its releaseStale deadline",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the one crank whose absence changes who gets paid goes unreported until the fallback fires",
  },
  {
    id: "M98-stuck-dust-flagged",
    file: F.plan,
    from: "  if (out.dust) {",
    to: "  if (false) {",
    kills: "flags a conversion queue that has not converted for a day, with its releaseStale deadline",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the converter's one-unit keep-back is reported as a stuck queue on every healthy launch, every day",
  },
  {
    id: "M99-payout-asset-ignored-downstream",
    file: F.plan,
    from: "  const q = payoutOf(launch);\n  if (!q.ok) return {...row, ok: false, why: q.why};\n  const payPx = acceptedPrice(q, ctx);",
    to: "  const q = quoteOf(launch);\n  if (!q.ok) return {...row, ok: false, why: q.why};\n  const payPx = acceptedPrice(q, ctx);",
    kills: "pays a converting launch's holders in USDC, without an ARGUS price",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "holders owed USDC are refused for want of an ARGUS price, and the healthy tracker reads as the wrong asset",
  },
  {
    id: "M100-claim-third-leg-dropped",
    file: F.plan,
    from: "  const wantWords = launch.portalRevision === 7 ? 3 : 2;",
    to: "  const wantWords = 2;",
    kills: "reads the creator's USDC leg on #7, three words where #6 returns two, and still claims nothing",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the creator's entire entitlement on a converting launch is invisible: the first two legs are zero",
  },
  {
    id: "M101-placeholder-pad-verified",
    file: F.discover,
    from: "    if (typeof p !== \"string\" || !ADDRESS.test(p)) {",
    to: "    if (false) {",
    kills: "prints an undeployed pad instead of verifying it, and refuses a pads entry that is not an address",
    control: "tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one",
    note: "a mistyped pad address is sent to the chain as one, and an undeployed pad pins the exit code to 1",
  },
  {
    id: "M102-awaiting-address-ignored",
    file: F.discover,
    from: "    if (typeof address === \"string\" && ADDRESS.test(address)) {",
    to: "    if (false) {",
    kills: "prints an undeployed pad instead of verifying it, and refuses a pads entry that is not an address",
    control: "tells a Portal #7 pad from a Portal #6 pad by registry(), and refuses a registry that is not one",
    note: "a deployed Portal #7 sits in the one list nothing verifies, discovers or cranks",
  },
  {
    id: "M103-budget-failure-kills-the-watch",
    file: F.plan,
    from: "  if (launch.portalRevision !== 7 || launch.converts !== true || !c) return {watched: false};",
    to: "  if (launch.portalRevision !== 7 || launch.converts !== true || !c || c.budgetUnreadable) return {watched: false};",
    kills: "keeps watching a queue whose BUDGET it cannot read, and refuses to size it",
    control: "flags a conversion queue that has not converted for a day, with its releaseStale deadline",
    note:
      "🔴 THE DEFECT THE SPLIT EXISTS TO PREVENT: the day the budget moves to the forwarder, every converting " +
      "launch stops being watched - and the warning goes silent exactly when the ABI moves under it",
  },
  {
    id: "M104-unreadable-budget-planned-anyway",
    file: F.plan,
    from: "  if (c.budgetUnreadable) {",
    to: "  if (false) {",
    kills: "keeps watching a queue whose BUDGET it cannot read, and refuses to size it",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "a launch whose budget was never read is sized anyway, and the row blames the route instead of naming the read",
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
