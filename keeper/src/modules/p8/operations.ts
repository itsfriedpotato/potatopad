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
 * AF-86 (run B4): a live tick that could not send also resets it (`stall`: no idle crank lane, or a send refused as
 * underfunded), so a full pass means every launch was planned with a lane able to send; `lastPlannedAt` is the last
 * tick that planned, and `crankWallets` the operations.json crank wallets, for the preflight's wallet alerts.
 */
export const P8_PASS_KEY = 'p8:cutover-pass';
export type P8Stall = 'no-idle-lane' | 'underfunded';
export interface P8PassRecord { at: number; live: boolean; reason: string | null; launches: number; streak: number; liveSince: number | null;
    lastPlannedAt: number | null; stall: P8Stall | null; crankWallets: string[];
    /** Run B8 item 5 (B5 #3): this tick planned nothing because every crank lane was settling our own P8 send. */
    settling?: boolean }
export function recordP8Pass(store: Store, tick: { live: boolean; reason?: string; launches: number; planned: boolean; stall?: P8Stall; settling?: boolean; crankWallets?: readonly string[] }, now = Date.now()): P8PassRecord {
    const prev = getRuntime<P8PassRecord>(store, P8_PASS_KEY);
    const keep = tick.live && prev?.live === true;
    const planned = tick.planned && !tick.stall;
    const common = { at: now, launches: tick.launches, lastPlannedAt: planned ? now : prev?.lastPlannedAt ?? null, stall: tick.stall ?? null,
        settling: tick.live && !tick.stall && tick.settling === true,
        crankWallets: [...(tick.crankWallets ?? prev?.crankWallets ?? [])].map(w => w.toLowerCase()) };
    const record: P8PassRecord = tick.live
        ? { ...common, live: true, reason: null, streak: tick.stall ? 0 : (keep ? prev!.streak : 0) + (planned ? 1 : 0), liveSince: keep ? prev!.liveSince : now }
        : { ...common, live: false, reason: tick.reason ?? 'the P8 gate is closed', streak: 0, liveSince: null };
    setRuntime(store, P8_PASS_KEY, record, now);
    return record;
}
/**
 * AF-86 (run B5): a tick that finds no idle crank lane is progress, not a stall, when every crank lane is busy settling
 * this keeper's own P8 send: not halted, still eligible (funded, not deferred), every pending journal row a P8 send
 * (no cancel) and no `module-gated` alert firing for the wallet. On a single-wallet host the one lane is busy from each
 * send until its receipt, so those ticks keep the streak (they plan nothing, so they add nothing either). A lane busy
 * with gated or non-P8 work, or one that cannot send once it settles, is still a stall.
 */
export function p8LanesSettling(store: Store, chainId: number, lanes: readonly { wallet: string; halted: string | undefined; eligible: boolean; pending: readonly { module: string; kind: string }[] }[]): boolean {
    return lanes.length > 0 && lanes.every(l => !l.halted && l.eligible && l.pending.length > 0 && l.pending.every(r => r.module === 'p8' && r.kind !== 'cancel')
        && store.db.get("SELECT 1 FROM alerts WHERE key LIKE ? AND state='firing' LIMIT 1", `module-gated:${chainId}:${l.wallet}:%`) === undefined);
}
/** The P8 record is evidence only while the crank is writing it (its progress markers go stale after the same 120 s). */
export const P8_PASS_STALE_MS = 120_000;
/** AF-86: the wallet alerts that mean a crank wallet cannot send (`<prefix><address>`, or module-gated's `<chain>:<wallet>:<nonce>`). */
const crankWalletOf = (key: string): string | null => key.startsWith('module-gated:') ? key.split(':')[2] ?? null
    : key.startsWith('wallet-low:') || key.startsWith('wallet-underfunded:') ? key.slice(key.indexOf(':') + 1) : null;
/**
 * AF-25: the cutover preflight. The old keeper is stoppable only when the new keeper's latest P8 record is fresh, live,
 * and covers a full pass, and no `module-gated` alert is firing for a P8 nonce (a P8 transaction waiting behind a
 * closed gate is not live). AF-86: also a launch planned within P8_PASS_STALE_MS, and no wallet-low, wallet-underfunded
 * or module-gated alert firing for a crank wallet (a crank wallet that cannot send is not a live failover).
 * Read-only: reads keeper_runtime and alerts.
 */
export function p8CutoverReadiness(store: Store, now = Date.now()): { oldKeeperStoppable: boolean; reasons: string[]; p8: P8PassRecord | null; gatedP8Nonces: string[]; crankWalletAlerts: string[] } {
    const p8 = getRuntime<P8PassRecord>(store, P8_PASS_KEY) ?? null;
    const reasons: string[] = [];
    if (!p8) reasons.push('the new keeper has not recorded a Portal 8 pass: run it with p8.yaml mode CRANK, send true, failover enabled (teamDecision, floors), send.json p8 true and KEEPER_SEND=1');
    else {
        if (now - p8.at > P8_PASS_STALE_MS) reasons.push(`the last Portal 8 record is ${Math.round((now - p8.at) / 1000)} s old: the new keeper's P8 job is not running`);
        if (!p8.live) reasons.push(`the Portal 8 module is not live: ${p8.reason}`);
        else if (p8.launches === 0) reasons.push('no Portal 8 launch is known yet: the registry census has not found any');
        else if (p8.streak < p8.launches) reasons.push(`not a full pass yet: ${p8.streak} of ${p8.launches} Portal 8 launches planned with the gate open in a row` +
            (p8.stall ? ` (the last tick could not send: ${p8.stall === 'underfunded' ? 'a send was refused as underfunded' : 'no idle crank lane'})` : ''));
        if (p8.live && p8.launches > 0 && (p8.lastPlannedAt == null || now - p8.lastPlannedAt > P8_PASS_STALE_MS))
            // Run B8 item 5 (B5 #3): a P8 send pending past 120 s (rebroadcasting) still blocks, but is named as that.
            reasons.push(p8.lastPlannedAt == null ? 'no Portal 8 launch has been planned yet'
                : p8.settling ? `the last Portal 8 launch was planned ${Math.round((now - p8.lastPlannedAt) / 1000)} s ago and every crank lane is still settling its P8 send (pending, rebroadcast): wait for the receipt`
                : `the last Portal 8 launch was planned ${Math.round((now - p8.lastPlannedAt) / 1000)} s ago: no P8 transaction can go out`);
    }
    const gatedP8Nonces = store.db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'module-gated:%' AND state='firing'")
        .filter(r => { try { return JSON.parse(r.payload).module === 'p8'; } catch { return false; } }).map(r => r.key);
    if (gatedP8Nonces.length) reasons.push(`a Portal 8 nonce is module-gated (${gatedP8Nonces.join(', ')}): the P8 module is not live`);
    const crank = new Set(p8?.crankWallets ?? []);
    const crankWalletAlerts = store.db.all<{ key: string }>("SELECT key FROM alerts WHERE (key LIKE 'wallet-low:%' OR key LIKE 'wallet-underfunded:%' OR key LIKE 'module-gated:%') AND state='firing' ORDER BY key")
        .map(r => r.key).filter(k => crank.has((crankWalletOf(k) ?? '').toLowerCase()));
    if (crankWalletAlerts.length) reasons.push(`a crank wallet cannot send (${crankWalletAlerts.join(', ')}): no P8 transaction can go out from it`);
    return { oldKeeperStoppable: reasons.length === 0, reasons, p8, gatedP8Nonces, crankWalletAlerts };
}
