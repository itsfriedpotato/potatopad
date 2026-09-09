#!/usr/bin/env node
/**
 * TWO - has anything happened since the launch?
 *
 * Counts EVERY log emitted by each address in the JOAN object graph from the
 * launch block to head, in 10,000-block windows (the endpoint's hard cap,
 * measured: a 100,000 window returns -32614 "limited to a 10,000 range").
 *
 * 🔴 A ZERO HERE IS A FINDING ONLY IF THE INSTRUMENT CAN RETURN NON-ZERO.
 * `--control` runs the identical function against the v3 line's ARCASH.
 */
import {fileURLToPath} from "node:url";
import {rpc, getLogs, hex, num, ENDPOINTS, sleep} from "./rpc.mjs";
import {sig, ep} from "./graph.mjs";

export const WINDOW = 10000;

export const EVENTS = {};
for (const s of [
  "Transfer(address,address,uint256)", "Approval(address,address,uint256)",
  "PoolBound(bytes32,address,bool)", "BondBound(bytes32,int24)", "Bonded(bytes32,int24)",
  "SnipeTaxApplied(uint256,uint256,uint256)", "TaxTaken(address,uint256,bool,bool)",
  "Initialized(address,address,address)", "PositionBound(uint256,address,bytes32)",
  "FeesCollected(address,uint256,uint256)",
  "PrincipalAdded(uint128,uint128,uint256,uint256)", "PrincipalAddFailed(uint256,uint256)",
  "Forwarded(address,uint256)", "ForwardFailed(address,uint256)",
  "RangeBound(int24,int24)", "Distributed(uint256,uint256,uint256,uint256)",
  "Paid(address,address,uint256)", "PayFailed(address,address,uint256)",
  "Claimed(address,address,uint256)", "Burned(uint256)", "BurnFailed(uint256)",
  "DividendFunded(address,uint256)", "DividendFundFailed(address,uint256)",
  "DividendDeliveredUnsynced(address,uint256)",
  "Netted(bool,uint256,uint256,uint160,bool)", "NettingSwapFailed(bool,uint256)",
  "NettingBuyDeferred(uint256,uint256)", "UnclaimedLegCarried(bool,uint256)",
  "PrincipalDelivered(uint256,uint256,uint128)", "PrincipalParked(uint256,uint256)",
  "DividendRerouted(uint16,bytes32)",
  "ShareSyncFailed(address)", "RewardTrackerCreated(address,uint8,address)",
  "ShareUpdated(address,uint256,uint256)", "Deposited(uint256,uint256)",
  "DepositHeld(uint256,uint256)", "DepositHeldReleased(uint256,uint256)",
  "PayFailed(address,uint256)", "Excluded(address)",
  "StrandedProbed(address,uint256,uint256)", "StrandedRedistributed(address,uint256,uint256)",
  "TokenCreated(address,address,string,string,bytes32,string,string,string,string)",
  "CurveOpened(address,bytes32,address,uint256,uint128,int24,int24)",
  "PartsDeployed(address,address,address,address)",
  "DevBuy(address,address,uint256,uint256)",
  "FeeConfigured(address,address,uint16,uint16,uint16,uint16,uint16,uint16,uint16,uint16)",
  // Uniswap v4 core
  "Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)",
  "Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)",
  "ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)",
  "Donate(bytes32,address,uint256,uint256)",
  // v3 line (positive control)
  "Swap(address,address,int256,int256,uint160,uint128,int24)",
  "Collect(address,address,int24,int24,uint128,uint128)",
  "Mint(address,address,int24,int24,uint128,uint256,uint256)",
  "Burn(address,int24,int24,uint128,uint256,uint256)",
]) EVENTS[sig(s)] = s;

export async function countLogs(address, fromBlock, toBlock, {E = ep(), topics} = {}) {
  const byTopic = new Map();
  let total = 0, firstBlock = null, lastBlock = null;
  const windows = [];
  for (let f = fromBlock; f <= toBlock; f += WINDOW) {
    const t = Math.min(f + WINDOW - 1, toBlock);
    const filter = {fromBlock: hex(f), toBlock: hex(t)};
    if (address) filter.address = address;
    if (topics) filter.topics = topics;
    // Paced, and on a rate limit it FAILS OVER to the second endpoint before
    // giving up. A window that could not be read must never be counted as zero.
    let logs;
    try { logs = await getLogs(filter, {endpoint: E}); }
    catch (e) {
      await sleep(2500);
      const alt = ENDPOINTS.find(u => u !== E) ?? E;
      try { logs = await getLogs(filter, {endpoint: alt, tries: 6}); }
      catch (e2) { throw new Error(`COULD NOT MEASURE window ${f}-${t}: ${e.message} | fallback ${alt}: ${e2.message}`); }
    }
    await sleep(150);
    windows.push([f, t, logs.length]);
    for (const l of logs) {
      total++;
      const b = num(l.blockNumber);
      if (firstBlock === null || b < firstBlock) firstBlock = b;
      if (lastBlock === null || b > lastBlock) lastBlock = b;
      const t0 = l.topics[0] ?? "(anonymous)";
      byTopic.set(t0, (byTopic.get(t0) ?? 0) + 1);
    }
  }
  return {total, byTopic, firstBlock, lastBlock, windows};
}

export function report(label, r, indent = "  ") {
  console.log(`${indent}${label.padEnd(46)} ${String(r.total).padStart(7)} logs` +
    (r.total ? `   blocks ${r.firstBlock}..${r.lastBlock}` : `   ZERO`));
  for (const [t0, c] of [...r.byTopic.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`${indent}    ${String(c).padStart(6)}  ${EVENTS[t0] ?? t0}`);
  }
}
