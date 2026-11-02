/**
 * Run B15 (2026-10-27): the three keeper items contracts run A18 handed over after Aero's full launch on Arc (contracts
 * AF-290): Aero's new CL factory in the monitor (item 1), a drained primary pool (item 2, AF-253), the guard after A18
 * (item 3, AF-264). Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, encodeEventTopics, toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { BOND_REFRESH_FAILED_ALERT, P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { BOND_PRIMARY_REASON, DEEPER_POOL_UNAPPROVED_ALERT, P9Monitor, TWAP_GUARD_VENUE_ALERT, poolIdentity } from '../src/modules/p9/monitor.ts';
import type { MonitorPolicy, PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { QUOTES_STREAM } from '../src/modules/p9/monitor-route.ts';
import type { RouteCandidate } from '../src/modules/p9/monitor-route.ts';
import { sqrtAtTick } from '../src/modules/p9/monitor-math.ts';
import { GUARD_KEEP_DEN, GUARD_KEEP_NUM, TWAP_AUTO_MIN_USD, chooseGuardVenue, guardKeepUsd, v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import { event } from '../src/modules/p9/abi.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, E18 = 10n ** 18n;
const usd = (whole: number) => BigInt(whole) * E18, raw6 = (whole: number) => BigInt(whole) * 1_000_000n;
/** Synthetic quotes and USDC (above USDC's address, so USDC is every pool's token0). */
const USDC = a(0x36), EURC = a(0x41), XAUM = a(0x42), ARGUS = a(0x43), CIRBTC = a(0x44), WETH = a(0x45), BASKET = a(0x46);
/** The production venues of deploy/p9-monitor.json.example, lower case (no request is made to them). */
const V3_FACTORY = '0xf0db7b58379503491d857db50ac9ece64c653918' as Address, AERO_LITE = '0xb89df768af2cfe637ceb352c587fe8edaf491d03' as Address;
const AERO_CL = '0x7f83235643181e440433400a027618cd50879751' as Address;
const V3_READER = a(0x931), AERO_READER = a(0x933);
const K_V3 = ('0x' + '56'.repeat(32)) as Hex, K_AERO = ('0x' + 'ae'.repeat(32)) as Hex;
const QUOTE_REGISTRY = a(15);

// ---------------------------------------------------------------- the real adapter over a synthetic registry and chain

interface ChainPool { factory: Address; tier: number; quote: Address; /** [quote, USDC] raw balances (6 decimals) */ balances: [bigint, bigint]; tick?: number; /** the pool's factory() answer, when it lies */ claims?: Address }
/** The monitor file of the example (the three venues and their tiers; the v4 PoolManager left out: no v4 pools here). */
const CONFIG = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [XAUM]: '100' }, routerPendingRaw: { [XAUM]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000,
    identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [V3_READER]: { mode: 'v3' } },
    priceFactories: [{ factory: V3_FACTORY, kind: 'v3', tiers: [100, 500, 3000, 10000] }, { factory: AERO_LITE, kind: 'cl', tiers: [1, 10, 50, 100, 200, 2000] },
        { factory: AERO_CL, kind: 'cl', tiers: [1, 10, 50, 100, 150, 200, 250] }],
    twapGuard: { band: { warnBps: 200, criticalBps: 500 }, autoMinUsd: 30000, venues: {} } };
/** A deploy-time registry: Uniswap v3 and Aero Lite approved (each its own kind and reader); Aero's full-launch factory not yet. */
function rig() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: QUOTE_REGISTRY };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [XAUM]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const venues: Record<string, [boolean, Hex]> = { [V3_FACTORY]: [true, K_V3], [AERO_LITE]: [true, K_AERO] };
    const readers: Record<string, Address> = { [K_V3]: V3_READER, [K_AERO]: AERO_READER };
    const routes: Record<string, PricePool[]> = {}, pools: Record<string, ChainPool> = {}, calls: string[] = [];
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => {
        calls.push(`registry:${name}`);
        const x = String(args?.[0] ?? '').toLowerCase();
        return ({ pricePools: [routes[x] ?? [], 0], priceVenues: venues[x] ?? [false, ('0x' + '00'.repeat(32)) as Hex], priceReader: readers[x] ?? zeroAddress, isCurrentPriceOnly: false,
            decimals: 6, priceUsd: [E18, 1n, true], isUsd: x === USDC, kind: 0, revoked: false } as Record<string, unknown>)[name] as T;
    };
    planner.external = async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        const t = to.toLowerCase();
        calls.push(`${t}:${name}`);
        if (name === 'decimals') return 6 as T;
        if (name === 'getPool') {
            const [x, y] = [String(args[0]).toLowerCase(), String(args[1]).toLowerCase()];
            const hit = Object.entries(pools).find(([, p]) => p.factory === t && p.tier === Number(args[2]) && [x, y].includes(p.quote) && [x, y].includes(USDC));
            return (hit ? hit[0] : zeroAddress) as T;
        }
        if (name === 'balanceOf') {
            const p = pools[String(args[0]).toLowerCase()];
            if (!p) throw Error(`balance of an unknown pool ${String(args[0])}`);
            return (t === p.quote ? p.balances[0] : p.balances[1]) as T;
        }
        const p = pools[t];
        if (!p) throw Error(`unexpected view ${name} on ${to}`);
        const tick = p.tick ?? 0;
        // USDC is token0 (the lower address): the quote's price in USDC is the inverse of the pool price; tick 0 is $1.
        return ({ token0: USDC, token1: p.quote, factory: p.claims ?? p.factory, fee: p.tier, tickSpacing: p.tier, observe: [[0n, BigInt(tick) * 10n], [0n, (10n << 128n) / 1000n]],
            slot0: [sqrtAtTick(tick), tick] } as Record<string, unknown>)[name] as T;
    };
    /** The registry's QuoteAdmitted records as the `quotes` stream keeps them (USDC the USD set; `kind` 1 a basket). */
    const admit = (quote: Address, kind = 0, isUsd = false) => store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?)', QUOTES_STREAM, quote, 11, quote,
        JSON.stringify({ quote, kind, isUsd, decimals: 6, block: '11' }));
    admit(USDC, 0, true);
    const route = (quote: Address, pool: Address, factory = V3_FACTORY, tier = 500, balances: [bigint, bigint] = [raw6(100), raw6(100)]) => {
        pools[pool] = { factory, tier, quote, balances };
        routes[quote] = [{ reader: factory === V3_FACTORY ? V3_READER : AERO_READER, currentPriceOnly: false, kind: factory === V3_FACTORY ? K_V3 : K_AERO, pool, poolId: H, quoteIsToken0: false, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n }];
        admit(quote);
    };
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string; count: number }>('SELECT state,severity,payload,count FROM alerts WHERE key=?', key);
    const payload = (key: string) => JSON.parse(alert(key)!.payload) as Record<string, unknown>;
    return { store, reader, planner, module, venues, readers, routes, pools, calls, admit, route, alert, payload };
}

test('B15 item 1: Aero\'s full-launch CL factory is a second `cl` priceFactories entry with no new reader binding; the example carries it as a production value at its seven spacings; the parser accepts two entries of one kind and still refuses one address twice', () => {
    const f = rig();
    // A18 (AF-290) confirmed: `readers` is keyed by the reader the registry binds to a venue KIND (priceReader(kind)); the new
    // factory's kind is AERO_LITE_TWAP, whose reader is the Aero Lite reader, so the existing { mode: v3 } entry covers both.
    const runtime = createP9MonitorRuntime(f.module, { ...CONFIG, readers: { [V3_READER]: { mode: 'v3' }, [AERO_READER]: { mode: 'v3' } } });
    assert.ok(runtime.monitor);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [...CONFIG.priceFactories, { factory: AERO_CL, kind: 'cl', tiers: [1] }] }), /duplicate price factory/);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [{ factory: AERO_CL, kind: 'cl', tiers: [1, 1] }] }), /duplicate price tier/);
    const root = fileURLToPath(new URL('..', import.meta.url));
    const example = JSON.parse(readFileSync(join(root, 'deploy', 'p9-monitor.json.example'), 'utf8')) as { priceFactories: { factory?: string; kind: string; tiers?: number[] }[]; readers: Record<string, unknown> };
    const cl = example.priceFactories.filter(x => x.kind === 'cl');
    assert.deepEqual(cl.map(x => [x.factory, x.tiers]), [['0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03', [1, 10, 50, 100, 200, 2000]], ['0x7F83235643181E440433400a027618Cd50879751', [1, 10, 50, 100, 150, 200, 250]]]);
    // Run B18 item 4 added the add-on's two reader placeholders (modes recorded and safe); the pool readers are still these two.
    assert.equal(Object.values(example.readers as Record<string, { mode: string }>).filter(r => r.mode === 'v3' || r.mode === 'v4').length, 2, 'no reader added for the new factory');
    assert.ok(createP9MonitorRuntime(f.module, example).monitor, 'the example parses');
    const examples = readFileSync(join(root, 'deploy', 'EXAMPLES.md'), 'utf8'), handoff = readFileSync(join(root, 'HANDOFF.md'), 'utf8');
    assert.match(examples, /Aero's full-launch CL factory \(`0x7F83…9751`, tick spacings 1\/10\/50\/100\/150\/200\/250/);
    assert.match(handoff, /\| `p9:deeper-pool-unapproved:<quote>:<pool>` \| warn \|/);
    assert.match(handoff, /\| `p9:bond-refresh-failed:<quote>` \| \*\*critical\*\* \|/);
    f.store.close();
});

test('B15 item 1 and 3(b): before the Safe approves 0x7F83 its pools are never route, guard or deeper-pool candidates (only p9:deeper-pool-unapproved, naming the venue); approved, they are candidates at the next route check with no restart, and the guard takes one for XAUM with no config change', async () => {
    const f = rig();
    const XAUM_V3 = a(0x501), XAUM_LITE = a(0x502), XAUM_NEW = a(0x503), XAUM_THIN = a(0x504);
    f.route(XAUM, XAUM_V3);                                                                                  // $200 of TVL, the route's one pool
    f.pools[XAUM_LITE] = { factory: AERO_LITE, tier: 100, quote: XAUM, balances: [raw6(97), raw6(98)] };      // $195 (A18: XAUM's best approved candidate)
    f.pools[XAUM_NEW] = { factory: AERO_CL, tier: 50, quote: XAUM, balances: [raw6(30_000), raw6(30_000)] }; // $60,000 on the unapproved venue
    f.pools[XAUM_THIN] = { factory: AERO_CL, tier: 150, quote: XAUM, balances: [raw6(50), raw6(50)] };        // $100: shallower than the route
    const runtime = createP9MonitorRuntime(f.module, { ...CONFIG, readers: { [V3_READER]: { mode: 'v3' }, [AERO_READER]: { mode: 'v3' } } }), m = runtime.monitor;
    // The candidate source probes the new factory at its seven spacings, as every entry at every tier.
    f.calls.length = 0;
    const found = await m.policy.liquidity.alternatives(XAUM, f.routes[XAUM]!, { usd: [USDC], quoteUsd: E18, quoteDecimals: 6, agreementBps: 200n, twapWindow: 10 }, 100n);
    assert.equal(f.calls.filter(c => c === `${AERO_CL}:getPool`).length, 7 + 2, 'seven spacings, then each found pool\'s factory confirmation');
    assert.deepEqual(found.map(c => c.id), [XAUM_LITE], 'the unapproved venue yields no candidate (B11, confirmed)');
    await m.prices(XAUM, 100n, 1000); await m.twapGuard(XAUM, 100n, 1000);
    const unapproved = `${DEEPER_POOL_UNAPPROVED_ALERT}:${XAUM}:${XAUM_NEW}`;
    assert.deepEqual([f.alert(unapproved)?.state, f.alert(unapproved)?.severity], ['firing', 'warn']);
    const p = f.payload(unapproved);
    assert.deepEqual([p.venue, p.kind, p.tier, p.usd, p.registeredUsd, p.approved, p.reader, p.priceSource], [AERO_CL, 'cl', 50, '60000', '200', false, null, 'twap']);
    assert.match(String(p.note), new RegExp(`configured venue ${AERO_CL}, which the registry has not approved .*runbook §6\\.7: setPriceVenue`));
    assert.equal(f.alert(`${DEEPER_POOL_UNAPPROVED_ALERT}:${XAUM}:${XAUM_THIN}`), undefined, 'a shallower unapproved pool raises nothing');
    assert.equal(f.alert(`p9:deeper-pool:${XAUM}:${XAUM_NEW}`), undefined, 'not a deeper-pool candidate');
    assert.equal(f.alert(`p9:route-thin:${XAUM}`), undefined, 'not a route candidate (the approved $195 pool does not qualify)');
    assert.equal(m.autoGuard(XAUM)!.choice, null, 'not a guard candidate');
    assert.equal(f.alert(`p9:twap-guard-missing:${XAUM}`)?.state, 'firing');
    assert.equal(f.payload(`p9:twap-guard-missing:${XAUM}`).reason, 'no candidate above $30000 (1 candidate seen)', 'XAUM has no guard (AF-264)');
    const state = m.get<{ unapproved: { id: string }[]; candidates: { id: string }[] }>(`prices:${XAUM}`)!;
    assert.deepEqual([state.candidates.map(c => c.id), state.unapproved.map(c => c.id).sort()], [[XAUM_LITE], [XAUM_NEW, XAUM_THIN].sort()]);
    // The Safe's runbook §6.7 batch: setPriceVenue(0x7F83, AERO_LITE_TWAP, true). Same process, same config: the next route check reads priceVenues again.
    f.venues[AERO_CL] = [true, K_AERO];
    await m.prices(XAUM, 700n, 2000); await m.twapGuard(XAUM, 700n, 2000);
    assert.equal(f.alert(unapproved)?.state, 'resolved', 'the informational key leaves with the approval');
    const deeper = f.alert(`p9:deeper-pool:${XAUM}:${XAUM_NEW}`);
    assert.deepEqual([deeper?.state, f.payload(`p9:deeper-pool:${XAUM}:${XAUM_NEW}`).reader], ['firing', AERO_READER], 'a candidate now, bound to the Aero Lite reader');
    assert.equal(f.alert(`p9:route-thin:${XAUM}`)?.state, 'firing');
    const choice = m.autoGuard(XAUM)!.choice!;
    assert.deepEqual([choice.pool, choice.venue, choice.kind, choice.priceSource, choice.v4Only, choice.usd], [XAUM_NEW, AERO_CL, 'cl', 'twap', false, '60000']);
    assert.equal(f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).change, 'chosen');
    assert.equal(f.alert(`p9:twap-guard-missing:${XAUM}`)?.state, 'resolved');
    assert.equal(f.alert(`p9:twap-deviation:${XAUM}`), undefined, 'the guard compares against the new pool (its slot0 agrees)');
    // A de-approval (the Safe revokes the venue) takes the pools out again at the next route check: the choice drops.
    f.venues[AERO_CL] = [false, K_AERO];
    await m.prices(XAUM, 1300n, 3000);
    assert.deepEqual([m.autoGuard(XAUM)!.choice, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).change, f.alert(unapproved)?.state, f.alert(`p9:deeper-pool:${XAUM}:${XAUM_NEW}`)?.state],
        [null, 'dropped', 'firing', 'resolved']);
    f.store.close();
});

test('B15 item 1: an unapproved pool that fails verification is skipped and named, never a failed route check (it is informational only); an approved one, since run B16 item 1, is skipped and named as well', async () => {
    const f = rig();
    const XAUM_V3 = a(0x501), LIAR = a(0x505);
    f.route(XAUM, XAUM_V3);
    f.pools[LIAR] = { factory: AERO_CL, tier: 1, quote: XAUM, balances: [raw6(1), raw6(1)], claims: a(0x666) };
    const m = createP9MonitorRuntime(f.module, CONFIG).monitor;
    await m.prices(XAUM, 100n, 1000);
    const state = m.get<{ unapprovedSkipped: { id: string; venue: string; error: string }[] }>(`prices:${XAUM}`)!;
    assert.deepEqual(state.unapprovedSkipped, [{ id: LIAR, venue: AERO_CL, error: 'alternative pool pair/factory mismatch' }]);
    assert.equal(f.alert(`${DEEPER_POOL_UNAPPROVED_ALERT}:${XAUM}:${LIAR}`), undefined);
    f.venues[AERO_CL] = [true, K_AERO];
    f.readers[K_AERO] = V3_READER;
    // Run B16 item 1: an approved one is skipped and named too (p9:route-candidate-skipped, warn); it no longer fails the check.
    await m.prices(XAUM, 700n, 2000);
    assert.deepEqual([f.alert(`p9:route-candidate-skipped:${XAUM}:${LIAR}`)?.severity, f.payload(`p9:route-candidate-skipped:${XAUM}:${LIAR}`).reason], ['warn', 'alternative pool pair/factory mismatch']);
    f.store.close();
});

// ---------------------------------------------------------------- the monitor over a fake adapter (B14's shape)

const pool = (over: Partial<PricePool> = {}): PricePool => ({ reader: V3_READER, currentPriceOnly: false, kind: K_V3, pool: a(0x61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n, ...over });
const cand = (id: Address | Hex, whole: number, over: Partial<RouteCandidate> = {}): RouteCandidate => ({ id: id.toLowerCase(), kind: 'v3', venue: V3_FACTORY, reader: V3_READER, quoteIsToken0: true, usdToken: USDC, tier: 500,
    usd: usd(whole), measure: 'tvl', price: E18, priceSource: 'twap', deviationBps: 0n, pool: id.toLowerCase() as Address, ...over });
const MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951' as Address, V4_READER = a(0x932);
/** A hookless v4 candidate whose id is A18's pool id (AF-264), kind v4, in-range notional, spot-priced. */
const v4cand = (poolId: Hex, whole: number, deviation: bigint, quoteIsToken0 = true): RouteCandidate => {
    const { pool: _pool, ...base } = cand(poolId, whole);
    return { ...base, kind: 'v4', venue: MANAGER, reader: V4_READER, quoteIsToken0, measure: 'depth', priceSource: 'spot', deviationBps: deviation, poolId, tickSpacing: 10 };
};
/** ARGUS/USDC fee 500 spacing 10 on the synthetic addresses (USDC is currency0): the id the guard rebuilds from the key, so it can read the pool. */
const ARGUS_KEYED = v4PoolId({ currency0: USDC, currency1: ARGUS, fee: 500, tickSpacing: 10, hooks: zeroAddress });
function fixture(over: Partial<MonitorPolicy> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: QUOTE_REGISTRY };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [XAUM]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const routes: Record<string, PricePool[]> = {}, candidates: Record<string, RouteCandidate[]> = {}, measured: Record<string, bigint> = {}, parts: Record<string, Address[]> = {};
    let basketReadFails = false;
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => {
        const q = String(args?.[0] ?? '').toLowerCase();
        if (name === 'basketParts') { if (basketReadFails) throw Error('basket read refused'); return [parts[q] ?? [], []] as T; }
        return ({ pricePools: [routes[q] ?? [], (routes[q]?.length ?? 0) > 1 ? 25 : 0], priceUsd: [E18, 1n, true], isUsd: q === USDC, decimals: 6 } as Record<string, unknown>)[name] as T;
    };
    planner.external = async <T>(...[_to, _sig, name]: Parameters<P9Planner['external']>) => ({ decimals: 6, token0: XAUM, token1: USDC, slot0: [1n << 96n, 0], extsload: toHex(1n << 96n, { size: 32 }) } as Record<string, unknown>)[name] as T;
    const policy: MonitorPolicy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [XAUM]: 100n }, routerPendingRaw: { [XAUM]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        twapGuard: { venues: {}, autoMinUsd: TWAP_AUTO_MIN_USD },
        liquidity: { async measure(p) { return measured[p.pool.toLowerCase()] ?? 1000n; }, async dollars() { return usd(5_000); }, async spot() { return E18; }, async alternatives(q) { return candidates[q.toLowerCase()] ?? []; } }, ...over };
    const monitor = new P9Monitor(module, policy);
    const admit = (quote: Address, kind = 0) => store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?)', QUOTES_STREAM, quote, 11, quote, JSON.stringify({ quote, kind, isUsd: quote === USDC, decimals: 6, block: '11' }));
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string; count: number }>('SELECT state,severity,payload,count FROM alerts WHERE key=?', key);
    const payload = (key: string) => JSON.parse(alert(key)!.payload) as Record<string, unknown>;
    return { store, reader, planner, module, policy, monitor, routes, candidates, measured, parts, admit, alert, payload, failBaskets: () => { basketReadFails = true; } };
}

test('B15 item 2 (AF-253): a two-pool quote whose PRIMARY is under its floor is critical while the other pool still prices it; the payload says why (the bond refresh) and names the basket that uses the quote; a drained second pool stays warn; a one-pool quote is critical as today', async () => {
    const f = fixture();
    const PRIMARY = a(0x601), SECOND = a(0x602), ONLY = a(0x603);
    const p0 = pool({ pool: PRIMARY }), p1 = pool({ pool: SECOND, poolId: ('0x' + '22'.repeat(32)) as Hex });
    f.routes[EURC] = [p0, p1]; f.routes[XAUM] = [pool({ pool: ONLY })];
    f.admit(USDC); f.admit(EURC); f.admit(XAUM); f.admit(BASKET, 1); f.admit(a(0x47), 1);
    f.parts[BASKET] = [USDC, EURC]; f.parts[a(0x47)] = [USDC, CIRBTC];
    const key = (q: Address, p: PricePool) => `p9:price-liquidity:${q}:${poolIdentity(p)}`;
    // EURC's primary (pricePools[0]) drained, its second pool at 17x: the quote prices, its bond does not.
    f.measured[PRIMARY] = 44n; f.measured[SECOND] = 1_740n;
    await f.monitor.prices(EURC, 100n, 1000);
    assert.deepEqual([f.alert(key(EURC, p0))?.state, f.alert(key(EURC, p0))?.severity], ['firing', 'critical']);
    let p = f.payload(key(EURC, p0));
    assert.deepEqual([p.primary, p.otherPoolsAboveFloor, p.routePools, p.baskets, p.bondRefresh], [true, 1, 2, [BASKET], BOND_PRIMARY_REASON]);
    assert.match(String(p.bondRefresh), /_refreshBond reads pricePools\[0\] only/);
    assert.match(String(p.note), /PRIMARY pool \(pricePools\[0\]\).*another route pool still prices the quote, but its bond refresh fails.*runbook §6\.5, the primary-pool rule/);
    assert.equal(f.alert(key(EURC, p1)), undefined);
    // The primary recovers, the second pool drains: warn, as before (the bond reads the primary).
    f.measured[PRIMARY] = 1_000n; f.measured[SECOND] = 50n;
    await f.monitor.prices(EURC, 700n, 2000);
    assert.equal(f.alert(key(EURC, p0))?.state, 'resolved');
    assert.deepEqual([f.alert(key(EURC, p1))?.state, f.alert(key(EURC, p1))?.severity, f.payload(key(EURC, p1)).primary], ['firing', 'warn', false]);
    assert.match(String(f.payload(key(EURC, p1)).note), /another route pool still prices the quote: open the runbook/);
    // Both drained: both critical (nothing prices); the primary's payload still carries the bond reason.
    f.measured[PRIMARY] = 10n;
    await f.monitor.prices(EURC, 1300n, 3000);
    assert.deepEqual([f.alert(key(EURC, p0))?.severity, f.alert(key(EURC, p1))?.severity], ['critical', 'critical']);
    assert.match(String(f.payload(key(EURC, p0)).note), /every launch on it stops pricing/);
    // A one-pool quote: critical as today; its only pool is its primary; no basket uses it.
    f.measured[ONLY] = 99n;
    await f.monitor.prices(XAUM, 100n, 1000);
    p = f.payload(key(XAUM, f.routes[XAUM]![0]!));
    assert.deepEqual([f.alert(key(XAUM, f.routes[XAUM]![0]!))?.severity, p.primary, p.baskets, p.otherPoolsAboveFloor], ['critical', true, [], 0]);
    // The basket composition unreadable: the floor alert is raised regardless, the payload names why the baskets are unknown.
    f.failBaskets();
    f.measured[PRIMARY] = 10n; f.measured[SECOND] = 1_740n;
    await f.monitor.prices(EURC, 1900n, 4000);
    p = f.payload(key(EURC, p0));
    assert.deepEqual([f.alert(key(EURC, p0))?.severity, p.baskets], ['critical', null]);
    assert.match(String(p.basketsUnknown), /basket read refused/);
    f.store.close();
});

// ---------------------------------------------------------------- item 2: the bond refresh's failure, through the plan and the receipt

const W = a(99), QUOTE = a(6);
const bondLaunch: Launch = { token: a(0x101), hook: a(0x201), escrow: a(0x301), locker: a(0x401), quote: QUOTE, poolId: H, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
/** BondPriceUpdated(quote, price, updatedAt): the refresh's proving event. */
function bondLog(quote: Address) {
    const abi = event('QuoteRegistry', 'BondPriceUpdated'), args: Record<string, unknown> = { quote, price: E18, updatedAt: 100n };
    return { address: QUOTE_REGISTRY, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as string[], data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])) };
}
/** The duty on (near the bond, unbonded, a token quote); the simulator answers the refresh with or without BondPriceUpdated, and every other action unproved. */
function bondRig() {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>(method: string) { return (method === 'eth_call' ? '0x' + '00'.repeat(32) : '0x0') as T; } }, a(9));
    let refreshWorks = false, refreshThrows = false;
    reader.call = async <T>(...[contract, , name]: Parameters<P9Reader['call']>): Promise<T> => {
        if (name === 'launchCount') return 1n as T;
        if (contract === 'TakeoverDesk' && name === 'pendingOf') return [] as T;
        if (name === 'legOwed') return [a(20), 10000, 10n] as T;
        if (name === 'epochInfo') return [0, 10n, [a(20)], [10000]] as T;
        if (name === 'pricePools') return [[pool({ pool: a(0x6f5) })], 0] as T;
        return ({ creatorOfRecord: a(22), payeesOf: [a(20)], currentEpoch: 2n, isExcluded: false, pendingOf: 10n, isUsd: false, bonded: false, bondTickLive: [100, 7n], effectiveRefTick: 95, BOND_NEAR_TICKS: 10n,
            launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], laneBudget: 0n, minCrankRaw: 1n,
            owedTreasury: 0n, poolForfeitOwed: 0n, dividendSurplusOwed: 0n, poolManager: a(15), allocated: 0n, kind: 0, pending: 0n, routerFeesOwed: 0n } as Record<string, unknown>)[name] as T;
    };
    reader.discover = async (block, start = 0n) => ({ status: 'configured' as const, total: 1n, next: 1n, launches: start === 0n ? [bondLaunch] : [], block });
    const planner = new P9Planner(reader, store, { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: QUOTE_REGISTRY }, [W],
        { floorRaw: { [QUOTE]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2, bondRefresh: { cadenceBlocks: 100n } },
        { async simulate(action) {
            if (action.kind !== 'refreshBondPrice') return { status: '0x1', blockNumber: '0xb', logs: [] };
            if (refreshThrows) throw Error('rpc unavailable');
            return { status: '0x1', blockNumber: '0xb', logs: refreshWorks ? [bondLog(QUOTE)] : [] };
        } });
    const m = new P9Module(planner);
    m.header = async (b: bigint) => ({ hash: ('0x' + '1'.padStart(32, '0') + b.toString(16).padStart(32, '0')) as Hex, timestamp: '0x64' });
    return { s, store, m, planner, set: (works: boolean, throws = false) => { refreshWorks = works; refreshThrows = throws; } };
}

test('B15 item 2 (AF-253): a bond refresh that simulates to (0,false) raises the critical p9:bond-refresh-failed:<quote> with the reason and the primary pool (it was a silent refusal); a simulation that throws changes nothing; a proved refresh resolves it; the included receipt does the same', async () => {
    const r = bondRig();
    await r.m.discover(100n);
    const key = `${BOND_REFRESH_FAILED_ALERT}:${QUOTE}`;
    const firing = () => r.s.db.get<{ state: string; severity: string; payload: string; count: number }>('SELECT state,severity,payload,count FROM alerts WHERE key=?', key);
    r.set(false);
    let plan = await r.m.plan(bondLaunch, W, 100n);
    const refused = plan.refused.find(x => x.target === `registry:refreshBondPrice:${QUOTE}`);
    assert.equal(refused?.reason, 'simulation did not prove completion', 'still refused (nothing is sent)');
    assert.deepEqual([firing()?.state, firing()?.severity], ['firing', 'critical'], 'and now alerted');
    const p = JSON.parse(firing()!.payload) as Record<string, unknown>;
    assert.deepEqual([p.quote, p.token, p.source, p.block, p.primaryPool], [QUOTE, bondLaunch.token, 'simulation', '100', a(0x6f5)]);
    assert.match(String(p.reason), /refreshBondPrice returned \(0,false\): QuoteRegistry\._refreshBond reads the route's primary pool \(pricePools\[0\]\) only/);
    assert.match(String(p.severityReason), /^critical: the duty refreshes only a launch within BOND_NEAR_TICKS of its bond/);
    // An RPC failure is not an answer: the alert is left as it is (no recovery implied).
    r.set(false, true);
    plan = await r.m.plan(bondLaunch, W, 200n);
    assert.match(String(plan.refused.find(x => x.target === `registry:refreshBondPrice:${QUOTE}`)?.reason), /rpc unavailable/);
    assert.equal(firing()?.state, 'firing');
    // The primary recovers: the next refresh proves and resolves the alert.
    r.set(true);
    plan = await r.m.plan(bondLaunch, W, 300n);
    assert.ok(plan.actions.some(x => x.kind === 'refreshBondPrice'));
    assert.equal(firing()?.state, 'resolved');
    // The receipt path: an included refresh with no BondPriceUpdated failed on chain; a proved receipt recovers.
    const action = plan.actions.find(x => x.kind === 'refreshBondPrice')!;
    await r.m.receipt(action, { status: '0x1', blockNumber: '0x190', logs: [] } as never, bondLaunch);
    assert.deepEqual([firing()?.state, JSON.parse(firing()!.payload).source], ['firing', 'receipt']);
    await r.m.receipt(action, { status: '0x1', blockNumber: '0x191', logs: [{ ...bondLog(QUOTE), blockNumber: '0x191', transactionHash: H, logIndex: '0x0' }] } as never, bondLaunch);
    assert.equal(firing()?.state, 'resolved');
    r.s.close();
});

test('B15 item 2: a basket\'s failed refresh names its constituents; nothing else in the keeper reads a bond (no bondPriceUsd call, no hook refreshBond planned)', async () => {
    const r = bondRig();
    const basket = { ...bondLaunch, quote: BASKET };
    const action = { module: 'p9', kind: 'refreshBondPrice', to: QUOTE_REGISTRY, data: '0x', targets: [`registry:refreshBondPrice:${BASKET}`],
        proof: [{ target: 't', address: QUOTE_REGISTRY, topic0: H, semantic: JSON.stringify({ version: 1, action: 'refreshBondPrice', match: { quote: BASKET, constituents: `${EURC},${CIRBTC}` } }) }] } as never;
    await r.planner.noteBondRefresh(basket, action, false, 100n, 'simulation', 1);
    const p = JSON.parse(r.s.db.get<{ payload: string }>('SELECT payload FROM alerts WHERE key=?', `${BOND_REFRESH_FAILED_ALERT}:${BASKET}`)!.payload) as Record<string, unknown>;
    assert.deepEqual([p.basket, p.constituents, p.primaryPool], [true, [EURC, CIRBTC], undefined]);
    const root = fileURLToPath(new URL('..', import.meta.url));
    const src = ['src/modules/p9/planner.ts', 'src/modules/p9/module.ts', 'src/modules/p9/monitor.ts', 'src/processes/crank.ts'].map(x => readFileSync(join(root, x), 'utf8')).join('\n');
    assert.ok(!/'bondPriceUsd'/.test(src), 'the keeper never calls bondPriceUsd');
    assert.ok(!/p9Action\('refreshBond'/.test(src), 'the hook\'s refreshBond is never planned');
    r.s.close();
});

// ---------------------------------------------------------------- item 3: the guard after A18 (AF-264)

/** A18's candidates (AF-264, from A16b's measurements at 28,070,266 under the committed routes): ids are A18's pools. */
const EURC_V4 = '0xeb0fd02fb8044d5514fb6e165ee134fd547eff0378bb33b76f4b81d8b03bd1ae' as Hex, ARGUS_V4 = '0xebde8959fac1a0a1f837189e7f00f40566f4c1fc6efa3b3c987222222fd31455' as Hex;
const EURC_LITE = '0xbe080ac37ad1305dfcc9521f5e6f68cfdc41b7fa' as Address, EURC_NEW = '0x6f57b4c22155cef09f17184c954f227ff0493742' as Address;
const CIRBTC_NEW = '0x86a68d86465bcf19779454e1b4d31368740503c7' as Address, WETH_NEW = '0xad5eea00214715cce97cdc4d0d13e9ee2b57eace' as Address, GBPA_NEW = '0xf343cabe8bf938a7e413824caea37bfd7afa9708' as Address;
const GBPA = a(0x48);

test('B15 item 3: A18\'s figures under this keeper\'s rule: EURC and ARGUS get v4-only guard venues, XAUM none; once 0x7F83 is approved EURC\'s CL pool replaces its v4-only choice (a better class), cirBTC needs no guard, WETH and GBPA (admitted on their 0x7F83 pools) never take their own route pool', async () => {
    const f = fixture({ twapGuard: { band: { warnBps: 200, criticalBps: 500 }, venues: {}, autoMinUsd: TWAP_AUTO_MIN_USD } });
    for (const q of [EURC, ARGUS, XAUM]) f.routes[q] = [pool({ pool: a(0x700 + Number(BigInt(q) & 0xffn)) })];
    f.routes[CIRBTC] = [pool({ pool: a(0x711) }), pool({ pool: a(0x712), poolId: ('0x' + '33'.repeat(32)) as Hex })];
    // EURC: its old Aero Lite pool $29,330 (under the bar), v3 dust $19, the v4 pool 0xeb0f… $213,364 at 1 bp.
    f.candidates[EURC] = [cand(EURC_LITE, 29_330, { kind: 'cl', venue: AERO_LITE }), cand(a(0x721), 19), v4cand(EURC_V4, 213_364, 1n)];
    // ARGUS: the v4 pool 0xebde… $35,501 at 33 bps.
    f.candidates[ARGUS] = [v4cand(ARGUS_V4, 35_501, 33n), cand(a(0x722), 1_200)];
    // XAUM: nothing above $195.
    f.candidates[XAUM] = [cand(a(0x723), 195), cand(a(0x724), 12, { kind: 'cl', venue: AERO_LITE })];
    f.candidates[CIRBTC] = [cand(a(0x725), 900_000)];
    // (The guard pass reads only XAUM and cirBTC here: a v4 choice is read through its key, and A18's real pool ids do not
    // hash from these synthetic token addresses; the guard refuses such a choice by design, B14.)
    for (const q of [EURC, ARGUS, XAUM, CIRBTC]) await f.monitor.prices(q, 100n, 1000);
    for (const q of [XAUM, CIRBTC]) await f.monitor.twapGuard(q, 100n, 1000);
    const g = (q: Address) => f.monitor.autoGuard(q)!;
    assert.deepEqual([g(EURC).choice!.poolId, g(EURC).choice!.usd, g(EURC).choice!.v4Only, g(EURC).choice!.deviationBps], [EURC_V4, '213364', true, '1']);
    assert.deepEqual([g(ARGUS).choice!.poolId, g(ARGUS).choice!.usd, g(ARGUS).choice!.v4Only, g(ARGUS).choice!.deviationBps], [ARGUS_V4, '35501', true, '33']);
    assert.equal(g(XAUM).choice, null);
    assert.equal(f.payload(`p9:twap-guard-missing:${XAUM}`).reason, 'no candidate above $30000 (2 candidates seen)');
    assert.match(g(CIRBTC).reason, /^the route has 2 price pools/, 'cirBTC is cross-checked on chain: no guard');
    // After §6.7: EURC's 0x7F83 pool ($426k, cardinality 900: its oracle serves the route's window) is a CL candidate.
    f.candidates[EURC] = [...f.candidates[EURC]!, cand(EURC_NEW, 426_000, { kind: 'cl', venue: AERO_CL, reader: AERO_READER, tier: 1 })];
    f.candidates[CIRBTC] = [...f.candidates[CIRBTC]!, cand(CIRBTC_NEW, 481_000, { kind: 'cl', venue: AERO_CL, reader: AERO_READER, tier: 50 })];
    for (const q of [EURC, ARGUS, XAUM, CIRBTC]) await f.monitor.prices(q, 700n, 2000);
    assert.deepEqual([g(EURC).choice!.pool, g(EURC).choice!.v4Only, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${EURC}`).change], [EURC_NEW, false, 'switched']);
    assert.match(String(f.payload(`${TWAP_GUARD_VENUE_ALERT}:${EURC}`).why), /^a better class qualified: a v3\/CL pool with a usable oracle/);
    assert.deepEqual([g(ARGUS).choice!.poolId, g(XAUM).choice], [ARGUS_V4, null], 'no 0x7F83 pool for ARGUS or XAUM (A16b): unchanged');
    assert.equal(g(CIRBTC).choice, null);
    // Runbook §6.5 step 1: EURC's route becomes [v3 primary, 0x6f57…]: a two-pool route, the guard drops EURC.
    f.routes[EURC] = [f.routes[EURC]![0]!, pool({ pool: EURC_NEW, poolId: ('0x' + '44'.repeat(32)) as Hex })];
    await f.monitor.twapGuard(EURC, 701n, 2001);
    assert.deepEqual([g(EURC).choice, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${EURC}`).change], [null, 'dropped']);
    // §6.4 steps 3-4: WETH and GBPA admitted on their 0x7F83 pools alone. A route pool is never its own guard candidate
    // (the adapter leaves registered pools out); with no other pool above the bar each stays missing.
    f.routes[WETH] = [pool({ pool: WETH_NEW })]; f.routes[GBPA] = [pool({ pool: GBPA_NEW })];
    f.candidates[WETH] = [cand('0x6f302decb49fb30b2d2c609bdd16e04e7dd096fc' as Address, 12_000, { kind: 'cl', venue: AERO_LITE })]; f.candidates[GBPA] = [cand('0x5e93' + '0'.repeat(36) as Address, 17, { kind: 'cl', venue: AERO_LITE })];
    for (const q of [WETH, GBPA]) { await f.monitor.prices(q, 700n, 2000); await f.monitor.twapGuard(q, 700n, 2000); }
    assert.deepEqual([g(WETH).choice, g(GBPA).choice], [null, null]);
    f.store.close();
});

test('B15 item 3(a): the keep floor (3/4 of autoMinUsd): ARGUS\'s $35.5k v4 choice is kept through swings below the $30,000 bar and dropped only under $22,500; once dropped it is chosen again only back at the bar; a pool moving inside the band never flaps (one event, no missing toggle)', async () => {
    assert.deepEqual([GUARD_KEEP_NUM, GUARD_KEEP_DEN, guardKeepUsd(usd(30_000))], [3n, 4n, usd(22_500)]);
    const bar = usd(30_000), current = { id: ARGUS_KEYED };
    // The pure rule at the edges.
    assert.equal(chooseGuardVenue(null, [v4cand(ARGUS_KEYED, 29_999, 33n, false)], bar, 200n).change, 'none', 'not chosen under the bar');
    assert.equal(chooseGuardVenue(null, [v4cand(ARGUS_KEYED, 30_000, 33n, false)], bar, 200n).change, 'chosen', 'chosen at the bar');
    const inBand = chooseGuardVenue(current, [v4cand(ARGUS_KEYED, 22_500, 33n, false)], bar, 200n);
    assert.deepEqual([inBand.change, inBand.candidate?.id, inBand.eligible], ['kept', ARGUS_KEYED, 0]);
    assert.match(inBand.why, /under the \$30000 bar but above the keep floor \$22500 \(3\/4 of the bar: no flapping at the bar\)/);
    assert.equal(chooseGuardVenue(current, [v4cand(ARGUS_KEYED, 22_499, 33n, false)], bar, 200n).change, 'dropped', 'dropped under the keep floor');
    // A kept choice in the band is still replaced by a better class (a CL pool at the bar), as B14.
    assert.equal(chooseGuardVenue(current, [v4cand(ARGUS_KEYED, 25_000, 33n, false), cand(a(0x730), 30_000)], bar, 200n).change, 'switched');
    // Through route checks: $35,501, then a swing between $23k and $36k: one choice, no drop, the missing alert never fires.
    const f = fixture({ twapGuard: { band: { warnBps: 200, criticalBps: 500 }, venues: {}, autoMinUsd: TWAP_AUTO_MIN_USD } });
    f.routes[ARGUS] = [pool()];
    const depths = [35_501, 29_000, 33_000, 23_000, 31_000, 22_600, 36_000];
    for (const [i, d] of depths.entries()) {
        f.candidates[ARGUS] = [v4cand(ARGUS_KEYED, d, 33n, false)];
        await f.monitor.prices(ARGUS, BigInt(100 + 600 * i), 1000 + i); await f.monitor.twapGuard(ARGUS, BigInt(100 + 600 * i), 1000 + i);
        assert.equal(f.monitor.autoGuard(ARGUS)!.choice?.poolId, ARGUS_KEYED, `kept at $${d}`);
    }
    assert.equal(f.alert(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`)!.count, 1, 'one event: chosen');
    assert.equal(f.alert(`p9:twap-guard-missing:${ARGUS}`), undefined, 'never unguarded');
    // Under the keep floor: dropped (one event); back at $29,000 not chosen again; at $30,000 chosen (one event).
    for (const [i, d] of [22_000, 29_000, 30_000].entries()) {
        f.candidates[ARGUS] = [v4cand(ARGUS_KEYED, d, 33n, false)];
        await f.monitor.prices(ARGUS, BigInt(6000 + 600 * i), 2000 + i); await f.monitor.twapGuard(ARGUS, BigInt(6000 + 600 * i), 2000 + i);
    }
    assert.equal(f.monitor.autoGuard(ARGUS)!.choice?.poolId, ARGUS_KEYED);
    assert.equal(f.alert(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`)!.count, 3, 'chosen, dropped, chosen');
    assert.equal(f.alert(`p9:twap-guard-missing:${ARGUS}`)?.state, 'resolved', 'missing held only between the drop and the re-choice');
    f.store.close();
});
