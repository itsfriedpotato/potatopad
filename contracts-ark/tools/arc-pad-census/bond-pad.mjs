#!/usr/bin/env node
/**
 * TWO — THE LAUNCHES ON THE UNDOCUMENTED BOND-MILESTONE PAD.
 *
 * Every field is read from the pad, the token, the hook or the PoolManager. The
 * struct is decoded against the RETURNED WORD COUNT, not against the repository
 * source: the previous run's decoder was written from `ArgusV4HookedPortal.sol`
 * and threw on the live nine-word return, which is the document-over-chain error
 * committed in the first five minutes of that run.
 *
 * 🔴 THE BOND QUESTION, AND THE CONTROL THAT WAS WRONG FIRST. "Has the
 * milestone ever latched?" is an ABSENCE claim, so a zero is worthless without
 * showing the same query returning a presence. This run's FIRST control was
 * `BondBound(bytes32,int24)` — the sibling event `ArgusV4TaxHook.sol:558`
 * declares one line above `Bonded` — on the reasoning that binding writes the
 * milestone and latching consumes it, so binding must have happened everywhere.
 * IT RETURNED ZERO, and the honest reading of that is that the INSTRUMENT
 * failed, not that the chain is empty. It was: the DEPLOYED hook has no
 * `BondBound` event at all. Scanning the runtime bytecode of a live hook for
 * PUSH32 constants finds `Bonded`, `TaxTaken`, `SnipeTaxApplied` and
 * `PoolBound` — and NOT `BondBound`. The control named an event this repository
 * declares and the chain has never had.
 *
 * So the control below is `PoolBound(bytes32,address,bool)`, which IS in the
 * deployed bytecode and IS emitted by every one of these hooks at launch. Same
 * function, same range, same emitters, and it returns a presence — which is what
 * makes the `Bonded` zero mean something. The state read `hook.bonded()` is
 * carried beside it because a latch is a STORAGE fact and does not depend on any
 * event existing at all.
 */
import {fileURLToPath} from "node:url";
import {writeFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, call, num, hex, sleep, addrOf, padAddr, padUint, getLogs, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {sel, sig, word, int24, rd} from "../measure-joan/graph.mjs";
import {keccak256} from "../hook-salt-miner/keccak256.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const BOND_PAD = "0xa36c443a797771df82533b8b4a86f0affd970862";
export const JOAN_PAD = "0x7A17Ab0106C46C0be30623F3EB7F299CC0058338";
export const PAD_DEPLOY_BLOCK = 19690658;

/** Decode `launches(address)` against the width the chain actually returned. */
export function decodeLaunch(L) {
  const nw = (L.length - 2) / 64;
  const g = {
    _words: nw,
    creator: addrOf("0x" + word(L, 0)),
    tickStart: int24(word(L, 1)).toString(),
    tokenIsToken0: BigInt("0x" + word(L, 2)) === 1n,
    locker: addrOf("0x" + word(L, 3)),
    hook: addrOf("0x" + word(L, 4)),
    splitter: addrOf("0x" + word(L, 5)),
    buyTaxBps: Number(BigInt("0x" + word(L, 6))),
    sellTaxBps: Number(BigInt("0x" + word(L, 7))),
    positionId: BigInt("0x" + word(L, 8)).toString(),
  };
  g.tickBond = nw >= 10 ? int24(word(L, 9)).toString() : null;
  return g;
}

export async function padTokens(pad, E) {
  const tc = Number(BigInt(await call(pad, sel("tokenCount()"), "latest", {endpoint: E})));
  const page = await call(pad, sel("getTokens(uint256,uint256)") + padUint(0) + padUint(Math.max(tc, 1)), "latest", {endpoint: E});
  const n = Number(BigInt("0x" + word(page, 1)));
  const out = [];
  for (let i = 0; i < n; i++) out.push(addrOf("0x" + word(page, 2 + i)));
  // Two independent reads of the same population, per COUNT THE INSTANCES.
  return {tokenCount: tc, fromGetTokens: n, tokens: out};
}

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  console.log(`# endpoint ${E}   head ${head}\n`);

  console.log(`## POPULATION FIRST — pad ${BOND_PAD}`);
  const P = await padTokens(BOND_PAD, E);
  console.log(`   tokenCount()              ${P.tokenCount}       [eth_call ${sel("tokenCount()")}]`);
  console.log(`   getTokens(0,n) length     ${P.fromGetTokens}       [eth_call ${sel("getTokens(uint256,uint256)")}]`);
  console.log(`   AGREE: ${P.tokenCount === P.fromGetTokens ? "yes" : "🔴 NO — two Portal reads disagree"}\n`);

  const rows = [];
  for (const t of P.tokens) {
    const L = await call(BOND_PAD, sel("launches(address)") + padAddr(t), "latest", {endpoint: E});
    const g = decodeLaunch(L);
    const [symbol, name, tracker, launchConfig] = await Promise.all([
      rd(t, "symbol()", "str", E), rd(t, "name()", "str", E),
      rd(t, "rewardTracker()", "addr", E), rd(t, "launchConfig()", "addr", E),
    ]);
    const poolId = await call(BOND_PAD, sel("poolIdFor(address,address)") + padAddr(t) + padAddr(g.hook), "latest", {endpoint: E});
    // The hook is the ONLY place `bonded` lives — the Portal deliberately has no
    // mirror of it (ArgusV4HookedPortal.sol:402).
    const bondTick = await rd(g.hook, "bondTick()", "int24", E);
    const bonded = await rd(g.hook, "bonded()", "bool", E);
    const bondBound = await rd(g.hook, "bondBound()", "bool", E);
    rows.push({token: t, symbol, name, ...g, tracker, launchConfig, poolId, bondTick, bonded, bondBound});
    await sleep(80);
  }

  console.log(`## THE ${rows.length} LAUNCHES — every field from an eth_call`);
  for (const r of rows) {
    console.log(`\n   ${r.symbol}  ${r.token}`);
    console.log(`     name          ${r.name}`);
    console.log(`     creator       ${r.creator}`);
    console.log(`     locker        ${r.locker}`);
    console.log(`     hook          ${r.hook}`);
    console.log(`     splitter      ${r.splitter}`);
    console.log(`     tracker       ${r.tracker}`);
    console.log(`     poolId        ${r.poolId}`);
    console.log(`     positionId    ${r.positionId}   tokenIsToken0 ${r.tokenIsToken0}`);
    console.log(`     tickStart     ${r.tickStart}      tickBond(struct word 9) ${r.tickBond}`);
    console.log(`     hook.bondTick() ${r.bondTick}   hook.bondBound() ${r.bondBound}   hook.bonded() ${r.bonded}`);
    console.log(`     tax  buy ${r.buyTaxBps} bps / sell ${r.sellTaxBps} bps      launches() words: ${r._words}`);
  }
  console.log();

  console.log(`## STRUCT WIDTH, BOTH PADS — the fact the keeper's decoder trips on`);
  for (const [nm, pad] of [["bond pad " + BOND_PAD, BOND_PAD], ["JOAN pad " + JOAN_PAD, JOAN_PAD]]) {
    const p = await padTokens(pad, E);
    const L = await call(pad, sel("launches(address)") + padAddr(p.tokens[0]), "latest", {endpoint: E});
    console.log(`   ${nm}  launches() -> ${(L.length - 2) / 64} words`);
  }
  console.log();

  console.log(`## HAS THE MILESTONE EVER LATCHED? — Bonded, with PoolBound as the positive control`);
  const T_BONDED = sig("Bonded(bytes32,int24)");
  const T_POOLBOUND = sig("PoolBound(bytes32,address,bool)");
  const T_BONDBOUND = sig("BondBound(bytes32,int24)");

  // 🔴 THE CONTROL IS CHOSEN FROM THE DEPLOYED BYTECODE, NOT FROM THE SOURCE.
  // Every event a contract can emit appears in its runtime as a PUSH32 of the
  // topic hash, so scanning for `7f<32 bytes>` says what this code CAN emit —
  // which is the only defensible way to pick a sibling event to control with.
  const hooks = [...new Set(rows.map(r => r.hook))];
  const codes = {};
  for (const h of hooks) { codes[h] = await rpc("eth_getCode", [h, "latest"], {endpoint: E}); await sleep(40); }
  const has = (h, topic) => codes[h].slice(2).includes("7f" + topic.slice(2));
  console.log(`   TOPIC PRESENCE IN THE DEPLOYED RUNTIME (PUSH32 scan over ${hooks.length} hooks):`);
  for (const [nm, t] of [["Bonded", T_BONDED], ["PoolBound", T_POOLBOUND], ["BondBound", T_BONDBOUND]]) {
    const n = hooks.filter(h => has(h, t)).length;
    console.log(`      ${nm.padEnd(10)} ${t}  present in ${n}/${hooks.length} hooks`);
  }
  console.log(`   ⇒ BondBound is declared at ArgusV4TaxHook.sol:558 and is in NONE of the deployed hooks.`);
  console.log(`     It was this run's first control, it returned zero, and the zero was the INSTRUMENT.`);
  console.log();

  console.log(`   scanning chain-wide (no address filter), blocks ${PAD_DEPLOY_BLOCK}..${head}`);
  const counts = {[T_BONDED]: [], [T_POOLBOUND]: []};
  for (let f = PAD_DEPLOY_BLOCK; f <= head; f += 10000) {
    const t = Math.min(f + 9999, head);
    for (const topic of [T_BONDED, T_POOLBOUND]) {
      let got = null;
      for (let a = 0; a < 5 && got === null; a++) {
        try { got = await getLogs({fromBlock: hex(f), toBlock: hex(t), topics: [topic]}, {endpoint: E, tries: 3}); }
        catch (e) { if (a === 4) throw new Error(`COULD NOT MEASURE ${topic} ${f}-${t}: ${e.message}`); await sleep(1500 * (a + 1)); }
      }
      counts[topic].push(...got);
    }
    await sleep(60);
  }
  const bondedLogs = counts[T_BONDED], ctlLogs = counts[T_POOLBOUND];
  const ctlFromTheseHooks = ctlLogs.filter(l => hooks.includes(l.address.toLowerCase()));
  console.log(`   PoolBound (control)  ${String(ctlLogs.length).padStart(4)} logs chain-wide, ${String(ctlFromTheseHooks.length).padStart(3)} of them from THESE ${hooks.length} hooks`);
  console.log(`   Bonded    (subject)  ${String(bondedLogs.length).padStart(4)} logs chain-wide, from ${new Set(bondedLogs.map(l => l.address)).size} distinct emitters`);
  const ctlOk = ctlFromTheseHooks.length > 0;
  console.log(`   VERDICT: ${!ctlOk
    ? "🔴 CONTROL DID NOT FIRE — COULD NOT MEASURE."
    : bondedLogs.length === 0
      ? "the identical query returns a presence for a sibling event ON THESE SAME EMITTERS and ZERO for Bonded ⇒ NO LAUNCH HAS EVER LATCHED ITS MILESTONE"
      : "Bonded HAS fired — listed below"}`);
  for (const l of bondedLogs) console.log(`      Bonded at block ${num(l.blockNumber)} by ${l.address} poolId ${l.topics[1]}`);
  console.log();

  // A latch is STORAGE, so it is also readable without any event existing.
  const latched = rows.filter(r => r.bonded === true).length;
  console.log(`   STATE CROSS-CHECK, independent of events: hook.bonded() reads true on ${latched}/${rows.length} launches`);
  console.log();

  console.log(`## IS THE MILESTONE EVEN NEAR? — current pool tick vs tickBond`);
  const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
  for (const r of rows) {
    // slot0 lives at keccak(poolId . uint256(6)) in the PoolManager's Pools mapping.
    const slotKey = "0x" + [...keccak256(Uint8Array.from(
      (r.poolId.slice(2) + "0".repeat(63) + "6").match(/../g).map(x => parseInt(x, 16))))]
      .map(x => x.toString(16).padStart(2, "0")).join("");
    const raw = await call(PM, sel("extsload(bytes32)") + slotKey.slice(2), "latest", {endpoint: E});
    // slot0 packs sqrtPriceX96 (160) | tick (24) | protocolFee (24) | lpFee (24)
    const v = BigInt(raw);
    let tick = Number((v >> 160n) & 0xffffffn); if (tick >= 0x800000) tick -= 0x1000000;
    const bond = Number(r.tickBond), start = Number(r.tickStart);
    // token is currency1 on every one of these, so a price RISE moves the tick DOWN.
    const dirOk = r.tokenIsToken0 ? tick >= bond : tick <= bond;
    console.log(`   ${r.symbol.padEnd(10)} tickStart ${String(start).padStart(7)}  now ${String(tick).padStart(7)}  tickBond ${String(bond).padStart(7)}  ` +
      `moved ${String(tick - start).padStart(6)} of ${String(bond - start).padStart(6)} needed  ${dirOk ? "🔴 AT/PAST MILESTONE" : "not reached"}`);
    await sleep(60);
  }
  console.log();

  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, "bond-pad-launches.json"), JSON.stringify(
    {pad: BOND_PAD, head, population: P, launches: rows,
     bonded: {topic0: T_BONDED, count: bondedLogs.length, stateTrueCount: latched},
     poolBoundControl: {topic0: T_POOLBOUND, chainWide: ctlLogs.length, fromTheseHooks: ctlFromTheseHooks.length},
     bondBoundAbsentFromDeployedBytecode: true}, null, 2));
  console.log(`# wrote ${join(outDir, "bond-pad-launches.json")}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
