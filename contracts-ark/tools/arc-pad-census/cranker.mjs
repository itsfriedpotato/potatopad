#!/usr/bin/env node
/**
 * FOUR — WHO IS CRANKING, AND IS ANYTHING CRANKING THE OTHER SEVENTEEN.
 *
 * We do not run a keeper on Arc. Something has nevertheless sent 19 of JOAN's 20
 * `distribute()` calls. This tool answers three separate questions and refuses to
 * let the answer to one stand in for another:
 *
 *   (a) WHAT IS `0x94526a5f…` — `eth_getCode` decides contract vs EOA, and the
 *       answer changes what "what deployed it" even means.
 *   (b) IS THE BOND PAD BEING SERVICED — measured over the SEVENTEEN lockers and
 *       SEVENTEEN splitters of that pad, not inferred from JOAN. This is the
 *       COUNT THE INSTANCES rule: JOAN is one launch out of eighteen, and "the
 *       line is being cranked" is a claim about the line.
 *   (c) WHAT A CRANK COSTS — from the receipts that exist, `gasUsed ×
 *       effectiveGasPrice`, never from a gas estimate.
 *
 * 🔴 THE CONTROL FOR (b) IS BUILT IN AND UNAVOIDABLE: the identical scan runs
 * over JOAN's locker and splitter in the same invocation. JOAN is KNOWN to have
 * been cranked, so a zero on the seventeen beside a non-zero on JOAN is a
 * measurement; a zero on both is a broken instrument and is reported that way.
 */
import {fileURLToPath} from "node:url";
import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, getLogs, hex, num, sleep, addrOf, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {sig, word} from "../measure-joan/graph.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CRANKER = "0x94526a5fb9d18545ff1767c8a6ffd3ef1c716b6c";
const JOAN = {
  locker: "0x1ae36338981ab85027a337e89845336c12d81aeb",
  splitter: "0x96192b3f93333d82cecf174b4ea2766fd7f670e3",
};
const FROM = 19674582;
const d6 = (v) => { const s = BigInt(v).toString().padStart(7, "0"); return s.slice(0, -6) + "." + s.slice(-6); };

async function scanTopic(topic, from, to, E, address) {
  const out = [];
  for (let f = from; f <= to; f += 10000) {
    const t = Math.min(f + 9999, to);
    let got = null;
    for (let a = 0; a < 5 && got === null; a++) {
      try { got = await getLogs({fromBlock: hex(f), toBlock: hex(t), topics: [topic], ...(address ? {address} : {})}, {endpoint: E, tries: 3}); }
      catch (e) { if (a === 4) throw new Error(`COULD NOT MEASURE ${f}-${t}: ${e.message}`); await sleep(1500 * (a + 1)); }
    }
    out.push(...got); await sleep(50);
  }
  return out;
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  const launches = JSON.parse(readFileSync(join(outDir, "bond-pad-launches.json"), "utf8")).launches;
  const lockers = launches.map(l => l.locker.toLowerCase());
  const splitters = launches.map(l => l.splitter.toLowerCase());
  console.log(`# endpoint ${E}   head ${head}`);
  console.log(`# bond-pad population: ${launches.length} launches ⇒ ${new Set(lockers).size} lockers, ${new Set(splitters).size} splitters\n`);

  console.log(`## (a) WHAT IS ${CRANKER}`);
  const code = await rpc("eth_getCode", [CRANKER, "latest"], {endpoint: E});
  const nonce = num(await rpc("eth_getTransactionCount", [CRANKER, "latest"], {endpoint: E}));
  const bal = BigInt(await rpc("eth_getBalance", [CRANKER, "latest"], {endpoint: E}));
  console.log(`   eth_getCode          "${code}"  (${(code.length - 2) / 2} bytes)`);
  console.log(`   ⇒ ${code === "0x" ? "IT IS AN EOA. There is no deployer and no deploy transaction to find:" : "IT IS A CONTRACT."}`);
  if (code === "0x") console.log(`     an EOA is a keypair, so "what deployed it" has no answer, and whoever holds`);
  if (code === "0x") console.log(`     the key is not discoverable from chain state. Do not confuse this with unmeasured.`);
  console.log(`   eth_getTransactionCount (txs it has SENT) ${nonce}`);
  console.log(`   balance              ${bal} wei`);
  console.log();

  console.log(`## (b) IS THE BOND PAD BEING SERVICED — the seventeen, with JOAN as the control`);
  const T_DIST = sig("Distributed(uint256,uint256,uint256,uint256)");
  const T_FEES = sig("FeesCollected(address,uint256,uint256)");
  const dist = await scanTopic(T_DIST, FROM, head, E);
  const fees = await scanTopic(T_FEES, FROM, head, E);
  console.log(`   Distributed   chain-wide ${String(dist.length).padStart(4)} logs from ${new Set(dist.map(l => l.address)).size} distinct splitters`);
  console.log(`   FeesCollected chain-wide ${String(fees.length).padStart(4)} logs from ${new Set(fees.map(l => l.address)).size} distinct lockers`);
  const distJoan = dist.filter(l => l.address.toLowerCase() === JOAN.splitter);
  const feesJoan = fees.filter(l => l.address.toLowerCase() === JOAN.locker);
  const distBond = dist.filter(l => splitters.includes(l.address.toLowerCase()));
  const feesBond = fees.filter(l => lockers.includes(l.address.toLowerCase()));
  console.log();
  console.log(`   CONTROL  JOAN (1 launch, known cranked):   ${String(distJoan.length).padStart(4)} Distributed, ${String(feesJoan.length).padStart(3)} FeesCollected`);
  console.log(`   SUBJECT  bond pad (${launches.length} launches):        ${String(distBond.length).padStart(4)} Distributed, ${String(feesBond.length).padStart(3)} FeesCollected`);
  console.log(`   VERDICT: ${distJoan.length === 0
    ? "🔴 CONTROL DID NOT FIRE — COULD NOT MEASURE."
    : (distBond.length + feesBond.length) === 0
      ? "the identical scan finds cranks on JOAN and NONE on any of the seventeen ⇒ THE BOND PAD IS NOT BEING SERVICED AT ALL"
      : "the bond pad IS being serviced — per-launch breakdown below"}`);
  console.log();
  const perSplitter = new Map(), perLocker = new Map();
  for (const l of distBond) perSplitter.set(l.address.toLowerCase(), (perSplitter.get(l.address.toLowerCase()) ?? 0) + 1);
  for (const l of feesBond) perLocker.set(l.address.toLowerCase(), (perLocker.get(l.address.toLowerCase()) ?? 0) + 1);
  console.log(`   per launch on the bond pad:`);
  for (const l of launches)
    console.log(`      ${l.symbol.padEnd(10)} distribute() ${String(perSplitter.get(l.splitter.toLowerCase()) ?? 0).padStart(3)}   collect() ${String(perLocker.get(l.locker.toLowerCase()) ?? 0).padStart(3)}`);
  console.log();

  console.log(`## WHO SENT EVERY CRANK ON THE CHAIN, AND WHAT IT COST`);
  const senders = new Map();
  let gasTotal = 0n, costTotal = 0n, n = 0;
  const seenTx = new Set();
  for (const l of [...dist, ...fees]) {
    if (seenTx.has(l.transactionHash)) continue;
    seenTx.add(l.transactionHash);
    const tx = await rpc("eth_getTransactionByHash", [l.transactionHash], {endpoint: E});
    const r = await rpc("eth_getTransactionReceipt", [l.transactionHash], {endpoint: E});
    const gas = BigInt(r.gasUsed), price = BigInt(r.effectiveGasPrice ?? tx.gasPrice);
    const key = tx.from.toLowerCase();
    if (!senders.has(key)) senders.set(key, {n: 0, gas: 0n, cost: 0n, targets: new Set()});
    const s = senders.get(key);
    s.n++; s.gas += gas; s.cost += gas * price; s.targets.add((tx.to ?? "").toLowerCase());
    gasTotal += gas; costTotal += gas * price; n++;
    await sleep(40);
  }
  console.log(`   ${n} distinct crank transactions`);
  for (const [a, s] of [...senders.entries()].sort((x, y) => y[1].n - x[1].n)) {
    const c = await rpc("eth_getCode", [a, "latest"], {endpoint: E});
    console.log(`   ${a}  ${String(s.n).padStart(3)} txs  ${c === "0x" ? "EOA    " : "CONTRACT"}  ` +
      `gas ${String(s.gas / BigInt(s.n)).padStart(7)} avg   cost ${(Number(s.cost) / 1e18).toFixed(8)} ETH total, ` +
      `${(Number(s.cost) / Number(s.n) / 1e18).toFixed(8)} ETH per crank`);
    console.log(`      distinct targets: ${s.targets.size}  ${[...s.targets].slice(0, 4).join(", ")}${s.targets.size > 4 ? ", …" : ""}`);
    await sleep(40);
  }
  console.log();

  console.log(`## (c) WHAT ELSE DOES ${CRANKER} TOUCH`);
  console.log(`   Its ${nonce} sent transactions cannot be enumerated from an eth_ RPC — there is no`);
  console.log(`   eth_getTransactionsBySender, and this endpoint exposes no trace/index API.`);
  console.log(`   What IS measurable is every crank it appears in above, plus its footprint in`);
  console.log(`   the two crank event streams:`);
  const mine = [...dist, ...fees];
  const byMe = [];
  for (const l of mine) {
    const tx = await rpc("eth_getTransactionByHash", [l.transactionHash], {endpoint: E});
    if (tx.from.toLowerCase() === CRANKER) byMe.push({block: num(l.blockNumber), to: tx.to, topic: l.topics[0]});
    await sleep(30);
  }
  const tgt = new Map();
  for (const b of byMe) tgt.set(b.to.toLowerCase(), (tgt.get(b.to.toLowerCase()) ?? 0) + 1);
  console.log(`   crank txs sent by it: ${byMe.length}, hitting ${tgt.size} distinct contracts:`);
  for (const [t, c] of tgt) console.log(`      ${t}  ×${c}`);
  const blocks = byMe.map(b => b.block).sort((a, b) => a - b);
  if (blocks.length > 1) {
    const gaps = blocks.slice(1).map((b, i) => b - blocks[i]);
    console.log(`   cadence: ${blocks.length} txs from block ${blocks[0]} to ${blocks.at(-1)}, gaps min ${Math.min(...gaps)} / median ${gaps.sort((a, b) => a - b)[gaps.length >> 1]} / max ${Math.max(...gaps)} blocks`);
  }

  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, "cranker.json"), JSON.stringify({
    cranker: CRANKER, isContract: code !== "0x", nonce, balance: bal.toString(),
    chainWide: {distributed: dist.length, feesCollected: fees.length},
    joanControl: {distributed: distJoan.length, feesCollected: feesJoan.length},
    bondPad: {distributed: distBond.length, feesCollected: feesBond.length},
    senders: Object.fromEntries([...senders].map(([k, v]) => [k, {n: v.n, gas: v.gas.toString(), cost: v.cost.toString(), targets: [...v.targets]}])),
  }, null, 2));
  console.log(`\n# wrote ${join(outDir, "cranker.json")}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
