/**
 * Run B15 (2026-10-27): the three keeper items contracts run A18 handed over after Aero's full launch on Arc (contracts
 * AF-290): Aero's new CL factory in the monitor (item 1), a drained primary pool (item 2, AF-253), the guard after A18
 * (item 3, AF-264); each item's tests come with its commit. Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { DEEPER_POOL_UNAPPROVED_ALERT, TWAP_GUARD_VENUE_ALERT } from '../src/modules/p9/monitor.ts';
import type { PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { QUOTES_STREAM } from '../src/modules/p9/monitor-route.ts';
import type { RouteCandidate } from '../src/modules/p9/monitor-route.ts';
import { sqrtAtTick } from '../src/modules/p9/monitor-math.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, E18 = 10n ** 18n;
const usd = (whole: number) => BigInt(whole) * E18, raw6 = (whole: number) => BigInt(whole) * 1_000_000n;
/** Synthetic quotes and USDC (above USDC's address, so USDC is every pool's token0). */
const USDC = a(0x36), XAUM = a(0x42);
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
    assert.equal(Object.keys(example.readers).length, 2, 'no reader added for the new factory');
    assert.ok(createP9MonitorRuntime(f.module, example).monitor, 'the example parses');
    const examples = readFileSync(join(root, 'deploy', 'EXAMPLES.md'), 'utf8'), handoff = readFileSync(join(root, 'HANDOFF.md'), 'utf8');
    assert.match(examples, /Aero's full-launch CL factory \(`0x7F83…9751`, tick spacings 1\/10\/50\/100\/150\/200\/250/);
    assert.match(handoff, /\| `p9:deeper-pool-unapproved:<quote>:<pool>` \| warn \|/);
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

test('B15 item 1: an unapproved pool that fails verification is skipped and named, never a failed route check (it is informational only); an approved one still fails the check as before', async () => {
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
    await assert.rejects(m.prices(XAUM, 700n, 2000), /alternative pool pair\/factory mismatch/);
    f.store.close();
});
