import { decodeEventLog, toEventSelector, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { ReadRpc } from '../../core/rpc/multicall.ts';
import type { LogFilter } from '../../core/rpc/pool.ts';
export interface HolderRpc extends ReadRpc {
    getLogs(filter: LogFilter): Promise<unknown[]>;
}
import { TRACKER } from './abi.ts';
import { HolderStore } from './store.ts';
import type { HolderSource } from './store.ts';
interface Log {
    address: Address;
    topics: Hex[];
    data: Hex;
    blockNumber: Hex;
    transactionHash: Hex;
    logIndex: Hex;
    removed?: boolean;
}
const SHARE = toEventSelector('ShareUpdated(address,uint256,uint256)');
export class HolderFollower {
    readonly db: HolderStore;
    readonly rpc: HolderRpc;
    constructor(db: HolderStore, rpc: HolderRpc) { this.db = db; this.rpc = rpc; }
    async header(block: number) {
        const h = await this.rpc.request('eth_getBlockByNumber', ['0x' + block.toString(16), false]) as {
            hash: Hex;
            timestamp: Hex;
        } | null;
        if (!h || !/^0x[0-9a-f]{64}$/i.test(h.hash) || !/^0x[0-9a-f]+$/i.test(h.timestamp))
            throw Error('missing holder canonical header');
        return h;
    }
    /** One bounded page per source per tick, batched by common cursor and up to
     *100 emitters. A restart starts after each committed source cursor. */
    async tick(to: number, span = 1000, sources = this.db.sources()) {
        if (!Number.isSafeInteger(to) || to < 0 || !Number.isInteger(span) || span < 1 || span > 10000)
            throw Error('invalid holder scan bounds');
        const groups = new Map<string, {
            from: number;
            end: number;
            sources: HolderSource[];
        }>();
        const checked = new Map<number, string>();
        const errors: {
            source: Address;
            error: string;
        }[] = [];
        const fail = (source: Address, error: unknown) => errors.push({ source, error: String(error) });
        for (const s of sources) {
            try {
                if (s.scanned_block !== null) {
                    if (to < s.scanned_block)
                        throw Error('holder head regressed');
                    let hash = checked.get(s.scanned_block);
                    if (!hash) {
                        hash = (await this.header(s.scanned_block)).hash.toLowerCase();
                        checked.set(s.scanned_block, hash);
                    }
                    if (hash !== s.block_hash) {
                        this.db.beginRebuild(s, to);
                        throw Error('holder reorg: bounded canonical rebuild started');
                    }
                }
                const from = s.scanned_block === null ? s.from_block : s.scanned_block + 1;
                if (from > to)
                    continue;
                const end = Math.min(to, from + span - 1), key = from + ':' + end;
                const group = groups.get(key) ?? { from, end, sources: [] };
                group.sources.push(s);
                groups.set(key, group);
            }
            catch (error) {
                fail(s.source, error);
            }
        }
        for (const group of groups.values())
            for (let n = 0; n < group.sources.length; n += 100) {
                const sources = group.sources.slice(n, n + 100);
                try {
                    const head = await this.header(group.end), emitters = new Set(sources.map(s => s.source));
                    const raw = await this.rpc.getLogs({ address: [...emitters], fromBlock: group.from, toBlock: group.end, topics: [SHARE] });
                    if (!Array.isArray(raw))
                        throw Error('partial holder logs');
                    if ((raw as Log[]).some(log => !log || typeof log.address !== 'string' || !emitters.has(log.address.toLowerCase() as Address)))
                        throw Error('invalid holder log emitter');
                    if ((await this.header(group.end)).hash.toLowerCase() !== head.hash.toLowerCase())
                        throw Error('holder scan block changed');
                    for (const source of sources) {
                        try {
                            const seen = new Set<string>();
                            const events = (raw as Log[]).filter(log => log.address.toLowerCase() === source.source).map(log => {
                                if (!emitters.has(log.address.toLowerCase() as Address) || log.removed || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash) || !/^0x[0-9a-f]+$/i.test(log.logIndex) || !/^0x[0-9a-f]+$/i.test(log.blockNumber))
                                    throw Error('invalid holder log');
                                const block = Number(BigInt(log.blockNumber)), index = Number(BigInt(log.logIndex));
                                if (!Number.isSafeInteger(block) || !Number.isSafeInteger(index) || block < group.from || block > group.end)
                                    throw Error('holder log out of range');
                                const key = log.transactionHash.toLowerCase() + ':' + index;
                                if (seen.has(key))
                                    throw Error('duplicate holder log');
                                seen.add(key);
                                const event = decodeEventLog({ abi: TRACKER, eventName: 'ShareUpdated', topics: log.topics as [
                                        Hex,
                                        ...Hex[]
                                    ], data: log.data, strict: true });
                                if (event.args.user === zeroAddress)
                                    throw Error('zero shareholder event');
                                return { source: log.address.toLowerCase(), holder: event.args.user.toLowerCase(), old: event.args.oldShare, share: event.args.newShare, block, index };
                            }).sort((a, b) => a.block - b.block || a.index - b.index);
                            this.db.store.tx(db => {
                                // Concurrent source scan must not rewind or skip a committed page.
                                const current = this.db.get(source.source);
                                if (current?.scanned_block !== source.scanned_block || current?.block_hash !== source.block_hash)
                                    throw Error('holder scan cursor raced');
                                for (const e of events) {
                                    const prior = db.get<{
                                        share: string;
                                    }>('SELECT share FROM holders WHERE source=? AND holder=?', e.source, e.holder);
                                    if ((prior ? BigInt(prior.share) : 0n) !== e.old)
                                        throw Error('share history gap/mismatched oldShare');
                                    db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO UPDATE SET share=excluded.share,changed_block=excluded.changed_block,updated_at=excluded.updated_at', e.source, e.holder, e.share.toString(), e.block, Date.now());
                                }
                                db.run('UPDATE holder_sources SET scanned_block=?,block_hash=?,updated_at=? WHERE source=?', group.end, head.hash.toLowerCase(), Date.now(), source.source);
                                if (group.end >= to)
                                    db.run('DELETE FROM keeper_runtime WHERE key=?', 'holders:rebuild:' + source.source);
                            });
                        }
                        catch (error) {
                            fail(source.source, error);
                        }
                    }
                }
                catch (error) {
                    for (const source of sources)
                        fail(source.source, error);
                }
            }
        const current = sources.map(s => this.db.get(s.source)!);
        return { sources: current.length, rebuilding: current.filter(s => this.db.rebuilding(s.source)).map(s => s.source), errors, complete: errors.length === 0 && current.length > 0 && current.every(s => s.scanned_block !== null && s.scanned_block >= to) };
    }
}
