import { decodeAbiParameters, parseAbiParameters } from "viem";
import type { Launch } from "../../core/registry/index.ts";
import { MulticallReader } from "../../core/rpc/multicall.ts";
import type { ReadResult } from "../../core/rpc/multicall.ts";
import type { RawState } from "./buckets.ts";
import { arg, ZERO } from "./discover.ts";
/** Reads never substitute events or accounted totals for balances. A reverted
 * subcall is retried once alone; a persistent failure stays null with evidence. */
export async function readStates(reader: MulticallReader, launches: Launch[], block: number, onBatch?: (states: RawState[]) => void | Promise<void>): Promise<RawState[]> {
    const out: RawState[] = [];
    for (let start = 0; start < launches.length; start += 40) {
        const ls = launches.slice(start, start + 40);
        const cheap = ls.flatMap(l => [
            { target: l.quote, data: arg("0x70a08231", l.splitter) }, { target: l.splitter, data: "0x66c179ce" as const },
            { target: l.token, data: arg("0x70a08231", l.splitter) }, { target: l.splitter, data: "0x4118793a" as const },
            { target: l.splitter, data: arg("0x46474a93", l.creator) }, { target: l.splitter, data: arg("0x312207f2", l.creator) },
            { target: l.splitter, data: "0x622d9efd" as const },
            { target: l.payout, data: arg("0x70a08231", l.tracker) },
        ]);
        const rows = await reader.read(cheap, block);
        // Zero tracker is a genuine absence, not a failed read at address(0).
        for (let i = 0; i < rows.length; i++)
            if (!rows[i]!.success && !(i % 8 === 7 && ls[Math.floor(i / 8)]!.tracker === ZERO))
                rows[i] = (await reader.read([cheap[i]!], block))[0]!;
        const collectCalls = ls.map(l => ({ target: l.locker, data: "0xe5225381" as const }));
        const col = await reader.read(collectCalls, block, true);
        for (let i = 0; i < col.length; i++)
            if (!col[i]!.success)
                col[i] = (await reader.read([collectCalls[i]!], block, true))[0]!;
        ls.forEach((launch, i) => {
            const failures: string[] = [];
            const value = (r: ReadResult | undefined, label: string): bigint | null => {
                try {
                    if (!r?.success)
                        throw new Error();
                    return decodeAbiParameters(parseAbiParameters("uint256"), r.data)[0];
                }
                catch {
                    failures.push(label);
                    return null;
                }
            };
            let collect0: bigint | null = null, collect1: bigint | null = null;
            try {
                if (!col[i]?.success)
                    throw new Error();
                [collect0, collect1] = decodeAbiParameters(parseAbiParameters("uint256,uint256"), col[i]!.data);
            }
            catch {
                failures.push("collect");
            }
            const r = rows.slice(i * 8, i * 8 + 8);
            out.push({ launch, collect0, collect1, balanceQuote: value(r[0], "balanceQuote"), accountedQuote: value(r[1], "accountedQuote"), balanceToken: value(r[2], "balanceToken"), accountedToken: value(r[3], "accountedToken"), creatorQuote: value(r[4], "creatorQuote"), creatorToken: value(r[5], "creatorToken"), principalQuote: value(r[6], "principalQuote"), holderReserve: launch.tracker === ZERO ? 0n : value(r[7], "holderReserve"), failures });
        });
        if (onBatch)
            await onBatch(out.slice(start));
    }
    return out;
}
