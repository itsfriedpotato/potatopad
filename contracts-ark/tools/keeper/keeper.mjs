#!/usr/bin/env node
/**
 * THE ARC FEE-DISTRIBUTION KEEPER.
 *
 *   node tools/keeper/keeper.mjs                     dry run: report, send nothing
 *   node tools/keeper/keeper.mjs --json              the same, as one JSON document
 *   node tools/keeper/keeper.mjs --holders           also scan holders (slow, cached)
 *   node tools/keeper/keeper.mjs --rehearse         run the SEND path, send nothing
 *   node tools/keeper/keeper.mjs --send --account K  the ONLY form that transacts
 *
 * Needs `ARC_RPC_URL`. Full operating manual: `contracts-ark/KEEPER.md`.
 *
 * ------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ------------------------------------------------------------------------
 * Nothing in this system pays anybody automatically, and that is deliberate.
 * `ArgusV4LaunchToken._update` syncs each holder's SHARE on every transfer but
 * moves no money; every payout path - `withdraw()`, `claim()`,
 * `withdrawFor(address)`, `distribute(address[])` - is permissionless and only
 * happens because something sends it. `ArgusFeeLocker.collect()` and its v4
 * twin are the same shape: LP fees accrue inside the position until somebody
 * cranks. So without a keeper the product is "go to the site and claim", and
 * from outside it is indistinguishable from a token with an invisible sink.
 *
 * ------------------------------------------------------------------------
 * WHAT IT IS NOT
 * ------------------------------------------------------------------------
 * 🔴 A CONVENIENCE, NOT A CUSTODIAN. This keeper never holds anyone's rewards.
 * It calls permissionless functions that move value from a contract to the
 * addresses that contract already owes; the only asset it controls is the gas in
 * its own hot wallet. If it is switched off, nothing is lost and nothing is
 * stuck: every holder can call `withdraw()` or `claim()` themselves, and any
 * stranger can call `collect()`. A keeper outage is a latency problem, not a
 * fund-loss problem. That sentence is in `KEEPER.md` too, because it is the one
 * an operator needs at 3am.
 *
 * ------------------------------------------------------------------------
 * HONEST FAILURE
 * ------------------------------------------------------------------------
 * 🔴 THIS TOOL EXITS NON-ZERO WHEN IT COULD NOT MEASURE, EVEN THOUGH IT SENT
 * NOTHING AND CRASHED NOWHERE. "I looked and there is nothing to do" and "I
 * could not look" are different facts, and the second is the one that hides. It
 * hid HERE, during this tool's own construction: the first version of
 * `lib/rpc.mjs` treated the endpoint's rate-limit error as a contract's
 * considered answer, so a deployer walk over 358 nonces reported ZERO pads for a
 * deployer that has created THREE, printed a clean report and exited 0. The
 * classification that fixed it is in `lib/rpc.mjs`; the exit code below is the
 * second layer.
 *
 * Exit codes:
 *   0  every launch was measured; the report is complete
 *   1  something could not be measured, or a send failed
 *   2  bad usage
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {selfTest} from "./lib/abi.mjs";
import {Rpc} from "./lib/rpc.mjs";
import {holderHistory, collectionHistory} from "./lib/history.mjs";
import {discoverTarget, discover} from "./lib/discover.mjs";
import {gwei, usdc} from "./lib/economics.mjs";
import {readOwed, toNative18, updateSkipLedger} from "./lib/holders.mjs";
import {
  CONVERT_DEFAULTS,
  groupConvertRoutes,
  inspectCreatorRoute,
  planCollect,
  planCreatorClaim,
  planDistribute,
  planRouteConversions,
  planSplitterDistribute,
  planSync,
  watchConversion,
} from "./lib/plan.mjs";
import {SENDABLE, broadcast} from "./lib/broadcast.mjs";
import {quoteOf} from "./lib/lines.mjs";
import {PRICE_DEFAULTS, priceLaunchToken, priceOnRow, quotePriceFor, venueFor} from "./lib/price.mjs";
import {armed} from "./lib/send.mjs";
import {TOPIC} from "./lib/abi.mjs";

// 🔴 `fileURLToPath`, NEVER `new URL(import.meta.url).pathname`. This repository
// sits under a directory whose name contains a space, and `.pathname` returns a
// percent-ENCODED path, so every filesystem read resolves to `Agent%20Mac` and
// fails with ENOENT. It has bitten this monorepo three times.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED_FILE = path.join(HERE, "pads.json");
const STATE_FILE = process.env.ARC_KEEPER_STATE ?? path.join(HERE, "state.json");

const RPC_ENV = "ARC_RPC_URL";

function usage() {
  console.log(`
The Arc fee-distribution keeper.

  node tools/keeper/keeper.mjs [options]

  --send                 broadcast. Without it NOTHING is sent, on any network.
  --rehearse             run the whole SEND path against live state - target
                         resolution, calldata, and the pre-send re-simulation -
                         and print the exact cast send each action would make,
                         without a signer and without calling cast. Refuses to
                         combine with --send. This is how a new crank is checked
                         before arming rather than after.
  --account NAME         cast keystore account to sign with
  --key ENV_VAR_NAME     name of the env var holding a private key (not the key)
  --holders              scan holder sets and plan reward distribution too.
                         Off by default because a cold scan pages the whole of a
                         token's Transfer history at 10,000 blocks a request.
  --max-idle SECONDS     crank an idle locker even under the value threshold
                         (default 21600 = 6h). THIS IS THE ONE NUMBER THAT IS A
                         PRODUCT DECISION AND NOT A MEASUREMENT.
  --gas-budget N         crank when the harvest is at least N times its gas cost
                         (default 100, i.e. a 1% gas budget)
  --min-payout-multiple N
                         pay a holder only when they are owed at least N times
                         what paying them costs (default 2)
  --at-block N           read every eth_call, code, balance and nonce at block
                         N instead of the chain head, so a report is a snapshot
                         of ONE height rather than of a moving chain. REFUSES to
                         combine with --send. Without this a keeper report
                         printed a head it was not taken at, and a published
                         figure could not be re-derived by an auditor.

  A launch quoted in anything but Arc's gas token is decided in USDC only when
  its quote has a solid price (tools/keeper/lib/price.mjs). The three numbers
  that decide "solid" are policy, so each is a flag:
  --quote-min-depth USDC the deepest USDC pool's in-range depth must be at
                         least this many whole USDC (default ${PRICE_DEFAULTS.minDepthUsdc18 / 10n ** 18n})
  --quote-max-spread BPS three reads 10 blocks apart, and every pool over the
                         floor, must agree within this (default ${PRICE_DEFAULTS.maxSpreadBps})
  --quote-max-age SEC    the price must have moved within this (default ${PRICE_DEFAULTS.maxAgeSeconds})

  PORTAL #7 converts a launch's non-USDC quote into USDC for the treasury, the
  creator and the holders, and that crank is keeper-ONLY: nobody else can run it,
  and a queue that waits ${CONVERT_DEFAULTS.stuckAfterSeconds / 86400 * 7} days is paid out IN KIND instead.
  --keeper-address ADDR  the PUBLIC address of the key the Safe accepted on the
                         ArgusKeeperForwarder. NEVER a private key. Without it a
                         conversion is measured and reported but not planned:
                         the forwarder accepts only keys the Safe set, so there
                         is no account to simulate the send from.
  --convert-slippage BPS how far under the reference price a conversion's minOut
                         may sit, ON TOP of the pool fee and the quote's own sell
                         surcharge, which are arithmetic rather than tolerance
                         (default ${CONVERT_DEFAULTS.slippageBps})
  --convert-stuck-after SECONDS
                         report a conversion queue that has gone this long with
                         no successful conversion (default ${CONVERT_DEFAULTS.stuckAfterSeconds})
  --json                 one JSON document on stdout, nothing else
  --state FILE           where to keep the cache (default tools/keeper/state.json)
  -h, --help

Environment: ${RPC_ENV} (required).
Runbook: contracts-ark/KEEPER.md
`);
}

function parseArgs(argv) {
  const o = {
    send: false,
    rehearse: false,
    account: null,
    keyEnv: null,
    holders: false,
    json: false,
    maxIdleSeconds: 6 * 3600,
    gasBudgetMultiple: 100n,
    minPayoutMultiple: 2n,
    state: STATE_FILE,
    atBlock: null,
    priceOpts: {},
    // PORTAL #7. `keeperAddress` is a PUBLIC address and nothing else: the
    // conversion crank is sent by a key the Safe accepted on the forwarder, and
    // this tool never holds, reads or prints that key.
    keeperAddress: null,
    convertSlippageBps: CONVERT_DEFAULTS.slippageBps,
    convertStuckAfterSeconds: CONVERT_DEFAULTS.stuckAfterSeconds,
  };
  // A pricing flag with a value that is not a whole number is bad usage, not a
  // default: a floor or a tolerance that silently fell back is a policy nobody set.
  const whole = (flag, v) => {
    if (typeof v !== "string" || !/^\d+$/.test(v)) return {bad: `${flag} ${v ?? "(missing)"}`};
    return {v};
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // 🔴 AN ADDRESS THAT IS NOT AN ADDRESS IS BAD USAGE, NOT A DEFAULT. A typo
    // here would reach the forwarder's `isKeeper()` and come back false, and the
    // report would say the Safe has not accepted a key it has - a chain-state
    // sentence about a shell mistake.
    if (a === "--keeper-address") {
      const v = argv[++i];
      if (typeof v !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(v)) {
        return {bad: `--keeper-address ${v ?? "(missing)"}`};
      }
      o.keeperAddress = v.toLowerCase();
      continue;
    }
    if (a === "--convert-slippage" || a === "--convert-stuck-after") {
      const n = whole(a, argv[++i]);
      if (n.bad) return {bad: n.bad};
      if (a === "--convert-slippage") {
        // At 10,000 bps `minOut` is zero, which is precisely the number a stolen
        // key passes and the one this keeper never sends.
        if (Number(n.v) >= 10_000) return {bad: `--convert-slippage ${n.v}`};
        o.convertSlippageBps = Number(n.v);
      } else {
        o.convertStuckAfterSeconds = Number(n.v);
      }
      continue;
    }
    if (a === "--quote-min-depth" || a === "--quote-max-spread" || a === "--quote-max-age") {
      const n = whole(a, argv[++i]);
      if (n.bad) return {bad: n.bad};
      if (a === "--quote-min-depth") o.priceOpts.minDepthUsdc18 = BigInt(n.v) * 10n ** 18n;
      else if (a === "--quote-max-spread") o.priceOpts.maxSpreadBps = Number(n.v);
      else o.priceOpts.maxAgeSeconds = Number(n.v);
      continue;
    }
    if (a === "--send") o.send = true;
    else if (a === "--rehearse") o.rehearse = true;
    else if (a === "--account") o.account = argv[++i];
    else if (a === "--key") o.keyEnv = argv[++i];
    else if (a === "--holders") o.holders = true;
    else if (a === "--json") o.json = true;
    else if (a === "--state") o.state = argv[++i];
    else if (a === "--max-idle") o.maxIdleSeconds = Number(argv[++i]);
    else if (a === "--gas-budget") o.gasBudgetMultiple = BigInt(argv[++i]);
    else if (a === "--min-payout-multiple") o.minPayoutMultiple = BigInt(argv[++i]);
    else if (a === "--at-block") o.atBlock = argv[++i];
    else if (a === "-h" || a === "--help") return {help: true};
    else return {bad: a};
  }
  // 🔴 A REHEARSAL THAT COULD BROADCAST IS NOT A REHEARSAL. Refused here rather
  // than resolved in favour of either one: "--send --rehearse" is a sentence
  // with two meanings and an operator who typed it believes one of them.
  if (o.send && o.rehearse) {
    return {conflict: "--send and --rehearse are opposites; pass one or the other"};
  }
  // 🔴 A PINNED RUN MAY NOT BROADCAST, AND THIS IS A REFUSAL RATHER THAN A
  // WARNING. Every decision in a pinned run is made against state that is no
  // longer current: a locker's fees, a splitter's balance and the gas price all
  // moved after the pin. Sending on that is sending on a stale simulation, and
  // the failure would be a real transaction against a state that no longer
  // exists. `--rehearse --at-block` is legal and is the safe form of the same
  // question.
  if (o.send && o.atBlock !== null) {
    return {conflict: "--send and --at-block are opposites: a pinned run decides from state that is no longer current"};
  }
  return o;
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function saveJson(file, obj) {
  // Write-then-rename, so a keeper killed mid-write leaves the old state rather
  // than a truncated file that the next run silently treats as "no cache".
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  fs.renameSync(tmp, file);
}

/**
 * When this locker was last harvested.
 *
 * BOUNDED, AND IT SAYS SO WHEN IT CANNOT TELL. Arc caps `eth_getLogs` at 10,000
 * blocks and a locker may not have been cranked for months, so an unbounded
 * search is hundreds of pages. This looks back a fixed window and returns null
 * outside it, and null DISABLES the staleness branch of the trigger rather than
 * defaulting it to "very stale" - a default there would crank every locker on
 * every cold start, which is the trigger firing on the instrument's blind spot
 * instead of on the chain.
 */

export async function runKeeper({argv = process.argv.slice(2), observer = null, initialState, launchFilter, targetLaunch, actionFilter} = {}) {
  const opts = parseArgs(argv);
  if (observer && (opts.send || opts.rehearse)) throw new Error("Observed runs are read-only");
  // Internal queue revalidation may omit unrelated reports, never the selected
  // action's own eligibility/pricing/simulation. The ordinary full run is intact.
  if (actionFilter && (!observer || !targetLaunch || opts.atBlock == null || !SENDABLE.has(actionFilter))) {
    throw new Error("Action filtering requires a pinned, targeted read-only observer and a sendable action");
  }
  const wants = action => !actionFilter || actionFilter === action;
  if (opts.help) return usage(), 0;
  if (opts.bad) {
    console.error(`unknown option: ${opts.bad}`);
    usage();
    return 2;
  }
  if (opts.conflict) {
    console.error(opts.conflict);
    usage();
    return 2;
  }

  selfTest();

  const url = process.env[RPC_ENV];
  if (!url) {
    console.error(`${RPC_ENV} is not set. See contracts-ark/.env.example.`);
    return 2;
  }
  let rpc;
  try {
    rpc = new Rpc(url, Object.assign({log: (m) => console.error("[rpc] " + m)}, opts.atBlock === null ? {} : {blockTag: opts.atBlock, cacheReads: true}));
  } catch (e) {
    console.error(e.message);
    return 2;
  }

  // BAD USAGE, NOT A CRASH. `--send` with no key is exit 2 like every other
  // usage error, and it prints the sentence rather than a stack trace - an
  // operator reading this at 3am needs to know which flag to add, not which
  // line of send.mjs threw.
  let arm;
  try {
    arm = armed(opts);
  } catch (e) {
    console.error(e.message);
    return 2;
  }

  const seed = loadJson(SEED_FILE, null);
  if (!seed) {
    console.error(`could not read the seed file at ${SEED_FILE}`);
    return 1;
  }
  const state = initialState ?? loadJson(opts.state, {});

  const head = await rpc.blockNumber();
  // A pinned run must be able to say how far behind the chain it is reading;
  // an unpinned one asks nothing extra.
  const chainHead = rpc.pinned ? await rpc.headBlockNumber() : head;
  // A pin ahead of the chain is a typo, and it must fail HERE with the two
  // numbers rather than five retries deep inside a call: the endpoint answers
  // `-32001 block not found`, which is not an execution answer, so the
  // transport correctly retries it and then throws something that reads like an
  // outage. Measured on `rpc.arc-scan.org` before this line existed.
  if (rpc.pinned && head > chainHead) {
    console.error(`--at-block ${head} is ahead of the chain head ${chainHead}`);
    return 2;
  }
  const block = await rpc.block(head);
  const gasPriceWei = await rpc.gasPrice();
  const now = Number(block.timestamp);

  const problems = [];
  const out = {
    chainId: seed.chainId,
    head: head.toString(),
    headTime: new Date(now * 1000).toISOString(),
    // `readAt` is the block every state read in this run was taken at, and
    // `pinned` says whether that is a pin or the head as it was at startup. A
    // report that names one number and reads at another is how `51 planned
    // rows` became a figure nobody could re-derive.
    readAt: head.toString(),
    pinned: rpc.pinned,
    chainHead: chainHead.toString(),
    blocksBehindHead: (chainHead - head).toString(),
    endpoint: rpc.safeUrl,
    // How many endpoints `ARC_RPC_URL` resolved to, which is what decides whether
    // the variable's NAME is still a usable thing to print in a `cast` line. It
    // is not, once it holds a list. See the REHEARSAL line in {printReport}.
    endpointCount: rpc.endpoints.length,
    rpcMinIntervalMs: rpc.minIntervalMs,
    gasPriceWei: gasPriceWei.toString(),
    gasPriceGwei: gwei(gasPriceWei),
    blockGasLimit: block.gasLimit.toString(),
    armed: arm.armed,
    seed: {deployers: seed.deployers, pads: seed.pads},
    discoveredPads: {},
    pads: [],
    launches: [],
    actions: [],
    problems,
  };

  // 🔴 A THROW FROM DISCOVERY IS A PROBLEM, NOT A CRASH AND NOT A SILENCE. The
  // RPC layer now RAISES when it could not measure rather than answering
  // `{ok:false}`, so these try/catch blocks are what turn "the endpoint gave up
  // on this launch" into a line in the report and a non-zero exit, instead of
  // either a stack trace that loses the launches already measured or a green run
  // that measured nothing.
  const ctx = {
    gasPriceWei,
    maxIdleSeconds: opts.maxIdleSeconds,
    gasBudgetMultiple: opts.gasBudgetMultiple,
    minPayoutMultiple: opts.minPayoutMultiple,
    // PORTAL #7: who may convert, how far under the reference price a conversion
    // may settle, and the block timestamp every window and deadline is measured
    // against - one number for the whole run, like every other state read.
    keeperAddress: opts.keeperAddress,
    convertSlippageBps: opts.convertSlippageBps,
    now,
  };
  // Per run: one price per non-gas quote and one venue read per Portal.
  const priceCache = new Map();
  out.pricePolicy = {...PRICE_DEFAULTS, ...opts.priceOpts};
  out.convertPolicy = {
    slippageBps: opts.convertSlippageBps,
    stuckAfterSeconds: opts.convertStuckAfterSeconds,
    keeperAddress: opts.keeperAddress,
  };
  // Portal #7 conversions are planned per ROUTE, after every launch has been
  // read, because the launches on one route share one window's budget. Gathered
  // here; planned below the loop.
  const convertCandidates = [];

  // Four-launch pages preserve the existing four-reader concurrency while
  // streaming observers evaluate one authenticated page at a time. Callback
  // failures propagate; a failed database write must never advance discovery.
  const evaluatePage = async pad => {
    if (!pad.ok) return;
    for (const L of pad.launches) await evaluateLaunch(pad, L);
  };
  const evaluateLaunch = async (pad, L) => {
      const actionStart = out.actions.length;
      if (launchFilter && L.token?.toLowerCase() !== launchFilter.toLowerCase()) return;
      if (!L.ok) {
        problems.push(`launch ${L.index} on pad ${pad.pad}: ${L.why}`);
        return;
      }
      const row = {
        pad: pad.pad,
        kind: L.kind,
        token: L.token,
        symbol: L.symbol,
        locker: L.locker,
        tracker: L.tracker ?? L.tokenTracker ?? null,
        rewardMode: L.rewardMode ?? null,
      };
      // Hooked-line fields. `undefined` on the other two lines, which is the
      // honest shape: they have no splitter, no hook and no transfer tax, and a
      // zero would read as "a hook at address(0)" and "a tax of nothing".
      if (L.splitter !== undefined) row.splitter = L.splitter;
      // WHO THE SPLITTER WILL ACTUALLY FUND, beside who the token names. They
      // are two different contracts' fields and only one of them pays; see
      // `readSplitterTracker`. Surfaced on the row so an operator can see the
      // agreement, not only be told when it breaks.
      if (L.splitterTracker !== undefined) row.splitterTracker = L.splitterTracker;
      if (L.hook !== undefined) row.hook = L.hook;
      if (L.buyTaxBps !== undefined) row.buyTaxBps = L.buyTaxBps;
      if (L.sellTaxBps !== undefined) row.sellTaxBps = L.sellTaxBps;
      // THE BOND MILESTONE, ON THE ONLY LINE THAT HAS ONE. Three states and not
      // two: `true`, `false`, and `null` for a hook whose range was never bound
      // - which is not "has not bonded", it is "has not been asked". See
      // `readHookBond`. `undefined` on every other line, because they have no
      // milestone at all, and that is a third fact again.
      if (L.hookBonded !== undefined) row.hookBonded = L.hookBonded;
      if (L.hookBondBound !== undefined) row.hookBondBound = L.hookBondBound;
      // PORTAL #6 ONLY: the quote this launch trades against. `undefined` on
      // every other shape, whose quote is `0x3600` by construction.
      if (L.quoteAsset !== undefined) {
        row.quoteAsset = L.quoteAsset;
        row.quoteSymbol = L.quoteSymbol ?? null;
        row.quoteDecimals = L.quoteDecimals ?? null;
      }

      if (L.locker && wants("collect")) {
        let lc;
        try {
          lc = await collectionHistory(rpc, L.locker, head, state, {checkpoint:observer?.checkpoint, useCache:!!observer && rpc.pinned});
        } catch (e) {
          problems.push(`${L.symbol ?? L.token}: could not read the collect history: ${e.message}`);
          lc = {block: null, known: false};
        }
        L.secondsSinceLastCollect = lc.known && lc.block !== null
          ? Math.max(0, Number(head - lc.block) * 0.506) | 0
          : null;
        L.collectLogs = lc.logs ?? [];
        row.lastCollectBlock = lc.block ? lc.block.toString() : null;
        row.secondsSinceLastCollect = L.secondsSinceLastCollect;
      }

      // 🔴 BEFORE COLLECTION: DOES THE CREATOR SHARE ARRIVE AT ALL?
      // `inspectCreatorRoute` is the instrument for the IN_KIND stranding trap -
      // a locker whose creator is an IN_KIND reward tracker parks the creator's
      // half of every harvest where nothing can ever claim it. It is a
      // deployment constraint on frozen contracts, so all a keeper can do is
      // refuse to be the thing that springs it, loudly.
      let route = null;
      if (wants("collect") || wants("creator-claim")) try {
        route = await inspectCreatorRoute(rpc, L);
        if (!route.ok) problems.push(`${L.symbol ?? L.token} creator route: ${route.why}`);
        if (route.route && route.route !== "eoa") out.actions.push(route);
        row.creatorRoute = route.route;
        row.creator = route.creator ?? null;
      } catch (e) {
        problems.push(`${L.symbol ?? L.token} creator route COULD NOT BE MEASURED: ${e.message}`);
      }

      // 🔴 A QUOTE THAT IS NOT THE GAS TOKEN IS PRICED HERE, BEFORE ANY VALUE
      // QUESTION, AND ONCE PER QUOTE PER RUN. `lib/price.mjs` returns a price
      // that passed every test or a refusal with its reason; both ride on the
      // collect and claim rows, and a refusal keeps the old "crank it by hand".
      // A THROW is the endpoint, not the chain: it is a problem (exit 1), and the
      // row is still planned, as refused, with that reason on it.
      let pricing = {quotePrice: null, tokenPrice: null};
      const lq = quoteOf(L);
      if (lq.ok && !lq.isGasToken) {
        const who = L.symbol ?? L.token;
        let at;
        try {
          at = rpc.pinned ? head : await rpc.headBlockNumber();
          pricing.quotePrice = await quotePriceFor(rpc, L, {at, cache: priceCache, opts: opts.priceOpts});
        } catch (e) {
          problems.push(`${who}: the ${lq.symbol} price in USDC COULD NOT BE READ: ${e.message}`);
          pricing.quotePrice = {ok: false, stage: "read", why: `the price could not be read (${e.message})`};
        }
        if (at !== undefined) {
          try {
            pricing.tokenPrice = await priceLaunchToken(rpc, L, {at, venue: await venueFor(rpc, L.pad, priceCache)});
          } catch (e) {
            problems.push(`${who}: the launch token's price in ${lq.symbol} COULD NOT BE READ: ${e.message}`);
            pricing.tokenPrice = {ok: false, why: `could not be read (${e.message})`};
          }
        }
        row.quotePrice = priceOnRow(pricing.quotePrice);
      }

      if (wants("collect")) try {
        const c = await planCollect(rpc, L, {...ctx, creatorRoute: route, ...pricing});
        if (!c.ok) problems.push(`${L.symbol ?? L.token} collect: ${c.why}`);
        out.actions.push(c);
      } catch (e) {
        problems.push(`${L.symbol ?? L.token} collect COULD NOT BE MEASURED: ${e.message}`);
        out.actions.push({action: "collect", symbol: L.symbol, locker: L.locker, ok: false, why: e.message});
      }

      if (wants("syncDeposit")) try {
        const s = await planSync(rpc, L, {...ctx, ...pricing});
        if (!s.ok) problems.push(`${L.symbol ?? L.token} syncDeposit: ${s.why}`);
        out.actions.push(s);
      } catch (e) {
        problems.push(`${L.symbol ?? L.token} syncDeposit COULD NOT BE MEASURED: ${e.message}`);
      }

      // 🔴 THE SECOND HALF OF A HOOKED HARVEST. On the hooked line `collect()`
      // only moves fees from the position to the SPLITTER; nothing is split,
      // burned, paid or re-added as liquidity until `splitter.distribute()`
      // runs. Cranking the first stage and not the second delivers a report that
      // says the harvest succeeded and leaves the money one hop short of
      // everybody it is owed to. `planSplitterDistribute` returns an ordinary
      // `act: false` row on the two lines that have no splitter, so this is one
      // call for every launch rather than a branch here on the kind.
      if (wants("splitter-distribute")) try {
        const sp = await planSplitterDistribute(rpc, L, {...ctx, ...pricing});
        if (!sp.ok) problems.push(`${L.symbol ?? L.token} splitter distribute: ${sp.why}`);
        // Only a line that HAS the stage gets a row, plus any row that is a
        // problem. A hold reading "this line has no splitter" on every v3 launch
        // is noise that buries the one row which means something.
        if (L.splitter !== undefined || !sp.ok) out.actions.push(sp);
      } catch (e) {
        problems.push(`${L.symbol ?? L.token} splitter distribute COULD NOT BE MEASURED: ${e.message}`);
        out.actions.push({action: "splitter-distribute", symbol: L.symbol, splitter: L.splitter ?? null, ok: false, why: e.message});
      }

      // 🔴 A REPORT, NOT A CRANK, AND PORTAL #6 ONLY. The creator's share is
      // CREDITED to `claimableQuote6` by the splitter and reaches the creator
      // only through `claim(address)`. THE KEEPER DOES NOT MAKE THAT CALL:
      // creators claim their own, from the site. The row exists so an operator
      // can see a share waiting and tell them. It is inert on every earlier
      // Portal and gets no row there.
      if (wants("creator-claim")) try {
        const cl = await planCreatorClaim(rpc, L, {...ctx, creatorRoute: route, ...pricing});
        if (!cl.ok) problems.push(`${L.symbol ?? L.token} creator claim: ${cl.why}`);
        if (L.quoteAsset !== undefined || !cl.ok) out.actions.push(cl);
      } catch (e) {
        problems.push(`${L.symbol ?? L.token} creator claim COULD NOT BE MEASURED: ${e.message}`);
        out.actions.push({action: "creator-claim", symbol: L.symbol, splitter: L.splitter ?? null, ok: false, why: e.message});
      }

      // 🔴 PORTAL #7: WHAT THIS LAUNCH PAYS OUT, AND WHETHER ITS QUEUE IS MOVING.
      // The conversion itself is not planned here - it is planned per route,
      // below, out of one shared budget - but the WATCH is per launch and it is
      // the one thing in this report that is not about latency: a queue that
      // reaches its deadline is paid out in kind, and the holders' share of it
      // goes into liquidity where no holder ever receives it.
      if (L.portalRevision === 7 && wants("convert")) {
        row.portalRevision = 7;
        row.converts = L.converts ?? null;
        row.payoutAsset = L.payoutAsset ?? null;
        row.payoutSource = L.payoutSource ?? null;
        if (L.converts === true && L.conversion) {
          convertCandidates.push({launch: L, quotePrice: pricing.quotePrice, tokenPrice: pricing.tokenPrice});
          const watch = watchConversion(L, {
            now,
            stuckAfterSeconds: opts.convertStuckAfterSeconds,
            quotePrice: pricing.quotePrice,
          });
          row.conversion = {
            forwarder: L.conversion.keeper,
            // The route, the tier cap and the window are BUDGET-SHAPED reads:
            // each can be missing while the queue and the clock are not, which
            // is the split `readConversion` exists to keep. A launch that
            // cannot be sized is still counted, still aged and still flagged.
            pool: L.conversion.route?.pool ?? null,
            venue: L.conversion.route?.venue ?? null,
            queued: L.conversion.queue.total,
            parkedUsdc6: L.conversion.parkedUsdc6 ?? null,
            budgetUnreadable: L.conversion.budgetUnreadable ?? null,
          };
          row.conversionWatch = watch;
          if (watch.stuck) problems.push(watch.why);
        }
      }

      if (opts.holders && wants("distribute")) {
       try {
        const d = await planDistribute(rpc, L, {...ctx, ...pricing}, (tracker, launch) =>
          holderReader(rpc, tracker, launch, head, state, {bounded:!!observer, checkpoint:observer?.checkpoint})
        );
        if (!d.ok) problems.push(`${L.symbol ?? L.token} distribute: ${d.why}`);
        if (d.skip?.length) {
          const {state: ledger, escalate} = updateSkipLedger(state.skipLedger, {
            tracker: d.tracker,
            skips: d.skip,
            now,
          });
          state.skipLedger = ledger;
          for (const e of escalate) {
            problems.push(
              `HOLDER NOT PAID FOR ${Math.floor(e.forSeconds / 86400)} DAYS: ${e.address} on tracker ` +
                `${e.tracker} - ${e.why}. They can still call withdraw() themselves; the keeper has ` +
                `declined ${e.times} times.`
            );
          }
        }
        out.actions.push(d);
       } catch (e) {
        problems.push(`${L.symbol ?? L.token} distribute COULD NOT BE MEASURED: ${e.message}`);
       }
      } else {
        row.holdersNotScanned = true;
      }

      out.launches.push(row);
      if (observer) await observer.launch({launch:{...L,pad:pad.pad}, row, actions:out.actions.slice(actionStart), head, block, out});
  };

  let disc;
  try {
    if (targetLaunch) {
      if (!observer || !rpc.pinned) throw new Error("Targeted runs require a pinned read-only observer");
      if (Number(await rpc.send("eth_chainId", [])) !== seed.chainId) throw new Error("Target chain mismatch");
      disc = await discoverTarget(rpc, seed, targetLaunch, {feePlanning:true});
    } else disc = await discover(rpc, seed, state, observer ? {onPad:evaluatePage, pageSize:4, feePlanning:rpc.pinned} : {});
  } catch (e) {
    if (observer) throw new Error("Discovery unavailable; no completion cursor advanced", {cause:e});
    console.error(`discovery could not complete: ${e.message}`);
    // 🔴 WHICH ENDPOINTS, NOT JUST THAT IT FAILED. Twenty-eight consecutive
    // degraded passes went unnoticed because the abort line named one error and
    // nothing about the transport underneath it. With a list configured, "it
    // could not read the chain" and "one host of three is rate-limiting" look
    // identical without this.
    console.error(`  rpc: ${rpc.endpointReport()} | rotations=${rpc.rotations} calls=${rpc.calls} rateLimited=${rpc.rateLimited}`);
    return 1;
  }
  for (const p of disc.problems) problems.push(p);
  // 🔴 REMEMBER BOTH, OR NEITHER. Advancing the high-water mark without
  // persisting the pads is what made the deployer walk amnesiac: the next run
  // started past the nonce that found the pad, found nothing, and reported a
  // clean board. The two writes belong together and are kept adjacent for that
  // reason - `discover()` returns the pad set precisely so this line exists.
  state.deployerHighWater = state.deployerHighWater ?? {};
  for (const w of disc.walks) state.deployerHighWater[w.deployer.toLowerCase()] = w.nextNonce ?? w.nonce;
  state.discoveredPads = disc.discoveredPads;
  out.discoveredPads = disc.discoveredPads;
  // Pads that do not exist yet. Printed, never verified, never a problem - see
  // `awaitingOf` in lib/discover.mjs for why an undeployed contract must not be
  // able to pin this tool's exit code to 1.
  out.awaiting = disc.awaiting ?? [];

  out.pads = disc.pads.map((p) => ({
    address: p.address,
    kind: p.kind,
    brand: p.brand,
    feeBps: p.feeBps,
    source: p.source,
    why: p.why,
  }));

  if (observer) await observer.discovery({disc, state, head, block, out});

  if (!observer || targetLaunch) {
    for (const pad of disc.padLaunches) await evaluatePage(pad);
  }

  // ------------------------------------------------ PORTAL #7 conversions --
  // 🔴 ONE BUDGET PER ROUTE, NOT ONE PER LAUNCH. Every converting launch paired
  // against the same quote sells into the SAME pool through the same forwarder,
  // and the route's ceiling exists to bound how far one hour of conversions can
  // move that pool's price. Planned per launch, N launches would each spend the
  // whole ceiling and move it N times as far, so the route is the unit: the
  // budget is read once, the launches are ordered by how close each is to having
  // its queue paid out in kind, and each is offered only what is left.
  out.convertRoutes = [];
  for (const g of groupConvertRoutes(convertCandidates)) {
    out.convertRoutes.push({key: g.key, forwarder: g.forwarder, quote: g.quote, pool: g.pool, launches: g.members.length});
    let rows;
    try {
      rows = await planRouteConversions(rpc, g, ctx);
    } catch (e) {
      problems.push(
        `the conversion route ${g.quote} -> USDC on pool ${g.pool} (forwarder ${g.forwarder}, ${g.members.length} ` +
          `launch(es)) COULD NOT BE PLANNED: ${e.message}`
      );
      continue;
    }
    for (const r of rows) {
      if (!r.ok) problems.push(`${r.symbol ?? r.token} convert: ${r.why}`);
      out.actions.push(r);
    }
  }

  // ------------------------------------------------------------- broadcast --
  // 🔴 THE SENDABLE SET IS THE PERMISSION; `act` ONLY RANKS WHAT IS IN IT.
  // A row is broadcast because its action is one this keeper sends AND because
  // it is worth doing, in that order. `creator-claim` is a report and is not in
  // {SENDABLE}, so it is not work this run will do and never counts toward
  // `wouldSend`, whatever is parked for the creator.
  if (observer) await observer.routes({actions:out.actions.filter(a=>a.action === "convert"), head, block, out});
  const toSend = out.actions.filter((a) => a.ok && a.act && SENDABLE.has(a.action));
  out.wouldSend = toSend.length;
  out.rehearsal = opts.rehearse;
  if (arm.armed || opts.rehearse) {
    // F-15: THE CACHE IS WRITTEN BEFORE ANYTHING IS BROADCAST, AS WELL AS AFTER.
    // Everything learned this run - the discovered pads, the collect blocks, the
    // holder candidates - is already known and is worth keeping even if the
    // endpoint dies halfway through the sends. Writing only at the end meant a
    // transport death inside the loop threw away a cold walk AND the record of
    // what had already gone out.
    saveJson(opts.state, state);
    await broadcast({
      actions: toSend,
      rpc,
      // 🔴 THE ACTIVE ENDPOINT, NEVER THE RAW VARIABLE. `ARC_RPC_URL` may hold a
      // LIST since the transport gained failover, and `cast send --rpc-url` takes
      // exactly ONE url. Handed a list `cast` does not refuse it: it resolves the
      // separators into the path and every broadcast dies with `HTTP error 404`,
      // measured against warp on 2026-09-15. This line read `url` - the raw
      // `process.env` string - so the endpoint fix that was merged to stop the
      // keeper reading through one host would have stopped it WRITING through any.
      // `rpc.url` is the endpoint the run's reads and simulations actually went
      // to, which is the only one a send may be re-simulated against.
      url: rpc.url,
      rpcEnvName: RPC_ENV,
      // Shown, not sent. One endpoint and the variable NAME is the safe form,
      // because a keyed endpoint carries its credential in its path. A list makes
      // that name a command that cannot run, so print the redacted active URL
      // instead: visibly redacted beats quietly wrong.
      rpcUrlShown: rpc.endpoints.length > 1 ? rpc.safeUrl : undefined,
      // No signer exists in a rehearsal and none is invented: `armed()` returns
      // no flags without --send, and the empty pair is what a `cast` line would
      // be missing rather than a stand-in for one.
      flags: arm.flags ?? {real: [], shown: ["<signer>"]},
      quiet: opts.json,
      problems,
      rehearse: opts.rehearse,
    });
  }

  out.rpcCalls = rpc.calls;
  out.rpcCacheHits = rpc.cacheHits;
  out.rpcRateLimited = rpc.rateLimited;
  out.rpcTransportFailures = rpc.transportFailures;
  if (observer) await observer.complete({state, out});
  else saveJson(opts.state, state);

  if (observer) return problems.length > 0 ? 1 : 0;
  if (opts.json) {
    process.stdout.write(
      JSON.stringify(out, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n"
    );
  } else {
    printReport(out);
  }
  return problems.length > 0 ? 1 : 0;
}

/** Holder reading, wired to the cache. Separated so `planDistribute` stays pure of IO policy. */
async function holderReader(rpc, tracker, launch, head, state, options = {}) {
  const history = await holderHistory(rpc, launch.token, head, state, options);
  if (!history.ok) return history;
  const owed = await readOwed(
    {call: rpc.call.bind(rpc)},
    {
      kind: launch.kind,
      tracker,
      rewardMode: launch.rewardMode,
      payoutDecimals: launch.payoutDecimals,
      quoteAsset: launch.quoteAsset,
      quoteDecimals: launch.quoteDecimals,
    },
    history.candidates
  );
  return {ok: true, ...owed};
}

// ----------------------------------------------------------------- report --

function printReport(o) {
  const line = (s = "") => console.log(s);
  line();
  line(`Arc keeper - chain ${o.chainId} - block ${o.head} (${o.headTime})`);
  // 🔴 SAY WHICH KIND OF NUMBER THAT BLOCK IS. Unpinned, it is the head as it
  // was when the run STARTED, and the chain moved under the ~1,100 calls that
  // followed - so the report is not a snapshot of it. Pinned, every state read
  // is at that height and the report can be re-derived by anyone. A header that
  // prints the same line for both is how `planned crank rows: 51` became a
  // figure an auditor could not check.
  line(
    o.pinned
      ? `  READ AT ${o.readAt}, PINNED - every eth_call in this run is at that block (chain head ${o.chainHead}, ${o.blocksBehindHead} behind)\n` +
        `  the GAS PRICE below is NOT pinned: eth_gasPrice takes no block, so it is live and two pinned\n` +
        `  runs at the same height can price the same rows differently. Measured: 20.00 and 21.50 gwei.`
      : `  read at the head as it was at startup; the chain moved during this run, so this is not a snapshot of block ${o.head}`
  );
  line(`  endpoint ${o.endpoint}   gas ${o.gasPriceGwei} gwei   block limit ${o.blockGasLimit}`);
  line(`  ${o.armed ? "ARMED - transactions WILL be broadcast" : "DRY RUN - nothing will be sent"}`);
  line();
  line(`  seed: ${o.seed.deployers.length} deployer(s), ${o.seed.pads.length} cached pad(s)`);
  for (const w of o.awaiting ?? []) {
    line(`  AWAITING DEPLOY - verified against nothing, cranked never: ${w.name ?? "(unnamed)"} ${w.address ?? ""}`);
    if (w.why) line(`    ${w.why}`);
  }
  line(`  found: ${o.pads.length} pad(s)`);
  for (const p of o.pads) {
    line(`    ${p.address}  ${p.kind}  ${p.brand} feeBps=${p.feeBps}  [${p.source}]`);
  }
  // The pads this keeper found itself and has REMEMBERED across runs. Before the
  // fix there was no such set: a pad found by the deployer walk was reported once
  // and then silently forgotten, because the high-water mark advanced past it.
  const remembered = Object.keys(o.discoveredPads ?? {});
  if (remembered.length) {
    line(`  remembered from earlier runs (NOT in pads.json): ${remembered.length}`);
    for (const k of remembered) {
      const d = o.discoveredPads[k];
      line(`    ${d.address}  ${d.kind}  ${d.brand}  first seen by ${d.firstSeenBy ?? d.source}`);
    }
  }
  line();
  line(`  launches: ${o.launches.length}`);
  for (const L of o.launches) {
    line(`    ${L.symbol ?? "?"}  ${L.token}  (${L.kind}, pad ${L.pad.slice(0, 10)}…)`);
    line(`      locker  ${L.locker ?? "none"}`);
    line(
      `      tracker ${L.tracker ?? "none - this launch pays no holder rewards"}` +
        (L.rewardMode !== null && L.rewardMode !== undefined ? `  mode=${L.rewardMode}` : "")
    );
    // The hooked line only. Printed because `collect()` on this line delivers
    // nothing on its own - the splitter is where every payout actually happens -
    // and because the two tax legs are separate numbers that a single "tax"
    // figure would misreport.
    if (L.splitter !== undefined) {
      line(`      splitter ${L.splitter ?? "none - NOTHING this launch earns can be split or paid"}`);
      if (L.splitterTracker !== undefined && L.splitterTracker !== L.tracker) {
        line(
          `      🔴 the splitter will fund ${L.splitterTracker ?? "address(0)"}, NOT the tracker above. ` +
            `Two halves of one launch disagreeing about who its holders are paid through.`
        );
      }
    }
    if (L.buyTaxBps !== undefined || L.sellTaxBps !== undefined) {
      line(`      tax     buy ${L.buyTaxBps ?? "?"} bps / sell ${L.sellTaxBps ?? "?"} bps   hook ${L.hook ?? "none"}`);
    }
    if (L.quoteAsset !== undefined) {
      line(`      quote   ${L.quoteSymbol ?? "?"} ${L.quoteAsset ?? "none"}  ${L.quoteDecimals ?? "UNKNOWN"} decimals`);
    }
    // PORTAL #7. The quote above is what the POOL is paired against; this line
    // is what the treasury, the creator and the holders are actually paid in,
    // and on a converting launch they are not the same asset.
    if (L.portalRevision === 7) {
      line(
        `      portal  #7 - ${
          L.converts === true
            ? `pays in USDC, converting ${L.quoteSymbol ?? "the quote"} through the keeper-only crank`
            : "pays in kind (its quote is USDC or keep-listed)"
        }`
      );
      const w = L.conversionWatch;
      if (w && w.watched) {
        line(`      convert ${w.why}`);
        const parked = L.conversion?.parkedUsdc6 ?? {};
        if ((parked.treasury ?? 0n) > 0n || (parked.tracker ?? 0n) > 0n) {
          line(
            `      parked  USDC that was pushed and did not land: treasury ` +
              `${usdc(toNative18(parked.treasury ?? 0n, 6))}, tracker ${usdc(toNative18(parked.tracker ?? 0n, 6))}. ` +
              `Anyone's claim(account) delivers it.`
          );
        }
      }
    }
    if (L.secondsSinceLastCollect !== undefined && L.secondsSinceLastCollect !== null) {
      line(`      last collect ${(L.secondsSinceLastCollect / 3600).toFixed(1)} h ago (block ${L.lastCollectBlock})`);
    } else if (L.locker) {
      line(`      last collect UNKNOWN inside the search window`);
    }
  }
  line();
  line("  actions:");
  for (const a of o.actions) {
    // A step withheld because its quote has no accepted price is not an
    // ordinary hold, and it is tagged so it cannot be read as one. The plan
    // says so on the row (`priceRefused`), on every step of a non-gas launch:
    // collect, splitter, syncDeposit, holder payouts and creator claim. A row
    // whose quote WAS priced is decided like a USDC row, and a row with nothing
    // to do never reached the price question, so neither is tagged. Before this
    // field a NothingToClaim row on a non-USDC launch printed as REFUSED.
    const refused = a.priceRefused === true;
    // A `read-only` row is not a hold. Nothing is withheld on it and no
    // threshold is being waited on: it is money this keeper will never move,
    // printed so an operator can see it is waiting. `hold` would read as "the
    // keeper is still thinking about it", which is the sentence the ruling on
    // creator shares removes.
    //
    // 🔴 AND `read-only` OUTRANKS `REFUSED`, WHICH IS WHY THE ORDER CHANGED.
    // REFUSED means "withheld for want of a price", i.e. the keeper WOULD act
    // once it had one. On a creator-claim row that is false in the exact
    // direction this ruling is about: no price, and no amount, ever makes this
    // keeper claim a creator's share. The row still carries `priceRefused` for
    // anyone reading the JSON, so no information is lost by not tagging it.
    const tag = !a.ok ? "UNREADABLE" : a.act ? "CRANK     " : a.reportOnly ? "read-only " : refused ? "REFUSED   " : "hold      ";
    // The unit every QUOTE figure on this row is printed in: `0x3600` at six on
    // every Portal before #6, which prints exactly what it always printed. Gas
    // figures stay USDC whatever the quote, because gas is paid in USDC.
    const q = quoteOf(a);
    const qdp = q.ok ? q.decimals : 6;
    const qsym = q.ok ? q.symbol : "(quote of UNKNOWN scale)";
    const where =
      a.action === "collect"
        ? a.locker
        : a.action === "convert"
          ? a.forwarder
          : a.action === "splitter-distribute" || a.action === "creator-claim"
            ? a.splitter
            : a.tracker;
    line(`    ${tag} ${a.action.padEnd(13)} ${a.symbol ?? "?"} ${where ?? ""}`);
    // 🔴 TWO ACTIONS CARRY A `quoteNative18` AND THEY DO NOT MEAN THE SAME
    // THING, so they must not print the same sentence. `collect()` returns the
    // POOL's `(amount0, amount1)` and BURNS the token leg. The splitter's
    // `distribute()` returns named legs, `(quoteUsdc6, tokenAmount18)`, and
    // ALLOCATES the token leg across burn, dividend and liquidity - it does not
    // burn it. Printing the collect sentence over a splitter row said
    // "undefined token units, which collect() BURNS" about a figure the row
    // does not carry and a fate the tokens do not meet: a false statement about
    // chain state, on the exact row this stage was added to make honest.
    if (a.action === "splitter-distribute" && a.quoteNative18 !== undefined) {
      line(
        `               splits ${usdc(a.quoteNative18, qdp)} ${qsym}` +
          ` + ${a.tokenAmount18} token units across treasury / creator / burn / dividend / liquidity` +
          (a.tokenValueUsdc18 !== undefined ? "" : ` (the token leg is unpriced here)`)
      );
      if (a.pendingPrincipalQuote6 || a.pendingPrincipalToken18) {
        line(
          `               parked principal ${usdc(toNative18(a.pendingPrincipalQuote6 ?? 0n, qdp), qdp)} ${qsym}` +
            ` + ${a.pendingPrincipalToken18 ?? 0n} token units, from a liquidity add that failed earlier`
        );
      }
    } else if (a.action === "creator-claim" && a.quoteNative18 !== undefined) {
      // Not the collect sentence, and not a crank either: this says what is
      // SITTING in the splitter for one account. The keeper will not move it,
      // so the line names who will.
      line(
        `               parked ${usdc(a.quoteNative18, qdp)} ${qsym} + ${a.tokenAmount18} token units` +
          ` for the creator ${a.creator}, who claims it themselves from the site`
      );
    } else if (a.quoteNative18 !== undefined && a.quoteIsGasToken === false) {
      // A non-gas-quote harvest. On the hooked line the token leg is forwarded
      // to the splitter, not burned, so the USDC-line sentence does not apply.
      line(`               harvest ${usdc(a.quoteNative18, qdp)} ${qsym} + ${a.tokenRaw18} token units`);
    } else if (a.quoteNative18 !== undefined) {
      line(
        `               harvest ${usdc(a.quoteNative18, qdp)} ${qsym}` +
          ` + ${a.tokenRaw18} token units, which collect() BURNS (unpriced here)`
      );
    }
    // THE PRICE AND THE TWO-HOP VALUE, on any row that carries them. The quote
    // leg is what decides; the token leg is shown and is not in the trigger.
    if (a.quotePrice) {
      const p = a.quotePrice;
      line(p.ok ? `               price  ${p.why}` : `               price  REFUSED (${p.stage ?? "?"}): ${p.why}`);
      if (a.quoteValueUsdc18 !== undefined) {
        // 🔴 A READ-ONLY ROW HAS NO TRIGGER AND MUST NOT PRINT ONE. Nothing in
        // this keeper acts on a creator-claim figure, so calling it "the
        // trigger" would tell an operator a crank is waiting on the number.
        line(
          a.reportOnly
            ? `               value  quote leg ${usdc(a.quoteValueUsdc18)} USDC  <- waiting for the creator`
            : `               value  quote leg ${usdc(a.quoteValueUsdc18)} USDC  <- the trigger`
        );
      }
      if (a.tokenValueUsdc18 !== undefined) {
        line(
          `               value  token leg ${usdc(a.tokenValueQuote18, qdp)} ${qsym} = ${usdc(a.tokenValueUsdc18)} USDC ` +
            `(two hops: its own pool, then ${qsym}/USDC; not in the trigger)`
        );
        line(`               value  total ${usdc(a.totalValueUsdc18)} USDC`);
      } else if (a.tokenUnpriced) {
        line(`               value  token leg unpriced: ${a.tokenUnpriced}`);
      }
      // A holder payout on a priced non-gas launch: what the batch pays, in the
      // quote and in USDC, and what its first batch costs.
      if (p.ok && a.action === "distribute" && Array.isArray(a.pay)) {
        const inQ = a.pay.reduce((s, h) => s + BigInt(h.owedQuote18 ?? 0n), 0n);
        const inU = a.pay.reduce((s, h) => s + BigInt(h.owedNative18 ?? 0n), 0n);
        line(
          `               value  pays ${a.pay.length} holder(s) ${usdc(inQ, qdp)} ${qsym} = ${usdc(inU)} USDC; ` +
            `skips ${a.skip?.length ?? 0} under ${usdc(a.costPerHolder ?? 0n)} USDC a payout`
        );
        if (a.firstBatchGas) line(`               gas first batch ${a.firstBatchGas}`);
      }
    }
    // THE CONVERSION, SHOWN AS AN ARGUMENT RATHER THAN AS A NUMBER. Every term
    // of `minOut` is printed - the surcharge buffer, the pool fee, the reference
    // price and the slippage allowance - because it is the one figure here that
    // decides what a trade settles at, and an operator has to be able to check
    // it against the pool without re-deriving it.
    if (a.action === "convert") {
      if (a.queued !== undefined) {
        line(
          `               queue  ${usdc(toNative18(a.queued, qdp), 4)} ${qsym} queued` +
            (a.rankWhy ? `   [${a.rankWhy}]` : "")
        );
      }
      if (a.budget) {
        line(
          `               budget route ceiling ${usdc(toNative18(a.budget.routeCeiling, qdp), 2)} ${qsym}, spent ` +
            `${usdc(toNative18(a.budget.routeUsed, qdp), 2)}, left for this launch ` +
            `${usdc(toNative18(a.budget.routeRemaining ?? 0n, qdp), 2)}; its own cap ${a.budget.capPpm} ppm of ` +
            `${a.depth !== undefined ? usdc(toNative18(a.depth, qdp), 0) : "?"} ${qsym} depth`
        );
        line(`               budget from ${a.budget.source}`);
      }
      if (a.minOutDerivation) {
        const d = a.minOutDerivation;
        line(
          `               minOut ${usdc(toNative18(a.amountIn, qdp), 4)} in, less the ${d.surchargeBps} bps surcharge ` +
            `buffer = ${usdc(toNative18(d.sale, qdp), 4)} sold at ${usdc(d.referencePriceX18, 8)} USDC, less the ` +
            `${Number(d.feePpm) / 10_000}% pool fee = ${usdc(d.expectedUsdc18)} expected, less ${d.slippageBps} bps ` +
            `= ${usdc(d.minOutUsdc18)} USDC`
        );
      }
      if (a.simUsdcOut !== undefined) {
        line(
          `               simulated as the frozen keeper would call it: ${usdc(toNative18(a.simSpent, qdp), 4)} ${qsym} ` +
            `-> ${usdc(toNative18(a.simUsdcOut, 6))} USDC`
        );
      }
      if (a.forwarder) {
        line(
          `               through forwarder ${a.forwarder}` +
            (a.from ? ` as ${a.from}` : " - no --keeper-address, so this row is a measurement and not a crank")
        );
      }
    }
    if (a.gas) line(`               gas ${a.gas} = ${usdc(a.cost ?? 0n)} USDC`);
    if (a.accrualPerHourNative18) {
      line(
        `               this locker earns ${usdc(a.accrualPerHourNative18, qdp)} ${qsym}/hour, from its own harvest history` +
          // A priced non-gas row: the band below is in USDC, so say what the
          // rate is in USDC and at which price, rather than set ARGUS/hour
          // beside a USDC/hour band with nothing between them.
          (a.accrualPerHourUsdc18 !== undefined && a.accrualPerHourUsdc18 !== null
            ? ` = ${usdc(a.accrualPerHourUsdc18)} USDC/hour at this run's ${qsym} price`
            : "")
      );
    }
    // WHERE `--max-idle` COULD DECIDE ANYTHING. Printed on every locker whether
    // or not it fired, because "this is a product decision" is only an honest
    // sentence with the band beside it. See `maxIdleBand`.
    if (a.maxIdle) {
      const m = a.maxIdle;
      line(
        `               --max-idle decides ONLY while the pending harvest is in ` +
          `[${usdc(m.lo)}, ${usdc(m.hi)}) USDC` +
          ` = ${usdc(m.accrualLo)}-${usdc(m.accrualHi)} USDC/hour of accrual`
      );
      if (m.decides === true) {
        line(`               THIS LAUNCH IS INSIDE THAT BAND: --max-idle is deciding this row.`);
      } else if (m.multipleAboveBand !== null) {
        line(`               this launch is ${m.multipleAboveBand}x ABOVE the band, so --max-idle is inert here`);
      } else if (m.decides === false) {
        line(`               this launch is BELOW the band, so --max-idle cannot rescue it either`);
      }
      line(
        `               worst case if that choice is wrong: ${m.maxStaleCranksPerDay} stale crank(s)/day ` +
          `= ${usdc(m.maxStaleCostPerDay)} USDC/day, each spending at most ${m.worstGasShareOfHarvestPct}% of its harvest`
      );
    }
    if (a.batch) {
      line(
        `               ${a.pay?.length ?? 0} payable / ${a.skip?.length ?? 0} skipped, ` +
          `batch ${a.batch.size} (${a.batch.binding})`
      );
      // A batch sized on a BOUND rather than on the observed cost is a different
      // fact from one sized on MAX_BATCH, and it is the IN_KIND case F-9 is about.
      if (a.batch.sizedOnABound) {
        line(
          `               sized on the STRUCTURAL BOUND ${a.batch.sizingGas} gas/holder, not the observed ` +
            `${a.batch.perHolderGas}: 200 would need ${a.batch.maxBatchGas} gas and does not fit a block`
        );
      }
    }
    line(`               ${a.why}`);
    for (const sk of a.skipped ?? []) line(`               NOT SENT: ${sk}`);
    // What an ARMED run would have handed `cast`, verified against live state
    // rather than described. The calldata is printed whole for the short cranks
    // and by length for a distribute batch, which is 32 bytes per holder and
    // tells a reader nothing they can use.
    for (const wt of a.rehearsed ?? []) {
      const cd = String(wt.calldata);
      line(
        `               REHEARSAL  cast send ${wt.to} ` +
          (cd.length <= 74 ? cd : `${cd.slice(0, 10)}…[${(cd.length - 10) / 2} bytes of arguments]`) +
          // `"$ARC_RPC_URL"` while that variable holds ONE url is a line an
          // operator can paste. While it holds a LIST it is a line that 404s,
          // because `cast` takes exactly one endpoint - so name the endpoint
          // instead, redacted the same way the header's is.
          ` --rpc-url ${(o.endpointCount ?? 1) > 1 ? o.endpoint : `"$${RPC_ENV}"`} <signer>`
      );
      line(`               the pre-send re-simulation against live state says: ${wt.why}`);
    }
    for (const r of a.receipts ?? []) {
      line(
        `               SENT ${r.hash} gasUsed=${r.gasUsed}` +
          (r.why ? ` - ${r.why}` : "")
      );
    }
  }
  line();
  if (o.problems.length === 0) {
    line(
      `  no problems. ${o.wouldSend} action(s) ` +
        (o.armed ? "sent" : o.rehearsal ? "rehearsed through the whole send path, none broadcast" : "would be sent") +
        "."
    );
  } else {
    line(`  PROBLEMS (${o.problems.length}) - this run is INCOMPLETE, exit code 1:`);
    for (const p of o.problems) line(`    - ${p}`);
  }
  line(`  rpc: ${o.rpcCalls} calls, ${o.rpcRateLimited} rate-limited, ${o.rpcTransportFailures} transport failures`);
  line();
}

// Guard the entry point: this file is imported by its own test suite, which must
// not make a network call by the act of importing it.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runKeeper()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(`keeper: ${e.stack ?? e.message}`);
      process.exit(1);
    });
}

export {collectionHistory as lastCollect, parseArgs, printReport, holderReader};
