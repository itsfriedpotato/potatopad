import { failureInfo } from "./failure.mjs";
import { restoreHistory } from "../lib/history.mjs";
/** Read-only production-reader timing. No Store, signer, or send path. */
import { readFile, writeFile, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { runKeeper } from "../keeper.mjs";
import { Rpc } from "../lib/rpc.mjs";
import { verifySnapshot, redact } from "./planner.mjs";
import { effectivePolicy } from "./config.mjs";
const [mode, file, cacheFile, blockArg] = process.argv.slice(2);
if (!["target", "full"].includes(mode) || !file)
  throw Error(
    "Usage: planning-benchmark.mjs target|full OUTPUT.json [DISCOVERY_REPORT.json] [BLOCK]",
  );
const fullDeadlineMs = Number(process.env.FEE_BENCH_FULL_MS ?? 600000);
if (
  !Number.isSafeInteger(fullDeadlineMs) ||
  fullDeadlineMs < 60000 ||
  fullDeadlineMs > 600000
)
  throw Error("Full benchmark deadline must be 60000..600000 ms");
const endpoint = process.env.ARC_RPC_URL;
if (!endpoint) throw Error("ARC_RPC_URL required");
const allowed = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getTransactionCount",
  "eth_call",
  "eth_estimateGas",
  "eth_getLogs",
  "eth_gasPrice",
  "eth_getBalance",
]);
const originalFetch = globalThis.fetch;
let requests = 0;
const methods = {};
globalThis.fetch = async (input, init) => {
  if (String(input) !== endpoint) throw Error("Benchmark endpoint mismatch");
  const p = JSON.parse(init.body);
  if (!allowed.has(p.method))
    throw Error("Benchmark refuses RPC method " + p.method);
  requests++;
  methods[p.method] = (methods[p.method] ?? 0) + 1;
  return originalFetch(input, init);
};
const sourceHashes = {};
for (const p of [
  "../keeper.mjs",
  "../lib/history.mjs",
  "../lib/rpc.mjs",
  "./planner.mjs",
  "../lib/discover.mjs",
  "./planning-benchmark.mjs",
  "./failure.mjs",
])
  sourceHashes[p] = createHash("sha256")
    .update(await readFile(new URL(p, import.meta.url)))
    .digest("hex");
const rpc = new Rpc(endpoint);
if (Number(await rpc.send("eth_chainId", [])) !== 5042)
  throw Error("Chain mismatch");
const at = blockArg ? BigInt(blockArg) : await rpc.headBlockNumber();
const b = await rpc.send("eth_getBlockByNumber", [
  "0x" + at.toString(16),
  false,
]);
if (!b?.hash) throw Error("No block hash");
const report = {
  scope:
    "Read-only pinned production keeper readers; no database or signer. Defaults, not deployed settings. Not a production peak or finality certification.",
  mode,
  fullDeadlineMs,
  rpcMinIntervalMs: rpc.minIntervalMs,
  selectedAction: process.env.FEE_BENCH_SELECTED === "1",
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  block: String(at),
  hash: b.hash,
  policy: effectivePolicy({}),
  sourceHashes,
  sourceBinding:
    "Hashes captured before RPC work; working tree may contain uncommitted changes.",
  passes: [],
};
let state = {};
if (mode === "full") {
  if (!cacheFile)
    throw Error(
      "Full benchmark requires prior discovery evidence for canonical provenance",
    );
  const cache = JSON.parse(await readFile(cacheFile, "utf8"));
  await verifySnapshot(rpc, BigInt(cache.block), cache.hash);
  const result = cache.passes[0].result;
  state = {
    discoveredPads: result.discoveredPads,
    deployerHighWater: Object.fromEntries(
      result.walks.map((w) => [
        w.deployer.toLowerCase(),
        w.nextNonce ?? w.nonce,
      ]),
    ),
  };
  report.cacheAnchor = { block: cache.block, hash: cache.hash };
}
const historyFile = process.env.FEE_BENCH_HISTORY;
const historyRows = new Map();
if (historyFile) {
  let prior;
  try {
    prior = JSON.parse(await readFile(historyFile, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  for (const row of prior?.rows ?? []) historyRows.set(row.state.key, row);
  Object.assign(
    state,
    await restoreHistory(rpc, [...historyRows.values()], at),
  );
}
const checkpoint = historyFile
  ? async ({ key, value }) => {
      await verifySnapshot(rpc, at, b.hash);
      historyRows.set(key, {
        block_number: String(at),
        block_hash: b.hash,
        state: { key, value },
      });
      await writeFile(
        historyFile + ".tmp",
        JSON.stringify({ rows: [...historyRows.values()] }),
      );
      await rename(historyFile + ".tmp", historyFile);
      report.historyCheckpointCount = historyRows.size;
    }
  : undefined;
const cases =
  mode === "full"
    ? [{ name: "full-planner", holders: true }]
    : [
        {
          name: "INDEX10 collect",
          pad: "0xA5628A11c412596E1f63b75a2C0284F843C549d6",
          token: "0x12ce1f970722ca6e08364b60099b3d25c09b5434",
          index: 152,
          action: "collect",
        },
        {
          name: "INDEX10 splitter",
          pad: "0xA5628A11c412596E1f63b75a2C0284F843C549d6",
          token: "0x12ce1f970722ca6e08364b60099b3d25c09b5434",
          index: 152,
          action: "splitter-distribute",
        },
        {
          name: "ARGUS collect",
          pad: "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A",
          token: "0xece5ca8bf9220718e5727754026757512212cb3c",
          index: 0,
          action: "collect",
        },
        {
          name: "INDEX10 holder scan",
          pad: "0xA5628A11c412596E1f63b75a2C0284F843C549d6",
          token: "0x12ce1f970722ca6e08364b60099b3d25c09b5434",
          index: 152,
          action: "distribute",
          holders: true,
        },
      ];
const save = async () => {
  report.sourcesUnchanged = true;
  for (const [p, hash] of Object.entries(sourceHashes)) {
    const current = createHash("sha256")
      .update(await readFile(new URL(p, import.meta.url)))
      .digest("hex");
    if (current !== hash) report.sourcesUnchanged = false;
  }
  return writeFile(
    file,
    JSON.stringify(
      { ...report, requests, methods },
      (_, v) => (typeof v === "bigint" ? String(v) : v),
      2,
    ) + "\n",
  );
};
for (const target of cases) {
  const started = Date.now(),
    before = requests;
  const pass = {
    name: target.name,
    completed: false,
    launchesEvaluated: 0,
    discoveredLaunches: 0,
    actions: [],
  };
  report.passes.push(pass);
  const timer = setInterval(
    () =>
      console.log(
        JSON.stringify({
          name: target.name,
          elapsedMs: Date.now() - started,
          requests: requests - before,
          launchesEvaluated: pass.launchesEvaluated,
          discoveredLaunches: pass.discoveredLaunches,
        }),
      ),
    30000,
  );
  const deadline = setTimeout(
    async () => {
      pass.timeout = true;
      pass.elapsedMs = Date.now() - started;
      pass.requests = requests - before;
      await save();
      process.exit(2);
    },
    mode === "full" ? fullDeadlineMs : 180000,
  );
  try {
    const result = await runKeeper({
      argv: [
        "--at-block",
        String(at),
        ...(target.holders ? ["--holders"] : []),
      ],
      initialState: structuredClone(state),
      ...(mode === "target"
        ? {
            targetLaunch: target,
            launchFilter: target.token,
            ...(process.env.FEE_BENCH_SELECTED === "1"
              ? { actionFilter: target.action }
              : {}),
          }
        : {}),
      observer: {
        checkpoint,
        discovery: async ({ disc }) => {
          pass.discoveredLaunches = disc.padLaunches.reduce(
            (n, p) => n + (p.launches?.length ?? 0),
            0,
          );
          pass.discoveryMs = Date.now() - started;
          await save();
        },
        launch: async ({ actions }) => {
          pass.launchesEvaluated++;
          if (!pass.firstEvaluationMs)
            pass.firstEvaluationMs = Date.now() - started;
          pass.actions.push(...redact(actions));
        },
        routes: async ({ actions }) => pass.actions.push(...redact(actions)),
        complete: async ({ out }) => {
          pass.rpcCalls = out.rpcCalls;
          pass.rpcCacheHits = out.rpcCacheHits;
          pass.retryableRpcErrors = out.rpcRateLimited;
          pass.transportFailures = out.rpcTransportFailures;
          pass.problems = out.problems;
        },
      },
    });
    await verifySnapshot(rpc, at, b.hash);
    pass.completed = true;
    pass.exitCode = result;
  } catch (e) {
    pass.error = redact({ message: e.message }).message;
    pass.failure = failureInfo(e);
  } finally {
    clearInterval(timer);
    clearTimeout(deadline);
    pass.elapsedMs = Date.now() - started;
    pass.requests = requests - before;
    await save();
    console.log(JSON.stringify({ ...pass, actions: pass.actions.length }));
  }
}

// A partial/error report must not look like a successful benchmark to a runner.
if (
  !report.sourcesUnchanged ||
  report.passes.some((p) => !p.completed || p.exitCode !== 0)
)
  process.exitCode = 1;
