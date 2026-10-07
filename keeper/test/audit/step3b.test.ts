/**
 * Keeper audit step 3b (2026-10-06): tests for phases 3–5 beyond the step-2 repros
 * (d-rpc D-1…D-7, c-crank C-4 ×2, f-storage F-1/F-2, a-sender A-3, k-keys K-1).
 *
 * Fakes and loopback anvil only. Nothing leaves 127.0.0.1, nothing signs except anvil dev keys.
 */
import { test, describe } from "node:test";
import { fileURLToPath } from "node:url";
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

// ───────────────────────────────────────────── throughput (phase 4)

import { readFileSync } from "node:fs";
import { encodeFunctionData, parseAbi, decodeFunctionResult } from "viem";
import type { Address, Hex } from "viem";
import { BatchingRpc } from "../../src/core/rpc/batcher.ts";
import { ExecutionRevert } from "../../src/core/rpc/errors.ts";
import { mergeWatches, matchesWatch, HeadFollower } from "../../src/core/follower/index.ts";
import type { Watch } from "../../src/core/follower/index.ts";
import { dispatchP9Plan } from "../../src/modules/p9/dispatch.ts";
import { p9Action } from "../../src/modules/p9/receipts.ts";
import type { Action } from "../../src/core/sender/index.ts";
import type { Log, LogFilter } from "../../src/core/rpc/pool.ts";
import { PROVER_INITCODE } from "../fakes/anvil.ts";

const MC3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address;
const MC_ABI = parseAbi(["function getEthBalance(address) view returns (uint256)", "function getBlockNumber() view returns (uint256)"]);

describe("step 3b: per-pass read batching through Multicall3 (O-4, O-7)", () => {
  async function chain() {
    const anvil = await Anvil.start();
    const art = JSON.parse(readFileSync(new URL("../../soak/artifacts/Multicall3.arc.json", import.meta.url), "utf8")) as { runtime: Hex };
    await anvil.rpc("anvil_setCode", [MC3, art.runtime]);
    const from = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
    const tx = await anvil.rpc<string>("eth_sendTransaction", [{ from, data: PROVER_INITCODE, gas: "0x100000" }]);
    await anvil.rpc("evm_mine");
    const prover = (await anvil.rpc<{ contractAddress: string }>("eth_getTransactionReceipt", [tx])).contractAddress.toLowerCase();
    const block = await anvil.rpc<string>("eth_blockNumber");
    const sent: string[] = [];
    const inner = { async request<T>(method: string, params: unknown[] = []): Promise<T> {
      sent.push(method === "eth_call" && (params[0] as { to: string }).to.toLowerCase() === MC3 && ((params[0] as { data: string }).data.startsWith("0x82ad56cb")) ? "aggregate3" : method);
      const r = await fetch(anvil.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json() as { result?: T; error?: { code: number; message: string; data?: string } };
      if (j.error) {
        if (j.error.data) throw new ExecutionRevert("anvil", j.error.code, j.error.message, j.error.data);
        throw new Error(`${method}: ${j.error.message}`);
      }
      return j.result as T;
    } };
    return { anvil, inner, sent, prover, block };
  }
  const bal = (a: string) => encodeFunctionData({ abi: MC_ABI, functionName: "getEthBalance", args: [a as Address] });

  test("reads issued together at one block go out as one aggregate3 eth_call, with the same answers as plain eth_call", { timeout: 30_000 }, async () => {
    const { anvil, inner, sent, block } = await chain();
    try {
      const rpc = new BatchingRpc(inner, MC3);
      const accounts = await anvil.rpc<string[]>("eth_accounts");
      const batched = await Promise.all(accounts.map((a) => rpc.request<string>("eth_call", [{ to: MC3, data: bal(a) }, block])));
      const balances = await Promise.all(accounts.map((a) => rpc.request<string>("eth_getBalance", [a, block])));
      sent.length = 0;
      const plain = await Promise.all(accounts.map((a) => inner.request<string>("eth_call", [{ to: MC3, data: bal(a) }, block])));
      const plainBal = await Promise.all(accounts.map((a) => inner.request<string>("eth_getBalance", [a, block])));
      assert.deepEqual(batched, plain);
      assert.deepEqual(balances.map(BigInt), plainBal.map(BigInt));
      assert.equal(rpc.stats.aggregates, 2, "two turns, two aggregate requests");
      assert.equal(rpc.stats.reads, accounts.length * 2);
    } finally {
      anvil.stop();
    }
  });

  test("a reverting subcall rejects with ExecutionRevert; the others in the batch still answer", { timeout: 30_000 }, async () => {
    const { anvil, inner, prover, block } = await chain();
    try {
      const rpc = new BatchingRpc(inner, MC3);
      const [ok, bad] = await Promise.allSettled([
        rpc.request<string>("eth_call", [{ to: MC3, data: encodeFunctionData({ abi: MC_ABI, functionName: "getBlockNumber" }) }, block]),
        rpc.request<string>("eth_call", [{ to: prover, data: "0x02" }, block]),
      ]);
      assert.equal(ok.status, "fulfilled");
      assert.equal(decodeFunctionResult({ abi: MC_ABI, functionName: "getBlockNumber", data: (ok as PromiseFulfilledResult<string>).value as Hex }), BigInt(block));
      assert.ok(bad.status === "rejected" && bad.reason instanceof ExecutionRevert);
    } finally {
      anvil.stop();
    }
  });

  test("no code at the Multicall3 address: measured once, batching off, every read is its own eth_call", { timeout: 30_000 }, async () => {
    const { anvil, inner, sent, block } = await chain();
    try {
      await anvil.rpc("anvil_setCode", [MC3, "0x"]);
      await anvil.rpc("evm_mine");
      const head = await anvil.rpc<string>("eth_blockNumber");
      const rpc = new BatchingRpc(inner, MC3);
      sent.length = 0;
      const accounts = (await anvil.rpc<string[]>("eth_accounts")).slice(0, 4);
      await Promise.all(accounts.map((a) => rpc.request("eth_getBalance", [a, head])));
      assert.deepEqual(sent.filter((m) => m !== "eth_getCode"), accounts.map(() => "eth_getBalance"));
      assert.equal(sent.filter((m) => m === "eth_getCode").length, 1);
      void block;
    } finally {
      anvil.stop();
    }
  });

  test("O-7: a read that failed for a transient reason is asked again, never answered from the cache", { timeout: 30_000 }, async () => {
    const { anvil, inner, block } = await chain();
    try {
      let down = true;
      const flaky = { async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (down && method === "eth_getBalance") throw new Error("upstream 502");
        return inner.request<T>(method, params);
      } };
      const rpc = new BatchingRpc(flaky, MC3);
      const [acct] = await anvil.rpc<string[]>("eth_accounts");
      await assert.rejects(rpc.request("eth_getBalance", [acct, block]), /502/);
      down = false;
      assert.equal(BigInt(await rpc.request<string>("eth_getBalance", [acct, block])), BigInt(await inner.request<string>("eth_getBalance", [acct, block])));
    } finally {
      anvil.stop();
    }
  });

  test("an aggregate that fails falls back to plain calls; identical reads of one block share one answer (O-7)", { timeout: 30_000 }, async () => {
    const { anvil, inner, sent, block } = await chain();
    try {
      let failAggregate = true;
      const flaky = { async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (failAggregate && method === "eth_call" && (params[0] as { to: string }).to.toLowerCase() === MC3 && (params[0] as { data: string }).data.startsWith("0x82ad56cb")) throw new Error("upstream 502");
        return inner.request<T>(method, params);
      } };
      const rpc = new BatchingRpc(flaky, MC3);
      const accounts = (await anvil.rpc<string[]>("eth_accounts")).slice(0, 3);
      const a = await Promise.all(accounts.map((x) => rpc.request<string>("eth_getBalance", [x, block])));
      assert.equal(rpc.stats.fallbacks, 1);
      failAggregate = false;
      sent.length = 0;
      const b = await Promise.all(accounts.map((x) => rpc.request<string>("eth_getBalance", [x, block])));
      assert.deepEqual(a, b);
      assert.equal(sent.length, 0, "the same reads at the same block were answered from the pass cache");
    } finally {
      anvil.stop();
    }
  });
});

describe("step 3b: one head-follower query per block (O-3)", () => {
  const T = (n: number) => "0x" + n.toString(16).padStart(64, "0");
  const A = (n: number) => "0x" + n.toString(16).padStart(40, "0");
  const log = (address: string, topic0: string): Log => ({ address, topics: [topic0], data: "0x", blockNumber: "0x1", blockHash: T(9), transactionHash: T(8), transactionIndex: "0x0", logIndex: "0x0" });
  // The P9 shape: FeeBooked from any hook (no address), plus 18 singleton events at known addresses.
  const watches: Watch[] = [{ topics: [T(1)] }, ...Array.from({ length: 18 }, (_, i) => ({ address: A(100 + (i % 3)), topics: [T(10 + i)] }))];

  test("19 watches become one filter (topic0 OR-list, no address); results are filtered back to the original watches", () => {
    const merged = mergeWatches(watches);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]!.address, undefined);
    assert.equal((merged[0]!.topics[0] as string[]).length, 19);
    assert.ok(watches.some((w) => matchesWatch(w, log(A(5), T(1)))), "FeeBooked from any address is kept (its own watch has no address)");
    assert.ok(watches.some((w) => matchesWatch(w, log(A(100), T(10)))), "a singleton event at its own address is kept");
    assert.ok(!watches.some((w) => matchesWatch(w, log(A(5), T(10)))), "the same event from another address is dropped");
  });

  test("watches that all name addresses merge into one filter with the union of addresses", () => {
    const merged = mergeWatches([{ address: A(1), topics: [T(1)] }, { address: [A(2), A(3)], topics: [[T(2), T(3)]] }]);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0]!.address, [A(1), A(2), A(3)]);
  });

  test("a watch that filters on more than topic0 keeps its own query", () => {
    const merged = mergeWatches([{ topics: [T(1)] }, { topics: [T(2)] }, { address: A(1), topics: [T(3), T(4)] }]);
    assert.equal(merged.length, 2);
  });
});

describe("step 3b: the head follower with a merged query (O-3, O-8)", () => {
  const T = (n: number) => "0x" + n.toString(16).padStart(64, "0");
  const A = (n: number) => "0x" + n.toString(16).padStart(40, "0");
  function rig(o: { parentOk?: boolean } = {}) {
    const store = Store.open(":memory:");
    const queries: unknown[] = [];
    let logs: Log[] = [];
    const rpc = {
      async request<T>(_m: string, params: unknown[] = []): Promise<T> {
        const n = Number(BigInt(params[0] as string));
        return { hash: T(1000 + n), parentHash: o.parentOk === false ? T(1) : T(1000 + n - 1) } as T;
      },
      async getLogs(f: LogFilter) { queries.push(f); return logs.filter((l) => Number(BigInt(l.blockNumber)) >= f.fromBlock && Number(BigInt(l.blockNumber)) <= f.toBlock); },
    };
    // One unaddressed watch (like FeeBooked) and two addressed ones (like the desk events).
    const module = { name: "t", gap() {}, watches: () => [{ topics: [T(1)] }, { address: A(7), topics: [T(2)] }, { address: A(8), topics: [T(3)] }],
      tokens: (l: Log) => [A(0x100 + Number(BigInt(l.topics[0]!)))] };
    const follower = new HeadFollower(store, rpc, module);
    return { store, follower, queries, set logs(x: Log[]) { logs = x; } };
  }
  const mk = (address: string, topic0: string, block: number): Log => ({ address, topics: [topic0], data: "0x", blockNumber: "0x" + block.toString(16), blockHash: T(9), transactionHash: T(block), transactionIndex: "0x0", logIndex: "0x0" });

  test("one query per tick; a log only the merged filter returns (an addressed event from another address) marks nothing", async () => {
    const r = rig();
    await r.follower.tick(10);
    r.queries.length = 0;
    r.logs = [mk(A(9), T(2), 11), mk(A(5), T(1), 11)];
    await r.follower.tick(11);
    assert.equal(r.queries.length, 1, "three watches, one eth_getLogs");
    const dirty = r.follower.pending(10, Date.now() + 1).map((d) => d.token).sort();
    assert.deepEqual(dirty, [A(0x101)], "T(2) from A(9) is not one of the watches' logs: it marks nothing");
    r.store.close();
  });

  test("a new block whose parentHash is not the anchor is a reorg (one header read, not two)", async () => {
    const r = rig({ parentOk: false });
    await r.follower.tick(10);
    await assert.rejects(r.follower.tick(11), /reorg/);
    r.store.close();
  });
});

describe("step 3b: the per-pass header cache (O-8)", () => {
  test("reads are fresh unless the caller opts into reuse; a fresh read that disagrees drops every cached header", async () => {
    const { P9Module } = await import("../../src/modules/p9/module.ts");
    const reads: string[] = [];
    let fork = false;
    const H = (n: number, f: boolean) => "0x" + (f ? "f" : "a") + n.toString(16).padStart(63, "0");
    const planner = { reader: { rpc: { async request<T>(_m: string, params: unknown[] = []): Promise<T> {
      const n = Number(BigInt(params[0] as string));
      reads.push(String(n));
      return { hash: H(n, fork), timestamp: "0x1" } as T;
    } } } };
    const m = new P9Module(planner as never);
    await m.header(11n, true);
    await m.header(11n, true);
    assert.deepEqual(reads, ["11"], "the second reusable read of block 11 came from the cache");
    await m.header(11n);
    assert.deepEqual(reads, ["11", "11"], "a default read always goes out (anchor checks and after-reads)");
    await m.header(12n, true);
    fork = true;
    assert.equal((await m.header(12n)).hash, H(12, true));
    assert.equal((await m.header(11n, true)).hash, H(11, true), "after a disagreeing fresh read, block 11 is read again, not served stale");
  });

  test("only P9Module's own before-reads opt into reuse: the monitor, factories and reorg checks stay fresh", () => {
    const root = fileURLToPath(new URL("../../src/modules/p9/", import.meta.url));
    for (const f of readdirSync(root).filter((x) => x.endsWith(".ts") && x !== "module.ts"))
      assert.ok(!/\.header\([^)]*,\s*true\)/.test(readFileSync(join(root, f), "utf8")), `${f} reuses a cached header`);
    const mod = readFileSync(join(root, "module.ts"), "utf8");
    assert.equal((mod.match(/this\.header\([^)]*,\s*true\)/g) ?? []).length, 5, "the five before-reads in module.ts, no more");
  });
});

describe("step 3b: multi-lane dispatch edge cases (C-4)", () => {
  const X = "0x" + "11".repeat(20) as `0x${string}`;
  const act = (n: number) => p9Action("crankBuy", X, ["0x" + n.toString(16).padStart(40, "0")], `t${n}:crankBuy`, { token: "0x" + n.toString(16).padStart(40, "0") }) as Action;
  type R = { status: string; reason?: string };
  const lane = (wallet: string, answer: (a: Action) => R, log: string[]) => ({ wallet, async submit(a: Action) { await new Promise((r) => setTimeout(r, 2)); log.push(`${wallet}:${a.targets[0]}`); return answer(a); } });

  test("a lane-level refusal (busy, underfunded) releases the action to another lane in the same pass", async () => {
    const log: string[] = [];
    const out = await dispatchP9Plan({ actions: [act(1)], isPending: () => false, lanes: [
      lane("l1", () => ({ status: "refused", reason: "underfunded" }), log),
      lane("l2", () => ({ status: "submitted" }), log),
    ] });
    assert.deepEqual(out.submitted, [{ wallet: "l2", target: act(1).targets[0] }]);
    assert.deepEqual(out.underfunded, ["l1"]);
    assert.deepEqual(out.unsent, []);
  });

  test("an action-level refusal is final for the pass (unsent), and that lane goes on to the next action", async () => {
    const log: string[] = [];
    const out = await dispatchP9Plan({ actions: [act(1), act(2)], isPending: () => false, lanes: [
      lane("l1", (a) => (a.targets[0] === act(1).targets[0] ? { status: "refused", reason: "simulated-revert" } : { status: "submitted" }), log),
    ] });
    assert.deepEqual(log, [`l1:${act(1).targets[0]}`, `l1:${act(2).targets[0]}`]);
    assert.deepEqual(out.unsent, [act(1).targets[0]]);
    assert.equal(out.submitted.length, 1);
  });

  test("a submit that throws is never handed to another lane (it may have signed); it is unsent", async () => {
    const log: string[] = [];
    const out = await dispatchP9Plan({ actions: [act(1)], isPending: () => false, lanes: [
      { wallet: "l1", async submit() { log.push("l1"); throw new Error("boom"); } },
      lane("l2", () => ({ status: "submitted" }), log),
    ] });
    assert.ok(!log.includes(`l2:${act(1).targets[0]}`));
    assert.deepEqual(out.unsent, [act(1).targets[0]]);
  });

  test("work already done after the plan block (skip) is neither sent nor unsent", async () => {
    const log: string[] = [];
    const out = await dispatchP9Plan({ actions: [act(1), act(2)], isPending: () => false, skip: (a) => a.targets[0] === act(1).targets[0], lanes: [lane("l1", () => ({ status: "submitted" }), log), lane("l2", () => ({ status: "submitted" }), log)] });
    assert.deepEqual(log, [`l1:${act(2).targets[0]}`]);
    assert.deepEqual(out.unsent, []);
  });

  test("actions whose targets overlap past the first (a bundle) are claimed whole: the shared target is sent once", async () => {
    const log: string[] = [];
    const bundle = (targets: string[]) => ({ ...act(1), targets }) as Action;
    const out = await dispatchP9Plan({ actions: [bundle(["t1", "t2"]), bundle(["t3", "t2"]), bundle(["t4"])], isPending: () => false,
      lanes: ["l1", "l2", "l3"].map((w) => lane(w, () => ({ status: "submitted" }), log)) });
    const sent = log.map((x) => x.split(":")[1]);
    assert.ok(!(sent.includes("t1") && sent.includes("t3")), `t2 went out twice: ${log.join(" ")}`);
    assert.equal(out.submitted.length, 2);
    assert.deepEqual(out.unsent, ["t3"]);
  });

  test("12 lanes, 40 actions with repeated targets: every target at most once, one action per lane", async () => {
    const log: string[] = [];
    const actions = Array.from({ length: 40 }, (_, i) => act(i % 15));
    const out = await dispatchP9Plan({ actions, isPending: () => false, lanes: Array.from({ length: 12 }, (_, i) => lane(`l${i}`, () => ({ status: "submitted" }), log)) });
    const targets = log.map((x) => x.split(":")[1]);
    assert.equal(new Set(targets).size, targets.length);
    assert.equal(out.submitted.length, 12);
    assert.equal(new Set(out.submitted.map((s) => s.wallet)).size, 12);
    assert.equal(out.unsent.length, 3, "15 distinct targets, 12 lanes");
  });
});

// ───────────────────────────────────────────── storage (phase 5)

import { mkdtempSync, rmSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneJournal } from "../../src/core/store/retention.ts";
import { Journal, journalSeq } from "../../src/core/journal/index.ts";

describe("step 3b: journal retention (F-1/F-2 (b), F-8)", () => {
  let n = 0;
  /** One action (one row) per call: a settled inclusion by default. */
  function row(db: Store["db"], o: { wallet?: string; nonce?: number; at: number; state?: "included" | "pending" | "replaced"; settled?: 0 | 1; module?: string; action?: string }) {
    const i = ++n, state = o.state ?? "included";
    db.run(`INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at, module, kind, action_id,
        to_addr, calldata, gas, gas_price, proof, out, send_status, broadcasts, receipt_status, verdict, verify, settled, replaced_by)
      VALUES (5042, ?, ?, ?, '0x' || hex(randomblob(180)), ?, ?, ?, ?, ?, ?, 'crankBuy', ?, '0xt', '0x', 1, '1', '[]', 1, 'accepted', 1, ?, ?, '{"proved":[],"unproved":[]}', ?, ?)`,
      o.wallet ?? "0xw", o.nonce ?? i, "0x" + i.toString(16).padStart(64, "0"), JSON.stringify([String(i)]), state, state === "included" ? i : null, o.at, o.at,
      o.module ?? "p9", o.action ?? `a${i}`, state === "included" ? 1 : null, state === "included" ? "proved" : null, o.settled ?? 1, state === "replaced" ? "0xother" : null);
    return i;
  }
  const DAY = 86_400_000;

  test("prunes whole, terminal, old actions every consumer passed; keeps the newest row per wallet, the max id, in-flight and recent rows; raises the floor; deletes side rows; archives", () => {
    const store = Store.open(":memory:"), db = store.db, now = Date.now();
    const old = (k: number) => now - 20 * DAY + k;
    const pruned = [row(db, { at: old(1), nonce: 0 }), row(db, { at: old(2), nonce: 1 })];
    const replacedPair = [row(db, { at: old(3), nonce: 2, state: "replaced", action: "pair" }), row(db, { at: old(4), nonce: 2, action: "pair" })];
    const inflight = row(db, { at: old(5), nonce: 3, settled: 0 });
    const recent = row(db, { at: now - DAY, nonce: 4 });
    const newestOther = row(db, { at: old(6), wallet: "0xv", nonce: 0 });
    const top = row(db, { at: old(7), wallet: "0xu", nonce: 0 });
    db.run("INSERT INTO keeper_runtime(key, value, at) VALUES (?, '{}', 0), (?, 'true', 0)", "gas-cost:0x" + pruned[0]!.toString(16).padStart(64, "0"), `p9:receipt:${pruned[1]}`);
    db.run("INSERT INTO holder_receipts VALUES (?, 0)", pruned[0]!);
    store.setCursor("journal", "topic", "p9-receipts", journalSeq(db));
    const dir = mkdtempSync(join(tmpdir(), "step3b-archive-"));
    try {
      const r = pruneJournal(store, { windowMs: 14 * DAY, archiveDir: dir, now });
      const left = db.all<{ id: number }>("SELECT id FROM tx_journal ORDER BY id").map((x) => x.id);
      assert.deepEqual(left, [inflight, recent, newestOther, top]);
      assert.equal(r.rows, 4);
      assert.equal(r.actions, 3);
      assert.ok(!left.some((id) => [...pruned, ...replacedPair].includes(id)));
      assert.equal(new Journal(store, 5042).floor("0xw"), 3, "the floor covers every pruned nonce");
      assert.equal(db.get<{ n: number }>("SELECT count(*) n FROM keeper_runtime")!.n, 0, "gas cost and receipt marks went with their rows");
      assert.equal(db.get<{ n: number }>("SELECT count(*) n FROM holder_receipts")!.n, 0);
      const files = readdirSync(dir);
      assert.equal(files.length, 1);
      assert.equal(readFileSync(join(dir, files[0]!), "utf8").trim().split("\n").length, 4, "every pruned row archived first");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      store.close();
    }
  });

  test("a consumer that has not passed an action holds it back", () => {
    const store = Store.open(":memory:"), db = store.db, now = Date.now();
    row(db, { at: now - 20 * DAY, nonce: 0 });
    row(db, { at: now - 20 * DAY, nonce: 1 });
    row(db, { at: now - 20 * DAY, nonce: 2 });
    store.setCursor("journal", "topic", "holder-receipts", 1);
    store.setCursor("journal", "topic", "p9-receipts", 3);
    assert.equal(pruneJournal(store, { windowMs: 14 * DAY, now }).rows, 1);
    store.close();
  });

  test("disk flattens past the window: a file database's page count stops growing while rows keep arriving", () => {
    const dir = mkdtempSync(join(tmpdir(), "step3b-flat-"));
    const f = join(dir, "k.sqlite");
    const store = Store.open(f), db = store.db;
    const HOUR = 3_600_000, t0 = Date.now() - 400 * HOUR;
    const pages: number[] = [];
    try {
      for (let h = 0; h < 60; h++) {
        const now = t0 + h * HOUR;
        store.tx(() => { for (let i = 0; i < 300; i++) row(db, { at: now, nonce: n + 1 }); });
        store.setCursor("journal", "topic", "p9-receipts", Math.max(journalSeq(db), store.getCursor("journal", "topic", "p9-receipts") ?? 0));
        pruneJournal(store, { windowMs: 10 * HOUR, now });
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        pages.push(db.get<{ page_count: number }>("PRAGMA page_count")!.page_count);
      }
      const late = pages.slice(20);
      assert.ok(Math.max(...late) <= Math.min(...late) * 1.1, `page count kept growing past the window: ${late.join(",")}`);
      assert.ok(statSync(f).size <= pages[19]! * 4096 * 1.15);
      assert.ok(db.get<{ n: number }>("SELECT count(*) n FROM tx_journal")!.n <= 300 * 12);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ───────────────────────────────────────────── fees and config (phase 5: K-1, B-L3)

import { GasPlanner } from "../../src/core/gas/index.ts";
import type { GasSkew } from "../../src/core/gas/index.ts";
import { loadConfig, ConfigError } from "../../src/core/config/index.ts";

describe("step 3b: fee sanity and startup checks", () => {
  const GWEI = 1_000_000_000n;
  const hexg = (g: bigint) => "0x" + (g * GWEI).toString(16);
  function twoEndpoints(aPrice: bigint, bPrice: bigint) {
    const answer = (price: bigint) => (body: string) => {
      const q = JSON.parse(body) as { id: number; method: string };
      const result = q.method === "eth_gasPrice" ? hexg(price) : q.method === "eth_getBlockByNumber" ? { number: "0x1", baseFeePerGas: hexg(20n) } : q.method === "eth_chainId" ? "0x13b2" : q.method === "eth_blockNumber" ? "0x10" : null;
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: q.id, result }) };
    };
    const a = answer(aPrice), b = answer(bPrice);
    const transport: Transport = async (url, body) => (url.startsWith("https://a") ? a(body) : b(body));
    return new RpcPool({ chainId: 5042, endpoints: [{ url: "https://a.test", priority: 0, canSend: false }, { url: "https://b.test", priority: 1, canSend: false }], transport, logger: nullLogger });
  }

  test("K-1: with two endpoints, an eth_gasPrice far above the base fee is cross-checked and the lower answer used, with a skew report", async () => {
    const pool = twoEndpoints(190n, 25n);
    await pool.start();
    const skews: GasSkew[] = [];
    const planner = new GasPlanner(pool, { maxGas: 3_000_000n, maxGasPriceWei: 200n * GWEI, marginPct: 120, headroomPct: 110 }, { onSkew: (s) => skews.push(s) });
    assert.equal(await planner.market(), 25n * GWEI);
    assert.equal(skews.length, 1);
    assert.equal(skews[0]!.second, 25n * GWEI);
  });

  test("K-1: a normal market price (within 3x the base fee) is used as it is, with no skew report", async () => {
    const pool = twoEndpoints(25n, 26n);
    await pool.start();
    const skews: GasSkew[] = [];
    const planner = new GasPlanner(pool, { maxGas: 3_000_000n, maxGasPriceWei: 200n * GWEI, marginPct: 120, headroomPct: 110 }, { onSkew: (s) => skews.push(s) });
    assert.equal(await planner.market(), 25n * GWEI);
    assert.equal(skews.length, 0);
  });

  test("B-L3: startup refuses a lease TTL below twice the RPC deadline; the defaults pass", () => {
    const env = { KEEPER_DB_PATH: "/tmp/k.sqlite", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io",
      KEEPER_KEYSTORES: "/k/a", KEEPER_PASSWORD_FILE: "/k/p", KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "200000000000" };
    assert.doesNotThrow(() => loadConfig(env));
    assert.throws(() => loadConfig({ ...env, KEEPER_LEASE_TTL_MS: "50000" }), (e: unknown) => e instanceof ConfigError && e.problems.some((p) => /KEEPER_LEASE_TTL_MS .* 2 × KEEPER_RPC_DEADLINE_MS/.test(p)));
    assert.throws(() => loadConfig({ ...env, KEEPER_RPC_DEADLINE_MS: "40000" }), ConfigError);
    assert.throws(() => loadConfig({ ...env, KEEPER_RETENTION_DAYS: "3" }), ConfigError, "below the 7-day floor on a live chain");
    assert.equal(loadConfig({ ...env, KEEPER_CHAIN_ID: "31337", KEEPER_RETENTION_DAYS: "0.01" }).retentionDays, 0.01, "the anvil dev chain may go lower (soak)");
  });
});
