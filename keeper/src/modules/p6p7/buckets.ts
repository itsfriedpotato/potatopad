import type { Address } from "viem";
import type { Launch } from "../../core/registry/index.ts";
export interface Quote {
    symbol: string;
    decimals: number;
    priceSource: string;
}
/** Metadata only. Historical prices are never silently reused as live prices. */
export const QUOTES: Readonly<Record<string, Quote>> = {
    "0x3600000000000000000000000000000000000000": { symbol: "USDC", decimals: 6, priceSource: "USD" },
    "0xece5ca8bf9220718e5727754026757512212cb3c": { symbol: "ARGUS", decimals: 18, priceSource: "pool" },
    "0x0bffa97f774824e9da843699aedd2835cb1b8022": { symbol: "ARCASH", decimals: 18, priceSource: "pool" },
    "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1": { symbol: "EURC", decimals: 6, priceSource: "defillama" },
    "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": { symbol: "cirBTC", decimals: 8, priceSource: "defillama" },
    "0x128cc466b61f542da60c70e3aa11c10e19b84edb": { symbol: "WETH", decimals: 18, priceSource: "defillama" },
    "0x178b01f61cbea1d2a5581fe1621be607835ec349": { symbol: "XAUM", decimals: 18, priceSource: "defillama" },
};
export const BUCKET_NAMES = ["collectable", "unallocated", "creatorCredit", "holderReserve", "parkedPrincipal"] as const;
export type BucketName = typeof BUCKET_NAMES[number];
export type Buckets = Record<BucketName, bigint | null>;
export interface RawState {
    launch: Launch;
    collect0: bigint | null;
    collect1: bigint | null;
    balanceQuote: bigint | null;
    accountedQuote: bigint | null;
    balanceToken: bigint | null;
    accountedToken: bigint | null;
    creatorQuote: bigint | null;
    creatorToken: bigint | null;
    holderReserve: bigint | null;
    principalQuote: bigint | null;
    failures: string[];
}
export const subtract = (balance: bigint | null, accounted: bigint | null): bigint | null => balance === null || accounted === null ? null : balance > accounted ? balance - accounted : 0n;
export function buckets(s: RawState): Buckets {
    return { collectable: BigInt(s.launch.quote) < BigInt(s.launch.token) ? s.collect0 : s.collect1,
        unallocated: subtract(s.balanceQuote, s.accountedQuote), creatorCredit: s.creatorQuote, holderReserve: s.holderReserve, parkedPrincipal: s.principalQuote };
}
export function usd(raw: bigint | null, asset: Address, prices: Readonly<Record<string, number>>): number | null {
    if (raw === null)
        return null;
    if (raw === 0n)
        return 0;
    const q = QUOTES[asset.toLowerCase()], p = prices[asset.toLowerCase()];
    if (!q || p === undefined || !Number.isFinite(p) || p < 0)
        return null;
    const v = Number(raw) / 10 ** q.decimals * p;
    return Number.isFinite(v) ? v : null;
}
export function summarize(states: RawState[], prices: Readonly<Record<string, number>>) {
    const sums = Object.fromEntries(BUCKET_NAMES.map(k => [k, 0])) as Record<BucketName, number>;
    const unknown = Object.fromEntries(BUCKET_NAMES.map(k => [k, 0])) as Record<BucketName, number>;
    let tokenOnly = 0;
    for (const s of states) {
        const b = buckets(s);
        if ((subtract(s.balanceToken, s.accountedToken) ?? 0n) > 0n)
            tokenOnly++;
        for (const k of BUCKET_NAMES) {
            const v = usd(b[k], k === "holderReserve" ? s.launch.payout : s.launch.quote, prices);
            if (v === null)
                unknown[k]++;
            else
                sums[k] += v;
        }
    }
    return { launches: states.length, usd: sums, unknown, tokenSideLaunches: tokenOnly,
        // Principal is informational; holder reserve is separately reported.
        backlogUSD: sums.collectable + sums.unallocated + sums.creatorCredit,
        complete: BUCKET_NAMES.every(k => unknown[k] === 0) };
}
