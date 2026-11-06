import { loadConfig } from '../../core/config/index.ts';
import type { PortalSnapshot } from '../../core/api/status.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';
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
 * params unchanged since start; and send.json `p8`) with the launch registry complete. One launch is planned per
 * tick in rotation.
 * Run B13 item 1 (Andrew's round-6 finding): the pass is SET-based. `p8_pass_launches` (migration 022) keeps, per
 * launch the job has seen, when it was last planned with the gate open inside the current live window; the window
 * breaks (every `planned_at` cleared) on a closed gate, a stall (AF-86: no idle crank lane, or a send refused as
 * underfunded), a module-gated P8 nonce, or a record older than P8_PASS_STALE_MS (a restart that left a gap). A
 * restart inside the window keeps the rows, so it can neither shorten the pass (what was planned stays planned) nor
 * inflate it (only a planned tick writes `planned_at`). `streak` is the number of launches planned in the window and
 * `launches` the number known; the preflight compares the SETS (every launch the registry knows now must be in the
 * window), so a count can never pass for the wrong launches. `lastPlannedAt` is the last tick that planned, and
 * `crankWallets` the operations.json crank wallets, for the preflight's wallet alerts.
 * Run B13 item 2: a launch the registry finds later is a row without `planned_at`: the verdict is false again until
 * it is planned, and once it has stayed unplanned for a whole pass window (`p8PassWindowMs`) while the module is
 * live, `p8:launch-unplanned:<token>` (warn) fires; it resolves when the launch is planned or the window breaks.
 */
export const P8_PASS_KEY = 'p8:cutover-pass';
export type P8Stall = 'no-idle-lane' | 'underfunded' | 'refused' | 'plan-error';
/** What a P8 stall means, for the record's `windowBrokenBy` and the preflight's reasons. */
const stallText = (stall: P8Stall) => stall === 'underfunded' ? 'a send was refused as underfunded'
    : stall === 'refused' ? 'every send of the planned launch was refused or dropped at the lane'
    : stall === 'plan-error' ? 'a due duty of the planned launch failed simulation or its read (plan errors)'
    : 'no idle crank lane';
/**
 * Run B16 item 5(a) (Andrew round 7): the stall of a tick that planned a launch. None when a send went out (submitted
 * or journaled-unsent) or the plan had nothing to send; `underfunded` when a send was refused as underfunded;
 * `refused` when every send was refused (send-off, lease lost, busy, a closed module gate, …) or dropped, or the
 * submit threw. Before run B16 such a tick counted the launch as planned, so the preflight could say "stoppable"
 * after every send had been refused.
 * Round 8 T5: `plan-error` when the plan recorded any error (`plan.errors`: a due duty whose simulation or read failed).
 * Before, a tick whose every due duty failed simulation had no actions and no results, so it counted as "nothing to
 * send", a planned launch, and the preflight could say "stoppable" while nothing was sent. An error beside a send that
 * went out is a stall too: that duty is due and the new keeper is not doing it.
 */
export function p8SendStall(actions: number, results: readonly { status: string; reason?: string }[], threw: boolean, planErrors = 0): P8Stall | undefined {
    if (results.some(r => r.status === 'refused' && r.reason === 'underfunded')) return 'underfunded';
    if (planErrors > 0) return 'plan-error';
    if (results.some(r => r.status === 'submitted' || r.status === 'journaled-unsent')) return undefined;
    return threw || actions > 0 ? 'refused' : undefined;
}
export interface P8PassRecord { at: number; live: boolean; reason: string | null; launches: number; streak: number; liveSince: number | null;
    lastPlannedAt: number | null; stall: P8Stall | null; crankWallets: string[];
    /** Round 8 T5: the plan errors of this tick (at most 5), when the stall is `plan-error`. */
    planErrors?: { target: string; error: string }[];
    /** Run B8 item 5 (B5 #3): this tick planned nothing because every crank lane was settling our own P8 send. */
    settling?: boolean;
    /** Run B13 item 1: why the planned set was cleared on this tick (null when the window held). */
    windowBrokenBy?: string | null;
    /** Run B13 item 2: launches known but not planned in this window (the set the preflight still waits for). */
    unplanned?: number }
export interface P8Tick {
    live: boolean; reason?: string;
    /** Every Portal 8 launch the registry knows at this tick (lowercase tokens). */
    known: readonly string[];
    /** The launch planned on this tick with the gate open, or false. */
    planned: false | string;
    stall?: P8Stall; settling?: boolean; crankWallets?: readonly string[];
    /** Round 8 T5: the plan's errors, kept on the record (the first 5) for the preflight's reasons. */
    planErrors?: readonly { target: string; error: string }[];
}
/** The crank's P8 job interval (src/core/supervisor/crank.ts `p8`): one launch is planned per tick. */
export const P8_TICK_MS = 1000;
/** The P8 record is evidence only while the crank is writing it (its progress markers go stale after the same 120 s). */
export const P8_PASS_STALE_MS = 120_000;
/**
 * Run B13 item 2: one pass window, the time the rotation needs to reach every launch: three rotations of one launch
 * per tick (a single-wallet host plans only when its lane is idle, so a rotation takes more than `launches` ticks),
 * never under 10 minutes.
 */
export function p8PassWindowMs(launches: number): number { return Math.max(600_000, 3 * launches * P8_TICK_MS); }
export const P8_UNPLANNED_PREFIX = 'p8:launch-unplanned:';
const gatedP8NonceKeys = (store: Store): string[] => store.db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'module-gated:%' AND state='firing'")
    .filter(r => { try { return JSON.parse(r.payload).module === 'p8'; } catch { return false; } }).map(r => r.key);
export function recordP8Pass(store: Store, tick: P8Tick, now = Date.now(), log: Logger = nullLogger): P8PassRecord {
    const prev = getRuntime<P8PassRecord>(store, P8_PASS_KEY);
    const known = [...new Set(tick.known.map(t => t.toLowerCase()))];
    const planned = tick.planned !== false && !tick.stall ? tick.planned.toLowerCase() : null;
    // Why the live window breaks on this tick, if it does (the set is then cleared).
    const brokenBy = !tick.live ? (tick.reason ?? 'the P8 gate is closed')
        : tick.stall ? stallText(tick.stall)
        : gatedP8NonceKeys(store).length ? 'a Portal 8 nonce is module-gated'
        : prev === undefined || prev.live !== true ? 'the window starts on this tick'
        : now - prev.at > P8_PASS_STALE_MS ? `the previous record is ${Math.round((now - prev.at) / 1000)} s old (the crank stopped writing it)`
        : null;
    const keep = tick.live && brokenBy === null;
    const liveSince = tick.live ? (keep ? prev!.liveSince : now) : null;
    const windowMs = p8PassWindowMs(known.length);
    const record = store.tx(db => {
        db.run('INSERT OR IGNORE INTO p8_pass_launches(token,first_seen_at) SELECT value,? FROM json_each(?)', now, JSON.stringify(known));
        if (!keep) db.run('UPDATE p8_pass_launches SET planned_at=NULL WHERE planned_at IS NOT NULL');
        if (planned !== null && tick.live) {
            db.run('INSERT INTO p8_pass_launches(token,first_seen_at,planned_at) VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET planned_at=excluded.planned_at', planned, now, now);
            db.run("UPDATE alerts SET state='resolved',resolved_at=? WHERE key=? AND state='firing'", now, P8_UNPLANNED_PREFIX + planned);
        }
        const streak = db.get<{ n: number }>('SELECT count(*) n FROM p8_pass_launches WHERE planned_at IS NOT NULL')!.n;
        const unplanned = db.get<{ n: number }>('SELECT count(*) n FROM p8_pass_launches WHERE planned_at IS NULL')!.n;
        const common = { at: now, launches: known.length, lastPlannedAt: planned !== null && tick.live ? now : prev?.lastPlannedAt ?? null, stall: tick.stall ?? null,
            settling: tick.live && !tick.stall && tick.settling === true,
            crankWallets: [...(tick.crankWallets ?? prev?.crankWallets ?? [])].map(w => w.toLowerCase()), windowBrokenBy: brokenBy, unplanned,
            ...(tick.planErrors?.length ? { planErrors: tick.planErrors.slice(0, 5).map(e => ({ target: e.target, error: e.error.slice(0, 300) })) } : {}) };
        const record: P8PassRecord = tick.live
            ? { ...common, live: true, reason: null, streak: tick.stall ? 0 : streak, liveSince }
            : { ...common, live: false, reason: tick.reason ?? 'the P8 gate is closed', streak: 0, liveSince: null };
        setRuntime(store, P8_PASS_KEY, record, now);
        return record;
    });
    // Item 2: while the window holds, a launch unplanned for a whole pass window since it was found (or since the
    // window began) is alerted; a broken window resolves every such alert (nothing can be planned until it reopens).
    if (keep && liveSince !== null) {
        const since = now - windowMs;
        for (const r of store.db.all<{ token: string; first_seen_at: number }>('SELECT token,first_seen_at FROM p8_pass_launches WHERE planned_at IS NULL AND first_seen_at<=? ORDER BY first_seen_at,token LIMIT 50', since)) {
            if (liveSince > since) break; // the window itself is younger than one pass window
            raiseAlert(store, log, P8_UNPLANNED_PREFIX + r.token, 'warn', { token: r.token, firstSeenAt: r.first_seen_at, windowSince: liveSince, passWindowMs: windowMs, launches: known.length,
                note: 'a Portal 8 launch the registry found has not been planned by the P8 failover crank for a whole pass window; after the old keeper is stopped nothing else cranks it' }, now);
        }
    }
    else store.db.run("UPDATE alerts SET state='resolved',resolved_at=? WHERE key LIKE ? AND state='firing'", now, P8_UNPLANNED_PREFIX + '%');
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
/** AF-86: the wallet alerts that mean a crank wallet cannot send (`<prefix><address>`, or module-gated's `<chain>:<wallet>:<nonce>`). */
const crankWalletOf = (key: string): string | null => key.startsWith('module-gated:') ? key.split(':')[2] ?? null
    : key.startsWith('wallet-low:') || key.startsWith('wallet-underfunded:') ? key.slice(key.indexOf(':') + 1) : null;
/**
 * AF-25: the cutover preflight. The old keeper is stoppable only when the new keeper's latest P8 record is fresh, live,
 * and covers a full pass, and no `module-gated` alert is firing for a P8 nonce (a P8 transaction waiting behind a
 * closed gate is not live). AF-86: also a launch planned within P8_PASS_STALE_MS, and no wallet-low, wallet-underfunded
 * or module-gated alert firing for a crank wallet (a crank wallet that cannot send is not a live failover).
 * Run B13 item 1: a full pass is a SET: every launch the registry knows right now (`p8_launches`, and the launches the
 * job has seen) has `planned_at` in the current live window; `missing` names the ones still waited for. Item 2: a
 * launch found after a "stoppable" verdict is missing until it is planned, so the verdict is false again.
 * Read-only: reads keeper_runtime, alerts, p8_launches and p8_pass_launches.
 */
export function p8CutoverReadiness(store: Store, now = Date.now()): { oldKeeperStoppable: boolean; reasons: string[]; p8: P8PassRecord | null; gatedP8Nonces: string[]; crankWalletAlerts: string[]; missing: string[] } {
    const p8 = getRuntime<P8PassRecord>(store, P8_PASS_KEY) ?? null;
    const reasons: string[] = [];
    // The launches the registry knows now, and the planned set of the current window.
    const known = new Set<string>(store.db.all<{ token: string }>('SELECT token FROM p8_launches').map(r => r.token.toLowerCase()));
    for (const r of store.db.all<{ token: string }>('SELECT token FROM p8_pass_launches')) known.add(r.token.toLowerCase());
    const plannedSet = new Set<string>(p8?.live && p8.streak > 0 ? store.db.all<{ token: string }>('SELECT token FROM p8_pass_launches WHERE planned_at IS NOT NULL').map(r => r.token.toLowerCase()) : []);
    const missing = [...known].filter(t => !plannedSet.has(t)).sort();
    // The record's count is what the job saw on its last tick; a launch the registry found since counts too (and is missing).
    const launches = !p8 || p8.launches === 0 ? 0 : Math.max(p8.launches, known.size);
    if (!p8) reasons.push('the new keeper has not recorded a Portal 8 pass: run it with p8.yaml mode CRANK, send true, failover enabled (teamDecision, floors), send.json p8 true and KEEPER_SEND=1');
    else {
        if (now - p8.at > P8_PASS_STALE_MS) reasons.push(`the last Portal 8 record is ${Math.round((now - p8.at) / 1000)} s old: the new keeper's P8 job is not running`);
        if (!p8.live) reasons.push(`the Portal 8 module is not live: ${p8.reason}`);
        else if (launches === 0) reasons.push('no Portal 8 launch is known yet: the registry census has not found any');
        else if (missing.length > 0 || p8.streak < launches) reasons.push(`not a full pass yet: ${plannedSet.size} of ${launches} Portal 8 launches planned with the gate open in this live window` +
            (missing.length ? ` (not yet planned: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''})` : '') +
            (p8.stall ? ` (the last tick could not send: ${stallText(p8.stall)}${p8.planErrors?.length ? `; first: ${p8.planErrors[0]!.target}: ${p8.planErrors[0]!.error}` : ''})` : ''));
        if (p8.live && launches > 0 && (p8.lastPlannedAt == null || now - p8.lastPlannedAt > P8_PASS_STALE_MS))
            // Run B8 item 5 (B5 #3): a P8 send pending past 120 s (rebroadcasting) still blocks, but is named as that.
            reasons.push(p8.lastPlannedAt == null ? 'no Portal 8 launch has been planned yet'
                : p8.settling ? `the last Portal 8 launch was planned ${Math.round((now - p8.lastPlannedAt) / 1000)} s ago and every crank lane is still settling its P8 send (pending, rebroadcast): wait for the receipt`
                : `the last Portal 8 launch was planned ${Math.round((now - p8.lastPlannedAt) / 1000)} s ago: no P8 transaction can go out`);
    }
    const gatedP8Nonces = gatedP8NonceKeys(store);
    if (gatedP8Nonces.length) reasons.push(`a Portal 8 nonce is module-gated (${gatedP8Nonces.join(', ')}): the P8 module is not live`);
    const crank = new Set(p8?.crankWallets ?? []);
    const crankWalletAlerts = store.db.all<{ key: string }>("SELECT key FROM alerts WHERE (key LIKE 'wallet-low:%' OR key LIKE 'wallet-underfunded:%' OR key LIKE 'module-gated:%') AND state='firing' ORDER BY key")
        .map(r => r.key).filter(k => crank.has((crankWalletOf(k) ?? '').toLowerCase()));
    if (crankWalletAlerts.length) reasons.push(`a crank wallet cannot send (${crankWalletAlerts.join(', ')}): no P8 transaction can go out from it`);
    return { oldKeeperStoppable: reasons.length === 0, reasons, p8, gatedP8Nonces, crankWalletAlerts, missing };
}
