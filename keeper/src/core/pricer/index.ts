import { encodeAbiParameters, decodeAbiParameters, parseAbiParameters, keccak256, toFunctionSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../store/index.ts';
import type { ReadRpc } from '../rpc/multicall.ts';
export const PRICE_TTL_MS = 86400000;
export interface PriceObservation {
    price: number;
    at: number;
    source: 'pool' | 'defillama' | 'last-good';
}
export interface PriceSources {
    onchain: (asset: Address) => Promise<number[]>;
    defillama?: (asset: Address) => Promise<{
        price: number;
        at: number;
    } | undefined>;
    now?: () => number;
}
/** Source order is deliberate; disagreements within onchain samples take the
 * lowest positive result. Errors advance one asset to its own next source. */
export class Pricer {
    readonly store: Store;
    readonly sources: PriceSources;
    constructor(store: Store, sources: PriceSources) { this.store = store; this.sources = sources; }
    async resolve(asset: Address): Promise<PriceObservation | undefined> {
        const now = (this.sources.now ?? Date.now)(), key = asset.toLowerCase();
        try {
            const observations = (await this.sources.onchain(asset)).filter(v => Number.isFinite(v) && v > 0);
            if (observations.length)
                return this.save(key, Math.min(...observations), now, 'pool');
        }
        catch { /* An unavailable pool affects only this asset. */ }
        try {
            const p = await (this.sources.defillama ?? defillamaPrice)(asset);
            if (p && Number.isFinite(p.price) && p.price > 0 && p.at <= now && now - p.at <= PRICE_TTL_MS)
                return this.save(key, p.price, p.at, 'defillama');
        }
        catch { /* Last good is bounded; absence is not zero-price evidence. */ }
        const p = this.store.db.get<{
            price: number;
            at: number;
        }>("SELECT price,at FROM prices WHERE asset=? AND source IN ('pool','defillama') AND at>=? AND at<=? ORDER BY at DESC LIMIT 1", key, now - PRICE_TTL_MS, now);
        return p ? { ...p, source: 'last-good' } : undefined;
    }
    private save(asset: string, price: number, at: number, source: 'pool' | 'defillama'): PriceObservation {
        this.store.db.run(`INSERT INTO prices(asset,source,price,at) VALUES(?,?,?,?) ON CONFLICT(asset,source) DO UPDATE SET price=excluded.price,at=excluded.at`, asset, source, price, at);
        return { price, at, source };
    }
}
export async function defillamaPrice(asset: Address): Promise<{
    price: number;
    at: number;
} | undefined> {
    const key = 'arc:' + asset.toLowerCase();
    const r = await fetch('https://coins.llama.fi/prices/current/' + key, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!r.ok)
        throw new Error('price HTTP ' + r.status);
    const data = await r.json() as {
        coins?: Record<string, {
            price?: unknown;
            timestamp?: unknown;
        }>;
    };
    const p = data.coins?.[key];
    return typeof p?.price === 'number' && typeof p.timestamp === 'number' ? { price: p.price, at: p.timestamp * 1000 } : undefined;
}
export const POOL_MANAGER: Address = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
const Q96 = 2n ** 96n;
export function quotePerToken(sqrtPriceX96: bigint, token: Address, quote: Address, tokenDecimals: number, quoteDecimals: number): number {
    if (sqrtPriceX96 <= 0n || sqrtPriceX96 >= 2n ** 160n)
        throw new Error('invalid sqrt price');
    if (!Number.isInteger(tokenDecimals) || !Number.isInteger(quoteDecimals) || tokenDecimals < 0 || quoteDecimals < 0 || tokenDecimals > 36 || quoteDecimals > 36)
        throw new Error('invalid decimals');
    const ratio = Number(sqrtPriceX96) ** 2 / Number(Q96) ** 2;
    return (BigInt(token) < BigInt(quote) ? ratio : 1 / ratio) * 10 ** (tokenDecimals - quoteDecimals);
}
/** Read slot0 using the PoolManager mapping slot6 documented and implemented
 * by v4 StateLibrary. Consumers provide the already bound poolId, never a URL. */
export async function readSqrtPrice(rpc: ReadRpc, poolId: Hex, block: number): Promise<bigint> {
    if (!Number.isSafeInteger(block) || block < 0)
        throw new Error('pinned block required');
    const slot = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [poolId, 6n]));
    const data = (toFunctionSelector('extsload(bytes32)') + encodeAbiParameters(parseAbiParameters('bytes32'), [slot]).slice(2)) as Hex;
    const raw = await rpc.request('eth_call', [{ to: POOL_MANAGER, data }, '0x' + block.toString(16)]);
    if (typeof raw !== 'string')
        throw new Error('slot0 unavailable');
    const word = decodeAbiParameters(parseAbiParameters('uint256'), raw as Hex)[0];
    const sqrt = word & ((1n << 160n) - 1n);
    if (sqrt === 0n)
        throw new Error('uninitialized pool');
    return sqrt;
}
/** Reserve is a separately measured quote amount, not a virtual-liquidity
 * extrapolation. A failed reserve read cannot authorize the dust exception. */
export function tokenSideValue(raw: bigint, decimals: number, spotUsd: number | undefined, reserveUsd: number | undefined, quoteSideUsd: number): {
    usd: number;
    floorEligible: boolean;
} {
    if (raw < 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !Number.isFinite(quoteSideUsd) || quoteSideUsd < 0)
        throw new Error('invalid token valuation');
    if (raw === 0n || spotUsd === undefined || reserveUsd === undefined || !Number.isFinite(spotUsd) || !Number.isFinite(reserveUsd) || spotUsd <= 0 || reserveUsd <= 0)
        return { usd: 0, floorEligible: false };
    const spot = Number(raw) / 10 ** decimals * spotUsd;
    return { usd: Math.max(0, Math.min(spot, reserveUsd, 3 * quoteSideUsd)), floorEligible: spot > 0 };
}
