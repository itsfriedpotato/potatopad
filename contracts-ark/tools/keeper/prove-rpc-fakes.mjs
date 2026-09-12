#!/usr/bin/env node
/**
 * EVERY RPC TEST DOUBLE IN THE KEEPER SUITE, SHOWN TO FAIL ON A WRONG SELECTOR.
 *
 *   node tools/keeper/prove-rpc-fakes.mjs        (from contracts-ark/)
 *
 * `prove-guards.mjs` proves the keeper's GUARDS. This proves the INSTRUMENTS
 * those guards are measured with, which is a different question and the one that
 * went unanswered: `inspectCreatorRoute` probed `rewardMode()` on a contract
 * that declares `mode()`, the probe reverted on chain, the keeper took the
 * branch that does NOT refuse - and four tests, one mutant and one human review
 * all passed, because the hand-written fake answered `rewardMode()`.
 *
 * A conversion that cannot be shown to fail has converted nothing, so each case
 * below plants ONE wrong selector, requires the NAMED failure, removes it, and
 * requires the failure to clear. There is one case per bound double, not a
 * sample, and the pass line names the double.
 *
 * TWO DIRECTIONS, BOTH PLANTED, because the defect was both at once:
 *
 *   DECLARATION  rebind one double to a contract that does not declare what it
 *                answers. Catches an author writing `rewardMode()` into a
 *                tracker fake - the half that would have caught it at the time.
 *   TRANSMISSION mutate `lib/*.mjs` so the keeper SENDS a selector its subject
 *                does not have. Catches the keeper drifting away from a contract
 *                that did not move. `M26` in `prove-guards.mjs` is the same
 *                mutation; here it must produce a NAMED FAILURE naming the
 *                contract and the selector, not a revert.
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
  suite: path.join(HERE, "keeper.test.mjs"),
  discover: path.join(HERE, "lib", "discover.mjs"),
  holders: path.join(HERE, "lib", "holders.mjs"),
  plan: path.join(HERE, "lib", "plan.mjs"),
};
const TRACKER_ARTIFACT = path.join(ROOT, "out", "ArgusV4RewardTracker.sol", "ArgusV4RewardTracker.json");

const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const pristine = new Map(Object.values(F).map((p) => [p, sha(p)]));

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
    if (n !== 1) throw new Error(`PLANT NOT APPLIED: anchor matched ${n} times in ${path.basename(file)}, expected 1`);
    fs.writeFileSync(file, s.replace(from, to));
  } catch (e) {
    undo();
    throw e;
  }
  return undo;
}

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
  // 🔴 TAP ESCAPES `#`. See the same fix in `prove-guards.mjs`: node's TAP
  // reporter writes `Portal \#7: ...`, so the four Portal #7 doubles whose
  // `kills` names a test with a `#` in it reported DID NOT KILL while the suite
  // had gone red exactly as intended. Unescape before comparing.
  const untap = (s) => s.replace(/\\(.)/g, "$1").trim();
  for (const line of out.split("\n")) {
    let m = line.match(/^\s*ok \d+ - (.+?)\s*$/);
    if (m) passed.add(untap(m[1]));
    m = line.match(/^\s*not ok \d+ - (.+?)\s*$/);
    if (m) broke.add(untap(m[1]));
  }
  return {failed, passed, broke, out};
}

// ------------------------------------------------------- the wrong bindings --

/**
 * DECLARATION-SIDE. Each double is rebound to a real contract that does not
 * declare what it answers, so the construction check has to say which contract
 * and which selector. `padkind-v3` is rebound the OTHER way on purpose: it
 * declares `poolManager()` in `reverts:`, and `ArgusV4Portal` HAS a
 * `poolManager()`, so a refusal the real contract would not make must fail too.
 */
const REBIND = [
  ["padkind-v4", '"padkind-v4", "ArgusV4Portal"', '"padkind-v4", "ArgusFeeLocker"',
   "calls it v4 when poolManager answers and v3 when the split does",
   "reads the v3 locker from word 8 and the v4 locker from word 3"],
  ["padkind-v3", '"padkind-v3", "ArgusPortal"', '"padkind-v3", "ArgusV4Portal"',
   "calls it v4 when poolManager answers and v3 when the split does",
   "reads the v3 locker from word 8 and the v4 locker from word 3"],
  ["launch-v3-pad", '"launch-v3-pad", "ArgusPortal"', '"launch-v3-pad", "ArgusFeeLocker"',
   "refuses a launch struct whose word count does not match the line",
   "refuses to call something a pad on one negative alone"],
  ["launch-v4-pad", '"launch-v4-pad", "ArgusV4Portal"', '"launch-v4-pad", "ArgusFeeLocker"',
   "refuses a launch struct whose word count does not match the line",
   "refuses to call something a pad on one negative alone"],
  ["launch-v3-tenwords", '"launch-v3-tenwords", "ArgusPortal"', '"launch-v3-tenwords", "ArgusFeeLocker"',
   "reads the v3 locker from word 8 and the v4 locker from word 3",
   "refuses a launch struct whose word count does not match the line"],
  ["quoteside-v4-locker", '"quoteside-v4-locker", "ArgusV4FeeLocker"', '"quoteside-v4-locker", "ArgusPortal"',
   "reads the pair ordering rather than assuming it, on both lines",
   "corrects the fork figure by subtracting what the fork actually measured"],
  ["quoteside-v3-locker", '"quoteside-v3-locker", "ArgusFeeLocker"', '"quoteside-v3-locker", "ArgusV4FeeLocker"',
   "reads the pair ordering rather than assuming it, on both lines",
   "corrects the fork figure by subtracting what the fork actually measured"],
  ["quoteside-v3-pool", '"quoteside-v3-pool", "IUniswapV3.sol:IUniswapV3Pool"', '"quoteside-v3-pool", "ArgusPortal"',
   "reads the pair ordering rather than assuming it, on both lines",
   "corrects the fork figure by subtracting what the fork actually measured"],
  ["token-tracker-unreadable", '"token-tracker-unreadable", "ArgusV4LaunchToken"', '"token-tracker-unreadable", "ArgusV4RewardTracker"',
   "refuses to call a failed rewardTracker() read an address(0)",
   "still reports a genuine address(0) tracker as an ordinary absence"],
  ["token-tracker-zero", '"token-tracker-zero", "ArgusV4LaunchToken"', '"token-tracker-zero", "ArgusV4RewardTracker"',
   "still reports a genuine address(0) tracker as an ordinary absence",
   "refuses to call a failed rewardTracker() read an address(0)"],
  ["sync-tracker", '"sync-tracker", "ArgusV4RewardTracker"', '"sync-tracker", "ArgusV4LaunchToken"',
   "tells NothingDeposited() apart from every other revert",
   "refuses to call a failed rewardTracker() read an address(0)"],
  ["walk-v3-pad", '"walk-v3-pad", "ArgusPortal"', '"walk-v3-pad", "ArgusFeeLocker"',
   "still reports a discovered pad on the SECOND run, with nothing changed on chain",
   "refuses a launch struct whose word count does not match the line"],
  ["route-locker", '"route-locker", "ArgusV4FeeLocker"', '"route-locker", "ArgusV4RewardTracker"',
   "sees an IN_KIND reward tracker sitting in a locker's creator slot",
   "sees a lost collect race, which an ok-only recheck cannot"],
  ["route-tracker", '"route-tracker", "ArgusV4RewardTracker"', '"route-tracker", "ArgusV4LaunchToken"',
   "sees an IN_KIND reward tracker sitting in a locker's creator slot",
   "calls an ordinary EOA creator an ordinary EOA creator"],
  ["collect-locker", '"collect-locker", "ArgusV4FeeLocker"', '"collect-locker", "ArgusPortal"',
   "refuses to plan a collect against a stranding route",
   "does NOT refuse a QUOTE tracker in the same slot"],
  // The hooked pad double is now the BONDED one - `ArgusV4HookedPortal` in this
  // tree is the ten-word Portal, and the nine-word line's double had to become
  // unbound when the source went (see the roster's UNBOUND note).
  ["padkind-v4bond", '"padkind-v4bond", "ArgusV4HookedPortal"', '"padkind-v4bond", "ArgusFeeLocker"',
   "separates the two v4 lines, in both directions",
   "pins every line's launch struct offsets to the compiled ABI, by name"],
  ["launch-v4bond-pad", '"launch-v4bond-pad", "ArgusV4HookedPortal"', '"launch-v4bond-pad", "ArgusFeeLocker"',
   "reads the ten-word bonded struct at the SAME offsets, and refuses a width the pad did not report",
   "separates the two v4 lines, in both directions"],
  // The hook is a contract this suite had never bound a double to before the
  // bond milestone existed, so the plant is what shows the binding is real.
  ["hookbond-reached", '"hookbond-reached", "ArgusV4TaxHook"', '"hookbond-reached", "ArgusV4FeeLocker"',
   "reads the bond milestone off the hook, and will not call an unbound hook 'not bonded'",
   "reports when the token and the splitter disagree about who pays the holders"],
  ["launch-v4hooked-pad", '"launch-v4hooked-pad", "ArgusV4HookedPortal"', '"launch-v4hooked-pad", "ArgusFeeLocker"',
   "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
   "separates the two v4 lines, in both directions"],
  ["launch-v4hooked-misread", '"launch-v4hooked-misread", "ArgusV4HookedPortal"', '"launch-v4hooked-misread", "ArgusFeeLocker"',
   "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
   "separates the two v4 lines, in both directions"],
  ["launch-v4hooked-short", '"launch-v4hooked-short", "ArgusV4HookedPortal"', '"launch-v4hooked-short", "ArgusFeeLocker"',
   "reads the hooked locker from word 3, splitter from 5 and positionId from 8",
   "separates the two v4 lines, in both directions"],
  ["owed-v4-tracker", '"owed-v4-tracker", "ArgusV4RewardTracker"', '"owed-v4-tracker", "ArgusDividendTracker"',
   "asks the hooked tracker what it owes with the v4 selector, not the v3 one",
   "takes both sides of every Transfer"],
  ["owed-v4-tracker-inkind", '"owed-v4-tracker-inkind", "ArgusV4RewardTracker"', '"owed-v4-tracker-inkind", "ArgusDividendTracker"',
   "asks the hooked tracker what it owes with the v4 selector, not the v3 one",
   "takes both sides of every Transfer"],
  ["owed-v3-tracker", '"owed-v3-tracker", "ArgusDividendTracker"', '"owed-v3-tracker", "ArgusV4RewardTracker"',
   "asks the hooked tracker what it owes with the v4 selector, not the v3 one",
   "takes both sides of every Transfer"],
  ["route-hooked-splitter", '"route-hooked-splitter", "ArgusV4HookedSplitter"', '"route-hooked-splitter", "ArgusV4FeeLocker"',
   "reads the hooked creator off the splitter, and the parked balance in 6dp",
   "sees an IN_KIND reward tracker sitting in a locker's creator slot"],
  ["route-hooked-tracker", '"route-hooked-tracker", "ArgusV4RewardTracker"', '"route-hooked-tracker", "ArgusV4LaunchToken"',
   "reads the hooked creator off the splitter, and the parked balance in 6dp",
   "sees an IN_KIND reward tracker sitting in a locker's creator slot"],
  ["splitter-stage", '"splitter-stage", "ArgusV4HookedSplitter"', '"splitter-stage", "ArgusV4FeeLocker"',
   "tells an unbound splitter, an idle one and a parked principal apart",
   "is inert on the two lines that split inside collect()"],
  ["distribute-tracker", '"distribute-tracker", "ArgusV4RewardTracker"', '"distribute-tracker", "ArgusDividendTracker"',
   "reads the payout scale off the tracker, and refuses when it cannot",
   "takes both sides of every Transfer"],
  ["splitter-tracker", '"splitter-tracker", "ArgusV4HookedSplitter"', '"splitter-tracker", "ArgusV4FeeLocker"',
   "reports when the token and the splitter disagree about who pays the holders",
   "reads the hooked creator off the splitter, and the parked balance in 6dp"],
  // Pricing a non-gas quote. The venue doubles are built together in one chain,
  // so any one rebound breaks every test on that chain; the control is the pure
  // arithmetic test, which uses no double at all.
  ["price-v3-factory", '"price-v3-factory", "IUniswapV3.sol:IUniswapV3Factory"', '"price-v3-factory", "ArgusPortal"',
   "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-usdc", '"price-usdc", "IERC20Metadata"', '"price-usdc", "ArgusPortal"',
   "prices ARGUS off its deepest USDC pool, at the lowest of three agreeing reads",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-pad6", '"price-pad6", "ArgusV4Portal6"', '"price-pad6", "ArgusFeeLocker"',
   "collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-baby-locker", '"price-baby-locker", "ArgusV4HookedLocker"', '"price-baby-locker", "ArgusFeeLocker"',
   "collects BABYARGUS when its ARGUS harvest is worth its gas in USDC, and values the BABY leg by two hops",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-claim-splitter", '"price-claim-splitter", "ArgusV4HookedSplitter"', '"price-claim-splitter", "ArgusV4FeeLocker"',
   "weighs BABYARGUS's creator claim in USDC, and refuses it without a price",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-baby-splitter", '"price-baby-splitter", "ArgusV4HookedSplitter6"', '"price-baby-splitter", "ArgusV4FeeLocker"',
   "splits BABYARGUS's harvest at the pool price, and not at one ARGUS to the USDC",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  ["price-baby-tracker", '"price-baby-tracker", "ArgusV4RewardTracker6"', '"price-baby-tracker", "ArgusV4LaunchToken"',
   "pays BABYARGUS's holders at the pool price, and refuses without one",
   "derives BABYARGUS's pool id from its key, and prices ARGUS off the tick as well as off sqrtP"],
  // Portal #7's parts that ARE in this tree. The #6 pad and splitter are the
  // control that a #6 launch is never read as a #7 one, so a double of either
  // bound to the wrong contract has to fail loudly.
  ["portal7-token", '"portal7-token", "ArgusV4LaunchToken6"', '"portal7-token", "ArgusV4RewardTracker6"',
   "reads a #7 launch's payout asset off the splitter, and never off word 10",
   "derives minOut from the reference price, less the surcharge, the pool fee and the slippage"],
  ["portal7-tracker", '"portal7-tracker", "ArgusV4RewardTracker6"', '"portal7-tracker", "ArgusV4LaunchToken6"',
   "pays a converting launch's holders in USDC, without an ARGUS price",
   "derives minOut from the reference price, less the surcharge, the pool fee and the slippage"],
  ["portal7-six-splitter", '"portal7-six-splitter", "ArgusV4HookedSplitter6"', '"portal7-six-splitter", "ArgusV4FeeLocker"',
   "never sends a #7-only selector to a Portal #6 splitter",
   "derives minOut from the reference price, less the surcharge, the pool fee and the slippage"],
  ["portal7-six-pad", '"portal7-six-pad", "ArgusV4Portal6"', '"portal7-six-pad", "ArgusFeeLocker"',
   "never sends a #7-only selector to a Portal #6 splitter",
   "derives minOut from the reference price, less the surcharge, the pool fee and the slippage"],
];

const DECLARATION = REBIND.map(([router, from, to, kills, control]) => ({
  router,
  direction: "declaration",
  file: F.suite,
  from,
  to,
  kills,
  control,
  expect: /RPC FAKE FIDELITY|which does not declare it|which DOES declare it/,
}));

/**
 * TRANSMISSION-SIDE. The keeper is made to send a selector its subject does not
 * have, on each path a bound double sits on.
 */
const TRANSMISSION = [
  {
    router: "padkind-v4 / padkind-v3 / walk-v3-pad",
    file: F.discover,
    from: "  const pm = await rpc.call(address, SEL.poolManager);",
    to: "  const pm = await rpc.call(address, SEL.payoutAsset);",
    kills: "calls it v4 when poolManager answers and v3 when the split does",
    control: "reads the v3 locker from word 8 and the v4 locker from word 3",
    note: "the pad discriminator pointed at a tracker getter",
  },
  {
    router: "launch-v3-pad / launch-v4-pad / launch-v3-tenwords",
    file: F.discover,
    from: "  const r = await rpc.call(pad, SEL.launches + encAddr(token));",
    to: "  const r = await rpc.call(pad, SEL.payoutAsset + encAddr(token));",
    kills: "refuses a launch struct whose word count does not match the line",
    control: "refuses to call something a pad on one negative alone",
    note: "the launch struct read pointed at a selector no pad has",
  },
  {
    router: "token-tracker-unreadable / token-tracker-zero",
    file: F.discover,
    from: "      rpc.call(token, SEL.rewardMode),",
    to: "      rpc.call(token, SEL.trackerMode),",
    kills: "refuses to call a failed rewardTracker() read an address(0)",
    control: "takes both sides of every Transfer",
    note: "🔴 the tracker/token getter confusion, pointed the OTHER way: mode() sent to the token",
  },
  {
    router: "walk-v3-pad (through a caller that SWALLOWS the exception)",
    file: F.discover,
    from: "      slice.map((c) => rpc.call(c.addr, SEL.tokenCount).catch((e) => ({thrown: e})))",
    to: "      slice.map((c) => rpc.call(c.addr, SEL.payoutAsset).catch((e) => ({thrown: e})))",
    kills: "still reports a discovered pad on the SECOND run, with nothing changed on chain",
    control: "refuses a launch struct whose word count does not match the line",
    note: "the walk catches every exception into `unreadable`, so this is the case the FIDELITY ledger exists for",
  },
  {
    router: "quoteside-v4-locker / collect-locker",
    file: F.plan,
    from: "    const r = await rpc.call(locker, SEL.quoteIsToken0);",
    to: "    const r = await rpc.call(locker, SEL.rewardMode);",
    kills: "reads the pair ordering rather than assuming it, on both lines",
    control: "corrects the fork figure by subtracting what the fork actually measured",
    note: "the v4 ordering read pointed at the token's getter",
  },
  {
    router: "quoteside-v3-locker / quoteside-v3-pool",
    file: F.plan,
    from: "  const p = await rpc.call(locker, SEL.lockerPool);",
    to: "  const p = await rpc.call(locker, SEL.payoutDecimals);",
    kills: "reads the pair ordering rather than assuming it, on both lines",
    control: "corrects the fork figure by subtracting what the fork actually measured",
    note: "the v3 ordering read pointed at a tracker getter",
  },
  {
    router: "sync-tracker",
    file: F.plan,
    from: "  const sim = await rpc.call(tracker, SEL.syncDeposit, SIM_FROM);",
    to: "  const sim = await rpc.call(tracker, SEL.rewardMode, SIM_FROM);",
    kills: "tells NothingDeposited() apart from every other revert",
    control: "refuses to call a failed rewardTracker() read an address(0)",
    note: "the sync simulation pointed at the token's getter",
  },
  {
    router: "route-locker",
    file: F.plan,
    from: "  const c = await rpc.call(subject, SEL.creator);",
    to: "  const c = await rpc.call(locker, SEL.rewardMode);",
    kills: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    control: "sees a lost collect race, which an ok-only recheck cannot",
    note: "the creator slot read pointed at the token's getter",
  },
  {
    router: "route-tracker",
    file: F.plan,
    from: "  const [rm, pa] = await Promise.all([rpc.call(creator, SEL.trackerMode), rpc.call(creator, SEL.payoutAsset)]);",
    to: "  const [rm, pa] = await Promise.all([rpc.call(creator, SEL.rewardMode), rpc.call(creator, SEL.payoutAsset)]);",
    kills: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    control: "calls an ordinary EOA creator an ordinary EOA creator",
    note: "🔴 THE ORIGINAL DEFECT, VERBATIM (`M26` in prove-guards). It must now be a NAMED FAILURE, not a revert",
  },
  {
    router: "collect-locker",
    file: F.plan,
    from: "  const sim = await rpc.call(locker, SEL.collect, SIM_FROM);",
    to: "  const sim = await rpc.call(locker, SEL.rewardMode, SIM_FROM);",
    kills: "refuses to plan a collect against a stranding route",
    control: "does NOT refuse a QUOTE tracker in the same slot",
    note: "the harvest simulation pointed at the token's getter",
  },
  {
    router: "owed-v4-tracker / owed-v4-tracker-inkind",
    file: F.holders,
    from: "  const sel = L.owedSel;",
    to: "  const sel = SEL.withdrawableDividendOf;",
    kills: "asks the hooked tracker what it owes with the v4 selector, not the v3 one",
    control: "takes both sides of every Transfer",
    note: "the v3 selector sent to a v4 tracker - the silent defect the line table exists to prevent, here as a NAMED failure rather than a revert",
  },
  {
    router: "route-hooked-splitter",
    file: F.plan,
    from: "  const p = await rpc.call(subject, L.parkedSel + encAddr(creator));",
    to: "  const p = await rpc.call(subject, SEL.claimableNative18 + encAddr(creator));",
    kills: "reads the hooked creator off the splitter, and the parked balance in 6dp",
    control: "sees an IN_KIND reward tracker sitting in a locker's creator slot",
    note: "the frozen locker's parked-balance getter sent to a splitter that keeps claimableQuote6 instead",
  },
  {
    router: "splitter-stage",
    file: F.plan,
    from: "    rpc.call(splitter, SEL.rangeBound),",
    to: "    rpc.call(splitter, SEL.payoutAsset),",
    kills: "tells an unbound splitter, an idle one and a parked principal apart",
    control: "is inert on the two lines that split inside collect()",
    note: "the one read that separates an unbound splitter from an idle one, pointed at a getter the splitter lacks",
  },
  // 🔴 THE RECORDED DOUBLES, PROVED THE SAME WAY. Portal #7's contracts have no
  // artifact in this tree, so their doubles are checked against a surface
  // recorded from `feat/portal7`'s compiled ABI. That record is only an
  // instrument if it can FAIL, so the keeper is made to send a selector #7 does
  // not declare and the double must name the contract and the selector.
  {
    router: "portal7-forwarder (recorded surface)",
    file: F.plan,
    from: "  const ik = await rpc.call(c.keeper, SEL.isKeeper + encAddr(ctx.keeperAddress));",
    to: "  const ik = await rpc.call(c.keeper, SEL.payoutAsset + encAddr(ctx.keeperAddress));",
    kills: "plans the conversion through the forwarder, never the splitter, and only from an accepted key",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the accepted-key probe pointed at a tracker getter the forwarder does not have",
  },
  {
    router: "portal7-splitter (recorded surface)",
    file: F.plan,
    from: "  const sim = await rpc.call(launch.splitter, splitData, c.keeper);",
    to: "  const sim = await rpc.call(launch.splitter, SEL.payoutAsset, c.keeper);",
    kills: "offers no more than the window's budget, and shares one budget across a route",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the conversion measurement pointed at a selector Splitter7 does not declare",
  },
  {
    router: "portal7-splitter (recorded surface), on the conversion read",
    file: F.discover,
    from: "    rpc.call(s, SEL.converts),",
    to: "    rpc.call(s, SEL.payoutAsset),",
    kills: "reads a #7 launch's payout asset off the splitter, and never off word 10",
    control: "derives minOut from the reference price, less the surcharge, the pool fee and the slippage",
    note: "the flag that decides whether a launch converts was read with a tracker's getter",
  },
].map((c) => ({...c, direction: "transmission", expect: /RPC FAKE FIDELITY/}));

const CASES = [...DECLARATION, ...TRANSMISSION];

// ------------------------------------------------------------------- run --

let bad = 0;
console.log(`\nPROVING ${CASES.length} RPC TEST DOUBLES IN ${SUITE}\n`);

const clean = runSuite();
if (clean.failed) {
  console.error("*** THE UNMUTATED SUITE IS ALREADY RED. Nothing below would mean anything.\n");
  console.error(clean.out.slice(-4000));
  process.exit(2);
}
console.log(`  baseline: ${clean.passed.size} tests green\n`);

for (const c of CASES) {
  let undo;
  try {
    undo = apply(c.file, c.from, c.to);
  } catch (e) {
    console.log(`  ✗ ${c.direction.padEnd(12)} ${c.router.padEnd(52)} ${e.message}`);
    bad++;
    continue;
  }
  const r = runSuite();
  undo();

  const killed = r.broke.has(c.kills);
  const controlHeld = r.passed.has(c.control);
  const named = c.expect.test(r.out);
  if (killed && controlHeld && named) {
    console.log(`  ✓ ${c.direction.padEnd(12)} ${c.router.padEnd(52)} named failure, control green`);
  } else {
    bad++;
    console.log(`  ✗ ${c.direction.padEnd(12)} ${c.router.padEnd(52)} ` +
      `${killed ? "" : "DID NOT KILL " + JSON.stringify(c.kills) + " "}` +
      `${controlHeld ? "" : "CONTROL FELL " + JSON.stringify(c.control) + " "}` +
      `${named ? "" : "NO NAMED FAILURE IN OUTPUT"}`);
  }
}

// ---------------------------------------------- the missing-artifact case --

/**
 * `out/` IS GITIGNORED, so a fresh clone has no artifacts at all. The question a
 * suite like this has to answer out loud is what it does then, because "could
 * not check" printing green is the same dead instrument in a new costume.
 */
{
  const hidden = TRACKER_ARTIFACT + ".hidden";
  let ok = false;
  let out = "";
  try {
    fs.renameSync(TRACKER_ARTIFACT, hidden);
    const r = runSuite();
    out = r.out;
    ok = r.failed && /make build|forge build/.test(r.out);
  } finally {
    if (fs.existsSync(hidden)) fs.renameSync(hidden, TRACKER_ARTIFACT);
  }
  if (ok) {
    console.log(`  ✓ ${"missing-artifact".padEnd(12)} ${"out/ArgusV4RewardTracker.sol/… removed".padEnd(52)} suite refuses and says to build`);
  } else {
    bad++;
    console.log(`  ✗ ${"missing-artifact".padEnd(12)} ${"out/ArgusV4RewardTracker.sol/… removed".padEnd(52)} THE SUITE DID NOT REFUSE`);
    console.log(out.slice(-1500));
  }
}

// --------------------------------------------------------------- restore --

for (const [p, h] of pristine) {
  if (sha(p) !== h) {
    console.error(`\n*** ${p} WAS NOT RESTORED. Compare against git before running anything else.`);
    bad++;
  }
}
const after = runSuite();
if (after.failed) {
  console.error("\n*** THE SUITE IS RED AFTER RESTORING. The tree is damaged.\n");
  bad++;
}

console.log(bad === 0 ? `\nALL ${CASES.length} DOUBLES PROVED, PLUS THE MISSING-ARTIFACT CASE.\n` : `\n${bad} FAILED.\n`);
process.exit(bad === 0 ? 0 : 1);
