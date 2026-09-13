/** Read-only cold/warm registry benchmark. Never loads a database or signer. */
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { Rpc } from "../lib/rpc.mjs";
import { discover } from "../lib/discover.mjs";
import { verifySnapshot, redact } from "./planner.mjs";
const [file, blockArg] = process.argv.slice(2);
if (!file)
  throw Error("Usage: node discovery-benchmark.mjs OUTPUT.json [BLOCK]");
const headRpc = new Rpc(process.env.ARC_RPC_URL);
if (Number(await headRpc.send("eth_chainId", [])) !== 5042)
  throw Error("Chain mismatch");
const at =
  blockArg === undefined ? await headRpc.headBlockNumber() : BigInt(blockArg);
if (at < 0n) throw Error("Invalid block");
const block = await headRpc.send("eth_getBlockByNumber", [
  "0x" + at.toString(16),
  false,
]);
if (!block?.hash) throw Error("Block unavailable");
const seedBytes = await readFile(new URL("../pads.json", import.meta.url));
const seed = JSON.parse(seedBytes);
const hashes = {};
for (const path of [
  "../lib/discover.mjs",
  "../lib/rpc.mjs",
  "./discovery-benchmark.mjs",
])
  hashes[path] = createHash("sha256")
    .update(await readFile(new URL(path, import.meta.url)))
    .digest("hex");
const report = {
  scope:
    "Read-only same-block cold/warm discovery; not production peak or finality certification",
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  dirtyTree: !!execFileSync(
    "git",
    ["status", "--porcelain", "--untracked-files=no"],
    { encoding: "utf8" },
  ).trim(),
  sourceHashes: hashes,
  seedHash: createHash("sha256").update(seedBytes).digest("hex"),
  block: String(at),
  hash: block.hash,
  endpointAlias: headRpc.safeUrl,
  passes: [],
};
let state = {};
for (const mode of ["cold", "warm"]) {
  const rpc = new Rpc(process.env.ARC_RPC_URL, {
    blockTag: at,
    cacheReads: true,
  });
  const start = Date.now(),
    pages = [];
  const timer = setInterval(
    () =>
      console.log(
        JSON.stringify({
          mode,
          elapsedMs: Date.now() - start,
          calls: rpc.calls,
          cacheHits: rpc.cacheHits,
        }),
      ),
    30000,
  );
  try {
    const result = await discover(rpc, seed, state, {
      incremental: true,
      onPad: async (p) => {
        pages.push({
          pad: p.pad,
          launches: p.launches?.length ?? 0,
          ok: p.ok,
          elapsedMs: Date.now() - start,
          calls: rpc.calls,
        });
      },
    });
    await verifySnapshot(headRpc, at, block.hash);
    state = {
      launchHighWater: result.launchHighWater,
      discoveredPads: result.discoveredPads,
      deployerHighWater: Object.fromEntries(
        result.walks.map((w) => [
          w.deployer.toLowerCase(),
          w.nextNonce ?? w.nonce,
        ]),
      ),
    };
    report.passes.push({
      mode,
      elapsedMs: Date.now() - start,
      calls: rpc.calls,
      cacheHits: rpc.cacheHits,
      rateLimited: rpc.rateLimited,
      transportFailures: rpc.transportFailures,
      pages,
      result,
    });
    await writeFile(file, JSON.stringify(redact(report), null, 2) + "\n");
    console.log(
      JSON.stringify({
        mode,
        done: true,
        elapsedMs: Date.now() - start,
        calls: rpc.calls,
        cacheHits: rpc.cacheHits,
        problems: result.problems.length,
      }),
    );
  } catch (e) {
    report.failure = { mode, name: e.name, code: e.code };
    await writeFile(file, JSON.stringify(redact(report), null, 2) + "\n");
    throw e;
  } finally {
    clearInterval(timer);
  }
}
