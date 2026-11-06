import { isAddress, stringToHex, zeroAddress } from 'viem';
import type { Address } from 'viem';
import { alertText } from '../../core/alerts/index.ts';
import type { Severity } from '../../core/alerts/index.ts';
import { setRuntime } from '../../core/api/observations.ts';
import { addonRevertOf, feedExists, readFeed, readIsKeeper, readObservation } from './addon.ts';
import type { RecorderFeed } from './addon.ts';
import { isTransportFailure } from './planner.ts';
import { deviationBps, parseVenue, spotUsd } from './monitor-twap-guard.ts';
import type { TwapVenue } from './monitor-twap-guard.ts';
import type { P9Monitor, PricePool } from './monitor.ts';

/**
 * Run B18 item 2 (design §7 item 2, ADDON_CONTRACTS.md §2): the add-on's alerts, one pass of them at every monitor pass (30
 * s), whether or not the duty may send. `p9:quote-unpriced` still fires as before (the route check, on the registry's
 * answer); these say why.
 */
/** The registry's kinds of the add-on's two readers (each reader's `KIND`, a right-padded bytes32). */
export const KIND_RECORDED = stringToHex('V4_RECORDED_TWAP', { size: 32 }), KIND_SAFE = stringToHex('SAFE_SET_PRICE', { size: 32 });
export type RouteMode = 'recorded' | 'safe' | 'pool';
export const routeMode = (pool: Pick<PricePool, 'kind'>): RouteMode => pool.kind === KIND_RECORDED ? 'recorded' : pool.kind === KIND_SAFE ? 'safe' : 'pool';

export const ADDON_STALE_ALERT = 'p9:addon-feed-stale', ADDON_UNREADABLE_ALERT = 'p9:addon-unreadable', ADDON_BAND_EDGE_ALERT = 'p9:addon-band-edge',
    ADDON_M1_EXPIRING_ALERT = 'p9:addon-m1-expiring', ADDON_KEEPER_MISMATCH_ALERT = 'p9:addon-keeper-mismatch', ADDON_UNKNOWN_FEED_ALERT = 'p9:addon-unknown-feed', ADDON_M1_DIVERGENCE_ALERT = 'p9:addon-m1-divergence';
/** An M1 price warns this long before its expiry. */
export const M1_EXPIRY_WARN_S = 86_400;
/** The band-edge warning: within this share of the band's width of an edge (design §7 item 2: 20 %). */
export const BAND_EDGE_NUM = 1n, BAND_EDGE_DEN = 5n;
const READ_SIG = 'function read((address pool,bytes32 poolId,bool quoteIsToken0,uint8 quoteDecimals,uint8 usdDecimals,uint32 twapWindow,uint128 minLiquidity) r) view returns (uint256)';

/**
 * `p9:addon-feed-stale`: warn past maxAge / 2 (half the slots missed); from maxAge (the next second's reads refuse) critical
 * when an admitted quote prices from the feed, and still warn when none does (M, 2026-11-02: the gap stops nothing yet).
 */
export function staleLevel(age: number, maxAge: number, routed: boolean): Severity | null { return age >= maxAge ? routed ? 'critical' : 'warn' : age * 2 > maxAge ? 'warn' : null; }
/** Is `price` within 20 % of the band's width of an edge (or past one)? */
export function nearBandEdge(price: bigint, lo: bigint, hi: bigint): boolean {
    const margin = (hi - lo) * BAND_EDGE_NUM / BAND_EDGE_DEN;
    return price - lo < margin || hi - price < margin;
}
interface Read { price: bigint | null; reason: string | null; args: string[] }
/** What the route's reader answers now, or its refusal by name. An RPC failure is no refusal: it throws, and the alerts stand. */
async function readerAnswer(m: P9Monitor, pool: PricePool, quoteDecimals: number, block: bigint): Promise<Read> {
    try {
        const price = await m.module.planner.external<bigint>(pool.reader, READ_SIG, 'read', [{ pool: pool.pool, poolId: pool.poolId, quoteIsToken0: pool.quoteIsToken0, quoteDecimals, usdDecimals: pool.usdDecimals, twapWindow: pool.twapWindow, minLiquidity: pool.minLiquidity }], block);
        return { price, reason: null, args: [] };
    } catch (error) {
        if (isTransportFailure(error)) throw error;
        const named = addonRevertOf(error);
        return { price: null, reason: named?.name ?? 'Unknown', args: named ? named.args.map(String) : [alertText(error)] };
    }
}
/** Round 8 C1: `GapInWindow(gapEnd, target)` clears once the window starts at the gap's end: at gapEnd + window. */
export function gapReadsAgainAt(args: readonly string[], window: number | bigint): number | null {
    const end = Number(args[0]);
    return Number.isFinite(end) && end > 0 ? end + Number(window) : null;
}
export const WHY: Readonly<Record<string, string>> = {
    Stale: 'the latest sample is older than the feed\'s maxAge: the keeper is not feeding it (see p9:addon-feed-stale, p9:addon-poke-skip-run, the wallet and send.json modules.addon)',
    TooFewSamples: 'fewer than minSamples samples lie inside the window: after an outage the quote waits for new samples, then GapInWindow until a full window has passed',
    GapInWindow: 'the window starts before the end of the feed\'s latest gap (an interval over maxAge between two samples, recorded as gapEndOf): after an outage the quote reads again one full window after the keeper\'s first new sample, so none of the window holds the tick from before the gap (round 8 C1)',
    HookCodeChanged: 'the named hook\'s code is not the code pinned when it was named: the recorder refuses to sample it, so its reads go Stale within maxAge. The Safe reviews the new code, then removeFeed and addFeed (round 8 C4)',
    OneChangePerBlock: 'the Safe feed takes one unflagged price change per block: a second, different price waits a block, or carries overrideMaxChange (round 8 C2)',
    ShortHistory: 'the ring does not reach back over the window: a new feed, or minSpacing lowered',
    OutsideBand: 'the recorded price is outside the Safe\'s band: if the market moved, the Safe resets the band (setBand); if it did not, the price is wrong',
    LiquidityBelowFloor: 'the latest sampled liquidity is under the feed\'s floor: the pool was drained',
    WindowLiquidityBelowFloor: 'the window\'s harmonic-mean liquidity is under the feed\'s floor: recovery lags on purpose, nearly a window after real depth returns (ADDON_CONTRACTS §1 item 4)',
    LiquidityTooLow: 'the latest or the window\'s mean liquidity is under the route\'s minLiquidity',
    WindowTooThin: 'minSamples × 2 × minSpacing is under the route\'s window: a Safe setFeedParams made the feed too thin for the route (design §6.5)',
    BandNotSet: 'the feed has no band: the Safe\'s setBand has not run',
    Expired: 'the Safe\'s price is past its expiry',
    NoPrice: 'no price: unset or cleared by the Safe',
};

/**
 * Run B18 item 3: the monitor file's `addon` block. `m1Pools`: per M1 asset, its own Uniswap v4 pool (`{ kind: "v4", manager,
 * key }`, hooks and a native counter allowed: Portal 7/8 tokens' pools have both). `m1DivergenceWarnBps`: required with any
 * pool, no default, as the guard's band (AF-29). `enabled: false` keeps the block validated and unused. Absent: none.
 */
export interface AddonMonitorPolicy { enabled: boolean; m1Pools: Readonly<Record<string, TwapVenue>>; m1DivergenceWarnBps: number | null }
export function parseAddonMonitor(input: unknown): AddonMonitorPolicy | undefined {
    if (input === undefined) return undefined;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('p9-monitor addon must be an object');
    const a = input as Record<string, unknown>;
    const stray = Object.keys(a).find(k => !['enabled', 'm1Pools', 'm1DivergenceWarnBps'].includes(k));
    if (stray) throw Error(`unknown p9-monitor addon key: ${stray}`);
    if (a.enabled !== undefined && typeof a.enabled !== 'boolean') throw Error('p9-monitor addon.enabled must be true or false');
    const pools = a.m1Pools ?? {};
    if (!pools || typeof pools !== 'object' || Array.isArray(pools)) throw Error('p9-monitor addon.m1Pools must be an object');
    const m1Pools: Record<string, TwapVenue> = {};
    for (const [asset, value] of Object.entries(pools)) {
        if (!isAddress(asset) || asset.toLowerCase() === zeroAddress) throw Error('p9-monitor addon.m1Pools names something that is not an asset address');
        const venue = parseVenue(asset.toLowerCase() as Address, value);
        if (venue.kind !== 'v4') throw Error('p9-monitor addon.m1Pools: an M1 asset\'s own pool is a v4 pool (kind v4, manager, key)');
        m1Pools[asset.toLowerCase()] = venue;
    }
    const bps = a.m1DivergenceWarnBps;
    if (bps !== undefined && (!Number.isSafeInteger(bps) || Number(bps) < 1 || Number(bps) > 10_000)) throw Error('p9-monitor addon.m1DivergenceWarnBps must be a whole number of basis points from 1 to 10000');
    if (Object.keys(m1Pools).length > 0 && bps === undefined) throw Error('p9-monitor addon.m1DivergenceWarnBps is required with addon.m1Pools (no default: M sets the band)');
    return a.enabled === false ? { enabled: false, m1Pools: {}, m1DivergenceWarnBps: null } : { enabled: true, m1Pools, m1DivergenceWarnBps: bps === undefined ? null : Number(bps) };
}

/** One pass. `configured`: the duty's feed assets; `routes` come from the admitted quotes' live routes. */
export async function addonPass(m: P9Monitor, block: bigint, now: number): Promise<void> {
    // Run B18 item 3: no add-on block and no add-on reader bound: no add-on route can exist here; not one read is spent.
    if (!m.module.addon && !m.policy?.addonRoutes) return;
    const p = m.module.planner, reg = p.addresses.quoteRegistry, duty = m.module.addon, conditions: { key: string; active: boolean; payload: Record<string, unknown>; severity?: Severity }[] = [];
    const timestamp = Number(BigInt((await m.module.header(block)).timestamp));
    const routed = new Map<string, { quote: Address; pool: PricePool; decimals: number; mode: RouteMode }>();
    for (const q of m.admittedQuotes?.() ?? []) {
        if (q.isUsd || q.kind !== 0) continue;
        const quote = q.quote.toLowerCase() as Address;
        if (await p.reader.call<boolean>('QuoteRegistry', reg, 'revoked', [quote], block)) continue;
        const [pools] = await p.reader.call<readonly [PricePool[], number]>('QuoteRegistry', reg, 'pricePools', [quote], block);
        for (const pool of pools) {
            const mode = routeMode(pool);
            if (mode === 'pool') continue;
            routed.set(`${quote}:${mode}`, { quote, pool, decimals: q.decimals, mode });
        }
    }
    if (duty) {
        const { recorder, keeper } = duty.config, ok = await readIsKeeper(p, recorder, keeper, block), noKey = duty.keyMissing();
        conditions.push({ key: ADDON_KEEPER_MISMATCH_ALERT, active: !ok || noKey, severity: 'critical', payload: { recorder, keeper, isKeeper: ok, keyOnThisHost: !noKey, block: block.toString(),
            note: !ok ? 'addon.keeper is not a keeper of the recorder (recorder.isKeeper false): the duty sends nothing, so every feed goes stale and its quote stops pricing within maxAge. The Safe\'s recorder.setKeeper(keeper, true), or fix addon.keeper in p9.yaml'
                : 'sending is on (send.json modules.addon) but no keystore here holds addon.keeper: the duty sends nothing, so every feed goes stale and its quote stops pricing within maxAge. Add the key to KEEPER_KEYSTORES, or fix addon.keeper in p9.yaml' } });
    }
    // M3: every configured feed, and every recorded route's feed.
    const m3 = new Map<string, Address>();
    for (const asset of duty?.assets() ?? []) m3.set(asset.toLowerCase(), duty!.config.recorder);
    for (const r of routed.values()) if (r.mode === 'recorded') m3.set(r.quote, r.pool.pool.toLowerCase() as Address);
    for (const [asset, recorder] of m3) {
        const route = routed.get(`${asset}:recorded`), a = asset as Address;
        const feed: RecorderFeed = await readFeed(p, recorder, a, block);
        const known = feedExists(feed);
        // Under `feeds: all` a feed the Safe removed is simply gone; a named asset, or a live route, with no feed is a fault.
        conditions.push({ key: `${ADDON_UNKNOWN_FEED_ALERT}:${asset}`, active: !known && (Boolean(route) || duty?.config.feeds !== 'all'), payload: { asset, recorder, routed: Boolean(route),
            note: 'p9.yaml\'s addon.feeds names this asset but the recorder has no feed for it (poolId 0): nothing is fed. The Safe\'s addFeed has not run, or removeFeed did' } });
        let age: number | null = null;
        if (known) {
            const last = await readObservation(p, recorder, a, Number(feed.index), block);
            age = timestamp - Number(last.ts);
            const level = staleLevel(age, Number(feed.maxAge), Boolean(route));
            conditions.push({ key: `${ADDON_STALE_ALERT}:${asset}`, active: level !== null, severity: level ?? 'warn', payload: { asset, recorder, ageS: age, maxAge: Number(feed.maxAge), lastSample: Number(last.ts), routed: Boolean(route),
                note: age >= Number(feed.maxAge) ? `no sample for at least maxAge: ${route ? 'the reader refuses (Stale) and the quote stops pricing' : 'a read would refuse (Stale); no route uses this feed yet, so this stays a warning until one does (critical at once then), but the gap shows in its sample history (DR-C-110)'}. Check the keeper's wallet, send.json modules.addon, and p9:addon-poke-skip-run`
                    : 'the last sample is older than maxAge / 2: the keeper has missed slots. At maxAge reads refuse' } });
        }
        let read: Read | null = null;
        if (route) {
            read = await readerAnswer(m, route.pool, route.decimals, block);
            if (read.reason) conditions.push({ key: `${ADDON_UNREADABLE_ALERT}:${asset}:${read.reason}`, active: true, severity: 'critical', payload: { asset, reader: route.pool.reader, recorder, reason: read.reason, args: read.args,
                ...(read.reason === 'GapInWindow' ? { readsAgainAt: gapReadsAgainAt(read.args, route.pool.twapWindow) } : {}),
                note: `the reader refuses this quote's route: ${WHY[read.reason] ?? 'see the add-on\'s errors (ADDON_CONTRACTS §2.1, §2.2)'}${read.reason === 'GapInWindow' ? `; it reads again at ${gapReadsAgainAt(read.args, route.pool.twapWindow)} (the gap's end plus the window), if the keeper keeps feeding` : ''}. The registry leaves the pool out; p9:quote-unpriced fires when nothing else prices the quote` } });
        }
        if (known && feed.bandHi > 0n) {
            // OutsideBand carries the price (price, lo, hi): past an edge counts as near it, so the Safe sees both.
            const price = read?.price ?? (read?.reason === 'OutsideBand' ? BigInt(read.args[0]!) : null);
            if (price !== null) conditions.push({ key: `${ADDON_BAND_EDGE_ALERT}:${asset}`, active: nearBandEdge(price, feed.bandLo, feed.bandHi), payload: { asset, priceUsd: price.toString(), bandLo: feed.bandLo.toString(), bandHi: feed.bandHi.toString(),
                note: 'the recorded price is within 20 % of the band\'s width of an edge: outside the band the reader refuses and the quote stops pricing. The Safe resets the band (setBand; tools/deploy-config addon_batch.py --op set-band, within its ceiling)' } });
        }
        setRuntime(m.store, `p9:addon-read:${asset}`, { asset, mode: 'recorded', recorder, routed: Boolean(route), known, ageS: age, priceUsd: read?.price?.toString() ?? null, refused: read?.reason ?? null, bandLo: feed.bandLo?.toString() ?? null, bandHi: feed.bandHi?.toString() ?? null, block: block.toString(), at: now }, now);
    }
    // M1: every route on the Safe's price feed. Only its expiry applies; no pool to check (item 3).
    for (const r of routed.values()) {
        if (r.mode !== 'safe') continue;
        const feed = r.pool.pool.toLowerCase() as Address;
        const [price, expiry] = await p.external<readonly [bigint, bigint]>(feed, 'function priceOf(address) view returns (uint192 price,uint64 expiry)', 'priceOf', [r.quote], block);
        const left = Number(expiry) - timestamp, cleared = price === 0n, expired = !cleared && left < 0, active = cleared || expired || left <= M1_EXPIRY_WARN_S;
        conditions.push({ key: `${ADDON_M1_EXPIRING_ALERT}:${r.quote}`, active, severity: cleared || expired ? 'critical' : 'warn', payload: { asset: r.quote, feed, priceUsd: price.toString(), expiry: Number(expiry), secondsLeft: left, cleared,
            note: cleared ? 'the Safe\'s price is cleared (no price): the reader refuses and this quote stops pricing until feed.setPrice'
                : expired ? 'the Safe\'s price has expired: the reader refuses and this quote stops pricing until feed.setPrice. A stored bond price can outlive it by up to about 10 minutes (ADDON_CONTRACTS §2.3)'
                    : 'the Safe\'s price expires within 24 h: the signers set it again before then (feed.setPrice), or the quote stops pricing' } });
        // Run B18 item 3: the Safe's price against the asset's own v4 spot, where the file names the pool and there is a price.
        const own = m.policy?.addon?.m1Pools[r.quote], warnBps = m.policy?.addon?.m1DivergenceWarnBps ?? null;
        let divergence: { spotUsd: string; deviationBps: string } | { spotError: string } | null = null;
        if (own && warnBps !== null && !cleared && !expired) {
            try {
                const spot = await spotUsd(p, r.quote, own, block, true), deviation = deviationBps(price, spot.price);
                divergence = { spotUsd: spot.price.toString(), deviationBps: deviation.toString() };
                conditions.push({ key: `${ADDON_M1_DIVERGENCE_ALERT}:${r.quote}`, active: deviation > BigInt(warnBps), payload: { asset: r.quote, safePriceUsd: price.toString(), spotUsd: spot.price.toString(), deviationBps: deviation.toString(), warnBps, poolId: own.kind === 'v4' ? own.poolId : null,
                    note: 'the Safe\'s price differs from the asset\'s own pool by more than the band: the signers check the price (feed.setPrice, or clearPrice for a wrong one). The pool\'s spot is context, and a thin pool\'s is easily moved: nothing is sent and no reader sees it' } });
            } catch (error) {
                if (isTransportFailure(error)) throw error;
                divergence = { spotError: alertText(error) };
            }
        }
        const read = await readerAnswer(m, r.pool, r.decimals, block);
        // Expired and NoPrice are the alert above; anything else the reader says is its own.
        if (read.reason && read.reason !== 'Expired' && read.reason !== 'NoPrice') conditions.push({ key: `${ADDON_UNREADABLE_ALERT}:${r.quote}:${read.reason}`, active: true, severity: 'critical', payload: { asset: r.quote, reader: r.pool.reader, feed, reason: read.reason, args: read.args, note: `the reader refuses this quote's route: ${WHY[read.reason] ?? 'see the add-on\'s errors (ADDON_CONTRACTS §2.3)'}` } });
        setRuntime(m.store, `p9:addon-read:${r.quote}`, { asset: r.quote, mode: 'safe', feed, routed: true, priceUsd: price.toString(), expiry: Number(expiry), secondsLeft: left, refused: read.reason, divergence, block: block.toString(), at: now }, now);
    }
    // A key that left this pass (a reason that ended, a route that moved away) resolves, as the route check's do.
    m.store.tx(() => {
        const keys = conditions.map(c => c.key), old = m.get<{ keys?: string[] }>('addon:keys');
        for (const key of old?.keys ?? []) if (!keys.includes(key)) m.condition(key, false, 0, now);
        for (const c of conditions) m.condition(c.key, c.active, 0, now, c.payload, c.severity ?? 'warn');
        m.put('addon:keys', { keys, block }, now);
    });
}
