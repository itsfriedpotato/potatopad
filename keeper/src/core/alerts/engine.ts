import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import { nullLogger, scrub } from "../log/index.ts";
import type { KeeperStatus } from "../api/status.ts";
import { getRuntime, setRuntime } from "../api/observations.ts";
import { raiseAlert, resolveAlert } from "./index.ts";
import type { Severity } from "./index.ts";

/** Persist the start of a condition; downtime does not reset a sustained-threshold clock. */
function condition(store: Store, log: Logger, key: string, active: boolean, delay: number, payload: Record<string, unknown>, now: number, severity: Severity = "warn") {
  const timer = `condition:${key}`;
  if (!active) {
    store.db.run("DELETE FROM alerts WHERE key=?", timer);
    resolveAlert(store, key, now);
    return;
  }
  store.db.run("INSERT INTO alerts(key,severity,state,first_at,last_at,payload) VALUES(?,'info','resolved',?,?,'{}') ON CONFLICT(key) DO NOTHING", timer, now, now);
  const first = store.db.get<{ first_at: number }>("SELECT first_at FROM alerts WHERE key=?", timer)!.first_at;
  if (now - first >= delay) raiseAlert(store, log, key, severity, payload, now);
}

export function evaluateAlerts(store: Store, log: Logger, s: KeeperStatus, now = Date.now()) {
  const check = (key: string, active: boolean, delay = 0, payload: Record<string, unknown> = {}, severity: Severity = "warn") => condition(store, log, key, active, delay, payload, now, severity);
  // G-6: a dead required process is critical: nothing it does (sends, alerts, the API) happens.
  for (const h of s.heartbeat) check(`heartbeat:${h.process}`, !h.healthy, 0, { at: h.at, ...(h.phase ? { phase: h.phase } : {}) }, "critical");
  // G-4: the keeper is not doing its work although its processes are alive.
  check("keeper-unhealthy", !s.healthy && s.heartbeat.every(h => h.healthy), 60_000, { reasons: s.unhealthy }, "critical");
  check("observations-stale", s.observationsStale);
  check("send-success", s.successRate10m !== null && s.successRate10m < .5, 0, { rate: s.successRate10m, samples: s.resolved10m });
  const targets = s.portals.reduce((n, p) => n + p.targets, 0);
  check("send-idle", targets > 0 && (s.lastSuccessfulSendAt === null || now - s.lastSuccessfulSendAt > 900_000), s.lastSuccessfulSendAt === null ? 900_000 : 0, { targets });
  // Day-one D1 item 8: gas price above the ceiling is surfaced after a bounded time, regardless of send
  // activity (the crank samples eth_gasPrice every observe pass). This no longer waits on send-idle's 15 min.
  if (s.gasPriceWei !== null && s.gasPriceWei !== undefined && s.gasCeilingWei !== null && s.gasCeilingWei !== undefined)
    check("gas-over-ceiling", BigInt(s.gasPriceWei) > BigInt(s.gasCeilingWei), GAS_OVER_CEILING_MS, { gasPriceWei: s.gasPriceWei, gasCeilingWei: s.gasCeilingWei });
  // Stale snapshots cannot clear balance/backlog alerts using old observations.
  if (s.observationsStale) return;
  for (const p of s.portals) {
    check(`targets-stale:${p.portal}`,p.targetsKnown===false);
    check(`census-stale:${p.portal}`, p.censusAt === null || now - p.censusAt > 1_800_000);
    check(`tail-stale:${p.portal}`, p.tailAt === null || now - p.tailAt > 300_000);
    check(`registry-gap:${p.portal}`, p.registryExpected !== null && p.registrySeen < p.registryExpected, 300_000, { seen: p.registrySeen, expected: p.registryExpected });
    const values = [p.collectable, p.unallocatedQuote, p.unallocatedToken, p.creatorCredit];
    if (values.every(v => v !== null)) check(`backlog:${p.portal}`, values.reduce<number>((n, v) => n + v!, 0) > 2000, 3_600_000);
    else store.db.run("DELETE FROM alerts WHERE key=?", `condition:backlog:${p.portal}`);
    if (p.holderReserve !== null) check(`holder-reserve:${p.portal}`, p.holderReserve > 8000);
    for (const launch of p.largeLaunches) check(`single-launch:${p.portal}:${launch.token}`, launch.valueUsd > 2000 && now - launch.waitingSince > 3_600_000);
    const active = new Set(p.largeLaunches.map(l => `single-launch:${p.portal}:${l.token}`));
    for (const prior of store.db.all<{key:string}>("SELECT key FROM alerts WHERE key LIKE ? AND state='firing'", `single-launch:${p.portal}:%`)) {
      if (!active.has(prior.key)) check(prior.key, false);
    }
    check(`old-target:${p.portal}`, p.oldestLargeTargetAt !== null && now - p.oldestLargeTargetAt > 3_600_000);
  }
  for (const w of s.wallets) {
    // Day-one D1 item 5: wallet-low fires when a lane wallet cannot afford one send at the current gas
    // ceiling (maxGas × maxGasPriceWei, in native wei), not a fixed $5. Compared in wei so it is chain- and
    // price-agnostic. When the keeper is not sending (oneSendWei null) there is no send to afford, so no alert.
    if (w.balanceWei !== null && s.oneSendWei !== null)
      check(`wallet-low:${w.address}`, BigInt(w.balanceWei) < BigInt(s.oneSendWei), 0, { balanceWei: w.balanceWei, oneSendWei: s.oneSendWei });
    // AF-23 (R2 J5): a lane sends only with balance >= its floor + one send (GasPlanner), so a wallet funded between
    // one send and floor + one send is refused every send while wallet-low stays quiet. Warned in that band and
    // repeated like wallet-low (a condition: 15 min, 1 h, 4 h, then daily while it holds).
    if (w.balanceWei !== null && s.oneSendWei !== null) {
      const balance = BigInt(w.balanceWei), oneSend = BigInt(s.oneSendWei), floor = BigInt(w.floorWei ?? w.gasFloorWei);
      check(`wallet-underfunded:${w.address}`, balance >= oneSend && balance < floor + oneSend, 0,
        { balanceWei: w.balanceWei, oneSendWei: s.oneSendWei, floorWei: floor.toString(), neededWei: (floor + oneSend).toString(), note: "above one send but under floor + one send: every send from this lane is refused (underfunded)" });
    }
    // G-6: a hub below two days of burn is gas insolvency for every wallet it funds.
    if (w.role === "hub" && w.balanceUsd !== null && s.dailyBurnUsd !== null) check(`hub-low:${w.address}`, w.balanceUsd < 2 * s.dailyBurnUsd, 0, { balanceUsd: w.balanceUsd, dailyBurnUsd: s.dailyBurnUsd }, "critical");
  }
}

export interface Webhook { url: string; kind: "discord" | "telegram"; chatId?: string }

/** The POST body for a channel: Discord content, or a Telegram {chat_id, text}. No mentions on Discord. */
function channelBody(hook: Webhook, message: string): Record<string, unknown> {
  return hook.kind === "discord" ? { content: message, allowed_mentions: { parse: [] } } : { chat_id: hook.chatId, text: message };
}

/**
 * Day-one D1 item 7: send one message to a channel directly, without the alert store. Used where no store
 * exists yet (bootstrap mode) so a silent stop is still loud on Telegram. Throws on any non-OK response; the
 * caller logs that (the URL/token is never included). Alerts go to Telegram (or Discord) as configured.
 */
export async function notifyDirect(hook: Webhook, message: string, send: typeof fetch = fetch): Promise<void> {
  if (new URL(hook.url).protocol !== "https:") throw new Error("alert webhook requires HTTPS");
  if (hook.kind === "telegram" && !hook.chatId) throw new Error("Telegram chat id required");
  // AF-115 (e) (R3, round-2 L-3): the body is scrubbed of every registered secret (an RPC URL in an error), as the log line is.
  const response = await send(hook.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(channelBody(hook, scrub(message).slice(0, 1900))), signal: AbortSignal.timeout(10_000), redirect: "error" });
  const ok = response.ok && (hook.kind !== "telegram" || (await response.json().catch(() => ({})) as { ok?: boolean }).ok === true);
  await response.body?.cancel().catch(() => undefined);
  if (!ok) throw new Error(`alert delivery HTTP ${response.status}`);
}

/**
 * Delivery state (G-7): when the channel last worked, and since when it has been failing. AF-115 (b) (R3):
 * `refusedKeys`, the distinct alerts the channel refused since its last delivery, across passes.
 */
export interface DeliveryState { okAt?: number; failingSince?: number | undefined; retryAt?: number | undefined; lastError?: string; refusedKeys?: string[] }
/** AF-115 (b): this many distinct alerts refused with no delivery between them is the channel failing, not the messages. */
export const REFUSED_CHANNEL_KEYS = 2;
export const DELIVERY_KEY = "alerts:delivery";
/**
 * Run B13 item 10 (Andrew's round-6 finding: a wedged crank pages nobody). The crank's alert pass stamps this marker
 * (`alerts:evaluated-at`) each time it runs; the api process delivers in its place once the marker is older than
 * ALERT_PASS_STALE_MS (the crank is dead, or alive but frozen: its loops hung, its heartbeat timer still beating).
 * Delivery is claimed (`alerts:deliverer`, a short lease in keeper_runtime taken in one BEGIN IMMEDIATE) so the two
 * processes never deliver at once: the crank claims every pass and keeps the claim; the api claims only while the
 * marker is stale and releases its claim after each pass, so a recovered crank delivers again at once and nothing
 * is sent twice (a row is marked sent inside the one pass that sent it).
 */
export const ALERT_PASS_KEY = "alerts:evaluated-at";
export const ALERT_PASS_STALE_MS = 120_000;
export const DELIVERER_KEY = "alerts:deliverer";
export const DELIVERER_TTL_MS = 90_000;
export function markAlertPass(store: Store, now = Date.now()): void { setRuntime(store, ALERT_PASS_KEY, now, now); }
/** Is the crank's alert pass stale (never ran, or older than ALERT_PASS_STALE_MS)? */
export function alertPassStale(store: Store, now = Date.now()): boolean {
  const at = getRuntime<number>(store, ALERT_PASS_KEY);
  return typeof at !== "number" || at > now || now - at > ALERT_PASS_STALE_MS;
}
/** Take (or renew) the delivery claim for `owner`; false while another owner's claim is younger than its TTL. */
export function claimDelivery(store: Store, owner: string, now = Date.now(), ttlMs = DELIVERER_TTL_MS): boolean {
  return store.tx((db) => {
    const row = db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", DELIVERER_KEY);
    const cur = row ? (JSON.parse(row.value) as { owner: string; at: number }) : undefined;
    if (cur && cur.owner !== owner && cur.at <= now && now - cur.at <= ttlMs) return false;
    db.run("INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at", DELIVERER_KEY, JSON.stringify({ owner, at: now }), now);
    return true;
  });
}
/** Give the claim up (the api after each of its passes), so the crank's next pass takes it without waiting out the TTL. */
export function releaseDelivery(store: Store, owner: string): void {
  const row = store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", DELIVERER_KEY);
  if (row && (JSON.parse(row.value) as { owner: string }).owner === owner) store.db.run("DELETE FROM keeper_runtime WHERE key=?", DELIVERER_KEY);
}
/** G-7: a channel failing this long makes the keeper unhealthy (api/status.ts). */
export const DELIVERY_FAILING_MS = 300_000;
/** Day-one D1 item 8: gas price above the ceiling for this long alerts, well before send-idle's 15 min. */
export const GAS_OVER_CEILING_MS = 300_000;
/** A row a channel refuses this many times (a message it will never take) is parked, with its own critical alert. */
export const POISON_FAILS = 5;
const RANK: Record<string, number> = { info: 0, warn: 1, critical: 2 };
/** DR-K-13: P9 on the eth_call fallback (degraded mode, never normal operation). */
export const DEGRADED_SIMULATE_ALERT = "rpc:simulate-fallback";
/** R2-K-6 (M, 2026-10-13, decision 2): a degraded mode pages at its first use, then hourly while its use continues. */
export const DEGRADED_REPEAT_MS = 3_600_000;
const DEGRADED: ReadonlySet<string> = new Set([DEGRADED_SIMULATE_ALERT]);

/**
 * G-1: when a firing row is due again. Never sent, or escalated: now. An event:
 * once per dedup window while it keeps being raised (it resolves at delivery).
 * A condition: 15 min, 1 h, 4 h, then daily, while it fires.
 * R2-K-6: a degraded mode (DEGRADED) is paged at its first use (never sent: now), then every DEGRADED_REPEAT_MS (hourly)
 * as long as it was used again since the last page (`payload.lastUsedAt`); every use refreshes the row, none pages early.
 */
export function due(r: { key?: string; kind: string; sends: number; sent_at: number | null; severity: string; sent_severity: string | null; payload?: string }, now: number, dedupMs: number): boolean {
  if (r.sent_at === null) return true;
  if ((RANK[r.severity] ?? 0) > (RANK[r.sent_severity ?? r.severity] ?? 0)) return true;
  if (r.kind === "event") return now - r.sent_at >= dedupMs;
  if (r.key !== undefined && DEGRADED.has(r.key)) {
    let used: unknown;
    try { used = (JSON.parse(r.payload ?? "{}") as { lastUsedAt?: unknown }).lastUsedAt; } catch { used = undefined; }
    return now - r.sent_at >= DEGRADED_REPEAT_MS && (typeof used !== "number" || used > r.sent_at);
  }
  return now - r.sent_at >= dedupMs * [1, 4, 16, 96][Math.min(Math.max(r.sends, 1), 4) - 1]!;
}

/**
 * Deliver what is due: critical first, then never-sent, then oldest (G-2). A 429
 * stops the batch and honours retry_after; a broken channel (network, 401/403/404,
 * 5xx) stops it and is recorded for /healthz (G-7); a message the channel refuses
 * (400, Telegram ok=false) counts against that row only and the batch goes on, and
 * a row refused POISON_FAILS times is parked with a critical alert (G-2b). Errors
 * are thrown at the end, after every deliverable row was delivered, so the loop
 * still logs them. No token, URL or remote response is logged.
 */
export async function deliverAlerts(store: Store, hook: Webhook, now = Date.now(), send: typeof fetch = fetch, dedupMs = 900_000) {
  const parsed = new URL(hook.url);
  if (parsed.protocol !== "https:") throw new Error("alert webhook requires HTTPS");
  if (hook.kind === "telegram" && !hook.chatId) throw new Error("Telegram chat id required");
  const state = getRuntime<DeliveryState>(store, DELIVERY_KEY) ?? {};
  if (state.retryAt !== undefined && now < state.retryAt) return 0;
  const rows = store.db.all<{ key: string; severity: string; payload: string; kind: string; sends: number; sent_at: number | null; sent_severity: string | null; fails: number; first_at: number; count: number }>(
    "SELECT key,severity,payload,kind,sends,sent_at,sent_severity,fails,first_at,count FROM alerts WHERE state='firing' AND parked_at IS NULL")
    .filter(r => due(r, now, dedupMs))
    .sort((a, b) => (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0) || Number(a.sent_at !== null) - Number(b.sent_at !== null) || a.first_at - b.first_at || (a.key < b.key ? -1 : 1))
    .slice(0, 25);
  const errors: string[] = [];
  const channelFailed = (why: string, retryAt?: number) => {
    errors.push(why);
    setRuntime(store, DELIVERY_KEY, { ...state, failingSince: state.failingSince ?? now, lastError: why, ...(retryAt !== undefined ? { retryAt } : {}) } satisfies DeliveryState, now);
  };
  let delivered = 0;
  const refusedKeys = new Set(state.refusedKeys ?? []);
  for (const row of rows) {
    // AF-115 (e) (R3, round-2 L-3): scrubbed like the log line, so a payload quoting a registered RPC URL never leaves.
    const message = scrub(JSON.stringify({ service: "Argus Keeper", alert: row.key, severity: row.severity, ...(row.count > 1 ? { count: row.count } : {}), data: JSON.parse(row.payload) })).slice(0, 1900);
    const body = channelBody(hook, message);
    let response: Response;
    try {
      response = await send(hook.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), redirect: "error" });
    } catch {
      channelFailed("alert delivery failed: network or timeout");
      break;
    }
    if (response.status === 429) {
      const text = await response.text().catch(() => "");
      let after = Number(response.headers.get("retry-after") ?? NaN);
      try { const j = JSON.parse(text) as { retry_after?: unknown; parameters?: { retry_after?: unknown } }; after = Number(j.parameters?.retry_after ?? j.retry_after ?? after); } catch { /* no body */ }
      channelFailed("alert delivery HTTP 429", Number.isFinite(after) && after > 0 ? now + Math.min(after, 3_600) * 1_000 : undefined);
      break;
    }
    if ([401, 403, 404].includes(response.status) || response.status >= 500) {
      await response.body?.cancel();
      channelFailed(`alert delivery HTTP ${response.status}`);
      break;
    }
    let refused: string | undefined;
    if (!response.ok) refused = `alert delivery HTTP ${response.status}`;
    else if (hook.kind === "telegram" && (await response.json().catch(() => ({})) as { ok?: boolean }).ok !== true) refused = "Telegram refused alert";
    if (hook.kind === "discord" || refused) await response.body?.cancel().catch(() => undefined);
    if (refused) {
      errors.push(refused);
      refusedKeys.add(row.key);
      const fails = row.fails + 1;
      store.db.run("UPDATE alerts SET fails=?, parked_at=? WHERE key=? AND state='firing'", fails, fails >= POISON_FAILS ? now : null, row.key);
      // Review round 1 (M4): a parked undeliverable-alert alert never spawns another one.
      if (fails >= POISON_FAILS && !row.key.startsWith("alert-undeliverable:"))
        raiseAlert(store, nullLogger, `alert-undeliverable:${row.key}`, "critical",
          { key: row.key, attempts: fails, note: "the alert channel refused this message every time; it is parked and no longer delivered" }, now);
      continue;
    }
    store.db.run(`UPDATE alerts SET sent_at=?, sends=sends+1, sent_severity=severity, fails=0,
      state=CASE WHEN kind='event' THEN 'resolved' ELSE state END, resolved_at=CASE WHEN kind='event' THEN ? ELSE resolved_at END
      WHERE key=? AND state='firing'`, now, now, row.key);
    delivered++;
    setRuntime(store, DELIVERY_KEY, { okAt: now } satisfies DeliveryState, now);
    state.failingSince = undefined; state.retryAt = undefined;
    refusedKeys.clear();
  }
  // Review round 1 (M4): when the channel refuses every message it is given (a wrong chat id answers 400 to all of
  // them), that is the channel failing, not each message: /healthz must see it (G-7). One message refused alone is
  // that message (parked after POISON_FAILS); two or more distinct ones, and nothing delivered, is the channel.
  // AF-115 (b) (R3): counted across passes since the last delivery, so a dead channel whose alerts arrive one at a
  // time (each pass refuses one, then parks it) also turns /healthz unhealthy.
  const before = state.refusedKeys ?? [];
  if (refusedKeys.size !== before.length || [...refusedKeys].some(k => !before.includes(k))) {
    const current = getRuntime<DeliveryState>(store, DELIVERY_KEY) ?? {};
    const failing = refusedKeys.size >= REFUSED_CHANNEL_KEYS;
    setRuntime(store, DELIVERY_KEY, {
      ...current, refusedKeys: [...refusedKeys].slice(-16),
      ...(failing && !current.failingSince ? { failingSince: now, lastError: "every message refused" } : {}),
    } satisfies DeliveryState, now);
  }
  if (errors.length) throw new Error([...new Set(errors)].join("; "));
  return delivered;
}
