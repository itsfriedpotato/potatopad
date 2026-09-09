#!/usr/bin/env node
import {fileURLToPath} from "node:url";
import {rpc, num, getLogs, hex} from "./rpc.mjs";
import {sig, ep, PORTAL} from "./graph.mjs";
import {countLogs, report, EVENTS} from "./census.mjs";

const LAUNCH_BLOCK = 19674581;
const SUBJECTS = {
  "JOAN token":            "0x247d016816e4ccbb2f7c4d510843c6a3b1dd8ef7",
  "reward tracker":        "0xb9df68b8817dbf6ada5a500c4774a8d193d262f4",
  "locker (POSM #180)":    "0x1ae36338981ab85027a337e89845336c12d81aeb",
  "splitter":              "0x96192b3f93333d82cecf174b4ea2766fd7f670e3",
  "hook":                  "0x586824bff783d6e27122c155295a890f223b2044",
  "ArgusV4HookedPortal":   PORTAL,
};
const POOL_ID = "0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37";
const POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951";

// v3 positive control
const CTRL = {
  "ARCASH token (v3)":  "0x0bffa97f774824e9da843699aedd2835cb1b8022",
  "ARCASH locker (v3)": "0x0cdd2ef308261fcdebaf1aaaa9371d1fbeae58f5",
  "ARCASH pool (v3)":   "0x7dbcec05f12b14e21a79a0dc15ea9859322a4ab2",
};

async function main() {
  const E = ep();
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  console.log(`# ENDPOINT: ${E}`);
  console.log(`# RANGE: ${LAUNCH_BLOCK} (launch) .. ${head} (head)  = ${head - LAUNCH_BLOCK} blocks, ${Math.ceil((head - LAUNCH_BLOCK) / 10000)} windows of 10,000`);
  console.log(`# The 10,000 cap is measured: a 100,000-block window returns -32614 "eth_getLogs is limited to a 10,000 range".`);
  console.log();

  console.log(`## SINCE THE LAUNCH BLOCK — every log from every address in the graph`);
  console.log(`   (from ${LAUNCH_BLOCK + 1}, i.e. STRICTLY AFTER the launch block, so launch-tx logs are excluded)`);
  const out = {};
  for (const [nm, a] of Object.entries(SUBJECTS)) {
    const r = await countLogs(a, LAUNCH_BLOCK + 1, head, {E});
    out[nm] = r; report(`${nm} ${a}`, r);
  }
  console.log();

  console.log(`## THE POOL — PoolManager logs whose topic1 is JOAN's poolId`);
  const pool = await countLogs(POOL_MANAGER, LAUNCH_BLOCK + 1, head, {E, topics: [null, POOL_ID]});
  report(`PoolManager[poolId=${POOL_ID.slice(0, 12)}…]`, pool);
  const swapT = sig("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
  const swaps = await countLogs(POOL_MANAGER, LAUNCH_BLOCK + 1, head, {E, topics: [swapT, POOL_ID]});
  console.log(`  SWAPS on JOAN's pool since launch:            ${swaps.total}` + (swaps.total ? `   blocks ${swaps.firstBlock}..${swaps.lastBlock}` : "   ZERO"));
  console.log();

  console.log(`## THE LAUNCH BLOCK ITSELF (${LAUNCH_BLOCK}) — for contrast`);
  for (const [nm, a] of Object.entries(SUBJECTS)) {
    const r = await countLogs(a, LAUNCH_BLOCK, LAUNCH_BLOCK, {E});
    console.log(`  ${nm.padEnd(24)} ${String(r.total).padStart(4)} logs in the launch block`);
  }
  const pl = await countLogs(POOL_MANAGER, LAUNCH_BLOCK, LAUNCH_BLOCK, {E, topics: [null, POOL_ID]});
  console.log(`  ${"PoolManager[poolId]".padEnd(24)} ${String(pl.total).padStart(4)} logs in the launch block`);
  console.log();

  console.log(`## POSITIVE CONTROL — the identical function against the v3 line's ARCASH`);
  console.log(`   Same countLogs(), same endpoint, same window size, same run.`);
  for (const [nm, a] of Object.entries(CTRL)) {
    const r = await countLogs(a, LAUNCH_BLOCK + 1, head, {E});
    report(`${nm} ${a}`, r);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
