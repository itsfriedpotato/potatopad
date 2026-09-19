import test from "node:test";
import assert from "node:assert/strict";
import {
  holderHistory,
  collectionHistory,
  restoreHistory,
} from "../lib/history.mjs";
const token = "0x" + "1".repeat(40),
  other = "0x" + "2".repeat(40),
  hash = "0x" + "a".repeat(64);
test("bounded history resumes without gaps and refuses payment until caught up", async () => {
  let state = {},
    saved;
  const ranges = [];
  const options = {
    bounded: true,
    birth: async () => 0n,
    checkpoint: async (row) => {
      saved = structuredClone(row);
    },
    scan: async (_r, _t, a, b) => {
      ranges.push([a, b]);
      return { candidates: [a === 0n ? token : other] };
    },
  };
  assert.equal(
    (await holderHistory({}, token, 90000n, state, options)).ok,
    false,
  );
  state = { [saved.key]: saved.value };
  assert.equal(
    (await holderHistory({}, token, 90000n, state, options)).ok,
    false,
  );
  const done = await holderHistory({}, token, 90000n, state, options);
  assert.equal(done.ok, true);
  assert.deepEqual(done.candidates, [token, other]);
  assert.deepEqual(ranges, [
    [0n, 39999n],
    [40000n, 79999n],
    [80000n, 90000n],
  ]);
  await holderHistory({}, token, 90000n, state, options);
  assert.equal(ranges.length, 3);
});
test("failed scan or checkpoint preserves the previous complete prefix", async () => {
  for (const fail of ["scan", "save"]) {
    const state = {
      [`holders:${token}`]: { scannedTo: "10", candidates: [token] },
    };
    await assert.rejects(
      holderHistory({}, token, 100n, state, {
        bounded: true,
        scan: async () => {
          if (fail === "scan") throw Error("scan failed");
          return { candidates: [other] };
        },
        checkpoint: async () => {
          throw Error("save failed");
        },
      }),
      /failed/,
    );
    assert.deepEqual(state, {
      [`holders:${token}`]: { scannedTo: "10", candidates: [token] },
    });
  }
});
test("collection history reuses negative scans and retains the original last-harvest window", async () => {
  const state = {},
    ranges = [];
  let logs = [];
  const rpc = {
    getLogsPaged: async (_f, a, b) => {
      ranges.push([a, b]);
      return logs.filter(
        (l) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b,
      );
    },
  };
  await collectionHistory(rpc, token, 100000n, state);
  await collectionHistory(rpc, token, 100005n, state);
  assert.deepEqual(ranges, [
    [0n, 100000n],
    [100001n, 100005n],
  ]);
  logs = [
    { blockNumber: "100007", data: "one" },
    { blockNumber: "100009", data: "two" },
  ];
  const a = await collectionHistory(rpc, token, 100009n, state);
  assert.equal(a.block, 100009n);
  const b = await collectionHistory(rpc, token, 100010n, state);
  assert.deepEqual(b.logs, [logs[1]]);
  assert.equal(b.searchedFrom, 100009n);
  assert.deepEqual(ranges.at(-1), [100010n, 100010n]);
});
test("collection checkpoint failure does not publish a new scan cursor", async () => {
  const state = {};
  await assert.rejects(
    collectionHistory({ getLogsPaged: async () => [] }, token, 50n, state, {
      checkpoint: async () => {
        throw Error("save failed");
      },
    }),
    /save failed/,
  );
  assert.deepEqual(state, {});
});
test("history restore rejects orphan/future anchors and cannot import economic hints", async () => {
  const row = {
    block_number: "100",
    block_hash: hash,
    state: {
      key: `holders:${token}`,
      value: { scannedTo: "90", candidates: [token] },
    },
  };
  const rpc = { send: async () => ({ hash }) };
  assert.deepEqual(Object.keys(await restoreHistory(rpc, [row], 100n)), [
    `holders:${token}`,
  ]);
  assert.deepEqual(
    await restoreHistory(
      { send: async () => ({ hash: "different" }) },
      [row],
      100n,
    ),
    {},
  );
  assert.deepEqual(
    await restoreHistory(
      {
        send: () => {
          throw Error("must not read future");
        },
      },
      [row],
      99n,
    ),
    {},
  );
  await assert.rejects(
    restoreHistory(
      rpc,
      [{ ...row, state: { key: "prices", value: {} } }],
      100n,
    ),
    /Invalid history/,
  );
  await assert.rejects(
    restoreHistory(
      rpc,
      [{ ...row, state: { ...row.state, value: { scannedTo: "101" } } }],
      100n,
    ),
    /scan bound/,
  );
  await assert.rejects(
    restoreHistory({ send: async () => null }, [row], 100n),
    /unavailable/,
  );
});

import { randomUUID } from "node:crypto";
import { Store } from "./store.mjs";
import { Planner } from "./planner.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
test(
  "durable history survives restart, blocks stale writers and replaces orphaned prefixes",
  { skip: !db },
  async () => {
    const root = new Store(db),
      schema = "hist_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const u = new URL(db);
    u.searchParams.set("options", `-c search_path=${schema}`);
    const store = new Store(u.href);
    let oldHash = hash;
    const nextHash = "0x" + "b".repeat(64);
    const rpc = {
      send: async (_m, [tag]) => ({
        hash: tag === "0x186a0" ? oldHash : nextHash,
      }),
    };
    try {
      await store.migrate();
      const p = new Planner(store, { chainId: 5042 }, { rpc });
      const key = `holders:${token}`;
      await p.checkpoint(100000n, hash, {
        key,
        value: { scannedTo: "80000", candidates: [token] },
      });
      assert.equal(
        (await new Planner(store, { chainId: 5042 }, { rpc }).history(100000n))[
          key
        ].scannedTo,
        "80000",
      );
      await p.checkpoint(100001n, nextHash, {
        key,
        value: { scannedTo: "40000", candidates: [other] },
      });
      assert.equal((await p.history(100001n))[key].scannedTo, "80000");
      oldHash = "0x" + "c".repeat(64);
      assert.deepEqual(await p.history(100001n), {});
      await p.checkpoint(100001n, nextHash, {
        key,
        value: { scannedTo: "39999", candidates: [other] },
      });
      assert.deepEqual((await p.history(100001n))[key].candidates, [other]);
      await assert.rejects(
        p.checkpoint(100001n, hash, {
          key,
          value: { scannedTo: "70000", candidates: [token] },
        }),
        /Canonical/,
      );
      assert.equal((await p.history(100001n))[key].scannedTo, "39999");
    } finally {
      await store.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);

test("full metadata discovery batches registry addresses and degrades a truncated batch to one read per index", async () => {
  const { readPadLaunches } = await import("../lib/discover.mjs");
  const { SEL } = await import("../lib/abi.mjs");
  const pad = "0x" + "3".repeat(40),
    words = (...xs) =>
      "0x" + xs.map((x) => BigInt(x).toString(16).padStart(64, "0")).join("");
  let batchCalls = 0,
    broken = false;
  const rpc = {
    call: async (to, data) => {
      if (data === SEL.tokenCount) return { ok: true, ret: words(2) };
      if (data.startsWith(SEL.getTokens)) {
        batchCalls++;
        const from = Number(BigInt("0x" + data.slice(10, 74)));
        const n = Number(BigInt("0x" + data.slice(74, 138)));
        // A truncated BATCH answers one entry where two were asked for; a
        // one-index read is answered by index, as the contract does.
        if (n > 1) return { ok: true, ret: broken ? words(32, 1, token) : words(32, 2, token, other) };
        return { ok: true, ret: words(32, 1, [token, other][from]) };
      }
      if (data.startsWith(SEL.launches))
        return { ok: true, ret: words(pad, 0, 0, 0, 0, pad, pad, pad, pad, 1) };
      return { ok: true, ret: words(0) };
    },
  };
  const result = await readPadLaunches(rpc, pad, "v3", { limit: 2 });
  assert.equal(result.ok, true);
  assert.equal(batchCalls, 1);
  assert.deepEqual(
    result.launches.map((l) => l.token),
    [token, other],
  );
  assert.ok(result.launches.every((l) => l.metadataScope === undefined));
  assert.equal(result.pageFellBack, null);
  // Discarded rather than repaired, and the pad is still read (435ec20f).
  broken = true;
  batchCalls = 0;
  const degraded = await readPadLaunches(rpc, pad, "v3", { limit: 2 });
  assert.equal(degraded.ok, true);
  assert.match(degraded.pageFellBack, /incomplete registry page/);
  assert.deepEqual(
    degraded.launches.map((l) => l.token),
    [token, other],
  );
  assert.equal(batchCalls, 3, "the truncated batch, then one read per index");
});

test("unanchored legacy reads ignore the new cached history", async () => {
  const cache = { from: "0", scannedTo: "200", last: "200", logs: [] };
  const state = {
    [`collectHistory:${token}`]: cache,
    [`lastCollect:${token}`]: "15",
  };
  const result = await collectionHistory(
    {
      getLogsPaged: async (_f, a, b) => {
        assert.equal(a, 15n);
        assert.equal(b, 50n);
        return [{ blockNumber: "40" }];
      },
    },
    token,
    50n,
    state,
    { useCache: false },
  );
  assert.equal(result.block, 40n);
  assert.equal(state[`collectHistory:${token}`], cache);
  assert.equal(state[`lastCollect:${token}`], "40");
});

import { defaultRpcInterval, Rpc } from "../lib/rpc.mjs";
test("RPC pacing has an explicit validated default and never silently disables throttling", () => {
  assert.equal(defaultRpcInterval({}), 200);
  assert.equal(defaultRpcInterval({ FEE_RPC_MIN_INTERVAL_MS: "100" }), 100);
  for (const value of ["0", "-1", "", "NaN", "Infinity", "1.5", "60001"])
    assert.throws(
      () => defaultRpcInterval({ FEE_RPC_MIN_INTERVAL_MS: value }),
      /must be/,
    );
  assert.equal(
    new Rpc("http://localhost", { minIntervalMs: 0 }).minIntervalMs,
    0,
  );
  assert.throws(
    () => new Rpc("http://localhost", { minIntervalMs: NaN }),
    /pacing/,
  );
});

import { Monitor } from "./monitoring.mjs";
import { HistoryWorker } from "./history-worker.mjs";
test(
  "history-only worker rotates past failures, persists progress and never queues transactions",
  { skip: !db },
  async () => {
    const root = new Store(db),
      schema = "hw_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const u = new URL(db);
    u.searchParams.set("options", `-c search_path=${schema}`);
    const store = new Store(u.href);
    const third = "0x" + "3".repeat(40),
      calls = [];
    const rpc = {
      headBlockNumber: async () => 100000n,
      send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
    };
    try {
      await store.migrate();
      const config = { chainId: 5042, confirmations: 1 };
      const p = new Planner(store, config, { rpc });
      for (const t of [token, other, third]) {
        await store.launch({
          id: t,
          chainId: 5042,
          pad: token,
          token: t,
          kind: "v3",
          discoveredBlock: 1,
        });
        await p.checkpoint(100000n, hash, {
          key: `holders:${t}`,
          value: { scannedTo: "10", candidates: [t] },
        });
      }
      const worker = new HistoryWorker(store, config, {
        rpc,
        maxTokens: 2,
        scan: async (_r, t, at, _state, { checkpoint }) => {
          calls.push(t);
          if (t !== third) throw Error("unavailable");
          await checkpoint({
            key: `holders:${t}`,
            value: { scannedTo: String(at), candidates: [t] },
          });
          return { ok: true };
        },
      });
      assert.equal((await worker.pass()).unavailable, 2);
      assert.equal((await worker.pass()).caughtUp, 1);
      assert.equal(calls[2], third);
      assert.equal(
        (await p.history(100000n))[`holders:${third}`].scannedTo,
        "100000",
      );
      assert.equal(
        (await p.history(100000n))[`holders:${token}`].scannedTo,
        "10",
      );
      assert.equal(
        (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0].count,
        "0",
      );
      await store.withSender(5042, "history-worker", async () => {
        await assert.rejects(worker.pass(), /already owned/);
      });
      await new Monitor(
        store,
        { ...config, buildId: "history-audit", endpointAlias: "local" },
        "history",
      ).run(async () => ({ state: "incomplete", unavailable: 1 }));
      assert.equal(
        (
          await store.pool.query(
            "SELECT state FROM fee_workers WHERE role='history'",
          )
        ).rows[0].state,
        "incomplete",
      );
    } finally {
      await store.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);

test(
  "history worker bootstraps a registered tracker after first-scan failure without trusting cached candidates",
  { skip: !db },
  async () => {
    const root = new Store(db),
      schema = "boot_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const u = new URL(db);
    u.searchParams.set("options", `-c search_path=${schema}`);
    const store = new Store(u.href),
      calls = [];
    const config = { chainId: 5042, confirmations: 1 };
    const rpc = {
      headBlockNumber: async () => 100000n,
      send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
    };
    try {
      await store.migrate();
      for (const [id, t, chain, block, tracker] of [
        ["first", token, 5042, 1, other],
        ["duplicate", token, 5042, 1, other],
        ["next", other, 5042, 1, token],
        ["zero", "0x" + "3".repeat(40), 5042, 1, "0x" + "0".repeat(40)],
        ["future", "0x" + "4".repeat(40), 5042, 100001, token],
        ["wrong-chain", "0x" + "5".repeat(40), 1, 1, token],
        ["registry-only", "0x" + "6".repeat(40), 5042, 1, null],
      ])
        await store.launch({
          id,
          chainId: chain,
          pad: id === "duplicate" ? other : token,
          token: t,
          kind: "v4",
          discoveredBlock: block,
          tracker,
          candidates: ["untrusted"],
        });
      let fail = true;
      const options = {
        rpc,
        maxTokens: 1,
        scan: async (_r, t, at, state, { checkpoint }) => {
          calls.push(t);
          assert.deepEqual(state, {});
          if (t === token && fail) throw Error("first archive read failed");
          await checkpoint({
            key: `holders:${t}`,
            value: { scannedTo: String(at), candidates: [other] },
          });
          return { ok: true, candidates: [other] };
        },
      };
      const first = await new HistoryWorker(store, config, options).pass();
      assert.equal(first.examined, 1);
      assert.equal(first.unavailable, 1);
      assert.equal(first.bootstrapAttempts, 1);
      assert.equal(
        (
          await store.pool.query(
            "SELECT count(*) FROM fee_cursors WHERE name LIKE 'history:%'",
          )
        ).rows[0].count,
        "0",
      );
      const second = await new HistoryWorker(store, config, options).pass();
      assert.equal(second.caughtUp, 1);
      assert.equal(second.bootstrapAttempts, 1);
      fail = false;
      const third = await new HistoryWorker(store, config, options).pass();
      assert.equal(third.caughtUp, 1);
      assert.equal(third.bootstrapAttempts, 1);
      assert.deepEqual(calls, [token, other, token]);
      const saved = await new Planner(store, config, { rpc }).history(100000n);
      assert.deepEqual(
        Object.keys(saved).sort(),
        [`holders:${token}`, `holders:${other}`].sort(),
      );
      assert.deepEqual(saved[`holders:${token}`].candidates, [other]);
      assert.equal(
        (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0].count,
        "0",
      );
    } finally {
      await store.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);

test(
  "history bootstrap does not treat a corrupt existing checkpoint as an empty first scan",
  { skip: !db },
  async () => {
    const root = new Store(db),
      schema = "badboot_" + randomUUID().replaceAll("-", "");
    await root.pool.query(`CREATE SCHEMA ${schema}`);
    const u = new URL(db);
    u.searchParams.set("options", `-c search_path=${schema}`);
    const store = new Store(u.href);
    let scans = 0;
    const rpc = {
      headBlockNumber: async () => 100000n,
      send: async (m) => (m === "eth_chainId" ? "0x13b2" : { hash }),
    };
    try {
      await store.migrate();
      await store.launch({
        id: token,
        chainId: 5042,
        pad: other,
        token,
        kind: "v4",
        discoveredBlock: 1,
        tracker: other,
      });
      await store.pool.query(
        "INSERT INTO fee_cursors(name,block_number,block_hash,state) VALUES($1,$2,$3,$4)",
        [`history:5042:holders:${token}`, "100", hash, JSON.stringify(null)],
      );
      const result = await new HistoryWorker(
        store,
        { chainId: 5042, confirmations: 1 },
        {
          rpc,
          scan: async () => {
            scans++;
            throw Error("must not scan");
          },
        },
      ).pass();
      assert.equal(result.unavailable, 1);
      assert.equal(result.bootstrapAttempts, 0);
      assert.equal(scans, 0);
      assert.equal(
        (
          await store.pool.query(
            "SELECT state FROM fee_cursors WHERE name=$1",
            [`history:5042:holders:${token}`],
          )
        ).rows[0].state,
        null,
      );
    } finally {
      await store.close();
      await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.close();
    }
  },
);
