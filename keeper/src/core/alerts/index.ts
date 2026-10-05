/**
 * Alert RECORDING only (GK-2). An alert is a row in `alerts`, deduplicated by key:
 * a repeat bumps count and last_at. Delivery (webhook, dedup windows, resolve)
 * is GK-5's. Detection is durable even when delivery later fails, which is the
 * rule lifted from service/notifications.mjs.
 */
import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";

export type Severity = "info" | "warn" | "critical";

export function raiseAlert(
  store: Store,
  log: Logger,
  key: string,
  severity: Severity,
  payload: Record<string, unknown>,
  now = Date.now(),
): void {
  store.db.run(
    `INSERT INTO alerts (key, severity, state, first_at, last_at, count, payload) VALUES (?, ?, 'firing', ?, ?, 1, ?)
     ON CONFLICT (key) DO UPDATE SET severity = excluded.severity, state = 'firing', last_at = excluded.last_at,
       count = alerts.count + 1, payload = excluded.payload`,
    key, severity, now, now, JSON.stringify(payload),
  );
  log[severity === "critical" ? "error" : severity === "warn" ? "warn" : "info"]("alert", { key, severity, ...payload });
}

export function firing(store: Store, prefix = ""): { key: string; severity: string; count: number; payload: string }[] {
  return store.db.all("SELECT key, severity, count, payload FROM alerts WHERE state = 'firing' AND key LIKE ? ORDER BY key", `${prefix}%`);
}
