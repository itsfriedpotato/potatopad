import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { Action, SubmitResult } from '../../core/sender/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { LOGS_RANGE_CEILING } from '../../core/rpc/pool.ts';
import { P8_HOLDER_PAGES_PER_TICK, p8HolderBlocksPerTick } from '../p8/reader.ts';
import type { P8HolderCensus } from '../p8/reader.ts';
import type { Launch } from '../p8/store.ts';

/** What the holder's Portal 8 tick needs of the P8 runtime: the launch registry, the census reader, the planner. */
export interface HolderP8Source {
    db: { launches(): Launch[] };
    reader: { censusHolders(launches: readonly Launch[], head: number, o: { span: number; budget?: number; blocksPerTick?: number }): Promise<P8HolderCensus> };
    plan(l: Launch, wallet: Address, block: number, mode: string, send: boolean, scope: 'holders'): Promise<{ actions: Action[] }>;
}
/** A holder lane as the tick drives it. */
export interface HolderP8Lane { wallet: Address; /** The lane's halt reason (a string) when halted. */ halted: string | boolean | undefined; hasPending(): boolean; submit(action: Action): Promise<SubmitResult> }
export type HolderP8Mode = 'census' | 'push';

export interface HolderP8TickInput {
    p8: HolderP8Source;
    store: Store;
    rpc: { blockNumber(): Promise<number>; logsRangeMax(): number };
    policy: { intervalMs: number; scanSpan: number };
    /** Run B14 item 2: `census` (holderFile `p8: "census"`) never plans a push, whatever send.json says; `push` (`p8: true`) does when `gate()` is open. */
    mode: HolderP8Mode;
    /** The holder's P8 module gate (send.json holders and p8, the P8 live gate): consulted only in push mode. */
    gate(): boolean;
    lanes: readonly HolderP8Lane[];
    /** Per-wallet deferral (underfunded), shared with the other loops. */
    deferred: Map<string, number>;
    /** The rotation: which launch's dividend plan this tick takes. */
    nextIndex(): number;
    now?: () => number;
}

/**
 * Run B13 item 3 (moved here by run B14 item 2 so the tick is testable with fakes): the batched, bounded holder census
 * of EVERY launch each tick (P8_HOLDER_PAGES_PER_TICK windows of the widest span the endpoints take, at least
 * holders.json scanSpan), reported in /status `p8Holders` (with `mode`); then, in push mode only and with the gate
 * open, one launch's dividend plan in rotation. Run B14 item 2 (M, 2026-10-26: the Portal 8 pushes stay with the old
 * keeper until the census is proved): in census mode no Portal 8 dividend push is ever planned or sent, whatever
 * send.json's `holders` and `p8` switches say, so the census can run and be proved on a host whose Portal 9 holder
 * pushes are on (`modules.holders: true`).
 */
export async function holderP8Tick(input: HolderP8TickInput): Promise<{ census: P8HolderCensus | null; planned: Address | null; submitted: SubmitResult | null }> {
    const { p8, store, rpc, policy, lanes, deferred } = input, now = input.now ?? Date.now;
    const launches = p8.db.launches();
    if (!launches.length) return { census: null, planned: null, submitted: null };
    const block = await rpc.blockNumber();
    const span = Math.min(LOGS_RANGE_CEILING, Math.max(policy.scanSpan, rpc.logsRangeMax()));
    // Run B16b item 2: the caught-up lag is derived from the tick: holders.json intervalMs over Arc's block time, or the
    // head's advance since the previous tick when that tick was the last one (within three intervals) and it is more.
    const prev = getRuntime<{ head?: number; at?: number }>(store, 'holders:p8'), at = now();
    const measured = prev?.head !== undefined && prev.at !== undefined && at - prev.at <= 3 * policy.intervalMs && block > prev.head ? block - prev.head : undefined;
    const blocksPerTick = p8HolderBlocksPerTick(policy.intervalMs, undefined, measured);
    const census = await p8.reader.censusHolders(launches, block, { span, budget: P8_HOLDER_PAGES_PER_TICK, blocksPerTick });
    setRuntime(store, 'holders:p8', { ...census, mode: input.mode, intervalMs: policy.intervalMs, at });
    if (input.mode !== 'push' || !input.gate()) return { census, planned: null, submitted: null };
    const launch = launches[input.nextIndex() % launches.length]!;
    const lane = lanes.find(l => !l.halted && !l.hasPending() && (deferred.get(l.wallet) ?? 0) <= now());
    if (!lane) return { census, planned: null, submitted: null };
    const plan = await p8.plan(launch, lane.wallet, block, 'CRANK', true, 'holders');
    let submitted: SubmitResult | null = null;
    for (const action of plan.actions) {
        const result = await lane.submit(action);
        if (result.status === 'submitted' || result.status === 'journaled-unsent') { submitted = result; break; }
        if (result.status === 'refused' && result.reason === 'underfunded') { deferred.set(lane.wallet, now() + 30000); submitted = result; break; }
    }
    return { census, planned: launch.token, submitted };
}
