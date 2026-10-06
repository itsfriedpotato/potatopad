import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import type { KeeperStatus } from "../api/status.ts";
import { raiseAlert } from "./index.ts";

/** Persist the start of a condition; downtime does not reset a sustained-threshold clock. */
function condition(store: Store, log: Logger, key: string, active: boolean, delay: number, payload: Record<string, unknown>, now: number) {
  const timer = `condition:${key}`;
  if (!active) {
    store.db.run("DELETE FROM alerts WHERE key=?", timer);
    store.db.run("UPDATE alerts SET state='resolved' WHERE key=?", key);
    return;
  }
  store.db.run("INSERT INTO alerts(key,severity,state,first_at,last_at,payload) VALUES(?,'info','resolved',?,?,'{}') ON CONFLICT(key) DO NOTHING", timer, now, now);
  const first = store.db.get<{ first_at: number }>("SELECT first_at FROM alerts WHERE key=?", timer)!.first_at;
  if (now - first >= delay) raiseAlert(store, log, key, "warn", payload, now);
}

export function evaluateAlerts(store: Store, log: Logger, s: KeeperStatus, now = Date.now()) {
  const check = (key: string, active: boolean, delay = 0, payload: Record<string, unknown> = {}) => condition(store, log, key, active, delay, payload, now);
  for (const h of s.heartbeat) check(`heartbeat:${h.process}`, !h.healthy, 0, { at: h.at });
  check("observations-stale", s.observationsStale);
  check("send-success", s.successRate10m !== null && s.successRate10m < .5, 0, { rate: s.successRate10m, samples: s.resolved10m });
  const targets = s.portals.reduce((n, p) => n + p.targets, 0);
  check("send-idle", targets > 0 && (s.lastSuccessfulSendAt === null || now - s.lastSuccessfulSendAt > 900_000), s.lastSuccessfulSendAt === null ? 900_000 : 0, { targets });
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
  for (const w of s.wallets) if (w.balanceUsd !== null) {
    check(`wallet-low:${w.address}`, w.balanceUsd < 5, 0, { balanceUsd: w.balanceUsd });
    if (w.role === "hub" && s.dailyBurnUsd !== null) check(`hub-low:${w.address}`, w.balanceUsd < 2 * s.dailyBurnUsd, 0, { balanceUsd: w.balanceUsd, dailyBurnUsd: s.dailyBurnUsd });
  }
}

export interface Webhook { url: string; kind: "discord" | "telegram"; chatId?: string }
/** Delivery failures leave sent_at untouched. No token/URL/remote response is logged. */
export async function deliverAlerts(store: Store, hook: Webhook, now = Date.now(), send: typeof fetch = fetch, dedupMs = 900_000) {
  const parsed = new URL(hook.url);
  if (parsed.protocol !== "https:") throw new Error("alert webhook requires HTTPS");
  if (hook.kind === "telegram" && !hook.chatId) throw new Error("Telegram chat id required");
  const rows = store.db.all<{ key: string; severity: string; payload: string }>(
    "SELECT key,severity,payload FROM alerts WHERE state='firing' AND (sent_at IS NULL OR sent_at<=?) ORDER BY first_at LIMIT 25", now - dedupMs);
  for (const row of rows) {
    const message = JSON.stringify({ service: "Argus Keeper", alert: row.key, severity: row.severity, data: JSON.parse(row.payload) }).slice(0, 1900);
    const body = hook.kind === "discord" ? { content: message, allowed_mentions: { parse: [] } } : { chat_id: hook.chatId, text: message };
    const response = await send(hook.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!response.ok) throw new Error(`alert delivery HTTP ${response.status}`);
    if (hook.kind === "telegram" && (await response.json() as { ok?: boolean }).ok !== true) throw new Error("Telegram refused alert");
    if (hook.kind === "discord") await response.body?.cancel();
    store.db.run("UPDATE alerts SET sent_at=? WHERE key=? AND state='firing'", now, row.key);
  }
  return rows.length;
}
