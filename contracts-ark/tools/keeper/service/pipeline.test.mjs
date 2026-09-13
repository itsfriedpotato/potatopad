import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createWalletClient, createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Store } from "./store.mjs";
import { Planner } from "./planner.mjs";
import { Executor } from "./engine.mjs";
import { Chain } from "./chain.mjs";
import { Rpc } from "../lib/rpc.mjs";
import { planSplitterDistribute } from "../lib/plan.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
const key =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const artifact = async (name, file = name) =>
  JSON.parse(
    await readFile(
      new URL(`../../../out/${file}.sol/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
for (const { revision, withPrincipal } of [
  "ArgusV4HookedSplitter",
  "ArgusV4HookedSplitter6",
  "ArgusV4HookedSplitter7",
].flatMap((revision) =>
  [false, true].map((withPrincipal) => ({ revision, withPrincipal })),
))
  test(
    revision +
      (withPrincipal ? " with retained liquidity" : "") +
      ": actual splitter: planner, durable queue, lost acknowledgment, restart, receipt, claim-for without a swap",
    { skip: !db, timeout: 120000 },
    async (t) => {
      const started = performance.now();
      const schema = "pipeline_" + randomUUID().replaceAll("-", "");
      const root = new Store(db);
      await root.pool.query(`CREATE SCHEMA ${schema}`);
      const scoped = new URL(db);
      scoped.searchParams.set("options", `-c search_path=${schema}`);
      let store = new Store(scoped.href);
      await store.migrate();
      await store.pause("test", false);
      const url = "http://127.0.0.1:18566";
      const old = process.env.ARC_RPC_URL;
      process.env.ARC_RPC_URL = url;
      const proc = spawn(
        "anvil",
        ["--port", "18566", "--chain-id", "5042", "--silent"],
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
          revision.endsWith("7")
            ? [account.address, account.address, quote]
            : [],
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
        const splitter = (
          await pc.waitForTransactionReceipt({ hash: cloneHash })
        ).contractAddress;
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
        const creator = "0x000000000000000000000000000000000000c0DE";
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
          (
            await artifact(
              "FakeStateView",
              "ArgusV4HookedSplitterCreatorClaim.t",
            )
          ).abi,
          "set",
          [2n ** 97n],
        );
        if (native)
          await pc.request({
            method: "anvil_setBalance",
            params: [splitter, "0x" + (100n * 10n ** 18n).toString(16)],
          });
        else await send(quote, q.abi, "mint", [splitter, 100000000n]);
        const launch = {
          ok: true,
          kind: "v4hooked",
          pad: account.address,
          token,
          splitter,
          locker,
          symbol: "FIX",
          quoteAsset: quote,
          quoteDecimals: 6,
          quoteSymbol: "USDC",
        };
        const config = {
          chainId: 5042,
          confirmations: 1,
          buildId: "local-pipeline",
          endpointAlias: "anvil",
          keeperAddress: account.address,
          maxGas: "10000000",
          maxGasPriceWei: "1000000000000",
        };
        const run = async ({ observer }) => {
          const rpc = new Rpc(url);
          const action = await planSplitterDistribute(rpc, launch, {
            gasPriceWei: await pc.getGasPrice(),
            gasBudgetMultiple: 100n,
            maxIdleSeconds: 21600,
          });
          await observer.discovery({
            disc: {
              padLaunches: [{ pad: account.address, launches: [launch] }],
            },
          });
          await observer.launch({ launch, actions: [action] });
          await observer.routes({ actions: [] });
          await observer.complete({
            state: {},
            out: {
              problems: [],
              launches: [launch],
              actions: [action],
              rpcCalls: rpc.calls,
            },
          });
          return 0;
        };
        const readyAt = performance.now();
        let planner = new Planner(store, config, { run });
        await planner.pass();
        assert.equal(
          (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0]
            .count,
          "1",
          JSON.stringify(
            (await store.pool.query("SELECT observations FROM fee_evaluations"))
              .rows,
          ),
        );
        const chain = new Chain(config, key),
          sendRaw = chain.sendRaw.bind(chain);
        chain.sendRaw = async (raw) => {
          await sendRaw(raw);
          throw new Error("lost acknowledgment after mining");
        };
        await assert.rejects(
          new Executor({
            store,
            chain,
            adapter: planner,
            confirmations: 1,
          }).tick(),
          /lost acknowledgment/,
        );
        const firstAttemptMs = performance.now() - readyAt;
        const pending = await store.pending(5042, chain.signer);
        assert.equal(pending.length, 1);
        assert.equal(pending[0].state, "prepared");
        const beforeNonce = await chain.nonce(chain.signer, "latest");
        const credited = await pc.readContract({
          address: splitter,
          abi: splitterArtifact.abi,
          functionName: "claimableQuote6",
          args: [creator],
        });
        assert.equal(credited, withPrincipal ? 45000000n : 90000000n);
        // Restart the application while exact signed bytes and receipt evidence remain in Postgres.
        await store.close();
        store = new Store(scoped.href);
        planner = new Planner(store, config, { run });
        chain.sendRaw = async () => {
          throw new Error(
            "restart must reconcile, never resend a mined transaction",
          );
        };
        assert.equal(
          await new Executor({
            store,
            chain,
            adapter: planner,
            confirmations: 1,
          }).tick(),
          "confirmed",
        );
        assert.equal(await chain.nonce(chain.signer, "latest"), beforeNonce);
        const outcome = (
          await store.pool.query("SELECT outcome FROM fee_attempts")
        ).rows[0].outcome;
        assert.equal(outcome.problem, undefined);
        assert.equal(
          outcome.carried.quote6,
          "0",
          "distributed carry excludes already allocated liquidity principal",
        );
        assert.equal(
          await pc.readContract({
            address: splitter,
            abi: splitterArtifact.abi,
            functionName: "pendingPrincipalQuote6",
          }),
          withPrincipal ? 45000000n : 0n,
        );
        t.diagnostic(
          JSON.stringify({
            revision,
            withPrincipal,
            firstAttemptMs: Math.round(firstAttemptMs),
            throughRecoveryMs: Math.round(performance.now() - readyAt),
            setupAndPipelineMs: Math.round(performance.now() - started),
            scope:
              "Local Anvil + durable Postgres; injected registry; not live RPC throughput",
          }),
        );
        await store.pause("test", true);
        await store.close();
        const balance = () =>
          native
            ? pc.getBalance({ address: creator })
            : pc.readContract({
                address: quote,
                abi: q.abi,
                functionName: "balanceOf",
                args: [creator],
              });
        const before = await balance();
        const receipt = await send(splitter, splitterArtifact.abi, "claim", [
          creator,
        ]);
        assert.equal(
          await balance(),
          before + credited * (native ? 10n ** 12n : 1n),
        );
        assert.equal(
          receipt.logs.filter(
            (l) => l.address.toLowerCase() === splitter.toLowerCase(),
          ).length,
          1,
          "claim emits only its withdrawal event",
        );
      } finally {
        await store.close().catch(() => {});
        proc.kill("SIGTERM");
        if (old === undefined) delete process.env.ARC_RPC_URL;
        else process.env.ARC_RPC_URL = old;
        await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
        await root.close();
      }
    },
  );
