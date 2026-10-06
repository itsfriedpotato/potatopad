import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import { heartbeat, loop } from "./index.ts";
export interface CrankJobs {
    tail(): Promise<void>;
    full(): Promise<void>;
    dispatch(): Promise<void>;
    observe(): Promise<void>;
    gas(): Promise<void>;
    alerts(): Promise<void>;
    p9?(): Promise<void>;
    p8?(): Promise<void>;
    p8Monitor?(): Promise<void>;
    head?(): Promise<void>;
    dirty?(): Promise<void>;
    p9Identity?: {
        run: () => Promise<void>;
        intervalMs: number;
    };
    p9Monitor?(): Promise<void>;
    p9Reconcile?(): Promise<void>;
}
/** Separate loops keep sends/heartbeats/tails moving while a full census runs.
 * All jobs recover their cursors and pending work from the same store. */
export async function runCrank(store: Store, jobs: CrankJobs, signal: AbortSignal, log: Logger, fatal: (error: unknown) => void) {
    // G-4: "running" only from here, after RPC start and lane open; /healthz treats "boot" as not working.
    const stop = heartbeat(store, "keeper-crank", fatal, 30_000, { phase: "running" });
    try {
        await Promise.all([
            ...(jobs.head ? [loop("head", jobs.head, 1000, signal, log)] : []),
            ...(jobs.dirty ? [loop("dirty", jobs.dirty, 1000, signal, log)] : []),
            loop("tail", jobs.tail, 1000, signal, log),
            loop("full", jobs.full, 30000, signal, log),
            loop("dispatch", jobs.dispatch, 1000, signal, log),
            loop("observations", jobs.observe, 30000, signal, log),
            loop("gas", jobs.gas, 30000, signal, log),
            loop("alerts", jobs.alerts, 30000, signal, log),
            ...(jobs.p9Identity ? [loop("p9-identity", jobs.p9Identity.run, jobs.p9Identity.intervalMs, signal, log)] : []),
            ...(jobs.p9Reconcile ? [loop("p9-reconcile", jobs.p9Reconcile, 30000, signal, log)] : []),
            ...(jobs.p9Monitor ? [loop("p9-monitor", jobs.p9Monitor, 30000, signal, log)] : []),
            ...(jobs.p8 ? [loop("p8", jobs.p8, 1000, signal, log)] : []),
            ...(jobs.p8Monitor ? [loop("p8-monitor", jobs.p8Monitor, 30000, signal, log)] : []),
            ...(jobs.p9 ? [loop("p9", jobs.p9, 1000, signal, log)] : []),
        ]);
    }
    finally {
        stop();
    }
}
