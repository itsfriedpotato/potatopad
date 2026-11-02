import { encodeAbiParameters, keccak256, parseAbiParameters, toHex, zeroAddress, isAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { isTransportFailure } from './planner.ts';
import type { P9Planner } from './planner.ts';
import type { LiquidityMonitor, PricePool } from './monitor.ts';
import { deviationBps, usdFromSqrtPrice, v4PoolId } from './monitor-twap-guard.ts';
import { depthUsd, tvlUsd, twapSqrt } from './monitor-route.ts';
import { addonRevertOf, readFeed, readObservation } from './addon.ts';
import { routeMode } from './monitor-addon.ts';
import type { RouteCandidate, RouteCandidateSet, RouteCandidateSource, RouteContext } from './monitor-route.ts';

/**
 * Run B16b item 1: a candidate pool that is uninitialised (`sqrtPriceX96` zero) or empty (in-range liquidity zero and
 * no TWAP history): an answer about the pool, not a failure to read it.
 */
export class EmptyPoolError extends Error {}

/**
 * Run B18 item 3: the add-on's two readers. `recorded`: the recorder is the route's venue and `pool.pool`; a route pool's
 * liquidity is the recorder's (below). `safe`: the Safe price feed; there is no pool, so nothing here reads one.
 */
export type LiquidityBinding = { mode: 'v3' } | { mode: 'v4'; manager: Address } | { mode: 'recorded'; recorder: Address } | { mode: 'safe'; feed: Address };
/** Run B11 item 2: the candidate source enumerates QUOTE/USD pools on every configured venue, whatever the registered pools' kinds. */
export type CandidateSource = (quote: Address, usd: readonly Address[], block: bigint) => Promise<readonly RouteCandidateSource[]>;
/** The pool's Slot0 word and its liquidity word in PoolManager storage (`_pools[id]` at mapping slot 6; StateLibrary: liquidity at +3). */
const v4Slots = (poolId: Hex) => {
    const base = BigInt(keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [poolId, 6n])));
    return { slot0: toHex(base, { size: 32 }), liquidity: toHex(base + 3n, { size: 32 }) };
};
const EXTSLOAD = 'function extsload(bytes32) view returns (bytes32)', SLOT0 = 'function slot0() view returns (uint160 sqrtPriceX96, int24 tick)';
const TOKEN0 = 'function token0() view returns (address)', TOKEN1 = 'function token1() view returns (address)', BALANCE = 'function balanceOf(address) view returns (uint256)';
const OBSERVE = 'function observe(uint32[]) view returns (int56[],uint160[])', LIQUIDITY = 'function liquidity() view returns (uint128)';
/** Explicit reader bindings: never guess arbitrary registered reader implementations.
 * V3/CL observes the registered TWAP window. V4 reads current L from StateLibrary.
 * Run B11 item 2 (A11 (b), (c), (e)): candidates come from every configured venue (v3 and Aerodrome CL factories at
 * every configured tier, hookless v4 pools from the PoolManager's `Initialize` logs), need no registered pool of the
 * same venue kind, and are each bound to the reader of their venue kind (`priceVenues` → `priceReader`) and verified
 * against their factory (or their recomputed v4 pool id) before any comparison.
 * Run B11 item 3 (A11 (d)): pools are compared in dollars (`dollars`): TVL for v3/CL, in-range notional for v4.
 */
export class StandardLiquidityMonitor implements LiquidityMonitor {
    readonly planner: P9Planner;
    readonly readers: Readonly<Record<string, LiquidityBinding>>;
    readonly candidates: CandidateSource;
    constructor(planner: P9Planner, readers: Readonly<Record<string, LiquidityBinding>>, candidates: CandidateSource) {
        this.planner = planner; this.readers = readers; this.candidates = candidates;
    }
    private call<T>(to: Address, sig: string, name: string, args: readonly unknown[], block: bigint) { return this.planner.external<T>(to, sig, name, args, block); }
    private binding(pool: PricePool) {
        const binding = this.readers[pool.reader.toLowerCase()];
        if (!binding) throw Error(`liquidity reader binding missing: ${pool.reader}`);
        if (binding.mode === 'v4' && (!isAddress(binding.manager) || binding.manager === zeroAddress || !pool.currentPriceOnly)) throw Error('invalid current-price v4 binding');
        if (binding.mode === 'recorded' && (pool.currentPriceOnly || pool.pool.toLowerCase() !== binding.recorder)) throw Error(`reader ${pool.reader} is bound to recorder ${binding.recorder}, not the route's ${pool.pool}`);
        if (binding.mode === 'safe' && pool.pool.toLowerCase() !== binding.feed) throw Error(`reader ${pool.reader} is bound to price feed ${binding.feed}, not the route's ${pool.pool}`);
        if (binding.mode === 'safe') throw Error('an M1 (SAFE_SET_PRICE) route has no pool to measure');
        return binding;
    }
    /** Run B18 item 3: refuses a route pool of the add-on's kinds whose reader is not bound to its venue, the same configuration error as any other kind. */
    assertBound(pool: PricePool): void {
        const binding = this.readers[pool.reader.toLowerCase()], mode = routeMode(pool);
        if (mode === 'pool') return;
        if (!binding) throw Error(`liquidity reader binding missing: ${pool.reader}`);
        if (binding.mode !== mode) throw Error(`reader ${pool.reader} of a ${mode} route is bound to mode ${binding.mode}`);
        if (binding.mode === 'recorded' && pool.pool.toLowerCase() !== binding.recorder) throw Error(`reader ${pool.reader} is bound to recorder ${binding.recorder}, not the route's ${pool.pool}`);
        if (binding.mode === 'safe' && pool.pool.toLowerCase() !== binding.feed) throw Error(`reader ${pool.reader} is bound to price feed ${binding.feed}, not the route's ${pool.pool}`);
    }
    /**
     * Run B18 item 3: a recorded route's liquidity is what its reader compares with `minLiquidity`: the lower of the
     * window's harmonic mean and the latest sample (`consult`; `read` refuses when either is under). When `consult` refuses
     * it still says: `WindowLiquidityBelowFloor` carries the mean, `LiquidityBelowFloor` the latest; for a refusal with no
     * liquidity in it (Stale, TooFewSamples, ...) the latest sample stands (`p9:addon-unreadable` says why the read fails).
     */
    private async recordedLiquidity(recorder: Address, pool: PricePool, block: bigint): Promise<bigint> {
        const asset = await this.call<Address>(recorder, 'function assetOfPool(bytes32) view returns (address)', 'assetOfPool', [pool.poolId], block);
        if (asset.toLowerCase() === zeroAddress) return 0n;
        try {
            const [, harmonic, latest] = await this.call<readonly [number, bigint, bigint, bigint, bigint, boolean]>(recorder, 'function consult(address,uint32) view returns (int24,uint128,uint128,uint128,uint128,bool)', 'consult', [asset, pool.twapWindow], block);
            return harmonic < latest ? harmonic : latest;
        } catch (error) {
            if (isTransportFailure(error)) throw error;
            const named = addonRevertOf(error);
            if (!named) throw error;
            if (named.name === 'WindowLiquidityBelowFloor' || named.name === 'LiquidityBelowFloor') return BigInt(named.args[0] as bigint);
            const feed = await readFeed(this.planner, recorder, asset, block);
            return (await readObservation(this.planner, recorder, asset, Number(feed.index), block)).liq;
        }
    }
    /** The v4 pool behind a recorded route: its manager, and the counter's decimals (a native counter is 18, not the registry's 6 for USDC). */
    private async recordedPool(recorder: Address, pool: PricePool, block: bigint) {
        const asset = await this.call<Address>(recorder, 'function assetOfPool(bytes32) view returns (address)', 'assetOfPool', [pool.poolId], block);
        const [manager, feed] = await Promise.all([this.call<Address>(recorder, 'function poolManager() view returns (address)', 'poolManager', [], block), readFeed(this.planner, recorder, asset, block)]);
        return { manager, usdDecimals: feed.nativeCounter ? 18 : pool.usdDecimals };
    }
    async measure(pool: PricePool, block: bigint): Promise<bigint> {
        const binding = this.binding(pool);
        if (binding.mode === 'recorded') return this.recordedLiquidity(binding.recorder, pool, block);
        if (binding.mode === 'v4') {
            const raw = await this.call<Hex>(binding.manager, EXTSLOAD, 'extsload', [v4Slots(pool.poolId).liquidity], block);
            return BigInt(raw) & ((1n << 128n) - 1n);
        }
        if (pool.currentPriceOnly || !Number.isInteger(pool.twapWindow) || pool.twapWindow <= 0) throw Error('TWAP window required');
        const [, secondsPerLiquidity] = await this.call<readonly [bigint[], bigint[]]>(pool.pool, OBSERVE, 'observe', [[pool.twapWindow, 0]], block);
        if (secondsPerLiquidity.length !== 2) throw Error('partial liquidity observation');
        const delta = (secondsPerLiquidity[1]! - secondsPerLiquidity[0]! + (1n << 160n)) % (1n << 160n);
        if (delta === 0n) throw Error('zero liquidity observation interval');
        // OracleLibrary.consult uses maxUint160 / (delta <<32), not 2^128 directly.
        return BigInt(pool.twapWindow) * ((1n << 160n) - 1n) / (delta << 32n);
    }
    /** The pool's current sqrtPriceX96 (v3/CL: `slot0`; v4: the Slot0 word's low 160 bits). */
    private async sqrtPrice(kind: 'v3' | 'v4', at: Address, poolId: Hex, block: bigint): Promise<bigint> {
        if (kind === 'v4') {
            const sqrt = BigInt(await this.call<Hex>(at, EXTSLOAD, 'extsload', [v4Slots(poolId).slot0], block)) & ((1n << 160n) - 1n);
            if (sqrt === 0n) throw Error('v4 pool is not initialized');
            return sqrt;
        }
        return BigInt((await this.call<readonly [bigint, number]>(at, SLOT0, 'slot0', [], block))[0]);
    }
    /** A registered pool's spot price of the quote (1e18 dollars per whole quote): the primary price when the registry cannot price. */
    async spot(pool: PricePool, quoteDecimals: number, block: bigint): Promise<bigint> {
        const binding = this.binding(pool);
        // Run B18 item 3: a recorded route's reader never reads the live pool; off chain, this is its context when it cannot price.
        if (binding.mode === 'recorded') {
            const { manager, usdDecimals } = await this.recordedPool(binding.recorder, pool, block);
            return usdFromSqrtPrice(await this.sqrtPrice('v4', manager, pool.poolId, block), pool.quoteIsToken0, quoteDecimals, usdDecimals);
        }
        const sqrt = binding.mode === 'v4' ? await this.sqrtPrice('v4', binding.manager, pool.poolId, block) : await this.sqrtPrice('v3', pool.pool, pool.poolId, block);
        return usdFromSqrtPrice(sqrt, pool.quoteIsToken0, quoteDecimals, pool.usdDecimals);
    }
    /** Run B11 item 3: a registered pool in dollars: TVL (v3/CL, both balances) or in-range notional (v4), at the route's primary price. */
    async dollars(pool: PricePool, quote: Address, ctx: RouteContext, block: bigint): Promise<bigint> {
        const binding = this.binding(pool);
        // Run B18 item 3: in the same measure as a v4 candidate: the pool's live in-range notional over ±2 %.
        if (binding.mode === 'recorded') {
            const { manager, usdDecimals } = await this.recordedPool(binding.recorder, pool, block);
            const [sqrt, raw] = await Promise.all([this.sqrtPrice('v4', manager, pool.poolId, block), this.call<Hex>(manager, EXTSLOAD, 'extsload', [v4Slots(pool.poolId).liquidity], block)]);
            return depthUsd(sqrt, BigInt(raw) & ((1n << 128n) - 1n), pool.quoteIsToken0, ctx.quoteDecimals, usdDecimals, ctx.quoteUsd);
        }
        if (binding.mode === 'v4') {
            const [sqrt, liquidity] = await Promise.all([this.sqrtPrice('v4', binding.manager, pool.poolId, block), this.measure(pool, block)]);
            return depthUsd(sqrt, liquidity, pool.quoteIsToken0, ctx.quoteDecimals, pool.usdDecimals, ctx.quoteUsd);
        }
        const [t0, t1] = await Promise.all([this.call<Address>(pool.pool, TOKEN0, 'token0', [], block), this.call<Address>(pool.pool, TOKEN1, 'token1', [], block)]);
        const [quoteToken, usdToken] = pool.quoteIsToken0 ? [t0, t1] : [t1, t0];
        if (quoteToken.toLowerCase() !== quote.toLowerCase()) throw Error('registered pool does not trade its quote on the recorded side');
        const [quoteRaw, usdRaw] = await Promise.all([this.call<bigint>(quoteToken, BALANCE, 'balanceOf', [pool.pool], block), this.call<bigint>(usdToken, BALANCE, 'balanceOf', [pool.pool], block)]);
        return tvlUsd(quoteRaw, ctx.quoteDecimals, usdRaw, pool.usdDecimals, ctx.quoteUsd);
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
    async alternatives(quote: Address, registered: readonly PricePool[], ctx: RouteContext, block: bigint): Promise<RouteCandidate[]> {
        return (await this.routeCandidates(quote, registered, ctx, block)).approved;
    }
    /**
     * Run B15 item 1: the candidates on approved venues (as `alternatives`, unchanged) and, beside them, the pools on
     * configured venues the registry has not approved (`priceVenues` false), verified and valued the same way but with
     * no reader. The approval is read on every route check (the venue cache lives for one call), so a venue the Safe
     * approves after deploy (runbook §6.7) yields candidates at the next route check with no restart. An unapproved
     * pool that fails verification is skipped and named, never a failed route check: it is informational only.
     * Run B16 item 1: so is an approved one (`failed`, alerted by the monitor as `p9:route-candidate-skipped`).
     * Run B16b item 1: except an empty one (`empty`, logged once by the monitor, never alerted).
     */
    async routeCandidates(quote: Address, registered: readonly PricePool[], ctx: RouteContext, block: bigint): Promise<RouteCandidateSet> {
        const q = quote.toLowerCase() as Address, usdSet = new Set(ctx.usd.map(u => u.toLowerCase()));
        const known = new Set(registered.flatMap(p => [p.pool.toLowerCase(), p.poolId.toLowerCase()]));
        const venues = new Map<string, Promise<{ reader: Address; currentPriceOnly: boolean } | null>>(), decimals = new Map<string, Promise<number>>();
        const usdDecimals = (token: string) => {
            if (!decimals.has(token)) decimals.set(token, this.planner.reader.call<number>('QuoteRegistry', this.planner.addresses.quoteRegistry, 'decimals', [token], block).then(Number));
            return decimals.get(token)!;
        };
        const out: RouteCandidateSet = { approved: [], unapproved: [], skipped: [], failed: [], empty: [] };
        for (const c of await this.candidates(q, ctx.usd, block)) {
            const venueAddress = c.kind === 'v4' ? c.manager : c.factory;
            const bound = await this.venue(venueAddress, c.kind, block, venues);
            if (bound) {
                // Run B16 item 1: a candidate that fails (an empty v3 pool on an unused fee tier answers slot0 zero: "zero
                // spot price") is skipped and named; it never aborts the route check, so the floor alerts still fire.
                try {
                    const found = await this.verify(c, q, usdSet, known, ctx, block, usdDecimals);
                    if (found) out.approved.push({ ...found, reader: bound.reader });
                } catch (error) {
                    // Run B16b item 1: an uninitialised or empty pool is not a failure (any other error still is).
                    if (error instanceof EmptyPoolError) out.empty!.push({ id: (c.kind === 'v4' ? c.poolId : c.pool).toLowerCase(), venue: venueAddress.toLowerCase() as Address,
                        kind: c.kind, tier: c.kind === 'v4' ? c.fee : c.tier, reason: error.message });
                    else out.failed!.push({ id: (c.kind === 'v4' ? c.poolId : c.pool).toLowerCase(), venue: venueAddress.toLowerCase() as Address, kind: c.kind,
                        tier: c.kind === 'v4' ? c.fee : c.tier, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
                }
                continue;
            }
            try {
                const found = await this.verify(c, q, usdSet, known, ctx, block, usdDecimals);
                if (found) out.unapproved.push({ ...found, reader: null });
            } catch (error) {
                out.skipped.push({ id: (c.kind === 'v4' ? c.poolId : c.pool).toLowerCase(), venue: venueAddress.toLowerCase() as Address, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
            }
        }
        return out;
    }
    /** One enumerated pool verified against its factory (or its v4 key) and valued at the route's primary; null for a registered route pool. */
    private async verify(c: RouteCandidateSource, q: Address, usdSet: ReadonlySet<string>, known: ReadonlySet<string>, ctx: RouteContext, block: bigint,
        usdDecimals: (token: string) => Promise<number>): Promise<Omit<RouteCandidate, 'reader'> | null> {
        if (c.kind === 'v4') {
            if (BigInt(c.currency0) >= BigInt(c.currency1)) throw Error('v4 candidate key is not sorted');
            const sides = [c.currency0.toLowerCase(), c.currency1.toLowerCase()];
            if (!sides.includes(q) || !sides.some(s => s !== q && usdSet.has(s))) throw Error('v4 candidate does not trade the quote against a USD quote');
            if (known.has(c.poolId.toLowerCase())) return null;
            // The pool id is the key's hash (hookless: hooks is the zero address), so the record cannot name another pool.
            if (v4PoolId({ currency0: c.currency0, currency1: c.currency1, fee: c.fee, tickSpacing: c.tickSpacing, hooks: zeroAddress }).toLowerCase() !== c.poolId.toLowerCase()) throw Error('v4 candidate pool id does not match its key');
            const quoteIsToken0 = sides[0] === q, usdToken = (quoteIsToken0 ? sides[1] : sides[0]) as Address, uDec = await usdDecimals(usdToken);
            const [slot0, raw] = await Promise.all([this.call<Hex>(c.manager, EXTSLOAD, 'extsload', [v4Slots(c.poolId).slot0], block), this.call<Hex>(c.manager, EXTSLOAD, 'extsload', [v4Slots(c.poolId).liquidity], block)]);
            const sqrt = BigInt(slot0) & ((1n << 160n) - 1n), liquidity = BigInt(raw) & ((1n << 128n) - 1n);
            // Run B16b item 1: a hookless v4 pool keeps no TWAP, so zero in-range liquidity is empty.
            if (sqrt === 0n) throw new EmptyPoolError('uninitialised: sqrtPriceX96 is zero');
            if (liquidity === 0n) throw new EmptyPoolError('empty: in-range liquidity is zero and the pool keeps no TWAP');
            const price = usdFromSqrtPrice(sqrt, quoteIsToken0, ctx.quoteDecimals, uDec);
            return { id: c.poolId.toLowerCase(), kind: 'v4', venue: c.manager.toLowerCase() as Address, quoteIsToken0, usdToken, tier: c.fee,
                usd: depthUsd(sqrt, liquidity, quoteIsToken0, ctx.quoteDecimals, uDec, ctx.quoteUsd), measure: 'depth',
                price, priceSource: 'spot', deviationBps: deviationBps(price, ctx.quoteUsd), poolId: c.poolId.toLowerCase() as Hex, tickSpacing: c.tickSpacing };
        }
        if (known.has(c.pool.toLowerCase())) return null;
        const [t0, t1, factory] = await Promise.all([
            this.call<Address>(c.pool, TOKEN0, 'token0', [], block), this.call<Address>(c.pool, TOKEN1, 'token1', [], block),
            this.call<Address>(c.pool, 'function factory() view returns (address)', 'factory', [], block),
        ]);
        const sides = [t0.toLowerCase(), t1.toLowerCase()];
        if (factory.toLowerCase() !== c.factory.toLowerCase() || !sides.includes(q) || !sides.some(s => s !== q && usdSet.has(s))) throw Error('alternative pool pair/factory mismatch');
        const tier = Number(c.kind === 'v3' ? await this.call<number>(c.pool, 'function fee() view returns (uint24)', 'fee', [], block)
            : await this.call<number>(c.pool, 'function tickSpacing() view returns (int24)', 'tickSpacing', [], block));
        const confirmed = await this.call<Address>(c.factory, c.kind === 'v3' ? 'function getPool(address,address,uint24) view returns (address)' : 'function getPool(address,address,int24) view returns (address)', 'getPool', [t0, t1, tier], block);
        if (tier !== c.tier || confirmed.toLowerCase() !== c.pool.toLowerCase()) throw Error('alternative not factory-confirmed');
        const quoteIsToken0 = sides[0] === q, usdToken = (quoteIsToken0 ? sides[1] : sides[0]) as Address, quoteToken = (quoteIsToken0 ? t0 : t1), uDec = await usdDecimals(usdToken);
        const [quoteRaw, usdRaw] = await Promise.all([this.call<bigint>(quoteToken, BALANCE, 'balanceOf', [c.pool], block), this.call<bigint>(usdToken, BALANCE, 'balanceOf', [c.pool], block)]);
        // Price agreement over the route's window where the pool observes; a pool whose oracle cannot (a fresh one,
        // cardinality 1) is priced at spot and says so.
        let sqrt: bigint, priceSource: 'twap' | 'spot' = 'spot';
        try {
            if (ctx.twapWindow <= 0) throw Error('current-price route');
            const [tickCumulatives] = await this.call<readonly [bigint[], bigint[]]>(c.pool, OBSERVE, 'observe', [[ctx.twapWindow, 0]], block);
            sqrt = twapSqrt(tickCumulatives, ctx.twapWindow); priceSource = 'twap';
        } catch (error) {
            sqrt = await this.sqrtPrice('v3', c.pool, '0x', block);
            // Run B16b item 1: an uninitialised pool (slot0 zero), or one with no TWAP history (observe answered with a
            // revert, not an RPC failure) and zero in-range liquidity, is empty.
            if (sqrt === 0n) throw new EmptyPoolError('uninitialised: slot0 sqrtPriceX96 is zero');
            if (ctx.twapWindow > 0 && !isTransportFailure(error) && await this.call<bigint>(c.pool, LIQUIDITY, 'liquidity', [], block) === 0n)
                throw new EmptyPoolError('empty: in-range liquidity is zero and the pool has no TWAP history');
        }
        const price = usdFromSqrtPrice(sqrt, quoteIsToken0, ctx.quoteDecimals, uDec);
        return { id: c.pool.toLowerCase(), kind: c.kind, venue: c.factory.toLowerCase() as Address, quoteIsToken0, usdToken, tier,
            usd: tvlUsd(quoteRaw, ctx.quoteDecimals, usdRaw, uDec, ctx.quoteUsd), measure: 'tvl', price, priceSource, deviationBps: deviationBps(price, ctx.quoteUsd), pool: c.pool.toLowerCase() as Address };
    }
}
