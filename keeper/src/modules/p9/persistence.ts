import { decodeEventLog, isAddress, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { Db, Store } from '../../core/store/index.ts';
import { event } from './abi.ts';
import { recoverWithLimit } from './reorg.ts';
import type { Launch, Log } from './read.ts';
const stringify = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'bigint' ? x.toString() : x);
/** Order-, case- and bigint-insensitive record identity, shared by reconciliation and reorg re-anchoring. */
export const canonicalJson = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'bigint' ? String(x) : typeof x === 'string' && x.startsWith('0x') ? x.toLowerCase() : x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);
const parse = (record: string) => { const l = JSON.parse(record); return { ...l, positionId: BigInt(l.positionId) } as Launch; };
const ACTIVE = "NOT EXISTS (SELECT 1 FROM p9_quarantine q WHERE q.token = p9_launches.token AND q.cleared_at IS NULL)";
const number = (v: bigint) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 0)
    throw Error('unsafe block/index'); return n; };
export class P9Store {
    readonly store: Store;
    constructor(store: Store) { this.store = store; }
    /** Active launches. H22c: a quarantined launch is not a canonical member: no discovery-driven
     * work, target, monitor pass or send reads it, even while the chain shows it at a new index. */
    launches(): Launch[] { return this.store.db.all<{
        record: string;
    }>(`SELECT record FROM p9_launches WHERE ${ACTIVE} ORDER BY portal,launch_index`).map(r => parse(r.record)); }
    /** Every recorded registry position of a portal, quarantined tokens included (re-anchoring verifies positions). */
    positionsOf(portal: Address): { idx: number; launch: Launch }[] { return this.store.db.all<{
        launch_index: number;
        record: string;
    }>('SELECT launch_index,record FROM p9_launches WHERE portal=? ORDER BY launch_index', portal.toLowerCase()).map(r => ({ idx: r.launch_index, launch: parse(r.record) })); }
    /** A launch record by token: recorded (quarantined or not), else its newest quarantined record (H22c). */
    record(token: string): Launch | undefined {
        const t = token.toLowerCase();
        const r = this.store.db.get<{ record: string }>('SELECT record FROM p9_launches WHERE token=?', t)
            ?? this.store.db.get<{ record: string }>('SELECT record FROM p9_quarantine WHERE token=? ORDER BY id DESC LIMIT 1', t);
        return r ? parse(r.record) : undefined;
    }
    /** Recorded positions: compared with the on-chain launchCount (registry completeness), independent of quarantine. */
    recordedCount(portal: Address): number { return this.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM p9_launches WHERE portal=?', portal.toLowerCase())!.n; }
    anchor(portal: Address) { return this.store.db.get<{
        block: number;
        block_hash: string;
    }>('SELECT block,block_hash FROM p9_anchors WHERE name=?', portal.toLowerCase()); }
    /** H22: move the discovery anchor after every persisted record was re-verified at `block`.
     * H22c: `apply` (quarantine and re-record changed positions) runs in the same transaction. */
    reanchor(portal: Address, expected: { block: number; block_hash: string }, block: bigint, blockHash: Hex, admit: () => void = () => {}, apply: (db: Db) => void = () => {}): void {
        recoverWithLimit(this.store, () => this.store.tx(db => {
            admit();
            const changed = db.run('UPDATE p9_anchors SET block=?,block_hash=? WHERE name=? AND block=? AND block_hash=?', number(block), blockHash.toLowerCase(), portal.toLowerCase(), expected.block, expected.block_hash).changes;
            if (changed !== 1)
                throw Error('discovery anchor moved during re-anchor');
            apply(db);
        }));
    }
    /** Record one canonical launch at a registry position (inside the caller's transaction). */
    insertLaunch(db: Db, portal: Address, index: number, row: Launch, block: bigint): void {
        const normalized = { ...row, token: row.token.toLowerCase(), hook: row.hook.toLowerCase(), escrow: row.escrow.toLowerCase(), locker: row.locker.toLowerCase(), quote: row.quote.toLowerCase(), poolId: row.poolId.toLowerCase() };
        db.run('INSERT INTO p9_launches(portal,launch_index,token,pool_id,record,block) VALUES(?,?,?,?,?,?)', portal.toLowerCase(), index, normalized.token, normalized.poolId, stringify(normalized), number(block));
    }
    /** H22: forget a holder scan whose anchor left the canonical chain. Membership is kept (a superset is safe:
     * former holders already stay members, and dividends are read on chain), so a rescan only adds. */
    restartHolderScan(token: Address, expected: { block: number; block_hash: string }, admit: () => void = () => {}): void {
        recoverWithLimit(this.store, () => this.store.tx(db => {
            admit();
            if (db.run('DELETE FROM p9_scans WHERE token=? AND block=? AND block_hash=?', token.toLowerCase(), expected.block, expected.block_hash).changes !== 1)
                throw Error('holder scan moved during restart');
        }));
    }
    cursor(portal: Address): bigint { return BigInt(this.store.getCursor('p9', 'portal', portal.toLowerCase()) ?? 0); }
    savePage(portal: Address, start: bigint, total: bigint, rows: Launch[], block: bigint, blockHash?: Hex): void {
        if (start !== this.cursor(portal) || start + BigInt(rows.length) > total)
            throw Error('noncontiguous discovery page');
        if (new Set(rows.map(r => r.token.toLowerCase())).size !== rows.length)
            throw Error('duplicate page token');
        this.store.tx(db => {
            rows.forEach((row, i) => this.insertLaunch(db, portal, number(start) + i, row, block));
            this.store.setCursor('p9', 'portal', portal.toLowerCase(), number(start) + rows.length);
            if (blockHash)
                db.run('INSERT INTO p9_anchors(name,block,block_hash) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET block=excluded.block,block_hash=excluded.block_hash', portal.toLowerCase(), number(block), blockHash.toLowerCase());
        });
    }
    scan(token: Address) { return this.store.db.get<{
        block: number;
        block_hash: string;
    }>('SELECT block,block_hash FROM p9_scans WHERE token=?', token.toLowerCase()); }
    holders(token: Address): Address[] { return this.store.db.all<{
        holder: Address;
    }>('SELECT holder FROM holders WHERE source=? ORDER BY holder', token.toLowerCase()).map(r => r.holder); }
    /** Caller verifies prior hash and obtains all logs for the inclusive range before this atomic advance. */
    applyTransfers(token: Address, from: bigint, to: bigint, hash: Hex, logs: readonly Log[], deploymentBlock: bigint): void {
        const old = this.scan(token), expected = old ? BigInt(old.block) + 1n : deploymentBlock;
        if (from !== expected || to < from || !/^0x[0-9a-fA-F]{64}$/.test(hash))
            throw Error('noncontiguous holder scan');
        const addresses = new Set<Address>();
        for (const log of logs) {
            if (log.address.toLowerCase() !== token.toLowerCase() || log.removed || log.blockNumber === undefined || BigInt(log.blockNumber) < from || BigInt(log.blockNumber) > to)
                throw Error('foreign/noncanonical transfer log');
            const { args } = decodeEventLog({ abi: [event('Token', 'Transfer')], topics: log.topics as [
                    Hex,
                    ...Hex[]
                ], data: log.data, strict: true });
            const a = args as unknown as {
                from: Address;
                to: Address;
            };
            for (const holder of [a.from, a.to])
                if (holder.toLowerCase() !== zeroAddress && isAddress(holder))
                    addresses.add(holder.toLowerCase() as Address);
        }
        this.store.tx(db => {
            for (const holder of addresses)
                db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO UPDATE SET changed_block=excluded.changed_block,updated_at=excluded.updated_at', token.toLowerCase(), holder, '0', number(to), Date.now());
            db.run('INSERT INTO p9_scans(token,block,block_hash) VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET block=excluded.block,block_hash=excluded.block_hash', token.toLowerCase(), number(to), hash.toLowerCase());
        });
    }
    due(token: Address, group: 0 | 1, block: bigint): boolean {
        const row = this.store.db.get<{
            next_block: number;
        }>('SELECT next_block FROM p9_groups WHERE token=? AND group_id=?', token.toLowerCase(), group);
        return !row || BigInt(row.next_block) <= block;
    }
    /** `at`: the block the hold was decided at (the planning block, or the receipt's block). */
    schedule(token: Address, group: 0 | 1, next: bigint, reason: string, at: bigint): void {
        this.store.db.run('INSERT INTO p9_groups(token,group_id,next_block,reason,hold_block) VALUES(?,?,?,?,?) ON CONFLICT(token,group_id) DO UPDATE SET next_block=excluded.next_block,reason=excluded.reason,hold_block=excluded.hold_block', token.toLowerCase(), group, number(next), reason, number(at));
    }
    /** The block the stored hold was decided at; undefined without a hold, or for one written before migration 021. */
    holdBlock(token: Address, group: 0 | 1): bigint | undefined {
        const row = this.store.db.get<{ hold_block: number | null }>('SELECT hold_block FROM p9_groups WHERE token=? AND group_id=?', token.toLowerCase(), group);
        return row?.hold_block == null ? undefined : BigInt(row.hold_block);
    }
    /**
     * Day-one D1 follow-up: per-(token, kind) backoff for silent no-ops seen while the eth_call fallback is
     * active. The backoff is at least the group rate window (rateBlocks), doubling per repeat, capped at 1200
     * blocks (the bucket window). Returns the new repeat count. AF-116 (d) (R3): the hold only ever lengthens: a no-op
     * receipt from an older block (settled late) keeps a later next_block already in force.
     */
    recordNoopBackoff(token: Address, kind: string, block: bigint, rateBlocks: bigint): number {
        const key = `p9:noop-backoff:${token.toLowerCase()}:${kind}`;
        const prev = this.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', key);
        const count = (prev ? Number(JSON.parse(prev.value).count) : 0) + 1;
        const span = rateBlocks << BigInt(Math.min(count - 1, 20));
        const proposed = block + (span < 1200n ? span : 1200n);
        const held = prev ? BigInt(JSON.parse(prev.value).next_block) : 0n;
        const next = proposed > held ? proposed : held;
        this.store.db.run('INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', key, JSON.stringify({ count, next_block: number(next) }), Date.now());
        return count;
    }
    /** True when the (token, kind) target is sendable: no backoff, or its backoff window has elapsed. */
    noopBackoffDue(token: Address, kind: string, block: bigint): boolean {
        const row = this.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:noop-backoff:${token.toLowerCase()}:${kind}`);
        return !row || BigInt(JSON.parse(row.value).next_block) <= block;
    }
    clearNoopBackoff(token: Address, kind: string): void {
        this.store.db.run('DELETE FROM keeper_runtime WHERE key=?', `p9:noop-backoff:${token.toLowerCase()}:${kind}`);
    }
    /** Day-one D1 item 2: consecutive crank simulation failures per (token, group). Returns the new count. */
    recordCrankSimFail(token: Address, group: 0 | 1, block: bigint): number {
        const key = `p9:crank-simfail:${token.toLowerCase()}:${group}`;
        const prev = this.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', key);
        const count = (prev ? Number(JSON.parse(prev.value).count) : 0) + 1;
        this.store.db.run('INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', key, JSON.stringify({ count, block: number(block) }), Date.now());
        return count;
    }
    clearCrankSimFail(token: Address, group: 0 | 1): void {
        this.store.db.run('DELETE FROM keeper_runtime WHERE key=?', `p9:crank-simfail:${token.toLowerCase()}:${group}`);
    }
    /** Day-one D1 item 1: per-quote re-emit floor for the refreshBondPrice insurance duty (keeper_runtime kv). */
    bondRefreshDue(quote: Address, block: bigint): boolean {
        const row = this.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:bond-refresh:${quote.toLowerCase()}`);
        return !row || BigInt(JSON.parse(row.value).next_block) <= block;
    }
    scheduleBondRefresh(quote: Address, next: bigint): void {
        this.store.db.run('INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', `p9:bond-refresh:${quote.toLowerCase()}`, JSON.stringify({ next_block: number(next) }), Date.now());
    }
}
