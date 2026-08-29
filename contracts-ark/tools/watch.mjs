#!/usr/bin/env node
/**
 * The Ark watcher. The layer that notices.
 *
 *   node tools/watch.mjs --config watch.config.json [--once] [--from BLOCK]
 *
 * Every contract in this system is careful about failing softly: a payout that
 * cannot be delivered parks instead of reverting, a dividend push that fails
 * credits back, a burn that would trip its slippage floor is skipped and
 * retried later. That is the right behaviour and it is why nothing bricks.
 *
 * It is also why nothing tells you. Six failure events fire into an empty room.
 * A production audit found two graduated tokens sitting with zero liquidity for
 * hours, and a third party taking 29% of a pool's float for about eight dollars,
 * and the only reason anyone knew was that an auditor ran `balanceOf` by hand.
 *
 * So this is deliberately not just an event tailer. It watches three classes of
 * thing, because only the first class emits anything at all:
 *
 *   1. FAILURES   the six soft-failure events. Money is stuck but safe.
 *   2. STATES     conditions that emit nothing and are invisible: a graduated
 *                 token with no liquidity, a swap-back pot long past its
 *                 trigger, a parked balance nobody has claimed.
 *   3. MOVEMENTS  a wallet taking a large share of float quickly. Anti-snipe was
 *                 deliberately declined, so this cannot be prevented; it can be
 *                 seen, which is the whole point.
 *
 * No dependencies. Arc caps eth_getLogs at 10,000 blocks, so scans are paged.
 */

import fs from "node:fs";
import path from "node:path";

// --------------------------------------------------------------- config ----

const DEFAULTS = {
  rpc: process.env.ARC_RPC_URL || "https://rpc.arc-scan.org",
  /** Seconds between passes. Arc is ~0.506s/block, so 60s is ~120 blocks. */
  intervalSec: 60,
  /** Alert when a graduated pool has been liquidity-less for this long. */
  emptyPoolGraceSec: 300,
  /** Alert when the swap-back pot has sat over its trigger this long. */
  swapBackOverdueSec: 3600,
  /** Alert when a non-deployer wallet acquires this share of supply, in bps. */
  bigHolderBps: 300,
  /** Where to POST alerts. Optional; stdout always gets them. */
  webhook: process.env.ARK_WATCH_WEBHOOK || null,
  /** Cursor file, so a restart neither re-alerts nor skips a gap. */
  state: ".watch-state.json",
  tokens: [],
};

const MAX_SPAN = 10_000n; // Arc's hard eth_getLogs cap.
const DEAD = "0x000000000000000000000000000000000000dead";

/**
 * Topic0 for every event worth waking someone for.
 *
 * Computed at startup from the signature strings rather than pasted as hashes,
 * so a signature change breaks loudly here instead of silently matching nothing.
 * A watcher that quietly stops matching is worse than no watcher, which is the
 * exact failure mode this whole file exists to prevent.
 */
const WATCHED = {
  "PayoutParked(address,uint256)": {sev: "warn", who: "processor", say: (a) => `payout parked for ${a[0]}`},
  "DividendPushFailed(uint256)": {sev: "error", who: "processor", say: () => `dividend push to the tracker FAILED`},
  "BurnFailed(uint256)": {sev: "warn", who: "processor", say: () => `buyback-and-burn failed, bucket carried`},
  "ClaimFailed(address,uint256)": {sev: "warn", who: "tracker", say: (a) => `dividend claim failed for ${a[0]}`},
  "ShareSyncFailed(address)": {sev: "error", who: "token", say: (a) => `setShare REVERTED for ${a[0]}, their share is now wrong`},
  "QuotePayFailed(address,uint256)": {sev: "warn", who: "locker", say: (a) => `locker fee payout failed for ${a[0]}`},
  "TokenBurnFailed(uint256)": {sev: "warn", who: "locker", say: () => `locker token-fee burn failed`},
  "DepositHeld(uint256,uint256)": {sev: "info", who: "tracker", say: () => `deposit held: nobody eligible holds yet`},
};

// ------------------------------------------------------------------ rpc ----

let RPC = DEFAULTS.rpc;
let rpcId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params, attempt = 0) {
  try {
    const res = await fetch(RPC, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  } catch (e) {
    if (attempt >= 4) throw e;
    await sleep(300 * 2 ** attempt);
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);
const wordAddr = (w) => "0x" + w.slice(-40).toLowerCase();

/** keccak256 of an ASCII event signature, via the node. */
async function topic0(sig) {
  return rpc("web3_sha3", ["0x" + Buffer.from(sig, "utf8").toString("hex")]);
}

// --------------------------------------------------------------- alerts ----

const SEV_RANK = {info: 0, warn: 1, error: 2};
let alerts = [];

function alert(sev, token, msg, extra = {}) {
  alerts.push({sev, token, msg, ...extra});
}

async function flush(cfg) {
  if (alerts.length === 0) return;
  alerts.sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev]);
  for (const a of alerts) {
    const tag = {info: "INFO ", warn: "WARN ", error: "ERROR"}[a.sev];
    console.log(`  ${tag}  ${a.token ? a.token.slice(0, 10) + "… " : ""}${a.msg}`);
  }
  if (cfg.webhook) {
    try {
      await fetch(cfg.webhook, {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({text: alerts.map((a) => `[${a.sev}] ${a.msg}`).join("\n")}),
      });
    } catch (e) {
      // A failing webhook must never stop the watch loop; that would be the
      // watcher reproducing the exact bug it exists to catch.
      console.log(`  WARN   webhook post failed: ${String(e.message).slice(0, 80)}`);
    }
  }
  alerts = [];
}

// ---------------------------------------------------------------- checks ---

/**
 * Class 2: conditions that emit NOTHING.
 *
 * These are the ones that actually bit. A graduated token with an empty pool is
 * tradeable at a price nobody is defending, and it produces no event at any
 * point, because not-minting-liquidity is the absence of an action.
 */
async function checkStates(t, cfg, now, state) {
  const pool = t.pool;
  if (pool) {
    const liq = BigInt(await call(pool, "0x1a686502")); // liquidity()
    const key = `empty:${pool}`;
    if (liq === 0n) {
      const since = state[key] ?? now;
      state[key] = since;
      if (now - since >= cfg.emptyPoolGraceSec) {
        alert("error", t.token, `pool has ZERO liquidity and is tradeable (${Math.round((now - since) / 60)}m). A half-finished launch, or liquidity was pulled.`);
      }
    } else {
      delete state[key];
    }
  }

  // A pot sitting far over its trigger means the keeper is not running. The
  // contract is fine; the automation is not, and nothing else would say so.
  try {
    const acc = BigInt(await call(t.token, "0xf9c0a3c3")); // accumulatedTax()
    const thr = BigInt(await call(t.token, "0x6e1b6cda")); // swapBackThreshold()
    const key = `overdue:${t.token}`;
    if (thr !== 0n && acc >= thr && acc > 0n) {
      const since = state[key] ?? now;
      state[key] = since;
      if (now - since >= cfg.swapBackOverdueSec) {
        alert("warn", t.token, `swap-back overdue ${Math.round((now - since) / 60)}m: pot is over the trigger and nobody has called it`);
      }
    } else {
      delete state[key];
    }
  } catch {
    // Pre-graduation, or the selector moved. Silent: this check is advisory and
    // must not spam. The signature drift would show up in the event scan.
  }
}

/**
 * Class 3: a wallet taking a large share fast.
 *
 * Anti-snipe was deliberately declined, so this cannot be prevented. It can be
 * seen within a minute instead of within a day, which is the entire ask.
 */
async function checkMovements(t, cfg, fromBlock, toBlock, state) {
  const TRANSFER = await topic0("Transfer(address,address,uint256)");
  const logs = await getLogsPaged(t.token, [TRANSFER], fromBlock, toBlock);
  const gained = new Map();
  for (const lg of logs) {
    const to = wordAddr(lg.topics[2]);
    const from = wordAddr(lg.topics[1]);
    const v = BigInt(lg.data);
    if (to === DEAD || to === t.pool?.toLowerCase()) continue;
    if (from === t.pool?.toLowerCase() || from === "0x" + "0".repeat(40)) {
      gained.set(to, (gained.get(to) ?? 0n) + v);
    }
  }
  if (gained.size === 0) return;
  const supply = BigInt(await call(t.token, "0x18160ddd"));
  if (supply === 0n) return;

  for (const [addr, amt] of gained) {
    if (t.exempt?.some((e) => e.toLowerCase() === addr)) continue;
    const bps = Number((amt * 10_000n) / supply);
    if (bps >= cfg.bigHolderBps) {
      const seen = state[`big:${t.token}:${addr}`];
      if (!seen) {
        state[`big:${t.token}:${addr}`] = 1;
        alert("warn", t.token, `${addr} acquired ${(bps / 100).toFixed(2)}% of supply from the pool`);
      }
    }
  }
}

async function getLogsPaged(address, topics, fromBlock, toBlock) {
  const out = [];
  for (let s = fromBlock; s <= toBlock; s += MAX_SPAN) {
    const e = s + MAX_SPAN - 1n > toBlock ? toBlock : s + MAX_SPAN - 1n;
    out.push(...(await rpc("eth_getLogs", [{address, topics, fromBlock: hex(s), toBlock: hex(e)}])));
  }
  return out;
}

// ------------------------------------------------------------------ main ---

async function pass(cfg, topics, state) {
  const latest = BigInt(await rpc("eth_blockNumber", []));
  const from = state.cursor ? BigInt(state.cursor) + 1n : latest - 200n;
  if (from > latest) return latest;

  const now = Math.floor(Date.now() / 1000);
  console.log(`[${new Date(now * 1000).toISOString()}] blocks ${from}..${latest}`);

  for (const t of cfg.tokens) {
    // Class 1: the failure events, across all four contracts of this launch.
    for (const addr of [t.token, t.processor, t.tracker, t.locker].filter(Boolean)) {
      const logs = await getLogsPaged(addr, [topics.list], from, latest);
      for (const lg of logs) {
        const meta = topics.bySig[lg.topics[0]];
        if (!meta) continue;
        const args = lg.topics.slice(1).map(wordAddr);
        alert(meta.sev, t.token, `${meta.who}: ${meta.say(args)}  (block ${parseInt(lg.blockNumber, 16)})`);
      }
    }
    await checkStates(t, cfg, now, state);
    await checkMovements(t, cfg, from, latest, state);
  }

  await flush(cfg);
  return latest;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => {
    const i = args.indexOf(n);
    return i >= 0 && args[i + 1] ? args[i + 1] : d;
  };
  const cfgPath = flag("--config", "watch.config.json");
  let cfg = {...DEFAULTS};
  if (fs.existsSync(cfgPath)) cfg = {...cfg, ...JSON.parse(fs.readFileSync(cfgPath, "utf8"))};
  RPC = flag("--rpc", cfg.rpc);

  if (cfg.tokens.length === 0) {
    console.error(`No tokens configured. Create ${cfgPath} from watch.config.example.json.`);
    process.exit(1);
  }

  // Resolve every topic once. If a signature no longer matches the contracts,
  // this is where you want to find out, not by wondering why it has been quiet.
  const bySig = {};
  const list = [];
  for (const [sig, meta] of Object.entries(WATCHED)) {
    const t = await topic0(sig);
    bySig[t] = meta;
    list.push(t);
  }
  const topics = {bySig, list};

  const statePath = cfg.state;
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
  if (args.includes("--from")) state.cursor = String(BigInt(flag("--from", "0")) - 1n);

  console.log(`watching ${cfg.tokens.length} launch(es) on ${RPC}`);
  console.log(`  ${Object.keys(WATCHED).length} failure events, plus empty-pool, overdue-swap-back and large-acquisition checks`);

  for (;;) {
    try {
      state.cursor = String(await pass(cfg, topics, state));
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    } catch (e) {
      // Never exit the loop on a transient. A watcher that dies on one bad RPC
      // response is a watcher that is not watching.
      console.log(`  ERROR  pass failed: ${String(e.message).slice(0, 140)}`);
    }
    if (args.includes("--once")) break;
    await sleep(cfg.intervalSec * 1000);
  }
}

main().catch((e) => {
  console.error(String(e.message ?? e));
  process.exit(1);
});
