import type { Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';

export type ReorgKind = 'discovery' | 'holders' | 'factory' | 'monitor';
export const REORG_RECOVERY_LIMIT = 3;
export const REORG_RECOVERY_WINDOW_MS = 3_600_000;
/** A recovery alert stays firing until it was delivered once, or for this long without a webhook. */
export const REORG_ALERT_MIN_MS = 900_000;

/** Thrown inside the recovery transaction; its critical alert is raised after the rollback. */
export class ReorgRateLimited extends Error {
    readonly alertKey: string;
    readonly payload: Record<string, unknown>;
    readonly at: number;
    constructor(kind: ReorgKind, alertKey: string, payload: Record<string, unknown>, at: number) {
        super(`repeated ${kind} reorg recovery refused (rate limit)`);
        this.alertKey = alertKey;
        this.payload = payload;
        this.at = at;
    }
}

/** Run a recovery transaction; if the rate limit refused it, record the critical alert outside it. */
export function recoverWithLimit(store: Store, fn: () => void): void {
    try {
        fn();
    } catch (error) {
        if (error instanceof ReorgRateLimited)
            raiseAlert(store, nullLogger, error.alertKey, 'critical', error.payload, error.at);
        throw error;
    }
}

const subjectKey = (kind: ReorgKind, subject: string) => `${kind}:${subject.toLowerCase()}`;

/**
 * H22: a RATE LIMIT on destructive reorg recovery, not a latch. Call it inside the same
 * transaction as the recovery's compare-and-swap, before deleting anything, so a rolled-back
 * recovery is neither counted nor alerted. Wrap that transaction in recoverWithLimit so a refusal
 * still records its critical alert. Each admitted recovery raises a warn
 * alert `p9-reorg:<kind>:<subject>`. More than REORG_RECOVERY_LIMIT within the window (e.g.
 * failover endpoints on different forks) throws and raises a critical `p9-reorg-loop:*` alert;
 * when the window allows a recovery again, that critical alert is resolved. A persistent
 * flap therefore costs at most REORG_RECOVERY_LIMIT recoveries per window per subject.
 */
/** Recoveries of this subject still inside the window (a clock stepped backwards is clamped). */
function recentRecoveries(store: Store, id: string, now: number): number[] {
    return (getRuntime<{ times: number[] }>(store, `p9:reorg:${id}`)?.times ?? []).map(t => Math.min(t, now)).filter(t => now - t < REORG_RECOVERY_WINDOW_MS);
}

/** True when admitReorgRecovery would refuse now: lets a caller skip expensive pre-work. */
export function reorgRecoveryRefused(store: Store, kind: ReorgKind, subject: string, now = Date.now()): boolean {
    return recentRecoveries(store, subjectKey(kind, subject), now).length >= REORG_RECOVERY_LIMIT;
}

export function admitReorgRecovery(store: Store, kind: ReorgKind, subject: string, detail: Record<string, unknown>, now = Date.now()): void {
    const id = subjectKey(kind, subject), key = `p9:reorg:${id}`;
    // A clock stepped backwards must not erase recent recoveries: clamp, never drop, future entries.
    const times = recentRecoveries(store, id, now);
    if (times.length >= REORG_RECOVERY_LIMIT) {
        throw new ReorgRateLimited(kind, `p9-reorg-loop:${id}`, { ...detail, recoveries: times.length, note: `recovery refused: ${REORG_RECOVERY_LIMIT} recoveries within ${REORG_RECOVERY_WINDOW_MS / 60000} min; check endpoints for divergent forks` }, now);
    }
    times.push(now);
    setRuntime(store, key, { times, last: detail }, now);
    store.db.run("UPDATE alerts SET state='resolved' WHERE key=? AND state='firing'", `p9-reorg-loop:${id}`);
    raiseAlert(store, nullLogger, `p9-reorg:${id}`, 'warn', { ...detail, recoveriesInWindow: times.length }, now);
}

/** The settle rule (delivered after the latest raise, or visible REORG_ALERT_MIN_MS) for every
 * firing recovery and loop alert of `kind` whose subject `keep` rejects: a factory that was
 * de-approved or removed from config is never scanned again, so its alerts would fire forever. */
export function settleRetiredReorgAlerts(store: Store, kind: ReorgKind, keep: (subject: string) => boolean, now = Date.now()): void {
    for (const prefix of [`p9-reorg:${kind}:`, `p9-reorg-loop:${kind}:`]) {
        for (const { key } of store.db.all<{ key: string }>("SELECT key FROM alerts WHERE state='firing' AND substr(key,1,?)=?", prefix.length, prefix)) {
            if (keep(key.slice(prefix.length))) continue;
            store.db.run("UPDATE alerts SET state='resolved' WHERE key=? AND state='firing' AND ((sent_at IS NOT NULL AND sent_at>last_at) OR last_at<=?)", key, now - REORG_ALERT_MIN_MS);
        }
    }
}

/** After the subject's next successful canonical scan: resolve its recovery alert once it has been
 * delivered (or has been visible long enough), so one benign reorg is not re-sent forever. */
export function settleReorgAlert(store: Store, kind: ReorgKind, subject: string, now = Date.now()): void {
    // raiseAlert never clears sent_at, so a delivery only counts if it happened after the latest raise.
    store.db.run("UPDATE alerts SET state='resolved' WHERE key=? AND state='firing' AND ((sent_at IS NOT NULL AND sent_at>last_at) OR last_at<=?)",
        `p9-reorg:${subjectKey(kind, subject)}`, now - REORG_ALERT_MIN_MS);
}
