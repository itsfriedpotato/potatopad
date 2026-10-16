import { encodeAbiParameters, isAddress, isHex, keccak256, parseAbiParameters, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { P9Planner } from './planner.ts';

/**
 * AF-29 (PRICE-1 guard, CONFIRMED M 2026-10-16): EURC and ARGUS each price from one TWAP pool with no on-chain
 * cross-check (PRICE-1, AF-02). Off chain, the keeper compares that TWAP price (`QuoteRegistry.priceUsd`, what launches
 * price from) with the quote's spot price on a second venue, and alerts when they differ by more than the band:
 * warning above `band.warnBps`, critical above `band.criticalBps`. The pauser can then `pause()` new launches.
 *
 * Monitor-file key `twapGuard` (p9MonitorFile):
 *   band     REQUIRED whenever any venue is configured, with NO default: `{ warnBps, criticalBps }`, integers,
 *            0 < warnBps <= criticalBps <= 10000. Set from the deploy measurements.
 *   venues   per quote address, its second venue, against the quote's USD pair:
 *            `{ kind: "v3", pool }` (a Uniswap-v3-style pool, `slot0()`), or
 *            `{ kind: "v4", manager, key: { currency0, currency1, fee, tickSpacing, hooks } }` (the pool id is
 *            computed from the key, so it cannot name another pool). The other side must be a USD quote in the
 *            registry; it is checked on every read.
 */
export interface TwapGuardBand { warnBps: number; criticalBps: number }
export type TwapVenue =
    | { kind: 'v3'; pool: Address }
    | { kind: 'v4'; manager: Address; key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }; poolId: Hex };
export interface TwapGuard { band: TwapGuardBand; venues: Readonly<Record<string, TwapVenue>> }

const object = (value: unknown, what: string, allowed: readonly string[]): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`twapGuard ${what} must be an object`);
    const out = value as Record<string, unknown>;
    if (Object.keys(out).some(k => !allowed.includes(k))) throw Error(`unknown twapGuard ${what} key`);
    return out;
};
const address = (value: unknown, what: string, zeroOk = false): Address => {
    if (typeof value !== 'string' || !isAddress(value) || (!zeroOk && value.toLowerCase() === zeroAddress)) throw Error(`twapGuard ${what} must be an address`);
    return value.toLowerCase() as Address;
};
const bps = (value: unknown, what: string): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 10_000) throw Error(`twapGuard band.${what} must be an integer in 1..10000 (basis points)`);
    return value;
};

/** v4 `PoolId.toId`: keccak256(abi.encode(PoolKey)). */
export function v4PoolId(key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }): Hex {
    return keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
}

/** Strict parse. `undefined` when the key is absent; a config that watches any quote without the band refuses. */
export function parseTwapGuard(input: unknown): TwapGuard | undefined {
    if (input === undefined) return undefined;
    const g = object(input, 'value', ['band', 'venues']);
    if (g.venues !== undefined && (!g.venues || typeof g.venues !== 'object' || Array.isArray(g.venues))) throw Error('twapGuard venues must be an object');
    const rawVenues = (g.venues ?? {}) as Record<string, unknown>;
    const venues: Record<string, TwapVenue> = {};
    for (const [quote, value] of Object.entries(rawVenues)) {
        const q = address(quote, 'venue quote');
        if (venues[q]) throw Error('duplicate twapGuard venue');
        const v = object(value, 'venue', ['kind', 'pool', 'manager', 'key']);
        if (v.kind === 'v3' && v.manager === undefined && v.key === undefined) venues[q] = { kind: 'v3', pool: address(v.pool, 'venue pool') };
        else if (v.kind === 'v4' && v.pool === undefined) {
            const k = object(v.key, 'venue key', ['currency0', 'currency1', 'fee', 'tickSpacing', 'hooks']);
            const key = { currency0: address(k.currency0, 'key.currency0', true), currency1: address(k.currency1, 'key.currency1'),
                fee: Number(k.fee), tickSpacing: Number(k.tickSpacing), hooks: address(k.hooks, 'key.hooks', true) };
            if (!Number.isSafeInteger(key.fee) || key.fee < 0 || key.fee >= 2 ** 24 || !Number.isSafeInteger(key.tickSpacing) || key.tickSpacing < 1 || key.tickSpacing >= 2 ** 15)
                throw Error('twapGuard venue key fee/tickSpacing out of range');
            if (BigInt(key.currency0) >= BigInt(key.currency1)) throw Error('twapGuard venue key currencies must be sorted (currency0 < currency1)');
            if (q !== key.currency0 && q !== key.currency1) throw Error('twapGuard v4 venue key does not contain its quote');
            venues[q] = { kind: 'v4', manager: address(v.manager, 'venue manager'), key, poolId: v4PoolId(key) };
        } else throw Error('twapGuard venue kind must be v3 (pool) or v4 (manager, key)');
    }
    if (Object.keys(venues).length === 0) {
        if (g.band !== undefined) parseBand(g.band);
        return undefined;
    }
    // AF-29: no hard-coded band. A config that watches a quote and has no band is refused (the crank does not start).
    if (g.band === undefined) throw Error('twapGuard.band is required when twapGuard.venues watches a quote: set it from the deploy measurements (no default)');
    return { band: parseBand(g.band), venues };
}
function parseBand(input: unknown): TwapGuardBand {
    const b = object(input, 'band', ['warnBps', 'criticalBps']);
    const band = { warnBps: bps(b.warnBps, 'warnBps'), criticalBps: bps(b.criticalBps, 'criticalBps') };
    if (band.criticalBps < band.warnBps) throw Error('twapGuard band.criticalBps must be at least band.warnBps');
    return band;
}

const decimalsOf = async (planner: P9Planner, token: Address, block: bigint): Promise<number> => {
    if (token === zeroAddress) return 18; // the native currency (Arc: USDC, 18 decimals)
    const d = Number(await planner.external<number>(token, 'function decimals() view returns (uint8)', 'decimals', [], block));
    if (!Number.isInteger(d) || d < 0 || d > 36) throw Error('twapGuard: unusable token decimals');
    return d;
};

/** USD per whole `quote` token, 1e18-scaled, from a sqrtPriceX96 of token1 in token0 (raw units). */
export function usdFromSqrtPrice(sqrtPriceX96: bigint, quoteIsToken0: boolean, quoteDecimals: number, usdDecimals: number): bigint {
    if (sqrtPriceX96 <= 0n) throw Error('twapGuard: zero spot price');
    const p2 = sqrtPriceX96 * sqrtPriceX96, q192 = 1n << 192n;
    const pow = (n: number) => 10n ** BigInt(n);
    // raw1/raw0 = p2 / 2^192. Quote as token0: USD per whole quote = p2/2^192 × 10^(dq − du); as token1, its inverse.
    return quoteIsToken0
        ? p2 * pow(18 + quoteDecimals) / (q192 * pow(usdDecimals))
        : q192 * pow(18 + quoteDecimals) / (p2 * pow(usdDecimals));
}

/** The second venue's spot price of `quote` in USD (1e18 per whole token). The other side must be a registry USD quote. */
export async function spotUsd(planner: P9Planner, quote: Address, venue: TwapVenue, block: bigint): Promise<{ price: bigint; usd: Address }> {
    let token0: Address, token1: Address, sqrt: bigint;
    if (venue.kind === 'v3') {
        [token0, token1] = await Promise.all([
            planner.external<Address>(venue.pool, 'function token0() view returns (address)', 'token0', [], block),
            planner.external<Address>(venue.pool, 'function token1() view returns (address)', 'token1', [], block),
        ]);
        const slot0 = await planner.external<readonly [bigint, number]>(venue.pool, 'function slot0() view returns (uint160 sqrtPriceX96, int24 tick)', 'slot0', [], block);
        sqrt = BigInt(slot0[0]);
    } else {
        token0 = venue.key.currency0; token1 = venue.key.currency1;
        // StateLibrary: pools mapping at slot 6; Slot0's low 160 bits are sqrtPriceX96.
        const slot = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [venue.poolId, 6n]));
        const raw = await planner.external<Hex>(venue.manager, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [slot], block);
        if (!isHex(raw)) throw Error('twapGuard: unreadable v4 slot0');
        sqrt = BigInt(raw) & ((1n << 160n) - 1n);
        if (sqrt === 0n) throw Error('twapGuard: v4 venue pool is not initialized');
    }
    const t0 = token0.toLowerCase() as Address, t1 = token1.toLowerCase() as Address, q = quote.toLowerCase() as Address;
    if (t0 !== q && t1 !== q) throw Error('twapGuard: the venue does not trade its quote');
    const usd = t0 === q ? t1 : t0;
    const r = planner.reader, reg = planner.addresses.quoteRegistry;
    if (!await r.call<boolean>('QuoteRegistry', reg, 'isUsd', [usd], block)) throw Error('twapGuard: the venue\'s other side is not a registry USD quote');
    const [qd, ud] = await Promise.all([decimalsOf(planner, q, block), decimalsOf(planner, usd, block)]);
    return { price: usdFromSqrtPrice(sqrt, t0 === q, qd, ud), usd };
}

/** |twap − spot| in basis points of the spot price, rounded up. */
export function deviationBps(twap: bigint, spot: bigint): bigint {
    if (spot <= 0n) throw Error('twapGuard: zero spot price');
    const diff = twap > spot ? twap - spot : spot - twap;
    return (diff * 10_000n + spot - 1n) / spot;
}
