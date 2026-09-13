/** Reproducible read-only INDEX10 replay. No send path or key is loaded. */
import { createHash } from "node:crypto";
import { writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { toFunctionSelector } from "viem";
import { Rpc } from "../lib/rpc.mjs";
import { readLaunch, readQuoteAsset } from "../lib/discover.mjs";
import { planSplitterDistribute } from "../lib/plan.mjs";
import { broadcast } from "../lib/broadcast.mjs";
import { effectivePolicy } from "./config.mjs";
import { json } from "./store.mjs";
import { redact } from "./planner.mjs";
const token = "0x12ce1f970722ca6e08364b60099b3d25c09b5434",
  splitter = "0x2d5059d60b146c792d14e7e599045f4ffea64edf";
const tx = "0x7a9912abae5d7f8154cdffa3c418caa31137019a34b7bb999e469fbd44cf2f89";
const endpoint = process.env.ARC_RPC_URL;
if (!endpoint) throw new Error("ARC_RPC_URL required");
const rpc = new Rpc(endpoint, { retries: 2, timeoutMs: 8000 });
const output = {
  scope:
    "Reproduction under documented repository defaults; not the original production keeper run",
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  dirtyTree: Boolean(
    execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8",
    }).trim(),
  ),
  sourceHash: createHash("sha256")
    .update(await readFile(new URL("./historical.mjs", import.meta.url)))
    .digest("hex"),
  settings: effectivePolicy({}),
  token,
  splitter,
  tx,
  observations: [],
  failures: [],
};
let stage = "chain-receipt";
try {
  if (Number(await rpc.send("eth_chainId", [])) !== 5042)
    throw new Error("Chain mismatch");
  const receipt = await rpc.send("eth_getTransactionReceipt", [tx]);
  if (!receipt) throw new Error("Historical receipt unavailable");
  const upper = BigInt(receipt.blockNumber);
  const block = (n) =>
    rpc.send("eth_getBlockByNumber", ["0x" + n.toString(16), false]);
  const find = async (stamp) => {
    let lo = 0n,
      hi = upper;
    while (lo < hi) {
      const m = (lo + hi + 1n) / 2n,
        b = await block(m);
      if (Number(BigInt(b.timestamp)) <= stamp) lo = m;
      else hi = m - 1n;
    }
    return lo;
  };
  for (const target of [
    "2026-09-13T16:02:00Z",
    "2026-09-13T16:25:00Z",
    "pre-transaction",
  ]) {
    try {
      stage = target + ":block-search";
      const at =
        target === "pre-transaction"
          ? upper - 1n
          : await find(Date.parse(target) / 1000);
      stage = target + ":authenticated-launch";
      const pinned = new Rpc(endpoint, {
        blockTag: at,
        retries: 2,
        timeoutMs: 8000,
      });
      const portalRead = await pinned.call(
        splitter,
        toFunctionSelector("portal()"),
      );
      if (!portalRead.ok || portalRead.ret.length !== 66)
        throw new Error("Splitter portal unavailable");
      const pad = "0x" + portalRead.ret.slice(-40),
        launch = await readLaunch(pinned, pad, "v4hooked", token);
      if (!launch.ok || launch.splitter?.toLowerCase() !== splitter)
        throw new Error("Launch/splitter mismatch");
      const quote = await readQuoteAsset(pinned, "v4hooked", launch);
      Object.assign(launch, { kind: "v4hooked", pad }, quote.fields);
      const b = await block(at),
        gasPriceWei = BigInt(
          b.baseFeePerGas ?? (await pinned.send("eth_gasPrice", [])),
        );
      stage = target + ":plan-and-rehearse";
      const action = await planSplitterDistribute(pinned, launch, {
        gasPriceWei,
        gasBudgetMultiple: 100n,
        maxIdleSeconds: 21600,
      });
      const problems = [];
      await broadcast({
        actions: [action],
        rpc: pinned,
        rehearse: true,
        quiet: true,
        problems,
      });
      output.observations.push(
        redact({
          target,
          block: String(at),
          blockHash: b.hash,
          gasPriceWei: String(gasPriceWei),
          gasPolicy:
            "historical base fee (or endpoint gas price if absent), not original run gas setting",
          action,
          problems,
        }),
      );
    } catch (error) {
      output.failures.push({
        target,
        stage,
        errorType: error.name,
        code: error.code ?? null,
      });
    }
  }
  output.status =
    output.failures.length ||
    output.observations.some(
      (o) =>
        !o.action?.ok ||
        !o.action.act ||
        o.problems.length ||
        o.action.rehearsed?.length !== 1,
    )
      ? "incomplete"
      : "complete";
} catch {
  output.status = "incomplete";
  output.failureStage = stage;
  output.reason =
    "Historical RPC or authenticated launch data unavailable; no success inferred";
}
await writeFile(
  process.env.FEE_REPLAY_OUT ?? "fee-historical-replay.json",
  json(output) + "\n",
);
console.log(
  JSON.stringify({
    event: "historical-replay",
    status: output.status,
    observations: output.observations.length,
  }),
);
if (output.status !== "complete") process.exitCode = 1;
