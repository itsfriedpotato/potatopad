import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "./store.mjs";
import { Discovery } from "./discovery.mjs";
import { Planner, launchId } from "./planner.mjs";
import { Executor } from "./engine.mjs";
import { SEL, TOPIC } from "../lib/abi.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
const address = "0x" + "1".repeat(40),
  hash = "0x" + "2".repeat(64);
const words = (...xs) =>
  "0x" + xs.map((x) => BigInt(x).toString(16).padStart(64, "0")).join("");
test(
  "combined discovery/evaluation/queue/revalidation: delayed RPC, shared conversions, holder jobs and carried fees",
  { skip: !db, timeout: 300000 },
  async (t) => {
    const root = new Store(db),
      schema = "workload_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const scoped = new URL(db);
    scoped.searchParams.set("options", `-c search_path=${schema}`);
    const store = new Store(scoped.href);
    let calls = 0;
    const population = Number(process.env.FEE_MODEL_LAUNCHES ?? 36);
    assert.ok(
      Number.isInteger(population) &&
        population > 0 &&
        population <= 300 &&
        population % 3 === 0,
    );
    const latencyMs = Number(process.env.FEE_MODEL_RPC_MS ?? 10),
      delay = async (value) => {
        calls++;
        await new Promise((r) => setTimeout(r, latencyMs));
        return value;
      };
    assert.ok(Number.isFinite(latencyMs) && latencyMs >= 0 && latencyMs <= 250);
    const rpc = {
      headBlockNumber: () => delay(100n),
      send: (m) => delay(m === "eth_chainId" ? "0x13b2" : { hash }),
      getLogsPaged: () => delay([]),
    };
    const config = {
      chainId: 5042,
      confirmations: 1,
      buildId: "modeled-local-workload",
      endpointAlias: "fixture",
    };
    const launches = Array.from({ length: population }, (_, index) => ({
      ok: true,
      pad: address,
      token: "0x" + (index + 10).toString(16).padStart(40, "0"),
      index,
      kind: "v4hooked",
      splitter: address,
      locker: address,
      tracker: address,
    }));
    const plan = (l) => {
      const action = ["splitter-distribute", "distribute", "convert"][
        l.index % 3
      ];
      return {
        kind: l.kind,
        action,
        ok: true,
        act: true,
        token: l.token,
        locker: address,
        tracker: address,
        splitter: address,
        forwarder: "0x" + "5".repeat(40),
        from: address,
        routeKey: `${"0x" + "5".repeat(40)}:shared`,
        minOut: 1n,
        cost: 0n,
        calldata:
          action === "convert"
            ? SEL.forwarderConvert +
              address.slice(2).padStart(64, "0") +
              words(10, 1).slice(2)
            : action === "distribute"
              ? ["0x12345678", "0x23456789"]
              : "0x12345678",
      };
    };
    const run = async ({ observer, targetLaunch, argv, actionFilter }) => {
      const selected = targetLaunch
        ? launches.filter((l) => l.token === targetLaunch.token)
        : launches;
      if (targetLaunch) {
        assert.equal(actionFilter, plan(selected[0]).action);
        assert.equal(argv.includes("--holders"), actionFilter === "distribute");
      }
      await delay(null);
      await observer.discovery({
        disc: { padLaunches: [{ pad: address, launches: selected }] },
      });
      const routes = [];
      for (const l of selected) {
        await delay(null);
        const a = plan(l);
        if (a.action === "convert") routes.push(a);
        await observer.launch({
          launch: l,
          actions: a.action === "convert" ? [] : [a],
        });
      }
      await observer.routes({ actions: routes });
      await observer.complete({
        state: {},
        out: {
          problems: [],
          launches: selected,
          actions: selected.map(plan),
          rpcCalls: calls,
        },
      });
      return 0;
    };
    try {
      await store.migrate();
      await store.pause("test", false);
      const start = performance.now();
      const discovery = new Discovery(store, config, {
        rpc,
        rpcFactory: () => rpc,
        seed: { pads: [address], deployers: [] },
        discoverFn: async (_r, _s, _st, { onPad }) => {
          for (let i = 0; i < launches.length; i += 6) {
            await delay(null);
            await onPad({
              pad: address,
              ok: true,
              launches: launches.slice(i, i + 6),
            });
          }
          return {
            pads: [],
            padLaunches: [],
            walks: [],
            problems: [],
            discoveredPads: {},
            launchHighWater: { [address]: population },
          };
        },
      });
      assert.equal(await discovery.pass(), "complete");
      const discoveredMs = performance.now() - start;
      assert.equal(
        (await store.pool.query("SELECT count(*) FROM fee_launches")).rows[0]
          .count,
        String(population),
      );
      const planner = new Planner(store, config, { rpc, run });
      await planner.pass();
      const evaluatedMs = performance.now() - start;
      assert.equal(
        (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0].count,
        String(population),
      );
      let nonce = 0n,
        prepared,
        activePlan;
      const receipts = new Map(),
        attemptTimes = [];
      const chain = {
        id: 5042,
        signer: address,
        rpc: { call: () => delay({ ok: true, ret: words(10, 10) }) },
        nonce: () => delay(nonce),
        head: () => delay(102),
        block: () => delay({ hash }),
        receipt: (h) => delay(receipts.get(h)),
        prepare: async (call) => {
          await delay(null);
          const h = words(nonce + 1n);
          prepared = { hash: h, raw: h, calldataHash: h };
          return prepared;
        },
        sendRaw: async (raw) => {
          await delay(null);
          assert.equal(raw, prepared.raw);
          nonce++;
          attemptTimes.push(performance.now() - start);
          const topic =
            activePlan.action === "convert"
              ? TOPIC.converted
              : activePlan.action === "splitter-distribute"
                ? TOPIC.distributed
                : TOPIC.paid;
          receipts.set(prepared.hash, {
            status: "0x1",
            blockNumber: "0x64",
            blockHash: hash,
            transactionHash: prepared.hash,
            logs: [{ address, topics: [topic], data: words(10, 0, 5, 0) }],
          });
          return prepared.hash;
        },
      };
      const adapter = {
        replan: async (job) => (activePlan = await planner.replan(job)),
      };
      const executor = new Executor({
        store,
        chain,
        adapter,
        confirmations: 1,
      });
      for (let i = 0; i < launches.length; i++) {
        assert.equal(
          await executor.tick(),
          "broadcast",
          JSON.stringify(
            (
              await store.pool.query(
                "SELECT action,state,reason FROM fee_jobs WHERE state!='complete' ORDER BY updated_at DESC LIMIT 3",
              )
            ).rows,
          ),
        );
        assert.equal(await executor.tick(), "confirmed");
      }
      const rows = (
        await store.pool.query(
          "SELECT j.plan,a.outcome FROM fee_attempts a JOIN fee_jobs j ON j.id=a.job_id",
        )
      ).rows;
      assert.equal(rows.length, population);
      assert.equal(rows.filter((r) => r.outcome.problem).length, 0);
      assert.equal(
        rows.filter((r) => r.outcome.carried?.quote6 === "5").length,
        population / 3,
      );
      assert.equal(
        rows.filter((r) => r.plan.action === "convert").length,
        population / 3,
      );
      assert.equal(
        rows.filter((r) => r.plan.action === "distribute").length,
        population / 3,
      );
      assert.equal(
        await executor.tick(),
        "idle",
        "carried repeats must respect delay",
      );
      t.diagnostic(
        JSON.stringify({
          launches: population,
          actionMix: `${population / 3} splitter / ${population / 3} holder / ${population / 3} shared-route conversions`,
          modeledRpcDelayMs: latencyMs,
          calls,
          discoveredMs: Math.round(discoveredMs),
          evaluatedMs: Math.round(evaluatedMs),
          firstAttemptP95Ms: Math.round(
            attemptTimes[Math.ceil(attemptTimes.length * 0.95) - 1],
          ),
          allConfirmedMs: Math.round(performance.now() - start),
          scope:
            "Real Postgres and service stages; injected chain/plans/receipts; not contract or production capacity proof",
        }),
      );
    } finally {
      await store.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);
