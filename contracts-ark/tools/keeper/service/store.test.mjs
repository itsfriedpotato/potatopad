import { pruneEvaluations } from "./retention.mjs";
import { Monitor, overview } from "./monitoring.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store, publicSettings } from "./store.mjs";
import { Executor, evidenceReceipt } from "./engine.mjs";
import { receiptOutcome, carriedFromReceipt } from "../lib/broadcast.mjs";
import { TOPIC } from "../lib/abi.mjs";
import { runKeeper } from "../keeper.mjs";
import { redact, Planner } from "./planner.mjs";
import { Discovery } from "./discovery.mjs";
import { serve } from "./server.mjs";
import { once } from "node:events";
import { refreshAlerts, notifyAlerts } from "./operations.mjs";
const url = process.env.FEE_TEST_DATABASE_URL;
const addr = "0x" + "1".repeat(40),
  hash = "0x" + "2".repeat(64);
test("lookalike token logs cannot prove splitter progress or carry", () => {
  const plan = { action: "splitter-distribute", splitter: addr };
  const log = {
    address: "0x" + "9".repeat(40),
    topics: [TOPIC.distributed],
    data:
      "0x" + Array.from({ length: 4 }, () => "1".padStart(64, "0")).join(""),
  };
  const r = { logs: [log] };
  assert.equal(
    receiptOutcome(plan, r).problem,
    undefined,
    "old unfiltered decoder accepts spoof",
  );
  assert.equal(receiptOutcome(plan, evidenceReceipt(plan, r)).problem, true);
  assert.equal(carriedFromReceipt(evidenceReceipt(plan, r)), null);
  const valid = evidenceReceipt(plan, {
    logs: [log, { ...log, address: addr }],
  });
  assert.equal(receiptOutcome(plan, valid).problem, undefined);
  assert.equal(carriedFromReceipt(valid).quote6, 1n);
});
test("public settings cannot serialize credentials", () => {
  const s = publicSettings({
    endpointAlias: "archive-a",
    rpcUrl: "https://secret",
    privateKey: "secret",
    chainId: 5042,
  });
  assert.equal(JSON.stringify(s).includes("secret"), false);
  assert.throws(() =>
    publicSettings({ endpointAlias: "https://user:pass@host" }),
  );
});
test("observer cannot arm the old sender", async () => {
  await assert.rejects(
    runKeeper({ argv: ["--send"], observer: {} }),
    /read-only/,
  );
});
test("reports redact nested endpoint credentials and private key fields", () => {
  assert.deepEqual(
    redact({
      rows: [{ why: "bad https://rpc/a?secret=1", privateKey: "secret" }],
    }),
    { rows: [{ why: "bad [endpoint]" }] },
  );
});
test(
  "Postgres durable queue and recovery boundaries",
  { skip: !url },
  async (t) => {
    const root = new Store(url);
    const schema = "queue_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const scoped = new URL(url);
    scoped.searchParams.set("options", `-c search_path=${schema}`);
    const s = new Store(scoped.href);
    await s.migrate();
    const reset = async () => {
      await s.pool.query(
        "TRUNCATE fee_workers,fee_attempts,fee_jobs,fee_evaluations,fee_launches,fee_runs,fee_audit CASCADE",
      );
      await s.pause("test", false);
    };
    const launch = async (id) => {
      await s.launch({
        id,
        chainId: 5042,
        pad: addr,
        token: "0x" + id.padStart(40, "0"),
        kind: "hooked",
        discoveredBlock: 1,
      });
    };
    const job = async (id = "1") => {
      await launch(id);
      return s.enqueue({
        launch: id,
        action: "collect",
        plan: { action: "collect", locker: addr },
      });
    };
    try {
      await t.test(
        "monitor records early failures, funding refusal, recovery and safe searchable data",
        async () => {
          await reset();
          await job();
          const m = new Monitor(
            s,
            { chainId: 5042, buildId: "test", endpointAlias: "local" },
            "executor",
          );
          await assert.rejects(
            m.run(async () => {
              throw new Error("https://secret-rpc/key");
            }),
            /secret/,
          );
          let rows = (await overview(s, 5042)).workers;
          assert.equal(rows[0].state, "failed");
          assert.equal(JSON.stringify(rows).includes("secret-rpc"), false);
          await m.run(async () => "idle", {
            signer: addr,
            maxGas: 10n,
            maxGasPrice: 2n,
            rpc: { send: async () => "0x1" },
          });
          assert.equal(
            (await overview(s, 5042)).workers[0].state,
            "low-funding",
          );
          const changedBuild = new Monitor(
            s,
            { chainId: 5042, buildId: "upgraded", endpointAlias: "local" },
            "executor",
            m.id,
          );
          await changedBuild.touch();
          assert.equal(
            (await overview(s, 5042)).workers[0].state,
            "low-funding",
          );
          await changedBuild.run(async () => "idle");
          assert.equal(
            (await overview(s, 5042)).workers[0].build_id,
            "upgraded",
          );
          assert.ok((await overview(s, 5042)).workers[0].last_success_at);
          assert.equal((await overview(s, 5042)).workers[0].state, "healthy");
          assert.equal((await overview(s, 5042, "' OR 1=1 --")).jobs.length, 0);
          assert.equal(
            JSON.stringify(await overview(s, 5042)).includes("signed_raw"),
            false,
          );
        },
      );
      await t.test(
        "synthetic 500-launch load preserves first-attempt fairness and retry spacing",
        async () => {
          await reset();
          const start = performance.now();
          for (let i = 1; i <= 500; i++) await job(String(i));
          const seen = new Set();
          for (let i = 0; i < 500; i++) {
            const j = await s.lease(randomUUID());
            assert.ok(j);
            assert.equal(seen.has(j.id), false);
            seen.add(j.id);
            await s.defer(j, "synthetic-repeat", 60);
          }
          assert.equal(await s.lease(randomUUID()), null);
          const elapsed = performance.now() - start;
          assert.ok(
            elapsed < 60000,
            "local queue budget; not a chain processing SLA",
          );
          t.diagnostic(
            JSON.stringify({
              fixture: "500 launches, one initial attempt each",
              elapsedMs: Math.round(elapsed),
              rpcLatency: "not modeled",
              productionPeak: "unknown",
            }),
          );
        },
      );
      await t.test(
        "private API separates status and controls; public hints deduplicate without signing",
        async () => {
          await reset();
          await job();
          const old = process.env.FEE_SERVICE_SECRET,
            control = process.env.FEE_CONTROL_SECRET;
          process.env.FEE_SERVICE_SECRET = "a".repeat(32);
          process.env.FEE_CONTROL_SECRET = "b".repeat(32);
          const server = serve(s, { chainId: 5042, port: 0 });
          await once(server, "listening");
          const url = `http://127.0.0.1:${server.address().port}`;
          const headers = {
            authorization: "Bearer " + "a".repeat(32),
            "content-type": "application/json",
          };
          try {
            assert.equal((await fetch(url + "/health")).status, 401);
            assert.equal(
              (await fetch(url + "/health", { headers })).status,
              200,
            );
            assert.equal(
              (
                await fetch(url + "/control", {
                  method: "POST",
                  headers,
                  body: JSON.stringify({ operation: "pause" }),
                })
              ).status,
              401,
            );
            assert.equal(
              (
                await fetch(url + "/control?audit=1", {
                  method: "POST",
                  headers,
                  body: JSON.stringify({ operation: "pause" }),
                })
              ).status,
              401,
              "query-string route must not accept the read credential",
            );
            const token = "0x" + "1".padStart(40, "0");
            await s.pool.query(
              "UPDATE fee_launches SET next_evaluation_at=now()+interval '1 hour'",
            );
            assert.equal(await s.evaluationDue(5042), false);
            const request = () =>
              fetch(url + "/request", {
                method: "POST",
                headers,
                body: JSON.stringify({ token }),
              });
            assert.equal(
              (await (await request()).json()).status,
              "queued-for-evaluation",
            );
            assert.equal(
              (await (await request()).json()).status,
              "deduplicated",
            );
            assert.equal(await s.evaluationDue(5042), true);
            assert.equal(await s.evaluationDue(1), false);
            const response = await fetch(url + "/control", {
              method: "POST",
              headers: {
                ...headers,
                authorization: "Bearer " + "b".repeat(32),
              },
              body: JSON.stringify({ operation: "pause" }),
            });
            assert.equal(response.status, 200);
            assert.equal(
              (await s.pool.query("SELECT paused FROM fee_controls")).rows[0]
                .paused,
              true,
            );
            const status = await (
              await fetch(url + "/token?address=" + token, { headers })
            ).text();
            assert.equal(status.includes("signed_raw"), false);
            assert.equal(
              (await s.pool.query("SELECT count(*) FROM fee_attempts")).rows[0]
                .count,
              "0",
            );
          } finally {
            await new Promise((r) => server.close(r));
            if (old === undefined) delete process.env.FEE_SERVICE_SECRET;
            else process.env.FEE_SERVICE_SECRET = old;
            if (control === undefined) delete process.env.FEE_CONTROL_SECRET;
            else process.env.FEE_CONTROL_SECRET = control;
          }
        },
      );
      await t.test(
        "independent discovery uses authenticated padLaunches, persists events and refuses stale head",
        async () => {
          await reset();
          await s.pool.query("TRUNCATE fee_cursors");
          let head = 100n;
          const rpc = {
            headBlockNumber: async () => head,
            getLogsPaged: async () => [{ blockNumber: "0x64" }],
            send: async (method) =>
              method === "eth_chainId" ? "0x13b2" : { hash },
          };
          const launch = {
            ok: true,
            token: addr,
            kind: "v4hooked",
            splitter: addr,
          };
          const discovered = {
            pads: [{ address: addr }],
            padLaunches: [{ pad: addr, ok: true, launches: [launch] }],
            discoveredPads: {},
            walks: [],
            problems: [],
          };
          const d = new Discovery(
            s,
            {
              chainId: 5042,
              confirmations: 1,
              buildId: "test",
              endpointAlias: "test",
            },
            {
              rpc,
              seed: { pads: [addr], deployers: [] },
              rpcFactory: () => rpc,
              discoverFn: async (_rpc, _seed, state, options) => {
                assert.equal(options.incremental, true);
                if (state.launchHighWater)
                  assert.equal(state.launchHighWater[addr], 5);
                return { ...discovered, launchHighWater: { [addr]: 5 } };
              },
            },
          );
          assert.equal(await d.pass(), "complete");
          assert.equal(
            (await s.pool.query("SELECT token FROM fee_launches")).rows[0]
              .token,
            addr,
          );
          assert.equal(
            (await s.pool.query("SELECT block_number FROM fee_cursors")).rows[0]
              .block_number,
            "100",
          );
          discovered.walks = [{ deployer: addr, nonce: 10, nextNonce: 2 }];
          discovered.problems = ["nonce 2 unavailable"];
          assert.equal(await d.pass(), "incomplete");
          const saved = (await s.pool.query("SELECT state FROM fee_cursors"))
            .rows[0].state;
          assert.equal(saved.deployerHighWater[addr.toLowerCase()], 2);
          head = 99n;
          await assert.rejects(d.pass(), /behind/);
        },
      );
      await t.test(
        "planner records observations before enqueue and keeps unknown reads unavailable",
        async () => {
          await reset();
          await s.pool.query("TRUNCATE fee_cursors");
          const rpc = {
            headBlockNumber: async () => 100n,
            send: async (method) =>
              method === "eth_chainId" ? "0x13b2" : { hash },
          };
          const l = {
            ok: true,
            pad: addr,
            token: addr,
            kind: "v3",
            locker: addr,
          };
          const run = async ({ observer }) => {
            await observer.discovery({
              disc: { padLaunches: [{ pad: addr, launches: [l] }] },
            });
            await observer.launch({
              launch: l,
              actions: [
                {
                  action: "collect",
                  ok: false,
                  act: false,
                  why: "RPC unavailable",
                },
              ],
            });
            await observer.routes({ actions: [] });
            await observer.complete({
              state: {},
              out: {
                problems: ["RPC unavailable"],
                launches: [l],
                actions: [{}],
                rpcCalls: 1,
              },
            });
            return 1;
          };
          const p = new Planner(
            s,
            {
              chainId: 5042,
              confirmations: 1,
              buildId: "test",
              endpointAlias: "test",
            },
            { rpc, run },
          );
          assert.equal(await p.pass(), 1);
          assert.equal(
            (await s.pool.query("SELECT count(*) FROM fee_jobs")).rows[0].count,
            "0",
          );
          assert.equal(
            (await s.pool.query("SELECT evaluated_at FROM fee_launches"))
              .rows[0].evaluated_at,
            null,
          );
          assert.equal(
            (await s.pool.query("SELECT decision FROM fee_evaluations")).rows[0]
              .decision,
            "unknown",
          );
        },
      );
      await t.test(
        "failed conversion leaves the whole evaluation unavailable",
        async () => {
          await reset();
          await s.pool.query("TRUNCATE fee_cursors");
          const rpc = {
            headBlockNumber: async () => 100n,
            send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
          };
          const l = {
            ok: true,
            pad: addr,
            token: addr,
            kind: "v3",
            locker: addr,
          };
          const p = new Planner(
            s,
            {
              chainId: 5042,
              confirmations: 1,
              buildId: "test",
              endpointAlias: "test",
            },
            {
              rpc,
              run: async ({ observer }) => {
                await observer.launch({
                  launch: l,
                  actions: [{ action: "collect", ok: true, act: false }],
                });
                await observer.routes({
                  actions: [
                    { action: "convert", token: addr, ok: false, act: false },
                  ],
                });
                await observer.complete({
                  state: {},
                  out: {
                    problems: ["unavailable"],
                    launches: [l],
                    actions: [],
                    rpcCalls: 1,
                  },
                });
                return 1;
              },
            },
          );
          await p.pass();
          assert.equal(
            (await s.pool.query("SELECT evaluated_at FROM fee_launches"))
              .rows[0].evaluated_at,
            null,
          );
          assert.equal(
            (
              await s.pool.query(
                "SELECT decision FROM fee_evaluations WHERE observations->>'action'='convert'",
              )
            ).rows[0].decision,
            "unknown",
          );
        },
      );
      await t.test(
        "registry cache validates the newer head while event catch-up lags",
        async () => {
          await reset();
          await s.pool.query("TRUNCATE fee_cursors");
          await s.pool.query(
            "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES('events:5042',100,$1,$2)",
            [
              hash,
              {
                registryAnchor: { block: "10000", hash: "old-fork" },
                deployerHighWater: { [addr]: 999 },
              },
            ],
          );
          let captured;
          const rpc = {
            headBlockNumber: async () => 10001n,
            getLogsPaged: async () => [],
            send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
          };
          const d = new Discovery(
            s,
            {
              chainId: 5042,
              confirmations: 1,
              buildId: "test",
              endpointAlias: "test",
            },
            {
              rpc,
              seed: { pads: [], deployers: [] },
              rpcFactory: () => rpc,
              discoverFn: async (_r, _seed, state) => {
                captured = { ...state };
                return {
                  padLaunches: [],
                  discoveredPads: {},
                  walks: [],
                  problems: [],
                };
              },
            },
          );
          await d.pass();
          assert.deepEqual(captured, {});
          const cursor = (await s.pool.query("SELECT * FROM fee_cursors"))
            .rows[0];
          assert.equal(cursor.block_number, "5100");
          assert.equal(cursor.state.registryAnchor.block, "10001");
        },
      );
      await t.test(
        "older discovery cannot overwrite newer launch metadata",
        async () => {
          await reset();
          const l = {
            id: "1",
            chainId: 5042,
            pad: addr,
            token: addr,
            kind: "v3",
          };
          await s.launch({ ...l, discoveredBlock: 200, marker: "new" });
          await s.launch({ ...l, discoveredBlock: 100, marker: "old" });
          await s.launch({
            ...l,
            discoveredBlock: 300,
            metadataScope: "registry",
            marker: "partial",
          });
          const row = (await s.pool.query("SELECT * FROM fee_launches"))
            .rows[0];
          assert.equal(row.metadata.marker, "new");
          assert.equal(row.discovered_block, "200");
          await s.launch({
            ...l,
            id: "registry",
            token: "0x" + "2".repeat(40),
            discoveredBlock: 100,
            metadataScope: "registry",
            marker: "partial1",
          });
          await s.launch({
            ...l,
            id: "registry",
            token: "0x" + "2".repeat(40),
            discoveredBlock: 200,
            metadataScope: "registry",
            marker: "partial2",
          });
          assert.equal(
            (
              await s.pool.query(
                "SELECT metadata FROM fee_launches WHERE id='registry'",
              )
            ).rows[0].metadata.marker,
            "partial2",
          );
          await s.launch({
            ...l,
            id: "registry",
            token: "0x" + "2".repeat(40),
            discoveredBlock: 201,
            marker: "full",
          });
          assert.equal(
            (
              await s.pool.query(
                "SELECT metadata FROM fee_launches WHERE id='registry'",
              )
            ).rows[0].metadata.marker,
            "full",
          );
        },
      );
      await t.test(
        "pre-send revalidation preserves its block and decision evidence",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          const rpc = {
            headBlockNumber: async () => 100n,
            send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
          };
          const action = { action: "collect", ok: true, act: false };
          const p = new Planner(
            s,
            {
              chainId: 5042,
              confirmations: 1,
              buildId: "test",
              endpointAlias: "test",
            },
            {
              rpc,
              run: async ({ observer }) => {
                await observer.launch({ actions: [action] });
                return 0;
              },
            },
          );
          assert.deepEqual(await p.replan(j), action);
          const row = (
            await s.pool.query(
              "SELECT * FROM fee_evaluations WHERE reason='pre-send-revalidation'",
            )
          ).rows[0];
          assert.equal(row.block_number, "100");
          assert.equal(row.block_hash, hash);
          assert.equal(row.decision, "deferred");
        },
      );
      await t.test(
        "canary allowlist limits fresh leases but never hides reconciliation",
        async () => {
          await reset();
          await job("1");
          await job("2");
          assert.equal(await s.lease(randomUUID(), 60, []), null);
          const token = "0x" + "2".padStart(40, "0");
          const j = await s.lease(randomUUID(), 60, [token]);
          assert.equal(j.launch_id, "2");
          await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          assert.equal((await s.pending(5042, addr)).length, 1);
        },
      );
      await t.test(
        "a processing request during an older pass remains due; retention keeps unresolved evidence",
        async () => {
          await reset();
          await job();
          const run = await s.run(
            { chainId: 5042, buildId: "test", endpointAlias: "local" },
            1,
          );
          await s.pool.query(
            "UPDATE fee_runs SET started_at=now()-interval '1 minute'",
          );
          await s.pool.query(
            "UPDATE fee_launches SET requested_at=now(),next_evaluation_at=now()",
          );
          await s.evaluate({
            run,
            launch: "1",
            block: 1,
            hash,
            decision: "unknown",
            reason: "fixture",
            observations: {},
            next: new Date(Date.now() + 300000),
          });
          assert.equal(await s.evaluationDue(5042), true);
          await s.pool.query(
            "UPDATE fee_evaluations SET observed_at=now()-interval '100 days'",
          );
          assert.equal((await pruneEvaluations(s)).eligible, "0");
          await s.pool.query("UPDATE fee_jobs SET state='confirmed'");
          assert.equal((await pruneEvaluations(s)).eligible, "1");
          await assert.rejects(
            pruneEvaluations(s, { apply: true }),
            /approval/,
          );
        },
      );
      await t.test(
        "concurrent enqueue is unique; requests cannot jump retry deadline",
        async () => {
          await reset();
          await launch("1");
          const jobs = await Promise.all(
            Array.from({ length: 16 }, () =>
              s.enqueue({
                launch: "1",
                action: "collect",
                plan: {},
                due: new Date(Date.now() + 60000),
              }),
            ),
          );
          assert.equal(new Set(jobs.map((j) => j.id)).size, 1);
          assert.ok(new Date(jobs[0].due_at) > new Date());
        },
      );
      await t.test(
        "concurrent leases do not duplicate jobs; age wins over repeats",
        async () => {
          await reset();
          const first = await job("1"),
            second = await job("2");
          const leased = await Promise.all([
            s.lease(randomUUID()),
            s.lease(randomUUID()),
          ]);
          assert.equal(new Set(leased.map((j) => j.id)).size, 2);
          assert.equal(
            leased.some((j) => j.id === first.id),
            true,
          );
          assert.equal(
            leased.some((j) => j.id === second.id),
            true,
          );
        },
      );
      await t.test(
        "expired lease cannot prepare, replacement owner is fenced by generation",
        async () => {
          await reset();
          await job();
          const old = await s.lease(randomUUID());
          await s.pool.query(
            "UPDATE fee_jobs SET lease_until=now()-interval '1 second'",
          );
          const fresh = await s.lease(randomUUID());
          assert.equal(Number(fresh.generation), Number(old.generation) + 1);
          await assert.rejects(
            s.prepare(old, {
              signer: addr,
              chainId: 5042,
              nonce: 0,
              to: addr,
              calldataHash: hash,
              hash,
              raw: "0x01",
            }),
            /Lease lost/,
          );
        },
      );
      await t.test(
        "prepared bytes survive restart; expired prepared lease is never fresh work",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          await s.pool.query(
            "UPDATE fee_jobs SET lease_until=now()-interval '1 hour'",
          );
          assert.equal(await s.lease(randomUUID()), null);
          const other = new Store(scoped.href);
          try {
            const pending = await other.pending(5042, addr);
            assert.equal(pending[0].signed_raw, "0x01");
          } finally {
            await other.close();
          }
        },
      );
      await t.test(
        "pause waits for authorized dispatch and blocks subsequent dispatch",
        async () => {
          await reset();
          const c = await s.pool.connect();
          let release, entered;
          const gate = new Promise((r) => {
            release = r;
          });
          const started = new Promise((r) => {
            entered = r;
          });
          try {
            const sending = s.dispatch(c, async () => {
              entered();
              await gate;
            });
            await started;
            let paused = false;
            const pausing = s.pause("operator", true).then(() => {
              paused = true;
            });
            await new Promise((r) => setTimeout(r, 30));
            assert.equal(paused, false);
            release();
            assert.equal(await sending, true);
            await pausing;
            let sent = false;
            assert.equal(
              await s.dispatch(c, async () => {
                sent = true;
              }),
              false,
            );
            assert.equal(sent, false);
          } finally {
            release();
            c.release();
          }
        },
      );
      await t.test(
        "lease renewal and atomic plan writes fence a replaced worker",
        async () => {
          await reset();
          await job();
          const old = await s.lease(randomUUID());
          await s.renew(old, 120);
          assert.ok(
            new Date(
              (
                await s.pool.query("SELECT lease_until FROM fee_jobs")
              ).rows[0].lease_until,
            ) -
              Date.now() >
              119000,
          );
          await s.pool.query(
            "UPDATE fee_jobs SET lease_until=now()-interval '1 second'",
          );
          const fresh = await s.lease(randomUUID());
          await assert.rejects(s.renew(old), /Lease lost/);
          const a = {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          };
          await s.prepare(fresh, a, {
            action: "collect",
            locker: addr,
            marker: "fresh",
          });
          await assert.rejects(
            s.prepare(old, a, { marker: "stale" }),
            /Lease lost/,
          );
          assert.equal((await s.pending(5042, addr))[0].plan.marker, "fresh");
        },
      );
      await t.test(
        "a recovery during alert delivery remains pending",
        async () => {
          await reset();
          await job();
          await s.pool.query("TRUNCATE fee_alerts");
          await s.pool.query(
            "UPDATE fee_jobs SET eligible_since=now()-interval '31 minutes'",
          );
          await refreshAlerts(s);
          await notifyAlerts(s, async (a) => {
            if (a.condition === "eligible-wait") {
              await s.pool.query("UPDATE fee_jobs SET state='confirmed'");
              await refreshAlerts(s);
            }
          });
          const events = [];
          await notifyAlerts(s, async (a) => events.push(a));
          assert.ok(
            events.some((a) => a.condition === "eligible-wait" && a.recovered),
          );
        },
      );
      await t.test("wallet lock prevents a second sender", async () => {
        await s.withSender(5042, addr, async () => {
          await assert.rejects(
            s.withSender(5042, addr, async () => {}),
            /already owned/,
          );
        });
      });
      await t.test(
        "uncertain broadcast repeats identical bytes; finalized receipt reconciles once",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          const id = await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          let receipt = null;
          const sent = [];
          const chain = {
            id: 5042,
            signer: addr,
            receipt: async () => receipt,
            nonce: async () => 0,
            sendRaw: async (raw) => sent.push(raw),
            head: async () => 100,
            block: async () => ({ hash }),
          };
          const e = new Executor({
            store: s,
            chain,
            adapter: {},
            confirmations: 2,
          });
          assert.equal(await e.tick(), "broadcast");
          assert.equal(await e.tick(), "broadcast");
          assert.deepEqual(sent, ["0x01", "0x01"]);
          receipt = {
            status: "0x1",
            blockNumber: "0x63",
            blockHash: hash,
            transactionHash: hash,
            logs: [],
          };
          assert.equal(await e.tick(), "confirmed");
          assert.equal((await s.pending(5042, addr)).length, 0);
          assert.equal(
            (
              await s.pool.query(
                "SELECT outcome FROM fee_attempts WHERE id=$1",
                [id],
              )
            ).rows.length,
            1,
          );
        },
      );
      await t.test(
        "missing receipt with consumed nonce blocks resend",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          let sent = false;
          const e = new Executor({
            store: s,
            chain: {
              id: 5042,
              signer: addr,
              receipt: async () => null,
              nonce: async () => 1,
              sendRaw: async () => {
                sent = true;
              },
            },
            adapter: {},
            confirmations: 2,
          });
          assert.equal(await e.tick(), "nonce-used-receipt-unknown");
          assert.equal(sent, false);
          assert.equal((await s.pending(5042, addr))[0].state, "unknown");
        },
      );
      await t.test(
        "fresh attempt passes old precheck and persists before uncertain send",
        async () => {
          await reset();
          await launch("1");
          await s.enqueue({ launch: "1", action: "syncDeposit", plan: {} });
          const plan = {
            action: "syncDeposit",
            ok: true,
            act: true,
            tracker: addr,
            kind: "v3",
            calldata: "0x12345678",
          };
          let first = true;
          const raw = "0x01";
          const chain = {
            id: 5042,
            signer: addr,
            rpc: {
              call: async () => ({
                ok: true,
                ret: "0x" + "1".padStart(64, "0"),
              }),
            },
            nonce: async () => 0,
            receipt: async () => null,
            prepare: async () => ({ raw, hash, calldataHash: hash }),
            sendRaw: async (bytes) => {
              assert.equal((await s.pending(5042, addr))[0].signed_raw, bytes);
              if (first) {
                first = false;
                throw new Error("ack lost");
              }
            },
          };
          const e = new Executor({
            store: s,
            chain,
            adapter: { replan: async () => ({ ...plan }) },
            confirmations: 2,
          });
          await assert.rejects(e.tick(), /ack lost/);
          assert.equal((await s.pending(5042, addr))[0].state, "prepared");
          assert.equal(await e.tick(), "broadcast");
        },
      );
      await t.test(
        "noncanonical and shallow receipts never complete a job",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          let canonical = false;
          const receipt = {
            status: "0x1",
            blockNumber: "0x64",
            blockHash: hash,
            transactionHash: hash,
            logs: [],
          };
          const chain = {
            id: 5042,
            signer: addr,
            receipt: async () => receipt,
            head: async () => 100,
            block: async () => ({
              hash: canonical ? hash : "0x" + "3".repeat(64),
            }),
          };
          const e = new Executor({
            store: s,
            chain,
            adapter: {},
            confirmations: 2,
          });
          assert.equal(await e.tick(), "reorg");
          canonical = true;
          assert.equal(await e.tick(), "confirming");
          assert.equal((await s.pending(5042, addr)).length, 1);
        },
      );
      await t.test(
        "shared route leases are exclusive across concurrent workers",
        async () => {
          await reset();
          for (const id of ["1", "2"]) {
            await launch(id);
            await s.enqueue({
              launch: id,
              action: "convert",
              plan: {},
              route: "same-route",
            });
          }
          const leased = await Promise.all([
            s.lease(randomUUID()),
            s.lease(randomUUID()),
          ]);
          assert.equal(leased.filter(Boolean).length, 1);
        },
      );
      await t.test(
        "fresh conversion cannot switch onto another leased route",
        async () => {
          await reset();
          for (const id of ["1", "2"]) {
            await launch(id);
            await s.enqueue({
              launch: id,
              action: "convert",
              plan: {},
              route: "route-" + id,
            });
          }
          const first = await s.lease(randomUUID());
          await s.lease(randomUUID());
          const other = first.route_key === "route-1" ? "route-2" : "route-1";
          await assert.rejects(
            s.prepare(
              first,
              {
                signer: addr,
                chainId: 5042,
                nonce: 0,
                to: addr,
                calldataHash: hash,
                hash,
                raw: "0x01",
              },
              { action: "convert", routeKey: other },
            ),
            /route busy/,
          );
          assert.equal((await s.pending(5042, addr)).length, 0);
        },
      );
      await t.test(
        "repeat processing keeps minimum spacing and yields to a first attempt",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          const id = await s.prepare(j, {
            signer: addr,
            chainId: 5042,
            nonce: 0,
            to: addr,
            calldataHash: hash,
            hash,
            raw: "0x01",
          });
          await s.finish(
            id,
            { status: "0x1", logs: [] },
            { why: "collected", paid: 1 },
          );
          await job("2");
          const repeat = await s.enqueue({
            launch: "1",
            action: "collect",
            plan: {},
          });
          assert.ok(new Date(repeat.due_at).getTime() - Date.now() > 59000);
          assert.equal((await s.lease(randomUUID())).launch_id, "2");
        },
      );
      await t.test(
        "alerts survive failed delivery and emit a recovery once",
        async () => {
          await reset();
          await job();
          await s.pool.query("TRUNCATE fee_alerts");
          await s.pool.query(
            "UPDATE fee_jobs SET eligible_since=now()-interval '31 minutes'",
          );
          await refreshAlerts(s);
          await assert.rejects(
            notifyAlerts(s, async () => {
              throw new Error("offline");
            }),
            /offline/,
          );
          const events = [];
          await notifyAlerts(s, async (a) => events.push(a));
          assert.ok(events.some((a) => a.condition === "eligible-wait"));
          const before = events.length;
          await notifyAlerts(s, async (a) => events.push(a));
          assert.equal(events.length, before);
          await s.pool.query("UPDATE fee_jobs SET state='confirmed'");
          await refreshAlerts(s);
          await notifyAlerts(s, async (a) => events.push(a));
          assert.ok(
            events.some((a) => a.condition === "eligible-wait" && a.recovered),
          );
        },
      );
      await t.test(
        "pause prevents fresh work and preparation, not receipt reconciliation",
        async () => {
          await reset();
          await job();
          const j = await s.lease(randomUUID());
          await s.pause("operator", true);
          await assert.rejects(
            s.prepare(j, {
              signer: addr,
              chainId: 5042,
              nonce: 0,
              to: addr,
              calldataHash: hash,
              hash,
              raw: "0x01",
            }),
            /paused/,
          );
          assert.equal(await s.lease(randomUUID()), null);
        },
      );
    } finally {
      await s.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);
