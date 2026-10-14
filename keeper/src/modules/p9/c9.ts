import type { ModuleConfig } from '../../core/config/index.ts';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { setRuntime } from '../../core/api/observations.ts';
import { alertText, raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import { knownPools } from './monitor.ts';
import type { C9P8Source } from './monitor.ts';

/** The one P8 duty a read-only watcher may run: launch discovery (no escrow reads, no plans, no sends). */
export interface P8Discovery { readonly config: { portal: string }; discover(block: number): Promise<unknown> }
/**
 * R2-K-3: the Portal 8 pool set of the C9 watch never depends on the P8 crank mode. With the P8 module on (CRANK or
 * MONITOR) its own discovery fills `p8_launches`; with it OFF, a read-only watcher built from the same `p8.yaml`
 * params (`portal`, `fromBlock`) runs discovery only. Without such params the set has no source, which is stated
 * (`c9:p8-source`) and alerted by the monitor (`c9:p8-unwatched`, critical), never silent.
 */
export function c9P8Source<R extends P8Discovery>(module: ModuleConfig | undefined, running: R | undefined, make: (params: Record<string, unknown>) => R):
    { source: C9P8Source; watcher: R | undefined } {
    if (running) return { source: { source: 'p8-module', mode: module?.mode ?? null, portal: running.config.portal }, watcher: undefined };
    if (!module) return { source: { source: 'none', mode: null, portal: null, reason: 'no p8.yaml: Portal 8 launches cannot be discovered' }, watcher: undefined };
    try {
        const watcher = make(module.params);
        return { source: { source: 'p8-read-only-discovery', mode: module.mode, portal: watcher.config.portal }, watcher };
    } catch (error) {
        return { source: { source: 'none', mode: module.mode, portal: null, reason: `p8.yaml params unusable for discovery: ${alertText(error)}` }, watcher: undefined };
    }
}
/**
 * R2-K-3: stated once at startup (log line `c9-watch`) and kept in `c9:p8-source` / `c9:watch` for /status.
 * RA-K-2: with the P9 module OFF nothing is watched (C9 runs in the P9 monitor): that is the critical condition
 * `c9:not-watching` (on /status `c9.alert` and in its firing alerts), resolved by a start with the P9 module on.
 */
export function stateC9Watch(store: Store, log: Logger, p9Monitored: boolean, p8: C9P8Source, now = Date.now()) {
    const known = knownPools(store);
    const pools = { p9: 0, p8: 0 };
    for (const v of known.values()) pools[v.portal]++;
    setRuntime(store, 'c9:p8-source', p8, now);
    if (!p9Monitored) {
        const reason = 'the P9 module is OFF: the C9 protocol-fee watch runs in the P9 monitor';
        const watch = { at: now, watching: false, reason, alert: { key: 'c9:not-watching', severity: 'critical' }, p9: null, p8: { ...p8, pools: pools.p8 } };
        setRuntime(store, 'c9:watch', watch, now);
        log.error('c9-watch', watch);
        raiseAlert(store, log, 'c9:not-watching', 'critical', { reason,
            note: 'DISCLOSURES D-1 says Argus monitors protocol fees on Portal 9 and Portal 8 pools: no pool is watched until the keeper runs with the P9 module on (p9.yaml mode MONITOR or CRANK)' }, now);
        return watch;
    }
    resolveAlert(store, 'c9:not-watching', now);
    const watch = { at: now, watching: true, p9: { set: 'recorded and quarantined Portal 9 launches', pools: pools.p9 }, p8: { ...p8, pools: pools.p8 }, controllerAlert: true };
    setRuntime(store, 'c9:watch', watch, now);
    log[p8.source === 'none' ? 'error' : 'info']('c9-watch', watch);
    return watch;
}
