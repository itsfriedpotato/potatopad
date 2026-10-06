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

/** Alert payload text from an error: never a remote body verbatim. Any `HTTP nnn: …` response
 * excerpt is withheld, non-printable and markup/quote characters are dropped, and the result is
 * capped at `max` characters. */
export function alertText(error: unknown, max = 240): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const text = raw.replace(/(HTTP \d{3}): [\s\S]*$/, "$1: [remote body withheld]")
    .replace(/[^\x20-\x7e]/g, " ").replace(/[<>"'`\\]/g, "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function firing(store: Store, prefix = ""): { key: string; severity: string; count: number; payload: string }[] {
  return store.db.all("SELECT key, severity, count, payload FROM alerts WHERE state = 'firing' AND key LIKE ? ORDER BY key", `${prefix}%`);
}
