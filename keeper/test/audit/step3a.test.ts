/**
 * Keeper audit step 3a (phases 1–2): tests the fixes need beyond the step-2 repros in this folder.
 * Each names the finding it covers. Simulated chain, in-memory or temp stores, loopback only.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../../src/core/store/index.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import { sendReply } from "../../src/core/rpc/pool.ts";
import { AllEndpointsFailed, EndpointFailure } from "../../src/core/rpc/errors.ts";
import { WalletLease, LeaseHeld } from "../../src/core/sender/lease.ts";
import { superviseServices } from "../../src/core/supervisor/service.ts";
import { raiseAlert, firing } from "../../src/core/alerts/index.ts";
import { deliverAlerts } from "../../src/core/alerts/engine.ts";
import { status, recordSnapshot } from "../../src/core/api/status.ts";
import { setRuntime } from "../../src/core/api/observations.ts";
import { HeadFollower } from "../../src/core/follower/index.ts";
import type { FollowModule } from "../../src/core/follower/index.ts";
import { IN_FLIGHT } from "../../src/core/journal/index.ts";
import { requestLaneResume } from "../../src/core/sender/resume.ts";
import { SenderPool } from "../../src/core/sender/index.ts";
import { isolate, isolatedUntil, recovered } from "../../src/modules/p9/isolation.ts";
import { SimChain, SimEndpoint, simNet, WORK, DONE_TOPIC, workData, workId, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig, tmpDir } from "../fakes/rig.ts";
import type { RigOptions } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const action = (i: number) => ({
  module: "m", kind: "work", to: WORK as `0x${string}`, data: workData(workId(i)), targets: [`w${i}`],
  proof: [{ target: `w${i}`, address: WORK, topic0: DONE_TOPIC }],
});
async function sim(rig: Partial<RigOptions> = {}) {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain), B = new SimEndpoint("https://b.sim", chain);
  const r = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(A, B), urls: [{ url: A.url, canSend: true }, { url: B.url, canSend: true }],
    now: clock.now, sleep: clock.sleep, log: nullLogger, ...rig });
  return { chain, clock, rig: r };
}
/** The chain forgets nonce `n` of `w` and everything after it (a reorg that drops the block). */
function orphan(chain: SimChain, w: string, n: number, hashes: string[]) {
  for (const h of hashes) chain.mined.delete(h.toLowerCase());
  for (const k of [...chain.consumed.get(w)!.keys()]) if (k >= n) chain.consumed.get(w)!.delete(k);
  chain.nonces.set(w, n);
}

describe("audit step 3a: phase 1 (correctness)", () => {
  test("A-2/D-8: send replies — 'already known' is accepted, a server error may have landed, only txpool codes refuse", () => {
    const f = (code: number, message: string) => sendReply("ep", new EndpointFailure("rpc-error", "ep", `${code} ${message}`, { rpcCode: code, rpcMessage: message }));
    assert.deepEqual(f(-32000, "already known"), { endpoint: "ep", kind: "accepted", known: true });
    assert.deepEqual(f(-32010, "Transaction with the same hash was already imported."), { endpoint: "ep", kind: "accepted", known: true });
    assert.deepEqual(f(-32603, "upstream timeout"), { endpoint: "ep", kind: "failed", cls: "rpc-error" });
    assert.deepEqual(f(-32601, "method not found"), { endpoint: "ep", kind: "failed", cls: "rpc-error" });
    assert.deepEqual(f(-32000, "nonce too low"), { endpoint: "ep", kind: "refused", code: -32000, nonceLow: true });
    assert.deepEqual(f(-32000, "replacement transaction underpriced"), { endpoint: "ep", kind: "refused", code: -32000 });
    assert.deepEqual(sendReply("ep", new EndpointFailure("http-5xx", "ep", "HTTP 502")), { endpoint: "ep", kind: "failed", cls: "http-5xx" });
  });

  test("A-2: once a send attempt was made, a later all-refused broadcast can never write the row off as dropped", async () => {
    const { rig } = await sim();
    try {
      const lane = await rig.lane(0);
      const id = rig.journal.insert({ wallet: lane.wallet, nonce: 0, hash: "0x" + "ab".repeat(32), raw: "0x01", targets: ["t"], module: "m", kind: "work",
        actionId: "a", to: WORK, data: "0x", gas: 21_000n, gasPrice: 1n, proof: [] });
      assert.equal(rig.journal.noteSendAttempt(id), 0, "first attempt");
      assert.equal(rig.journal.noteSendAttempt(id), 1, "a restart's attempt after a crash between send and record");
      rig.journal.recordBroadcast(id, "rejected", { neverOut: true });
      assert.equal(rig.journal.get(id)!.out, 1, "the first attempt may have left the process: still out");
    } finally { rig.close(); }
  });

  test("A-1: an inclusion is provisional (in flight to planners) until confirmDepth blocks, then settles", async () => {
    const { chain, rig } = await sim({ lane: { confirmDepth: 3 } });
    try {
      const lane = await rig.lane(0);
      const r = await lane.submit(action(1));
      chain.mine();
      await lane.tick();
      const row = () => rig.journal.byHash((r as { hash: string }).hash)!;
      const inFlight = () => !!rig.store.db.get(`SELECT 1 FROM tx_journal j, json_each(j.targets) t WHERE ${IN_FLIGHT("j")} AND t.value = 'w1'`);
      assert.deepEqual([row().state, row().settled, inFlight()], ["included", 0, true]);
      assert.equal(lane.hasPending(), false, "the lane itself is free for the next nonce");
      chain.head += 1; await lane.tick();
      assert.equal(row().settled, 0, "two blocks deep: not yet");
      chain.head += 1; await lane.tick();
      assert.deepEqual([row().settled, inFlight()], [1, false], "three blocks deep: settled");
    } finally { rig.close(); }
  });

  test("A-1: an orphaned inclusion with nothing queued behind it is re-opened after gapMs and its same raw lands", async () => {
    const { chain, clock, rig } = await sim({ lane: { confirmDepth: 6, gapMs: 30_000 } });
    try {
      const lane = await rig.lane(0);
      const w = lane.wallet.toLowerCase();
      const r = await lane.submit(action(1));
      const hash = (r as { hash: string }).hash;
      chain.mine();
      await lane.tick();
      orphan(chain, w, 0, [hash]); chain.done.delete(workId(1));
      await lane.tick();
      clock.advance(31_000);
      await lane.tick();
      assert.equal(rig.journal.byHash(hash)!.state, "pending", "re-opened");
      assert.equal(firing(rig.store, "nonce-gap:")[0]?.severity, "critical");
      clock.advance(lane.opts.dropMs);
      await lane.tick();
      chain.mine();
      await lane.tick();
      assert.equal(rig.journal.byHash(hash)!.state, "included");
      assert.equal(chain.counts["exec-double"] ?? 0, 0);
      assert.equal(firing(rig.store, "nonce-gap:").length, 0, "the gap alert resolves when the nonce lands");
    } finally { rig.close(); }
  });

  test("A-1 operator path: a gap with nothing of ours to re-open raises nonce-gap; a fill-gap request fills it with a cancel", async () => {
    const { chain, clock, rig } = await sim({ lane: { gapMs: 30_000 } });
    try {
      const lane = await rig.lane(0);
      const w = lane.wallet.toLowerCase();
      const foreign = chain.foreign(w); // nonce 0 used before this journal existed (empty journal: its baseline)
      const r = await lane.submit(action(1));
      assert.equal((r as { nonce: number }).nonce, 1);
      orphan(chain, w, 0, [foreign]); // the block holding nonce 0 is gone, and nothing re-sends it
      await lane.tick();
      clock.advance(31_000);
      await lane.tick();
      const alert = firing(rig.store, "nonce-gap:")[0];
      assert.ok(alert && JSON.parse(alert.payload).action === "operator", JSON.stringify(alert));
      assert.throws(() => requestLaneResume(rig.store, { chainId: SIM_CHAIN_ID, wallet: w, ackNonce: 3, reason: "wrong nonce for the gap", operator: "ops", kind: "fill-gap" }), /no nonce-gap alert/);
      requestLaneResume(rig.store, { chainId: SIM_CHAIN_ID, wallet: w, ackNonce: 0, reason: "nonce 0 orphaned, verified on both endpoints", operator: "ops", kind: "fill-gap" });
      await lane.tick();
      assert.ok(rig.journal.atNonce(w, 0).some(x => x.kind === "cancel" && x.state === "pending"), "a cancel fills nonce 0");
      chain.mine();
      await lane.tick();
      assert.equal(chain.nonceOf(w), 2, "the work queued behind the gap mined");
      assert.equal(rig.journal.pending(w).length, 0);
      assert.equal(chain.done.get(workId(1)), 1);
    } finally { rig.close(); }
  });

  test("A-4: a second-sender halt from idle-time evidence is never retracted by the foreign re-check", async () => {
    const { chain, clock, rig } = await sim();
    try {
      const lane = await rig.lane(0);
      const w = lane.wallet.toLowerCase();
      await lane.submit(action(1)); chain.mine(); await lane.tick();
      chain.foreign(w); chain.foreign(w); // nonces 1, 2: never signed by this journal
      const r = await lane.submit(action(2));
      assert.equal(r.status, "refused");
      for (let i = 0; i < 3; i++) { clock.advance(lane.opts.foreignGraceMs + 1); await lane.tick(); }
      assert.ok(lane.halted, "still halted");
      assert.equal(firing(rig.store, "second-sender:").length, 1);
    } finally { rig.close(); }
  });

  test("B-1: a submit whose RPC outlasts the TTL renews the lease before signing, so its signature is not wasted", async () => {
    let slow = false;
    const chain = new SimChain(), clock = new FakeClock(), A = new SimEndpoint("https://a.sim", chain), net = simNet(A);
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: async (u, b, t) => { if (slow) clock.advance(4_000); return net(u, b, t); },
      urls: [{ url: A.url, canSend: true }], now: clock.now, sleep: clock.sleep, log: nullLogger, leaseTtlMs: 20_000 });
    try {
      const lane = await rig.lane(0);
      slow = true;
      const r = await lane.submit(action(1));
      assert.equal(r.status, "submitted", JSON.stringify(r));
    } finally { rig.close(); }
  });

  test("C-6/E-1: a quarantine that lands while the transaction is being signed is caught inside the journal insert", async () => {
    const TOKEN = "0x" + "10".repeat(20), PORTAL6 = "0xa5628a11c412596e1f63b75a2c0284f843c549d6";
    let calls = 0, store: Store | undefined;
    const { chain, rig } = await sim({ gate: () => {
      // The lane checks the gate first; the signer checks it again while signing: quarantine lands then.
      if (++calls === 2) store!.db.run("INSERT INTO registry_quarantine(module,portal,idx,token,cause,replaced_by,block,detail,quarantined_at) VALUES('p6p7',?,0,?,'replaced',NULL,1,'{}',1)", PORTAL6, TOKEN);
      return true;
    } });
    store = rig.store;
    try {
      rig.store.db.run("INSERT INTO launches(module,token,portal,discovered_block,extra,created_at,updated_at) VALUES('p6p7',?,?,1,'{}',1,1)", TOKEN, PORTAL6);
      rig.store.db.run("INSERT INTO targets(id,module,kind,token,calldata,value_usd,next_eligible_at,created_at,updated_at) VALUES(1,'p6p7','collect',?,'0x01',50,0,1,1)", TOKEN);
      const lane = await rig.lane(0);
      const r = await lane.submit({ module: "p6p7", kind: "collect", to: WORK as `0x${string}`, data: workData(workId(42)), targets: ["1"], proof: [{ target: "1", address: WORK, topic0: DONE_TOPIC }] });
      assert.deepEqual([r.status, (r as { reason?: string }).reason], ["refused", "quarantined"]);
      assert.ok(calls >= 2, "the signer re-checked the gate");
      assert.equal(rig.journal.all().length, 0);
      assert.equal(chain.mempool.size, 0);
    } finally { rig.close(); }
  });

  test("lane isolation: one lane whose tick throws never stops the other lanes' ticks", async () => {
    const { chain, rig } = await sim();
    try {
      const signers = [rig.signer(0), rig.signer(1)];
      const pool = await SenderPool.open({ store: rig.store, pool: rig.pool, gas: rig.gas, gate: () => true, signers, chainId: SIM_CHAIN_ID, leaseTtlMs: 60_000,
        now: rig.o.now!, log: nullLogger, options: { dropMs: 5_000, foreignGraceMs: 2_000 } });
      try {
        const r = await pool.lanes[1]!.submit(action(1));
        assert.equal(r.status, "submitted");
        chain.mine();
        pool.lanes[0]!.tick = async () => { throw new Error("lane 0 broke"); };
        const out = await pool.tick();
        assert.match(String(out[0]!.error), /lane 0 broke/);
        assert.equal(out[1]!.error, undefined);
        assert.equal(rig.journal.byHash((r as { hash: string }).hash)!.state, "included", "lane 1 still resolved its nonce");
      } finally { pool.close(); }
    } finally { rig.close(); }
  });

  test("B-3: a lease held by a generation the supervisor saw exit is taken at once; any other live owner still refuses", () => {
    const store = Store.open(":memory:");
    try {
      const dead = "11111111-1111-4111-8111-111111111111", live = "22222222-2222-4222-8222-222222222222";
      new WalletLease(store, 1, "0xw", { ttlMs: 60_000, generation: dead }).acquire();
      new WalletLease(store, 1, "0xv", { ttlMs: 60_000, generation: live }).acquire();
      const next = (wallet: string, deadGenerations: string[]) => new WalletLease(store, 1, wallet, { ttlMs: 60_000, generation: "33333333-3333-4333-8333-333333333333", deadGenerations });
      next("0xw", [dead]).acquire();
      assert.throws(() => next("0xv", [dead]).acquire(), LeaseHeld, "a generation not attested dead keeps its lease until the TTL");
      assert.throws(() => next("0xv", ["not-a-uuid", ""]).acquire(), LeaseHeld, "malformed tokens attest nothing");
    } finally { store.close(); }
  });

  test("B-1: renew() renews a lapsed lease that is still ours, and reports a loss to another owner or a removed row", () => {
    let t = 0;
    const store = Store.open(":memory:");
    try {
      const a = new WalletLease(store, 1, "0xw", { ttlMs: 1_000, now: () => t, owner: "a" });
      a.acquire();
      t = 500; assert.deepEqual(a.renew(), { status: "renewed" });
      t = 5_000; assert.equal(a.renew().status, "reacquired");
      t = 7_000; new WalletLease(store, 1, "0xw", { ttlMs: 1_000, now: () => t, owner: "b" }).acquire();
      const lost = a.renew();
      assert.equal(lost.status, "lost");
      assert.equal(lost.status === "lost" && lost.holder?.owner, "b");
      store.db.run("DELETE FROM wallet_leases");
      assert.deepEqual(a.renew(), { status: "lost", holder: null });
    } finally { store.close(); }
  });

  test("B-3: the service wrapper gives every spawn a fresh generation and the next one the observed-dead list; inherited values are stripped", { timeout: 20_000 }, async () => {
    const dir = tmpDir("step3a-gen-"), log = join(dir, "runs.log");
    const controller = new AbortController();
    const done = superviseServices([{ name: "x", args: ["--no-warnings", join(here, "../fakes/env-child.ts"), log, "3"],
      env: { PATH: process.env.PATH, KEEPER_LEASE_GENERATION: "33333333-3333-4333-8333-333333333333", KEEPER_LEASE_DEAD_GENERATIONS: "44444444-4444-4444-8444-444444444444" } }],
      { signal: controller.signal, restartMs: 20, maxRestartMs: 50, stableMs: 60_000, stopMs: 2_000 });
    try {
      const lines = () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l) as { generation: string; dead: string | null }) : [];
      const deadline = Date.now() + 15_000;
      while (lines().length < 3 && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
      const runs = lines().slice(0, 3);
      assert.equal(runs.length, 3);
      assert.equal(new Set(runs.map(r => r.generation)).size, 3, "a fresh generation per spawn");
      assert.ok(runs.every(r => r.generation !== "33333333-3333-4333-8333-333333333333"), "an inherited generation is never passed on");
      assert.equal(runs[0]!.dead, null, "no inherited dead list");
      assert.equal(runs[1]!.dead, runs[0]!.generation);
      assert.equal(runs[2]!.dead, `${runs[0]!.generation},${runs[1]!.generation}`);
    } finally {
      controller.abort();
      await done;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("audit step 3a: found by the soak", () => {
  test("F-4: processes that open a fresh database at the same moment all migrate it (crank and api start together)", { timeout: 60_000 }, async () => {
    const { spawn } = await import("node:child_process");
    const child = join(here, "../fakes/store-open-child.ts");
    for (let trial = 0; trial < 5; trial++) {
      const dir = tmpDir("step3a-f4-"), db = join(dir, "k.sqlite");
      try {
        const codes = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>((resolve) => {
          const p = spawn(process.execPath, ["--no-warnings", child, db], { stdio: "ignore" });
          p.on("close", (code) => resolve(code));
        })));
        assert.deepEqual(codes, [0, 0, 0, 0], `trial ${trial}: a concurrent open failed to migrate`);
        const s = Store.open(db);
        assert.equal(s.db.all("SELECT version FROM schema_migrations").length, 20);
        s.close();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});

describe("audit step 3a: phase 2 (liveness)", () => {
  const telegram = { url: "https://example.invalid/bot-test/sendMessage", kind: "telegram" as const, chatId: "1" };
  const ok = () => new Response('{"ok":true}', { status: 200 });

  test("G-1: a condition is re-sent at 15 min, 1 h, 4 h, then daily; an escalation is announced at once", async () => {
    const store = Store.open(":memory:");
    try {
      raiseAlert(store, nullLogger, "c", "warn", {}, 0);
      const at: number[] = [];
      const send: typeof fetch = async () => ok();
      for (let t = 0; t <= 2 * 86_400_000; t += 60_000) if (await deliverAlerts(store, telegram, t, send)) at.push(t);
      assert.deepEqual(at.slice(0, 5), [0, 900_000, 4_500_000, 18_900_000, 105_300_000]);
      raiseAlert(store, nullLogger, "c", "critical", {}, 2 * 86_400_000 + 1);
      assert.equal(await deliverAlerts(store, telegram, 2 * 86_400_000 + 2, send), 1, "escalated to critical: delivered at once");
    } finally { store.close(); }
  });

  test("G-2: a 429 honours retry_after; a row refused 5 times is parked with a critical alert of its own", async () => {
    const store = Store.open(":memory:");
    try {
      raiseAlert(store, nullLogger, "x", "warn", {}, 1);
      await assert.rejects(deliverAlerts(store, telegram, 2, async () => new Response('{"ok":false,"parameters":{"retry_after":30}}', { status: 429 })), /429/);
      assert.equal(await deliverAlerts(store, telegram, 20_000, async () => ok()), 0, "inside retry_after: nothing is sent");
      for (let t = 40_000; t < 40_005; t++) await deliverAlerts(store, telegram, t, async () => new Response('{"ok":false}', { status: 400 })).catch(() => undefined);
      assert.notEqual(store.db.get<{ parked_at: number | null }>("SELECT parked_at FROM alerts WHERE key='x'")!.parked_at, null);
      assert.equal(firing(store, "alert-undeliverable:x")[0]?.severity, "critical");
    } finally { store.close(); }
  });

  test("G-2b: a message the channel refuses is skipped; every later due alert of the same severity is still delivered", async () => {
    const store = Store.open(":memory:");
    try {
      raiseAlert(store, nullLogger, "poison", "warn", {}, 1);
      raiseAlert(store, nullLogger, "later", "warn", {}, 2);
      const sent: string[] = [];
      const send: typeof fetch = async (_u, init) => {
        const key = (JSON.parse(JSON.parse(String(init!.body)).text) as { alert: string }).alert;
        if (key === "poison") return new Response('{"ok":false,"error_code":400}', { status: 400 });
        sent.push(key); return ok();
      };
      await deliverAlerts(store, telegram, 3, send).catch(() => undefined);
      assert.deepEqual(sent, ["later"]);
    } finally { store.close(); }
  });

  test("G-4: health reports a crank crash loop, a halted lane and a stale progress marker, with reasons", () => {
    const store = Store.open(":memory:");
    try {
      const now = 10_000_000;
      store.heartbeat("keeper-crank", 1, now, { phase: "running" }); store.heartbeat("keeper-api", 2, now);
      recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, now);
      assert.deepEqual(status(store, undefined, now).unhealthy, []);
      setRuntime(store, "crank:starts", [now - 200_000, now - 100_000, now - 1_000]);
      setRuntime(store, "crank:lanes", { halted: [{ wallet: "0xw", why: "x" }] });
      setRuntime(store, "crank:dispatch-at", now - 121_000);
      assert.deepEqual(status(store, undefined, now).unhealthy, ["progress-stale:crank:dispatch-at", "crank-restarting:3-starts-in-5-min", "lane-halted:0xw"]);
    } finally { store.close(); }
  });

  test("C-2: a refusing launch backs off 30 s doubling to 10 min; a re-mark keeps its place and its backoff; ack resets", async () => {
    const s = Store.open(":memory:");
    try {
      const T = "0x" + "11".repeat(32), A = "0x" + "aa".repeat(20), B = "0x" + "bb".repeat(20);
      let logs: { address: string; block: number }[] = [];
      const rpc = {
        async request<X>(_m: string, params: unknown[] = []): Promise<X> { return { hash: "0x" + Number(BigInt(params[0] as string)).toString(16).padStart(64, "0") } as X; },
        async getLogs() { return logs.map(l => ({ address: l.address, topics: [T], data: "0x", blockNumber: "0x" + l.block.toString(16), blockHash: "0x" + "00".repeat(32), transactionHash: "0x" + "00".repeat(32), transactionIndex: "0x0", logIndex: "0x0", removed: false })); },
      };
      const module: FollowModule = { name: "p9", gap() {}, watches: () => [{ topics: [T] }], tokens: l => [l.address] };
      const f = new HeadFollower(s, rpc as never, module);
      logs = [{ address: A, block: 1 }]; await f.tick(1, 100, 1_000);
      const d = f.take(1_000)!;
      const waits = [1, 2, 3, 4, 5, 6].map(() => { f.backoff(d, 0); return f.pending(10, Number.MAX_SAFE_INTEGER)[0]!.retryAt!; });
      assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 480_000, 600_000]);
      logs = [{ address: A, block: 2 }, { address: B, block: 2 }]; await f.tick(2, 100, 5_000);
      const marked = f.pending(10, Number.MAX_SAFE_INTEGER);
      assert.deepEqual(marked.map(m => [m.token, m.since, m.fails ?? 0]), [[B.toLowerCase(), 5_000, 0], [A.toLowerCase(), 1_000, 6]], "A keeps its since and its backoff; B is new");
      f.ack(marked[1]!);
      assert.equal(f.pending(10, Number.MAX_SAFE_INTEGER).length, 1);
    } finally { s.close(); }
  });

  test("C-1: an isolated launch is skipped with backoff and alerted (R-CR-7 critical at once); RPC loss is not a launch fault; success ends it", () => {
    const store = Store.open(":memory:");
    try {
      const t = "0x" + "cc".repeat(20);
      assert.throws(() => isolate(store, nullLogger, t, new AllEndpointsFailed("eth_call", [], "down"), 0), AllEndpointsFailed);
      assert.equal(isolatedUntil(store, t, 0), undefined);
      const one = isolate(store, nullLogger, t, new Error("R-CR-7 keeper is creator/payee: " + t), 0);
      assert.equal(one.retryAt, 30_000);
      assert.equal(firing(store, "p9:r-cr-7:")[0]?.severity, "critical");
      assert.ok(isolatedUntil(store, t, 29_999));
      assert.equal(isolatedUntil(store, t, 30_000), undefined, "re-checked once its retry time is reached");
      recovered(store, nullLogger, t, 31_000);
      assert.equal(firing(store, "p9:").length, 0, "the alert resolves when the launch plans again");
      for (let i = 0; i < 3; i++) isolate(store, nullLogger, t, new Error("execution reverted"), 40_000);
      assert.equal(firing(store, "p9:plan-error:")[0]?.severity, "warn", "a generic plan error alerts after 3 in a row");
    } finally { store.close(); }
  });
});
