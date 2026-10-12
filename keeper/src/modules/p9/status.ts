import { IN_FLIGHT } from '../../core/journal/index.ts';
import type { Store } from '../../core/store/index.ts';
import type { PortalSnapshot } from '../../core/api/status.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import type { P9Module } from './module.ts';
import type { Launch } from './read.ts';
const names = ['creator', 'burn', 'dividends', 'liquidity', 'treasury'] as const;
interface Observation {
    block: string;
    at: number;
    quote: string;
    lanes: Record<string, string>;
}
/** All amounts stay exact raw quote units. Different assets are never added together. */
export async function observeP9Lanes(module: P9Module, launch: Launch, block: bigint, now = Date.now()) {
    const read = (name: string, args: readonly unknown[] = []) => module.planner.reader.call<bigint>('Escrow', launch.escrow, name, args, block);
    // Lane removal (2026-10-10): four lanes (creator, burn, dividends, liquidity); no lock lane to read.
    const [creator, drawn, dividends, spent, burn, liquidity, treasury] = await Promise.all([
        read('creatorAccrued'), read('creatorDrawn'), read('laneAccrued', [2]), read('dividendSpent'),
        read('laneBudget', [1]), read('laneBudget', [3]), read('owedTreasury'),
    ]);
    const values = [creator! - drawn!, burn!, dividends! - spent!, liquidity!, treasury!];
    if (values.some(x => x < 0n))
        throw Error('negative P9 lane accounting');
    const key = `p9:lanes:${launch.token.toLowerCase()}`, store = module.planner.store.store;
    const prior = getRuntime<Observation>(store, key);
    if (prior && BigInt(prior.block) > block)
        return;
    setRuntime(store, key, { block: String(block), at: now, quote: launch.quote, lanes: Object.fromEntries(names.map((name, i) => [name, String(values[i])])) } satisfies Observation, now);
}
export function recordP9Plan(store:Store,token:string,targets:readonly string[],now=Date.now(),refused:readonly string[]=[]) {
    setRuntime(store,`p9:plan:${token.toLowerCase()}`,{at:now,known:refused.length===0,targets:[...new Set([...targets,...refused])]},now);
}
export function p9Snapshot(store: Store, module: P9Module, now = Date.now()): PortalSnapshot {
    const launches = module.planner.store.launches(), portal = module.planner.reader.portal!;
    const expected = getRuntime<number>(store, 'p9:registry-expected') ?? null;
    const rows = launches.map(l => getRuntime<Observation>(store, `p9:lanes:${l.token.toLowerCase()}`));
    // H22c: the registry is complete when every on-chain position is recorded; a quarantined launch is
    // recorded (or moved out) but excluded from coverage, so it neither opens a gap nor hides the rest.
    const recorded = module.planner.store.recordedCount(portal);
    const complete = expected !== null && expected > 0 && recorded === expected && rows.length > 0 && rows.every(r => r && r.at <= now && now - r.at <= 3600000);
    const raw: Record<string, Record<string, string>> = {};
    if (complete)
        for (const row of rows) {
            const q = row!.quote.toLowerCase();
            raw[q] ??= Object.fromEntries(names.map(n => [n, '0']));
            for (const name of names)
                raw[q]![name] = String(BigInt(raw[q]![name]!) + BigInt(row!.lanes[name]!));
        }
    const block = getRuntime<number>(store, 'p9:head');
    const scans = launches.map(l => module.planner.store.scan(l.token)?.block);
    const lag = block === undefined || launches.length === 0 || scans.some(n => n === undefined) ? null : Math.max(0, ...scans.map(n => block - n!));
    const plans=launches.map(l=>getRuntime<{at:number;known:boolean;targets:string[]}>(store,`p9:plan:${l.token.toLowerCase()}`));
    const targetsKnown=expected!==null&&expected>0&&recorded===expected&&plans.length>0&&plans.every(p=>p&&p.known&&p.at<=now&&now-p.at<=3600000);
    // A stale positive plan remains a backlog warning until refreshed, never a false zero.
    const targets=new Set(plans.flatMap(p=>p?.targets??[]));
    for(const row of store.db.all<{targets:string}>(`SELECT targets FROM tx_journal j WHERE module='p9' AND ${IN_FLIGHT('j')}`))
        for(const target of JSON.parse(row.targets) as string[])targets.add(target);
    return { portal, observedLaunches: rows.filter(Boolean).length, completeCoverage: complete,
        registrySeen: recorded, registryExpected: expected, followerLag: lag,
        censusAt: getRuntime<number>(store, 'p9:discovered-at') ?? null, tailAt: getRuntime<number>(store, 'p9:followed-at') ?? null,
        collectable: null, unallocatedQuote: null, unallocatedToken: null, creatorCredit: null, holderReserve: null,
        escrowLanes: Object.fromEntries(names.map(n => [n, null])), escrowRawByQuote: complete ? raw : null,
        targets: targets.size, targetsKnown,
        largeLaunches: [], oldestLargeTargetAt: null };
}
