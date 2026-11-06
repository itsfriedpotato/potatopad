import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { JournalRow } from '../../core/journal/index.ts';
import { heldRows, holdRows, journalSeq, registerSeqConsumer, seqMark, setSeqMark } from '../../core/journal/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import type { P9Module } from './module.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { alertText, raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
/** F-2 (step 3b): the P9 receipt reconciler's journal high-water consumer and its per-pass query. */
export const P9_RECEIPTS_CONSUMER = 'p9-receipts';
export const P9_RECEIPTS_SQL = `SELECT j.* FROM tx_journal j
      WHERE j.seq>? AND j.seq<=? AND j.module='p9' AND j.state='included' AND j.kind IN ('crankBuy','crankLiquidity')
      AND NOT EXISTS(SELECT 1 FROM keeper_runtime r WHERE r.key='p9:receipt:'||j.id)
      ORDER BY j.seq LIMIT 100`;
/** Retry-safe receipt scheduling survives a process exit after inclusion. */
export async function reconcileP9Receipts(store: Store, module: P9Module): Promise<number> {
    // F-2 (step 3b): rows changed since the high-water mark only. A row that resolves later (an older pending row
    // included afterwards) is stamped with a newer seq. Review round 1 (R4): a row that fails goes on this consumer's
    // hold list and is retried every pass; the mark moves on (it never pins retention), and retention keeps held rows.
    registerSeqConsumer(store, P9_RECEIPTS_CONSUMER);
    const from = seqMark(store, P9_RECEIPTS_CONSUMER), top = journalSeq(store.db);
    const held = heldRows(store, P9_RECEIPTS_CONSUMER);
    const fresh = top > from ? store.db.all<JournalRow & { seq: number }>(P9_RECEIPTS_SQL, from, top) : [];
    const retry = held.length ? store.db.all<JournalRow & { seq: number }>(`SELECT j.* FROM tx_journal j WHERE j.id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS(SELECT 1 FROM keeper_runtime r WHERE r.key='p9:receipt:'||j.id) ORDER BY j.seq LIMIT 100`, JSON.stringify(held)) : [];
    const rows = [...retry, ...fresh.filter(r => !held.includes(r.id))];
    const failed = new Set<number>();
    let processed = 0;
    for (const row of rows) {
        // One row that cannot be reconciled (receipt orphaned by a reorg, launch never recorded) is
        // alerted and retried next pass; it never stops discovery, quarantine and planning for every
        // launch (review 2026-10-06c).
        try {
            if (await reconcileOne(store, module, row))
                processed++;
            store.db.run("UPDATE alerts SET state='resolved' WHERE key=? AND state='firing'", `p9-receipt:${row.id}`);
        }
        catch (error) {
            failed.add(row.id);
            raiseAlert(store, nullLogger, `p9-receipt:${row.id}`, 'warn', { journalId: row.id, hash: row.hash, block: row.block, error: alertText(error) });
        }
    }
    // Held rows not retried this pass (more than 100) stay held; retried ones stay only if they failed again.
    const retried = new Set(retry.map(r => r.id));
    holdRows(store, P9_RECEIPTS_CONSUMER, [...held.filter(id => !retried.has(id) && store.db.get("SELECT 1 FROM tx_journal WHERE id=?", id)), ...failed]);
    if (top > from)
        setSeqMark(store, P9_RECEIPTS_CONSUMER, fresh.length === 100 ? fresh.at(-1)!.seq : top);
    return processed;
}
async function reconcileOne(store: Store, module: P9Module, row: JournalRow): Promise<boolean> {
    const proof = JSON.parse(row.proof);
    const token = JSON.parse(proof[0]?.semantic ?? '{}').match?.token as Address | undefined;
    // H22c: a launch quarantined after its crank was included still has its receipt scheduled
    // (bookkeeping only, no send), from its recorded or quarantined record; never a wedge.
    const launch = token === undefined ? undefined : module.planner.store.record(token);
    if (!launch)
        throw Error('included P9 crank has no registered launch');
    const scheduleKey = `p9:receipt-block:${launch.token}:${row.kind}`;
    const latest = getRuntime<number>(store, scheduleKey);
    if (latest !== undefined && latest >= row.block!) {
        setRuntime(store, `p9:receipt:${row.id}`, true);
        return true;
    }
    const receipt = await module.planner.reader.rpc.request<(ReceiptLike & {
        transactionHash: string;
    }) | null>('eth_getTransactionReceipt', [row.hash]);
    if (!receipt || receipt.transactionHash.toLowerCase() !== row.hash.toLowerCase() ||
        BigInt(receipt.blockNumber) !== BigInt(row.block!))
        throw Error('P9 included receipt unavailable or changed');
    await module.receipt({ module: row.module, kind: row.kind, to: row.to_addr as Address,
        data: row.calldata as `0x${string}`, targets: JSON.parse(row.targets), proof }, receipt, launch);
    setRuntime(store, scheduleKey, row.block);
    setRuntime(store, `p9:receipt:${row.id}`, true);
    return true;
}
