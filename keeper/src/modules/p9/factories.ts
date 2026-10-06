import { decodeEventLog, isAddress, pad, parseAbiItem, toEventSelector, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { P9Module } from './module.ts';
import type { Log } from './read.ts';
import type { PoolCandidate } from './planner.ts';
import { admitReorgRecovery, recoverWithLimit, settleReorgAlert, settleRetiredReorgAlerts } from './reorg.ts';
import type { Store } from '../../core/store/index.ts';
import type { Logger } from '../../core/log/index.ts';
import { alertText, raiseAlert } from '../../core/alerts/index.ts';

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

/** The crank's factory step. Factory discovery only feeds markPool candidates, so a failed pass
 * raises the `p9-factory-scan` warn alert (sanitised text, never a remote body) and planning
 * continues; the next clean pass resolves it. */
export async function scanP9Factories(store: Store, log: Logger, factories: Pick<P9FactoryFollower, 'tick'>, block: bigint, now = Date.now()) {
    try {
        const result = await factories.tick(block, 1000n, now);
        store.db.run("UPDATE alerts SET state='resolved' WHERE key='p9-factory-scan' AND state='firing'");
        return result;
    } catch (error) {
        raiseAlert(store, log, 'p9-factory-scan', 'warn', { error: alertText(error) }, now);
        return undefined;
    }
}

/** Two indexed-token scans cover both pair orderings, independently for each discovered token. */
export class P9FactoryFollower {
    readonly module: P9Module;
    readonly factories: readonly FactoryConfig[];
    constructor(module: P9Module, factories: readonly FactoryConfig[]) {
        this.module = module;
        this.factories = factories;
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
    candidates(token: Address): PoolCandidate[] {
        return this.module.planner.store.store.db.all<PoolCandidate>(
            'SELECT token,pool,factory FROM p9_pool_candidates WHERE token=? ORDER BY factory,pool', token.toLowerCase());
    }
    /** Bounded one chunk per token/factory per tick. Missing/partial/foreign logs never advance a cursor. */
    async tick(block: bigint, maxSpan = 1000n, now = Date.now()): Promise<{ scans: number; queued: number }> {
        if (maxSpan < 1n || maxSpan > 10000n) throw Error('invalid factory scan chunk');
        const { reader, store, addresses } = this.module.planner;
        let scans = 0, queued = 0;
        const failures: string[] = [], retired = new Set<string>();
        for (const factory of this.factories) {
            let approval: readonly [boolean, number];
            try {
                approval = await reader.call<readonly [boolean, number]>('LineControl', addresses.lineControl, 'dexFactories', [factory.address], block);
            } catch (error) {
                // An unreadable approval fails this factory only; its alerts are left as they are.
                failures.push(`${factory.address}: approval read failed: ${error instanceof Error ? error.message : String(error)}`);
                continue;
            }
            const [approved, kind] = approval;
            if (!approved || kind !== venueKind[factory.kind]) {
                // A de-approved factory is one failed pair group, not a stop for the factories after it.
                retired.add(factory.address.toLowerCase());
                failures.push(`${factory.address}: configured factory is not approved for ${factory.kind}`);
                continue;
            }
            for (const launch of store.launches()) {
              try {
                const key = `factory:${factory.address.toLowerCase()}:${launch.token.toLowerCase()}`;
                let anchor = store.store.db.get<{ block: number; block_hash: string }>(
                    'SELECT block,block_hash FROM p9_anchors WHERE name=?', key);
                if (anchor && block < BigInt(anchor.block))
                    throw Error('factory head regressed');
                if (anchor && (await this.module.header(BigInt(anchor.block))).hash.toLowerCase() !== anchor.block_hash) {
                    // H22: candidates are derived only from this factory's logs for this token, and each is
                    // re-checked on chain before any mark. Drop them with the anchor and rebuild from the
                    // configured start, so an orphaned pool cannot keep failing simulation forever.
                    const old = anchor;
                    recoverWithLimit(store.store, () => store.store.tx(db => {
                        admitReorgRecovery(store.store, 'factory', `${factory.address}:${launch.token}`, { from: { ...old }, rescanFrom: Number(factory.fromBlock) });
                        if (db.run('DELETE FROM p9_anchors WHERE name=? AND block=? AND block_hash=?', key, old.block, old.block_hash).changes !== 1)
                            throw Error('factory anchor moved during reorg recovery');
                        db.run('DELETE FROM p9_pool_candidates WHERE token=? AND factory=?', launch.token.toLowerCase(), factory.address.toLowerCase());
                    }));
                    anchor = undefined;
                }
                const from = anchor ? BigInt(anchor.block) + 1n : factory.fromBlock;
                if (from > block) continue;
                const to = from + maxSpan - 1n < block ? from + maxSpan - 1n : block;
                const header = await this.module.header(to);
                const abi = FACTORY_EVENTS[factory.kind], topic0 = toEventSelector(abi), tokenTopic = pad(launch.token);
                const query = (topics: (Hex | null)[]) => reader.rpc.request<Log[]>('eth_getLogs', [{
                    address: factory.address, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics,
                }]);
                const pages = await Promise.all([query([topic0, tokenTopic]), query([topic0, null, tokenTopic])]);
                if (pages.some(page => !Array.isArray(page))) throw Error('partial factory log response');
                const candidates = new Map<string, { pool: Address; block: number }>();
                for (const log of pages.flat()) {
                    if (log.removed || log.address.toLowerCase() !== factory.address.toLowerCase() ||
                        log.blockNumber === undefined || BigInt(log.blockNumber) < from || BigInt(log.blockNumber) > to)
                        throw Error('foreign/noncanonical factory log');
                    const decoded = decodeEventLog({ abi: [abi], topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true });
                    const args = decoded.args as unknown as { token0: Address; token1: Address; pair?: Address; pool?: Address };
                    if (![args.token0, args.token1].some(token => token.toLowerCase() === launch.token.toLowerCase()))
                        throw Error('factory event does not contain queried launch token');
                    const pool = args.pair ?? args.pool;
                    if (!pool || !isAddress(pool) || pool.toLowerCase() === zeroAddress) throw Error('invalid factory pool');
                    candidates.set(pool.toLowerCase(), { pool: pool.toLowerCase() as Address, block: integer(BigInt(log.blockNumber)) });
                }
                if ((await this.module.header(to)).hash.toLowerCase() !== header.hash.toLowerCase())
                    throw Error('factory scan block changed');
                store.store.tx(db => {
                    for (const candidate of candidates.values()) {
                        const prior = db.get<{ factory: string }>('SELECT factory FROM p9_pool_candidates WHERE token=? AND pool=?', launch.token.toLowerCase(), candidate.pool);
                        if (prior && prior.factory !== factory.address.toLowerCase()) throw Error('conflicting factory pool identity');
                        db.run('INSERT INTO p9_pool_candidates(token,pool,factory,event_block) VALUES(?,?,?,?) ON CONFLICT(token,pool) DO NOTHING',
                            launch.token.toLowerCase(), candidate.pool, factory.address.toLowerCase(), candidate.block);
                    }
                    db.run('INSERT INTO p9_anchors(name,block,block_hash) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET block=excluded.block,block_hash=excluded.block_hash',
                        key, integer(to), header.hash.toLowerCase());
                });
                settleReorgAlert(store.store, 'factory', `${factory.address}:${launch.token}`);
                queued += candidates.size;
                scans++;
              } catch (error) {
                // One refused factory/token pair (malformed log, reorg rate limit) must not stall the
                // other pairs; the caller sees every failure after the pass.
                failures.push(`${factory.address}:${launch.token}: ${error instanceof Error ? error.message : String(error)}`);
              }
            }
        }
        // Recovery and loop alerts of a factory that is de-approved or no longer configured settle here.
        const configured = new Set(this.factories.map(f => f.address.toLowerCase()));
        settleRetiredReorgAlerts(store.store, 'factory', subject => {
            const address = subject.split(':')[0]!;
            return configured.has(address) && !retired.has(address);
        }, now);
        if (failures.length)
            throw new AggregateError(failures.map(f => Error(f)), `factory scan failed for ${failures.length} pair(s): ${failures[0]}`);
        return { scans, queued };
    }
}
