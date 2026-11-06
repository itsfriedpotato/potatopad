import type { Address, Hex } from 'viem';
import { TOPICS, TREASURY, NATIVE } from './constants.ts';
import type { Binding, LedgerLog, Posting } from './types.ts';
export function postings(log: LedgerLog, b: Binding): Posting[] {
    if (log.address.toLowerCase() !== b.emitter)
        throw Error('ledger emitter mismatch');
    const topic = log.topics[0], out: Posting[] = [];
    const shape = (topics: number, words: number) => { if (log.topics.length !== topics || log.data.length !== 2 + 64 * words)
        throw Error('ledger event ABI shape mismatch'); };
    const word = (i: number) => BigInt('0x' + log.data.slice(2 + i * 64, 66 + i * 64));
    const address = (i: number) => { const t = log.topics[i]; if (!t || !/^0x0{24}[0-9a-f]{40}$/i.test(t))
        throw Error('invalid indexed ledger address'); return ('0x' + t.slice(-40)).toLowerCase() as Address; };
    const add = (asset: Address, raw: bigint, category: string, decimals?: number, note?: string) => { out.push({ asset, raw: raw.toString(), category, source: b.parent ?? b.emitter, tx: log.transactionHash, index: Number(BigInt(log.logIndex)), block: Number(BigInt(log.blockNumber)), ...(decimals === undefined ? {} : { decimals }), ...(note ? { note } : {}) }); };
    if (b.kind === 'tracker') {
        if (topic !== TOPICS.PAID)
            return out;
        shape(3, 1);
        address(1);
        add(b.quote, word(0), address(2) === TREASURY ? 'holders-to-treasury' : 'holders-paid');
        return out;
    }
    if (b.kind === 'escrow') {
        if (topic !== TOPICS.DIVC)
            return out;
        shape(2, 3);
        address(1);
        if (word(2) > 1n)
            throw Error('invalid dividend fallback flag');
        add(b.quote, word(0), 'holders-paid-quote-obligation', undefined, 'paid payout token amount differs; quote obligation is separately labelled');
        return out;
    }
    if (b.kind === 'p8') {
        if (topic !== TOPICS.QFT)
            return out;
        shape(1, 4);
        if (word(2) > 1n || word(3) > 1n)
            throw Error('invalid P8 bool');
        add(b.quote, word(0), 'p8-fee-booked', undefined, 'gross fee event; escrow allocation/reclassification cannot be derived from this event alone');
        add(b.quote, word(1), 'p8-surcharge');
        return out;
    }
    if (b.kind === 'v3-processor' || b.kind === 'v3-locker') {
        if (topic === (b.kind === 'v3-processor' ? TOPICS.PAYOUT : TOPICS.QPAID)) {
            shape(2, 1);
            add(NATIVE, word(0), address(1) === TREASURY ? 'treasury' : 'creators-paid', 18);
        }
        else if (b.kind === 'v3-locker' && topic === TOPICS.TFB) {
            shape(1, 1);
            add(b.token, word(0), 'burn-token', 18);
        }
        return out;
    }
    if (b.kind === 'p9') {
        if (topic !== TOPICS.FEEBOOKED)
            return out;
        shape(2, 7);
        const detail = JSON.parse(b.detail) as {
            poolId: Hex;
        };
        if (log.topics[1]?.toLowerCase() !== detail.poolId.toLowerCase())
            throw Error('P9 pool mismatch');
        if (word(0) > 1n || word(1) > 1n)
            throw Error('invalid FeeBooked bool');
        add(b.quote, word(2), 'p9-fee-booked');
        add(b.quote, word(3), 'p9-to-escrow');
        add(b.quote, word(4), 'p9-to-router');
        add(b.quote, word(5), 'p9-reclassified');
        add(b.quote, word(6), 'p9-surcharge');
        return out; // Components intentionally never summed with gross fee.
    }
    if (b.kind !== 'splitter')
        return out;
    if (topic === TOPICS.PAID || topic === TOPICS.ACCRUED) {
        shape(3, 1);
        const to = address(1), asset = address(2);
        if (topic === TOPICS.ACCRUED)
            add(asset, word(0), 'creators-accrued');
        else if (to === TREASURY)
            add(asset, word(0), 'treasury');
    }
    else if (topic === TOPICS.DIVF || topic === TOPICS.DIVU) {
        shape(2, 1);
        add(address(1), word(0), topic === TOPICS.DIVF ? 'holders-funded' : 'holders-delivered-unsynced');
    }
    else if (topic === TOPICS.BURNED) {
        shape(1, 1);
        add(b.token, word(0), 'burn-token', 18);
    }
    else if (topic === TOPICS.PDEL) {
        shape(1, 3);
        add(b.quote, word(0), 'liquidity-quote');
        add(b.token, word(1), 'liquidity-token', 18);
    }
    else if (topic === TOPICS.NETTED) {
        shape(1, 5);
        if (word(0) > 1n || word(4) > 1n || word(3) >= (1n << 160n))
            throw Error('invalid netting ABI');
        add(b.quote, word(3), 'netting-sqrt-price-x96', undefined, 'price evidence only; not a fee amount');
    }
    return out;
}
