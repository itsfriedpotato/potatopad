import { encodeAbiParameters, isAddress, isHex, keccak256, parseAbiParameters, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { P9Planner } from './planner.ts';
import type { RouteCandidate } from './monitor-route.ts';

/**
 * AF-29 (PRICE-1 guard, CONFIRMED M 2026-10-16): EURC and ARGUS each price from one TWAP pool with no on-chain
 * cross-check (PRICE-1, AF-02). Off chain, the keeper compares that TWAP price (`QuoteRegistry.priceUsd`, what launches
 * price from) with the quote's spot price on a second venue, and alerts when they differ by more than the band:
 * warning above `band.warnBps`, critical above `band.criticalBps`. The pauser can then `pause()` new launches.
 *
 * Run B14 item 1 (M, 2026-10-26: every quote, admitted at deploy or later, gets the same monitoring and protection
 * with no per-token setup): the guard picks its own second venue for every one-pool quote from the candidates the
 * route monitor finds and scores (`chooseGuardVenue`); `twapGuard.venues` stays as a manual pin that wins.
 *
 * Monitor-file key `twapGuard` (p9MonitorFile):
 *   band        REQUIRED whenever any venue is pinned, with NO default: `{ warnBps, criticalBps }`, integers,
 *               0 < warnBps <= criticalBps <= 10000. Set from the deploy measurements. Without a pin it is optional:
 *               the automatic choice is still made and shown, and the guard reports itself missing with the reason
 *               "no band" until the band is set (a deploy-day measurement, never defaulted).
 *   venues      per quote address, its second venue, against the quote's USD pair (a manual pin, wins over the
 *               automatic choice): `{ kind: "v3", pool }` (a Uniswap-v3-style pool, `slot0()`), or
 *               `{ kind: "v4", manager, key: { currency0, currency1, fee, tickSpacing, hooks } }` (the pool id is
 *               computed from the key, so it cannot name another pool). The other side must be a USD quote in the
 *               registry; it is checked on every read.
 *   autoMinUsd  the dollar bar an automatically chosen venue must hold (TVL for v3/CL, in-range notional for v4),
 *               a whole number of dollars from 1 to 1,000,000,000,000; default TWAP_AUTO_MIN_USD (the same 30,000
 *               as `routeThinUsd`).
 */
export interface TwapGuardBand { warnBps: number; criticalBps: number }
export type TwapVenue =
    | { kind: 'v3'; pool: Address }
    | { kind: 'v4'; manager: Address; key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }; poolId: Hex };
export interface TwapGuard { band?: TwapGuardBand | undefined; venues: Readonly<Record<string, TwapVenue>>; autoMinUsd: number }
/** Run B14 item 1: the default `twapGuard.autoMinUsd`, the same bar as `routeThinUsd`. */
export const TWAP_AUTO_MIN_USD = 30_000;
export const TWAP_AUTO_MAX_USD = 1_000_000_000_000;
/** `autoMinUsd` is a whole number of dollars from 1 to TWAP_AUTO_MAX_USD; anything else is refused by name. */
export const autoMinUsd = (usd: unknown): number => {
    if (typeof usd !== 'number' || !Number.isSafeInteger(usd) || usd < 1 || usd > TWAP_AUTO_MAX_USD) throw Error(`twapGuard autoMinUsd must be a whole number of dollars from 1 to ${TWAP_AUTO_MAX_USD}`);
    return usd;
};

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

/**
 * Strict parse. An absent key is the defaults (no band, no pin, the default bar): the automatic choice needs no
 * config. A config that pins a venue for any quote without the band refuses (AF-29: no default band).
 */
export function parseTwapGuard(input: unknown): TwapGuard {
    if (input === undefined) return { venues: {}, autoMinUsd: TWAP_AUTO_MIN_USD };
    const g = object(input, 'value', ['band', 'venues', 'autoMinUsd']);
    const minUsd = g.autoMinUsd === undefined ? TWAP_AUTO_MIN_USD : autoMinUsd(g.autoMinUsd);
    if (g.venues !== undefined && (!g.venues || typeof g.venues !== 'object' || Array.isArray(g.venues))) throw Error('twapGuard venues must be an object');
    const rawVenues = (g.venues ?? {}) as Record<string, unknown>;
    const venues: Record<string, TwapVenue> = {};
    for (const [quote, value] of Object.entries(rawVenues)) {
        const q = address(quote, 'venue quote');
        if (venues[q]) throw Error('duplicate twapGuard venue');
        venues[q] = parseVenue(q, value);
    }
    // AF-29: no hard-coded band. A config that pins a quote's venue and has no band is refused (the crank does not start).
    // Run B14: with no pin the band may be absent; the automatic guard then reports itself missing ("no band").
    if (Object.keys(venues).length > 0 && g.band === undefined) throw Error('twapGuard.band is required when twapGuard.venues watches a quote: set it from the deploy measurements (no default)');
    return { ...(g.band === undefined ? {} : { band: parseBand(g.band) }), venues, autoMinUsd: minUsd };
}
/** One second venue, strictly: a pinned guard venue, and (run B18 item 3) an M1 asset's own v4 pool. */
export function parseVenue(q: Address, value: unknown): TwapVenue {
    const v = object(value, 'venue', ['kind', 'pool', 'manager', 'key']);
    if (v.kind === 'v3' && v.manager === undefined && v.key === undefined) return { kind: 'v3', pool: address(v.pool, 'venue pool') };
    if (v.kind === 'v4' && v.pool === undefined) {
        const k = object(v.key, 'venue key', ['currency0', 'currency1', 'fee', 'tickSpacing', 'hooks']);
        const key = { currency0: address(k.currency0, 'key.currency0', true), currency1: address(k.currency1, 'key.currency1'),
            fee: Number(k.fee), tickSpacing: Number(k.tickSpacing), hooks: address(k.hooks, 'key.hooks', true) };
        if (!Number.isSafeInteger(key.fee) || key.fee < 0 || key.fee >= 2 ** 24 || !Number.isSafeInteger(key.tickSpacing) || key.tickSpacing < 1 || key.tickSpacing >= 2 ** 15)
            throw Error('twapGuard venue key fee/tickSpacing out of range');
        if (BigInt(key.currency0) >= BigInt(key.currency1)) throw Error('twapGuard venue key currencies must be sorted (currency0 < currency1)');
        if (q !== key.currency0 && q !== key.currency1) throw Error('twapGuard v4 venue key does not contain its quote');
        return { kind: 'v4', manager: address(v.manager, 'venue manager'), key, poolId: v4PoolId(key) };
    }
    throw Error('twapGuard venue kind must be v3 (pool) or v4 (manager, key)');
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
export async function spotUsd(planner: P9Planner, quote: Address, venue: TwapVenue, block: bigint, nativeIsUsd = false): Promise<{ price: bigint; usd: Address }> {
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
    // Run B18 item 3: an M1 asset's own pool may pair it with native, which on Arc is USDC at 18 decimals (the recorder's rule).
    if (!(nativeIsUsd && usd === zeroAddress) && !await r.call<boolean>('QuoteRegistry', reg, 'isUsd', [usd], block)) throw Error('twapGuard: the venue\'s other side is not a registry USD quote');
    const [qd, ud] = await Promise.all([decimalsOf(planner, q, block), decimalsOf(planner, usd, block)]);
    return { price: usdFromSqrtPrice(sqrt, t0 === q, qd, ud), usd };
}

/** |twap − spot| in basis points of the spot price, rounded up. */
export function deviationBps(twap: bigint, spot: bigint): bigint {
    if (spot <= 0n) throw Error('twapGuard: zero spot price');
    const diff = twap > spot ? twap - spot : spot - twap;
    return (diff * 10_000n + spot - 1n) / spot;
}

/**
 * Run B14 item 1: the automatically chosen second venue of a one-pool quote, persisted per quote (`twap-auto:<quote>`
 * in `p9_monitor_state`) and shown in `/status` (`twapGuard[]`). Every field but `why`, `v4Only`, `chosenAt` and
 * `chosenBlock` is the route candidate as the route monitor described it (dollars whole, prices 1e18).
 */
export interface AutoGuardChoice {
    id: string; kind: 'v3' | 'cl' | 'v4'; venue: Address; reader: Address; tier: number; usd: string; measure: 'tvl' | 'depth';
    priceSource: 'twap' | 'spot'; deviationBps: string; usdToken: Address; quoteIsToken0: boolean; pool?: Address | undefined; poolId?: Hex | undefined; tickSpacing?: number | undefined;
    /** No v3/CL pool qualified: a v4 pool was the only one above the bar (its depth measure can overstate a narrow position, AF-193). */
    v4Only: boolean;
    why: string;
    chosenAt: number;
    chosenBlock: string;
}
/** The persisted automatic-guard record of a quote: the choice (or none) and why, as of the last route check. */
export interface AutoGuardState { choice: AutoGuardChoice | null; reason: string; block: string; at: number; candidates: number; eligible: number }

/**
 * The preference class of a candidate: a v3 or Aerodrome CL pool whose oracle served the route's window (0), one
 * priced at spot because its oracle could not (1), a hookless v4 pool (2). A v4 pool's dollars are its in-range
 * notional over ±2 %, which can overstate a narrow position (AF-193) and is not comparable with a v3/CL pool's TVL,
 * so a v4 pool is chosen only when no v3/CL pool qualifies (M's rule: prefer v3/CL with a usable oracle; a v4 pool
 * may still be chosen when it is the only one above the bar).
 */
export const guardClass = (c: Pick<RouteCandidate, 'kind' | 'priceSource'>) => c.kind === 'v4' ? 2 : c.priceSource === 'twap' ? 0 : 1;
export const GUARD_SWITCH_FACTOR = 2n;
/**
 * Run B15 item 3(a) (B14 found #1, contracts AF-273): the hysteresis band on the dollar bar. A candidate is CHOSEN only
 * at or above `autoMinUsd`; the current choice is KEPT while it holds at least GUARD_KEEP_NUM/GUARD_KEEP_DEN (3/4) of
 * the bar ($22,500 at the default $30,000). So a pool that has been chosen is dropped only after losing a quarter of the
 * bar, and once dropped is chosen again only back at the bar: the two crossings are 25 % of the bar apart, and a pool
 * moving within that band (ARGUS's v4 pool at about $35,500 against the $30,000 bar, AF-264) never flaps. A same-class
 * switch still needs GUARD_SWITCH_FACTOR (2×), so two pools cannot flap between them either.
 */
export const GUARD_KEEP_NUM = 3n, GUARD_KEEP_DEN = 4n;
/** The keep floor (1e18 dollars) for a bar of `minUsd` (1e18 dollars). */
export const guardKeepUsd = (minUsd: bigint) => minUsd * GUARD_KEEP_NUM / GUARD_KEEP_DEN;

export type GuardDecision =
    | { change: 'chosen' | 'switched' | 'kept'; candidate: RouteCandidate; why: string; v4Only: boolean; eligible: number }
    | { change: 'none' | 'dropped'; candidate: null; why: string; v4Only: false; eligible: number };

/**
 * Run B14 item 1, the selection rule (pure). Eligible: at least `minUsd` (1e18 dollars); run B15 item 3(a): the
 * current choice stays keepable down to `guardKeepUsd(minUsd)` (3/4 of the bar), so it cannot flap at the bar. Choosable: eligible and in
 * price agreement with the route's primary within `agreementBps` (a candidate already disagreeing is never chosen:
 * it would page at once). Order: the best class first (`guardClass`), the deepest within the class. Hysteresis: the
 * current choice is kept while it stays eligible (agreement is a condition for choosing, not for keeping: a venue
 * that starts disagreeing is exactly what the guard alerts on), and replaced only when it stops qualifying, when a
 * choosable candidate of a better class exists, or when one of the same class is at least GUARD_SWITCH_FACTOR times
 * as deep. The candidates are the route monitor's verified ones: not a route pool of the quote, on an approved
 * venue, bound to a reader.
 */
export function chooseGuardVenue(current: Pick<AutoGuardChoice, 'id'> | null, candidates: readonly RouteCandidate[], minUsd: bigint, agreementBps: bigint): GuardDecision {
    if (minUsd <= 0n || agreementBps < 0n) throw Error('twapGuard: invalid selection bounds');
    const eligible = candidates.filter(c => c.usd >= minUsd);
    const choosable = eligible.filter(c => c.deviationBps <= agreementBps)
        .sort((x, y) => guardClass(x) - guardClass(y) || (y.usd > x.usd ? 1 : y.usd < x.usd ? -1 : 0) || (x.id < y.id ? -1 : 1));
    const keepMin = guardKeepUsd(minUsd), best = choosable[0], kept = current ? candidates.find(c => c.id === current.id && c.usd >= keepMin) : undefined;
    const describe = (c: RouteCandidate) => `${c.kind} pool ${c.pool ?? c.poolId} (${c.measure === 'tvl' ? 'TVL' : 'in-range notional over ±2 %'} $${(c.usd / 10n ** 18n).toString()}, ${c.priceSource === 'twap' ? 'oracle over the route window' : 'spot'}, ${c.deviationBps.toString()} bps from the route)`;
    const classWord = (c: RouteCandidate) => guardClass(c) === 0 ? 'a v3/CL pool with a usable oracle' : guardClass(c) === 1 ? 'a v3/CL pool priced at spot (no usable oracle yet)' : 'a v4 pool: no v3/CL pool qualified';
    const summary = `${candidates.length} candidate${candidates.length === 1 ? '' : 's'}, ${eligible.length} above $${(minUsd / 10n ** 18n).toString()}`;
    if (kept) {
        const better = best && (guardClass(best) < guardClass(kept) || (guardClass(best) === guardClass(kept) && best.id !== kept.id && best.usd >= kept.usd * GUARD_SWITCH_FACTOR)) ? best : undefined;
        if (better) return { change: 'switched', candidate: better, v4Only: guardClass(better) === 2,
            why: `${guardClass(better) < guardClass(kept) ? 'a better class qualified' : `at least ${GUARD_SWITCH_FACTOR}× as deep as the current choice`}: ${classWord(better)}, ${describe(better)}; replaced ${describe(kept)} (${summary})`, eligible: eligible.length };
        const inBand = kept.usd < minUsd ? `; under the $${(minUsd / 10n ** 18n).toString()} bar but above the keep floor $${(keepMin / 10n ** 18n).toString()} (3/4 of the bar: no flapping at the bar)` : '';
        return { change: 'kept', candidate: kept, v4Only: guardClass(kept) === 2, why: `kept while eligible: ${describe(kept)}${inBand} (${summary})`, eligible: eligible.length };
    }
    if (best) return { change: current ? 'switched' : 'chosen', candidate: best, v4Only: guardClass(best) === 2,
        why: `${current ? 'the current choice stopped qualifying; ' : ''}the deepest choosable candidate, ${classWord(best)}: ${describe(best)} (${summary})`, eligible: eligible.length };
    const why = eligible.length === 0
        ? `no candidate above $${(minUsd / 10n ** 18n).toString()} (${candidates.length} candidate${candidates.length === 1 ? '' : 's'} seen)`
        : `no candidate above $${(minUsd / 10n ** 18n).toString()} that agrees with the route's primary within ${agreementBps.toString()} bps (${eligible.length} above the bar, closest ${eligible.map(c => c.deviationBps).reduce((m, x) => x < m ? x : m).toString()} bps off)`;
    return { change: current ? 'dropped' : 'none', candidate: null, why: current ? `the current choice stopped qualifying and ${why}` : why, v4Only: false, eligible: eligible.length };
}

/** The `TwapVenue` the guard reads for an automatic choice (v3/CL: the pool; v4: the manager and the hookless key). */
export function autoVenueOf(quote: Address, choice: AutoGuardChoice): TwapVenue {
    const q = quote.toLowerCase() as Address;
    if (choice.kind !== 'v4') {
        if (!choice.pool || !isAddress(choice.pool)) throw Error('twapGuard: automatic choice has no pool');
        return { kind: 'v3', pool: choice.pool.toLowerCase() as Address };
    }
    if (!choice.poolId || !isHex(choice.poolId) || choice.tickSpacing === undefined || !Number.isSafeInteger(choice.tickSpacing)) throw Error('twapGuard: automatic v4 choice lacks its key');
    const usd = choice.usdToken.toLowerCase() as Address;
    const key = { currency0: choice.quoteIsToken0 ? q : usd, currency1: choice.quoteIsToken0 ? usd : q, fee: choice.tier, tickSpacing: choice.tickSpacing, hooks: zeroAddress as Address };
    if (v4PoolId(key).toLowerCase() !== choice.poolId.toLowerCase()) throw Error('twapGuard: automatic v4 choice does not match its pool id');
    return { kind: 'v4', manager: choice.venue.toLowerCase() as Address, key, poolId: choice.poolId.toLowerCase() as Hex };
}
