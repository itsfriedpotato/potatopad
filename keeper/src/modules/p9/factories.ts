import { decodeEventLog, isAddress, pad, parseAbiItem, toEventSelector, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { P9Module } from './module.ts';
import type { Log } from './read.ts';
import type { PoolCandidate } from './planner.ts';
import { admitReorgRecovery, recoverWithLimit, settleReorgAlert, settleRetiredReorgAlerts } from './reorg.ts';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { alertText, raiseAlert } from '../../core/alerts/index.ts';
import { isBareOfficialRpcUrl } from '../../core/config/index.ts';
import { setRuntime } from '../../core/api/observations.ts';

/** Event ABIs opened at the official tagged/commit-pinned upstream interfaces; see FACTORY_SOURCES.json. */
export const FACTORY_EVENTS = {
    v2: parseAbiItem('event PairCreated(address indexed token0,address indexed token1,address pair,uint256 count)'),
    v3: parseAbiItem('event PoolCreated(address indexed token0,address indexed token1,uint24 indexed fee,int24 tickSpacing,address pool)'),
    cl: parseAbiItem('event PoolCreated(address indexed token0,address indexed token1,int24 indexed tickSpacing,address pool)'),
    algebra: parseAbiItem('event Pool(address indexed token0,address indexed token1,address pool)'),
};
export interface FactoryConfig {
    address: Address;
    kind: keyof typeof FACTORY_EVENTS;
    fromBlock: bigint;
}
const venueKind = { v2: 0, v3: 1, cl: 2, algebra: 3 } as const;
const integer = (value: bigint) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) throw Error('unsafe factory block');
    return n;
};

/**
 * Run B16 item 2(d): how the factory scan reads logs. `span` blocks per `eth_getLogs` (one factory address each),
 * at least `minGapMs` between the scan's requests, at most `windowsPerTick` windows a tick.
 */
export interface FactoryScanPacing { span: number; minGapMs: number; windowsPerTick: number }
/** Arc's official endpoint's serial rules (contracts run A18's `rpc.py`): 2,000 blocks, one address, 1 s apart, backoff. */
export const OFFICIAL_SCAN_PACING: FactoryScanPacing = { span: 2000, minGapMs: 1000, windowsPerTick: 8 };
/** Where every endpoint allows it: 10,000-block windows (the measured paid-node range), no spacing beyond the pool's own. */
export const FACTORY_SCAN_SPAN_MAX = 10_000;
/** A failing factory waits 1 s, doubling, at most this long, before its next window (the serial rules' backoff). */
export const FACTORY_SCAN_BACKOFF_MAX_MS = 600_000;
/**
 * The pacing for an RPC configuration: the official host's serial rules whenever an endpoint is the official host
 * (the pool may fail over to it at any request), else the widest range the pool takes now, at most 10,000 blocks.
 */
export function factoryScanPacing(urls: readonly string[], logsRangeMax: () => number): () => FactoryScanPacing {
    const official = urls.some(isBareOfficialRpcUrl);
    return () => official ? OFFICIAL_SCAN_PACING
        : { span: Math.max(1, Math.min(FACTORY_SCAN_SPAN_MAX, logsRangeMax() || FACTORY_SCAN_SPAN_MAX)), minGapMs: 0, windowsPerTick: 8 };
}

/** The crank's factory step. Factory discovery only feeds markPool candidates, so a failed pass
 * raises the `p9-factory-scan` warn alert (sanitised text, never a remote body) and planning
 * continues; the next clean pass resolves it. Run B16 item 2: its own crank loop, so the serial
 * rules' spacing never holds up planning. */
export async function scanP9Factories(store: Store, log: Logger, factories: { tick(block: bigint, maxSpan?: bigint, now?: number): Promise<{ scans: number; queued: number }> }, block: bigint, now = Date.now()) {
    try {
        const result = await factories.tick(block, undefined, now);
        store.db.run("UPDATE alerts SET state='resolved' WHERE key='p9-factory-scan' AND state='firing'");
        return result;
    } catch (error) {
        raiseAlert(store, log, 'p9-factory-scan', 'warn', { error: alertText(error) }, now);
        return undefined;
    }
}

/** One factory's scan cursor: the forward cursor (from max(creation, deployment)) or the one-time backfill below it. */
type Cursor = { factory: FactoryConfig; phase: 'forward' | 'backfill'; from: bigint; to: bigint; behind: bigint };

/**
 * Run B16 item 2(c) (Andrew round 7, AF-334): the factory scan keeps ONE cursor per `dexFactories` entry, never one per
 * launch, and never restarts for a new launch. Every pool the factory creates is recorded (`p9_factory_pools`: pool,
 * token0, token1, block), whatever its tokens, and a launch's candidates are the recorded pools that name it, so a
 * launch found later already has its pools: before, each (factory, launch) pair scanned from the factory's `fromBlock`
 * in 1,000-block chunks with two `eth_getLogs` each, so the requests grew with the launches and a new launch started
 * over from the factory's creation.
 *
 * The forward cursor starts at max(the factory's creation block `fromBlock`, the Portal 9 deployment block). A launch
 * token's address CAN be known before the deployment block (the token factory and the Portal are CREATE2-deployed at
 * predicted addresses, and a token lands at CREATE2(tokenFactory, keccak256(portal, launcher, tokenSalt),
 * initCodeHash(name, symbol)): a launcher knows it before it launches), and a Uniswap v3 or Aerodrome CL factory
 * creates a pool for a token address with no code, so a pool can predate the deployment: each factory below the
 * deployment block gets ONE one-time backfill from its creation block (`factory-backfill:<factory>`), read after the
 * forward cursor is at the head, so the backfill never delays the first mark of a pool made after the deployment.
 */
export class P9FactoryFollower {
    readonly module: P9Module;
    readonly factories: readonly FactoryConfig[];
    readonly deploymentBlock: bigint;
    readonly pacing: () => FactoryScanPacing;
    readonly sleep: (ms: number) => Promise<void>;
    readonly clock: () => number;
    #lastRequestAt = -Infinity;
    readonly #backoff = new Map<string, { fails: number; until: number }>();
    constructor(module: P9Module, factories: readonly FactoryConfig[], options: { deploymentBlock?: bigint; pacing?: () => FactoryScanPacing;
        sleep?: (ms: number) => Promise<void>; clock?: () => number } = {}) {
        this.module = module;
        this.factories = factories;
        this.deploymentBlock = options.deploymentBlock ?? 0n;
        this.pacing = options.pacing ?? (() => ({ span: 1000, minGapMs: 0, windowsPerTick: 8 }));
        this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
        this.clock = options.clock ?? Date.now;
        const seen = new Set<string>();
        for (const factory of factories) {
            if (!isAddress(factory.address) || factory.address.toLowerCase() === zeroAddress || factory.fromBlock < 0n)
                throw Error('invalid factory binding');
            if (!Object.hasOwn(FACTORY_EVENTS, factory.kind))
                throw Error('unsupported factory event schema; explicit audited adapter required');
            if (seen.has(factory.address.toLowerCase())) throw Error('duplicate factory binding');
            seen.add(factory.address.toLowerCase());
        }
    }
    /** The forward cursor's first block: max(creation, deployment). */
    start(factory: FactoryConfig): bigint { return factory.fromBlock > this.deploymentBlock ? factory.fromBlock : this.deploymentBlock; }
    /** A launch's markPool candidates: every recorded pool of a configured factory that names it (and rows of the old per-launch scan). */
    candidates(token: Address): PoolCandidate[] {
        const t = token.toLowerCase();
        return this.module.planner.store.store.db.all<PoolCandidate>(
            `SELECT ? token,pool,factory FROM p9_factory_pools WHERE token0=? OR token1=?
             UNION SELECT token,pool,factory FROM p9_pool_candidates WHERE token=? ORDER BY factory,pool`, t, t, t, t);
    }
    /** At least `minGapMs` since the scan's previous request (the official host's serial rule). */
    async #paced<T>(minGapMs: number, fn: () => Promise<T>): Promise<T> {
        const wait = this.#lastRequestAt + minGapMs - this.clock();
        if (wait > 0) await this.sleep(wait);
        try { return await fn(); } finally { this.#lastRequestAt = this.clock(); }
    }
    /** The cursors with work left at `block`: forward ones first, then backfills, each group furthest behind first. */
    #cursors(block: bigint, failures: string[]): Cursor[] {
        const db = this.module.planner.store.store.db, forward: Cursor[] = [], backfill: Cursor[] = [];
        for (const factory of this.factories) {
            const f = factory.address.toLowerCase(), start = this.start(factory);
            const anchor = db.get<{ block: number }>('SELECT block FROM p9_anchors WHERE name=?', `factory:${f}`);
            if (anchor && block < BigInt(anchor.block)) { failures.push(`${factory.address}: factory head regressed`); continue; }
            const from = anchor ? BigInt(anchor.block) + 1n : start;
            if (from <= block) forward.push({ factory, phase: 'forward', from, to: block, behind: block - from });
            if (factory.fromBlock < start) {
                const done = db.get<{ block: number }>('SELECT block FROM p9_anchors WHERE name=?', `factory-backfill:${f}`);
                const bFrom = done ? BigInt(done.block) + 1n : factory.fromBlock;
                if (bFrom < start) backfill.push({ factory, phase: 'backfill', from: bFrom, to: start - 1n, behind: start - bFrom });
            }
        }
        const order = (x: Cursor, y: Cursor) => x.behind > y.behind ? -1 : x.behind < y.behind ? 1 : 0;
        return [...forward.sort(order), ...backfill.sort(order)];
    }
    /**
     * One tick: each approved factory's forward cursor, then the backfills, one window of at most `span` blocks per
     * request, round robin, at most `windowsPerTick` windows. Missing, partial or foreign logs never advance a cursor.
     * `maxSpan` overrides the pacing's span (tests).
     */
    async tick(block: bigint, maxSpan?: bigint, now = Date.now()): Promise<{ scans: number; queued: number; behind: { factory: Address; phase: string; blocks: number }[] }> {
        const pacing = this.pacing(), span = maxSpan ?? BigInt(pacing.span);
        if (span < 1n || span > 10000n) throw Error('invalid factory scan chunk');
        const { reader, store, addresses } = this.module.planner;
        let scans = 0, queued = 0, windows = 0;
        const failures: string[] = [], retired = new Set<string>(), approved = new Set<string>();
        for (const factory of this.factories) {
            let approval: readonly [boolean, number];
            try {
                approval = await this.#paced(pacing.minGapMs, () => reader.call<readonly [boolean, number]>('LineControl', addresses.lineControl, 'dexFactories', [factory.address], block));
            } catch (error) {
                // An unreadable approval fails this factory only; its alerts are left as they are.
                failures.push(`${factory.address}: approval read failed: ${error instanceof Error ? error.message : String(error)}`);
                continue;
            }
            const [ok, kind] = approval;
            if (!ok || kind !== venueKind[factory.kind]) {
                // A de-approved factory is one failure, not a stop for the factories after it.
                retired.add(factory.address.toLowerCase());
                failures.push(`${factory.address}: configured factory is not approved for ${factory.kind}`);
                continue;
            }
            approved.add(factory.address.toLowerCase());
        }
        // The forward cursor's anchor is checked once per tick (H22): an orphaned anchor drops the factory's rows
        // read since its start and the forward cursor rescans from there; the backfill (below the deployment) is kept.
        for (const factory of this.factories.filter(f => approved.has(f.address.toLowerCase()))) {
            const f = factory.address.toLowerCase(), key = `factory:${f}`;
            const anchor = store.store.db.get<{ block: number; block_hash: string }>('SELECT block,block_hash FROM p9_anchors WHERE name=?', key);
            if (!anchor || block < BigInt(anchor.block)) continue;
            try {
                if ((await this.#paced(pacing.minGapMs, () => this.module.header(BigInt(anchor.block)))).hash.toLowerCase() === anchor.block_hash) continue;
                const start = this.start(factory);
                recoverWithLimit(store.store, () => store.store.tx(db => {
                    admitReorgRecovery(store.store, 'factory', f, { from: { ...anchor }, rescanFrom: Number(start) });
                    if (db.run('DELETE FROM p9_anchors WHERE name=? AND block=? AND block_hash=?', key, anchor.block, anchor.block_hash).changes !== 1)
                        throw Error('factory anchor moved during reorg recovery');
                    db.run('DELETE FROM p9_factory_pools WHERE factory=? AND event_block>=?', f, integer(start));
                }));
            } catch (error) {
                approved.delete(f);
                failures.push(`${factory.address}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        // A factory in its backoff is skipped and stays a failure (the scan alert holds until a window succeeds).
        const clock = this.clock(), waiting = new Set<string>();
        const queue = this.#cursors(block, failures).filter(c => {
            const f = c.factory.address.toLowerCase(), until = this.#backoff.get(f)?.until ?? 0;
            if (!approved.has(f)) return false;
            if (until > clock) { if (!waiting.has(f)) failures.push(`${c.factory.address}: backing off after ${this.#backoff.get(f)!.fails} failure(s), next try in ${until - clock} ms`); waiting.add(f); return false; }
            return true;
        });
        // Round robin over the cursors with work, forward first; a cursor stays in the queue while it has blocks left.
        while (queue.length && windows < pacing.windowsPerTick) {
            const c = queue.shift()!, f = c.factory.address.toLowerCase();
            windows++;
            try {
                const to = c.from + span - 1n < c.to ? c.from + span - 1n : c.to;
                const found = await this.#window(c, to, pacing.minGapMs);
                queued += found;
                scans++;
                this.#backoff.delete(f);
                if (c.phase === 'forward') settleReorgAlert(store.store, 'factory', f);
                // The rest of a forward cursor goes before every backfill: no backfill window is read while a forward one is behind.
                if (to < c.to) {
                    const rest: Cursor = { ...c, from: to + 1n, behind: c.to - to }, firstBackfill = queue.findIndex(x => x.phase === 'backfill');
                    if (c.phase === 'forward' && firstBackfill >= 0) queue.splice(firstBackfill, 0, rest); else queue.push(rest);
                }
            } catch (error) {
                // The serial rules' backoff: 1 s, doubling, at most 600 s, for this factory only.
                const fails = (this.#backoff.get(f)?.fails ?? 0) + 1;
                this.#backoff.set(f, { fails, until: this.clock() + Math.min(FACTORY_SCAN_BACKOFF_MAX_MS, 1000 * 2 ** (fails - 1)) });
                for (let i = queue.length - 1; i >= 0; i--) if (queue[i]!.factory.address.toLowerCase() === f) queue.splice(i, 1);
                failures.push(`${c.factory.address}: ${c.phase}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        const behind = this.#cursors(block, []).map(c => ({ factory: c.factory.address.toLowerCase() as Address, phase: c.phase, blocks: Number(c.behind) + 1 }));
        setRuntime(store.store, 'p9:factory-scan', { block: Number(block), span: Number(span), windows, scans, queued, behind, at: now });
        // Recovery and loop alerts of a factory that is de-approved or no longer configured settle here.
        const configured = new Set(this.factories.map(f => f.address.toLowerCase()));
        settleRetiredReorgAlerts(store.store, 'factory', subject => {
            const address = subject.split(':')[0]!;
            return configured.has(address) && !retired.has(address);
        }, now);
        if (failures.length)
            throw new AggregateError(failures.map(f => Error(f)), `factory scan failed for ${failures.length} factory window(s): ${failures[0]}`);
        return { scans, queued, behind };
    }
    /** One window [c.from, to] of one factory: every pool it created, recorded with its two tokens, and the cursor, in one transaction. */
    async #window(c: Cursor, to: bigint, minGapMs: number): Promise<number> {
        const { reader, store } = this.module.planner, factory = c.factory, f = factory.address.toLowerCase();
        const header = await this.#paced(minGapMs, () => this.module.header(to));
        const abi = FACTORY_EVENTS[factory.kind], topic0 = toEventSelector(abi);
        const logs = await this.#paced(minGapMs, () => reader.rpc.request<Log[]>('eth_getLogs', [{
            address: factory.address, fromBlock: `0x${c.from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [topic0],
        }]));
        if (!Array.isArray(logs)) throw Error('partial factory log response');
        const pools = new Map<string, { pool: Address; token0: Address; token1: Address; block: number }>();
        for (const log of logs) {
            if (log.removed || log.address.toLowerCase() !== f || log.blockNumber === undefined || BigInt(log.blockNumber) < c.from || BigInt(log.blockNumber) > to)
                throw Error('foreign/noncanonical factory log');
            const decoded = decodeEventLog({ abi: [abi], topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true });
            const args = decoded.args as unknown as { token0: Address; token1: Address; pair?: Address; pool?: Address };
            const pool = args.pair ?? args.pool;
            if (!pool || !isAddress(pool) || pool.toLowerCase() === zeroAddress) throw Error('invalid factory pool');
            pools.set(pool.toLowerCase(), { pool: pool.toLowerCase() as Address, token0: args.token0.toLowerCase() as Address, token1: args.token1.toLowerCase() as Address, block: integer(BigInt(log.blockNumber)) });
        }
        if ((await this.#paced(minGapMs, () => this.module.header(to))).hash.toLowerCase() !== header.hash.toLowerCase())
            throw Error('factory scan block changed');
        store.store.tx(db => {
            for (const p of pools.values()) {
                const prior = db.get<{ factory: string }>('SELECT factory FROM p9_factory_pools WHERE pool=?', p.pool);
                if (prior && prior.factory !== f) throw Error('conflicting factory pool identity');
                db.run('INSERT INTO p9_factory_pools(pool,factory,token0,token1,event_block) VALUES(?,?,?,?,?) ON CONFLICT(pool) DO NOTHING', p.pool, f, p.token0, p.token1, p.block);
            }
            db.run('INSERT INTO p9_anchors(name,block,block_hash) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET block=excluded.block,block_hash=excluded.block_hash',
                `${c.phase === 'forward' ? 'factory' : 'factory-backfill'}:${f}`, integer(to), header.hash.toLowerCase());
        });
        return pools.size;
    }
}
