import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { serve } from "./server.mjs";
import { Store } from "./store.mjs";
import { Executor, processingOutcome } from "./engine.mjs";
import { planSync } from "../lib/plan.mjs";
import { Planner } from "./planner.mjs";
import { toEventSelector } from "viem";
import { SEL, TOPIC } from "../lib/abi.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
const address = "0x" + "1".repeat(40),
  hash = "0x" + "2".repeat(64),
  otherHash = "0x" + "3".repeat(64);
const words = (...xs) =>
  "0x" + xs.map((x) => BigInt(x).toString(16).padStart(64, "0")).join("");
async function fixture(fn) {
  const root = new Store(db),
    schema = "audit_" + randomUUID().replaceAll("-", "");
  await root.pool.query(`CREATE SCHEMA ${schema}`);
  const scoped = new URL(db);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const store = new Store(scoped.href);
  try {
    await store.migrate();
    await store.pause("test", false);
    await fn(store);
  } finally {
    await store.close();
    await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await root.close();
  }
}
async function enqueue(s, action = "syncDeposit", plan = {}) {
  await s.launch({
    id: "launch",
    chainId: 5042,
    pad: address,
    token: address,
    kind: "v4hooked",
    discoveredBlock: 1,
  });
  return s.enqueue({ launch: "launch", action, plan });
}
async function pending(s) {
  await enqueue(s);
  const job = await s.lease(randomUUID());
  await s.prepare(job, {
    signer: address,
    chainId: 5042,
    nonce: 0,
    to: address,
    calldataHash: hash,
    hash,
    raw: "0x01",
  });
}
const receipt = {
  status: "0x1",
  blockNumber: "0x64",
  blockHash: hash,
  transactionHash: hash,
  logs: [],
};
const chain = () => ({
  id: 5042,
  signer: address,
  receipt: async () => receipt,
  head: async () => 102,
  block: async () => ({ hash }),
  nonce: async () => 0,
  sendRaw: async () => {
    throw Error("unexpected send");
  },
});
test(
  "a mismatched receipt hash cannot complete an unresolved attempt",
  { skip: !db },
  () =>
    fixture(async (s) => {
      await pending(s);
      const c = chain();
      c.receipt = async () => ({ ...receipt, transactionHash: otherHash });
      const e = new Executor({
        store: s,
        chain: c,
        adapter: {},
        confirmations: 2,
      });
      await assert.rejects(e.tick(), /receipt/i);
      assert.equal((await s.pending(5042, address)).length, 1);
    }),
);
test(
  "receipt RPC and nonce RPC outages never create a replacement or new attempt",
  { skip: !db },
  () =>
    fixture(async (s) => {
      await pending(s);
      const c = chain();
      let sent = 0;
      c.sendRaw = async () => {
        sent++;
      };
      const e = new Executor({
        store: s,
        chain: c,
        adapter: {},
        confirmations: 2,
      });
      c.receipt = async () => {
        throw Error("offline");
      };
      await assert.rejects(e.tick(), /offline/);
      c.receipt = async () => null;
      c.nonce = async () => {
        throw Error("nonce offline");
      };
      await assert.rejects(e.tick(), /offline/);
      assert.equal(sent, 0);
      assert.equal((await s.pending(5042, address)).length, 1);
      c.receipt = async () => receipt;
      assert.equal(await e.tick(), "confirmed");
    }),
);
test(
  "failed outcome commit rolls back atomically and restart reconciles without a resend",
  { skip: !db },
  () =>
    fixture(async (s) => {
      await pending(s);
      const c = chain();
      const finish = s.finish.bind(s);
      s.finish = async () =>
        s.tx(async (q) => {
          await q.query("UPDATE fee_attempts SET state='confirmed'");
          throw Error("disk failure");
        });
      const e = new Executor({
        store: s,
        chain: c,
        adapter: {},
        confirmations: 2,
      });
      await assert.rejects(e.tick(), /disk failure/);
      assert.equal((await s.pending(5042, address)).length, 1);
      s.finish = finish;
      assert.equal(
        await new Executor({
          store: s,
          chain: c,
          adapter: {},
          confirmations: 2,
        }).tick(),
        "confirmed",
      );
      assert.equal((await s.pending(5042, address)).length, 0);
    }),
);
test(
  "a canonical block change during revalidation refuses its observation and send plan",
  { skip: !db },
  () =>
    fixture(async (s) => {
      const job = await enqueue(s);
      let changed = false;
      const rpc = {
        send: async (method) =>
          method === "eth_chainId"
            ? "0x13b2"
            : { hash: changed ? otherHash : hash },
        headBlockNumber: async () => 100n,
      };
      const planner = new Planner(
        s,
        {
          chainId: 5042,
          confirmations: 1,
          buildId: "audit",
          endpointAlias: "local",
        },
        {
          rpc,
          run: async ({ observer }) => {
            changed = true;
            await observer.launch({
              actions: [
                { action: "syncDeposit", token: address, ok: true, act: true },
              ],
            });
            return 0;
          },
        },
      );
      await assert.rejects(planner.replan(job), /block|canonical|snapshot/i);
      assert.equal(
        (
          await s.pool.query(
            "SELECT count(*) FROM fee_evaluations WHERE decision='eligible'",
          )
        ).rows[0].count,
        "0",
      );
    }),
);
for (const kind of ["v3", "v4", "v4hooked"])
  for (const action of [
    "collect",
    ...(kind === "v3" ? [] : ["syncDeposit"]),
    "distribute",
    ...(kind === "v4hooked" ? ["splitter-distribute", "convert"] : []),
  ]) {
    test(
      `${kind}/${action}: durable executor retains the legacy destination, single-call bound and refusal`,
      { skip: !db },
      () =>
        fixture(async (s) => {
          const plan = {
            kind,
            action,
            ok: true,
            act: true,
            token: address,
            locker: address,
            tracker: address,
            splitter: action === "convert" ? "0x" + "4".repeat(40) : address,
            forwarder: address,
            from: address,
            routeKey: "route-a",
            minOut: 1n,
            cost: 0n,
            quoteIsToken0: true,
            calldata:
              action === "convert"
                ? SEL.forwarderConvert +
                  address.slice(2).padStart(64, "0") +
                  words(10, 1).slice(2)
                : action === "distribute"
                  ? ["0x12345678", "0x23456789"]
                  : "0x12345678",
          };
          await enqueue(s, action, plan);
          let refusal = true,
            prepared = 0,
            sends = 0;
          const c = {
            ...chain(),
            rpc: {
              call: async () =>
                refusal
                  ? { ok: false, data: "0x" }
                  : { ok: true, ret: words(10, 10) },
            },
            prepare: async (call) => {
              prepared++;
              assert.equal(call.to, address);
              assert.equal(Array.isArray(call.calldata), false);
              return { hash, raw: "0x01", calldataHash: hash };
            },
            sendRaw: async () => {
              sends++;
            },
          };
          const e = new Executor({
            store: s,
            chain: c,
            adapter: { replan: async () => ({ ...plan }) },
            confirmations: 1,
          });
          assert.equal(await e.tick(), "deferred");
          assert.equal(prepared, 0);
          assert.equal(sends, 0);
          await s.pool.query("UPDATE fee_jobs SET due_at=now()");
          refusal = false;
          assert.equal(await e.tick(), "broadcast");
          assert.equal(prepared, 1);
          assert.equal(sends, 1);
          const saved = (await s.pending(5042, address))[0];
          assert.equal(saved.destination, address);
          assert.equal(saved.plan.kind, kind);
          assert.equal(saved.plan.action, action);
        }),
    );
  }

test("positive collect/deposit evidence is required before reporting successful processing", () => {
  for (const action of ["collect", "syncDeposit"]) {
    const plan = { action, locker: address, tracker: address };
    const topic = toEventSelector(
      action === "collect"
        ? "FeesCollected(address,uint256,uint256)"
        : "Deposited(uint256,uint256)",
    );
    const log = { address, topics: [topic], data: words(1, 2) };
    assert.equal(processingOutcome(plan, { logs: [] }).progress, false);
    assert.equal(
      processingOutcome(plan, { logs: [{ ...log, data: words(0, 0) }] })
        .problem,
      true,
    );
    assert.equal(
      processingOutcome(plan, {
        logs: [{ ...log, address: "0x" + "5".repeat(40) }],
      }).progress,
      false,
    );
    assert.equal(processingOutcome(plan, { logs: [log] }).progress, true);
  }
});
test(
  "persisting intent failure prevents broadcast and leaves an unsent recoverable lease",
  { skip: !db },
  () =>
    fixture(async (s) => {
      const plan = {
        action: "syncDeposit",
        kind: "v4",
        ok: true,
        act: true,
        tracker: address,
        calldata: "0x12345678",
      };
      await enqueue(s, "syncDeposit", plan);
      let sent = 0;
      const c = {
        ...chain(),
        receipt: async () => null,
        rpc: { call: async () => ({ ok: true, ret: words(1) }) },
        prepare: async () => ({ hash, raw: "0x01", calldataHash: hash }),
        sendRaw: async () => {
          sent++;
        },
      };
      s.prepare = async () => {
        throw Error("write unavailable");
      };
      await assert.rejects(
        new Executor({
          store: s,
          chain: c,
          adapter: { replan: async () => ({ ...plan }) },
          confirmations: 1,
        }).tick(),
        /write unavailable/,
      );
      assert.equal(sent, 0);
      assert.equal((await s.pending(5042, address)).length, 0);
      assert.equal(
        (await s.pool.query("SELECT state FROM fee_jobs")).rows[0].state,
        "leased",
      );
    }),
);
test(
  "continued carry never jumps older first attempts; busy routes leave other routes schedulable",
  { skip: !db },
  () =>
    fixture(async (s) => {
      for (let i = 0; i < 50; i++) {
        const id = "load-" + i;
        await s.launch({
          id,
          chainId: 5042,
          pad: address,
          token: "0x" + i.toString(16).padStart(40, "0"),
          kind: "v4hooked",
          discoveredBlock: 1,
        });
        await s.enqueue({
          launch: id,
          action: "splitter-distribute",
          plan: {},
          route: i < 2 ? "shared" : null,
        });
      }
      const first = await s.lease(randomUUID());
      assert.equal(first.launch_id, "load-0");
      const next = await s.lease(randomUUID());
      assert.equal(next.launch_id, "load-2", "shared route stays excluded");
      await s.defer(next, "temporary-market-refusal", 300);
      await s.prepare(first, {
        signer: address,
        chainId: 5042,
        nonce: 0,
        to: address,
        calldataHash: hash,
        hash,
        raw: "0x01",
      });
      await s.finish((await s.pending(5042, address))[0].id, receipt, {
        paid: 1,
        progress: true,
        carried: { quote6: "100", token18: "200" },
      });
      const repeated = await s.enqueue({
        launch: first.launch_id,
        action: "splitter-distribute",
        plan: {},
        route: "shared",
      });
      assert.ok(
        new Date(repeated.due_at) > new Date(),
        "carry obeys minimum spacing",
      );
      // Make the repeat due to model time passing; its original eligible age remains new.
      await s.pool.query("UPDATE fee_jobs SET due_at=now() WHERE id=$1", [
        repeated.id,
      ]);
      const untouched = await s.lease(randomUUID());
      assert.equal(untouched.launch_id, "load-1");
    }),
);

test("missing database configuration cannot silently select libpq defaults", () => {
  assert.throws(() => new Store(undefined), /Explicit PostgreSQL/);
  assert.throws(() => new Store(""), /Explicit PostgreSQL/);
});

test("V3 compatibility refuses the nonexistent syncDeposit selector without an RPC call", async () => {
  const rpc = {
    call: () => {
      throw new Error("V3 cannot be asked for syncDeposit");
    },
  };
  const plan = await planSync(rpc, { kind: "v3", tracker: address }, {});
  assert.equal(plan.ok, true);
  assert.equal(plan.act, false);
  assert.match(plan.why, /no syncDeposit/);
});

test("a reused read/control secret cannot collapse the authorization boundary", () => {
  const oldRead = process.env.FEE_SERVICE_SECRET,
    oldControl = process.env.FEE_CONTROL_SECRET;
  try {
    process.env.FEE_SERVICE_SECRET = "a".repeat(32);
    process.env.FEE_CONTROL_SECRET = "a".repeat(32);
    assert.throws(() => serve({}, {}), /must be distinct/);
  } finally {
    if (oldRead === undefined) delete process.env.FEE_SERVICE_SECRET;
    else process.env.FEE_SERVICE_SECRET = oldRead;
    if (oldControl === undefined) delete process.env.FEE_CONTROL_SECRET;
    else process.env.FEE_CONTROL_SECRET = oldControl;
  }
});

test("launch discovery traverses the 500-row boundary and rejects a stuck page cursor", async () => {
  const { readAllPadLaunches } = await import("../lib/discover.mjs");
  const offsets = [],
    pages = [];
  const all = await readAllPadLaunches({}, address, "v4hooked", {
    onPage: async (p) => pages.push(p.launches.length),
    readPage: async (_r, pad, kind, { offset, limit }) => {
      offsets.push(offset);
      const size = Math.min(limit, 501 - offset);
      return {
        pad,
        kind,
        ok: true,
        tokenCount: 501,
        launches: Array.from({ length: size }, (_, i) => ({
          index: offset + i,
        })),
        nextIndex: offset + size < 501 ? offset + size : null,
      };
    },
  });
  assert.equal(all.launches.length, 501);
  assert.deepEqual(offsets, [0, 500]);
  assert.deepEqual(pages, [500, 1]);
  await assert.rejects(
    readAllPadLaunches({}, address, "v4hooked", {
      readPage: async () => ({
        ok: true,
        tokenCount: 501,
        launches: [],
        nextIndex: 0,
      }),
    }),
    /no progress/,
  );
});
test(
  "partial discovery persists before a later outage; failed pad reads cannot report complete",
  { skip: !db },
  () =>
    fixture(async (s) => {
      const { Discovery } = await import("./discovery.mjs");
      const rpc = {
        headBlockNumber: async () => 100n,
        getLogsPaged: async () => [],
        send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
      };
      const options = {
        rpc,
        rpcFactory: () => rpc,
        seed: { pads: [], deployers: [] },
        discoverFn: async (_r, _seed, _state, { onPad }) => {
          await onPad({
            pad: address,
            ok: true,
            launches: [
              { ok: true, token: address, kind: "v4hooked", splitter: address },
            ],
          });
          assert.equal(
            (await s.pool.query("SELECT count(*) FROM fee_launches")).rows[0]
              .count,
            "1",
          );
          throw Error("later registry outage");
        },
      };
      const config = {
        chainId: 5042,
        confirmations: 1,
        buildId: "audit",
        endpointAlias: "local",
      };
      await assert.rejects(
        new Discovery(s, config, options).pass(),
        /registry outage/,
      );
      assert.equal(
        (await s.pool.query("SELECT count(*) FROM fee_cursors")).rows[0].count,
        "0",
      );
      options.discoverFn = async () => ({
        padLaunches: [{ pad: address, ok: false, launches: [] }],
        walks: [],
        discoveredPads: {},
        problems: [],
      });
      assert.equal(
        await new Discovery(s, config, options).pass(),
        "incomplete",
      );
    }),
);
