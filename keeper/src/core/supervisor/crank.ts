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
}
/** Separate loops keep sends/heartbeats/tails moving while a full census runs.
 * All jobs recover their cursors and pending work from the same store. */
export async function runCrank(store: Store, jobs: CrankJobs, signal: AbortSignal, log: Logger, fatal: (error: unknown) => void) {
    const stop = heartbeat(store, "keeper-crank", fatal);
    try {
        await Promise.all([
            loop("tail", jobs.tail, 1000, signal, log),
            loop("full", jobs.full, 30000, signal, log),
            loop("dispatch", jobs.dispatch, 1000, signal, log),
            loop("observations", jobs.observe, 30000, signal, log),
            loop("gas", jobs.gas, 30000, signal, log),
            loop("alerts", jobs.alerts, 30000, signal, log),
            ...(jobs.p9 ? [loop("p9", jobs.p9, 1000, signal, log)] : []),
        ]);
    }
    finally {
        stop();
    }
}
