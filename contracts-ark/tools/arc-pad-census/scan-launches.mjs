#!/usr/bin/env node
/**
 * ONE(b) — THE CHAIN-WIDE LAUNCH-EVENT SCAN, FROM GENESIS.
 *
 * Enumerates every Argus pad on 5042 by asking the chain "who has ever emitted
 * a TokenCreated event", with NO address filter. The emitter of TokenCreated IS
 * the pad, so grouping the results by `log.address` is a population of pads
 * derived from nothing but chain state — no seed file, no deployer list, and in
 * particular no assumption that every pad shares one deployer. That last is the
 * whole point of running this beside the nonce walk: the walk can only find
 * what ONE EOA made.
 *
 * 🔴 THREE TOPIC0s, NOT ONE. The three Portal generations declare DIFFERENT
 * TokenCreated signatures — v3 takes `address pool`, hookless v4 takes
 * `bytes32 poolId` plus a trailing `string description`, hooked v4 takes
 * `bytes32 poolId` and no description — so they hash to three different topic0s
 * and a one-topic scan would silently miss two thirds of the line.
 *
 * 🔴 THE OR-ARRAY IS THE FORM THAT WORKS, AND IT IS PROVEN IN THIS RUN, NOT
 * ASSUMED. `topics: [[a,b,c]]` is "topic0 matches a OR b OR c"; `topics:
 * [a,b,c]` is positional AND across topic0/1/2 and correctly returns nothing.
 * `--control` re-proves both directions against a window known to hold launches
 * of two different shapes: the OR result must equal the sum of the three
 * single-topic queries, and the flat form must return 0. An endpoint that
 * answered 0 to the OR form would make this entire scan report an empty chain,
 * which is the exact defect ADR-002 recorded and mis-diagnosed.
 */
import {fileURLToPath} from "node:url";
import {writeFileSync, readFileSync, existsSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, getLogs, hex, num, sleep, ENDPOINTS} from "../measure-joan/rpc.mjs";

export const TOPIC = {
  "0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255":
    "TokenCreated(address,address,string,string,address,string,string,string,string)  [v3 ArgusPortal]",
  "0x4307a0dda7a832ca4fef86287bf67fe1e5bedaf13e177130c09a4708230bd85b":
    "TokenCreated(address,address,string,string,bytes32,string,string,string,string,string)  [v4 hookless ArgusV4Portal]",
  "0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a":
    "TokenCreated(address,address,string,string,bytes32,string,string,string,string)  [v4 hooked ArgusV4HookedPortal]",
};
export const TOPICS = Object.keys(TOPIC);
export const WINDOW = 10000;

const HERE = dirname(fileURLToPath(import.meta.url));

/** The OR-array control. Both directions, same endpoint, same run. */
export async function proveOrArray(from, to, E) {
  const singles = {};
  let sum = 0;
  for (const t of TOPICS) {
    const n = (await getLogs({fromBlock: hex(from), toBlock: hex(to), topics: [t]}, {endpoint: E})).length;
    singles[t] = n; sum += n; await sleep(120);
  }
  const or = await getLogs({fromBlock: hex(from), toBlock: hex(to), topics: [TOPICS]}, {endpoint: E});
  await sleep(120);
  const flat = await getLogs({fromBlock: hex(from), toBlock: hex(to), topics: TOPICS}, {endpoint: E});
  return {
    window: [from, to], singles, sum, or: or.length,
    orDistinctTopic0: new Set(or.map(l => l.topics[0])).size,
    flat: flat.length,
    // The OR form must reproduce the sum, and must have SEEN more than one shape,
    // or "it worked" is indistinguishable from "it matched only the first topic".
    pass: or.length === sum && sum > 0 && new Set(or.map(l => l.topics[0])).size >= 2 && flat.length === 0,
  };
}

/**
 * 🔴 A WINDOW THAT COULD NOT BE READ IS RECORDED AS UNREAD, NEVER AS EMPTY.
 * On this run there is exactly ONE working endpoint (the documented failover
 * answers 502 on every probe), so there is no second node to fall back to and
 * the only honest options are "retry harder" and "say so".
 */
export async function scan(fromBlock, toBlock, {E, onWindow, checkpoint} = {}) {
  const logs = [];
  const unread = [];
  let done = 0;
  const total = Math.ceil((toBlock - fromBlock + 1) / WINDOW);
  for (let f = fromBlock; f <= toBlock; f += WINDOW) {
    const t = Math.min(f + WINDOW - 1, toBlock);
    let got = null;
    for (let attempt = 0; attempt < 6 && got === null; attempt++) {
      try {
        got = await getLogs({fromBlock: hex(f), toBlock: hex(t), topics: [TOPICS]}, {endpoint: E, tries: 3});
      } catch (e) {
        if (attempt === 5) { unread.push({from: f, to: t, why: e.message}); break; }
        await sleep(1200 * (attempt + 1));
      }
    }
    if (got) logs.push(...got);
    done++;
    if (onWindow && (done % 50 === 0 || done === total)) onWindow(done, total, logs.length, unread.length, f);
    if (checkpoint && done % 200 === 0) checkpoint({logs, unread, nextFrom: t + 1});
    await sleep(60);
  }
  return {logs, unread};
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const chainId = num(await rpc("eth_chainId", [], {endpoint: E}));
  const genesis = await rpc("eth_getBlockByNumber", ["0x0", false], {endpoint: E});
  console.log(`# endpoint  ${E}`);
  console.log(`# chainId   ${chainId}`);
  console.log(`# genesis   block 0 exists: ${genesis ? "yes, hash " + genesis.hash : "NO"}`);
  console.log(`# head      ${head}`);
  console.log(`# range     0 .. ${head}  = ${Math.ceil((head + 1) / WINDOW)} windows of ${WINDOW}`);
  console.log();

  console.log(`## POSITIVE CONTROL FOR THE OR-ARRAY TOPIC FILTER`);
  const ctl = await proveOrArray(19690000, 19699999, E);
  for (const [t, n] of Object.entries(ctl.singles)) console.log(`   single ${t.slice(0, 12)}…  ${String(n).padStart(4)}   ${TOPIC[t].split("  ")[1]}`);
  console.log(`   sum of singles                 ${ctl.sum}`);
  console.log(`   nested OR  [[a,b,c]]           ${ctl.or}   (${ctl.orDistinctTopic0} distinct topic0)`);
  console.log(`   flat       [a,b,c]  (AND)      ${ctl.flat}   <- 0 is the CORRECT answer for this form`);
  console.log(`   VERDICT: ${ctl.pass ? "PASS — the instrument can return a non-zero, multi-shape result" : "FAIL — DO NOT TRUST THIS SCAN"}`);
  if (!ctl.pass) { console.error("CONTROL FAILED — refusing to report a census from an instrument that cannot detect a presence."); process.exit(2); }
  console.log();

  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  mkdirSync(outDir, {recursive: true});
  const ckPath = join(outDir, "launch-logs.json");

  let fromBlock = 0, logs = [], unread = [];
  if (existsSync(ckPath) && !process.env.CENSUS_FRESH) {
    const prev = JSON.parse(readFileSync(ckPath, "utf8"));
    if (prev.head === head || prev.nextFrom) {
      fromBlock = prev.nextFrom ?? 0; logs = prev.logs ?? []; unread = prev.unread ?? [];
      console.log(`# RESUMING from block ${fromBlock} with ${logs.length} logs already read\n`);
    }
  }

  const t0 = Date.now();
  const res = await scan(fromBlock, head, {
    E,
    onWindow: (d, tot, nlogs, nunread, at) =>
      console.log(`   ${String(d).padStart(4)}/${tot}  block ${at}  logs ${nlogs}  unread ${nunread}  ${((Date.now() - t0) / 1000).toFixed(0)}s`),
    checkpoint: (st) => writeFileSync(ckPath, JSON.stringify({head, ...st, logs: [...logs, ...st.logs]})),
  });
  logs = [...logs, ...res.logs];
  unread = [...unread, ...res.unread];
  writeFileSync(ckPath, JSON.stringify({head, logs, unread, complete: true}, null, 0));

  console.log();
  console.log(`## RESULT`);
  console.log(`   TokenCreated logs chain-wide, genesis..${head}:  ${logs.length}`);
  console.log(`   windows that COULD NOT BE MEASURED:              ${unread.length}`);
  for (const u of unread) console.log(`      🔴 COULD NOT MEASURE ${u.from}-${u.to}: ${u.why}`);
  console.log();

  const byPad = new Map();
  for (const l of logs) {
    const a = l.address.toLowerCase();
    if (!byPad.has(a)) byPad.set(a, {address: a, n: 0, shapes: new Map(), first: null, last: null, tokens: new Set()});
    const p = byPad.get(a);
    p.n++;
    p.shapes.set(l.topics[0], (p.shapes.get(l.topics[0]) ?? 0) + 1);
    const b = num(l.blockNumber);
    if (p.first === null || b < p.first) p.first = b;
    if (p.last === null || b > p.last) p.last = b;
    p.tokens.add("0x" + l.topics[1].slice(-40));
  }
  console.log(`## PADS DERIVED FROM THE CHAIN ALONE: ${byPad.size}`);
  const rows = [...byPad.values()].sort((a, b) => b.n - a.n);
  for (const p of rows) {
    const shapes = [...p.shapes.entries()].map(([t, c]) => `${TOPIC[t].match(/\[(.*)\]/)[1]}×${c}`).join(", ");
    console.log(`   ${p.address}  ${String(p.n).padStart(5)} TokenCreated  ${p.tokens.size} distinct tokens  blocks ${p.first}..${p.last}`);
    console.log(`      shape: ${shapes}`);
  }
  writeFileSync(join(outDir, "pads-from-logs.json"), JSON.stringify(
    rows.map(p => ({...p, shapes: Object.fromEntries(p.shapes), tokens: [...p.tokens]})), null, 2));
  console.log(`\n# wrote ${join(outDir, "pads-from-logs.json")}`);
}

// 🔴 fileURLToPath, NEVER a string compare against import.meta.url — this tree
// sits under a directory with a SPACE in it, so the URL percent-encodes to
// `Agent%20Mac`, the compare never matches, and the script exits 0 having done
// nothing. Documented in three places in this repo and walked into anyway once.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message, e.body ?? ""); process.exit(1); });
}
