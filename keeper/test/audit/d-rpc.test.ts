/**
 * Keeper audit step 2, surface (d): the RPC pool. Repro tests for the H/M findings in
 * docs/audit-step2/round1/d-rpc.md. Skipped by default; AUDIT_RUN=1 runs them and they FAIL on the
 * current code. Step 3 un-skips each one together with its fix.
 *
 * Simulated transports with a virtual clock (a hang advances the clock by the pool's timeout), plus
 * one test on real loopback HTTP servers (127.0.0.1, OS-assigned ports) for wall-clock behaviour.
 * No non-loopback network, no keys, no sends.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RpcPool } from "../../src/core/rpc/pool.ts";
import { TransportError } from "../../src/core/rpc/transport.ts";
import type { Transport } from "../../src/core/rpc/transport.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import { FakeClock } from "../fakes/arc.ts";

const RUN = process.env.AUDIT_RUN === '1';

const CHAIN = 5042;
const HEAD = 1_000_000;
const hex = (n: number) => "0x" + n.toString(16);
const h32 = (s: string) => "0x" + s.repeat(64).slice(0, 64);

type Rpc = { id: number; method: string; params: unknown[] };
/** What one simulated endpoint does with one call: a result, a JSON-RPC error, an HTTP status, or a hang. */
type Answer = { result: unknown } | { error: { code: number; message: string; data?: string } } | { http: number } | { hang: true };
type Behaviour = (r: Rpc) => Answer | undefined;

/** A plain healthy node at `head`: enough for the startup probe and the calls under test. */
function node(head = HEAD): Behaviour {
  return (r) => {
    switch (r.method) {
      case "eth_chainId": return { result: hex(CHAIN) };
      case "eth_blockNumber": return { result: hex(head) };
      case "eth_getLogs": return { result: [] };
      case "eth_getTransactionReceipt": return { result: null };
      case "eth_getTransactionByHash": return { result: null };
      case "eth_call": return { result: "0x" + "00".repeat(31) + "2a" };
      default: return { error: { code: -32601, message: "method not found" } };
    }
  };
}

/** A simulated network. `over[url]` is consulted first; undefined falls through to the base node. */
function simNet(clock: FakeClock, base: Record<string, Behaviour>, over: Record<string, Behaviour> = {}) {
  const hangs: Record<string, number> = {};
  const transport: Transport = async (url, body, timeoutMs) => {
    const parsed = JSON.parse(body) as Rpc | Rpc[];
    const one = (r: Rpc): Answer => over[url]?.(r) ?? base[url]!(r) ?? { error: { code: -32601, message: "x" } };
    const answers = (Array.isArray(parsed) ? parsed : [parsed]).map((r) => [r, one(r)] as const);
    const first = answers[0]![1];
    if ("hang" in first) {
      hangs[url] = (hangs[url] ?? 0) + 1;
      clock.advance(timeoutMs);
      throw new TransportError("timeout", "no answer");
    }
    if ("http" in first) return { status: first.http, body: "bad gateway" };
    clock.advance(20);
    const wire = answers.map(([r, a]) => ({ jsonrpc: "2.0", id: r.id, ...("result" in a ? { result: a.result } : { error: (a as { error: unknown }).error }) }));
    return { status: 200, body: JSON.stringify(Array.isArray(parsed) ? wire : wire[0]) };
  };
  return { transport, hangs };
}

function pool2(clock: FakeClock, transport: Transport, o: { canSend?: boolean; timeoutMs?: number } = {}) {
  return new RpcPool({
    chainId: CHAIN,
    endpoints: [
      { url: "https://a.test/rpc", priority: 0, canSend: o.canSend ?? false },
      { url: "https://b.test/rpc", priority: 1, canSend: o.canSend ?? false },
    ],
    transport, timeoutMs: o.timeoutMs ?? 5_000, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger,
  });
}
const A = "https://a.test/rpc", B = "https://b.test/rpc";

// ───────────────────────────────────────────── D-1 (M3 refined): findFirst ignores health

test("AUDIT D-1: findFirst stops paying a 50%-flaky preferred endpoint's hangs once it has evidence", { skip: RUN ? false : 'AUDIT D-1: repro, un-skip in step 3' }, async () => {
  // soak chaos 5b: endpoint 0 answers 50 % of requests with a third each of HTTP 502, -32603 and a hang.
  const clock = new FakeClock();
  let seed = 7, flaky = false;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const flakyA: Behaviour = () => {
    if (!flaky || rnd() >= 0.5) return undefined;
    const p = rnd();
    return p < 1 / 3 ? { http: 502 } : p < 2 / 3 ? { error: { code: -32603, message: "internal error" } } : { hang: true };
  };
  const net = simNet(clock, { [A]: node(), [B]: node() }, { [A]: flakyA });
  const pool = pool2(clock, net.transport);
  await pool.start();
  flaky = true;
  const t0 = clock.now();
  // The sender polls a not-yet-mined receipt every tick (sender/index.ts:437) and #visible (:328).
  for (let i = 0; i < 120; i++) await pool.findFirst("eth_getTransactionReceipt", [h32("ab")]).catch(() => null);
  const hangs = net.hangs[A] ?? 0;
  const spent = clock.now() - t0;
  // Desired: after a handful of failures the pool routes around A (health-ordered, hedged, or benched on hangs).
  assert.ok(hangs <= 3, `findFirst waited out ${hangs} hangs (${hangs * 5} s of ${(spent / 1000).toFixed(0)} s) on a 50%-flaky endpoint with a healthy fallback`);
});

// ───────────────────────────────────────────── D-2 (M3 refined): broadcast waits for the slowest endpoint

function rpcServer(onCall: (r: Rpc) => unknown | "HANG"): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString()) as Rpc | Rpc[];
        const calls = Array.isArray(parsed) ? parsed : [parsed];
        const out = calls.map((r) => ({ r, v: onCall(r) }));
        if (out.some((o) => o.v === "HANG")) return; // never answered
        const wire = out.map(({ r, v }) => ({ jsonrpc: "2.0", id: r.id, result: v }));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(parsed) ? wire : wire[0]));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      const port = typeof a === "object" && a ? a.port : 0;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); return new Promise<void>((r) => server.close(() => r())); } });
    });
  });
}

test("AUDIT D-2: broadcast returns once a send endpoint accepted, not after a hung one times out", { skip: RUN ? false : 'AUDIT D-2: repro, un-skip in step 3' }, async () => {
  const HASH = h32("cd");
  const base = (r: Rpc) => (r.method === "eth_chainId" ? hex(CHAIN) : r.method === "eth_blockNumber" ? hex(HEAD) : r.method === "eth_getLogs" ? [] : null);
  const a = await rpcServer((r) => (r.method === "eth_sendRawTransaction" ? "HANG" : base(r)));
  const b = await rpcServer((r) => (r.method === "eth_sendRawTransaction" ? HASH : base(r)));
  try {
    const pool = new RpcPool({ chainId: CHAIN, endpoints: [{ url: a.url, priority: 0, canSend: true }, { url: b.url, priority: 1, canSend: true }], timeoutMs: 1_500, logger: nullLogger });
    await pool.start();
    const t0 = performance.now();
    const replies = await pool.broadcast("0x02", HASH);
    const ms = performance.now() - t0;
    assert.ok(replies.some((r) => r.kind === "accepted"), "B accepted");
    // The lane's serial path (send -> #broadcast) blocks on this; every hung send costs the full timeout.
    assert.ok(ms < 750, `broadcast took ${ms.toFixed(0)} ms: it waited for the hung endpoint after B accepted`);
  } finally {
    await a.close();
    await b.close();
  }
});

// ───────────────────────────────────────────── D-3 (H): one deterministic error benches every endpoint

test("AUDIT D-3: an error every endpoint returns identically does not bench the whole pool", { skip: RUN ? false : 'AUDIT D-3: repro, un-skip in step 3' }, async () => {
  // e.g. eth_simulateV1 unsupported (-32601) on every endpoint: P9 preflight calls it on every send
  // (modules/p9/simulation.ts:21). The same holds for a data-less geth revert (-32000) or a -32602.
  const clock = new FakeClock();
  const net = simNet(clock, { [A]: node(), [B]: node() });
  const pool = pool2(clock, net.transport);
  await pool.start();
  await assert.rejects(pool.request("eth_simulateV1", [{}, "latest"]));
  assert.deepEqual(pool.snapshot().map((s) => s.state), ["active", "active"], "one unsupported call benched every endpoint for 60 s");
  const t0 = clock.now();
  await pool.blockNumber();
  assert.ok(clock.now() - t0 < 1_000, `the next unrelated read waited ${clock.now() - t0} ms for a bench to lapse`);
});

// ───────────────────────────────────────────── D-4 (M): a lagging endpoint truncates getLogs silently

test("AUDIT D-4: getLogs is not served by an endpoint whose head is below the window", { skip: RUN ? false : 'AUDIT D-4: repro, un-skip in step 3' }, async () => {
  // A: widest range (preferred for getLogs, pool.ts:330) but 100 blocks behind; like geth it clamps
  // toBlock to its own head and answers [] for blocks it has not seen. B: current head, holds the log.
  const clock = new FakeClock();
  const LAG = HEAD - 100, AT = HEAD - 10;
  const theLog = { address: "0x" + "11".repeat(20), topics: [h32("ee")], data: "0x", blockNumber: hex(AT), blockHash: h32("bb"), transactionHash: h32("cc"), transactionIndex: "0x0", logIndex: "0x0" };
  const logsFor = (head: number): Behaviour => (r) => {
    if (r.method !== "eth_getLogs") return undefined;
    const f = r.params[0] as { fromBlock: string; toBlock: string };
    const from = parseInt(f.fromBlock, 16), to = Math.min(parseInt(f.toBlock, 16), head);
    if (to - from + 1 > (head === LAG ? 10_000 : 1_000)) return { error: { code: -32614, message: "range" } };
    return { result: from <= AT && AT <= to ? [theLog] : [] };
  };
  const net = simNet(clock, { [A]: node(LAG), [B]: node(HEAD) }, { [A]: logsFor(LAG), [B]: logsFor(HEAD) });
  const pool = pool2(clock, net.transport);
  const probes = await pool.start();
  assert.equal(probes[0]!.head, LAG, "the probe measured A's head and the pool kept it");
  // The head follower takes `head` from rpc.blockNumber() (crank.ts:122) and asks for [from, to] (follower/index.ts:106).
  const logs = await pool.getLogs({ fromBlock: HEAD - 50, toBlock: HEAD - 1 });
  assert.equal(logs.length, 1, "the log at a block above A's head was silently dropped: the follower commits its cursor past it");
});

// ───────────────────────────────────────────── D-5 (M, feeds H1): a receipt is accepted uncorroborated

test("AUDIT D-5: findFirst does not return a receipt whose block another endpoint contradicts", { skip: RUN ? false : 'AUDIT D-5: merged into A-1 (H1) in round 2; repro, un-skip in step 3 or retarget at the Lane' }, async () => {
  // A (preferred) is a backend on an orphaned branch: it has our tx at block N with hash X.
  // B is canonical, past N, has no receipt, and its block N hash is Y != X.
  const clock = new FakeClock();
  const N = HEAD - 3, TX = h32("aa");
  const fork: Behaviour = (r) =>
    r.method === "eth_getTransactionReceipt"
      ? { result: { transactionHash: TX, blockNumber: hex(N), blockHash: h32("d0"), status: "0x1", logs: [], gasUsed: "0x5208" } }
      : r.method === "eth_getBlockByNumber" ? { result: { number: hex(N), hash: h32("d0") } } : undefined;
  const canon: Behaviour = (r) => (r.method === "eth_getBlockByNumber" ? { result: { number: hex(N), hash: h32("e1") } } : undefined);
  const net = simNet(clock, { [A]: node(), [B]: node() }, { [A]: fork, [B]: canon });
  const pool = pool2(clock, net.transport);
  await pool.start();
  // Lane.#resolveNonce marks the row `included` (terminal) on this answer (sender/index.ts:437-441).
  const rc = await pool.findFirst<{ blockHash: string }>("eth_getTransactionReceipt", [TX]).catch(() => "deferred" as const);
  assert.ok(rc === null || rc === "deferred", `a receipt in block ${N} (${h32("d0").slice(0, 10)}…) was accepted although B, past block ${N}, has ${h32("e1").slice(0, 10)}… there and no receipt`);
});

// ───────────────────────────────────────────── D-6 (M): incomplete probes are never re-run

test("AUDIT D-6: an endpoint whose startup probe was rate-limited regains getLogs without a restart", { skip: RUN ? false : 'AUDIT D-6: repro, un-skip in step 3' }, async () => {
  // Measured 2026-10-05: rpc.mainnet.arc.io answered HTTP 429 to every getLogs rung during the probe.
  const clock = new FakeClock();
  let limited = true;
  const net = simNet(clock, { [A]: node() }, { [A]: (r) => (limited && r.method === "eth_getLogs" ? { http: 429 } : undefined) });
  const pool = new RpcPool({ chainId: CHAIN, endpoints: [{ url: A, priority: 0, canSend: false }], transport: net.transport, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
  const [p] = await pool.start();
  assert.deepEqual(p!.incomplete, ["logsMaxRange (at 10000)"]);
  limited = false;
  clock.advance(30 * 60_000); // half an hour of a healthy endpoint
  const healed = await pool.getLogs({ fromBlock: HEAD - 10, toBlock: HEAD - 1 }).then(() => true, () => false);
  // reprobeIncomplete() exists (pool.ts:742, "GK-5's supervisor calls this on a timer") but nothing calls it.
  const roots = ["src/processes", "src/core/supervisor"].map((d) => join(fileURLToPath(new URL("../../", import.meta.url)), d));
  const wired = roots.some((d) => readdirSync(d).some((f) => f.endsWith(".ts") && readFileSync(join(d, f), "utf8").includes("reprobeIncomplete(")));
  assert.ok(healed || wired, "getLogs still has no eligible endpoint 30 min later, and no process calls reprobeIncomplete()");
});

// ───────────────────────────────────────────── D-7 (M): health bookkeeping is O(window) per call

test("AUDIT D-7: picking an endpoint costs the same at 20k samples in the window as at 0", { skip: RUN ? false : 'AUDIT D-7: repro, un-skip in step 3' }, async () => {
  // Health.view() filters and sorts the whole 5-minute window (health.ts:53-61); #pick calls it from the
  // sort comparator on every request with >= 2 endpoints (pool.ts:324-332). Soak N=50: ~208 calls/s.
  const clock = new FakeClock();
  const body = (id: number) => JSON.stringify({ jsonrpc: "2.0", id, result: "0x2a" });
  const fast: Transport = async (url, b) => {
    const r = JSON.parse(b) as Rpc | Rpc[];
    if (Array.isArray(r)) return { status: 200, body: JSON.stringify(r.map((x) => ({ jsonrpc: "2.0", id: x.id, result: x.method === "eth_chainId" ? hex(CHAIN) : x.method === "eth_getLogs" ? [] : hex(HEAD) }))) };
    if (r.method === "eth_chainId") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, result: hex(CHAIN) }) };
    if (r.method === "eth_getLogs") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, result: [] }) };
    if (r.method === "eth_blockNumber") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, result: hex(HEAD) }) };
    void url;
    return { status: 200, body: body(r.id) };
  };
  const pool = pool2(clock, fast);
  await pool.start();
  const call = () => pool.request("eth_call", [{ to: "0x" + "11".repeat(20), data: "0x" }, "latest"]);
  const timeBatch = async (n: number) => { const t = performance.now(); for (let i = 0; i < n; i++) { clock.advance(15); await call(); } return (performance.now() - t) / n; };
  const early = await timeBatch(500);
  for (let i = 0; i < 19_000; i++) { clock.advance(15); await call(); } // 15 ms apart: ~20k samples inside 5 min
  const late = await timeBatch(500);
  assert.ok(late < Math.max(0.25, early * 4), `per-call cost grew from ${early.toFixed(3)} ms to ${late.toFixed(3)} ms with the window`);
});

// ───────────────────────────────────────────── D-8 (M): a server error on send is read as a refusal

test("AUDIT D-8: eth_sendRawTransaction answered -32603 (internal error) is 'failed' (may have landed), not 'refused'", { skip: RUN ? false : 'AUDIT D-8: merged into A-2 in round 2; repro, un-skip in step 3' }, async () => {
  // Sender: every reply refused on the first broadcast => neverOut => markDropped (sender/index.ts:309-319),
  // guarded only by #visible, which counts a failed read as "not seen". A gateway that forwarded the tx
  // and then failed answers exactly this.
  const clock = new FakeClock();
  const net = simNet(clock, { [A]: node() }, { [A]: (r) => (r.method === "eth_sendRawTransaction" ? { error: { code: -32603, message: "upstream timeout" } } : undefined) });
  const pool = new RpcPool({ chainId: CHAIN, endpoints: [{ url: A, priority: 0, canSend: true }], transport: net.transport, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
  await pool.start();
  const [reply] = await pool.broadcast("0x02", h32("cd"));
  assert.equal(reply!.kind, "failed", `-32603 was classified ${JSON.stringify(reply)}: a server error is not proof the tx never left`);
});
