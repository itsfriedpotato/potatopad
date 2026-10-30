/**
 * Run B16 (2026-10-30): the keeper findings of Andrew's round-7 report (2026-10-28, keeper `ec677d77`). Synthetic
 * fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHex, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { poolIdentity } from '../src/modules/p9/monitor.ts';
import type { PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { QUOTES_STREAM } from '../src/modules/p9/monitor-route.ts';
import { sqrtAtTick } from '../src/modules/p9/monitor-math.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, E18 = 10n ** 18n;
const raw6 = (whole: number) => BigInt(whole) * 1_000_000n;
const ROUTE_CANDIDATE_SKIPPED_ALERT = 'p9:route-candidate-skipped';
const USDC = a(0x36), XAUM = a(0x42), CIRBTC = a(0x44);
const V3_FACTORY = '0xf0db7b58379503491d857db50ac9ece64c653918' as Address, V3_READER = a(0x931);
const K_V3 = ('0x' + '56'.repeat(32)) as Hex, QUOTE_REGISTRY = a(15);

// ---------------------------------------------------------------- the real adapter over a synthetic registry and chain (B15's rig)

interface ChainPool { factory: Address; tier: number; quote: Address; balances: [bigint, bigint]; /** created but never initialised: slot0 zero, observe reverts */ empty?: boolean }
const CONFIG = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [XAUM]: '100' }, routerPendingRaw: { [XAUM]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000,
    identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [V3_READER]: { mode: 'v3' } },
    priceFactories: [{ factory: V3_FACTORY, kind: 'v3', tiers: [100, 500, 3000, 10000] }],
    twapGuard: { band: { warnBps: 200, criticalBps: 500 }, autoMinUsd: 30000, venues: {} } };
function rig() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: QUOTE_REGISTRY };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [XAUM]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const routes: Record<string, PricePool[]> = {}, pools: Record<string, ChainPool> = {};
    let priceUsd: readonly [bigint, bigint, boolean] = [E18, 1n, true];
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => {
        const x = String(args?.[0] ?? '').toLowerCase();
        return ({ pricePools: [routes[x] ?? [], 0], priceVenues: x === V3_FACTORY ? [true, K_V3] : [false, ('0x' + '00'.repeat(32)) as Hex], priceReader: x === K_V3 ? V3_READER : zeroAddress,
            isCurrentPriceOnly: false, decimals: 6, priceUsd, isUsd: x === USDC, kind: 0, revoked: false } as Record<string, unknown>)[name] as T;
    };
    planner.external = async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        const t = to.toLowerCase();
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
        if (p.empty && name === 'observe') throw Error('execution reverted: OLD');
        return ({ token0: USDC, token1: p.quote, factory: p.factory, fee: p.tier, tickSpacing: p.tier, observe: [[0n, 0n], [0n, (10n << 128n) / 1000n]],
            slot0: p.empty ? [0n, 0] : [sqrtAtTick(0), 0] } as Record<string, unknown>)[name] as T;
    };
    const admit = (quote: Address, isUsd = false) => store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?)', QUOTES_STREAM, quote, 11, quote,
        JSON.stringify({ quote, kind: 0, isUsd, decimals: 6, block: '11' }));
    admit(USDC, true);
    /** A route pool; `minLiquidity` above the measured 1000 drains it. */
    const routePool = (quote: Address, pool: Address, tier: number, minLiquidity = 100n): PricePool => {
        pools[pool] = { factory: V3_FACTORY, tier, quote, balances: [raw6(100), raw6(100)] };
        return { reader: V3_READER, currentPriceOnly: false, kind: K_V3, pool, poolId: H, quoteIsToken0: false, usdDecimals: 6, twapWindow: 10, minLiquidity };
    };
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    const payload = (key: string) => JSON.parse(alert(key)!.payload) as Record<string, unknown>;
    return { store, planner, module, routes, pools, admit, routePool, alert, payload, setPriceUsd: (v: readonly [bigint, bigint, boolean]) => { priceUsd = v; } };
}

test('B16 item 1: an empty Uniswap v3 pool on an unused fee tier next to a drained primary: the route check still raises the critical p9:price-liquidity (the floor is committed before the candidates are listed) and names the empty pool (p9:route-candidate-skipped, warn: pool, fee tier, reason); the pass is not aborted', async () => {
    for (const twoPools of [false, true]) {
        const f = rig();
        const PRIMARY = a(0x601), SECOND = a(0x602), EMPTY = a(0x603);
        // XAUM (one pool) and cirBTC (two pools, the primary drained while the second still prices).
        const quote = twoPools ? CIRBTC : XAUM;
        f.routes[quote] = twoPools ? [f.routePool(quote, PRIMARY, 500, 10n ** 9n), f.routePool(quote, SECOND, 100)] : [f.routePool(quote, PRIMARY, 500, 10n ** 9n)];
        f.admit(quote);
        f.pools[EMPTY] = { factory: V3_FACTORY, tier: 3000, quote, balances: [0n, 0n], empty: true };
        const m = createP9MonitorRuntime(f.module, CONFIG).monitor;
        await m.prices(quote, 100n, 1000);
        const floor = f.alert(`p9:price-liquidity:${quote}:${poolIdentity(f.routes[quote]![0]!)}`);
        assert.deepEqual([floor?.state, floor?.severity], ['firing', 'critical'], 'the drained primary\'s critical fires');
        const skipped = `${ROUTE_CANDIDATE_SKIPPED_ALERT}:${quote}:${EMPTY}`;
        assert.deepEqual([f.alert(skipped)?.state, f.alert(skipped)?.severity], ['firing', 'warn']);
        const p = f.payload(skipped);
        assert.deepEqual([p.pool, p.venue, p.kind, p.tier, p.reason], [EMPTY, V3_FACTORY, 'v3', 3000, 'twapGuard: zero spot price']);
        assert.ok(m.get(`prices:${quote}`), 'the route check completed (its block recorded)');
        // The pool is initialised later: the skipped key leaves with the next route check.
        f.pools[EMPTY]!.empty = false; f.pools[EMPTY]!.balances = [raw6(1), raw6(1)];
        await m.prices(quote, 700n, 2000);
        assert.equal(f.alert(skipped)?.state, 'resolved');
        f.store.close();
    }
});

test('B16 item 1: the floor alerts are committed before any later read, so even a route check that then fails (a registered pool\'s dollar read throwing) leaves the drained primary\'s critical raised', async () => {
    const f = rig();
    const PRIMARY = a(0x611);
    f.routes[XAUM] = [f.routePool(XAUM, PRIMARY, 500, 10n ** 9n)];
    f.admit(XAUM);
    const m = createP9MonitorRuntime(f.module, CONFIG).monitor;
    const external = f.planner.external.bind(f.planner);
    f.planner.external = (async (...args: Parameters<P9Planner['external']>) => {
        if (args[2] === 'balanceOf') throw Error('RPC: balanceOf failed');
        return external(...args);
    }) as P9Planner['external'];
    await assert.rejects(m.prices(XAUM, 100n, 1000), /balanceOf failed/);
    const floor = f.alert(`p9:price-liquidity:${XAUM}:${poolIdentity(f.routes[XAUM]![0]!)}`);
    assert.deepEqual([floor?.state, floor?.severity], ['firing', 'critical']);
    f.store.close();
});
