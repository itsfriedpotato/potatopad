/** Run B13 item 10: the api process's alert watchdog (kept apart from engine.ts, which status.ts imports). */
import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import { status } from "../api/status.ts";
import { alertPassStale, claimDelivery, deliverAlerts, evaluateAlerts, releaseDelivery } from "./engine.ts";
import type { Webhook } from "./engine.ts";

/**
 * The api process's watchdog pass: while the crank's alert pass is stale, evaluate the alerts from the store (the
 * heartbeat and progress conditions need no RPC) and deliver what is due, under the delivery claim. Returns what it
 * did; `skipped` names why it did nothing (the crank is delivering, or holds the claim).
 */
export async function watchdogAlerts(store: Store, log: Logger, hook: Webhook, required: string[], now = Date.now(), send: typeof fetch = fetch): Promise<{ delivered: number; skipped?: string }> {
  if (!alertPassStale(store, now)) return { delivered: 0, skipped: "the crank's alert pass is fresh" };
  if (!claimDelivery(store, "keeper-api", now)) return { delivered: 0, skipped: "the crank holds the delivery claim" };
  try {
    evaluateAlerts(store, log, status(store, required, now), now);
    const delivered = await deliverAlerts(store, hook, now, send);
    if (delivered) log.warn("alerts delivered by the api watchdog: the crank's alert pass is stale", { delivered });
    return { delivered };
  } finally { releaseDelivery(store, "keeper-api"); }
}
