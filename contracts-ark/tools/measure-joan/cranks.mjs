#!/usr/bin/env node
// Who has cranked JOAN, when, with what result. Chain reads only.
import {fileURLToPath} from "node:url";
import {rpc, getLogs, hex, num, sleep, addrOf} from "./rpc.mjs";
import {sig, ep, word, int24} from "./graph.mjs";

const LOCKER = "0x1ae36338981ab85027a337e89845336c12d81aeb";
const SPLITTER = "0x96192b3f93333d82cecf174b4ea2766fd7f670e3";
const HOOK = "0x586824bff783d6e27122c155295a890f223b2044";
const FROM = 19674582;
const dec18 = (v) => { const s = v.toString().padStart(19, "0"); return s.slice(0, -18) + "." + s.slice(-18); };
const dec6 = (v) => { const s = v.toString().padStart(7, "0"); return s.slice(0, -6) + "." + s.slice(-6); };

async function scan(address, topic0, from, to, E) {
  const out = [];
  for (let f = from; f <= to; f += 10000) {
    const t = Math.min(f + 9999, to);
    let logs;
    try { logs = await getLogs({fromBlock: hex(f), toBlock: hex(t), address, topics: topic0 ? [topic0] : undefined}, {endpoint: E}); }
    catch (e) { await sleep(2500); logs = await getLogs({fromBlock: hex(f), toBlock: hex(t), address, topics: topic0 ? [topic0] : undefined}, {endpoint: "https://arc-mainnet-rpc.baracat.meme", tries: 6}); }
    out.push(...logs); await sleep(150);
  }
  return out;
}

async function main() {
  const E = ep();
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const tsCache = new Map();
  const tsOf = async (bn) => {
    if (!tsCache.has(bn)) { const b = await rpc("eth_getBlockByNumber", [hex(bn), false], {endpoint: E}); tsCache.set(bn, num(b.timestamp)); await sleep(80); }
    return tsCache.get(bn);
  };

  console.log(`## HAS collect() EVER BEEN CALLED, AND BY WHOM`);
  const fc = await scan(LOCKER, sig("FeesCollected(address,uint256,uint256)"), FROM, head, E);
  console.log(`   FeesCollected events since launch: ${fc.length}`);
  for (const l of fc) {
    const caller = addrOf(l.topics[1]);
    const a0 = BigInt("0x" + word(l.data, 0)), a1 = BigInt("0x" + word(l.data, 1));
    const bn = num(l.blockNumber);
    const tx = await rpc("eth_getTransactionByHash", [l.transactionHash], {endpoint: E}); await sleep(80);
    console.log(`     block ${bn}  ${new Date(await tsOf(bn) * 1000).toISOString()}`);
    console.log(`       caller(topic1) ${caller}   tx.from ${tx.from}   tx.to ${tx.to}`);
    console.log(`       amount0 (JOAN 18dp) ${dec18(a0)}    amount1 (USDC 6dp) ${dec6(a1)}`);
    console.log(`       tx ${l.transactionHash}`);
  }
  console.log();

  console.log(`## LOCKER Forwarded`);
  for (const l of await scan(LOCKER, sig("Forwarded(address,uint256)"), FROM, head, E)) {
    const cur = addrOf(l.topics[1]); const amt = BigInt("0x" + word(l.data, 0));
    console.log(`   block ${num(l.blockNumber)}  currency ${cur}  amount ${amt}  (${cur.toLowerCase().startsWith("0x3600") ? dec6(amt) + " USDC" : dec18(amt) + " JOAN"})`);
  }
  console.log();

  console.log(`## HAS distribute() EVER BEEN CALLED, AND BY WHOM`);
  const ds = await scan(SPLITTER, sig("Distributed(uint256,uint256,uint256,uint256)"), FROM, head, E);
  console.log(`   Distributed events since launch: ${ds.length}`);
  const callers = new Map();
  for (const l of ds) {
    const tx = await rpc("eth_getTransactionByHash", [l.transactionHash], {endpoint: E}); await sleep(80);
    callers.set(tx.from, (callers.get(tx.from) ?? 0) + 1);
    const q = BigInt("0x" + word(l.data, 0)), t18 = BigInt("0x" + word(l.data, 1));
    const cq = BigInt("0x" + word(l.data, 2)), ct = BigInt("0x" + word(l.data, 3));
    console.log(`     block ${num(l.blockNumber)}  from ${tx.from} -> ${tx.to}`);
    console.log(`       quoteUsdc6 ${dec6(q)}  tokenAmount18 ${dec18(t18)}  carriedQuote6 ${dec6(cq)}  carriedToken18 ${dec18(ct)}`);
  }
  console.log(`   distinct senders of distribute():`);
  for (const [a, n] of callers) console.log(`     ${a}  x${n}`);
  console.log();

  console.log(`## SPLITTER Paid / Burned / DividendFunded`);
  for (const [nm, s] of [["Paid", "Paid(address,address,uint256)"], ["Burned", "Burned(uint256)"], ["DividendFunded", "DividendFunded(address,uint256)"]]) {
    const ls = await scan(SPLITTER, sig(s), FROM, head, E);
    let tot = 0n;
    for (const l of ls) tot += BigInt("0x" + word(l.data, 0));
    if (nm === "Paid") {
      const per = new Map();
      for (const l of ls) { const to = addrOf(l.topics[1]), cur = addrOf(l.topics[2]); const k = `${to} / ${cur}`; per.set(k, (per.get(k) ?? 0n) + BigInt("0x" + word(l.data, 0))); }
      console.log(`   Paid: ${ls.length} events`);
      for (const [k, v] of per) console.log(`     ${k}  total ${v}  (${k.includes("0x3600") ? dec6(v) + " USDC" : dec18(v) + " JOAN"})`);
    } else console.log(`   ${nm}: ${ls.length} events, total raw ${tot} (${nm === "Burned" ? dec18(tot) + " JOAN" : dec6(tot) + " USDC"})`);
  }
  console.log();

  console.log(`## HOOK TaxTaken — total tax the hook has taken`);
  const tt = await scan(HOOK, sig("TaxTaken(address,uint256,bool,bool)"), FROM, head, E);
  const byCur = new Map();
  for (const l of tt) { const cur = addrOf(l.topics[1]); byCur.set(cur, (byCur.get(cur) ?? 0n) + BigInt("0x" + word(l.data, 0))); }
  console.log(`   TaxTaken events: ${tt.length}`);
  for (const [c, v] of byCur) console.log(`     currency ${c}  total ${v}  (${c.toLowerCase().startsWith("0x3600") ? dec6(v) + " USDC" : dec18(v) + " JOAN"})`);
  console.log();

  console.log(`## FEES CURRENTLY UNCOLLECTED IN THE POSITION`);
  console.log(`   (measured separately below via the locker's own view)`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
