/** No signer, Store, job queue or transaction path. One public RPC pacer. */
import { readFile, writeFile, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Rpc } from "../lib/rpc.mjs";
import { restoreHistory } from "../lib/history.mjs";
import { verifySnapshot } from "./planner.mjs";
import { registryPopulation, catchupRound } from "./catchup.mjs";
import { failureInfo } from "./failure.mjs";
const [discoveryFile, historyFile, outputFile] = process.argv.slice(2);
if (!discoveryFile || !historyFile || !outputFile ||
    new Set([discoveryFile, historyFile, outputFile].map(p => resolve(p))).size !== 3)
  throw Error("Usage: catchup-benchmark.mjs DISCOVERY.json HISTORY.json OUTPUT.json (distinct paths)");
const duration = Number(process.env.FEE_BENCH_FULL_MS ?? 600000);
if (!Number.isSafeInteger(duration) || duration < 60000 || duration > 600000)
  throw Error("Catch-up deadline must be 60000..600000ms");
const sourceHashes = {};
for (const p of ["./catchup.mjs", "./catchup-benchmark.mjs", "../lib/rpc.mjs", "../lib/discover.mjs", "../lib/history.mjs", "../lib/holders.mjs", "./planner.mjs"])
  sourceHashes[p] = createHash("sha256").update(await readFile(new URL(p, import.meta.url))).digest("hex");
const input = await readFile(discoveryFile), discovery = JSON.parse(input);
const launches = registryPopulation(discovery), at = BigInt(discovery.block);
const endpoint = process.env.ARC_RPC_URL;
if (!endpoint) throw Error("ARC_RPC_URL required");
const originalFetch = globalThis.fetch;
const methods = {};
globalThis.fetch = async (url, init) => {
  const payload = JSON.parse(init.body);
  if (String(url) !== endpoint || !["eth_chainId", "eth_call", "eth_getCode", "eth_getLogs", "eth_getBlockByNumber"].includes(payload.method))
    throw Error("Read-only catch-up request refused");
  methods[payload.method] = (methods[payload.method] ?? 0) + 1;
  return originalFetch(url, init);
};
const rpc = new Rpc(endpoint, { blockTag: at, cacheReads: true });
const started = Date.now(), report = { scope: "Pinned read-only production history routines, no payment eligibility or production peak certification", block: String(at), hash: discovery.hash, inputHash: createHash("sha256").update(input).digest("hex"), sourceHashes, population: launches.length, rpcMinIntervalMs: rpc.minIntervalMs, rounds: [], complete: false };
const rows = new Map();
let offset = 0;
const save = async () => {
  report.elapsedMs = Date.now() - started;
  report.requests = rpc.calls;
  report.methods = methods;
  report.cacheHits = rpc.cacheHits;
  report.checkpointCount = rows.size;
  report.nextOffset = offset;
  report.sourcesUnchanged = true;
  for (const [p, hash] of Object.entries(sourceHashes))
    if (createHash("sha256").update(await readFile(new URL(p, import.meta.url))).digest("hex") !== hash)
      report.sourcesUnchanged = false;
  await writeFile(outputFile, JSON.stringify(report, null, 2) + "\n");
};
// A stuck provider must leave an incomplete report, even before the first round.
const timer = setTimeout(async () => {
  report.timeout = true;
  await save();
  process.exit(2);
}, duration);
const progress = setInterval(() => console.log(JSON.stringify({ elapsedMs: Date.now()-started, requests: rpc.calls, checkpoints: rows.size, rounds: report.rounds.length })), 30000);
try {
  if (Number(await rpc.send("eth_chainId", [])) !== 5042) throw Error("Chain mismatch");
  await verifySnapshot(rpc, at, discovery.hash);
  let prior;
  try { prior = JSON.parse(await readFile(historyFile, "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  for (const row of prior?.rows ?? []) {
    // A replay must not overwrite more recent durable progress with an older
    // snapshot. Use a separate history file when deliberately rewinding.
    if (BigInt(row.block_number) > at || rows.has(row.state?.key))
      throw Error("Future or duplicate history checkpoint");
    rows.set(row.state.key, row);
  }
  if (prior?.catchup?.inputHash === report.inputHash && Number.isSafeInteger(prior.catchup.offset) && prior.catchup.offset >= 0 && prior.catchup.offset < launches.length)
    offset = prior.catchup.offset;
  const state = await restoreHistory(rpc, [...rows.values()], at);
  const persist = async () => {
    await verifySnapshot(rpc, at, discovery.hash);
    await writeFile(historyFile + ".tmp", JSON.stringify({ rows: [...rows.values()], catchup: { inputHash: report.inputHash, offset } }));
    await rename(historyFile + ".tmp", historyFile);
  };
  const checkpoint = async ({ key, value }) => {
    rows.set(key, { block_number: String(at), block_hash: discovery.hash, state: { key, value } });
    await persist();
  };
  do {
    const result = await catchupRound(rpc, launches, at, state, { checkpoint,
      offset, shouldStop: () => Date.now() - started > duration - 5000,
      onProgress: async next => { offset = next; await persist(); report.visits = (report.visits ?? 0) + 1; } });
    report.rounds.push(result);
    offset = result.nextOffset;
    await verifySnapshot(rpc, at, discovery.hash);
    report.complete = result.completePopulation;
    await save();
    console.log(JSON.stringify(result));
    if (!result.examined || result.unavailable) break;
  } while (!report.complete && Date.now() - started < duration - 5000);
} catch (e) {
  report.failure = failureInfo(e);
  report.error = "Catch-up or canonical validation failed; no completeness claim";
  report.complete = false;
} finally {
  clearTimeout(timer); clearInterval(progress);
  await save();
}
if (!report.complete || !report.sourcesUnchanged) process.exitCode = 2;
