import type { Address } from 'viem';
import { TRANSFER } from './crawler.ts';
import { USDC, NATIVE } from './constants.ts';
import type { LedgerLog } from './types.ts';
/** Arc ERC20/native shadow events are matched one-to-one inside the same tx by
 * participants and exact native18 amount. Unpaired native transfers remain. */
export function arcTransfers(logs: LedgerLog[]) {
    const seen = new Set<string>(), rows = logs.filter(l => { const key = l.transactionHash.toLowerCase() + ':' + BigInt(l.logIndex); if (seen.has(key))
        return false; seen.add(key); return true; }).map(l => {
        if (l.topics[0] !== TRANSFER || ![USDC, NATIVE].includes(l.address.toLowerCase() as Address) || l.topics.length !== 3 || !/^0x[0-9a-f]{64}$/i.test(l.data))
            throw Error('malformed Arc transfer');
        const erc = l.address.toLowerCase() === USDC, raw = BigInt(l.data) * (erc ? 1000000000000n : 1n);
        return { tx: l.transactionHash.toLowerCase(), from: ('0x' + l.topics[1]!.slice(-40)).toLowerCase(), to: ('0x' + l.topics[2]!.slice(-40)).toLowerCase(), raw18: raw.toString(), index: Number(BigInt(l.logIndex)), erc, pair: null as number | null };
    }).sort((a, b) => a.index - b.index);
    const shadows = new Set<number>();
    for (const row of rows.filter(r => r.erc)) {
        const index = rows.findIndex((r, i) => !r.erc && !shadows.has(i) && r.tx === row.tx && r.from === row.from && r.to === row.to && r.raw18 === row.raw18);
        if (index >= 0) {
            shadows.add(index);
            row.pair = rows[index]!.index;
        }
    }
    return rows.filter((_, i) => !shadows.has(i));
}
