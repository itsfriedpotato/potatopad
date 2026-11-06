import { toHex, toEventSelector, pad } from 'viem';
import type { Address, Hex } from 'viem';
import { importedLedger } from '../../core/store/import.ts';
import { TOPICS, USDC, NATIVE, TREASURY, P8_TREASURY } from './constants.ts';
import type { LedgerLog, LedgerRpc } from './types.ts';
import { LedgerStore } from './store.ts';
export const TRANSFER = toEventSelector('Transfer(address,address,uint256)');
interface Head {
    stream: string;
    block: number;
    hash: Hex;
    seed_block: number;
    seed_hash: Hex;
    updated_at: number;
}
export class LedgerCrawler {
    readonly db: LedgerStore;
    readonly rpc: LedgerRpc;
    constructor(db: LedgerStore, rpc: LedgerRpc) { this.db = db; this.rpc = rpc; }
    async header(block: number) {
        const h = await this.rpc.request('eth_getBlockByNumber', [toHex(block), false]) as {
            hash: Hex;
            timestamp: Hex;
        } | null;
        if (!h || !/^0x[0-9a-f]{64}$/i.test(h.hash) || !/^0x[0-9a-f]+$/i.test(h.timestamp))
            throw Error('ledger canonical header unavailable');
        return { hash: h.hash.toLowerCase() as Hex, timestamp: Number(BigInt(h.timestamp)) };
    }
    head(stream: string) { return this.db.store.db.get<Head>('SELECT * FROM ledger_heads WHERE stream=?', stream); }
    async seed() {
        const history = importedLedger(this.db.store);
        if (!history)
            throw Error('imported v2 ledger required');
        if (history.fails.length)
            throw Error('historical failed ranges require explicit repair before resume');
        const bf = history.bf as Record<string, {
            head?: number;
        }> | undefined;
        if (!bf || ['p8', 'v3', 'hp'].some(k => bf[k]?.head !== history.head))
            throw Error('historical topic backfills incomplete');
        const header = await this.header(history.head);
        this.db.store.tx(db => { for (const stream of ['fees', 'treasury-transfers'])
            db.run('INSERT INTO ledger_heads VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', stream, history.head, header.hash, history.head, header.hash, Date.now()); });
        return { head: history.head, rows: Object.keys(history.sp).length, historicalCanonicality: 'snapshot trusted; historical aggregates not re-proven' };
    }
    async tick(stream: 'fees' | 'treasury-transfers', to: number, span = 2000) {
        if (!Number.isSafeInteger(to) || to < 0 || !Number.isInteger(span) || span < 1 || span > 10000)
            throw Error('invalid ledger bounds');
        const old = this.head(stream);
        if (!old)
            throw Error('ledger not seeded');
        this.db.coverage(stream, false, 'canonical validation pending');
        if (to < old.seed_block)
            throw Error('ledger chain behind imported baseline');
        const canonical = to < old.block ? null : await this.header(old.block);
        if (!canonical || canonical.hash !== old.hash) {
            const seed = await this.header(old.seed_block);
            if (seed.hash !== old.seed_hash)
                throw Error('reorg crosses historical baseline: full historical rebuild required');
            this.db.store.tx(db => {
                const current = this.head(stream);
                if (current?.block !== old.block || current.hash !== old.hash)
                    throw Error('ledger cursor raced');
                this.db.invalidateDynamicBindings();
                db.run('DELETE FROM ledger_logs WHERE stream=?', stream);
                db.run('UPDATE ledger_heads SET block=seed_block,hash=seed_hash,updated_at=? WHERE stream=?', Date.now(), stream);
            });
            return { stream, rebuilding: true, head: old.seed_block, logs: 0 };
        }
        if (to <= old.block) {
            this.db.coverage(stream, true, 'canonical cursor verified');
            return { stream, rebuilding: false, head: old.block, logs: 0 };
        }
        const from = old.block + 1, end = Math.min(to, from + span - 1), pin = await this.header(end);
        const topics = Object.values(TOPICS);
        const caps = this.rpc.snapshot?.().filter(e => e.state !== 'disabled' && e.caps.logsMaxRange > 0 && e.caps.logsMaxTopics > 0).map(e => e.caps.logsMaxTopics) ?? [];
        const groupSize = caps.length ? Math.min(...caps) : 1;
        const raw: unknown[] = [];
        if (stream === 'fees')
            for (let i = 0; i < topics.length; i += groupSize)
                raw.push(...await this.rpc.getLogs({ fromBlock: from, toBlock: end, topics: [topics.slice(i, i + groupSize)] }));
        else
            raw.push(...await this.rpc.getLogs({ fromBlock: from, toBlock: end, address: [USDC, NATIVE], topics: [TRANSFER, null, [pad(TREASURY), pad(P8_TREASURY)]] }));
        const seen = new Map<string, string>();
        const logs = (raw as LedgerLog[]).map(log => {
            if (!log || log.removed || !/^0x[0-9a-f]{40}$/i.test(log.address) || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash) || !/^0x[0-9a-f]{64}$/i.test(log.blockHash) || !/^0x[0-9a-f]+$/i.test(log.blockNumber) || !/^0x[0-9a-f]+$/i.test(log.logIndex) || !/^0x(?:[0-9a-f]{2})*$/i.test(log.data) || !Array.isArray(log.topics) || log.topics.some(t => !/^0x[0-9a-f]{64}$/i.test(t)))
                throw Error('invalid ledger log');
            const block = Number(BigInt(log.blockNumber)), idx = Number(BigInt(log.logIndex));
            if (!Number.isSafeInteger(block) || !Number.isSafeInteger(idx) || block < from || block > end)
                throw Error('ledger log outside page');
            if (stream === 'fees' ? !topics.includes(log.topics[0]! as typeof topics[number]) : !([USDC, NATIVE].includes(log.address.toLowerCase() as Address) && log.topics[0] === TRANSFER && log.topics.length === 3 && [pad(TREASURY), pad(P8_TREASURY)].includes(log.topics[2]!)))
                throw Error('ledger log does not match filter');
            const normalized = { ...log, address: log.address.toLowerCase() as Address, blockHash: log.blockHash.toLowerCase() as Hex, transactionHash: log.transactionHash.toLowerCase() as Hex };
            const key = normalized.transactionHash + ':' + idx, payload = JSON.stringify(normalized), prior = seen.get(key);
            if (prior && prior !== payload)
                throw Error('conflicting duplicate ledger log');
            seen.set(key, payload);
            return { log: normalized, block, idx, payload };
        });
        // Pin each emitting block, so a mixed response cannot insert orphan evidence.
        for (const block of new Set(logs.map(l => l.block))) {
            const h = block === end ? pin : await this.header(block);
            if (logs.some(l => l.block === block && l.log.blockHash !== h.hash))
                throw Error('ledger log noncanonical');
        }
        if ((await this.header(end)).hash !== pin.hash)
            throw Error('ledger page changed');
        this.db.store.tx(db => {
            const current = this.head(stream);
            if (current?.block !== old.block || current.hash !== old.hash)
                throw Error('ledger cursor raced');
            for (const row of logs) {
                const l = row.log;
                db.run('INSERT INTO ledger_logs VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', stream, l.transactionHash, row.idx, row.block, l.blockHash, l.address, l.topics[0]!, row.payload);
                if (stream === 'fees')
                    this.db.candidate(l.address);
            }
            db.run('UPDATE ledger_heads SET block=?,hash=?,updated_at=? WHERE stream=?', end, pin.hash, Date.now(), stream);
        });
        this.db.coverage(stream, true, 'canonical page verified');
        return { stream, rebuilding: false, head: end, logs: seen.size };
    }
}
