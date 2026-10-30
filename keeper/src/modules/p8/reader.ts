import { decodeEventLog, decodeFunctionResult, encodeFunctionData, encodeAbiParameters, parseAbiParameters, keccak256, toEventSelector, zeroAddress, isAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { RpcPool, Log } from '../../core/rpc/pool.ts';
import { MulticallReader } from '../../core/rpc/multicall.ts';
import { READ, FIELDS } from './abi.ts';
import type { Field } from './abi.ts';
import { P8Store } from './store.ts';
import type { Launch } from './store.ts';
import type { P8Config } from './config.ts';
export type P8Rpc = Pick<RpcPool, 'request' | 'getLogs'>;
const address = (x: unknown): Address => {
    if (typeof x !== 'string' || !isAddress(x) || x.toLowerCase() === zeroAddress)
        throw Error('invalid P8 address');
    return x.toLowerCase() as Address;
};
export function poolKey(token: Address, quote: Address, hook: Address) {
    const tokenIs0 = BigInt(token) < BigInt(quote);
    return { currency0: tokenIs0 ? token : quote, currency1: tokenIs0 ? quote : token, fee: 0x800000, tickSpacing: 200, hooks: hook };
}
/** Run B13 item 3: the holder census reads at most this many eth_getLogs windows per holder tick (as the v4 backfill's 8 chunks). */
export const P8_HOLDER_PAGES_PER_TICK = 8;
/** Run B13 item 3: tokens per eth_getLogs (the probe ladder's top; the pool splits above an endpoint's measured cap). */
export const P8_HOLDER_MAX_EMITTERS = 100;
/** Run B16 item 5(b): the smallest caught-up lag, in blocks (about a minute of Arc blocks). */
export const P8_HOLDER_LAG_MIN_BLOCKS = 120;
/** Run B16b item 2: Arc's configured block time (about 0.5 s), for the blocks a holder tick spans. */
export const ARC_BLOCK_MS = 500;
/** Run B16b item 2: B16's floor in ticks (120 blocks at two blocks a 1 s tick): the floor scales with the blocks a tick spans. */
export const P8_HOLDER_LAG_MIN_TICKS = 60;
/**
 * Run B16b item 2: the blocks one holder tick spans: ⌈holders.json `intervalMs` / the block time⌉ (two at 1 s and Arc's
 * 0.5 s blocks, B16's assumption), or the head's advance measured between two consecutive ticks when that is more (a
 * slow census, or faster blocks): a slower tick widens the tolerance, it never silently fails proof (1).
 */
export function p8HolderBlocksPerTick(intervalMs: number, blockMs = ARC_BLOCK_MS, measured?: number): number {
    if (!(intervalMs > 0) || !(blockMs > 0)) throw Error('invalid P8 holder tick or block time');
    return Math.max(1, Math.ceil(intervalMs / blockMs), measured !== undefined && Number.isSafeInteger(measured) && measured > 0 ? measured : 0);
}
/**
 * Run B16 item 5(b): how far behind the head a holder cursor may be and still count as caught up: the blocks one round
 * of the census over every group takes at the head (⌈groups / budget⌉ ticks), doubled for slack, at least
 * P8_HOLDER_LAG_MIN_BLOCKS. Run B16b item 2: in blocks of `blocksPerTick` (`p8HolderBlocksPerTick`, B16's two by
 * default), and at least P8_HOLDER_LAG_MIN_TICKS ticks, so the whole tolerance is proportional to the tick: at a 1 s
 * tick it is B16's value (14,000 launches: 140 groups, 18 ticks a round, 72 blocks, so 120); at a 10 s tick ten times it.
 */
export function p8HolderLagBlocks(launches: number, maxEmitters = P8_HOLDER_MAX_EMITTERS, budget = P8_HOLDER_PAGES_PER_TICK, blocksPerTick = 2): number {
    return Math.max(P8_HOLDER_LAG_MIN_BLOCKS, P8_HOLDER_LAG_MIN_TICKS * blocksPerTick, 2 * blocksPerTick * Math.ceil(Math.ceil(launches / maxEmitters) / budget));
}
export interface P8HolderCensus {
    head: number; span: number; maxEmitters: number; budget: number; requests: number; pages: number; launches: number;
    /**
     * Run B16 item 5(b): launches whose holder cursor is within `lagBlocks` of the head after this tick (caught up), and
     * the rest. Before run B16 "caught up" meant AT the head, which above 800 launches (8 requests of 100 tokens a tick)
     * never held for all of them at once: the head moves while the census goes round the groups.
     */
    caughtUp: number; behind: number;
    /** Run B16 item 5(b): the lag that still counts as caught up (`p8HolderLagBlocks`), and the launches exactly at the head. */
    lagBlocks: number; atHead: number;
    /** Run B16b item 2: the blocks a holder tick spans, that `lagBlocks` was derived from (`p8HolderBlocksPerTick`). */
    blocksPerTick: number;
    /** The lowest holder cursor (fromBlock − 1 while some launch has none), and how far it is behind the head. */
    minCursor: number | null; behindBlocks: number;
    /** Launches whose pinned cursor header was no longer canonical: rescanned from fromBlock. */
    reset: Address[];
    /** Ticks the backfill still needs at this budget and span (0 once every launch is at the head). */
    estimatedTicksLeft: number;
}
export class P8Reader {
    readonly rpc: P8Rpc;
    readonly db: P8Store;
    readonly config: P8Config;
    constructor(rpc: P8Rpc, db: P8Store, config: P8Config) { this.rpc = rpc; this.db = db; this.config = config; }
    async call<T>(to: Address, name: string, args: readonly unknown[], block: number): Promise<T> {
        const data = encodeFunctionData({ abi: READ, functionName: name as never, args: args as never });
        const result = await this.rpc.request<Hex>('eth_call', [{ to, data }, '0x' + block.toString(16)]);
        return decodeFunctionResult({ abi: READ, functionName: name as never, data: result }) as T;
    }
    async header(block: number) {
        if (!Number.isSafeInteger(block) || block < 0)
            throw Error('invalid P8 block');
        const h = await this.rpc.request<{
            hash: Hex;
            timestamp: Hex;
        } | null>('eth_getBlockByNumber', ['0x' + block.toString(16), false]);
        if (!h || !/^0x[0-9a-f]{64}$/i.test(h.hash) || !/^0x[0-9a-f]+$/i.test(h.timestamp))
            throw Error('missing P8 header');
        return { ...h, hash: h.hash.toLowerCase() as Hex };
    }
    async launch(token: Address, creator: Address, block: number): Promise<Launch> {
        const [hook, escrow, locker, positionId, tickStart, tickBond, tokenIsToken0] = await this.call<readonly [
            Address,
            Address,
            Address,
            bigint,
            number,
            number,
            boolean
        ]>(this.config.portal, 'launches', [token], block);
        for (const a of [token, creator, hook, escrow, locker])
            address(a);
        const [tokenHook, tokenLocker, escrowToken, quote, payout, burn, liquidity, lock, manager] = await Promise.all([
            this.call<Address>(token, 'hook', [], block), this.call<Address>(token, 'locker', [], block), this.call<Address>(escrow, 'token', [], block),
            this.call<Address>(escrow, 'quoteAsset', [], block), this.call<Address>(escrow, 'payoutAsset', [], block),
            this.call<Address>(this.config.portal, 'burnExecutor', [], block), this.call<Address>(this.config.portal, 'liquidityExecutor', [], block),
            this.call<Address>(this.config.portal, 'lockExecutor', [], block), this.call<Address>(this.config.portal, 'poolManager', [], block),
        ]);
        if (address(tokenHook) !== address(hook) || address(tokenLocker) !== address(locker) || address(escrowToken) !== address(token))
            throw Error('P8 launch binding mismatch');
        const key = poolKey(address(token), address(quote), address(hook));
        if (tokenIsToken0 !== (BigInt(token) < BigInt(quote)))
            throw Error('P8 currency order mismatch');
        const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
        const actual = await this.call<Hex>(hook, 'poolId', [], block);
        if (actual.toLowerCase() !== id)
            throw Error('P8 poolId mismatch');
        for (const [name, executor] of [['burnExecutor', burn], ['liquidityExecutor', liquidity], ['lockExecutor', lock]] as const) {
            if (address(await this.call<Address>(escrow, name, [], block)) !== address(executor) || address(await this.call<Address>(executor, 'poolManager', [], block)) !== address(manager))
                throw Error('P8 executor binding mismatch');
        }
        const decimals = await this.call<number>(address(quote), 'decimals', [], block);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
            throw Error('P8 quote decimals invalid');
        return { token: address(token), creator: address(creator), hook: address(hook), escrow: address(escrow), locker: address(locker), positionId: String(positionId), tickStart, tickBond, tokenIsToken0,
            quote: address(quote), payout: address(payout), quoteDecimals: decimals, poolId: id, burn: address(burn), liquidity: address(liquidity), lock: address(lock) };
    }
    async page(key: string, address: Address, topic: Hex, to: number, span: number, consume: (logs: Log[]) => Promise<() => void>) {
        if (!Number.isSafeInteger(span) || span < 1 || span > 10000)
            throw Error('invalid P8 scan span');
        const old = this.db.cursor(key);
        if (old && (to < old.block || (await this.header(old.block)).hash !== old.hash))
            throw Error('P8 reorg requires reconciliation');
        const from = old ? old.block + 1 : this.config.fromBlock;
        if (from > to)
            return false;
        const end = Math.min(to, from + span - 1), header = await this.header(end);
        const logs = await this.rpc.getLogs({ address, topics: [topic], fromBlock: from, toBlock: end });
        const seen = new Set<string>();
        for (const l of logs) {
            const n = Number(BigInt(l.blockNumber)), id = l.transactionHash.toLowerCase() + ':' + l.logIndex;
            if (!/^0x[0-9a-f]{64}$/i.test(l.blockHash) || !/^0x[0-9a-f]{64}$/i.test(l.transactionHash) || !/^0x[0-9a-f]+$/i.test(l.logIndex) || l.removed || l.address.toLowerCase() !== address.toLowerCase() || n < from || n > end || !Number.isSafeInteger(n) || seen.has(id))
                throw Error('P8 noncanonical/duplicate log');
            seen.add(id);
        }
        for (const block of new Set(logs.map(l => Number(BigInt(l.blockNumber))))) {
            const pin = block === end ? header : await this.header(block);
            if (logs.some(l => Number(BigInt(l.blockNumber)) === block && l.blockHash.toLowerCase() !== pin.hash))
                throw Error('P8 log block hash is noncanonical');
        }
        const commit = await consume(logs);
        if ((await this.header(end)).hash !== header.hash)
            throw Error('P8 scan pin changed');
        this.db.store.tx(() => {
            const current = this.db.cursor(key);
            if (current?.block !== old?.block || current?.hash !== old?.hash)
                throw Error('P8 cursor raced');
            commit();
            this.db.commit(key, end, header.hash);
        });
        return true;
    }
    async discover(block: number, span = 1000) {
        const bindingPin = await this.header(block);
        const code = await this.rpc.request<Hex>('eth_getCode', [this.config.portal, '0x' + block.toString(16)]);
        if (code === '0x')
            throw Error('P8 portal has no code');
        await this.page('launches', this.config.portal, toEventSelector('Launched(address,address,address,address,address,uint256,int24,int24)'), block, span, async (logs) => {
            const fresh: {
                launch: Launch;
                block: number;
            }[] = [];
            for (const log of logs) {
                const a = decodeEventLog({ abi: READ, eventName: 'Launched', topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true }).args;
                const l = await this.launch(address(a.token), address(a.creator), block);
                for (const name of ['hook', 'escrow', 'locker', 'positionId', 'tickStart', 'tickBond'] as const)
                    if (String(l[name]).toLowerCase() !== String(a[name]).toLowerCase())
                        throw Error('P8 event/record mismatch');
                if (fresh.some(x => x.launch.token === l.token) || this.db.get(l.token))
                    throw Error('duplicate P8 launch event');
                fresh.push({ launch: l, block: Number(BigInt(log.blockNumber)) });
            }
            if ((await this.header(block)).hash !== bindingPin.hash) throw Error('P8 binding pin changed');
            return () => { for (const x of fresh)
                this.db.save(x.launch, x.block); };
        });
        const expected = await this.call<bigint>(this.config.portal, 'launchCount', [], block), seen = this.db.launches().length;
        const scanned = this.db.cursor('launches')?.block === block;
        // RA-K-5: `scanned` (the launch log scan reached the head) lets the C9 watch tell "no launch found" from "not yet".
        return { seen, expected: expected.toString(), complete: BigInt(seen) === expected && scanned, scanned };
    }
    /**
     * Run B13 item 3 (Andrew's round-6 finding: the holder path needed about 68 days to find every Portal 8 holder).
     * The holder census, batched and bounded: launches are grouped by their holder cursor (every launch starts at
     * `fromBlock`, so they share one), each group is read `maxEmitters` tokens at a time with ONE eth_getLogs per
     * window of `span` blocks (the pool splits an address list above the endpoint's cap itself), at most `budget`
     * requests per tick; the window's end header is pinned before and after the read, every log must be from a token
     * of the chunk and inside the window, and each token's cursor moves to the window's end in one transaction. The
     * old one-token-one-page-per-tick walk (`followHolders`, kept for the tests) needed N × Δ/span ticks (N launches,
     * Δ blocks since fromBlock); this needs ⌈N/maxEmitters⌉ × ⌈Δ/span⌉ requests at `budget` per tick, and then one
     * request per group per tick to stay at the head. A holder's membership is over-approximating (every address a
     * Transfer named; `pendingOf` decides the push), so a log from a block that is later reorganised costs nothing;
     * a cursor whose pinned header is no longer canonical is reset to `fromBlock` (named in `reset`) and rescanned.
     */
    async censusHolders(launches: readonly Launch[], head: number, o: { span: number; maxEmitters?: number; budget?: number; blocksPerTick?: number }): Promise<P8HolderCensus> {
        const span = o.span, maxEmitters = o.maxEmitters ?? P8_HOLDER_MAX_EMITTERS, budget = o.budget ?? P8_HOLDER_PAGES_PER_TICK, blocksPerTick = o.blocksPerTick ?? 2;
        if (!Number.isInteger(span) || span < 1 || span > 10000 || !Number.isInteger(maxEmitters) || maxEmitters < 1 || maxEmitters > 100 || !Number.isInteger(budget) || budget < 1
            || !Number.isSafeInteger(blocksPerTick) || blocksPerTick < 1)
            throw Error('invalid P8 holder census bounds');
        if (!Number.isSafeInteger(head) || head < 0) throw Error('invalid P8 block');
        const topic = toEventSelector('Transfer(address,address,uint256)');
        const headers = new Map<number, Hex>();
        const pinned = async (block: number) => { let h = headers.get(block); if (h === undefined) { h = (await this.header(block)).hash; headers.set(block, h); } return h; };
        const reset: Address[] = [];
        // The launches still behind the head, grouped by the block their holder cursor continues from.
        const collect = async (first: boolean) => {
            const groups = new Map<number, Launch[]>();
            for (const l of launches) {
                const cur = this.db.cursor('holders:' + l.token);
                let from = this.config.fromBlock;
                if (cur) {
                    if (head < cur.block) continue; // the head regressed on this endpoint: nothing this tick
                    if (first && (await pinned(cur.block)) !== cur.hash) {
                        this.db.store.db.run('DELETE FROM p8_cursors WHERE key=?', `${this.config.portal}:holders:${l.token}`);
                        reset.push(l.token);
                    }
                    else from = cur.block + 1;
                }
                if (from > head) continue;
                groups.set(from, [...(groups.get(from) ?? []), l]);
            }
            return groups;
        };
        let requests = 0, pages = 0;
        // Window after window while the budget lasts; within a window the furthest-behind group first, so a launch found
        // late does not wait behind the others.
        outer: for (let first = true; requests < budget; first = false) {
            const groups = await collect(first);
            if (groups.size === 0) break;
            for (const [from, members] of [...groups.entries()].sort((x, y) => x[0] - y[0])) {
                const end = Math.min(head, from + span - 1);
                for (let i = 0; i < members.length; i += maxEmitters) {
                    if (requests >= budget) break outer;
                    const chunk = members.slice(i, i + maxEmitters), emitters = new Set(chunk.map(l => l.token));
                    const endHash = await pinned(end);
                    const logs = await this.rpc.getLogs({ address: [...emitters], topics: [topic], fromBlock: from, toBlock: end });
                    requests++;
                    const holders = new Map<Address, Set<Address>>();
                    for (const log of logs) {
                        const token = log.address.toLowerCase() as Address, n = Number(BigInt(log.blockNumber));
                        if (!emitters.has(token) || log.removed || !Number.isSafeInteger(n) || n < from || n > end || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash))
                            throw Error('P8 noncanonical holder log');
                        const args = decodeEventLog({ abi: READ, eventName: 'Transfer', topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true }).args;
                        const set = holders.get(token) ?? new Set<Address>();
                        for (const h of [args.from, args.to]) if (h.toLowerCase() !== zeroAddress) set.add(address(h));
                        holders.set(token, set);
                    }
                    if ((await this.header(end)).hash !== endHash) throw Error('P8 scan pin changed');
                    this.db.store.tx(db => {
                        const now = Date.now();
                        for (const l of chunk) {
                            const cur = this.db.cursor('holders:' + l.token);
                            if ((cur?.block ?? this.config.fromBlock - 1) !== from - 1) throw Error('P8 cursor raced');
                            for (const h of holders.get(l.token) ?? [])
                                db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO NOTHING', l.token, h, '0', end, now);
                            this.db.commit('holders:' + l.token, end, endHash);
                        }
                    });
                    pages++;
                }
            }
        }
        // Run B16 item 5(b): caught up is judged on the cursor's lag, not on being exactly at the head.
        const lagBlocks = p8HolderLagBlocks(launches.length, maxEmitters, budget, blocksPerTick);
        const count = (from: number) => this.db.store.db.get<{ n: number }>('SELECT count(*) n FROM p8_cursors WHERE key>=? AND key<? AND block>=?', `${this.config.portal}:holders:`, `${this.config.portal}:holders;`, from)!.n;
        const caughtUp = count(head - lagBlocks), atHead = count(head);
        const scanned = this.db.store.db.get<{ n: number; lowest: number | null }>('SELECT count(*) n,min(block) lowest FROM p8_cursors WHERE key>=? AND key<?', `${this.config.portal}:holders:`, `${this.config.portal}:holders;`)!;
        const minCursor = scanned.n < launches.length ? this.config.fromBlock - 1 : scanned.lowest;
        const behindBlocks = minCursor === null ? head - this.config.fromBlock + 1 : Math.max(0, head - minCursor);
        const groupsLeft = Math.ceil(launches.length / maxEmitters);
        return { head, span, maxEmitters, budget, requests, pages, launches: launches.length, caughtUp, behind: launches.length - caughtUp, lagBlocks, atHead, blocksPerTick, minCursor, behindBlocks, reset,
            estimatedTicksLeft: behindBlocks <= lagBlocks && caughtUp === launches.length ? 0 : Math.ceil(groupsLeft * Math.ceil(behindBlocks / span) / budget) };
    }
    async followHolders(l: Launch, block: number, span = 1000) {
        return this.page('holders:' + l.token, l.token, toEventSelector('Transfer(address,address,uint256)'), block, span, async (logs) => {
            const holders = new Set<Address>();
            for (const log of logs) {
                const a = decodeEventLog({ abi: READ, eventName: 'Transfer', topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true }).args;
                for (const h of [a.from, a.to])
                    if (h.toLowerCase() !== zeroAddress)
                        holders.add(address(h));
            }
            return () => { for (const h of holders)
                this.db.store.db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO NOTHING', l.token, h, '0', block, Date.now()); };
        });
    }
    async fields(l: Launch, block: number): Promise<Record<Field, bigint>> {
        const reader = new MulticallReader(this.rpc, '0x0000000000000000000000000000000000000001');
        const rows = await reader.read(FIELDS.map(name => ({ target: name === 'rawLiability' ? l.token : l.escrow, data: encodeFunctionData({ abi: READ, functionName: name }) })), block);
        if (rows.length !== FIELDS.length || rows.some(r => !r.success))
            throw Error('partial P8 escrow fields');
        return Object.fromEntries(rows.map((r, i) => [FIELDS[i], decodeFunctionResult({ abi: READ, functionName: FIELDS[i]!, data: r.data })])) as Record<Field, bigint>;
    }
}
