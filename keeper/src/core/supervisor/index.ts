import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";

/**
 * Heartbeats are independent of slow RPC work. F-3: a failed database write (a
 * transient lock held past busy_timeout) is retried on the next beat. It is fatal
 * only after `maxFailures` consecutive failures spanning at least `maxFailures`
 * beat periods (never less than 10 s each) with no successful write: each failed
 * write blocks for busy_timeout, and timers that were due during the block fire
 * back to back, so a count alone would turn one 5 s lock into three failures.
 * `info` is stored with each beat (the crank records its phase: "boot" until its
 * lanes are open, then "running").
 */
export function heartbeat(store: Store, name: string, onFailure: (error: unknown) => void, interval = 30_000, info: Record<string, unknown> = {}, maxFailures = 3) {
  const beat = () => store.heartbeat(name, process.pid, Date.now(), info);
  beat();
  let failures = 0, lastOk = Date.now();
  const timer = setInterval(() => {
    try { beat(); failures = 0; lastOk = Date.now(); } catch (error) {
      if (++failures < maxFailures || Date.now() - lastOk < maxFailures * Math.max(interval, 10_000)) return;
      clearInterval(timer);
      onFailure(error);
    }
  }, interval);
  return () => clearInterval(timer);
}

/**
 * B-3 / L5: idempotent shutdown signals. The first SIGTERM or SIGINT starts the
 * drain; any later one is ignored (it used to hit Node's default handler and kill
 * the process before its leases were released).
 */
export function onShutdownSignals(start: () => void, log?: Logger): void {
  let draining = false;
  const handler = (signal: NodeJS.Signals) => {
    if (draining) { log?.warn("shutdown already in progress; signal ignored", { signal }); return; }
    draining = true;
    start();
  };
  process.on("SIGTERM", handler);
  process.on("SIGINT", handler);
}

/** One invocation at a time, interruptible backoff, no 24-hour self-exit. */
export async function loop(name: string, work: () => Promise<void>, interval: number, signal: AbortSignal, log: Logger) {
  let failures = 0;
  while (!signal.aborted) {
    try { await work(); failures = 0; } catch (error) { failures++; log.error("loop-failed", { process: name, error }); }
    if (signal.aborted) break;
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, Math.min(60_000, interval * 2 ** Math.min(failures, 6)));
      signal.addEventListener("abort", done, { once: true });
    });
  }
}
