import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { JournalRow } from '../../core/journal/index.ts';
import type { ReceiptLike } from '../../core/verify/index.ts';
import type { P9Module } from './module.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
/** Retry-safe receipt scheduling survives a process exit after inclusion. */
export async function reconcileP9Receipts(store: Store, module: P9Module): Promise<number> {
    // Pending older rows can resolve later, so the cursor is per processed ID, not a high-water mark.
    const rows = store.db.all<JournalRow>(`SELECT j.* FROM tx_journal j
      WHERE j.module='p9' AND j.state='included' AND j.kind IN ('crankBuy','crankLiquidity')
      AND NOT EXISTS(SELECT 1 FROM keeper_runtime r WHERE r.key='p9:receipt:'||j.id)
      ORDER BY j.id LIMIT 100`);
    let processed = 0;
    for (const row of rows) {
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
            processed++;
            continue;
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
        processed++;
    }
    return processed;
}
