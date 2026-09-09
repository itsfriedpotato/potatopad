#!/usr/bin/env node
/**
 * ONE(a) — THE DEPLOYER NONCE WALK.
 *
 * A contract's address is keccak(rlp([deployer, nonce]))[12:], so enumerating an
 * EOA's nonces enumerates every contract it has ever created — including the ones
 * nobody wrote down. This is the method that found `0xa36c443a…`, and it is the
 * instrument this run was told to reuse.
 *
 * 🔴 IT IS EXHAUSTIVE OVER ONE EOA AND BLIND TO EVERY OTHER. That is why the
 * chain-wide TokenCreated scan runs beside it: the walk cannot see a pad someone
 * else deployed, and the log scan cannot see a pad that has never launched a
 * token. Neither is a superset of the other, and the reconciliation of the two
 * is the finding.
 *
 * 🔴 A NONCE THAT COULD NOT BE PROBED IS RECORDED, NOT SKIPPED — a walk with
 * silent holes that reports like a complete one is worse than no walk.
 *
 * Classification is `padKind`'s two-sided test, restated here so this tool does
 * not depend on the keeper's rpc shim: poolManager() discriminates v4 from v3,
 * then splitterImpl() vs lockerTreasuryBps() discriminates hooked from hookless,
 * and BOTH-or-NEITHER is a REFUSAL rather than a default to either line.
 */
import {fileURLToPath} from "node:url";
import {writeFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, call, num, hex, sleep, addrOf, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {sel} from "../measure-joan/graph.mjs";
import {keccak256} from "../hook-salt-miner/keccak256.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** RLP-encode [address, nonce] and take the low 20 bytes of its keccak. */
export function contractAddress(deployer, nonce) {
  const a = deployer.toLowerCase().replace(/^0x/, "");
  const addrBytes = a.match(/../g).map(x => parseInt(x, 16));
  let nonceBytes;
  if (nonce === 0) nonceBytes = [0x80];
  else if (nonce <= 0x7f) nonceBytes = [nonce];
  else {
    const h = nonce.toString(16); const s = h.length % 2 ? "0" + h : h;
    const b = s.match(/../g).map(x => parseInt(x, 16));
    nonceBytes = [0x80 + b.length, ...b];
  }
  const payload = [0x94, ...addrBytes, ...nonceBytes];
  const rlp = Uint8Array.from([0xc0 + payload.length, ...payload]);
  const h = keccak256(rlp);
  return "0x" + [...h].slice(12).map(x => x.toString(16).padStart(2, "0")).join("");
}

const SEL = {
  tokenCount: sel("tokenCount()"),
  poolManager: sel("poolManager()"),
  splitterImpl: sel("splitterImpl()"),
  lockerTreasuryBps: sel("lockerTreasuryBps()"),
};

async function tryCall(to, data, E) {
  try { const r = await call(to, data, "latest", {endpoint: E}); return {ok: true, ret: r}; }
  catch (e) { return {ok: false, err: e.message}; }
}
const answered = (r) => r.ok && r.ret && r.ret.length >= 66;

export async function padKind(address, E) {
  const tc = await tryCall(address, SEL.tokenCount, E);
  if (!answered(tc)) return {kind: "not-a-pad", why: "tokenCount() does not answer"};
  const pm = await tryCall(address, SEL.poolManager, E);
  if (answered(pm)) {
    const si = await tryCall(address, SEL.splitterImpl, E);
    const ltb = await tryCall(address, SEL.lockerTreasuryBps, E);
    const hooked = answered(si), hookless = answered(ltb);
    if (hooked && !hookless) return {kind: "v4hooked", why: "poolManager() and splitterImpl() answer, lockerTreasuryBps() does not", poolManager: addrOf(pm.ret), tokenCount: BigInt(tc.ret).toString()};
    if (hookless && !hooked) return {kind: "v4", why: "poolManager() and lockerTreasuryBps() answer, splitterImpl() does not", poolManager: addrOf(pm.ret), tokenCount: BigInt(tc.ret).toString()};
    return {kind: "v4-UNKNOWN-LINE", why: `answers poolManager() but ${hooked ? "BOTH" : "NEITHER"} of splitterImpl()/lockerTreasuryBps() — reading its launches() at either line's offsets would be a guess`, poolManager: addrOf(pm.ret), tokenCount: BigInt(tc.ret).toString()};
  }
  const lb = await tryCall(address, SEL.lockerTreasuryBps, E);
  if (answered(lb)) return {kind: "v3", why: "poolManager() reverts, lockerTreasuryBps() answers", tokenCount: BigInt(tc.ret).toString()};
  return {kind: "not-a-pad", why: "answers tokenCount() but neither poolManager() nor lockerTreasuryBps()", tokenCount: BigInt(tc.ret).toString()};
}

/** First block at which `address` has code. Binary search on eth_getCode. */
export async function deployBlock(address, lo, hi, E) {
  const codeAt = async (b) => (await rpc("eth_getCode", [address, hex(b)], {endpoint: E})) !== "0x";
  if (!(await codeAt(hi))) return null;
  if (await codeAt(lo)) return lo;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await codeAt(mid)) hi = mid; else lo = mid;
    await sleep(40);
  }
  return hi;
}

export async function walk(deployer, E, {concurrency = 8} = {}) {
  const nonce = num(await rpc("eth_getTransactionCount", [deployer, "latest"], {endpoint: E}));
  const cands = [];
  for (let i = 0; i < nonce; i++) cands.push({nonce: i, address: contractAddress(deployer, i)});
  const hits = [], unreadable = [];
  for (let off = 0; off < cands.length; off += concurrency) {
    const slice = cands.slice(off, off + concurrency);
    const rets = await Promise.all(slice.map(c => tryCall(c.address, SEL.tokenCount, E).catch(e => ({thrown: e}))));
    for (let j = 0; j < slice.length; j++) {
      const r = rets[j];
      if (r.thrown) { unreadable.push({...slice[j], why: r.thrown.message}); continue; }
      if (answered(r)) hits.push(slice[j]);
    }
    await sleep(90);
  }
  return {deployer, nonce, hits, unreadable};
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  const deployers = (process.env.DEPLOYERS || "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4").split(",").map(s => s.trim());
  console.log(`# endpoint ${E}   head ${head}`);
  console.log(`# deployers walked: ${deployers.length}`);
  console.log();

  // Control: the derivation itself must be shown to reproduce a KNOWN pairing,
  // or a walk that finds nothing is indistinguishable from a broken RLP encoder.
  const KNOWN = ["0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4", 393, "0xa36c443a797771df82533b8b4a86f0affd970862"];
  const derived = contractAddress(KNOWN[0], KNOWN[1]);
  console.log(`## CONTROL — CREATE address derivation reproduces a known pairing`);
  console.log(`   contractAddress(${KNOWN[0]}, ${KNOWN[1]})`);
  console.log(`     derived  ${derived}`);
  console.log(`     expected ${KNOWN[2]}`);
  console.log(`     ${derived === KNOWN[2] ? "PASS" : "🔴 FAIL — the walk below cannot be trusted"}`);
  if (derived !== KNOWN[2]) process.exit(2);
  console.log();

  const all = [];
  for (const d of deployers) {
    const w = await walk(d, E);
    console.log(`## DEPLOYER ${d}`);
    console.log(`   nonce ${w.nonce}  ->  ${w.nonce} candidate CREATE addresses probed`);
    console.log(`   answered tokenCount(): ${w.hits.length}`);
    if (w.unreadable.length) for (const u of w.unreadable) console.log(`   🔴 COULD NOT PROBE nonce ${u.nonce} ${u.address}: ${u.why}`);
    console.log();
    for (const h of w.hits) {
      const k = await padKind(h.address, E);
      const blk = await deployBlock(h.address, 1, head, E);
      let ts = null;
      if (blk) { const b = await rpc("eth_getBlockByNumber", [hex(blk), false], {endpoint: E}); ts = new Date(num(b.timestamp) * 1000).toISOString(); }
      all.push({deployer: d, ...h, ...k, deployBlock: blk, deployedAt: ts});
      console.log(`   nonce ${String(h.nonce).padStart(4)}  ${h.address}  kind=${k.kind.padEnd(16)} tokenCount=${(k.tokenCount ?? "-").padStart(5)}  block ${blk}  ${ts}`);
      console.log(`               ${k.why}`);
    }
    console.log();
  }
  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, "pads-from-nonces.json"), JSON.stringify(all, null, 2));
  console.log(`# wrote ${join(outDir, "pads-from-nonces.json")}`);
  console.log(`# pads (kind != not-a-pad): ${all.filter(p => p.kind !== "not-a-pad").length} of ${all.length} contracts that answered tokenCount()`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
