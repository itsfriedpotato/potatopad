/**
 * Keeper audit step 3a, adversarial review round 1: one regression test per High and Medium it found
 * (the first two are the reviewer's own proofs, adapted). Simulated chain and in-memory stores only.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import type { Address, Hex } from "viem";
import { Store } from "../../src/core/store/index.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import { raiseAlert, firing } from "../../src/core/alerts/index.ts";
import { deliverAlerts } from "../../src/core/alerts/engine.ts";
import { status, recordSnapshot } from "../../src/core/api/status.ts";
import { setRuntime } from "../../src/core/api/observations.ts";
import { RpcPool } from "../../src/core/rpc/pool.ts";
import { AllEndpointsFailed } from "../../src/core/rpc/errors.ts";
import type { Transport } from "../../src/core/rpc/transport.ts";
import { clearRequests, requestQuarantineClear } from "../../src/core/registry/quarantine.ts";
import { P9Store } from "../../src/modules/p9/persistence.ts";
import { P9Reader } from "../../src/modules/p9/read.ts";
import type { Launch } from "../../src/modules/p9/read.ts";
import { P9Planner } from "../../src/modules/p9/planner.ts";
import { P9Module } from "../../src/modules/p9/module.ts";
import { isP9Quarantined } from "../../src/modules/p9/quarantine.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig, DEFAULT_GAS } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";

const TOKEN = "0x" + "10".repeat(20), PORTAL6 = "0xa5628a11c412596e1f63b75a2c0284f843c549d6";
const work = { module: "p6p7", kind: "collect", to: WORK as `0x${string}`, data: workData(workId(42)), targets: ["1"], proof: [{ target: "1", address: WORK, topic0: DONE_TOPIC }] };
async function p6Rig(o: { maxGasPriceWei?: bigint; crash?: boolean } = {}) {
  const chain = new SimChain(), clock = new FakeClock(), A = new SimEndpoint("https://a.sim", chain);
  const flags = { crash: o.crash ?? false };
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(A), urls: [{ url: A.url, canSend: true }], now: clock.now, sleep: clock.sleep, log: nullLogger,
    gas: { ...DEFAULT_GAS, ...(o.maxGasPriceWei ? { maxGasPriceWei: o.maxGasPriceWei } : {}) },
    hooks: { afterInsert: () => { if (flags.crash) throw new Error("crash after insert"); } } });
  rig.store.db.run("INSERT INTO launches(module,token,portal,discovered_block,extra,created_at,updated_at) VALUES('p6p7',?,?,1,'{}',1,1)", TOKEN, PORTAL6);
  rig.store.db.run("INSERT INTO targets(id,module,kind,token,calldata,value_usd,next_eligible_at,created_at,updated_at) VALUES(1,'p6p7','collect',?,'0x01',50,0,1,1)", TOKEN);
  const quarantine = () => rig.store.db.run("INSERT INTO registry_quarantine(module,portal,idx,token,cause,replaced_by,block,detail,quarantined_at) VALUES('p6p7',?,0,?,'replaced',NULL,1,'{}',1)", PORTAL6, TOKEN);
  return { chain, clock, rig, quarantine, flags };
}

describe("audit step 3a, review round 1", () => {
  test("H1: quarantined work signed but never sent is discarded, never broadcast, even when no cancel bump fits under the ceiling", async () => {
    const { chain, rig, quarantine, flags } = await p6Rig({ maxGasPriceWei: 30_000_000_000n, crash: true });
    try {
      const lane = await rig.lane(0);
      await assert.rejects(lane.submit(work));
      flags.crash = false;
      quarantine();
      await lane.tick(); chain.mine(); await lane.tick();
      assert.equal(chain.done.get(workId(42)) ?? 0, 0, "quarantined work must never be broadcast");
      assert.deepEqual(rig.journal.all().map(r => [r.state, r.out]), [["dropped", 0]]);
    } finally { rig.close(); }
  });

  test("H1: quarantined work that was sent and evicted is never re-sent when its cancel cannot be signed (critical stuck alert instead)", async () => {
    const { chain, clock, rig, quarantine } = await p6Rig({ maxGasPriceWei: 26_000_000_000n });
    try {
      const lane = await rig.lane(0);
      const r = await lane.submit(work);
      assert.ok(chain.evict((r as { hash: string }).hash));
      quarantine();
      for (let i = 0; i < 3; i++) { clock.advance(lane.opts.dropMs); await lane.tick(); chain.mine(); }
      assert.equal(chain.done.get(workId(42)) ?? 0, 0);
      assert.equal(firing(rig.store, "stuck:")[0]?.severity, "critical");
    } finally { rig.close(); }
  });

  test("M1: a first attempt every endpoint refused is not written off while an endpoint cannot say whether it holds the hash", async () => {
    const chain = new SimChain(), clock = new FakeClock();
    const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
    let bDown = false;
    const net = simNet(A, B);
    const transport: Transport = async (url, body, t) => {
      if (bDown && url === B.url && (JSON.parse(body) as { method?: string }).method === "eth_getTransactionByHash") return { status: 502, body: "bad gateway" };
      return net(url, body, t);
    };
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: true }], now: clock.now, sleep: clock.sleep, log: nullLogger });
    try {
      const lane = await rig.lane(0);
      chain.rejectRate = 1;
      await lane.submit({ module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(1)), targets: ["w1"], proof: [{ target: "w1", address: WORK, topic0: DONE_TOPIC }] });
      bDown = true;
      clock.advance(lane.opts.dropMs);
      await lane.tick();
      assert.equal(rig.journal.all()[0]!.state, "pending", "an unanswered visibility read defers the write-off");
      bDown = false;
      await lane.tick();
      assert.equal(rig.journal.all()[0]!.state, "dropped");
    } finally { rig.close(); }
  });

  test("M2: an inclusion settles only when a second endpoint corroborates its receipt, even at confirmDepth 1", async () => {
    const chain = new SimChain(), clock = new FakeClock();
    const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
    let bBlind = true;
    const net = simNet(A, B);
    const transport: Transport = async (url, body, t) => {
      const r = JSON.parse(body) as { id: number; method?: string };
      if (bBlind && url === B.url && r.method === "eth_getTransactionReceipt") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, result: null }) };
      return net(url, body, t);
    };
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport, urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: false }], now: clock.now, sleep: clock.sleep, log: nullLogger });
    try {
      const lane = await rig.lane(0);
      const r = await lane.submit({ module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(1)), targets: ["w1"], proof: [{ target: "w1", address: WORK, topic0: DONE_TOPIC }] });
      chain.mine();
      await lane.tick();
      const row = () => rig.journal.byHash((r as { hash: string }).hash)!;
      assert.deepEqual([row().state, row().settled], ["included", 0], "one endpoint's receipt alone does not settle");
      bBlind = false;
      await lane.tick();
      assert.equal(row().settled, 1);
    } finally { rig.close(); }
  });

  test("M3: under requireAll, endpoints disagreeing about a receipt's block make the negative inconclusive", async () => {
    const clock = new FakeClock(), TX = "0x" + "aa".repeat(32), N = 100;
    const hex = (n: number) => "0x" + n.toString(16);
    const transport: Transport = async (url, body) => {
      const r = JSON.parse(body) as { id: number; method: string };
      const res = (result: unknown) => ({ status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, result }) });
      clock.advance(10);
      if (r.method === "eth_chainId") return res(hex(5042));
      if (r.method === "eth_blockNumber") return res(hex(200));
      if (r.method === "eth_getLogs") return res([]);
      if (r.method === "eth_getTransactionReceipt") return res(url.includes("a.") ? null : { transactionHash: TX, blockNumber: hex(N), blockHash: "0x" + "d0".repeat(32), status: "0x1", logs: [] });
      if (r.method === "eth_getBlockByNumber") return res({ number: hex(N), hash: "0x" + (url.includes("a.") ? "e1" : "d0").repeat(32) });
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: r.id, error: { code: -32601, message: "x" } }) };
    };
    const pool = new RpcPool({ chainId: 5042, endpoints: [{ url: "https://a.test", priority: 0, canSend: false }, { url: "https://b.test", priority: 1, canSend: false }],
      transport, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
    await pool.start();
    await assert.rejects(pool.findFirst("eth_getTransactionReceipt", [TX], { requireAll: true }), AllEndpointsFailed);
  });

  test("M4: a channel that refuses every message (wrong chat id) reports itself to /healthz and never chains undeliverable alerts", async () => {
    const store = Store.open(":memory:");
    try {
      raiseAlert(store, nullLogger, "second-sender:1:0xabc", "critical", { x: 1 }, 0);
      raiseAlert(store, nullLogger, "wallet-low:0xabc", "warn", { x: 1 }, 0);
      const send = (async () => new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" }), { status: 400 })) as typeof fetch;
      let now = 1_000;
      for (let i = 0; i < 60; i++, now += 30_000) await deliverAlerts(store, { url: "https://api.telegram.org/botX/sendMessage", kind: "telegram", chatId: "1" }, now, send).catch(() => undefined);
      const keys = store.db.all<{ key: string }>("SELECT key FROM alerts WHERE state='firing'").map(r => r.key);
      assert.ok(!keys.some(k => k.startsWith("alert-undeliverable:alert-undeliverable:")), keys.join(" "));
      assert.ok(status(store, [], now).unhealthy.includes("alert-delivery-failing"));
    } finally { store.close(); }
  });

  test("M5: a P9 launch whose record went R0 → R1 → back to R0 (two reorgs) can still be cleared, with an acknowledgment", async () => {
    const a = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Address;
    const L = (n: number, positionId = BigInt(n)): Launch => ({ token: a(0x100 + n), hook: a(0x200 + n), escrow: a(0x300 + n), locker: a(0x400 + n), quote: a(6),
      poolId: ("0x" + n.toString(16).padStart(64, "0")) as Hex, positionId, tickStart: -1, tickBond: 1, tokenIsToken0: true });
    const chain = { registry: [L(1), L(2)], fork: 1 };
    const s = Store.open(":memory:"), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return "0x0" as T; } }, a(9));
    reader.call = async <T>(...[, , name]: Parameters<P9Reader["call"]>): Promise<T> => (name === "launchCount" ? BigInt(chain.registry.length) : undefined) as T;
    reader.discover = async (block, start = 0n, limit = 100) => {
      const end = Math.min(chain.registry.length, Number(start) + limit);
      return { status: "configured" as const, total: BigInt(chain.registry.length), next: BigInt(end), launches: chain.registry.slice(Number(start), end), block };
    };
    const m = new P9Module(new P9Planner(reader, store, { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) }, [a(99)],
      { floorRaw: { [a(6)]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { return { status: "0x1", blockNumber: "0xb", logs: [] }; } }));
    m.header = async (b: bigint) => ({ hash: ("0x" + chain.fork.toString(16).padStart(32, "0") + b.toString(16).padStart(32, "0")) as Hex, timestamp: "0x64" });
    try {
      await m.discover(100n);
      chain.fork = 2; chain.registry = [L(1), L(2, 77n)]; await m.discover(101n); // R0 → R1
      chain.fork = 3; chain.registry = [L(1), L(2)]; await m.discover(102n);      // R1 → R0
      assert.equal(isP9Quarantined(s.db, L(2).token), true);
      assert.throws(() => requestQuarantineClear(s, { module: "p9", token: L(2).token, operator: "ops", reason: "keyless after two reorgs" }), /--ack-record-change/);
      requestQuarantineClear(s, { module: "p9", token: L(2).token, operator: "ops", reason: "positionId 2 -> 77 -> 2 verified", ackRecordChange: true });
      await m.applyQuarantineClears(102n);
      assert.equal(clearRequests(s, "p9", L(2).token).at(-1)!.state, "applied");
      assert.equal(isP9Quarantined(s.db, L(2).token), false);
    } finally { s.close(); }
  });

  test("Lows: a crank that has stayed running 2 min is out of its crash loop; a planned-at marker that goes stale is reported", () => {
    const store = Store.open(":memory:");
    try {
      const now = 10_000_000;
      store.heartbeat("keeper-crank", 1, now, { phase: "running" }); store.heartbeat("keeper-api", 2, now);
      recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, now);
      setRuntime(store, "crank:starts", [now - 250_000, now - 200_000, now - 130_000]);
      setRuntime(store, "crank:running-since", now - 130_000);
      assert.deepEqual(status(store, undefined, now).unhealthy, []);
      setRuntime(store, "crank:running-since", now - 60_000);
      setRuntime(store, "crank:starts", [now - 250_000, now - 200_000, now - 60_000]);
      setRuntime(store, "p9:planned-at", now - 121_000);
      assert.deepEqual(status(store, undefined, now).unhealthy, ["progress-stale:p9:planned-at", "crank-restarting:3-starts-in-5-min"]);
    } finally { store.close(); }
  });
});
