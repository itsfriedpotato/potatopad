import { loadConfig } from '../../core/config/index.ts';
import type { PortalSnapshot } from '../../core/api/status.ts';
import { getRuntime } from '../../core/api/observations.ts';
import { p8Config, failoverAllowed } from './config.ts';
import type { P8Config } from './config.ts';
import type { P8Runtime } from './runtime.ts';
const fingerprint = (c: P8Config) => JSON.stringify({ ...c,
    thresholds: Object.entries(c.thresholds).sort().map(([k,v]) => [k,String(v)]),
    failover: { ...c.failover, floors: Object.entries(c.failover.floors).sort().map(([k,v]) => [k,String(v)]) } });
/** Changes revoke both new sends and retries until the process reloads its policy. */
export function p8LiveGate(pinned: P8Config, env: NodeJS.ProcessEnv = process.env): boolean {
    try {
        const cfg = loadConfig(env), module = cfg.modules.p8;
        if (!module) return false;
        const current = p8Config(module.params);
        return failoverAllowed(current, module.mode, cfg.send && module.send) && fingerprint(current) === fingerprint(pinned);
    } catch { return false; }
}
export function p8Snapshot(runtime: P8Runtime, now = Date.now()): PortalSnapshot {
    const s = runtime.snapshot(now), registry = getRuntime<{ expected: string; complete: boolean; block: number; at: number }>(runtime.db.store, 'p8:registry');
    const complete = !!registry?.complete && registry.at <= now && now - registry.at <= 300000 && s.fresh === s.known && s.known > 0;
    const cursor = runtime.db.cursor('launches');
    return { portal: runtime.config.portal, observedLaunches: s.fresh, completeCoverage: complete,
        registrySeen: s.known, registryExpected: registry ? Number(registry.expected) : null,
        followerLag: registry && cursor ? Math.max(0, registry.block - cursor.block) : null,
        censusAt: registry?.complete ? registry.at : null, tailAt: registry?.at ?? null,
        collectable: null, unallocatedQuote: null, unallocatedToken: null, creatorCredit: null, holderReserve: null,
        escrowLanes: Object.fromEntries(['owedTreasury','owedCreator','budgetBurn','budgetLiquidity','budgetLock','rawLiability'].map(k => [k,null])),
        // P8 has no target queue (targets: 0): targetsKnown is left unset. `false` raised targets-stale:<portal>
        // on every alert pass with nothing to act on (cutover review round 2, H1).
        escrowRawByQuote: complete ? s.rawByQuote : null, targets: 0,
        largeLaunches: [], oldestLargeTargetAt: null };
}
