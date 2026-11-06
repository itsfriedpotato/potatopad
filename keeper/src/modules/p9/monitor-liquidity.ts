import { encodeAbiParameters, keccak256, parseAbiParameters, toHex, zeroAddress, isAddress } from 'viem';
import type { Address } from 'viem';
import type { P9Planner } from './planner.ts';
import { poolIdentity } from './monitor.ts';
import type { LiquidityMonitor, PricePool } from './monitor.ts';

export type LiquidityBinding = { mode: 'v3' } | { mode: 'v4'; manager: Address };
export interface AlternativePool { pool: Address; factory: Address; kind: 'v3' | 'cl'; comparableTo: string }
/** Explicit reader bindings: never guess arbitrary registered reader implementations.
 * V3/CL observes the registered TWAP window. V4 reads current L from StateLibrary.
 * Candidate providers may enumerate factory events, but each candidate is verified
 * against its factory and the registered token pair before liquidity comparison.
 */
export class StandardLiquidityMonitor implements LiquidityMonitor {
    readonly planner: P9Planner;
    readonly readers: Readonly<Record<string, LiquidityBinding>>;
    readonly candidates: (quote: Address, block: bigint) => Promise<readonly AlternativePool[]>;
    constructor(planner: P9Planner, readers: Readonly<Record<string, LiquidityBinding>>,
        candidates: (quote: Address, block: bigint) => Promise<readonly AlternativePool[]>) {
        this.planner = planner; this.readers = readers; this.candidates = candidates;
    }
    async measure(pool: PricePool, block: bigint): Promise<bigint> {
        const binding = this.readers[pool.reader.toLowerCase()];
        if (!binding) throw Error(`liquidity reader binding missing: ${pool.reader}`);
        if (binding.mode === 'v4') {
            if (!isAddress(binding.manager) || binding.manager === zeroAddress || !pool.currentPriceOnly) throw Error('invalid current-price v4 binding');
            const base = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [pool.poolId, 6n]));
            const raw = await this.planner.external<`0x${string}`>(binding.manager, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [toHex(BigInt(base) + 3n, { size: 32 })], block);
            return BigInt(raw) & ((1n << 128n) - 1n);
        }
        if (pool.currentPriceOnly || !Number.isInteger(pool.twapWindow) || pool.twapWindow <= 0) throw Error('TWAP window required');
        const [, secondsPerLiquidity] = await this.planner.external<readonly [bigint[], bigint[]]>(pool.pool,
            'function observe(uint32[]) view returns (int56[],uint160[])', 'observe', [[pool.twapWindow, 0]], block);
        if (secondsPerLiquidity.length !== 2) throw Error('partial liquidity observation');
        const delta = (secondsPerLiquidity[1]! - secondsPerLiquidity[0]! + (1n << 160n)) % (1n << 160n);
        if (delta === 0n) throw Error('zero liquidity observation interval');
        // OracleLibrary.consult uses maxUint160 / (delta <<32), not 2^128 directly.
        return BigInt(pool.twapWindow) * ((1n << 160n) - 1n) / (delta << 32n);
    }
    async alternatives(quote: Address, registered: readonly PricePool[], block: bigint) {
        const out: { id: string; liquidity: bigint; comparableTo: string }[] = [];
        const refs = new Map(registered.map(p => [poolIdentity(p), p]));
        for (const candidate of await this.candidates(quote, block)) {
            const ref = refs.get(candidate.comparableTo);
            if (!ref || this.readers[ref.reader.toLowerCase()]?.mode !== 'v3') throw Error('alternative has no comparable TWAP reference');
            const [approved, kind] = await this.planner.reader.call<readonly [boolean, string]>('QuoteRegistry', this.planner.addresses.quoteRegistry, 'priceVenues', [candidate.factory], block);
            if (!approved || kind.toLowerCase() !== ref.kind.toLowerCase()) throw Error('alternative price venue not approved/comparable');
            const call = <T>(to: Address, sig: string, name: string, args: readonly unknown[] = []) => this.planner.external<T>(to, sig, name, args, block);
            const [r0, r1, c0, c1, factory] = await Promise.all([
                call<Address>(ref.pool, 'function token0() view returns (address)', 'token0'),
                call<Address>(ref.pool, 'function token1() view returns (address)', 'token1'),
                call<Address>(candidate.pool, 'function token0() view returns (address)', 'token0'),
                call<Address>(candidate.pool, 'function token1() view returns (address)', 'token1'),
                call<Address>(candidate.pool, 'function factory() view returns (address)', 'factory'),
            ]);
            if (factory.toLowerCase() !== candidate.factory.toLowerCase() || r0.toLowerCase() !== c0.toLowerCase() || r1.toLowerCase() !== c1.toLowerCase() || ![c0, c1].some(a => a.toLowerCase() === quote.toLowerCase())) throw Error('alternative pool pair/factory mismatch');
            const fee = candidate.kind === 'v3' ? await call<number>(candidate.pool, 'function fee() view returns (uint24)', 'fee') : await call<number>(candidate.pool, 'function tickSpacing() view returns (int24)', 'tickSpacing');
            const confirmed = await call<Address>(factory, candidate.kind === 'v3' ? 'function getPool(address,address,uint24) view returns (address)' : 'function getPool(address,address,int24) view returns (address)', 'getPool', [c0, c1, fee]);
            if (confirmed.toLowerCase() !== candidate.pool.toLowerCase()) throw Error('alternative not factory-confirmed');
            out.push({ id: candidate.pool.toLowerCase(), comparableTo: candidate.comparableTo,
                liquidity: await this.measure({ ...ref, pool: candidate.pool }, block) });
        }
        return out;
    }
}
