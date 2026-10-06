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
}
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
/** Event cursors and dirty marks commit atomically; acknowledging an old read
 * cannot erase a newer event. Startup/reorg gaps require the census backstop. */
export class HeadFollower {
    readonly store: Store;
    readonly rpc: Pick<RpcPool, 'request' | 'getLogs'>;
    readonly module: FollowModule;
    constructor(store: Store, rpc: Pick<RpcPool, 'request' | 'getLogs'>, module: FollowModule) { this.store = store; this.rpc = rpc; this.module = module; }
    async header(block: number): Promise<string> {
        const h = await this.rpc.request<{
            hash: string;
        } | null>('eth_getBlockByNumber', ['0x' + block.toString(16), false]);
        if (!h || !/^0x[0-9a-fA-F]{64}$/.test(h.hash))
            throw Error('missing follower block');
        return h.hash.toLowerCase();
    }
    pending(limit = 40, now = Date.now()): Dirty[] {
        if (!Number.isSafeInteger(limit) || limit < 1)
            throw Error('invalid dirty limit');
        return this.store.db.all<{
            value: string;
        }>("SELECT value FROM keeper_runtime WHERE key LIKE ? AND coalesce(json_extract(value,'$.retryAt'),0)<=? ORDER BY at,key LIMIT ?", `dirty:${this.module.name}:%`, now, limit).map(r => JSON.parse(r.value) as Dirty);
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
    ack(d: Dirty) {
        const key = `dirty:${this.module.name}:${d.token}`, current = getRuntime<Dirty>(this.store, key);
        if (current && current.block === d.block)
            this.store.db.run('DELETE FROM keeper_runtime WHERE key=?', key);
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
                    setRuntime(this.store, dirtyKey, { token: token.toLowerCase(), block, at: now } satisfies Dirty, now);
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
        if (old && (head < old.block || await this.header(old.block) !== old.hash)) {
            setRuntime(this.store, `lag:${this.module.name}`, null, now);
            this.module.gap();
            throw Error('head follower reorg: reconciliation required');
        }
        if (!old)
            this.module.gap();
        const from = old ? old.block + 1 : head;
        if (from > head) {
            setRuntime(this.store, `lag:${this.module.name}`, 0, now);
            return 0;
        }
        const to = Math.min(head, from + maxSpan - 1), hash = await this.header(to);
        if (head - from >= maxSpan)
            this.module.gap();
        const tokens = new Set<string>();
        try {
            for (const watch of this.module.watches()) {
                const filter: LogFilter = { ...watch, fromBlock: from, toBlock: to };
                const logs = await this.rpc.getLogs(filter);
                if (!Array.isArray(logs))
                    throw Error('partial follower logs');
                for (const log of logs) {
                    const block = Number(BigInt(log.blockNumber));
                    if (log.removed || !Number.isSafeInteger(block) || block < from || block > to)
                        throw Error('noncanonical follower log');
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
                for (const token of tokens)
                    setRuntime(this.store, `dirty:${this.module.name}:${token}`, { token, block: to, at: now } satisfies Dirty, now);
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
