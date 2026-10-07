import { IN_FLIGHT, journalSeq, registerSeqConsumer, seqMark, setSeqMark } from '../../core/journal/index.ts';
import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { Action } from '../../core/sender/index.ts';
/** F-2 (step 3b): the holder receipt reconciler's journal high-water consumer and its per-pass query. */
export const HOLDER_RECEIPTS_CONSUMER = 'holder-receipts';
export const HOLDER_RECEIPTS_SQL = `SELECT id,state,block,targets,verify,verdict FROM tx_journal j WHERE j.seq>? AND j.seq<=? AND j.module IN ('holders','p9') AND j.state IN ('included','dropped','foreign') AND NOT (j.state='included' AND j.settled=0) AND NOT EXISTS(SELECT 1 FROM holder_receipts h WHERE h.journal_id=j.id) ORDER BY id`;
export interface HolderSource {
    source: Address;
    token: Address;
    payout: Address;
    portal: Address;
    from_block: number;
    scanned_block: number | null;
    block_hash: string | null;
    updated_at: number;
}
export interface HolderJob {
    target: string;
    source: Address;
    holder: Address | null;
    kind: string;
    action: string;
    observed_block: number;
    value_usd: number;
    next_at: number;
    updated_at: number;
}
export class HolderStore {
    readonly store: Store;
    constructor(store: Store) { this.store = store; }
    register(input: {
        source: Address;
        token: Address;
        payout: Address;
        portal: Address;
        fromBlock: number;
    }, now = Date.now()) {
        for (const value of [input.source, input.token, input.payout, input.portal])
            if (!isAddress(value) || value.toLowerCase() === zeroAddress)
                throw Error('invalid holder source binding');
        if (!Number.isSafeInteger(input.fromBlock) || input.fromBlock < 0)
            throw Error('invalid holder deployment block');
        const source = input.source.toLowerCase(), old = this.get(source as Address);
        if (old && (old.token !== input.token.toLowerCase() || old.payout !== input.payout.toLowerCase() || old.portal !== input.portal.toLowerCase() || old.from_block !== input.fromBlock))
            throw Error('immutable holder source changed');
        this.store.db.run('INSERT INTO holder_sources(source,token,payout,portal,from_block,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', source, input.token.toLowerCase(), input.payout.toLowerCase(), input.portal.toLowerCase(), input.fromBlock, now);
    }
    get(source: Address) { return this.store.db.get<HolderSource>('SELECT * FROM holder_sources WHERE source=?', source.toLowerCase()); }
    sources() { return this.store.db.all<HolderSource>('SELECT * FROM holder_sources ORDER BY source'); }
    holders(source: Address) { return this.store.db.all<{
        holder: Address;
    }>('SELECT holder FROM holders WHERE source=? ORDER BY holder', source.toLowerCase()).map(r => r.holder); }
    rebuilding(source: Address) {
        return !!this.store.db.get('SELECT key FROM keeper_runtime WHERE key=?', 'holders:rebuild:' + source.toLowerCase());
    }
    beginRebuild(source: HolderSource, detectedAt: number) {
        this.store.tx(db => {
            const current = this.get(source.source);
            if (current?.scanned_block !== source.scanned_block || current?.block_hash !== source.block_hash)
                throw Error('holder rebuild cursor raced');
            // Keep the historical candidate union, jobs and pending receipts. Only
            // canonical share reconstruction and its cursor restart from genesis.
            db.run("UPDATE holders SET share='0',changed_block=?,updated_at=? WHERE source=?", source.from_block, Date.now(), source.source);
            db.run('UPDATE holder_sources SET scanned_block=NULL,block_hash=NULL,updated_at=? WHERE source=?', Date.now(), source.source);
            db.run('INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', 'holders:rebuild:' + source.source, JSON.stringify({fromBlock:source.from_block,detectedAt,oldBlock:source.scanned_block,oldHash:source.block_hash}), Date.now());
        });
    }
    pending(target: string) { return !!this.store.db.get(`SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND t.value=? LIMIT 1`, target); }
    observe(action: Action, source: Address, holder: Address | null, block: number, valueUsd: number, now = Date.now()) {
        if (action.targets.length !== 1 || !Number.isFinite(valueUsd) || valueUsd < 0)
            throw Error('one observed holder target required');
        const target = action.targets[0]!;
        const old = this.store.db.get<HolderJob>('SELECT * FROM holder_jobs WHERE target=?', target);
        if (old && old.observed_block > block)
            return;
        this.store.db.run(`INSERT INTO holder_jobs(target,source,holder,kind,action,observed_block,value_usd,next_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(target) DO UPDATE SET action=excluded.action,observed_block=excluded.observed_block,value_usd=excluded.value_usd,updated_at=excluded.updated_at`, target, source, holder, action.kind, JSON.stringify(action), block, valueUsd, now, now);
    }
    clear(target: string, block: number) { if (!this.pending(target))
        this.store.db.run('DELETE FROM holder_jobs WHERE target=? AND observed_block<=?', target, block); }
    due(now = Date.now(), limit = 400) { return this.store.db.all<HolderJob>(`SELECT * FROM holder_jobs h WHERE next_at<=? AND NOT EXISTS(SELECT 1 FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND t.value=h.target) ORDER BY CASE kind WHEN 'syncDeposit' THEN 0 WHEN 'flushBank' THEN 1 ELSE 2 END,next_at,updated_at,target LIMIT ?`, now, limit); }
    defer(target: string, at: number) { this.store.db.run('UPDATE holder_jobs SET next_at=? WHERE target=?', at, target); }
    reconcile(now = Date.now()) {
        // F-2 (step 3b): rows changed since the high-water mark only; an unsettled inclusion is stamped again when it settles.
        registerSeqConsumer(this.store, HOLDER_RECEIPTS_CONSUMER);
        const from = seqMark(this.store, HOLDER_RECEIPTS_CONSUMER), top = journalSeq(this.store.db);
        if (top <= from)
            return;
        const rows = this.store.db.all<{
            id: number;
            state: string;
            block: number | null;
            targets: string;
            verify: string | null;
            verdict: string | null;
        }>(HOLDER_RECEIPTS_SQL, from, top);
        for (const row of rows)
            this.store.tx(db => {
                const proof = JSON.parse(row.verify ?? '{"proved":[]}') as {
                    proved: string[];
                };
                for (const target of JSON.parse(row.targets) as string[]) {
                    if (this.pending(target))
                        continue;
                    // Equal-block observations may occur after the payout. Re-read them
                    // instead of treating the earlier receipt as acknowledgment.
                    if (row.state === 'included' && row.verdict !== 'reverted' && proof.proved.includes(target))
                        db.run('DELETE FROM holder_jobs WHERE target=? AND observed_block<?', target, row.block ?? -1);
                    else
                        this.defer(target, now + 30000);
                }
                db.run('INSERT INTO holder_receipts VALUES(?,?)', row.id, now);
            });
        setSeqMark(this.store, HOLDER_RECEIPTS_CONSUMER, top, now);
    }
}
