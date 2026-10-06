import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, toFunctionSelector, keccak256 } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import type { ReadRpc } from '../../core/rpc/multicall.ts';
import { Pricer, quotePerToken } from '../../core/pricer/index.ts';
import { QUOTES } from './buckets.ts';
import { PORTALS, ZERO } from './discover.ts';
export const ARC_V3_FACTORY: Address = '0xf0db7b58379503491d857db50ac9ece64c653918';
export const USDC: Address = '0x3600000000000000000000000000000000000000';
const TIERS = [[100, 1], [500, 10], [3000, 60], [10000, 200]] as const;
/** Canonical pool discovery, adapted from the repository's read-only legacy
 * price.mjs. Price disagreements choose lowest rather than blocking the quote.
 * USD here is the protocol's native-USDC accounting unit, not a fiat peg oracle. */
export async function onchainQuotePrices(rpc: ReadRpc, asset: Address, block: number): Promise<number[]> {
    const quote = QUOTES[asset.toLowerCase()];
    if (!quote)
        throw new Error('unknown quote metadata');
    if (!Number.isSafeInteger(block) || block < 0)
        throw new Error('pinned block required');
    const call = async (to: Address, sig: string, args: Hex = '0x') => {
        const raw = await rpc.request('eth_call', [{ to, data: (toFunctionSelector(sig) + args.slice(2)) as Hex }, '0x' + block.toString(16)]);
        if (typeof raw !== 'string')
            throw new Error('quote read unavailable');
        return raw as Hex;
    };
    if (asset.toLowerCase() === USDC) {
        // Check the actual deployed native-USDC ERC20 scale before unit pricing.
        const [dec] = decodeAbiParameters(parseAbiParameters('uint8'), await call(USDC, 'decimals()'));
        if (dec !== 6)
            throw new Error('native USDC scale mismatch');
        return [1];
    }
    const prices: number[] = [];
    for (const [fee] of TIERS) {
      try {
        const [pool] = decodeAbiParameters(parseAbiParameters('address'), await call(ARC_V3_FACTORY, 'getPool(address,address,uint24)', encodeAbiParameters(parseAbiParameters('address,address,uint24'), [asset, USDC, fee])));
        if (pool.toLowerCase() === ZERO)
            continue;
        const [a0] = decodeAbiParameters(parseAbiParameters('address'), await call(pool, 'token0()'));
        const [a1] = decodeAbiParameters(parseAbiParameters('address'), await call(pool, 'token1()'));
        const [actualFee] = decodeAbiParameters(parseAbiParameters('uint24'), await call(pool, 'fee()'));
        const expected = [asset.toLowerCase(), USDC].sort();
        if (a0.toLowerCase() !== expected[0] || a1.toLowerCase() !== expected[1] || actualFee !== fee)
            throw new Error('factory/pool identity mismatch');
        const [liq] = decodeAbiParameters(parseAbiParameters('uint128'), await call(pool, 'liquidity()'));
        const [held] = decodeAbiParameters(parseAbiParameters('uint256'), await call(USDC, 'balanceOf(address)', encodeAbiParameters(parseAbiParameters('address'), [pool])));
        const [sqrt] = decodeAbiParameters(parseAbiParameters('uint160'), await call(pool, 'slot0()'));
        if (liq > 0n && held > 0n && sqrt > 0n)
            prices.push(quotePerToken(sqrt, asset, USDC, quote.decimals, 6));
      } catch { /* One unreadable/unverified candidate cannot erase earlier verified prices. */ }
    }
    let view:Address;
    try { [view] = decodeAbiParameters(parseAbiParameters('address'), await call(PORTALS[0]!, 'stateView()')); } catch { return prices; }
    if (view === ZERO)
        return prices;
    for (const counter of [{ asset: USDC, decimals: 6 }, { asset: ZERO, decimals: 18 }])
        for (const [fee, spacing] of TIERS) {
          try {
            const [a0, a1] = [asset.toLowerCase() as Address, counter.asset].sort() as [
                Address,
                Address
            ];
            const poolId = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [a0, a1, fee, spacing, ZERO]));
            const encoded = encodeAbiParameters(parseAbiParameters('bytes32'), [poolId]);
            const [sqrt, , , actualFee] = decodeAbiParameters(parseAbiParameters('uint160,int24,uint24,uint24'), await call(view, 'getSlot0(bytes32)', encoded));
            if (sqrt === 0n)
                continue;
            if (actualFee !== fee)
                throw new Error('v4 pool key fee mismatch');
            const [liquidity] = decodeAbiParameters(parseAbiParameters('uint128'), await call(view, 'getLiquidity(bytes32)', encoded));
            if (liquidity > 0n)
                prices.push(quotePerToken(sqrt, asset, counter.asset, quote.decimals, counter.decimals));
          } catch { /* Try every independent canonical venue before falling back. */ }
        }
    return prices;
}
/** Runtime factory: every asset tries actual canonical onchain pools first.
 * Pin callback should return the current observed head (same as the census). */
export function createQuotePricer(store: Store, rpc: ReadRpc, pin: () => number, now = Date.now): Pricer {
    let cachedBlock: number | undefined;
    const prices = new Map<string, Promise<number[]>>();
    return new Pricer(store, { onchain: asset => {
            const block = pin();
            if (cachedBlock !== block) {
                prices.clear();
                cachedBlock = block;
            }
            const key = asset.toLowerCase();
            if (!prices.has(key))
                prices.set(key, onchainQuotePrices(rpc, asset, block));
            return prices.get(key)!;
        }, now });
}
