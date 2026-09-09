#!/usr/bin/env node
/**
 * ONE(c) — RECONCILE THE TWO POPULATIONS, AND CLASSIFY WHAT ONLY ONE OF THEM SAW.
 *
 * 🔴 EMITTING AN EVENT WITH A MATCHING topic0 IS NOT PROOF OF BEING AN ARGUS PAD.
 * `TokenCreated(address,address,string,string,address,string,string,string,string)`
 * is a plausible signature for any launchpad, and two unrelated contracts that
 * happen to declare the same event hash to the same topic0 — that is what a
 * signature hash IS. So every address the log scan produced is put through the
 * SAME two-sided `padKind` test the nonce walk uses (`tokenCount()`, then
 * `poolManager()`, then `splitterImpl()` vs `lockerTreasuryBps()`), and an
 * address that fails it is reported as a topic0 collision rather than counted.
 *
 * The deployer of each is then recovered from the chain: binary-search the first
 * block with code, then read that block's transactions and find the one whose
 * receipt names this contract. That turns "a pad exists" into "a pad exists and
 * somebody in particular made it", which is the question the nonce walk can only
 * answer for the one EOA it was given.
 */
import {fileURLToPath} from "node:url";
import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, call, num, hex, sleep, addrOf, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {padKind, deployBlock} from "./walk-deployers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Which transaction in `block` created `address`? Reads receipts, not an index. */
export async function creatorOf(address, block, E) {
  const b = await rpc("eth_getBlockByNumber", [hex(block), true], {endpoint: E});
  for (const tx of b.transactions) {
    const r = await rpc("eth_getTransactionReceipt", [tx.hash], {endpoint: E});
    if (r?.contractAddress && r.contractAddress.toLowerCase() === address.toLowerCase()) {
      return {deployer: tx.from, tx: tx.hash, via: "direct CREATE (tx.to == null)"};
    }
    await sleep(20);
  }
  // A factory-deployed contract has no `contractAddress` on any receipt in the
  // block; the deployer is then a CONTRACT, and the tx that triggered it is the
  // one whose logs this address appears in. Reported as such, never guessed.
  for (const tx of b.transactions) {
    const r = await rpc("eth_getTransactionReceipt", [tx.hash], {endpoint: E});
    if (r?.logs?.some(l => l.address.toLowerCase() === address.toLowerCase())) {
      return {deployer: tx.from, tx: tx.hash, via: `INTERNAL create inside a tx to ${tx.to} — the EOA below SENT it, it did not CREATE it`};
    }
    await sleep(20);
  }
  return {deployer: null, tx: null, via: "COULD NOT ATTRIBUTE — no receipt in the deploy block names this address"};
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  const fromLogs = JSON.parse(readFileSync(join(outDir, "pads-from-logs.json"), "utf8"));
  const fromNonces = JSON.parse(readFileSync(join(outDir, "pads-from-nonces.json"), "utf8"));

  const nonceSet = new Set(fromNonces.map(p => p.address.toLowerCase()));
  const logSet = new Set(fromLogs.map(p => p.address.toLowerCase()));

  console.log(`# endpoint ${E}   head ${head}\n`);
  console.log(`## THE TWO POPULATIONS`);
  console.log(`   A. deployer nonce walk (0x7d613c63…):   ${fromNonces.length} pads`);
  console.log(`   B. chain-wide TokenCreated scan:        ${fromLogs.length} emitters`);
  console.log(`   in BOTH:                                ${[...nonceSet].filter(a => logSet.has(a)).length}`);
  console.log(`   ONLY in A (a pad that has never launched a token):  ${[...nonceSet].filter(a => !logSet.has(a)).length}`);
  console.log(`   ONLY in B (a pad this deployer did not make):       ${[...logSet].filter(a => !nonceSet.has(a)).length}`);
  console.log();

  console.log(`## ONLY IN A — the nonce walk sees these, the log scan structurally cannot`);
  for (const p of fromNonces.filter(p => !logSet.has(p.address.toLowerCase())))
    console.log(`   ${p.address}  kind=${p.kind}  tokenCount=${p.tokenCount}  nonce ${p.nonce}  block ${p.deployBlock}  ⇒ zero launches, so it emits no TokenCreated`);
  console.log();

  console.log(`## EVERY EMITTER, CLASSIFIED BY THE SAME TEST THE NONCE WALK USES`);
  const rows = [];
  for (const p of fromLogs) {
    const k = await padKind(p.address, E);
    const blk = await deployBlock(p.address, 1, head, E);
    const who = blk ? await creatorOf(p.address, blk, E) : {deployer: null, via: "no code"};
    const b = blk ? await rpc("eth_getBlockByNumber", [hex(blk), false], {endpoint: E}) : null;
    const ts = b ? new Date(num(b.timestamp) * 1000).toISOString().slice(0, 19) + "Z" : "-";
    const ours = nonceSet.has(p.address.toLowerCase());
    rows.push({...p, ...k, deployBlock: blk, deployedAt: ts, ...who, inNonceWalk: ours});
    console.log(`   ${p.address}  ${String(p.n).padStart(3)} launches  kind=${k.kind.padEnd(15)} tokenCount=${(k.tokenCount ?? "-").padStart(4)}`);
    console.log(`      deployed block ${blk} ${ts}   by ${who.deployer ?? "?"}   ${ours ? "🟢 OURS (in the nonce walk)" : "⚠️  NOT OURS"}`);
    console.log(`      ${who.via}`);
    await sleep(60);
  }
  console.log();

  const collisions = rows.filter(r => r.kind === "not-a-pad");
  console.log(`## TOPIC0 COLLISIONS — emitters that are NOT Argus pads: ${collisions.length}`);
  for (const c of collisions) console.log(`   ${c.address}  ${c.why}`);
  console.log();

  const real = rows.filter(r => r.kind !== "not-a-pad");
  const deployers = new Map();
  for (const r of real) deployers.set(r.deployer ?? "unattributed", (deployers.get(r.deployer ?? "unattributed") ?? 0) + 1);
  console.log(`## DISTINCT DEPLOYERS BEHIND THE ${real.length} CONFIRMED PADS THAT HAVE LAUNCHED`);
  for (const [d, n] of [...deployers.entries()].sort((a, b) => b[1] - a[1]))
    console.log(`   ${d}  ${n} pad(s)${d?.toLowerCase() === "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" ? "   <- the ONLY deployer pads.json knows" : ""}`);
  console.log();
  console.log(`## LAUNCH TOTALS`);
  console.log(`   TokenCreated events chain-wide:                 ${fromLogs.reduce((a, p) => a + p.n, 0)}`);
  console.log(`   …on pads the nonce walk found (ours):           ${fromLogs.filter(p => nonceSet.has(p.address.toLowerCase())).reduce((a, p) => a + p.n, 0)}`);
  console.log(`   …on pads it did not:                            ${fromLogs.filter(p => !nonceSet.has(p.address.toLowerCase())).reduce((a, p) => a + p.n, 0)}`);

  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, "pads-classified.json"), JSON.stringify(rows, null, 2));
  console.log(`\n# wrote ${join(outDir, "pads-classified.json")}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
