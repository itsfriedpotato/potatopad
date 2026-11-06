/**
 * Run B13 item 6 (Andrew's round-6 finding): a second crank refused the wallet leases must not mark the live crank
 * unhealthy, and must not page on every redeploy. Before this, the new container's crank wrote its boot heartbeat
 * (over the live crank's "running" one: `heartbeat:keeper-crank:never-reached-run-loop`, critical, delay 0) and a
 * `crank:starts` entry, then crashed on LeaseHeld at lane.open and restarted with backoff until the old crank's
 * leases were released: `crank-restarting` after three starts, `keeper-unhealthy` a minute later, a page per deploy.
 *
 * Now a sending process waits here, BEFORE it writes anything the health check reads, while any of its wallets'
 * leases is held by a live owner (`WalletLease.heldByOther`: acquire's own rule, so a lease of a generation the
 * supervisor attested dead, or one whose heartbeat lapsed, does not hold it). A redeploy overlap ends within the
 * drain window or the lease TTL and is logged only. A duplicate that outlasts `graceMs` (two lease TTLs) is alerted
 * once as `crank-duplicate` / `holder-duplicate` (warn, a condition re-sent on the usual backoff while it holds,
 * resolved when the leases are free): two services on one store, which the operator must stop. The live process's
 * heartbeat, starts and progress markers are never touched by the waiting one. A shutdown signal while waiting ends
 * the wait (`aborted`), so the process exits without ever having written a heartbeat.
 *
 * A real second sender (another store, another host) is not seen here: it is caught on chain as before, by the
 * nonce it consumes (`second-sender:<chain>:<wallet>`, critical, the lane halted).
 */
import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import { raiseAlert, resolveAlert } from "../alerts/index.ts";
import { getRuntime, setRuntime } from "../api/observations.ts";
import { WalletLease } from "./lease.ts";

export interface LeaseWaitOptions {
  /** `crank` or `holder`: names the alert and the runtime marker. */
  process: "crank" | "holder";
  chainId: number;
  wallets: readonly string[];
  ttlMs: number;
  signal: AbortSignal;
  /** How long a wait may last before it is alerted as a duplicate process (default: two lease TTLs). */
  graceMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}
export interface LeaseWaitResult { waitedMs: number; aborted: boolean; polls: number }
export const duplicateAlertKey = (process: "crank" | "holder") => `${process}-duplicate`;
export const leaseWaitKey = (process: "crank" | "holder") => `${process}:waiting-for-leases`;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Wait until none of `wallets` is leased by another live process (or the signal aborts). */
export async function awaitLeasesFree(store: Store, log: Logger, o: LeaseWaitOptions): Promise<LeaseWaitResult> {
  const now = o.now ?? Date.now, sleep = o.sleep ?? defaultSleep, graceMs = o.graceMs ?? 2 * o.ttlMs, pollMs = o.pollMs ?? 1_000;
  const key = leaseWaitKey(o.process), alertKey = duplicateAlertKey(o.process);
  const leases = o.wallets.map((w) => new WalletLease(store, o.chainId, w, { ttlMs: o.ttlMs, now }));
  const since = now();
  let polls = 0, logged = false;
  for (;;) {
    const held = leases.flatMap((l) => { const h = l.heldByOther(); return h ? [{ wallet: l.wallet, ...h }] : []; });
    const at = now();
    if (held.length === 0) {
      // Free (now, or at once): the marker and the alert of any earlier wait end here.
      store.db.run("DELETE FROM keeper_runtime WHERE key=?", key);
      resolveAlert(store, alertKey, at);
      if (polls > 0) log.info("wallet leases free; starting", { process: o.process, waitedMs: at - since, polls });
      return { waitedMs: at - since, aborted: false, polls };
    }
    if (o.signal.aborted) return { waitedMs: at - since, aborted: true, polls };
    polls++;
    if (!logged) {
      logged = true;
      log.warn("wallet lease(s) held by another live process; waiting before start (a redeploy overlap releases them within the lease TTL)",
        { process: o.process, wallets: held.map((h) => h.wallet), holders: held.map((h) => `${h.owner} (pid ${h.pid} on ${h.host}, heartbeat ${h.heartbeatAgeMs} ms ago)`) });
    }
    const marker = getRuntime<{ since: number }>(store, key);
    setRuntime(store, key, { since: marker?.since ?? since, wallets: held.map((h) => h.wallet), polls, at }, at);
    if (at - since >= graceMs && !store.db.get("SELECT 1 FROM alerts WHERE key=? AND state='firing'", alertKey))
      raiseAlert(store, log, alertKey, "warn", { waitingMs: at - since, wallets: held.map((h) => h.wallet),
        holders: held.map((h) => ({ wallet: h.wallet, owner: h.owner, pid: h.pid, host: h.host, heartbeatAgeMs: h.heartbeatAgeMs })),
        note: `a second ${o.process} process is waiting for wallet leases another live ${o.process} holds, longer than a redeploy overlap: two services on one store? Stop the one that should not run; the waiting one starts by itself once the leases are free` }, at);
    await sleep(pollMs, o.signal);
  }
}
