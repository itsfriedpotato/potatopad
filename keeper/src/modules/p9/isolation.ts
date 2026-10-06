/**
 * Audit C-1 / C-2 / C-7 (step 3a): per-launch fault isolation for P9 planning.
 *
 * A launch whose plan throws (a keeper wallet named as its creator or current
 * payee, R-CR-7; one reverting read; a decode error) is ISOLATED: skipped by the
 * round robin and by its dirty mark until a retry time that backs off from 30 s to
 * 10 min, with an alert that names it. Every other launch keeps planning. The
 * next successful plan of that launch ends the isolation and resolves the alert,
 * so a launch recovers by itself once the cause is fixed (for R-CR-7: the Safe
 * changes the creator or payees). The RPC being unavailable is not a launch fault:
 * AllEndpointsFailed is rethrown, and the pass fails as a whole, as before.
 *
 * State is one keeper_runtime row per isolated launch, `p9:isolated:<token>`.
 */
import type { Store } from "../../core/store/index.ts";
import type { Logger } from "../../core/log/index.ts";
import { getRuntime, setRuntime } from "../../core/api/observations.ts";
import { alertText, raiseAlert, resolveAlert } from "../../core/alerts/index.ts";
import { AllEndpointsFailed, DeterministicRpcError } from "../../core/rpc/errors.ts";

export interface Isolation { reason: string; since: number; fails: number; retryAt: number }
export const ISOLATION_BACKOFF_MS = 30_000;
export const ISOLATION_MAX_MS = 600_000;
/** Plan errors in a row before a non-R-CR-7 fault alerts (one transient revert is not news). */
export const PLAN_ERROR_ALERT_AFTER = 3;

const key = (token: string) => `p9:isolated:${token.toLowerCase()}`;
export const rcr7AlertKey = (token: string) => `p9:r-cr-7:${token.toLowerCase()}`;
export const planErrorAlertKey = (token: string) => `p9:plan-error:${token.toLowerCase()}`;

/** The launch's isolation record while it must still be skipped at `now`, else undefined. */
export function isolatedUntil(store: Store, token: string, now = Date.now()): Isolation | undefined {
  const r = getRuntime<Isolation>(store, key(token));
  return r && r.retryAt > now ? r : undefined;
}

/**
 * Record one failed plan of `token`. Rethrows RPC unavailability (not a launch fault). Step 3b (D-3): a
 * deterministic answer (a data-less revert, invalid params) IS this launch's fault and is isolated like a
 * revert; only "method unsupported" stays global (the crank stops P9 with a critical alert for it).
 */
export function isolate(store: Store, log: Logger, token: string, error: unknown, now = Date.now()): Isolation {
  if (error instanceof AllEndpointsFailed && !(error instanceof DeterministicRpcError && error.kind !== "unsupported")) throw error;
  const prior = getRuntime<Isolation>(store, key(token));
  const fails = (prior?.fails ?? 0) + 1;
  const reason = alertText(error);
  const rec: Isolation = { reason, since: prior?.since ?? now, fails, retryAt: now + Math.min(ISOLATION_MAX_MS, ISOLATION_BACKOFF_MS * 2 ** Math.min(fails - 1, 10)) };
  setRuntime(store, key(token), rec, now);
  if (/R-CR-7/.test(reason))
    raiseAlert(store, log, rcr7AlertKey(token), "critical", { token: token.toLowerCase(), reason, fails, retryAt: rec.retryAt,
      note: "a keeper wallet is this launch's creator or current payee (R-CR-7): this launch alone is blocked and re-checked with backoff; every other launch keeps planning. It clears itself once the creator/payees no longer name a keeper wallet." }, now);
  else if (fails >= PLAN_ERROR_ALERT_AFTER)
    raiseAlert(store, log, planErrorAlertKey(token), "warn", { token: token.toLowerCase(), reason, fails, retryAt: rec.retryAt,
      note: "planning this launch keeps failing; it is retried with backoff and every other launch keeps planning" }, now);
  log.warn("p9 launch isolated", { token, reason, fails, retryAt: rec.retryAt });
  return rec;
}

/** A plan of `token` succeeded: end its isolation and resolve its alerts. */
export function recovered(store: Store, log: Logger, token: string, now = Date.now()): void {
  if (getRuntime<Isolation>(store, key(token)) === undefined) return;
  store.db.run("DELETE FROM keeper_runtime WHERE key=?", key(token));
  resolveAlert(store, rcr7AlertKey(token), now);
  resolveAlert(store, planErrorAlertKey(token), now);
  log.info("p9 launch isolation ended", { token });
}
