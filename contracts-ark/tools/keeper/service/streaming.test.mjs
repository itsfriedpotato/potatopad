import test from "node:test";
import assert from "node:assert/strict";
import { readAllPadLaunches } from "../lib/discover.mjs";
const page = (offset, count = 3) => ({
  pad: "pad",
  kind: "v3",
  ok: true,
  tokenCount: count,
  launches: [{ index: offset, ok: true, token: `token-${offset}` }],
  nextIndex: offset + 1 < count ? offset + 1 : null,
});
test("streaming evaluates before later reads and waits for durable callback", async () => {
  const events = [];
  const result = await readAllPadLaunches({}, "pad", "v3", {
    pageSize: 1,
    readPage: async (_r, _p, _k, { limit, offset }) => {
      assert.equal(limit, 1);
      events.push(`read-${offset}`);
      return page(offset);
    },
    onPage: async (p) => {
      await new Promise((resolve) => setImmediate(resolve));
      events.push(`saved-${p.launches[0].index}`);
    },
  });
  assert.deepEqual(events, [
    "read-0",
    "saved-0",
    "read-1",
    "saved-1",
    "read-2",
    "saved-2",
  ]);
  assert.equal(result.launches.length, 3);
});
test("callback failure stops discovery; earlier work survives later RPC failure", async () => {
  for (const callbackFails of [true, false]) {
    const saved = [],
      reads = [];
    await assert.rejects(
      readAllPadLaunches({}, "pad", "v3", {
        pageSize: 1,
        readPage: async (_r, _p, _k, { offset }) => {
          reads.push(offset);
          if (!callbackFails && offset === 1) throw Error("RPC failed");
          return page(offset);
        },
        onPage: async (p) => {
          if (callbackFails) throw Error("database failed");
          saved.push(p.launches[0].index);
        },
      }),
      callbackFails ? /database failed/ : /RPC failed/,
    );
    assert.deepEqual(saved, callbackFails ? [] : [0]);
    assert.deepEqual(reads, callbackFails ? [0] : [0, 1]);
  }
});
test("changed count is refused before emitting inconsistent page", async () => {
  const saved = [];
  const result = await readAllPadLaunches({}, "pad", "v3", {
    pageSize: 1,
    readPage: async (_r, _p, _k, { offset }) => page(offset, offset ? 4 : 3),
    onPage: async (p) => saved.push(p.launches[0].index),
  });
  assert.equal(result.ok, false);
  assert.match(result.why, /Token count changed/);
  assert.deepEqual(saved, [0]);
});
test("stream page size cannot be zero, fractional, negative or unbounded", async () => {
  for (const pageSize of [0, -1, 0.5, 501, Infinity])
    await assert.rejects(
      readAllPadLaunches({}, "pad", "v3", {
        pageSize,
        readPage: () => {
          throw Error("must not read");
        },
      }),
      /page size/,
    );
});

import { randomUUID } from "node:crypto";
import { Store } from "./store.mjs";
import { Planner } from "./planner.mjs";
const db = process.env.FEE_TEST_DATABASE_URL;
const addr = "0x" + "1".repeat(40),
  hash = "0x" + "2".repeat(64);
async function fixture(fn) {
  const root = new Store(db),
    schema = "stream_" + randomUUID().replaceAll("-", "");
  await root.pool.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(db);
  url.searchParams.set("options", `-c search_path=${schema}`);
  const store = new Store(url.href);
  try {
    await store.migrate();
    await fn(store);
  } finally {
    await store.close();
    await root.pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await root.close();
  }
}
for (const failure of ["later-read", "database", "reorg"]) {
  test(
    `streamed planner ${failure}: durable jobs are bounded and completion cursor stays unset`,
    { skip: !db },
    () =>
      fixture(async (store) => {
        const cfg = {
          chainId: 5042,
          confirmations: 1,
          buildId: "stream-audit",
          endpointAlias: "local",
        };
        let changed = false;
        const rpc = {
          headBlockNumber: async () => 100n,
          send: async (m) =>
            m === "eth_chainId"
              ? "0x13b2"
              : { hash: changed ? "0x" + "3".repeat(64) : hash },
        };
        if (failure === "database")
          store.evaluate = async () => {
            throw Error("database failed");
          };
        const planner = new Planner(store, cfg, {
          rpc,
          run: async ({ observer }) => {
            if (failure === "reorg") changed = true;
            await observer.launch({
              launch: {
                pad: addr,
                token: addr,
                index: 0,
                kind: "v3",
                ok: true,
              },
              actions: [
                {
                  action: "collect",
                  ok: true,
                  act: true,
                  token: addr,
                  locker: addr,
                  calldata: "0xe5225381",
                },
              ],
            });
            // Simulate a later launch reader failing before discovery/complete callbacks.
            throw Error("later read failed");
          },
        });
        await assert.rejects(planner.pass(), /failed|Canonical block changed/);
        assert.equal(
          (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0]
            .count,
          failure === "later-read" ? "1" : "0",
        );
        assert.equal(
          (
            await store.pool.query(
              "SELECT count(*) FROM fee_cursors WHERE name LIKE 'discovery:%'",
            )
          ).rows[0].count,
          "0",
        );
        assert.equal(
          (await store.pool.query("SELECT state FROM fee_runs")).rows[0].state,
          "failed",
        );
        if (failure === "later-read") {
          await assert.rejects(planner.pass(), /later read failed/);
          assert.equal(
            (await store.pool.query("SELECT count(*) FROM fee_jobs")).rows[0]
              .count,
            "1",
          );
        }
      }),
  );
}

test(
  "discovery completion refuses registry writes after its snapshot reorgs",
  { skip: !db },
  () =>
    fixture(async (store) => {
      let changed = false;
      const rpc = {
        headBlockNumber: async () => 100n,
        send: async (m) =>
          m === "eth_chainId"
            ? "0x13b2"
            : { hash: changed ? "0x" + "3".repeat(64) : hash },
      };
      const planner = new Planner(
        store,
        {
          chainId: 5042,
          confirmations: 1,
          buildId: "stream-audit",
          endpointAlias: "local",
        },
        {
          rpc,
          run: async ({ observer }) => {
            changed = true;
            await observer.discovery({
              disc: {
                padLaunches: [
                  {
                    pad: addr,
                    launches: [{ token: addr, kind: "v3", ok: true }],
                  },
                ],
              },
            });
            throw Error("expected canonical refusal before metadata write");
          },
        },
      );
      await assert.rejects(planner.pass());
      assert.equal(
        (await store.pool.query("SELECT count(*) FROM fee_launches")).rows[0]
          .count,
        "0",
      );
    }),
);

test("bounded multi-launch pages publish before the next batch without dropping the tail", async () => {
  const saved = [];
  const result = await readAllPadLaunches({}, "pad", "v3", {
    pageSize: 4,
    readPage: async (_r, _p, _k, { limit, offset }) => {
      assert.equal(saved.length, offset);
      const launches = Array.from(
        { length: Math.min(limit, 9 - offset) },
        (_, i) => ({ index: offset + i, ok: true }),
      );
      return {
        pad: "pad",
        ok: true,
        tokenCount: 9,
        launches,
        nextIndex:
          offset + launches.length < 9 ? offset + launches.length : null,
      };
    },
    onPage: async (p) => saved.push(...p.launches.map((l) => l.index)),
  });
  assert.deepEqual(saved, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result.launches.length, 9);
});
