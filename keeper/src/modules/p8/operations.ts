import { loadConfig } from '../../core/config/index.ts';
import type { PortalSnapshot } from '../../core/api/status.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { Store } from '../../core/store/index.ts';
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

/**
 * AF-25 (K2, CONFIRMED M 2026-10-16): the new keeper's Portal 8 failover crank is on at cutover, and the old keeper
 * is marked stoppable only once the new one has run the P8 module live for a full pass. The crank's P8 job records
 * each tick here: `live` is the P8 send gate open (p8LiveGate: CRANK, send, failover enabled with a team decision,
 * params unchanged since start; and send.json `p8`) with the launch registry complete. A tick that planned a launch
 * with the gate open adds one to `streak`; any closed tick resets it. One launch is planned per tick in rotation, so
 * `streak >= launches` means every known Portal 8 launch was planned once in a row with the gate open: a full pass.
 */
export const P8_PASS_KEY = 'p8:cutover-pass';
export interface P8PassRecord { at: number; live: boolean; reason: string | null; launches: number; streak: number; liveSince: number | null }
export function recordP8Pass(store: Store, tick: { live: boolean; reason?: string; launches: number; planned: boolean }, now = Date.now()): P8PassRecord {
    const prev = getRuntime<P8PassRecord>(store, P8_PASS_KEY);
    const keep = tick.live && prev?.live === true;
    const record: P8PassRecord = tick.live
        ? { at: now, live: true, reason: null, launches: tick.launches, streak: (keep ? prev!.streak : 0) + (tick.planned ? 1 : 0), liveSince: keep ? prev!.liveSince : now }
        : { at: now, live: false, reason: tick.reason ?? 'the P8 gate is closed', launches: tick.launches, streak: 0, liveSince: null };
    setRuntime(store, P8_PASS_KEY, record, now);
    return record;
}
/** The P8 record is evidence only while the crank is writing it (its progress markers go stale after the same 120 s). */
export const P8_PASS_STALE_MS = 120_000;
/**
 * AF-25: the cutover preflight. The old keeper is stoppable only when the new keeper's latest P8 record is fresh, live,
 * and covers a full pass, and no `module-gated` alert is firing for a P8 nonce (a P8 transaction waiting behind a
 * closed gate is not live). Read-only: reads keeper_runtime and alerts.
 */
export function p8CutoverReadiness(store: Store, now = Date.now()): { oldKeeperStoppable: boolean; reasons: string[]; p8: P8PassRecord | null; gatedP8Nonces: string[] } {
    const p8 = getRuntime<P8PassRecord>(store, P8_PASS_KEY) ?? null;
    const reasons: string[] = [];
    if (!p8) reasons.push('the new keeper has not recorded a Portal 8 pass: run it with p8.yaml mode CRANK, send true, failover enabled (teamDecision, floors), send.json p8 true and KEEPER_SEND=1');
    else {
        if (now - p8.at > P8_PASS_STALE_MS) reasons.push(`the last Portal 8 record is ${Math.round((now - p8.at) / 1000)} s old: the new keeper's P8 job is not running`);
        if (!p8.live) reasons.push(`the Portal 8 module is not live: ${p8.reason}`);
        else if (p8.launches === 0) reasons.push('no Portal 8 launch is known yet: the registry census has not found any');
        else if (p8.streak < p8.launches) reasons.push(`not a full pass yet: ${p8.streak} of ${p8.launches} Portal 8 launches planned with the gate open in a row`);
    }
    const gatedP8Nonces = store.db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'module-gated:%' AND state='firing'")
        .filter(r => { try { return JSON.parse(r.payload).module === 'p8'; } catch { return false; } }).map(r => r.key);
    if (gatedP8Nonces.length) reasons.push(`a Portal 8 nonce is module-gated (${gatedP8Nonces.join(', ')}): the P8 module is not live`);
    return { oldKeeperStoppable: reasons.length === 0, reasons, p8, gatedP8Nonces };
}
