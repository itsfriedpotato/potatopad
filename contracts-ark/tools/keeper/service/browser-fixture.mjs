/** Disposable browser fixture only: no production RPC, database or keys. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import {
  createWalletClient,
  createPublicClient,
  http,
  toFunctionSelector,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
const key =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const artifact = async (name, file = name) =>
  JSON.parse(
    await readFile(
      new URL(`../../../out/${file}.sol/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
const revision = "ArgusV4HookedSplitter6",
  withPrincipal = false;
const url = "http://127.0.0.1:18568";
const old = process.env.ARC_RPC_URL;
process.env.ARC_RPC_URL = url;
const proc = spawn(
  "anvil",
  ["--port", "18568", "--chain-id", "5042", "--silent"],
  { stdio: "ignore" },
);
let spawnError;
proc.on("error", (e) => {
  spawnError = e;
});
const pc = createPublicClient({
  transport: http(url, { retryCount: 0 }),
});
const account = privateKeyToAccount(key),
  wallet = createWalletClient({ account, transport: http(url) });
try {
  for (let n = 0; ; n++) {
    if (spawnError) throw spawnError;
    try {
      await pc.getBlockNumber();
      break;
    } catch {
      if (n > 50) throw new Error("Anvil unavailable");
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const deploy = async (name, file = name, args = []) => {
    const a = await artifact(name, file);
    const hash = await wallet.deployContract({
      abi: a.abi,
      bytecode: a.bytecode.object,
      args,
      chain: null,
    });
    return (await pc.waitForTransactionReceipt({ hash })).contractAddress;
  };
  const quote = "0x3600000000000000000000000000000000000000";
  const native = revision === "ArgusV4HookedSplitter";
  const q = await artifact(
    native ? "QuoteView" : "FakeToken",
    "ArgusV4HookedSplitterCreatorClaim.t",
  );
  await pc.request({
    method: "anvil_setCode",
    params: [quote, q.deployedBytecode.object],
  });
  const impl = await deploy(
    revision,
    revision,
    revision.endsWith("7") ? [account.address, account.address, quote] : [],
  );
  const token = await deploy(
    "FakeToken",
    "ArgusV4HookedSplitterCreatorClaim.t",
  );
  const state = await deploy(
    "FakeStateView",
    "ArgusV4HookedSplitterCreatorClaim.t",
  );
  const locker = await deploy(
    "FakeLocker",
    "ArgusV4HookedSplitterCreatorClaim.t",
  );
  const splitterArtifact = await artifact(revision);
  const cloneHash = await wallet.sendTransaction({
    chain: null,
    data: `0x3d602d80600a3d3981f3363d3d373d3d3d363d73${impl.slice(2)}5af43d82803e903d91602b57fd5bf3`,
  });
  const splitter = (await pc.waitForTransactionReceipt({ hash: cloneHash }))
    .contractAddress;
  const send = async (address, abi, functionName, args) => {
    const hash = await wallet.writeContract({
      address,
      abi,
      functionName,
      args,
      chain: null,
    });
    const r = await pc.waitForTransactionReceipt({ hash });
    assert.equal(r.status, "success");
    return r;
  };
  const creator = account.address;
  await send(splitter, splitterArtifact.abi, "initialize", [
    {
      token,
      hook: state,
      locker,
      poolManager: state,
      stateView: state,
      quoteAsset: quote,
      treasury: account.address,
      creator,
      poolFee: 10000,
      tickSpacing: 200,
      quoteIsToken0: false,
      treasuryBps: 1000,
      allocation: withPrincipal ? [5000, 0, 0, 5000] : [10000, 0, 0, 0],
    },
  ]);
  await send(splitter, splitterArtifact.abi, "bindRange", [-200, 200]);
  await send(
    state,
    (await artifact("FakeStateView", "ArgusV4HookedSplitterCreatorClaim.t"))
      .abi,
    "set",
    [2n ** 97n],
  );
  if (native)
    await pc.request({
      method: "anvil_setBalance",
      params: [splitter, "0x" + (100n * 10n ** 18n).toString(16)],
    });
  else await send(quote, q.abi, "mint", [splitter, 100000000n]);

  await send(splitter, splitterArtifact.abi, "distribute", []);
  await writeFile(
    "/private/tmp/argus-fee-browser.json",
    JSON.stringify({ token, splitter, locker, quote, creator }),
  );
  const submitted = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/rpc") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const payload = JSON.parse(raw);
        if (
          process.argv.includes("--refuse-claim-simulation") &&
          payload.method === "eth_call" &&
          ["claim(address)", "claim()"].some((signature) =>
            payload.params?.[0]?.data?.startsWith(
              toFunctionSelector(signature),
            ),
          )
        ) {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: payload.id,
              error: {
                code: -32000,
                message: "Local claim simulation unavailable",
              },
            }),
          );
          return;
        }

        if (payload.method === "eth_sendTransaction")
          submitted.push(payload.params[0]);
        const upstream = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: raw,
        });
        res.setHeader("content-type", "application/json");
        res.end(await upstream.text());
        return;
      }
      if (req.url.startsWith("/api/fee-processing")) {
        res.writeHead(503);
        res.end("{}");
        return;
      }
      if (req.url === "/evidence") {
        const credited = await pc.readContract({
          address: splitter,
          abi: splitterArtifact.abi,
          functionName: "claimableQuote6",
          args: [creator],
        });
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({ submitted, remainingCredit: String(credited) }),
        );
        return;
      }
      const js = req.url === "/bundle.js";
      res.setHeader("content-type", js ? "text/javascript" : "text/html");
      res.end(
        await readFile(
          "/private/tmp/argus-fee-browser" + (js ? ".js" : ".html"),
        ),
      );
    } catch (e) {
      res.writeHead(500);
      res.end("Local fixture unavailable");
    }
  });
  await new Promise((r) => server.listen(3109, "127.0.0.1", r));
  console.log(
    "Fixture ready at http://127.0.0.1:3109; processing API returns 503.",
  );
  await new Promise((r) => {
    process.once("SIGTERM", r);
    process.once("SIGINT", r);
  });
  await new Promise((r) => server.close(r));
} finally {
  proc.kill("SIGTERM");
  if (old === undefined) delete process.env.ARC_RPC_URL;
  else process.env.ARC_RPC_URL = old;
}
