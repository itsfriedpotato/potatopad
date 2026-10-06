import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { RpcPool, READ_METHODS, LEARNED_TTL_MS } from "../src/core/rpc/pool.ts";
import { AllEndpointsFailed, EndpointFailure, ExecutionRevert, MethodNotAllowed } from "../src/core/rpc/errors.ts";
import { BENCH_MS } from "../src/core/rpc/health.ts";
import type { EndpointConfig } from "../src/core/config/index.ts";
import { createLogger } from "../src/core/log/index.ts";
import { FakeEndpoint, FakeClock, MODELS, fakeNet, syntheticLogs, CHAIN_ID, HEAD, EMITTER } from "./fakes/arc.ts";
import type { FakeSpec, Fault } from "./fakes/arc.ts";

function setup(specs: [string, FakeSpec][], cfg: Partial<EndpointConfig>[] = []) {
  const clock = new FakeClock();
  const eps = specs.map(([name, s]) => new FakeEndpoint(`https://${name}.test/rpc`, s));
  const lines: Record<string, unknown>[] = [];
  const pool = new RpcPool({
    chainId: CHAIN_ID,
    endpoints: eps.map((e, i) => ({ url: e.url, priority: i, canSend: false, ...cfg[i] })),
    transport: fakeNet(...eps),
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0.5,
    logger: createLogger({ level: "debug", sink: (l) => lines.push(JSON.parse(l)), now: clock.now }),
  });
  const reset = () => eps.forEach((e) => (e.log.length = 0));
  return { clock, eps, pool, lines, reset };
}

const expected = (from: number, to: number) => syntheticLogs(from, to).map((l) => `${l.blockNumber}:${l.logIndex}`);
const keys = (logs: { blockNumber: string; logIndex: string }[]) => logs.map((l) => `${l.blockNumber}:${l.logIndex}`);
const spans = (ep: FakeEndpoint) =>
  ep.calls("eth_getLogs").map((c) => {
    const f = c.params[0] as { fromBlock: string; toBlock: string };
    return parseInt(f.toBlock, 16) - parseInt(f.fromBlock, 16) + 1;
  });

// ─────────────────────────────────────────────── R-RPC-1: capabilities, probe, routing

describe("R-RPC-1 capabilities are measured by the startup probe", () => {
  test("probe measures each model's getLogs range, topic0 list, history depth and batch size", async () => {
    const { pool } = setup([["thirdweb", MODELS.thirdweb!], ["drpc", MODELS.drpc!], ["arcio", MODELS.arcio!], ["arcscan", MODELS.arcscan!]], [{ canSend: true }]);
    const probes = await pool.start();
    const by = Object.fromEntries(probes.map((p) => [p.endpoint.split("//")[1]!.split(".")[0]!, p]));
    assert.equal(by.thirdweb!.caps.logsMaxRange, 1_000);
    assert.equal(by.drpc!.caps.logsMaxRange, 100);
    assert.equal(by.arcio!.caps.logsMaxRange, 10_000);
    assert.equal(by.arcio!.caps.logsMaxTopics, 10);
    assert.equal(by.arcio!.caps.historyDepth, "full");
    assert.equal(by.arcscan!.caps.historyDepth, 1_000_000);
    assert.equal(by.drpc!.caps.batchMax, 3);
    assert.equal(by.arcio!.caps.batchMax, 10);
    assert.equal(by.thirdweb!.caps.canSend, true, "canSend comes from config");
    assert.equal(by.drpc!.caps.canSend, false);
    for (const p of probes) {
      assert.equal(p.chainId, CHAIN_ID);
      assert.equal(p.head, HEAD);
      assert.equal(p.outcome, "active");
      assert.match(p.measuredAt, /^2026-10-05T/);
    }
  });

  test("live 2026-10-05: getLogs 429s during the probe are retried, not read as 'range 0'", async () => {
    const { pool, eps, clock } = setup([["arcio", MODELS.arcio!]]);
    eps[0]!.methodFaults.set("eth_getLogs", ["429", "429"]);
    const [p] = await pool.start();
    assert.equal(p!.caps.logsMaxRange, 10_000);
    assert.deepEqual(p!.incomplete, []);
    assert.deepEqual(p!.notes.slice(0, 2), ["http-429 HTTP 429", "http-429 HTTP 429"]);
    assert.deepEqual(clock.slept.slice(0, 2), [1_500, 3_000]);
  });

  test("persistent 429 on getLogs: cap left unmeasured (0, 'incomplete'), endpoint still serves other calls, reprobe fixes it", async () => {
    const { pool, eps, reset } = setup([["arcio", MODELS.arcio!], ["thirdweb", MODELS.thirdweb!]]);
    eps[0]!.methodFaults.set("eth_getLogs", ["*", "429"]);
    const [a] = await pool.start();
    assert.equal(a!.caps.logsMaxRange, 0);
    assert.deepEqual(a!.incomplete, ["logsMaxRange (at 10000)"]);
    assert.equal(a!.caps.batchMax, 10, "batch measured anyway");
    reset();
    await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 2_000, toBlock: HEAD - 1 });
    assert.equal(eps[0]!.calls("eth_getLogs").length, 0, "no logs routed to an unmeasured endpoint");
    reset();
    assert.equal(await pool.request("eth_blockNumber"), "0x" + HEAD.toString(16));
    assert.equal(eps[0]!.calls("eth_blockNumber").length, 1, "still the preferred endpoint for plain calls");
    eps[0]!.methodFaults.clear();
    const [again] = await pool.reprobeIncomplete();
    assert.equal(again!.caps.logsMaxRange, 10_000);
    assert.deepEqual(again!.incomplete, []);
    assert.equal(pool.probes[0]!.caps.logsMaxRange, 10_000);
  });

  test("live 2026-10-05: arc-scan 530 on identity → benched with 'identity' incomplete; reprobe admits it", async () => {
    const { pool, eps } = setup([["arcscan", MODELS.arcscan!], ["arcio", MODELS.arcio!]]);
    eps[0]!.queue.push("cf530");
    const [s] = await pool.start();
    assert.equal(s!.outcome, "benched");
    assert.equal(s!.chainId, null);
    assert.deepEqual(s!.incomplete, ["identity"]);
    const [again] = await pool.reprobeIncomplete();
    assert.equal(again!.outcome, "active");
    assert.equal(again!.caps.historyDepth, 1_000_000);
  });

  test("config can lower a measured cap, never raise it", async () => {
    const { pool, eps } = setup([["arcio", MODELS.arcio!], ["drpc", MODELS.drpc!]], [{ logsMaxRange: 500, batchMax: 2 }, { logsMaxRange: 5_000 }]);
    const [a, d] = await pool.start();
    assert.equal(a!.caps.logsMaxRange, 500);
    assert.equal(a!.caps.batchMax, 2);
    assert.equal(d!.caps.logsMaxRange, 100, "config 5,000 does not lift drpc's measured 100");
    assert.ok(spans(eps[0]!).every((n) => n <= 500), "probe respects the configured range ceiling");
    assert.ok(spans(eps[1]!).every((n) => n <= 5_000), "probe does not exceed a looser ceiling");
  });

  test("dRPC is never first for logs: windows go to the widest endpoint", async () => {
    const { pool, eps, reset } = setup([["drpc", MODELS.drpc!], ["arcio", MODELS.arcio!]]);
    await pool.start();
    reset();
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 20_000, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 20_000, HEAD - 1));
    assert.equal(eps[0]!.calls("eth_getLogs").length, 0, "drpc (priority 0) took no getLogs");
    assert.deepEqual(spans(eps[1]!), [10_000, 10_000]);
  });

  test("calls go only to endpoints that can serve them: no-logs endpoint, shallow history, topic0 cap", async () => {
    const { pool, eps, reset } = setup([
      ["nologs", { rangeLimit: 0 }],
      ["arcscan", MODELS.arcscan!],
      ["arcio", { ...MODELS.arcio!, rangeLimit: 2_000, maxTopics: 4 }],
    ]);
    const probes = await pool.start();
    assert.equal(probes[0]!.caps.logsMaxRange, 0);
    reset();
    // Recent range: arcscan (10k) is widest.
    await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 5_000, toBlock: HEAD });
    assert.equal(eps[0]!.calls("eth_getLogs").length, 0);
    assert.ok(eps[1]!.calls("eth_getLogs").length > 0);
    reset();
    // Older than arcscan's 1M history: only arcio can serve it.
    const old = await pool.getLogs({ address: EMITTER, fromBlock: 1_000, toBlock: 3_999 });
    assert.deepEqual(keys(old), expected(1_000, 3_999));
    assert.equal(eps[1]!.calls("eth_getLogs").length, 0);
    assert.deepEqual(spans(eps[2]!), [2_000, 1_000]);
    reset();
    // 6 topic0s: arcio's cap is 4, arcscan's is 10.
    const six = Array.from({ length: 6 }, (_, i) => "0x" + String(i).padStart(64, "0"));
    await pool.getLogs({ address: EMITTER, topics: [six], fromBlock: HEAD - 100, toBlock: HEAD });
    assert.equal(eps[2]!.calls("eth_getLogs").length, 0);
  });

  test("read-only: a send is refused before any byte leaves", async () => {
    const { pool, eps, reset } = setup([["arcio", MODELS.arcio!]]);
    await pool.start();
    reset();
    assert.equal(READ_METHODS.has("eth_sendRawTransaction"), false);
    await assert.rejects(pool.request("eth_sendRawTransaction", ["0x00"]), MethodNotAllowed);
    await assert.rejects(pool.batch([{ method: "eth_sendRawTransaction", params: ["0x00"] }]), MethodNotAllowed);
    assert.equal(eps[0]!.log.length, 0);
  });
});

// ─────────────────────────────────────────────── eth_chainId per endpoint

describe("eth_chainId is asserted per endpoint (5042)", () => {
  test("a wrong-chain endpoint is disabled at start and never carries traffic", async () => {
    const { pool, eps, lines, reset } = setup([["wrong", { ...MODELS.arcio!, chainId: 1 }], ["arcio", MODELS.arcio!]]);
    const probes = await pool.start();
    assert.equal(probes[0]!.outcome, "disabled");
    assert.equal(probes[0]!.chainId, 1);
    assert.equal(eps[0]!.log.length, 1, "only eth_chainId was sent to it");
    reset();
    for (let i = 0; i < 5; i++) await pool.request("eth_blockNumber");
    await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 1_000, toBlock: HEAD });
    assert.equal(eps[0]!.log.length, 0);
    assert.ok(lines.some((l) => l["msg"] === "rpc endpoint disabled" && String(l["why"]).includes("chain-mismatch")));
    assert.equal(pool.snapshot()[0]!.state, "disabled");
  });

  test("start fails closed when no endpoint is on chain 5042", async () => {
    const { pool } = setup([["a", { chainId: 1 }], ["b", { chainId: 8453 }]]);
    await assert.rejects(pool.start(), AllEndpointsFailed);
  });

  test("an endpoint that moves chain while benched is disabled on re-admission", async () => {
    const { pool, eps, clock, reset } = setup([["flaky", MODELS.arcio!], ["arcio", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.spec.always = "cf530";
    for (let i = 0; i < 6; i++) await pool.request("eth_blockNumber");
    assert.equal(pool.snapshot()[0]!.state, "benched");
    eps[0]!.spec.always = undefined as unknown as Fault;
    delete eps[0]!.spec.always;
    eps[0]!.spec.chainId = 1;
    clock.advance(BENCH_MS);
    reset();
    await pool.request("eth_blockNumber");
    assert.equal(pool.snapshot()[0]!.state, "disabled");
    assert.deepEqual(eps[0]!.log.map((l) => l.method), ["eth_chainId"]);
  });
});

// ─────────────────────────────────────────────── R-RPC-2 health scoring

describe("R-RPC-2 health scoring", () => {
  test("below 50% success over 4+ calls: benched 60 s, re-probed, re-admitted", async () => {
    const { pool, eps, clock, reset, lines } = setup([["flaky", MODELS.arcio!], ["arcio", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.queue.push("cf530", "cf530", "cf530", "cf530");
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await pool.request("eth_blockNumber"));
    assert.deepEqual(results, Array(4).fill("0x" + HEAD.toString(16)), "every call still answered (failover)");
    const s = pool.snapshot()[0]!;
    assert.equal(s.state, "benched");
    assert.equal(s.benchedForMs, BENCH_MS);
    assert.ok(lines.some((l) => l["msg"] === "rpc endpoint benched"));
    reset();
    clock.advance(BENCH_MS - 1);
    await pool.request("eth_blockNumber");
    assert.equal(eps[0]!.log.length, 0, "still benched at 59.999 s");
    clock.advance(1);
    await pool.request("eth_blockNumber");
    assert.deepEqual(eps[0]!.log.map((l) => l.method), ["eth_chainId", "eth_blockNumber"], "chain id re-asserted, then traffic");
    assert.equal(pool.snapshot()[0]!.state, "active");
  });

  test("a single early failure does not bench (min samples)", async () => {
    const { pool, eps } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.queue.push("cf530");
    await pool.request("eth_blockNumber");
    assert.equal(pool.snapshot()[0]!.state, "active");
  });

  test("rolling 5-minute window and p95 latency, per endpoint and per method", async () => {
    const { pool, eps, clock } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    const slow = eps[0]!.handle;
    let delay = 0;
    eps[0]!.handle = async (b) => {
      clock.advance(delay);
      return slow(b);
    };
    for (let i = 1; i <= 20; i++) {
      delay = i * 10;
      await pool.request("eth_blockNumber");
    }
    let v = pool.snapshot()[0]!;
    assert.equal(v.byMethod["eth_blockNumber"]!.samples, 20);
    assert.equal(v.byMethod["eth_blockNumber"]!.p95Ms, 190);
    assert.equal(v.health.successRate, 1);
    eps[0]!.queue.push("cf530", "cf530");
    await pool.request("eth_blockNumber");
    await pool.request("eth_blockNumber");
    v = pool.snapshot()[0]!;
    assert.ok(v.health.successRate < 1);
    clock.advance(5 * 60_000 + 1);
    v = pool.snapshot()[0]!;
    assert.equal(v.health.samples, 0, "old samples aged out");
    assert.equal(v.health.successRate, 1);
  });

  test("a demoted endpoint (<80% on this method) loses preference to a healthy one", async () => {
    const { pool, eps, reset } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    // 4 ok + 1 fail on a: 80%, not demoted; 4 ok + 2 fail: 67%, demoted but not benched (≥ 50%).
    for (let i = 0; i < 4; i++) await pool.request("eth_blockNumber");
    eps[0]!.queue.push("cf530", "cf530");
    await pool.request("eth_blockNumber");
    await pool.request("eth_blockNumber");
    assert.equal(pool.snapshot()[0]!.state, "active");
    reset();
    await pool.request("eth_blockNumber");
    assert.equal(eps[0]!.log.length, 0);
    assert.equal(eps[1]!.log.length, 1);
  });
});

// ─────────────────────────────────────────────── R-RPC-3 error classes

describe("R-RPC-3 error classes: failures fail over, only a revert is a call failure", () => {
  const faults: [Fault, string][] = [
    ["cf530", "http-5xx"],
    ["429", "http-429"],
    ["rateLimit", "rate-limit"],
    ["timeout", "timeout"],
    ["network", "network"],
    ["html200", "bad-body"],
    ["garbage", "bad-body"],
  ];
  for (const [fault, cls] of faults) {
    test(`${fault} → ${cls} → next endpoint answers`, async () => {
      const { pool, eps, lines } = setup([["bad", MODELS.arcio!], ["good", MODELS.arcio!]]);
      await pool.start();
      eps[0]!.queue.push(fault);
      const r = await pool.request("eth_call", [{ to: "0x" + "11".repeat(20), data: "0x" }, "latest"]);
      assert.equal(r, "0x" + "00".repeat(31) + "2a");
      assert.equal(eps[1]!.calls("eth_call").length, 1);
      assert.ok(lines.some((l) => l["msg"] === "rpc failover" && l["cls"] === cls), `logged as ${cls}`);
    });
  }

  test("empty batch → next endpoint; batches chunk to each endpoint's batchMax", async () => {
    const { pool, eps, reset } = setup([["bad", MODELS.arcio!], ["drpc", MODELS.drpc!]]);
    await pool.start();
    reset();
    eps[0]!.queue.push("emptyBatch");
    const items = await pool.batch(Array.from({ length: 7 }, () => ({ method: "eth_chainId", params: [] })));
    assert.equal(items.length, 7);
    assert.ok(items.every((i) => i.ok && i.result === "0x" + CHAIN_ID.toString(16)));
    // arcio (batchMax 10) took all 7 and answered []; drpc (batchMax 3) served the first 3; arcio,
    // still preferred after one failure, served the remaining 4 in one batch.
    assert.equal(eps[1]!.log.filter((l) => l.batch).length, 3);
    assert.equal(eps[0]!.log.filter((l) => l.batch).length, 7 + 4);
    assert.equal(stats(pool).failovers, 1);
  });

  test("a short batch answer (fewer items than asked) is an empty-batch failure", async () => {
    const { pool, eps } = setup([["short", MODELS.arcio!], ["good", MODELS.arcio!]]);
    await pool.start();
    const h = eps[0]!.handle;
    eps[0]!.handle = async (b) => {
      const r = await h(b);
      const arr = JSON.parse(r.body);
      return Array.isArray(arr) ? { status: 200, body: JSON.stringify(arr.slice(1)) } : r;
    };
    const items = await pool.batch([{ method: "eth_chainId", params: [] }, { method: "eth_blockNumber", params: [] }]);
    assert.deepEqual(items.map((i) => i.ok && i.result), ["0x" + CHAIN_ID.toString(16), "0x" + HEAD.toString(16)]);
  });

  test("an execution revert is the answer: thrown once, no failover", async () => {
    const { pool, eps, reset } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    reset();
    await assert.rejects(pool.request("eth_call", [{ to: "0x000000000000000000000000000000000000dead", data: "0x" }, "latest"]), (e: unknown) => {
      assert.ok(e instanceof ExecutionRevert);
      assert.equal(e.code, 3);
      assert.match(String(e.data), /^0x08c379a0/);
      return true;
    });
    assert.equal(eps[0]!.log.length + eps[1]!.log.length, 1);
    assert.equal(pool.snapshot()[0]!.health.successRate, 1, "a revert is a healthy answer");
  });

  test("a revert inside a batch is returned per item, not a batch failure", async () => {
    const { pool } = setup([["a", MODELS.arcio!]]);
    await pool.start();
    const items = await pool.batch([
      { method: "eth_call", params: [{ to: "0x000000000000000000000000000000000000dead", data: "0x" }, "latest"] },
      { method: "eth_chainId", params: [] },
    ]);
    assert.equal(items[0]!.ok, false);
    assert.ok(!items[0]!.ok && items[0]!.revert instanceof ExecutionRevert);
    assert.equal(items[1]!.ok, true);
  });

  test("legacy lesson: -32005 on eth_call is a failure, never 'the contract has no such function'", async () => {
    const { pool, eps } = setup([["a", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.spec.always = "rateLimit";
    await assert.rejects(pool.request("eth_call", [{ to: "0x" + "11".repeat(20), data: "0x" }, "latest"]), (e: unknown) => {
      assert.ok(e instanceof AllEndpointsFailed, "not an ExecutionRevert, not a result");
      assert.ok(e.attempts.every((a) => a.cls === "rate-limit"));
      return true;
    });
  });

  test("rate limits back the endpoint off 1–2 s; it is used again after", async () => {
    const { pool, eps, clock, reset } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.queue.push("429");
    await pool.request("eth_blockNumber");
    const s = pool.snapshot()[0]!;
    assert.ok(s.rateLimitedForMs >= 1_000 && s.rateLimitedForMs <= 2_000, `backoff ${s.rateLimitedForMs}`);
    reset();
    await pool.request("eth_blockNumber");
    assert.equal(eps[0]!.log.length, 0, "a is backing off");
    clock.advance(s.rateLimitedForMs);
    await pool.request("eth_blockNumber");
    assert.equal(eps[0]!.log.length, 1, "a carries traffic again");
  });

  test("a lone rate-limited endpoint: the call waits out the backoff instead of failing", async () => {
    const { pool, eps, clock } = setup([["a", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.queue.push("429");
    assert.equal(await pool.request("eth_blockNumber"), "0x" + HEAD.toString(16));
    assert.ok(clock.slept.some((ms) => ms >= 1_000 && ms <= 2_000));
  });

  test("every endpoint failing: AllEndpointsFailed with each attempt classified", async () => {
    const { pool, eps } = setup([["a", MODELS.arcio!], ["b", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.spec.always = "cf530";
    eps[1]!.spec.always = "timeout";
    await assert.rejects(pool.request("eth_blockNumber"), (e: unknown) => {
      assert.ok(e instanceof AllEndpointsFailed);
      assert.ok(e.attempts.some((a) => a.cls === "http-5xx"));
      assert.ok(e.attempts.some((a) => a.cls === "timeout"));
      return true;
    });
  });

  test("the 530 body is classified by status, so its HTML is never parsed as data", async () => {
    const { pool, eps } = setup([["a", MODELS.arcio!]]);
    await pool.start();
    eps[0]!.spec.always = "cf530";
    await assert.rejects(pool.request("eth_blockNumber"), (e: unknown) => {
      assert.ok(e instanceof AllEndpointsFailed);
      assert.ok(e.attempts.every((a) => a.cls === "http-5xx" && !a.message.includes("<")));
      return true;
    });
  });

  test("EndpointFailure.rangeSuspect is code/status based", () => {
    assert.equal(new EndpointFailure("rate-limit", "x", "", { rpcCode: -32005 }).rangeSuspect, true);
    assert.equal(new EndpointFailure("http-4xx", "x", "", { httpStatus: 400 }).rangeSuspect, true);
    assert.equal(new EndpointFailure("http-5xx", "x", "", { httpStatus: 530 }).rangeSuspect, false);
    assert.equal(new EndpointFailure("http-429", "x", "", { httpStatus: 429 }).rangeSuspect, false);
  });
});

function stats(pool: RpcPool) {
  return pool.stats;
}

// ─────────────────────────────────────────────── R-RPC-4 getLogs windowing

describe("R-RPC-4 getLogs windows fit the endpoint and halve on refusal", () => {
  test("thirdweb: 25,000 blocks in 1,000-block windows, every log once, no refusals", async () => {
    const { pool, eps, reset } = setup([["thirdweb", MODELS.thirdweb!]]);
    await pool.start();
    reset();
    const from = HEAD - 25_000;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: from, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(from, HEAD - 1));
    assert.equal(spans(eps[0]!).length, 25);
    assert.ok(spans(eps[0]!).every((s) => s === 1_000));
    assert.equal(eps[0]!.log.filter((l) => l.status !== 200).length, 0);
  });

  test("drpc: 2,500 blocks in 100-block windows", async () => {
    const { pool, eps, reset } = setup([["drpc", MODELS.drpc!]]);
    await pool.start();
    reset();
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 2_500, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 2_500, HEAD - 1));
    assert.equal(spans(eps[0]!).length, 25);
  });

  test("thirdweb -32005 above its limit after the probe: halves 1,000 → 500 → 250 and completes", async () => {
    const { pool, eps, reset } = setup([["thirdweb", MODELS.thirdweb!]]);
    await pool.start();
    reset();
    eps[0]!.spec.rangeLimit = 300;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 3_000, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 3_000, HEAD - 1));
    const s = spans(eps[0]!);
    assert.deepEqual(s.slice(0, 3), [1_000, 500, 250]);
    assert.ok(s.slice(3).every((x) => x <= 250), "learned 250 for later windows");
    assert.equal(pool.stats.logSplits, 2);
    // The rate-limit-coded refusals backed it off but never hurt its health score.
    assert.equal(pool.snapshot()[0]!.health.successRate, 1);
    assert.equal(pool.snapshot()[0]!.state, "active");
  });

  test("drpc HTTP 400 'ranges over 10000' after the probe: halves on the same endpoint", async () => {
    const { pool, eps, reset } = setup([["drpc", MODELS.drpc!]]);
    await pool.start();
    reset();
    eps[0]!.spec.rangeLimit = 30;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 1_000, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 1_000, HEAD - 1));
    assert.deepEqual(spans(eps[0]!).slice(0, 3), [100, 50, 25]);
    assert.ok(eps[0]!.log.some((l) => l.status === 400));
  });

  test("the learned (halved) range expires and the measured cap returns", async () => {
    const { pool, eps, clock, reset } = setup([["thirdweb", MODELS.thirdweb!]]);
    await pool.start();
    eps[0]!.spec.rangeLimit = 500;
    await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 2_000, toBlock: HEAD - 1 });
    assert.equal(pool.snapshot()[0]!.caps.logsMaxRangeNow, 500);
    eps[0]!.spec.rangeLimit = 1_000;
    clock.advance(LEARNED_TTL_MS);
    reset();
    await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 2_000, toBlock: HEAD - 1 });
    assert.deepEqual(spans(eps[0]!), [1_000, 1_000]);
  });

  test("a one-block refusal is not a range problem: it fails over", async () => {
    // arcio refuses ranges with -32614 (not a rate-limit code), so it halves on the same endpoint.
    const { pool, eps, reset } = setup([["a", MODELS.arcio!], ["b", MODELS.drpc!]]);
    await pool.start();
    reset();
    eps[0]!.spec.rangeLimit = 0;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 400, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 400, HEAD - 1));
    assert.deepEqual(spans(eps[0]!), [400, 200, 100, 50, 25, 12, 6, 3, 1], "halved all the way down on a, then gave up on it");
    assert.ok(eps[1]!.calls("eth_getLogs").length > 0, "then b served");
  });

  test("a rate-limit-coded range refusal (thirdweb) hands the halved window to another endpoint", async () => {
    const { pool, eps, reset } = setup([["a", MODELS.thirdweb!], ["b", MODELS.drpc!]]);
    await pool.start();
    reset();
    eps[0]!.spec.rangeLimit = 0;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 400, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 400, HEAD - 1));
    assert.deepEqual(spans(eps[0]!), [400], "one refusal, then a backs off 1–2 s");
    assert.deepEqual(spans(eps[1]!), [100, 100, 100, 100]);
  });

  test("a one-block refusal with no other endpoint: AllEndpointsFailed, never a partial range", async () => {
    const { pool, eps } = setup([["a", MODELS.thirdweb!]]);
    await pool.start();
    eps[0]!.spec.rangeLimit = 0;
    await assert.rejects(pool.getLogs({ address: EMITTER, fromBlock: HEAD - 400, toBlock: HEAD - 1 }), AllEndpointsFailed);
  });

  test("mixed pool under 530 / 429 / timeout: complete and exact", async () => {
    const { pool, eps, reset } = setup([["arcio", MODELS.arcio!], ["thirdweb", MODELS.thirdweb!], ["drpc", MODELS.drpc!]]);
    await pool.start();
    reset();
    eps[0]!.queue.push("cf530", "429", "timeout", "cf530");
    eps[1]!.queue.push("429");
    const from = HEAD - 30_000;
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: from, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(from, HEAD - 1));
  });

  test("a log outside the requested window is a bad body: fail over, keep nothing from it", async () => {
    const { pool, eps } = setup([["liar", MODELS.arcio!], ["arcio", MODELS.arcio!]]);
    await pool.start();
    const h = eps[0]!.handle;
    eps[0]!.handle = async (b) => {
      const r = await h(b);
      const o = JSON.parse(r.body);
      if (Array.isArray(o.result) && o.result.length) o.result.push({ ...o.result[0], blockNumber: "0x1" });
      return { status: r.status, body: JSON.stringify(o) };
    };
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 1_000, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 1_000, HEAD - 1));
  });

  test("duplicate logs in an answer are de-duplicated by (blockHash, txHash, logIndex)", async () => {
    const { pool, eps } = setup([["dup", MODELS.arcio!]]);
    await pool.start();
    const h = eps[0]!.handle;
    eps[0]!.handle = async (b) => {
      const r = await h(b);
      const o = JSON.parse(r.body);
      if (Array.isArray(o.result)) o.result = [...o.result, ...o.result];
      return { status: r.status, body: JSON.stringify(o) };
    };
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 1_000, toBlock: HEAD - 1 });
    assert.deepEqual(keys(logs), expected(HEAD - 1_000, HEAD - 1));
  });

  test("bad ranges are refused locally", async () => {
    const { pool } = setup([["a", MODELS.arcio!]]);
    await pool.start();
    await assert.rejects(pool.getLogs({ fromBlock: 10, toBlock: 9 }));
    await assert.rejects(pool.getLogs({ fromBlock: -1, toBlock: 9 }));
    await assert.rejects(pool.request("eth_getLogs", [{}]), /getLogs\(\)/);
  });
});
