import type { Store } from "../store/index.ts";
import type { Logger } from "../log/index.ts";
import { heartbeat, loop } from "./index.ts";
import type { Wake } from "./index.ts";
export interface CrankJobs {
    tail(): Promise<void>;
    full(): Promise<void>;
    dispatch(): Promise<void>;
    observe(): Promise<void>;
    gas(): Promise<void>;
    alerts(): Promise<void>;
    p9?(): Promise<void>;
    /** Run B16 item 2: the P9 factory scan (markPool candidates), its own loop. */
    p9Factories?(): Promise<void>;
    /** Run B18 item 1: the add-on's feeding duty, its own loop (a poke's cadence never waits for a plan). */
    p9Addon?(): Promise<void>;
    /** Round 8 T7: the slow Portal 9 holder rescan, when the crank owns Portal 9 dividends (the holder service does not). */
    p9HolderRescan?(): Promise<void>;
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
    /** D-6 (step 3b): re-probe endpoints whose capabilities are unmeasured. */
    reprobe?(): Promise<void>;
    /** F-1/F-2 (step 3b): prune settled journal history older than the retention window. */
    retention?(): Promise<void>;
}
/** Separate loops keep sends/heartbeats/tails moving while a full census runs.
 * All jobs recover their cursors and pending work from the same store. */
export async function runCrank(store: Store, jobs: CrankJobs, signal: AbortSignal, log: Logger, fatal: (error: unknown) => void, wake?: Wake) {
    // G-4: "running" only from here, after RPC start and lane open; /healthz treats "boot" as not working.
    const stop = heartbeat(store, "keeper-crank", fatal, 30_000, { phase: "running" });
    try {
        const run = (name: string, work: () => Promise<void>, interval: number) => loop(name, work, interval, signal, log, wake);
        await Promise.all([
            ...(jobs.head ? [run("head", jobs.head, 1000)] : []),
            ...(jobs.dirty ? [run("dirty", jobs.dirty, 1000)] : []),
            run("tail", jobs.tail, 1000),
            run("full", jobs.full, 30000),
            run("dispatch", jobs.dispatch, 1000),
            run("observations", jobs.observe, 30000),
            run("gas", jobs.gas, 30000),
            run("alerts", jobs.alerts, 30000),
            ...(jobs.p9Identity ? [run("p9-identity", jobs.p9Identity.run, jobs.p9Identity.intervalMs)] : []),
            ...(jobs.p9Reconcile ? [run("p9-reconcile", jobs.p9Reconcile, 30000)] : []),
            ...(jobs.p9Monitor ? [run("p9-monitor", jobs.p9Monitor, 30000)] : []),
            ...(jobs.p8 ? [run("p8", jobs.p8, 1000)] : []),
            ...(jobs.p8Monitor ? [run("p8-monitor", jobs.p8Monitor, 30000)] : []),
            ...(jobs.p9 ? [run("p9", jobs.p9, 1000)] : []),
            ...(jobs.p9Factories ? [run("p9-factories", jobs.p9Factories, 1000)] : []),
            ...(jobs.p9Addon ? [run("p9-addon", jobs.p9Addon, 1000)] : []),
            ...(jobs.p9HolderRescan ? [run("p9-holder-rescan", jobs.p9HolderRescan, 1000)] : []),
            ...(jobs.reprobe ? [run("rpc-reprobe", jobs.reprobe, 60000)] : []),
            ...(jobs.retention ? [run("retention", jobs.retention, 300000)] : []),
        ]);
    }
    finally {
        stop();
    }
}
