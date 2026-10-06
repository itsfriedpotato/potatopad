/**
 * Keeper audit step 3b (2026-10-06): tests for phases 3–5 beyond the step-2 repros
 * (d-rpc D-1…D-7, c-crank C-4 ×2, f-storage F-1/F-2, a-sender A-3, k-keys K-1).
 *
 * Fakes and loopback anvil only. Nothing leaves 127.0.0.1, nothing signs except anvil dev keys.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { RpcPool, READMIT_EARLY_MS } from "../../src/core/rpc/pool.ts";
import { AllEndpointsFailed, DeterministicRpcError, EndpointFailure } from "../../src/core/rpc/errors.ts";
import { TransportError, fetchTransport } from "../../src/core/rpc/transport.ts";
import type { Transport } from "../../src/core/rpc/transport.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import { loop } from "../../src/core/supervisor/index.ts";
import { Store } from "../../src/core/store/index.ts";
import { isolate } from "../../src/modules/p9/isolation.ts";
import { windowedReadRpc } from "../../src/modules/p9/rpc.ts";
import { LocalAnvil, rehearsalPool } from "../../scripts/rehearse-p9.ts";
import { Anvil } from "../fakes/anvil.ts";
import { FakeEndpoint, FakeClock, MODELS, fakeNet, syntheticLogs, CHAIN_ID, HEAD, EMITTER } from "../fakes/arc.ts";

const keys = (logs: { blockNumber: string; logIndex: string }[]) => logs.map((l) => `${l.blockNumber}:${l.logIndex}`);
const expected = (from: number, to: number) => syntheticLogs(from, to).map((l) => `${l.blockNumber}:${l.logIndex}`);

function fakePool(eps: FakeEndpoint[], o: { timeoutMs?: number; deadlineMs?: number; clock?: FakeClock } = {}) {
  const clock = o.clock ?? new FakeClock();
  const net = fakeNet(...eps);
  // A hang advances the virtual clock by the timeout the pool asked for, then times out.
  const transport: Transport = async (url, body, timeoutMs) => {
    try {
      return await net(url, body, timeoutMs);
    } catch (e) {
      if (e instanceof TransportError && e.kind === "timeout") clock.advance(timeoutMs);
      throw e;
    }
  };
  const pool = new RpcPool({
    chainId: CHAIN_ID, endpoints: eps.map((e, i) => ({ url: e.url, priority: i, canSend: false })), transport,
    ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}), ...(o.deadlineMs ? { deadlineMs: o.deadlineMs } : {}),
    now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger,
  });
  return { pool, clock };
}

// ───────────────────────────────────────────── the GK15 rehearsal on a node that caps getLogs at 1,000 blocks

describe("step 3b: the P9 rehearsal driver's pool against a node that caps eth_getLogs at 1,000 blocks", () => {
  /**
   * Model of the forked node in the contracts window's runbook dry run (DEPLOY_RUNBOOK.md §(f)): eth_getLogs over
   * at most 1,000 blocks answers at once; a wider window, or one that reaches pre-fork history (which anvil forwards
   * upstream), does not answer in time (`timeout`) or answers "Log response size exceeded" (`error`).
   */
  for (const mode of ["timeout", "error"] as const) {
    test(`windows over 1,000 blocks or before the fork ${mode === "timeout" ? "time out" : "are refused"}: probe measures a usable range and a 2,000-block scan completes`, { timeout: 60_000 }, async () => {
      const anvil = await Anvil.start();
      try {
        await anvil.rpc("anvil_setChainId", [5042]);
        await anvil.rpc("anvil_mine", ["0xbb8"]); // 3,000 blocks; blocks below FORK play pre-fork history
        const FORK = 1_200, head = Number(await anvil.rpc<string>("eth_blockNumber"));
        const getLogs: { from: number; to: number; ok: boolean }[] = [];
        const wire: Transport = async (url, body, timeoutMs) => {
          const q = JSON.parse(body) as { id: number; method: string; params: { fromBlock: string; toBlock: string }[] };
          if (!Array.isArray(q) && q.method === "eth_getLogs") {
            const from = Number(BigInt(q.params[0]!.fromBlock)), to = Number(BigInt(q.params[0]!.toBlock));
            const capped = to - from + 1 > 1_000 || from < FORK;
            getLogs.push({ from, to, ok: !capped });
            if (capped) {
              if (mode === "timeout") throw new TransportError("timeout", `no answer in ${timeoutMs} ms`);
              return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "Log response size exceeded" } }) };
            }
          }
          return fetchTransport(url, body, timeoutMs);
        };
        const local = new LocalAnvil(anvil.url, wire);
        await local.guard();
        const pool = rehearsalPool(local);
        const [probe] = await pool.start();
        assert.ok(probe!.caps.logsMaxRange >= 1, `probe left no usable getLogs range: ${JSON.stringify(probe)}`);
        assert.ok(probe!.caps.logsMaxRange <= 1_000);
        // The driver's holder scan (P9Module.followHolders) asks through windowedReadRpc in 1,000-block chunks from the
        // deployment block, which is inside the fork. 2,000 blocks back from head is deeper than the 1,000-block depth rung.
        const rpc = windowedReadRpc(pool);
        const deployment = head - 1_700;
        for (let from = deployment; from <= head; from += 1_000) {
          const to = Math.min(head, from + 999);
          const logs = await rpc.request<unknown[]>("eth_getLogs", [{ address: "0x" + "77".repeat(20), fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }]);
          assert.ok(Array.isArray(logs));
        }
        const scan = getLogs.filter((g) => g.from >= deployment);
        assert.ok(scan.length > 0 && scan.every((g) => g.ok), "every scan window fits the node's cap");
      } finally {
        anvil.stop();
      }
    });
  }
});

// ───────────────────────────────────────────── RPC robustness

describe("step 3b: RPC robustness (phase 3)", () => {
  test("D-14/B-L3: the deadline is a hard cap; no attempt outlives it (was 63.5 s against 60 s)", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!), b = new FakeEndpoint("https://b.test/rpc", MODELS.arcio!);
    const { pool, clock } = fakePool([a, b], { timeoutMs: 15_000, deadlineMs: 20_000 });
    await pool.start();
    a.spec.always = "timeout";
    b.spec.always = "timeout";
    const t0 = clock.now();
    await assert.rejects(pool.request("eth_blockNumber"), AllEndpointsFailed);
    assert.ok(clock.now() - t0 <= 20_000, `one call took ${clock.now() - t0} ms against a 20,000 ms deadline`);
  });

  test("a deadline below the per-call timeout is refused at construction", () => {
    assert.throws(() => new RpcPool({ chainId: CHAIN_ID, endpoints: [{ url: "https://a.test", priority: 0, canSend: false }], timeoutMs: 15_000, deadlineMs: 10_000 }), /deadline/);
  });

  test("hangs: two consecutive timeouts bench the endpoint at once, and the next call goes elsewhere", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!), b = new FakeEndpoint("https://b.test/rpc", MODELS.arcio!);
    const { pool } = fakePool([a, b]);
    await pool.start();
    a.queue.push("timeout", "timeout");
    await pool.request("eth_blockNumber");
    await pool.request("eth_blockNumber");
    assert.equal(pool.snapshot()[0]!.state, "benched");
    a.log.length = 0;
    await pool.request("eth_blockNumber");
    assert.equal(a.log.length, 0);
  });

  test("L2: with every endpoint benched, a heal is seen within READMIT_EARLY_MS, not after the 60 s bench", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!);
    const { pool, clock } = fakePool([a]);
    await pool.start();
    a.spec.always = "cf530";
    for (let i = 0; i < 6; i++) await pool.request("eth_blockNumber").catch(() => undefined);
    assert.equal(pool.snapshot()[0]!.state, "benched");
    delete a.spec.always;
    const t0 = clock.now();
    assert.equal(await pool.request("eth_blockNumber"), "0x" + HEAD.toString(16));
    assert.ok(clock.now() - t0 <= READMIT_EARLY_MS, `heal seen after ${clock.now() - t0} ms`);
  });

  test("L2: a loop backing off after failures is woken by the pool's recovery and resets its backoff", async () => {
    const listeners = new Set<() => void>();
    const wake = { onRecovered: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); } };
    const ctl = new AbortController();
    let runs = 0;
    const t0 = Date.now();
    const done = loop("t", async () => { runs++; if (runs === 1) throw new Error("rpc down"); if (runs === 2) ctl.abort(); }, 10_000, ctl.signal, nullLogger, wake);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(runs, 1);
    for (const fn of listeners) fn();
    await done;
    assert.equal(runs, 2);
    assert.ok(Date.now() - t0 < 2_000, "the 20 s backoff was cut short by the recovery");
  });

  test("D-3: eth_simulateV1 unsupported everywhere is measured at start; calls fail at once with MethodUnsupported, no traffic", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!), b = new FakeEndpoint("https://b.test/rpc", MODELS.arcio!);
    const { pool } = fakePool([a, b]);
    const probes = await pool.start();
    assert.deepEqual(probes.map((p) => p.caps.simulate), ["unsupported", "unsupported"]);
    assert.equal(pool.supports("eth_simulateV1"), false);
    assert.equal(pool.supports("eth_call"), true);
    a.log.length = 0;
    b.log.length = 0;
    await assert.rejects(pool.request("eth_simulateV1", [{}, "latest"]), (e: unknown) => e instanceof DeterministicRpcError && e.kind === "unsupported" && e.name === "MethodUnsupported");
    assert.equal(a.log.length + b.log.length, 0);
    assert.deepEqual(pool.snapshot().map((s) => s.state), ["active", "active"]);
    // The provider enables it: the crank's per-pass recheck sees it within SIMULATE_RECHECK_MS.
    for (const ep of [a, b]) {
      const h = ep.handle;
      ep.handle = async (body) => {
        const q = JSON.parse(body);
        if (!Array.isArray(q) && q.method === "eth_simulateV1") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: q.id, result: [{ number: "0x1", calls: [{ status: "0x1", logs: [] }] }] }) };
        return h(body);
      };
    }
    assert.equal(await pool.recheckSimulate(), true);
    assert.equal(pool.supports("eth_simulateV1"), true);
  });

  test("D-3: a data-less -32000 from eth_call on every endpoint is one deterministic answer: no bench, no rounds", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!), b = new FakeEndpoint("https://b.test/rpc", MODELS.arcio!);
    const { pool, clock } = fakePool([a, b]);
    await pool.start();
    for (const ep of [a, b]) {
      const h = ep.handle;
      ep.handle = async (body) => {
        const q = JSON.parse(body);
        if (!Array.isArray(q) && q.method === "eth_call") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: q.id, error: { code: -32000, message: "execution reverted" } }) };
        return h(body);
      };
    }
    const t0 = clock.now();
    for (let i = 0; i < 6; i++)
      await assert.rejects(pool.request("eth_call", [{ to: "0x" + "11".repeat(20), data: "0x" }, "latest"]), (e: unknown) => e instanceof DeterministicRpcError && e.kind === "revert");
    assert.equal(clock.now() - t0, 0, "no failover round pauses");
    assert.deepEqual(pool.snapshot().map((s) => s.state), ["active", "active"]);
  });

  test("D-3 with C-1: a deterministic revert isolates its launch; unavailability and 'unsupported' stay global", () => {
    const store = Store.open(":memory:");
    const T = "0x" + "aa".repeat(20);
    isolate(store, nullLogger, T, new DeterministicRpcError("eth_call", "revert", -32000, []));
    assert.throws(() => isolate(store, nullLogger, T, new DeterministicRpcError("eth_simulateV1", "unsupported", -32601, [])), DeterministicRpcError);
    assert.throws(() => isolate(store, nullLogger, T, new AllEndpointsFailed("eth_call", [], "down")), AllEndpointsFailed);
    store.close();
  });

  test("provider limits: a topic0 list longer than the endpoint takes is split and merged; the probe measured the cap", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", { ...MODELS.arcio!, maxTopics: 4 });
    const { pool } = fakePool([a]);
    const [p] = await pool.start();
    assert.equal(p!.caps.logsMaxTopics, 4);
    a.log.length = 0;
    const ten = Array.from({ length: 10 }, (_, i) => "0x" + String(i).padStart(64, "0"));
    const logs = await pool.getLogs({ address: EMITTER, topics: [ten], fromBlock: HEAD - 500, toBlock: HEAD });
    assert.deepEqual(keys(logs), expected(HEAD - 500, HEAD));
    const lens = a.calls("eth_getLogs").map((c) => ((c.params[0] as { topics: string[][] }).topics[0]!).length);
    assert.deepEqual(lens.sort(), [2, 4, 4]);
  });

  test("probe: a range rung that times out is a size answer (descend), not 3 retries and an unmeasured range", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!);
    const h = a.handle;
    a.handle = async (body) => {
      const q = JSON.parse(body);
      if (!Array.isArray(q) && q.method === "eth_getLogs") {
        const f = q.params[0];
        if (parseInt(f.toBlock, 16) - parseInt(f.fromBlock, 16) + 1 > 1_000) throw new TransportError("timeout", "no answer");
      }
      return h(body);
    };
    const { pool } = fakePool([a]);
    const [p] = await pool.start();
    assert.equal(p!.caps.logsMaxRange, 1_000);
    assert.deepEqual(p!.incomplete, []);
    assert.equal(pool.snapshot()[0]!.state, "active", "probe timeouts never bench");
  });

  test("probe measures the address-list limit and the finalized tag; config lowers the address cap", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!);
    const clock = new FakeClock();
    const pool = new RpcPool({ chainId: CHAIN_ID, endpoints: [{ url: a.url, priority: 0, canSend: false, logsMaxAddresses: 10 }], transport: fakeNet(a), now: clock.now, sleep: clock.sleep, logger: nullLogger });
    const [p] = await pool.start();
    assert.equal(p!.caps.logsMaxAddresses, 10);
    assert.equal(p!.caps.finalized, false, "the fake answers -32601 to eth_getBlockByNumber('finalized')");
    assert.deepEqual(pool.snapshot()[0]!.unsupported, ["eth_simulateV1"], "the tag probe never marks eth_getBlockByNumber unsupported");
  });

  test("EndpointFailure for a getLogs timeout is not a health failure while a window is being halved", async () => {
    const a = new FakeEndpoint("https://a.test/rpc", MODELS.arcio!);
    const { pool } = fakePool([a]);
    await pool.start();
    let n = 0;
    const h = a.handle;
    a.handle = async (body) => {
      const q = JSON.parse(body);
      if (!Array.isArray(q) && q.method === "eth_getLogs" && n++ < 2) throw new TransportError("timeout", "slow");
      return h(body);
    };
    const logs = await pool.getLogs({ address: EMITTER, fromBlock: HEAD - 4_000, toBlock: HEAD });
    assert.deepEqual(keys(logs), expected(HEAD - 4_000, HEAD));
    assert.equal(pool.snapshot()[0]!.state, "active");
    assert.equal(pool.snapshot()[0]!.health.successRate, 1);
    void EndpointFailure;
  });
});
