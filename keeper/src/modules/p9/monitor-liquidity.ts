import { encodeAbiParameters, keccak256, parseAbiParameters, toHex, zeroAddress, isAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { P9Planner } from './planner.ts';
import type { LiquidityMonitor, PricePool } from './monitor.ts';
import { v4PoolId } from './monitor-twap-guard.ts';
import type { RouteCandidate, RouteCandidateSource } from './monitor-route.ts';

export type LiquidityBinding = { mode: 'v3' } | { mode: 'v4'; manager: Address };
/** Run B11 item 2: the candidate source enumerates QUOTE/USD pools on every configured venue, whatever the registered pools' kinds. */
export type CandidateSource = (quote: Address, usd: readonly Address[], block: bigint) => Promise<readonly RouteCandidateSource[]>;
/** The pool's Slot0 word and its liquidity word in PoolManager storage (`_pools[id]` at mapping slot 6; StateLibrary: liquidity at +3). */
const v4Slots = (poolId: Hex) => {
    const base = BigInt(keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [poolId, 6n])));
    return { slot0: toHex(base, { size: 32 }), liquidity: toHex(base + 3n, { size: 32 }) };
};
/** Explicit reader bindings: never guess arbitrary registered reader implementations.
 * V3/CL observes the registered TWAP window. V4 reads current L from StateLibrary.
 * Run B11 item 2 (A11 (b), (c), (e)): candidates come from every configured venue (v3 and Aerodrome CL factories at
 * every configured tier, hookless v4 pools from the PoolManager's `Initialize` logs), need no registered pool of the
 * same venue kind, and are each bound to the reader of their venue kind (`priceVenues` → `priceReader`) and verified
 * against their factory (or their recomputed v4 pool id) before any comparison.
 */
export class StandardLiquidityMonitor implements LiquidityMonitor {
    readonly planner: P9Planner;
    readonly readers: Readonly<Record<string, LiquidityBinding>>;
    readonly candidates: CandidateSource;
    constructor(planner: P9Planner, readers: Readonly<Record<string, LiquidityBinding>>, candidates: CandidateSource) {
        this.planner = planner; this.readers = readers; this.candidates = candidates;
    }
    private call<T>(to: Address, sig: string, name: string, args: readonly unknown[], block: bigint) { return this.planner.external<T>(to, sig, name, args, block); }
    async measure(pool: PricePool, block: bigint): Promise<bigint> {
        const binding = this.readers[pool.reader.toLowerCase()];
        if (!binding) throw Error(`liquidity reader binding missing: ${pool.reader}`);
        if (binding.mode === 'v4') {
            if (!isAddress(binding.manager) || binding.manager === zeroAddress || !pool.currentPriceOnly) throw Error('invalid current-price v4 binding');
            const raw = await this.call<Hex>(binding.manager, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [v4Slots(pool.poolId).liquidity], block);
            return BigInt(raw) & ((1n << 128n) - 1n);
        }
        if (pool.currentPriceOnly || !Number.isInteger(pool.twapWindow) || pool.twapWindow <= 0) throw Error('TWAP window required');
        const [, secondsPerLiquidity] = await this.call<readonly [bigint[], bigint[]]>(pool.pool,
            'function observe(uint32[]) view returns (int56[],uint160[])', 'observe', [[pool.twapWindow, 0]], block);
        if (secondsPerLiquidity.length !== 2) throw Error('partial liquidity observation');
        const delta = (secondsPerLiquidity[1]! - secondsPerLiquidity[0]! + (1n << 160n)) % (1n << 160n);
        if (delta === 0n) throw Error('zero liquidity observation interval');
        // OracleLibrary.consult uses maxUint160 / (delta <<32), not 2^128 directly.
        return BigInt(pool.twapWindow) * ((1n << 160n) - 1n) / (delta << 32n);
    }
    /**
     * The venue's registry approval and the reader bound to its kind, read once per venue per pass. A venue the
     * registry does not approve yields no candidate (as before); an approved venue whose reader has no binding in the
     * monitor file, or one bound to the wrong mode, is a configuration error, never a silent skip.
     */
    private async venue(venue: Address, kind: 'v3' | 'cl' | 'v4', block: bigint, cache: Map<string, Promise<{ reader: Address; currentPriceOnly: boolean } | null>>) {
        const key = venue.toLowerCase();
        if (!cache.has(key)) cache.set(key, (async () => {
            const r = this.planner.reader, reg = this.planner.addresses.quoteRegistry;
            const [approved, venueKind] = await r.call<readonly [boolean, Hex]>('QuoteRegistry', reg, 'priceVenues', [venue], block);
            if (!approved) return null;
            const reader = (await r.call<Address>('QuoteRegistry', reg, 'priceReader', [venueKind], block)).toLowerCase() as Address;
            const binding = this.readers[reader];
            if (!isAddress(reader) || reader === zeroAddress || !binding) throw Error(`liquidity reader binding missing for venue ${key} (reader ${reader})`);
            if (kind === 'v4' ? binding.mode !== 'v4' || binding.manager.toLowerCase() !== key : binding.mode !== 'v3') throw Error(`venue ${key} is bound to a reader of another mode`);
            return { reader, currentPriceOnly: await r.call<boolean>('QuoteRegistry', reg, 'isCurrentPriceOnly', [venueKind], block) };
        })());
        return cache.get(key)!;
    }
    async alternatives(quote: Address, registered: readonly PricePool[], usd: readonly Address[], block: bigint): Promise<RouteCandidate[]> {
        const q = quote.toLowerCase() as Address, usdSet = new Set(usd.map(u => u.toLowerCase()));
        const known = new Set(registered.flatMap(p => [p.pool.toLowerCase(), p.poolId.toLowerCase()]));
        // The registered route's TWAP window (its primary's), for measuring a TWAP-venue candidate the same way.
        const window = registered.find(p => !p.currentPriceOnly && p.twapWindow > 0)?.twapWindow ?? 0;
        const venues = new Map<string, Promise<{ reader: Address; currentPriceOnly: boolean } | null>>();
        const out: RouteCandidate[] = [];
        for (const c of await this.candidates(q, usd, block)) {
            const venueAddress = c.kind === 'v4' ? c.manager : c.factory;
            const bound = await this.venue(venueAddress, c.kind, block, venues);
            if (!bound) continue;
            if (c.kind === 'v4') {
                if (BigInt(c.currency0) >= BigInt(c.currency1)) throw Error('v4 candidate key is not sorted');
                const sides = [c.currency0.toLowerCase(), c.currency1.toLowerCase()];
                if (!sides.includes(q) || !sides.some(s => s !== q && usdSet.has(s))) throw Error('v4 candidate does not trade the quote against a USD quote');
                if (known.has(c.poolId.toLowerCase())) continue;
                // The pool id is the key's hash (hookless: hooks is the zero address), so the record cannot name another pool.
                if (v4PoolId({ currency0: c.currency0, currency1: c.currency1, fee: c.fee, tickSpacing: c.tickSpacing, hooks: zeroAddress }).toLowerCase() !== c.poolId.toLowerCase()) throw Error('v4 candidate pool id does not match its key');
                const raw = await this.call<Hex>(c.manager, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [v4Slots(c.poolId).liquidity], block);
                const quoteIsToken0 = sides[0] === q;
                out.push({ id: c.poolId.toLowerCase(), kind: 'v4', venue: c.manager.toLowerCase() as Address, reader: bound.reader, quoteIsToken0, usd: (quoteIsToken0 ? sides[1] : sides[0]) as Address,
                    tier: c.fee, liquidity: BigInt(raw) & ((1n << 128n) - 1n), poolId: c.poolId.toLowerCase() as Hex });
                continue;
            }
            if (known.has(c.pool.toLowerCase())) continue;
            const [t0, t1, factory] = await Promise.all([
                this.call<Address>(c.pool, 'function token0() view returns (address)', 'token0', [], block),
                this.call<Address>(c.pool, 'function token1() view returns (address)', 'token1', [], block),
                this.call<Address>(c.pool, 'function factory() view returns (address)', 'factory', [], block),
            ]);
            const sides = [t0.toLowerCase(), t1.toLowerCase()];
            if (factory.toLowerCase() !== c.factory.toLowerCase() || !sides.includes(q) || !sides.some(s => s !== q && usdSet.has(s))) throw Error('alternative pool pair/factory mismatch');
            const tier = Number(c.kind === 'v3' ? await this.call<number>(c.pool, 'function fee() view returns (uint24)', 'fee', [], block)
                : await this.call<number>(c.pool, 'function tickSpacing() view returns (int24)', 'tickSpacing', [], block));
            const confirmed = await this.call<Address>(c.factory, c.kind === 'v3' ? 'function getPool(address,address,uint24) view returns (address)' : 'function getPool(address,address,int24) view returns (address)', 'getPool', [t0, t1, tier], block);
            if (tier !== c.tier || confirmed.toLowerCase() !== c.pool.toLowerCase()) throw Error('alternative not factory-confirmed');
            const quoteIsToken0 = sides[0] === q, usdSide = (quoteIsToken0 ? sides[1] : sides[0]) as Address;
            // Measured as the registered route is (its TWAP window); a current-price route has no window: current in-range L.
            const liquidity = window > 0
                ? await this.measure({ reader: bound.reader, currentPriceOnly: false, kind: '0x', pool: c.pool, poolId: '0x', quoteIsToken0, usdDecimals: 0, twapWindow: window, minLiquidity: 0n }, block)
                : await this.call<bigint>(c.pool, 'function liquidity() view returns (uint128)', 'liquidity', [], block);
            out.push({ id: c.pool.toLowerCase(), kind: c.kind, venue: c.factory.toLowerCase() as Address, reader: bound.reader, quoteIsToken0, usd: usdSide, tier, liquidity, pool: c.pool.toLowerCase() as Address });
        }
        return out;
    }
}
