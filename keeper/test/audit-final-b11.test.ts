/**
 * Run B11 (2026-10-25): the keeper's price-route monitoring gaps found by contracts run A11. Synthetic fixtures only:
 * no RPC, no network. M's rulings (2026-10-25): WETH is not admitted at deploy (the Safe admits it later); EURC gets a
 * second TWAP route pool (Uniswap v3 fee 500); adding a price pool stays a Safe decision: the keeper alerts, never sends.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, PRICE_WARN_RATIO, poolIdentity, slot0Slot, warnRatioPpm } from '../src/modules/p9/monitor.ts';
import type { PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import type { Launch } from '../src/modules/p9/read.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex;
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };
const QUOTE = a(5), USDC = a(0x36);
const CONFIG = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [QUOTE]: '100' }, routerPendingRaw: { [QUOTE]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000,
    identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [{ factory: a(80), kind: 'v3', tiers: [3000] }] };

function fixture() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    // Run B12 item 1: the v4 stream's origin defaults to the real PoolManager's first block (1,948,056); this synthetic chain's manager starts at 10.
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        v4FromBlock: { [a(90)]: 10n },
        liquidity: { async measure() { return 5n; }, async dollars() { return 5n * 10n ** 18n; }, async spot() { return 10n ** 18n; }, async alternatives(): Promise<RouteCandidate[]> { return []; } } };
    const monitor = new P9Monitor(module, policy);
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    return { store, ps, reader, planner, module, policy, monitor, alert };
}
const v3Pool = (over: Partial<PricePool> = {}): PricePool => ({ reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n, ...over });

// Item 1 (A11 (a)): a warning before the floor.
test('B11 item 1: p9:price-liquidity-warn fires at 1.49x minLiquidity and not at 1.51x; it is a warning beside the floor alert', async () => {
    const f = fixture(), pool = v3Pool({ minLiquidity: 100n });
    const id = poolIdentity(pool), warn = `p9:price-liquidity-warn:${QUOTE}:${id}`, floor = `p9:price-liquidity:${QUOTE}:${id}`;
    f.reader.call = async <T>() => [[pool], 0] as T;
    let measured = 149n;
    f.policy.liquidity.measure = async () => measured;
    await f.monitor.prices(QUOTE, 10n, 1);
    assert.deepEqual([f.alert(warn)?.state, f.alert(warn)?.severity], ['firing', 'warn'], '149 < 1.5 × 100');
    assert.equal(f.alert(floor), undefined, 'above the floor: no floor alert');
    const payload = JSON.parse(f.alert(warn)!.payload);
    assert.deepEqual([payload.measured, payload.minimum, payload.warnRatio, payload.warnBelow], ['149', '100', 1.5, '150']);
    assert.match(payload.note, /add or replace a price pool/);
    measured = 151n;
    await f.monitor.prices(QUOTE, 11n, 2);
    assert.equal(f.alert(warn)?.state, 'resolved', '151 ≥ 1.5 × 100');
    measured = 150n;
    await f.monitor.prices(QUOTE, 12n, 3);
    assert.equal(f.alert(warn)?.state, 'resolved', 'exactly the ratio is not under it');
    // Below the floor both hold: the warning never replaces the floor alert. Run B12 item 2: this is the quote's only
    // route pool, so the floor alert is critical (no other pool prices the quote); the warning stays warn.
    measured = 99n;
    await f.monitor.prices(QUOTE, 13n, 4);
    assert.deepEqual([f.alert(warn)?.state, f.alert(warn)?.severity, f.alert(floor)?.state, f.alert(floor)?.severity], ['firing', 'warn', 'firing', 'critical']);
    // The policy's ratio is honoured (2.0: 199 warns, 201 does not).
    const wide = new P9Monitor(f.module, { ...f.policy, warnRatio: 2 });
    measured = 199n;
    await wide.prices(QUOTE, 14n, 5);
    assert.equal(f.alert(warn)?.state, 'firing');
    measured = 201n;
    await wide.prices(QUOTE, 15n, 6);
    assert.equal(f.alert(warn)?.state, 'resolved');
    f.store.close();
});

test('B11 item 1: warnRatio comes from the monitor config, default 1.5, refused unless a number above 1', () => {
    const f = fixture();
    assert.equal(PRICE_WARN_RATIO, 1.5);
    assert.equal(createP9MonitorRuntime(f.module, CONFIG).monitor.policy.warnRatio, 1.5, 'the default');
    assert.equal(createP9MonitorRuntime(f.module, { ...CONFIG, warnRatio: 1.25 }).monitor.policy.warnRatio, 1.25);
    for (const bad of [1, 0.5, 0, -2, '1.5', null, true, Number.NaN, Number.POSITIVE_INFINITY, 101])
        assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, warnRatio: bad }), /warnRatio must be a number above 1/, String(bad));
    assert.equal(warnRatioPpm(1.5), 1_500_000n);
    assert.throws(() => warnRatioPpm(1), /above 1/);
    assert.throws(() => new P9Monitor(f.module, { ...f.policy, warnRatio: 1 }), /above 1/, 'a policy built by hand is checked too');
    f.store.close();
});

// Item 2 (A11 (b), (c), (e)): candidates on every configured venue, with no registered pool of the same kind.
// Item 3 (A11 (d)): pools compared in dollars (TVL for v3/CL, in-range notional for v4); p9:route-thin.
import { encodeAbiParameters, encodeEventTopics, zeroAddress } from 'viem';
import type { AbiEvent } from 'viem';
import { INITIALIZE, QUOTES_STREAM, V4_POOLS, SCAN_CHUNKS_PER_PASS, ROUTE_THIN_USD, ROUTE_POOLS_TARGET, ROUTE_AGREEMENT_FLOOR_BPS, V4_DEPTH_TICKS, depthUsd, tvlUsd, twapSqrt, v4PoolsStream, wholeUsd } from '../src/modules/p9/monitor-route.ts';
import type { RouteCandidate, RouteContext } from '../src/modules/p9/monitor-route.ts';
import { sqrtAtTick } from '../src/modules/p9/monitor-math.ts';
import { v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import type { MonitorLog } from '../src/modules/p9/monitor.ts';
import { event } from '../src/modules/p9/abi.ts';
import { windowedReadRpc } from '../src/modules/p9/rpc.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { loadConfig } from '../src/core/config/index.ts';
import { FakeEndpoint, fakeNet, FakeClock } from './fakes/arc.ts';

const E18 = 10n ** 18n, TX = ('0x' + '22'.repeat(32)) as Hex;
const K3 = ('0x' + 'a3'.repeat(32)) as Hex, KCL = ('0x' + 'c1'.repeat(32)) as Hex, K4 = ('0x' + 'b4'.repeat(32)) as Hex;
const V3_FACTORY = a(80), CL_FACTORY = a(81), MANAGER = a(90), V3_READER = a(60), CL_READER = a(61), V4_READER = a(62);
const V3_POOL = a(0x70), CL_POOL = a(0x71);
/** One synthetic transaction per block (the log id is tx:index, so a block's logs take distinct indices). */
function mkLog(abi: AbiEvent, args: Record<string, unknown>, address: Address, block: bigint, index = 0n): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
        data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])),
        transactionHash: toHex(0x2200000000n + block, { size: 32 }), blockNumber: toHex(block), logIndex: toHex(index) };
}
/** Two venues and a v4 manager; the registry approves all three, each with its own kind, reader and mode. */
const ROUTE_CONFIG = { ...CONFIG, readers: { [V3_READER]: { mode: 'v3' }, [CL_READER]: { mode: 'v3' }, [V4_READER]: { mode: 'v4', manager: MANAGER } },
    priceFactories: [{ factory: V3_FACTORY, kind: 'v3', tiers: [100, 500, 3000, 10000] }, { factory: CL_FACTORY, kind: 'cl', tiers: [1, 10, 50, 100, 200, 2000] }, { kind: 'v4', manager: MANAGER }] };
const VENUES: Record<string, [boolean, Hex]> = { [V3_FACTORY]: [true, K3], [CL_FACTORY]: [true, KCL], [MANAGER]: [true, K4] };
const READERS: Record<string, Address> = { [K3]: V3_READER, [KCL]: CL_READER, [K4]: V4_READER };
const CTX: RouteContext = { usd: [USDC], quoteUsd: E18, quoteDecimals: 6, agreementBps: 100n, twapWindow: 10 };
/** The registry as the adapter reads it (the quote prices at $1 with band `maxDeviationBps`), plus one QuoteAdmitted log each for the quote and USDC. */
function registry(f: ReturnType<typeof fixture>, pools: PricePool[], maxDeviationBps = 0, priceUsd: [bigint, bigint, boolean] = [E18, 1n, true]) {
    f.reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => ({
        pricePools: [pools, maxDeviationBps], priceVenues: VENUES[String(args[0]).toLowerCase()] ?? [false, '0x'], priceReader: READERS[String(args[0]).toLowerCase()] ?? zeroAddress,
        isCurrentPriceOnly: args[0] === K4, decimals: 6, priceUsd,
    } as Record<string, unknown>)[name] as T;
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    return [mkLog(admitted, { quote: USDC, kind: 0, isUsd: true, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 10n, 0n),
        mkLog(admitted, { quote: QUOTE, kind: 0, isUsd: false, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 11n, 0n)];
}
interface ChainPool { factory: Address; tier: number; kind: 'v3' | 'cl'; /** [quote, USDC] raw balances (6 decimals) */ balances?: [bigint, bigint]; /** the pool's mean tick over the window */ tick?: number }
/** The chain's view calls: pools' tokens, factories, tiers, balances and oracles, the factories' getPool answers (zero where no pool exists), v4 storage words. */
function chain(f: ReturnType<typeof fixture>, pools: Record<string, ChainPool>, slots: Record<string, bigint> = {}) {
    const calls: string[] = [];
    f.planner.external = async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        calls.push(`${to}:${name}`);
        if (name === 'getPool') {
            const hit = Object.entries(pools).find(([, p]) => p.factory.toLowerCase() === to.toLowerCase() && p.tier === Number(args[2]));
            return (hit ? hit[0] : zeroAddress) as T;
        }
        if (name === 'extsload') return toHex(slots[String(args[0]).toLowerCase()] ?? 0n, { size: 32 }) as T;
        if (name === 'balanceOf') {
            const pool = pools[String(args[0]).toLowerCase()];
            if (!pool) throw Error(`balance of an unknown pool ${String(args[0])}`);
            return (to.toLowerCase() === QUOTE ? pool.balances?.[0] ?? 0n : pool.balances?.[1] ?? 0n) as T;
        }
        const pool = pools[to.toLowerCase()];
        if (!pool) throw Error(`unexpected view ${name} on ${to}`);
        const tick = pool.tick ?? 0;
        return ({ token0: QUOTE, token1: USDC, factory: pool.factory, fee: pool.tier, tickSpacing: pool.tier, observe: [[0n, BigInt(tick) * 10n], [0n, (10n << 128n) / 1000n]], slot0: [sqrtAtTick(tick), tick] } as Record<string, unknown>)[name] as T;
    };
    return calls;
}
const logsBy = (logs: MonitorLog[]) => async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { address: string; fromBlock: string; toBlock: string };
    return logs.filter(x => x.address.toLowerCase() === q.address.toLowerCase() && BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };
const usd = (whole: number) => BigInt(whole) * E18;
const raw6 = (whole: number) => BigInt(whole) * 1_000_000n;

test('B11 item 2: an Aero-only quote finds a qualifying v3 pool, and a v3-only quote finds an Aero pool (no same-kind reference needed)', async () => {
    const f = fixture();
    const aeroOnly = v3Pool({ reader: CL_READER, kind: KCL, pool: CL_POOL, minLiquidity: 10n });
    f.reader.rpc.request = logsBy(registry(f, [aeroOnly]));
    await f.monitor.quotes(20n, 1);
    assert.deepEqual(f.monitor.usdQuotes(), [USDC], 'the USD set comes from the registry\'s QuoteAdmitted logs');
    assert.deepEqual(f.monitor.admittedQuotes().map(q => [q.quote, q.kind, q.isUsd, q.decimals]), [[USDC, 0, true, 6], [QUOTE, 0, false, 6]]);
    const calls = chain(f, { [V3_POOL]: { factory: V3_FACTORY, tier: 500, kind: 'v3', balances: [raw6(20_000), raw6(20_000)] }, [CL_POOL]: { factory: CL_FACTORY, tier: 50, kind: 'cl', balances: [raw6(2_000), raw6(2_000)] } });
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    // Aero-only route: the v3 factory's EURC/USDC fee-500 pool is found, bound to the v3 kind's reader, its TVL in dollars, its TWAP price in agreement.
    let found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [aeroOnly], CTX, 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier, wholeUsd(c.usd), c.measure, c.priceSource, c.deviationBps]), [[V3_POOL, 'v3', V3_FACTORY, V3_READER, 500, '40000', 'tvl', 'twap', 0n]]);
    assert.equal(calls.filter(c => c.endsWith(':getPool')).length, 11, 'every configured tier of both factories was asked (4 v3 + 6 CL), plus the found pool\'s factory confirmation');
    // v3-only route: the Aero pool is the candidate.
    const v3Only = v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL, minLiquidity: 10n });
    found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [v3Only], CTX, 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier, wholeUsd(c.usd)]), [[CL_POOL, 'cl', CL_FACTORY, CL_READER, 50, '4000']]);
    // Through prices() (the registry still answers the Aero-only route, $4,000 of TVL): the v3 candidate's $40,000 beats it:
    // p9:deeper-pool, keyed by the pool address as before; and the route is thin (one pool) with a qualifying candidate.
    await runtime.monitor.prices(QUOTE, 20n, 2);
    const deeper = f.alert(`p9:deeper-pool:${QUOTE}:${V3_POOL}`);
    assert.equal(deeper?.state, 'firing');
    assert.deepEqual([JSON.parse(deeper!.payload).kind, JSON.parse(deeper!.payload).venue, JSON.parse(deeper!.payload).usd, JSON.parse(deeper!.payload).registeredUsd], ['v3', V3_FACTORY, '40000', '4000']);
    assert.equal(f.alert(`p9:route-thin:${QUOTE}`)?.state, 'firing');
    // A venue whose kind's reader has no binding in the monitor file is a configuration error, not a silent skip.
    const unbound = createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, readers: { [V3_READER]: { mode: 'v3' } } });
    await assert.rejects(unbound.monitor.policy.liquidity.alternatives(QUOTE, [v3Only], CTX, 20n), /reader binding missing for venue/);
    f.store.close();
});

test('B11 item 2: a hooked v4 pool is never a candidate; a hookless QUOTE/USDC pool is, bound to the v4 reader, with its id recomputed from the key', async () => {
    const f = fixture();
    const key = (fee: number, hooks: Address, c0 = QUOTE, c1 = USDC) => ({ currency0: c0, currency1: c1, fee, tickSpacing: 10, hooks });
    const hookless = key(500, zeroAddress), hooked = key(3000, a(0x99)), other = key(500, zeroAddress, a(7), USDC);
    const init = (k: ReturnType<typeof key>, block: bigint, index: bigint) => mkLog(INITIALIZE, { id: v4PoolId(k), ...k, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, block, index);
    const registered = v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL, minLiquidity: 10n });
    f.reader.rpc.request = logsBy([...registry(f, [registered]), init(hookless, 12n, 0n), init(hooked, 12n, 1n), init(other, 13n, 0n)]);
    await f.monitor.quotes(20n, 1);
    assert.equal(await f.monitor.v4Pools(MANAGER, 20n, 1), 1, 'one chunk read');
    const recorded = f.monitor.v4PoolsOf(MANAGER);
    assert.deepEqual(recorded.map(p => [p.poolId, p.fee, p.currency0, p.currency1]), [[v4PoolId(hookless), 500, QUOTE, USDC], [v4PoolId(other), 500, a(7), USDC]], 'the hooked pool is not recorded');
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', V4_POOLS)!.n, 2);
    // The v4 pool at $1 (sqrtPriceX96 = 2^96) with 1e12 of in-range liquidity.
    const slot0 = slot0Slot(v4PoolId(hookless)), liquiditySlot = toHex(BigInt(slot0) + 3n, { size: 32 });
    chain(f, { [V3_POOL]: { factory: V3_FACTORY, tier: 500, kind: 'v3', balances: [raw6(1), raw6(1)] } }, { [slot0]: 1n << 96n, [liquiditySlot]: 10n ** 12n });
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    const found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [registered], CTX, 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier, c.quoteIsToken0, c.measure, c.priceSource, c.deviationBps, c.usd]),
        [[v4PoolId(hookless), 'v4', MANAGER, V4_READER, 500, true, 'depth', 'spot', 0n, depthUsd(1n << 96n, 10n ** 12n, true, 6, 6, E18)]], 'only the hookless QUOTE/USDC pool (the other quote\'s pool is not this quote\'s)');
    // A record whose id does not hash from its key is refused (it could name another pool).
    f.store.db.run("UPDATE p9_monitor_evidence SET value=json_set(value,'$.fee',501) WHERE grp=? AND key=?", V4_POOLS, v4PoolId(hookless));
    // Run B16 item 1: skipped and named (never a candidate), no longer an aborted route check.
    assert.deepEqual(await runtime.monitor.policy.liquidity.alternatives(QUOTE, [registered], CTX, 20n), []);
    assert.deepEqual((await runtime.monitor.policy.liquidity.routeCandidates!(QUOTE, [registered], CTX, 20n)).failed?.map(x => [x.id, x.kind, x.tier, x.error]),
        [[v4PoolId(hookless), 'v4', 501, 'v4 candidate pool id does not match its key']]);
    // The manager must be an approved venue bound to a v4 reader of that manager.
    const wrong = createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, readers: { ...ROUTE_CONFIG.readers, [V4_READER]: { mode: 'v4', manager: a(91) } } });
    f.store.db.run("UPDATE p9_monitor_evidence SET value=json_set(value,'$.fee',500) WHERE grp=? AND key=?", V4_POOLS, v4PoolId(hookless));
    await assert.rejects(wrong.monitor.policy.liquidity.alternatives(QUOTE, [registered], CTX, 20n), /another mode/);
    // The config shape: a v4 entry names its manager only.
    assert.throws(() => createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, priceFactories: [{ kind: 'v4', manager: MANAGER, tiers: [1] }] }), /manager only/);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, priceFactories: [{ kind: 'v3', factory: V3_FACTORY, tiers: [500], manager: MANAGER }] }), /only a v4/);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, priceFactories: [{ kind: 'v4', manager: MANAGER }, { kind: 'v4', manager: MANAGER }] }), /duplicate price factory/);
    assert.deepEqual(runtime.monitor.policy.v4Managers, [MANAGER]);
    f.store.close();
});

test('B11 item 2: the v4 cursor reads only new blocks after the one-time backfill; a reorg rolls the recorded pools back', async () => {
    const f = fixture(), queries: [bigint, bigint][] = [];
    const k = { currency0: QUOTE, currency1: USDC, fee: 500, tickSpacing: 10, hooks: zeroAddress };
    const logs = [mkLog(INITIALIZE, { id: v4PoolId(k), ...k, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, 15n, 0n),
        mkLog(INITIALIZE, { id: v4PoolId({ ...k, fee: 3000 }), ...k, fee: 3000, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, 2500n, 0n)];
    f.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { fromBlock: string; toBlock: string };
        queries.push([BigInt(q.fromBlock), BigInt(q.toBlock)]);
        return logs.filter(x => BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };
    // Backfill: deploymentBlock 10 to head 3000 in 1,000-block chunks, at most SCAN_CHUNKS_PER_PASS per pass.
    assert.equal(SCAN_CHUNKS_PER_PASS, 8);
    assert.equal(await f.monitor.v4Pools(MANAGER, 3000n, 1), 3);
    assert.deepEqual(queries, [[10n, 1009n], [1010n, 2009n], [2010n, 3000n]]);
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 3000);
    assert.equal(f.monitor.v4PoolsOf(MANAGER).length, 2);
    // Caught up: the next pass reads the new blocks only, and nothing when there are none.
    queries.length = 0;
    assert.equal(await f.monitor.v4Pools(MANAGER, 3100n, 2), 1);
    assert.deepEqual(queries, [[3001n, 3100n]]);
    queries.length = 0;
    assert.equal(await f.monitor.v4Pools(MANAGER, 3100n, 3), 0);
    assert.deepEqual(queries, []);
    // A long gap is bounded per pass: 8 chunks now, the rest next pass.
    queries.length = 0;
    assert.equal(await f.monitor.v4Pools(MANAGER, 20_000n, 4), 8);
    assert.equal(queries.length, 8);
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 11_100);
    // A reorg below the second pool: its record goes with the orphaned range; the rescan records it again.
    f.store.db.run('INSERT INTO p9_monitor_checkpoints(stream,block,hash) VALUES(?,?,?)', v4PoolsStream(MANAGER), 2000, H.toLowerCase());
    f.module.header = async (b: bigint) => ({ hash: b <= 2000n ? H : TX, timestamp: toHex(300000n) });
    await f.monitor.recover(v4PoolsStream(MANAGER), f.monitor.cursor(v4PoolsStream(MANAGER))!, 5);
    assert.deepEqual(f.monitor.v4PoolsOf(MANAGER).map(p => p.fee), [500], 'the pool initialized at block 2500 is rolled back');
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 2000);
    f.module.header = async () => ({ hash: TX, timestamp: toHex(300000n) });
    f.store.db.run('UPDATE p9_monitor_cursors SET hash=? WHERE stream=?', TX.toLowerCase(), v4PoolsStream(MANAGER));
    await f.monitor.v4Pools(MANAGER, 3000n, 6);
    assert.deepEqual(f.monitor.v4PoolsOf(MANAGER).map(p => p.fee), [500, 3000]);
    // The quotes stream rolls back the same way.
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    const qlogs = [mkLog(admitted, { quote: USDC, kind: 0, isUsd: true, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 10n, 0n), mkLog(admitted, { quote: a(8), kind: 0, isUsd: false, decimals: 18, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 2500n, 0n)];
    f.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { fromBlock: string; toBlock: string };
        return qlogs.filter(x => BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };
    await f.monitor.quotes(3000n, 7);
    assert.deepEqual(f.monitor.admittedQuotes().map(q => q.quote), [USDC, a(8)]);
    f.store.db.run('INSERT INTO p9_monitor_checkpoints(stream,block,hash) VALUES(?,?,?)', QUOTES_STREAM, 2000, H.toLowerCase());
    f.store.db.run('UPDATE p9_monitor_cursors SET hash=? WHERE stream=?', TX.toLowerCase(), QUOTES_STREAM);
    f.store.db.run('UPDATE p9_monitor_checkpoints SET hash=? WHERE stream=? AND block=3000', TX.toLowerCase(), QUOTES_STREAM);
    f.module.header = async (b: bigint) => ({ hash: b <= 2000n ? H : H.replace('11', '33') as Hex, timestamp: toHex(300000n) });
    await f.monitor.recover(QUOTES_STREAM, f.monitor.cursor(QUOTES_STREAM)!, 8);
    assert.deepEqual(f.monitor.admittedQuotes().map(q => q.quote), [USDC], 'the quote admitted at block 2500 is rolled back; the USD set survives');
    f.store.close();
});

test('B11 item 2: the v4 backfill stays within KEEPER_RPC_CAPS (the pool windows every monitor chunk to the configured range)', async () => {
    // KEEPER_RPC_CAPS lowers the endpoint's getLogs range to 100 blocks; the monitor asks for 1,000-block chunks.
    const cfg = loadConfig({ KEEPER_DB_PATH: ':memory:', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_RPC_CAPS: 'rpc.mainnet.arc.io=logs:100' });
    assert.equal(cfg.rpc.endpoints[0]!.logsMaxRange, 100);
    const ep = new FakeEndpoint('https://rpc.mainnet.arc.io', { rangeLimit: 10_000 }), clock = new FakeClock();
    const pool = new RpcPool({ chainId: 5042, endpoints: cfg.rpc.endpoints, transport: fakeNet(ep), now: clock.now, sleep: clock.sleep, random: () => 0.5 });
    await pool.start();
    ep.log.length = 0; // the probe's own getLogs ladder is not the monitor's
    const f = fixture();
    f.reader = new P9Reader(windowedReadRpc(pool));
    (f.planner as { reader: P9Reader }).reader = f.reader;
    const read = await f.monitor.v4Pools(MANAGER, 2509n, 1);
    assert.equal(read, 3, 'three monitor chunks: 10..1009, 1010..2009, 2010..2509');
    const spans = ep.calls('eth_getLogs').map(c => { const q = c.params[0] as { fromBlock: string; toBlock: string }; return Number(BigInt(q.toBlock) - BigInt(q.fromBlock)) + 1; });
    assert.ok(spans.length >= 25, `windowed into ${spans.length} requests`);
    assert.ok(spans.every(s => s <= 100), `every request within the cap: ${spans.join(',')}`);
    assert.equal(spans.reduce((n, s) => n + s, 0), 2500, 'the whole range, once');
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 2509);
    f.store.close();
});

// Item 3 (A11 (d)): the dollar measure, p9:route-thin, p9:deeper-pool in dollars.
test('B11 item 3: the dollar measures: TVL (v3/CL), in-range notional over ±2 % (v4), the TWAP tick of an observation', () => {
    // 1,000 EURC at $1.08 plus 500 USDC: $1,580.
    assert.equal(tvlUsd(raw6(1_000), 6, raw6(500), 6, 1_080_000_000_000_000_000n), usd(1_580));
    // An 18-decimal quote at $0.25: 4 whole tokens are $1.
    assert.equal(tvlUsd(4n * E18, 18, 0n, 6, 250_000_000_000_000_000n), E18);
    // v4 at $1 (equal decimals, sqrtPriceX96 = 2^96) with L = 1e12: the two sides of a ±2 % move hold about 0.99 % and
    // 0.985 % of L each (raw, 6 decimals), so about $19,800; the quote side is valued at the route's price.
    assert.equal(V4_DEPTH_TICKS, 198);
    const depth = depthUsd(1n << 96n, 10n ** 12n, true, 6, 6, E18);
    assert.ok(depth > usd(19_700) && depth < usd(19_900), wholeUsd(depth));
    assert.equal(depthUsd(1n << 96n, 10n ** 12n, true, 6, 6, 2n * E18) > depth, true, 'a dearer quote: the quote side is worth more');
    assert.equal(depthUsd(1n << 96n, 10n ** 12n, false, 6, 6, E18), depth, 'symmetric at $1');
    assert.equal(depthUsd(1n << 96n, 0n, true, 6, 6, E18), 0n, 'no in-range liquidity: nothing');
    assert.throws(() => depthUsd(0n, 1n, true, 6, 6, E18), /uninitialized/);
    // A11 (d): twice the raw L is not twice the dollars across venues: this v4 pool with 2e12 of L holds under $40k of
    // depth while a v3 pool with any L and $100k of balances holds $100k.
    assert.ok(depthUsd(1n << 96n, 2n * 10n ** 12n, true, 6, 6, E18) < tvlUsd(raw6(50_000), 6, raw6(50_000), 6, E18));
    // OracleLibrary.consult: the mean tick rounds toward negative infinity.
    assert.equal(twapSqrt([0n, 2_000n], 10), sqrtAtTick(200));
    assert.equal(twapSqrt([0n, -15n], 10), sqrtAtTick(-2));
    assert.equal(twapSqrt([0n, 15n], 10), sqrtAtTick(1));
    assert.throws(() => twapSqrt([0n], 10), /partial/);
    assert.deepEqual([ROUTE_THIN_USD, ROUTE_POOLS_TARGET, ROUTE_AGREEMENT_FLOOR_BPS], [30_000, 3, 100]);
});

test('B11 item 3: p9:route-thin fires for EURC-like data (one route pool, a $40k fee-500 v3 pool in agreement) and not when the candidate fails the dollar bar or disagrees beyond the band', async () => {
    const f = fixture(), REG = a(0x72);
    // EURC today: one TWAP pool (v3 fee 3000), maxDeviationBps 0 (PRICE-1); the agreement band falls back to the floor (100 bps).
    const registered = v3Pool({ reader: V3_READER, kind: K3, pool: REG, minLiquidity: 10n });
    f.reader.rpc.request = logsBy(registry(f, [registered], 0));
    await f.monitor.quotes(20n, 1);
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    const pools = (candidateTvl: number, tick = 0): Record<string, ChainPool> => ({
        [REG]: { factory: V3_FACTORY, tier: 3000, kind: 'v3', balances: [raw6(60_000), raw6(60_000)] },
        [V3_POOL]: { factory: V3_FACTORY, tier: 500, kind: 'v3', balances: [raw6(candidateTvl / 2), raw6(candidateTvl / 2)], tick } });
    const thin = () => f.alert(`p9:route-thin:${QUOTE}`), deeper = () => f.alert(`p9:deeper-pool:${QUOTE}:${V3_POOL}`);
    // Fires: $40,000 ≥ $30,000, TWAP price $1 against the registry's $1.
    chain(f, pools(40_000));
    await runtime.monitor.prices(QUOTE, 20n, 2);
    assert.deepEqual([thin()?.state, thin()?.severity], ['firing', 'warn']);
    const payload = JSON.parse(thin()!.payload);
    assert.deepEqual([payload.routePools, payload.target, payload.routeThinUsd, payload.agreementBps, payload.candidates.length], [1, 3, '30000', 100, 1]);
    assert.deepEqual([payload.candidates[0].pool, payload.candidates[0].kind, payload.candidates[0].tier, payload.candidates[0].usd, payload.candidates[0].deviationBps, payload.candidates[0].priceSource], [V3_POOL, 'v3', 500, '40000', '0', 'twap']);
    assert.match(payload.note, /add or replace a price pool/);
    assert.equal(deeper(), undefined, '$40k does not beat the registered pool\'s $120k');
    // Not when the candidate fails the dollar bar ($20,000).
    chain(f, pools(20_000));
    await runtime.monitor.prices(QUOTE, 21n, 3);
    assert.equal(thin()?.state, 'resolved');
    assert.equal(runtime.monitor.get<{ candidates: { usd: string }[] }>(`prices:${QUOTE}`)!.candidates[0]!.usd, '20000', 'the candidate is still recorded, below the bar');
    // Not when it disagrees beyond the band: a mean tick of 200 is about +2.02 % against the registry's price.
    chain(f, pools(40_000, 200));
    await runtime.monitor.prices(QUOTE, 22n, 4);
    assert.equal(thin()?.state, 'resolved');
    assert.ok(Number(runtime.monitor.get<{ candidates: { deviationBps: string }[] }>(`prices:${QUOTE}`)!.candidates[0]!.deviationBps) > 100, 'recorded with its deviation');
    // The quote's own band when it has one (300 bps): the same candidate agrees.
    f.reader.rpc.request = logsBy(registry(f, [registered], 300));
    await runtime.monitor.prices(QUOTE, 23n, 5);
    assert.equal(thin()?.state, 'firing');
    assert.equal(JSON.parse(thin()!.payload).agreementBps, 300);
    // A route of three pools is not thin, whatever the candidates.
    f.reader.rpc.request = logsBy(registry(f, [registered, { ...registered, pool: a(0x73) }, { ...registered, pool: a(0x74) }], 300));
    chain(f, { ...pools(40_000), [a(0x73)]: { factory: V3_FACTORY, tier: 10000, kind: 'v3', balances: [raw6(1), raw6(1)] }, [a(0x74)]: { factory: V3_FACTORY, tier: 100, kind: 'v3', balances: [raw6(1), raw6(1)] } });
    await runtime.monitor.prices(QUOTE, 24n, 6);
    assert.equal(thin()?.state, 'resolved');
    assert.equal(deeper()?.state, 'firing', 'but $40k beats the weakest registered pool ($2)');
    // The route-thin bar comes from the monitor config (default 30000; refused unless a whole number of dollars).
    assert.equal(runtime.monitor.policy.routeThinUsd, 30_000);
    assert.equal(createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, routeThinUsd: 50_000 }).monitor.policy.routeThinUsd, 50_000);
    for (const bad of [0, -1, 1.5, '30000', null]) assert.throws(() => createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, routeThinUsd: bad }), /routeThinUsd must be a whole number of dollars/, String(bad));
    f.store.close();
});

test('B11 item 3: p9:deeper-pool no longer fires on raw L alone: a v4 pool with twice the raw L and $9.7k of depth does not beat a $100k v3 pool; the registry price falls back to the primary\'s spot', async () => {
    const f = fixture(), REG = a(0x72);
    const registered = v3Pool({ reader: V3_READER, kind: K3, pool: REG, minLiquidity: 10n });
    const k = { currency0: QUOTE, currency1: USDC, fee: 500, tickSpacing: 10, hooks: zeroAddress }, poolId = v4PoolId(k);
    f.reader.rpc.request = logsBy([...registry(f, [registered]), mkLog(INITIALIZE, { id: poolId, ...k, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, 12n, 0n)]);
    await f.monitor.quotes(20n, 1);
    await f.monitor.v4Pools(MANAGER, 20n, 1);
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    // The registered v3 pool: harmonic L 1,000 (observe), $100k of balances. The v4 pool: L 2,000 (twice the raw L) at $1.
    const slot0 = slot0Slot(poolId), liquiditySlot = toHex(BigInt(slot0) + 3n, { size: 32 });
    const L = 2_000n, depth = depthUsd(1n << 96n, L, true, 6, 6, E18);
    assert.ok(depth < E18, 'twice the raw L holds under a dollar of ±2 % depth at these magnitudes');
    chain(f, { [REG]: { factory: V3_FACTORY, tier: 3000, kind: 'v3', balances: [raw6(50_000), raw6(50_000)] } }, { [slot0]: 1n << 96n, [liquiditySlot]: L });
    await runtime.monitor.prices(QUOTE, 20n, 2);
    const key = `p9:deeper-pool:${QUOTE}:${poolId}`;
    assert.equal(f.alert(key), undefined, 'not deeper in dollars');
    const state = runtime.monitor.get<{ measured: Record<string, string>; usd: Record<string, string>; candidates: { id: string; usd: string; measure: string }[] }>(`prices:${QUOTE}`)!;
    assert.deepEqual(Object.values(state.measured), ['1000']);
    assert.deepEqual(Object.values(state.usd), ['100000']);
    assert.deepEqual(state.candidates.map(c => [c.id, c.usd, c.measure]), [[poolId, '0', 'depth']]);
    // A11 (d)'s case in dollars: $9.7k of depth against a $100k pool is not deeper; the same depth against a $5k pool is.
    const L97 = 10n ** 12n * 9_700n / 19_800n; // about $9.7k of ±2 % depth at $1
    chain(f, { [REG]: { factory: V3_FACTORY, tier: 3000, kind: 'v3', balances: [raw6(50_000), raw6(50_000)] } }, { [slot0]: 1n << 96n, [liquiditySlot]: L97 });
    await runtime.monitor.prices(QUOTE, 21n, 3);
    assert.equal(f.alert(key), undefined);
    chain(f, { [REG]: { factory: V3_FACTORY, tier: 3000, kind: 'v3', balances: [raw6(2_500), raw6(2_500)] } }, { [slot0]: 1n << 96n, [liquiditySlot]: L97 });
    await runtime.monitor.prices(QUOTE, 22n, 4);
    assert.equal(f.alert(key)?.state, 'firing');
    const payload = JSON.parse(f.alert(key)!.payload);
    assert.deepEqual([payload.kind, payload.measure, payload.registeredUsd, payload.poolId], ['v4', 'depth', '5000', poolId]);
    assert.ok(Number(payload.usd) > 9_600 && Number(payload.usd) < 9_800, payload.usd);
    assert.equal(f.alert(`p9:route-thin:${QUOTE}`)?.state ?? 'none', 'none', '$9.7k is under the $30k bar');
    // When the registry cannot price the quote (a drained route), the primary pool's spot prices the dollars instead.
    registry(f, [registered], 0, [0n, 0n, false]);
    await runtime.monitor.prices(QUOTE, 23n, 5);
    assert.equal(runtime.monitor.get<{ quoteUsd: string }>(`prices:${QUOTE}`)!.quoteUsd, E18.toString(), 'slot0 at tick 0: $1');
    assert.equal(f.alert(key)?.state, 'firing');
    f.store.close();
});

// Item 4 (A11 (f)): every admitted quote's route is monitored, launched or not, at most every routeCheckBlocks blocks.
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import { ROUTE_CHECK_BLOCKS } from '../src/modules/p9/monitor-route.ts';
import { routeCheckBlocks } from '../src/modules/p9/monitor.ts';

test('B11 item 4: a quote with no launch is still checked (route and TWAP guard), at most every routeCheckBlocks blocks; a revoked quote is left alone', async () => {
    const f = fixture(), WETH = a(8), BASKET = a(9);
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    const logs = [mkLog(admitted, { quote: USDC, kind: 0, isUsd: true, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 10n, 0n),
        mkLog(admitted, { quote: QUOTE, kind: 0, isUsd: false, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 11n, 0n),
        mkLog(admitted, { quote: WETH, kind: 0, isUsd: false, decimals: 18, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 12n, 0n),
        mkLog(admitted, { quote: BASKET, kind: 1, isUsd: false, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 13n, 0n)];
    f.reader.rpc.request = logsBy(logs);
    let revoked: string[] = [];
    f.reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => ({
        poolManager: a(30), isUsd: String(args[0]).toLowerCase() === USDC, kind: String(args[0]).toLowerCase() === BASKET ? 1 : 0, revoked: revoked.includes(String(args[0]).toLowerCase()),
    } as Record<string, unknown>)[name] as T;
    const priced: [string, bigint][] = [], guarded: [string, bigint][] = [];
    f.monitor.prices = async (quote, block) => { priced.push([quote, block]); f.monitor.put(`prices:${quote}`, { block, keys: [] }, 1); };
    f.monitor.twapGuard = async (quote, block) => { guarded.push([quote, block]); };
    const runner = new P9MonitorRunner(f.monitor);
    // No launch at all: the pass is still not a completed pass, but the admitted non-USD token quotes' routes were checked
    // (not USDC, not the basket), and their TWAP guards ran.
    await assert.rejects(runner.pass(100n, 1000), /empty P9 population/);
    assert.deepEqual(priced, [[QUOTE, 100n], [WETH, 100n]]);
    assert.deepEqual(guarded, [[QUOTE, 100n], [WETH, 100n]]);
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9:monitor-error:%' AND state='firing'")!.n, 0, 'no step failed');
    // Cadence: 10 blocks on, nothing; ROUTE_CHECK_BLOCKS on, checked again.
    assert.equal(ROUTE_CHECK_BLOCKS, 600);
    priced.length = 0; guarded.length = 0;
    await assert.rejects(runner.pass(110n, 2000), /empty/);
    assert.deepEqual([priced, guarded], [[], []]);
    await assert.rejects(runner.pass(700n, 3000), /empty/);
    assert.deepEqual(priced, [[QUOTE, 700n], [WETH, 700n]]);
    // A revoked quote is not checked (and raises nothing).
    revoked = [WETH];
    priced.length = 0;
    await assert.rejects(runner.pass(1300n, 4000), /empty/);
    assert.deepEqual(priced, [[QUOTE, 1300n]]);
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9:monitor-error:%' AND state='firing'")!.n, 0);
    // The policy's cadence (a short one) is honoured.
    const quick = new P9Monitor(f.module, { ...f.policy, routeCheckBlocks: 5 });
    quick.prices = f.monitor.prices; quick.twapGuard = f.monitor.twapGuard;
    priced.length = 0;
    await assert.rejects(new P9MonitorRunner(quick).pass(1305n, 5000), /empty/);
    assert.deepEqual(priced, [[QUOTE, 1305n]]);
    // With a launch on the quote: the route check keeps its cadence, the TWAP guard runs every pass (as before), and the
    // quote is not checked twice; the unlaunched quote is still checked.
    revoked = [];
    f.store.db.run('INSERT INTO p9_launches(portal,launch_index,token,pool_id,record,block) VALUES(?,?,?,?,?,?)', a(0x100), 0, launch.token, launch.poolId, JSON.stringify({ ...launch, positionId: '1' }), 1310);
    priced.length = 0; guarded.length = 0;
    const r = await runner.pass(1310n, 6000);
    assert.equal(r.launches, 1);
    assert.deepEqual(priced, [[WETH, 1310n]], 'the launched quote was checked at 1305: not due; WETH (last checked at 700, revoked since) is');
    assert.deepEqual(guarded, [[QUOTE, 1310n], [WETH, 1310n]], 'the launched quote\'s guard runs every pass; the unlaunched quote\'s with its route check');
    priced.length = 0; guarded.length = 0;
    await runner.pass(1320n, 7000);
    assert.deepEqual([priced, guarded], [[], [[QUOTE, 1320n]]], 'neither route is due; the launched quote\'s guard still runs');
    priced.length = 0; guarded.length = 0;
    await runner.pass(1910n, 8000);
    assert.deepEqual(priced, [[QUOTE, 1910n], [WETH, 1910n]]);
    assert.deepEqual(guarded, [[QUOTE, 1910n], [WETH, 1910n]]);
    f.store.close();
});

test('B11 item 4: routeCheckBlocks comes from the monitor config, default 600, a whole number of blocks', () => {
    const f = fixture();
    assert.equal(createP9MonitorRuntime(f.module, CONFIG).monitor.policy.routeCheckBlocks, 600);
    assert.equal(createP9MonitorRuntime(f.module, { ...CONFIG, routeCheckBlocks: 120 }).monitor.policy.routeCheckBlocks, 120);
    for (const bad of [0, -1, 1.5, '600', null, 1_000_001]) assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, routeCheckBlocks: bad }), /routeCheckBlocks must be a whole number of blocks/, String(bad));
    assert.equal(routeCheckBlocks(1), 1);
    assert.throws(() => new P9Monitor(f.module, { ...f.policy, routeCheckBlocks: 0 }), /routeCheckBlocks/);
    f.store.close();
});
