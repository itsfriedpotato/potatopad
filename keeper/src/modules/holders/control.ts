import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import { HOLDER_P9_GATE_ALERT } from '../../core/supervisor/send-control.ts';
import type { SendControl } from '../../core/supervisor/send-control.ts';
/** Holder master is independent; every action retains its source module gate. */
export function holderGate(control: { allowed(module: string): boolean }, p9Enabled: boolean, module: string) {
    return control.allowed('holders') && (module === 'holders' ? control.allowed('p6p7') : module === 'p9' && p9Enabled && control.allowed('p9'));
}

/**
 * The holder process's module gate (src/processes/holder.ts): `p8` sends only when the policy owns the pushes
 * (run B14 item 2: holderFile `p8: true`, never `"census"`), send.json's `holders` and `p8` are true and the P8 live
 * gate is open; every other module as `holderGate`.
 */
export function holderModuleGate(control: { allowed(module: string): boolean }, policy: { p9: boolean; p8Push?: boolean | undefined }, p8Live: () => boolean, module: string): boolean {
    if (module === 'p8') return policy.p8Push === true && control.allowed('holders') && control.allowed('p8') && p8Live();
    return holderGate(control, policy.p9, module);
}
/** Run B14 item 2: the reason the holder's P8 gate is closed in census mode (holderFile `p8: "census"`). */
export const HOLDER_P8_CENSUS_REASON = 'the holder policy runs Portal 8 in census mode (holderFile p8: "census"): the holder census runs and no dividend push is planned, whatever send.json says';

/** RA-K-1: why `holderGate` (or the holder's P8 gate) is closed for `module`, for the `module-gated` alert. */
export function holderGateReason(control: { closedReason(module: string): string | null }, p9Enabled: boolean, p8Live: () => boolean | undefined, module: string, p8Census = false): string {
    const own = control.closedReason('holders');
    if (own) return own;
    if (module === 'holders') return control.closedReason('p6p7') ?? 'the p6p7 gate is closed';
    if (module === 'p9') return p9Enabled ? control.closedReason('p9') ?? 'the p9 gate is closed' : 'the holder policy does not own P9 (policy.p9 is false)';
    if (module === 'p8') {
        if (p8Census) return HOLDER_P8_CENSUS_REASON;
        const live = p8Live();
        return control.closedReason('p8') ?? (live === undefined ? 'the holder policy does not own P8 (policy.p8 is false)' : 'the P8 live gate is closed: p8.yaml mode or send no longer allows sending, failover is not allowed, or its params changed since start');
    }
    return `the holder lane does not send ${module}`;
}

/**
 * Day-one D1 item 4: whether the crank should yield a P9 dividend push to the holder service. It does so
 * only when the holder POLICY owns P9 dividends (policy.p9), never on the mere presence of a holderFile —
 * a holder config scoped to P6/P7 (p9: false) must leave the crank to push P9 dividends itself.
 */
export function dividendPushedByHolder(policyP9: boolean, kind: string): boolean {
    return policyP9 && kind === 'claimDividendsFor';
}

/**
 * AF-22: raise (critical) or resolve the refused holder-policy / send.json combination. Returns the reason while it
 * holds. Called at startup, where the process then refuses to start, and on every alert pass. AF-86 (dev team ruling,
 * 2026-10-17): on a reload the crank's P9 gate stays open (P9 keeps cranking); the dividend pushes, which the holder
 * lane owns, stay stopped while holders is off, and this critical alert is raised on every pass until it is fixed.
 */
export function checkHolderP9Gate(store: Store, log: Logger, control: Pick<SendControl, 'holderP9Conflict'>, at: 'startup' | 'reload'): string | null {
    const reason = control.holderP9Conflict();
    if (reason)
        raiseAlert(store, log, HOLDER_P9_GATE_ALERT, 'critical', { reason, at, note: at === 'startup' ? 'refused at startup' : 'send.json changed while running: P9 dividend pushes are stopped (the holder lane is off) until it is fixed; P9 cranking continues' });
    else
        resolveAlert(store, HOLDER_P9_GATE_ALERT);
    return reason;
}
