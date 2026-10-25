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
import { P9Monitor, PRICE_WARN_RATIO, poolIdentity, warnRatioPpm } from '../src/modules/p9/monitor.ts';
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
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        liquidity: { async measure() { return 5n; }, async alternatives() { return []; } } };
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
    // Below the floor both hold: the warning never replaces the floor alert.
    measured = 99n;
    await f.monitor.prices(QUOTE, 13n, 4);
    assert.deepEqual([f.alert(warn)?.state, f.alert(floor)?.state, f.alert(floor)?.severity], ['firing', 'firing', 'warn']);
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
import { encodeAbiParameters, encodeEventTopics, zeroAddress } from 'viem';
import type { AbiEvent } from 'viem';
import { INITIALIZE, QUOTES_STREAM, V4_POOLS, SCAN_CHUNKS_PER_PASS, v4PoolsStream } from '../src/modules/p9/monitor-route.ts';
import { v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import type { MonitorLog } from '../src/modules/p9/monitor.ts';
import { event } from '../src/modules/p9/abi.ts';
import { windowedReadRpc } from '../src/modules/p9/rpc.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { loadConfig } from '../src/core/config/index.ts';
import { FakeEndpoint, fakeNet, FakeClock } from './fakes/arc.ts';

const TX = ('0x' + '22'.repeat(32)) as Hex;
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
/** The registry as the adapter reads it, plus one QuoteAdmitted log each for the quote and USDC (the USD set). */
function registry(f: ReturnType<typeof fixture>, pools: PricePool[]) {
    f.reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => ({
        pricePools: [pools, 0], priceVenues: VENUES[String(args[0]).toLowerCase()] ?? [false, '0x'], priceReader: READERS[String(args[0]).toLowerCase()] ?? zeroAddress,
        isCurrentPriceOnly: args[0] === K4,
    } as Record<string, unknown>)[name] as T;
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    const logs = [mkLog(admitted, { quote: USDC, kind: 0, isUsd: true, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 10n, 0n),
        mkLog(admitted, { quote: QUOTE, kind: 0, isUsd: false, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 11n, 0n)];
    return logs;
}
/** The chain's view calls: pools' tokens, factories, tiers and the factories' getPool answers (zero where no pool exists). */
function chain(f: ReturnType<typeof fixture>, pools: Record<string, { factory: Address; tier: number; kind: 'v3' | 'cl' }>, l = 1000n) {
    const calls: string[] = [];
    f.planner.external = async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        calls.push(`${to}:${name}`);
        const pool = pools[to.toLowerCase()];
        if (name === 'getPool') {
            const hit = Object.entries(pools).find(([, p]) => p.factory.toLowerCase() === to.toLowerCase() && p.tier === Number(args[2]));
            return (hit ? hit[0] : zeroAddress) as T;
        }
        if (name === 'extsload') return toHex(l, { size: 32 }) as T;
        if (!pool) throw Error(`unexpected view ${name} on ${to}`);
        return ({ token0: QUOTE, token1: USDC, factory: pool.factory, fee: pool.tier, tickSpacing: pool.tier, observe: [[0n, 0n], [0n, (10n << 128n) / l]], liquidity: l } as Record<string, unknown>)[name] as T;
    };
    return calls;
}

test('B11 item 2: an Aero-only quote finds a qualifying v3 pool, and a v3-only quote finds an Aero pool (no same-kind reference needed)', async () => {
    const f = fixture();
    const aeroOnly = v3Pool({ reader: CL_READER, kind: KCL, pool: CL_POOL, minLiquidity: 10n });
    const logs = registry(f, [aeroOnly]);
    f.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { address: string; fromBlock: string; toBlock: string };
        return logs.filter(x => x.address.toLowerCase() === q.address.toLowerCase() && BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };
    await f.monitor.quotes(20n, 1);
    assert.deepEqual(f.monitor.usdQuotes(), [USDC], 'the USD set comes from the registry\'s QuoteAdmitted logs');
    assert.deepEqual(f.monitor.admittedQuotes().map(q => [q.quote, q.kind, q.isUsd, q.decimals]), [[USDC, 0, true, 6], [QUOTE, 0, false, 6]]);
    const calls = chain(f, { [V3_POOL]: { factory: V3_FACTORY, tier: 500, kind: 'v3' }, [CL_POOL]: { factory: CL_FACTORY, tier: 50, kind: 'cl' } });
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    // Aero-only route: the v3 factory's EURC/USDC fee-500 pool is found, bound to the v3 kind's reader, measured over the route's window.
    let found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [aeroOnly], f.monitor.usdQuotes(), 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier, c.liquidity]), [[V3_POOL, 'v3', V3_FACTORY, V3_READER, 500, 1000n]]);
    assert.equal(calls.filter(c => c.endsWith(':getPool')).length, 11, 'every configured tier of both factories was asked (4 v3 + 6 CL), plus the found pool\'s factory confirmation');
    // v3-only route: the Aero pool is the candidate.
    const v3Only = v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL, minLiquidity: 10n });
    found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [v3Only], f.monitor.usdQuotes(), 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier]), [[CL_POOL, 'cl', CL_FACTORY, CL_READER, 50]]);
    // Through prices() (the registry still answers the Aero-only route): the v3 candidate beats the registered pool's
    // liquidity (1000 > 5): p9:deeper-pool, keyed by the pool address as before.
    runtime.monitor.policy.liquidity.measure = async pool => pool.pool.toLowerCase() === CL_POOL ? 5n : 1000n; // the candidate is measured through the same adapter
    await runtime.monitor.prices(QUOTE, 20n, 2);
    assert.equal(f.alert(`p9:deeper-pool:${QUOTE}:${V3_POOL}`)?.state, 'firing');
    assert.deepEqual([JSON.parse(f.alert(`p9:deeper-pool:${QUOTE}:${V3_POOL}`)!.payload).kind, JSON.parse(f.alert(`p9:deeper-pool:${QUOTE}:${V3_POOL}`)!.payload).venue], ['v3', V3_FACTORY]);
    // A venue whose kind's reader has no binding in the monitor file is a configuration error, not a silent skip.
    const unbound = createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, readers: { [V3_READER]: { mode: 'v3' } } });
    await assert.rejects(unbound.monitor.policy.liquidity.alternatives(QUOTE, [v3Only], f.monitor.usdQuotes(), 20n), /reader binding missing for venue/);
    f.store.close();
});

test('B11 item 2: a hooked v4 pool is never a candidate; a hookless QUOTE/USDC pool is, bound to the v4 reader, with its id recomputed from the key', async () => {
    const f = fixture();
    const key = (fee: number, hooks: Address, c0 = QUOTE, c1 = USDC) => ({ currency0: c0, currency1: c1, fee, tickSpacing: 10, hooks });
    const hookless = key(500, zeroAddress), hooked = key(3000, a(0x99)), other = key(500, zeroAddress, a(7), USDC);
    const init = (k: ReturnType<typeof key>, block: bigint, index: bigint) => mkLog(INITIALIZE, { id: v4PoolId(k), ...k, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, block, index);
    const logs = [...registry(f, [v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL, minLiquidity: 10n })]), init(hookless, 12n, 0n), init(hooked, 12n, 1n), init(other, 13n, 0n)];
    f.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { address: string; fromBlock: string; toBlock: string };
        return logs.filter(x => x.address.toLowerCase() === q.address.toLowerCase() && BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };
    await f.monitor.quotes(20n, 1);
    assert.equal(await f.monitor.v4Pools(MANAGER, 20n, 1), 1, 'one chunk read');
    const recorded = f.monitor.v4PoolsOf(MANAGER);
    assert.deepEqual(recorded.map(p => [p.poolId, p.fee, p.currency0, p.currency1]), [[v4PoolId(hookless), 500, QUOTE, USDC], [v4PoolId(other), 500, a(7), USDC]], 'the hooked pool is not recorded');
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', V4_POOLS)!.n, 2);
    chain(f, { [V3_POOL]: { factory: V3_FACTORY, tier: 500, kind: 'v3' } }, 777n);
    const runtime = createP9MonitorRuntime(f.module, ROUTE_CONFIG);
    const found = await runtime.monitor.policy.liquidity.alternatives(QUOTE, [v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL })], f.monitor.usdQuotes(), 20n);
    assert.deepEqual(found.map(c => [c.id, c.kind, c.venue, c.reader, c.tier, c.liquidity, c.quoteIsToken0]), [[v4PoolId(hookless), 'v4', MANAGER, V4_READER, 500, 777n, true]], 'only the hookless QUOTE/USDC pool (the other quote\'s pool is not this quote\'s)');
    // A record whose id does not hash from its key is refused (it could name another pool).
    f.store.db.run("UPDATE p9_monitor_evidence SET value=json_set(value,'$.fee',501) WHERE grp=? AND key=?", V4_POOLS, v4PoolId(hookless));
    await assert.rejects(runtime.monitor.policy.liquidity.alternatives(QUOTE, [v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL })], f.monitor.usdQuotes(), 20n), /pool id does not match its key/);
    // The manager must be an approved venue bound to a v4 reader of that manager.
    const wrong = createP9MonitorRuntime(f.module, { ...ROUTE_CONFIG, readers: { ...ROUTE_CONFIG.readers, [V4_READER]: { mode: 'v4', manager: a(91) } } });
    f.store.db.run("UPDATE p9_monitor_evidence SET value=json_set(value,'$.fee',500) WHERE grp=? AND key=?", V4_POOLS, v4PoolId(hookless));
    await assert.rejects(wrong.monitor.policy.liquidity.alternatives(QUOTE, [v3Pool({ reader: V3_READER, kind: K3, pool: V3_POOL })], f.monitor.usdQuotes(), 20n), /another mode/);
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
    f.module.header = async (b: bigint) => ({ hash: b <= 2000n ? H : TX, timestamp: toHex(300000n) });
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
