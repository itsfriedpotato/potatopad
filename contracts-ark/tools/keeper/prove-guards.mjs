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
  abi: path.join(HERE, "lib", "abi.mjs"),
  rpc: path.join(HERE, "lib", "rpc.mjs"),
  discover: path.join(HERE, "lib", "discover.mjs"),
  economics: path.join(HERE, "lib", "economics.mjs"),
  holders: path.join(HERE, "lib", "holders.mjs"),
  plan: path.join(HERE, "lib", "plan.mjs"),
  send: path.join(HERE, "lib", "send.mjs"),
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
    from: "export async function quoteSide(rpc, kind, locker) {\n  if (kind === \"v4\") {",
    to: "export async function quoteSide(rpc, kind, locker) {\n  return {ok: true, quoteIsToken0: true, from: \"assumed\"};\n  if (kind === \"v4\") {",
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
