import type { Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';

export const REORG_RECOVERY_LIMIT = 3;
export const REORG_RECOVERY_WINDOW_MS = 3_600_000;

/** H22: call BEFORE a destructive recovery. Every recovery raises a warn alert and is recorded
 * per kind/subject. More than REORG_RECOVERY_LIMIT in the window (e.g. failover endpoints on
 * different forks) fails closed with a critical alert instead of rescanning again. */
export function admitReorgRecovery(store: Store, kind: 'discovery' | 'holders' | 'factory', subject: string, detail: Record<string, unknown>, now = Date.now()): void {
    const key = `p9:reorg:${kind}:${subject.toLowerCase()}`;
    const times = (getRuntime<{ times: number[] }>(store, key)?.times ?? []).filter(t => now - t < REORG_RECOVERY_WINDOW_MS && t <= now);
    if (times.length >= REORG_RECOVERY_LIMIT) {
        raiseAlert(store, nullLogger, `p9-reorg-loop:${kind}:${subject.toLowerCase()}`, 'critical', { ...detail, recoveries: times.length, note: 'repeated reorg recovery refused; operator reconciliation required' }, now);
        throw Error(`repeated ${kind} reorg recovery: operator reconciliation required`);
    }
    times.push(now);
    setRuntime(store, key, { times, last: detail }, now);
    raiseAlert(store, nullLogger, `p9-reorg:${kind}:${subject.toLowerCase()}`, 'warn', { ...detail, recoveriesInWindow: times.length }, now);
}
