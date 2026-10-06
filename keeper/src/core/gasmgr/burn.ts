import type { Store } from "../store/index.ts";
import type { ReadRpc } from "../rpc/multicall.ts";
import { setRuntime } from "../api/observations.ts";
/** Actual receipt cost, never simulated gas limits. History younger than a day
 * cannot establish two days of burn and is reported unknown during warm-up. */
export async function dailyBurn(store: Store, rpc: ReadRpc, chainId: number, now = Date.now()): Promise<number | null> {
    if (chainId !== 5042)
        return null; // Arc native gas uses USDC units.
    const missing = store.db.all<{
        hash: string;
        updated_at: number;
    }>(`SELECT j.hash,j.updated_at FROM tx_journal j
    LEFT JOIN keeper_runtime r ON r.key='gas-cost:'||j.hash
    WHERE j.state='included' AND j.updated_at>=? AND r.key IS NULL ORDER BY j.id LIMIT 100`, now - 86400000);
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
    const costs = store.db.all<{
        value: string;
    }>("SELECT value FROM keeper_runtime WHERE key LIKE 'gas-cost:%' AND json_extract(value,'$.at')>=?", now - 86400000);
    return Number(costs.reduce((sum, row) => sum + BigInt((JSON.parse(row.value) as {
        wei: string;
    }).wei), 0n)) / 1e18;
}
