/**
 * Alert RECORDING only (GK-2). An alert is a row in `alerts`, deduplicated by key:
 * a repeat bumps count and last_at. Delivery (webhook, dedup windows, resolve)
 * is GK-5's. Detection is durable even when delivery later fails, which is the
 * rule lifted from service/notifications.mjs.
 */
import type { Store } from "../store/index.ts";
import { redactFields, safeUrl } from "../log/index.ts";
import type { Logger } from "../log/index.ts";

export type Severity = "info" | "warn" | "critical";

/**
 * G-1 (alert lifecycle). An EVENT is announced once and then resolves itself at
 * delivery; raising it again later is a new announcement (coalesced at the dedup
 * window). A CONDITION fires until its owner resolves it and is re-sent on a
 * backoff (engine.ts). These keys name one-off occurrences that nothing resolves.
 */
export const EVENT_PREFIXES: readonly string[] = ["p9:identity:", "silent-noop:", "reverted:", "holders:", "oldest-target", "lease-lapsed:", "p9-receipt:", "alert-undeliverable:"];
export const isEventKey = (key: string) => EVENT_PREFIXES.some((p) => key.startsWith(p));

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const withoutUrls = (v: unknown): unknown =>
  typeof v === "string" ? v.replace(URL_IN_TEXT, (u) => safeUrl(u))
    : Array.isArray(v) ? v.map(withoutUrls)
    : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutUrls(x)]))
    : v;

/**
 * Run B7 (B6 found-not-fixed #3): an alert payload as it may be STORED, not only logged or sent. The logger's rules
 * (Secret values, secret-named fields such as privateKey / apiKey / authorization, every registered secret value:
 * RPC URLs, their keys and path segments, the webhook token), and every URL reduced to scheme and host (`safeUrl`),
 * registered or not, since vendors put keys in the path and query.
 */
export function alertPayloadJson(payload: Record<string, unknown>): string {
  return JSON.stringify(withoutUrls(redactFields(payload)));
}

export function raiseAlert(
  store: Store,
  log: Logger,
  key: string,
  severity: Severity,
  payload: Record<string, unknown>,
  now = Date.now(),
  o: { event?: boolean } = {},
): void {
  const kind = o.event === true || isEventKey(key) ? "event" : "condition";
  const stored = alertPayloadJson(payload);
  // A row that was resolved and fires again starts a new episode (G-9): a condition is announced at
  // once (sent_at cleared); an event keeps its last sent_at, so a recurring event is coalesced.
  store.db.run(
    `INSERT INTO alerts (key, severity, state, first_at, last_at, count, payload, kind) VALUES (?, ?, 'firing', ?, ?, 1, ?, ?)
     ON CONFLICT (key) DO UPDATE SET severity = excluded.severity, kind = excluded.kind,
       sends = CASE WHEN alerts.state = 'resolved' THEN 0 ELSE alerts.sends END,
       sent_at = CASE WHEN alerts.state = 'resolved' AND excluded.kind = 'condition' THEN NULL ELSE alerts.sent_at END,
       first_at = CASE WHEN alerts.state = 'resolved' THEN excluded.first_at ELSE alerts.first_at END,
       fails = CASE WHEN alerts.state = 'resolved' THEN 0 ELSE alerts.fails END,
       parked_at = CASE WHEN alerts.state = 'resolved' THEN NULL ELSE alerts.parked_at END,
       state = 'firing', resolved_at = NULL, last_at = excluded.last_at, count = alerts.count + 1, payload = excluded.payload`,
    key, severity, now, now, stored, kind,
  );
  log[severity === "critical" ? "error" : severity === "warn" ? "warn" : "info"]("alert", { key, severity, ...JSON.parse(stored) });
}

/** End a firing condition. Its next raise is a new episode, announced at once. */
export function resolveAlert(store: Store, key: string, now = Date.now()): void {
  store.db.run("UPDATE alerts SET state = 'resolved', resolved_at = ? WHERE key = ? AND state = 'firing'", now, key);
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
