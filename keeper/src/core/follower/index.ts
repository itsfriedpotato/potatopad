import type { Store } from '../store/index.ts';
import type { Log, LogFilter, RpcPool } from '../rpc/pool.ts';
import { getRuntime, setRuntime } from '../api/observations.ts';
export interface Watch {
    address?: string | string[];
    topics: (string | string[] | null)[];
}
export interface Dirty {
    token: string;
    block: number;
    at: number;
    retryAt?: number;
    /** C-2: when this launch first became dirty; kept when a newer event re-marks it, so a launch
     * that trades every block cannot jump ahead of one that has waited longer. */
    since?: number;
    /** C-2: consecutive refused or failed plans (exponential backoff); reset by ack. */
    fails?: number;
}
/** C-2 backoff for a launch whose plans keep being refused or throwing: 30 s doubling to 10 min. */
export const DIRTY_BACKOFF_MS = 30_000, DIRTY_BACKOFF_MAX_MS = 600_000;
interface Anchor {
    block: number;
    hash: string;
}
export interface FollowModule {
    name: string;
    watches(): Watch[];
    tokens(log: Log): string[];
    gap(): void;
}
/** Would `log` have been returned by `w`'s own eth_getLogs filter? (O-3: merged queries are filtered back per watch.) */
export function matchesWatch(w: Watch, log: Log): boolean {
    const addr = log.address.toLowerCase();
    if (w.address !== undefined && !(Array.isArray(w.address) ? w.address : [w.address]).some(a => a.toLowerCase() === addr))
        return false;
    return w.topics.every((t, i) => t === null || (Array.isArray(t) ? t : [t]).some(x => x.toLowerCase() === log.topics[i]?.toLowerCase()));
}
/** O-3 (step 3b): every watch as ONE filter: the union of topic0s (and of addresses when every watch names one).
 * Only watches that filter on topic0 alone can merge; anything else keeps its own query. */
export function mergeWatches(watches: readonly Watch[]): Watch[] {
    const mergeable = watches.filter(w => w.topics.length === 1 && w.topics[0] !== null && w.topics[0] !== undefined);
    if (mergeable.length < 2)
        return [...watches];
    const topic0 = [...new Set(mergeable.flatMap(w => (Array.isArray(w.topics[0]) ? w.topics[0] : [w.topics[0] as string]).map(t => t.toLowerCase())))];
    const addressed = mergeable.every(w => w.address !== undefined);
    const address = addressed ? [...new Set(mergeable.flatMap(w => (Array.isArray(w.address) ? w.address : [w.address!]).map(a => a.toLowerCase())))] : undefined;
    return [{ ...(address ? { address } : {}), topics: [topic0] }, ...watches.filter(w => !mergeable.includes(w))];
}
/** Event cursors and dirty marks commit atomically; acknowledging an old read
 * cannot erase a newer event. Startup/reorg gaps require the census backstop. */
export class HeadFollower {
    readonly store: Store;
    readonly rpc: Pick<RpcPool, 'request' | 'getLogs'>;
    readonly module: FollowModule;
    constructor(store: Store, rpc: Pick<RpcPool, 'request' | 'getLogs'>, module: FollowModule) { this.store = store; this.rpc = rpc; this.module = module; }
    async header(block: number): Promise<string> {
        return (await this.#header(block)).hash;
    }
    async #header(block: number): Promise<{ hash: string; parent?: string }> {
        const h = await this.rpc.request<{
            hash: string;
            parentHash?: string;
        } | null>('eth_getBlockByNumber', ['0x' + block.toString(16), false]);
        if (!h || !/^0x[0-9a-fA-F]{64}$/.test(h.hash))
            throw Error('missing follower block');
        const parent = typeof h.parentHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h.parentHash) ? h.parentHash.toLowerCase() : undefined;
        return { hash: h.hash.toLowerCase(), ...(parent ? { parent } : {}) };
    }
    pending(limit = 40, now = Date.now()): Dirty[] {
        if (!Number.isSafeInteger(limit) || limit < 1)
            throw Error('invalid dirty limit');
        return this.store.db.all<{
            value: string;
        }>(`SELECT value FROM keeper_runtime WHERE key LIKE ? AND coalesce(json_extract(value,'$.retryAt'),0)<=?
            ORDER BY coalesce(json_extract(value,'$.retryAt'),json_extract(value,'$.since'),at),key LIMIT ?`, `dirty:${this.module.name}:%`, now, limit).map(r => JSON.parse(r.value) as Dirty);
    }
    /** Persist retry delay before any fallible launch work, including a no-wallet return. */
    take(now = Date.now()): Dirty | undefined {
        const dirty = this.pending(1, now)[0];
        if (dirty)
            this.defer(dirty, now + 30000);
        return dirty;
    }
    defer(d: Dirty, until: number) {
        const key = `dirty:${this.module.name}:${d.token}`, current = getRuntime<Dirty>(this.store, key);
        if (current && current.block === d.block)
            setRuntime(this.store, key, { ...current, retryAt: until }, current.at);
    }
    /** C-2: the launch's plan was refused or threw. Back it off exponentially, whatever event re-marked
     * it meanwhile, so K failing launches cannot take every pass. Returns the consecutive failures. */
    backoff(d: Dirty, now = Date.now()): number {
        const key = `dirty:${this.module.name}:${d.token}`, current = getRuntime<Dirty>(this.store, key);
        if (!current)
            return 0;
        const fails = (current.fails ?? 0) + 1;
        const wait = Math.min(DIRTY_BACKOFF_MAX_MS, DIRTY_BACKOFF_MS * 2 ** Math.min(fails - 1, 10));
        setRuntime(this.store, key, { ...current, fails, retryAt: now + wait }, current.at);
        return fails;
    }
    ack(d: Dirty) {
        const key = `dirty:${this.module.name}:${d.token}`, current = getRuntime<Dirty>(this.store, key);
        if (current && current.block === d.block)
            this.store.db.run('DELETE FROM keeper_runtime WHERE key=?', key);
        // A newer event re-marked it meanwhile: keep the mark, but the plan succeeded, so its backoff ends.
        else if (current && (current.fails ?? 0) > 0) {
            const { fails: _f, retryAt: _r, ...fresh } = current;
            setRuntime(this.store, key, fresh, current.at);
        }
    }
    /** Only after a complete canonical population/state reconciliation. */
    async reconciled(block: number, allTokens: readonly string[] = [], now = Date.now(), expectedHash?: string) {
        const key = `head:${this.module.name}`, old = getRuntime<Anchor>(this.store, key);
        const preserveNewer = old && old.block > block && await this.header(old.block) === old.hash;
        const hash = await this.header(block);
        if (expectedHash !== undefined && hash !== expectedHash.toLowerCase())
            throw Error("reconciliation pin changed");
        this.store.tx(() => {
            for (const token of allTokens) {
                if (!/^0x[0-9a-fA-F]{40}$/.test(token))
                    throw Error('invalid reconciliation token');
                const dirtyKey = `dirty:${this.module.name}:${token.toLowerCase()}`, current = getRuntime<Dirty>(this.store, dirtyKey);
                if (!current || current.block <= block)
                    setRuntime(this.store, dirtyKey, { token: token.toLowerCase(), block, at: now, since: current?.since ?? current?.at ?? now } satisfies Dirty, now);
            }
            const current = getRuntime<Anchor>(this.store, key);
            if (!preserveNewer && (!current || current.block <= block || (current.block === old?.block && current.hash === old.hash)))
                setRuntime(this.store, key, { block, hash } satisfies Anchor, now);
        });
    }
    async tick(head: number, maxSpan = 100, now = Date.now()) {
        if (!Number.isSafeInteger(head) || head < 0 || !Number.isSafeInteger(maxSpan) || maxSpan < 1 || maxSpan > 1000)
            throw Error('invalid follower range');
        const key = `head:${this.module.name}`, old = getRuntime<Anchor>(this.store, key);
        const reorged = () => {
            setRuntime(this.store, `lag:${this.module.name}`, null, now);
            this.module.gap();
            return Error('head follower reorg: reconciliation required');
        };
        if (old && head < old.block)
            throw reorged();
        if (!old)
            this.module.gap();
        const from = old ? old.block + 1 : head;
        // O-8 (step 3b): with no new block there is nothing to read (a reorg at this height shows on the next block).
        if (old && from > head) {
            setRuntime(this.store, `lag:${this.module.name}`, 0, now);
            return 0;
        }
        const to = Math.min(head, from + maxSpan - 1), top = await this.#header(to);
        // O-8: one new block (the steady state) proves continuity by its parentHash; otherwise the anchor is re-read.
        if (old && !(to === from && top.parent !== undefined ? top.parent === old.hash : await this.header(old.block) === old.hash))
            throw reorged();
        if (from > head) {
            setRuntime(this.store, `lag:${this.module.name}`, 0, now);
            return 0;
        }
        const hash = top.hash;
        if (head - from >= maxSpan)
            this.module.gap();
        const tokens = new Set<string>();
        try {
            const watches = this.module.watches();
            for (const query of mergeWatches(watches)) {
                const filter: LogFilter = { ...query, fromBlock: from, toBlock: to };
                const logs = await this.rpc.getLogs(filter);
                if (!Array.isArray(logs))
                    throw Error('partial follower logs');
                for (const log of logs) {
                    const block = Number(BigInt(log.blockNumber));
                    if (log.removed || !Number.isSafeInteger(block) || block < from || block > to)
                        throw Error('noncanonical follower log');
                    // A merged query returns the union: keep only what one of the original filters would have returned.
                    if (query.topics.length === 1 && !watches.some(w => matchesWatch(w, log)))
                        continue;
                    for (const token of this.module.tokens(log)) {
                        if (!/^0x[0-9a-fA-F]{40}$/.test(token))
                            throw Error('invalid dirty token');
                        tokens.add(token.toLowerCase());
                    }
                }
            }
            if (await this.header(to) !== hash)
                throw Error('follower block changed');
            let committed = false;
            this.store.tx(() => {
                const current = getRuntime<Anchor>(this.store, key);
                if (current?.block !== old?.block || current?.hash !== old?.hash)
                    return;
                committed = true;
                for (const token of tokens) {
                    // C-2: a re-mark keeps `since` (and a failing launch's backoff); a fresh mark starts now.
                    const prior = getRuntime<Dirty>(this.store, `dirty:${this.module.name}:${token}`);
                    const backedOff = prior && (prior.fails ?? 0) > 0 ? { fails: prior.fails!, ...(prior.retryAt !== undefined ? { retryAt: prior.retryAt } : {}) } : {};
                    setRuntime(this.store, `dirty:${this.module.name}:${token}`, { token, block: to, at: now, since: prior?.since ?? prior?.at ?? now, ...backedOff } satisfies Dirty, now);
                }
                setRuntime(this.store, key, { block: to, hash } satisfies Anchor, now);
                setRuntime(this.store, `lag:${this.module.name}`, head - to, now);
            });
            if (!committed)
                return 0;
        }
        catch (error) {
            setRuntime(this.store, `lag:${this.module.name}`, null, now);
            this.module.gap();
            throw error;
        }
        return tokens.size;
    }
}
