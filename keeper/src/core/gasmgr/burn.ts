import type { Store } from "../store/index.ts";
import type { ReadRpc } from "../rpc/multicall.ts";
import { setRuntime } from "../api/observations.ts";
/** F-2 (step 3b): ordered by the indexed time, so only the last day's inclusions are read (ORDER BY id scanned them all). */
export const BURN_MISSING_SQL = `SELECT j.hash,j.updated_at FROM tx_journal j
    LEFT JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
    WHERE j.state='included' AND j.updated_at>=? AND r.key IS NULL ORDER BY j.updated_at,j.id LIMIT 100`;
export const BURN_COSTS_SQL = "SELECT value FROM keeper_runtime WHERE at>=? AND key LIKE 'gas-cost:%' AND json_extract(value,'$.at')>=?";
/** Actual receipt cost, never simulated gas limits. History younger than a day
 * cannot establish two days of burn and is reported unknown during warm-up. */
export async function dailyBurn(store: Store, rpc: ReadRpc, chainId: number, now = Date.now()): Promise<number | null> {
    if (chainId !== 5042)
        return null; // Arc native gas uses USDC units.
    const missing = store.db.all<{
        hash: string;
        updated_at: number;
    }>(BURN_MISSING_SQL, now - 86400000);
    for (const row of missing) {
        const receipt = await rpc.request("eth_getTransactionReceipt", [row.hash]) as {
            transactionHash?: string;
            gasUsed?: string;
            effectiveGasPrice?: string;
        } | null;
        if (!receipt || receipt.transactionHash?.toLowerCase() !== row.hash.toLowerCase() || !/^0x[0-9a-f]+$/i.test(receipt.gasUsed ?? "") || !/^0x[0-9a-f]+$/i.test(receipt.effectiveGasPrice ?? ""))
            continue;
        setRuntime(store, `gas-cost:${row.hash}`, { wei: String(BigInt(receipt.gasUsed!) * BigInt(receipt.effectiveGasPrice!)), at: row.updated_at }, now);
    }
    const oldest = store.db.get<{
        at: number | null;
    }>("SELECT min(created_at) at FROM tx_journal")!.at;
    if (oldest === null || now - oldest < 86400000)
        return null;
    const unresolved = store.db.get<{
        n: number;
    }>(`SELECT count(*) n FROM tx_journal j LEFT JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
    WHERE j.state='included' AND j.updated_at>=? AND r.key IS NULL`, now - 86400000)!.n;
    if (unresolved)
        return null;
    // F-2 (step 3b): a gas cost is written at or after its journal row's time, so `at` (indexed) bounds the scan to the last day.
    const costs = store.db.all<{
        value: string;
    }>(BURN_COSTS_SQL, now - 86400000, now - 86400000);
    return Number(costs.reduce((sum, row) => sum + BigInt((JSON.parse(row.value) as {
        wei: string;
    }).wei), 0n)) / 1e18;
}
