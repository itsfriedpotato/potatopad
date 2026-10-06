/**
 * Keeper audit step 2, surface (g): alerts, /healthz and the API.
 * Repro tests for every High and Medium in round1/g-alerts.md. Each asserts the DESIRED behaviour and fails on
 * the current code when AUDIT_RUN=1; by default every test is skipped. Loopback only: no Telegram, no network.
 * Round 2 (gk.md): G-3 test deleted (structural regex; finding re-rated HANDOFF, code part merged into G-4);
 * G-4a extended with a stale-observation crash-loop case. G-8 is still structural (KEEPER_SEND must stay 0 in
 * the audit, so a SEND=1 boot test cannot run here); step 3 should put the guard in crank.ts or update the regex.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Store } from "../../src/core/store/index.ts";
import { nullLogger } from "../../src/core/log/index.ts";
import { raiseAlert, firing } from "../../src/core/alerts/index.ts";
import { deliverAlerts, evaluateAlerts } from "../../src/core/alerts/engine.ts";
import { status, recordSnapshot } from "../../src/core/api/status.ts";
import type { RuntimeSnapshot } from "../../src/core/api/status.ts";
import { apiServer } from "../../src/core/api/index.ts";
import { setRuntime } from "../../src/core/api/observations.ts";
import { SimChain, SimEndpoint, simNet, SIM_CHAIN_ID } from "../fakes/chain.ts";
import { Rig } from "../fakes/rig.ts";
import { FakeClock } from "../fakes/arc.ts";

const RUN = process.env.AUDIT_RUN === '1';

const telegram = { url: "https://example.invalid/bot-test/sendMessage", kind: "telegram" as const, chatId: "1" };
const ok = () => new Response('{"ok":true}', { status: 200 });
const keyOf = (init: RequestInit | undefined) => (JSON.parse(JSON.parse(String(init!.body)).text) as { alert: string }).alert;
const sentAt = (store: Store, key: string) => store.db.get<{ sent_at: number | null }>("SELECT sent_at FROM alerts WHERE key=?", key)!.sent_at;
const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

test("G-1: a one-shot event alert (identity claim) is announced once, not re-sent every 15 min forever", { skip: RUN ? false : 'AUDIT G-1: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  try {
    // Same shape as src/modules/p9/monitor.ts identity(): one key per Claimed log, never resolved.
    raiseAlert(store, nullLogger, "p9:identity:0xabc:1", "warn", { amount: "1" }, 1_000);
    let calls = 0;
    const send: typeof fetch = async () => { calls++; return ok(); };
    await deliverAlerts(store, telegram, 1_001, send);
    for (let i = 1; i <= 8; i++) await deliverAlerts(store, telegram, 1_001 + i * 900_001, send); // 2 h later
    assert.equal(calls, 1, `an event announcement was delivered ${calls} times in 2 h (96/day per claim, forever)`);
  } finally { store.close(); }
});

test("G-2a: a new critical alert is delivered ahead of a backlog of older warns when the channel rate-limits", { skip: RUN ? false : 'AUDIT G-2: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  try {
    for (let i = 0; i < 30; i++) raiseAlert(store, nullLogger, `stuck:5042:0xw:${i}`, "warn", {}, 1_000 + i);
    raiseAlert(store, nullLogger, "second-sender:5042:0xw", "critical", { nonce: 7 }, 5_000);
    let calls = 0;
    // Telegram answers 429 (retry_after) after a short burst, as it does for >~20 msgs/min to a group.
    const send: typeof fetch = async () => (++calls <= 2 ? ok() : new Response('{"ok":false,"error_code":429,"parameters":{"retry_after":30}}', { status: 429 }));
    await deliverAlerts(store, telegram, 5_001, send).catch(() => undefined);
    assert.notEqual(sentAt(store, "second-sender:5042:0xw"), null, "the critical alert waited behind 30 stale warns");
  } finally { store.close(); }
});

test("G-2b: one permanently rejected message does not block delivery of every later alert", { skip: RUN ? false : 'AUDIT G-2: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  try {
    raiseAlert(store, nullLogger, "poison", "warn", {}, 1);
    raiseAlert(store, nullLogger, "registry-quarantine:p9:0xt", "critical", {}, 2);
    const send: typeof fetch = async (_u, init) => keyOf(init) === "poison"
      ? new Response('{"ok":false,"error_code":400,"description":"Bad Request"}', { status: 400 }) : ok();
    for (let t = 3; t < 10; t++) await deliverAlerts(store, telegram, t, send).catch(() => undefined);
    assert.notEqual(sentAt(store, "registry-quarantine:p9:0xt"), null, "a 400 on the oldest row starves every newer row forever");
  } finally { store.close(); }
});

test("G-4a: /healthz is not 200 for boot-only heartbeats that never reached a working pass (crash loop, L1)", { skip: RUN ? false : 'AUDIT G-4: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  const token = "audit-only-api-bearer-32-characters!";
  const server = apiServer(store, token);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    // crank.ts:45 writes keeper-crank at boot, before rpc.start()/lane.open(); a LeaseHeld crash loop
    // rewrites it every restart (backoff <= 30 s < the 120 s window). No observation pass ever completed.
    store.heartbeat("keeper-crank", 2); store.heartbeat("keeper-api", 1);
    const address = server.address(); assert.ok(address && typeof address === "object");
    const res = await fetch(`http://127.0.0.1:${address.port}/healthz`, { headers: { authorization: `Bearer ${token}` } });
    await res.body?.cancel();
    assert.equal(res.status, 503, "a crank that has never completed a pass reports healthy");
    // Round 2: also the common case, a crash loop AFTER a healthy run. The last observation pass is 10 min old,
    // so a fix that only checks "an observation row exists" is not enough; freshness of work must be checked.
    recordSnapshot(store, { portals: [], wallets: [], dailyBurnUsd: null }, Date.now() - 600_000);
    store.heartbeat("keeper-crank", 3); store.heartbeat("keeper-api", 1);
    const res2 = await fetch(`http://127.0.0.1:${address.port}/healthz`, { headers: { authorization: `Bearer ${token}` } });
    await res2.body?.cancel();
    assert.equal(res2.status, 503, "a crash-looping crank whose last observation pass is 10 min old reports healthy");
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); store.close(); }
});

test("G-4b: health fails when work progress is stale even though every heartbeat timer is fresh (wedged/stalled crank)", { skip: RUN ? false : 'AUDIT G-4: repro, un-skip in step 3' }, () => {
  const store = Store.open(":memory:");
  try {
    const now = 10_000_000;
    store.heartbeat("keeper-crank", 2, now); store.heartbeat("keeper-api", 1, now);
    const snap: RuntimeSnapshot = { portals: [], wallets: [], dailyBurnUsd: null };
    recordSnapshot(store, snap, now);                       // observe loop is local-only: fresh even with RPC down
    setRuntime(store, "p9:discovered-at", now - 600_000, now); // last P9 discovery pass 10 min ago
    assert.equal(status(store, ["keeper-crank", "keeper-api"], now).healthy, false,
      "a crank whose P9 pass has not completed for 10 min (RPC down / wedged loop) is healthy");
  } finally { store.close(); }
});

test("G-5: a lane halted by LeaseLost raises an alert (today: one log line, halted until restart, healthz 200)", { skip: RUN ? false : 'AUDIT G-5: repro, un-skip in step 3' }, async () => {
  const chain = new SimChain(), clock = new FakeClock();
  const A = new SimEndpoint("https://a.sim", chain);
  const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(A), urls: [{ url: A.url, canSend: true }], now: clock.now, sleep: clock.sleep });
  try {
    const lane = await rig.lane(0);
    // The lease lapses (dispatch loop backoff + RPC timeouts exceed the 60 s TTL); simulated by removing the row.
    rig.store.db.run("DELETE FROM wallet_leases");
    await lane.tick();
    assert.ok(lane.halted, "precondition: the lane halted");
    const hits = firing(rig.store).filter(a => a.key.toLowerCase().includes(lane.wallet.toLowerCase()));
    assert.ok(hits.length > 0, "a permanently halted lane raised no alert");
    assert.equal(hits[0]!.severity, "critical");
  } finally { rig.close(); }
});

test("G-6: dead heartbeat, gas insolvency and success-rate collapse alert as critical, not warn", { skip: RUN ? false : 'AUDIT G-6: repro, un-skip in step 3' }, () => {
  const store = Store.open(":memory:");
  try {
    const now = 10_000_000;
    store.heartbeat("keeper-crank", 2, now);
    recordSnapshot(store, { portals: [], dailyBurnUsd: 60,
      wallets: [{ address: "hub", role: "hub", balanceWei: "1", balanceUsd: 1, gasFloorWei: "0" }] }, now);
    evaluateAlerts(store, nullLogger, status(store, ["keeper-crank", "keeper-holder"], now), now);
    const sev = (k: string) => store.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=?", k)?.severity;
    assert.equal(sev("heartbeat:keeper-holder"), "critical", "a dead required process is only a warn");
    assert.equal(sev("hub-low:hub"), "critical", "hub below 2 days of burn (gas insolvency) is only a warn");
  } finally { store.close(); }
});

test("G-7: an alert that cannot be delivered for 5 min makes the keeper unhealthy (channel broken is not silent)", { skip: RUN ? false : 'AUDIT G-7: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  try {
    const t0 = 10_000_000;
    raiseAlert(store, nullLogger, "second-sender:5042:0xw", "critical", {}, t0);
    // Revoked bot token / bot removed from chat: Telegram 401/403 on every attempt. Only `loop-failed` is logged.
    const dead: typeof fetch = async () => new Response('{"ok":false,"error_code":403}', { status: 403 });
    for (let t = t0; t <= t0 + 300_000; t += 30_000) await deliverAlerts(store, telegram, t, dead).catch(() => undefined);
    const s = status(store, [], t0 + 300_001) as Record<string, unknown> & { healthy: boolean };
    assert.equal(s.healthy, false, "a critical alert undelivered for 5 min leaves health green");
  } finally { store.close(); }
});

test("G-8: a sending crank refuses to start without an alert channel", { skip: RUN ? false : 'AUDIT G-8: repro, un-skip in step 3' }, () => {
  // operations.json.example has no webhookFile; crank.ts:70 `const hook = webhook(ops)` may be undefined and
  // crank.ts:141 then skips delivery silently, even with KEEPER_SEND=1.
  const crank = src("../../src/processes/crank.ts");
  assert.ok(/cfg\.send\s*&&\s*!hook|!hook\s*&&\s*cfg\.send/.test(crank), "KEEPER_SEND=1 with no webhookFile starts with zero alert delivery");
});

test("G-9: a critical alert that re-fires after being resolved is delivered at once, not after the 15 min dedup", { skip: RUN ? false : 'AUDIT G-9: repro, un-skip in step 3' }, async () => {
  const store = Store.open(":memory:");
  try {
    const key = "second-sender:5042:0xw";
    let calls = 0;
    const send: typeof fetch = async () => { calls++; return ok(); };
    raiseAlert(store, nullLogger, key, "critical", { nonce: 1 }, 1_000);
    await deliverAlerts(store, telegram, 1_001, send);
    store.db.run("UPDATE alerts SET state='resolved' WHERE key=?", key); // operator resume (Lane.resume)
    raiseAlert(store, nullLogger, key, "critical", { nonce: 9 }, 120_000); // new foreign send 2 min later
    await deliverAlerts(store, telegram, 120_001, send);
    assert.equal(calls, 2, "the re-fired critical alert is withheld until 15 min after the previous send");
  } finally { store.close(); }
});
