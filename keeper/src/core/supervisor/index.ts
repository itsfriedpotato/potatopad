import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";

/** Heartbeats are independent of slow RPC work; a failed database heartbeat is fatal. */
export function heartbeat(store: Store, name: string, onFailure: (error: unknown) => void, interval = 30_000) {
  const beat = () => store.heartbeat(name, process.pid);
  beat();
  const timer = setInterval(() => { try { beat(); } catch (error) { clearInterval(timer); onFailure(error); } }, interval);
  return () => clearInterval(timer);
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
