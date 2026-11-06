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
 * delivered (or has been visible long enough), so one benign reorg is not re-sent forever.
 *
 * H-2 (HANDOFF §B): the same scan also ends a `p9-reorg-loop:*` alert whose cause is GONE. Gone means
 * both: (1) this scan read the subject's anchor as canonical and completed (it is only called then;
 * a refused recovery throws before it), and (2) the guard is no longer refusing, i.e. fewer than
 * REORG_RECOVERY_LIMIT admitted recoveries remain inside REORG_RECOVERY_WINDOW_MS, so a new reorg
 * would be recovered, not refused. While (2) does not hold the guard is still armed and the alert
 * stays: a flapping endpoint pair would otherwise resolve and re-announce it on every pass. Its
 * lifetime after the cause is gone is therefore bounded by the window (≤ 60 min). It is held to the
 * same delivered-or-visible rule, so a loop is never resolved before anyone could see it. The guard's
 * own state (`p9:reorg:<id>`) is never changed here. */
export function settleReorgAlert(store: Store, kind: ReorgKind, subject: string, now = Date.now()): void {
    // raiseAlert never clears sent_at, so a delivery only counts if it happened after the latest raise.
    const id = subjectKey(kind, subject), settled = "state='firing' AND ((sent_at IS NOT NULL AND sent_at>last_at) OR last_at<=?)";
    store.db.run(`UPDATE alerts SET state='resolved', resolved_at=? WHERE key=? AND ${settled}`, now, `p9-reorg:${id}`, now - REORG_ALERT_MIN_MS);
    if (!reorgRecoveryRefused(store, kind, subject, now))
        store.db.run(`UPDATE alerts SET state='resolved', resolved_at=? WHERE key=? AND ${settled}`, now, `p9-reorg-loop:${id}`, now - REORG_ALERT_MIN_MS);
}

/** The guard's view of one `p9-reorg-loop:<kind>:<subject>` alert key, for the operator command. */
export function reorgLoopGuard(store: Store, key: string, now = Date.now()): { kind: ReorgKind; subject: string; recoveriesInWindow: number; refusing: boolean; admitsAgainAt: number | null } {
    const m = /^p9-reorg-loop:(discovery|holders|factory|monitor):(.+)$/.exec(key);
    if (!m) throw Error('not a p9-reorg-loop alert key (p9-reorg-loop:<discovery|holders|factory|monitor>:<subject>)');
    const kind = m[1] as ReorgKind, subject = m[2]!, times = recentRecoveries(store, subjectKey(kind, subject), now).sort((a, b) => a - b);
    const refusing = times.length >= REORG_RECOVERY_LIMIT;
    return { kind, subject, recoveriesInWindow: times.length, refusing, admitsAgainAt: refusing ? times[times.length - REORG_RECOVERY_LIMIT]! + REORG_RECOVERY_WINDOW_MS : null };
}

/**
 * H-2 operator clear (scripts/reorg-alert-clear.ts): after review, resolve one firing
 * `p9-reorg-loop:*` alert and append an `operator_audit` line, in one transaction. Only the alert
 * row changes: the guard's recovery window is untouched, so a recovery the guard still refuses is
 * refused again on the next pass and re-raises the alert at once (a new episode).
 */
export function clearReorgLoopAlert(store: Store, input: { key: string; operator: string; reason: string }, now = Date.now()) {
    if (!input.operator.trim()) throw Error('--operator is required');
    if (input.reason.trim().length < 8) throw Error('--reason must say what was reviewed (at least 8 characters)');
    const guard = reorgLoopGuard(store, input.key, now);
    return store.tx(db => {
        const alert = db.get<{ severity: string; first_at: number; last_at: number; count: number; sent_at: number | null }>(
            "SELECT severity,first_at,last_at,count,sent_at FROM alerts WHERE key=? AND state='firing'", input.key);
        if (!alert) throw Error(`${input.key} is not firing; nothing to clear`);
        const detail = { alert, guard: { recoveriesInWindow: guard.recoveriesInWindow, refusing: guard.refusing, admitsAgainAt: guard.admitsAgainAt } };
        db.run("UPDATE alerts SET state='resolved', resolved_at=? WHERE key=? AND state='firing'", now, input.key);
        const id = Number(db.run('INSERT INTO operator_audit(at,action,subject,operator,reason,detail) VALUES(?,?,?,?,?,?)',
            now, 'reorg-loop-alert-clear', input.key, input.operator.trim(), input.reason.trim(), JSON.stringify(detail)).lastInsertRowid);
        return { cleared: input.key, auditId: id, ...detail.guard,
            note: guard.refusing ? 'the guard is still refusing recoveries of this subject until admitsAgainAt: if its anchor is still off the canonical chain, the next scan of it refuses again and re-raises the alert as a new episode (for holders, up to ~10 min away while the launch is isolated)' : 'the guard admits recoveries again; the alert re-fires only on a new refusal' };
    });
}

/** Firing loop alerts with the guard's state, for --list. */
export function reorgLoopAlerts(store: Store, now = Date.now()) {
    return store.db.all<{ key: string; first_at: number; last_at: number; count: number }>(
        "SELECT key,first_at,last_at,count FROM alerts WHERE state='firing' AND substr(key,1,14)='p9-reorg-loop:' ORDER BY key")
        .map(a => ({ ...a, ...reorgLoopGuard(store, a.key, now) }));
}

export function operatorAudit(store: Store, subject?: string) {
    return store.db.all<{ id: number; at: number; action: string; subject: string; operator: string; reason: string; detail: string }>(
        subject === undefined ? 'SELECT * FROM operator_audit ORDER BY id' : 'SELECT * FROM operator_audit WHERE subject=? ORDER BY id', ...(subject === undefined ? [] : [subject]));
}
