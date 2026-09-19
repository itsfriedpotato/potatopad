import test from "node:test";
import assert from "node:assert/strict";
import { Rpc } from "../lib/rpc.mjs";
import { walkDeployer, mapReads } from "../lib/discover.mjs";

test("fixed-block cache deduplicates matching reads but not different pins, callers or live state", async () => {
  assert.throws(
    () => new Rpc("http://localhost", { cacheReads: true }),
    /fixed block/,
  );
  const rpc = new Rpc("http://localhost", { blockTag: 100, cacheReads: true });
  let n = 0;
  rpc._send = async () => {
    n++;
    return "0x01";
  };
  const p = [{ to: "0x01", data: "0x02" }, "0x64"];
  await Promise.all([rpc.send("eth_call", p), rpc.send("eth_call", p)]);
  assert.equal(n, 1);
  assert.equal(rpc.cacheHits, 1);
  await rpc.send("eth_call", [{ ...p[0], from: "0x03" }, p[1]]);
  await rpc.send("eth_call", [p[0], "0x63"]);
  await rpc.send("eth_call", [p[0], "0x63"]);
  await rpc.send("eth_getBlockByNumber", ["0x64", false]);
  await rpc.send("eth_getBlockByNumber", ["0x64", false]);
  await rpc.send("eth_getTransactionReceipt", ["0x01"]);
  await rpc.send("eth_getTransactionReceipt", ["0x01"]);
  assert.equal(n, 7);
  const fresh = new Rpc("http://localhost", {
    blockTag: 100,
    cacheReads: true,
  });
  fresh._send = async () => {
    n++;
    return "0x02";
  };
  assert.equal(await fresh.send("eth_call", p), "0x02");
  assert.equal(n, 8);
});

test("shared historical prices reuse exact reads without mixing block or caller state", async () => {
  const rpc = new Rpc("http://localhost", { blockTag: 100, cacheReads: true });
  let reads = 0;
  rpc._send = async (_method, params) => {
    reads++;
    return params[0].from ? "0x99" : params[1];
  };
  // Ten consumers, three identical price checkpoints each: 30 logical reads,
  // three provider reads. This is a transport fixture, not a production forecast.
  const prices = await Promise.all(Array.from({ length: 10 }, () =>
    Promise.all([98, 99, 100].map(at => rpc.callAt("pool", "slot0", at)))));
  for (const p of prices) assert.deepEqual(p.map(x => x.ret), ["0x62", "0x63", "0x64"]);
  assert.equal(reads, 3);
  assert.equal(rpc.cacheHits, 27);
  assert.equal((await rpc.callAt("pool", "slot0", 99, "sender")).ret, "0x99");
  assert.equal(reads, 4);
  for (const tag of ["latest", "pending", "safe", "finalized", "0x65"]) {
    await rpc.send("eth_call", [{ to: "pool", data: "slot0" }, tag]);
    await rpc.send("eth_call", [{ to: "pool", data: "slot0" }, tag]);
  }
  assert.equal(reads, 14);
});

test("pinned balances deduplicate, historical failures retry and new runs read again", async () => {
  const rpc = new Rpc("http://localhost", { blockTag: 100, cacheReads: true });
  let reads = 0;
  rpc._send = async () => {
    if (++reads === 1) throw Error("archive unavailable");
    return "0x12";
  };
  const p = ["account", "0x63"];
  await assert.rejects(rpc.send("eth_getBalance", p), /archive unavailable/);
  assert.equal(await rpc.send("eth_getBalance", p), "0x12");
  assert.equal(await rpc.send("eth_getBalance", p), "0x12");
  assert.equal(reads, 2);
  const next = new Rpc("http://localhost", { blockTag: 101, cacheReads: true });
  next._send = async () => "0x34";
  assert.equal(await next.send("eth_getBalance", p), "0x34");
  // Verification and execution-related queries must always reach the provider.
  for (const method of ["eth_getBlockByNumber", "eth_estimateGas", "eth_sendRawTransaction", "eth_getLogs"]) {
    const before = reads;
    await rpc.send(method, p);
    await rpc.send(method, p);
    assert.equal(reads, before + 2);
  }
});

test("failed or unavailable reads are retried and cache memory is bounded", async () => {
  const rpc = new Rpc("http://localhost", { blockTag: 1, cacheReads: true });
  let n = 0;
  rpc._send = async () => {
    if (++n === 1) throw Error("outage");
    return n === 2 ? undefined : "0x01";
  };
  const p = [{}, "0x1"];
  await assert.rejects(rpc.send("eth_call", p), /outage/);
  assert.equal(await rpc.send("eth_call", p), undefined);
  assert.equal(await rpc.send("eth_call", p), "0x01");
  assert.equal(n, 3);
  for (let i = 0; i < 4100; i++)
    await rpc.send("eth_call", [{ data: String(i) }, "0x1"]);
  assert.equal(rpc.readCache.size, 4096);
});

test("a failed nonce is revisited rather than skipped by the high-water mark", async () => {
  let fail = true;
  let calls = 0;
  const rpc = {
    nonce: async () => 5,
    call: async () => {
      const i = calls++;
      if (fail && i === 2) throw Error("RPC unavailable");
      return { ok: true, ret: "0x" };
    },
  };
  const d = "0x" + "1".repeat(40);
  const first = await walkDeployer(rpc, d);
  assert.equal(first.nonce, 5);
  assert.equal(first.nextNonce, 2);
  assert.equal(first.unreadable.length, 1);
  fail = false;
  calls = 0;
  const next = await walkDeployer(rpc, d, { fromNonce: first.nextNonce });
  assert.equal(calls, 3);
  assert.equal(next.nextNonce, 5);
  assert.equal(next.unreadable.length, 0);
});

test("bounded readers preserve ordering and drain in-flight work before failure", async () => {
  let active = 0,
    peak = 0,
    started = [];
  const result = await mapReads([0, 1, 2, 3, 4, 5, 6], 3, async (i) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 7 - i));
    active--;
    return i;
  });
  assert.deepEqual(result, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(peak, 3);
  await assert.rejects(
    mapReads([0, 1, 2, 3, 4], 3, async (i) => {
      started.push(i);
      active++;
      try {
        if (i === 0) throw Error("read failed");
        await new Promise((r) => setTimeout(r, 5));
      } finally {
        active--;
      }
    }),
    /read failed/,
  );
  assert.equal(active, 0);
  assert.deepEqual(started, [0, 1, 2]);
  await assert.rejects(
    mapReads([], 0, async () => {}),
    /concurrency/,
  );
});

test("append-only discovery starts at the saved index and resets a shrinking registry", async () => {
  const { readAllPadLaunches } = await import("../lib/discover.mjs");
  const offsets = [];
  let count = 8;
  const readPage = async (_r, pad, _k, { offset }) => {
    offsets.push(offset);
    return {
      pad,
      ok: true,
      tokenCount: count,
      nextIndex: null,
      launches: Array.from({ length: Math.max(0, count - offset) }, (_, i) => ({
        ok: true,
        index: offset + i,
      })),
    };
  };
  let r = await readAllPadLaunches({}, "pad", "v3", { fromIndex: 5, readPage });
  assert.deepEqual(
    r.launches.map((x) => x.index),
    [5, 6, 7],
  );
  assert.deepEqual(offsets, [5]);
  offsets.length = 0;
  count = 2;
  r = await readAllPadLaunches({}, "pad", "v3", { fromIndex: 8, readPage });
  assert.deepEqual(offsets, [8, 0]);
  assert.deepEqual(
    r.launches.map((x) => x.index),
    [0, 1],
  );
  await assert.rejects(
    readAllPadLaunches({}, "pad", "v3", { fromIndex: -1, readPage }),
    /cursor/,
  );
});

test("registry-only reads authenticate the launch without calling reward or conversion getters", async () => {
  const { readPadLaunches } = await import("../lib/discover.mjs");
  const { SEL } = await import("../lib/abi.mjs");
  const { FIXED_QUOTE } = await import("../lib/lines.mjs");
  const pad = "0x" + "1".repeat(40),
    token = "0x" + "2".repeat(40);
  const words = (...xs) =>
    "0x" + xs.map((x) => BigInt(x).toString(16).padStart(64, "0")).join("");
  const calls = [];
  let count = 1,
    malformed = false;
  const rpc = {
    call: async (to, data) => {
      calls.push(data);
      assert.equal(to, pad);
      if (data === SEL.tokenCount) return { ok: true, ret: words(count) };
      if (data.startsWith(SEL.getTokens)) {
        // Index-aware, because the degraded path reads one index at a time and
        // a mock that ignores the offset answers every index with index 0.
        const from = Number(BigInt("0x" + data.slice(10, 74)));
        const n = Number(BigInt("0x" + data.slice(74, 138)));
        const page = Array.from({ length: count }, (_, i) => (i ? pad : token)).slice(from, from + n);
        // A malformed BATCH: the length word says one entry and two follow.
        return { ok: true, ret: words(32, malformed && n > 1 ? 1 : page.length, ...page) };
      }
      if (data.startsWith(SEL.launches))
        return { ok: true, ret: words(pad, 0, 0, 0, 0, pad, pad, pad, pad, 1) };
      throw Error("unexpected detailed getter " + data);
    },
  };
  const r = await readPadLaunches(rpc, pad, "v3", { registryOnly: true });
  assert.equal(r.ok, true);
  assert.equal(r.launches[0].ok, true);
  assert.equal(r.launches[0].quoteAsset, FIXED_QUOTE.asset);
  assert.equal(r.launches[0].metadataScope, "registry");
  assert.equal(r.launches[0].token, token);
  assert.equal(calls.length, 4);
  count = 2;
  calls.length = 0;
  const bulk = await readPadLaunches(rpc, pad, "v3", { registryOnly: true });
  assert.equal(bulk.launches.length, 2);
  assert.equal(calls.length, 5);
  assert.equal(bulk.pageFellBack, null, "a well-formed page is trusted");
  // A malformed page no longer blacks out the pad (435ec20f: one bad word cost
  // Portal #6 all 268 launches). It is discarded, not repaired, and every index
  // is read on its own - so the answer is still right, it is slower, and the
  // result says why.
  malformed = true;
  calls.length = 0;
  const degraded = await readPadLaunches(rpc, pad, "v3", { registryOnly: true });
  assert.equal(degraded.ok, true);
  assert.match(degraded.pageFellBack, /incomplete registry page/);
  assert.deepEqual(
    degraded.launches.map((l) => [l.ok, l.token]),
    [
      [true, token],
      [true, pad],
    ],
  );
  assert.equal(calls.length, 7, "the discarded batch plus one read per index");
});
