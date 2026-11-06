/**
 * Run B12 (2026-10-25): three follow-ups from keeper run B11. Synthetic fixtures only: no RPC, no network. M's rulings
 * (2026-10-25): six quotes at deploy (WETH is admitted later by the Safe), eight canaries, EURC on two TWAP pools.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, toHex, zeroAddress } from 'viem';
import type { AbiEvent, Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { loadConfig } from '../src/core/config/index.ts';
import { status } from '../src/core/api/status.ts';
import { getRuntime } from '../src/core/api/observations.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, poolIdentity } from '../src/modules/p9/monitor.ts';
import type { MonitorLog, MonitorPolicy, PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { INITIALIZE, QUOTES_STREAM, SCAN_CHUNKS_PER_PASS, V4_BACKFILL_SPAN_MAX, V4_BACKFILL_SPAN_MIN, V4_POOL_MANAGER_FIRST_BLOCK, v4BackfillSpan, v4PoolsStream } from '../src/modules/p9/monitor-route.ts';
import type { RouteCandidate } from '../src/modules/p9/monitor-route.ts';
import { v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import { windowedReadRpc } from '../src/modules/p9/rpc.ts';
import { event } from '../src/modules/p9/abi.ts';
import { FakeEndpoint, fakeNet, FakeClock } from './fakes/arc.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex;
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };
const QUOTE = a(5), USDC = a(0x36), MANAGER = a(90), V3_READER = a(60), V4_READER = a(62), V3_FACTORY = a(80);
const CONFIG = { identityClaims: a(20), deploymentBlock: '1000', identityLargeRaw: { [QUOTE]: '100' }, routerPendingRaw: { [QUOTE]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000,
    identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [V3_READER]: { mode: 'v3' }, [V4_READER]: { mode: 'v4', manager: MANAGER } },
    priceFactories: [{ factory: V3_FACTORY, kind: 'v3', tiers: [3000] }, { kind: 'v4', manager: MANAGER }] };

/** Portal 9 deployed at block 1,000 on a synthetic chain whose PoolManager was born at block 10. */
function fixture(over: Partial<MonitorPolicy> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const policy: MonitorPolicy = { identityClaims: a(20), deploymentBlock: 1000n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        v4Managers: [MANAGER], v4FromBlock: { [MANAGER]: 10n },
        liquidity: { async measure() { return 5n; }, async dollars() { return 5n * 10n ** 18n; }, async spot() { return 10n ** 18n; }, async alternatives(): Promise<RouteCandidate[]> { return []; } }, ...over };
    const monitor = new P9Monitor(module, policy);
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    return { store, ps, reader, planner, module, policy, monitor, alert };
}
function mkLog(abi: AbiEvent, args: Record<string, unknown>, address: Address, block: bigint, index = 0n): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
        data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])),
        transactionHash: toHex(0x2200000000n + block, { size: 32 }), blockNumber: toHex(block), logIndex: toHex(index) };
}
const KEY = { currency0: QUOTE, currency1: USDC, fee: 500, tickSpacing: 10, hooks: zeroAddress };
const init = (k: typeof KEY, block: bigint) => mkLog(INITIALIZE, { id: v4PoolId(k), ...k, sqrtPriceX96: 1n << 96n, tick: 0 }, MANAGER, block, 0n);
/** A log source answering eth_getLogs by block range and address, recording every query. */
function logsBy(logs: MonitorLog[], queries: [bigint, bigint][] = []) {
    return async <T>(_m: string, params?: unknown[]) => {
        const q = params![0] as { address: string; fromBlock: string; toBlock: string };
        queries.push([BigInt(q.fromBlock), BigInt(q.toBlock)]);
        return logs.filter(x => x.address.toLowerCase() === q.address.toLowerCase() && BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T;
    };
}

// Item 1 (B11 found #4): v4 pools that predate Portal 9.
test('B12 item 1: the v4 backfill span is the monitor chunk unless the RPC range allows more, up to the scan ceiling', () => {
    assert.equal(V4_POOL_MANAGER_FIRST_BLOCK, 1_948_056n, 'the PoolManager\'s first block on Arc (contracts-ark: bisected on eth_getCode, 2026-05-27)');
    assert.deepEqual([V4_BACKFILL_SPAN_MIN, V4_BACKFILL_SPAN_MAX], [1_000n, 10_000n]);
    assert.equal(v4BackfillSpan(undefined), 1_000n, 'unknown range: the monitor chunk');
    assert.equal(v4BackfillSpan(0), 1_000n);
    assert.equal(v4BackfillSpan(100), 1_000n, 'a range under the chunk: the chunk (the pool windows it)');
    assert.equal(v4BackfillSpan(1_000), 1_000n);
    assert.equal(v4BackfillSpan(5_000), 5_000n);
    assert.equal(v4BackfillSpan(10_000), 10_000n);
    assert.equal(v4BackfillSpan(50_000), 10_000n, 'never above the scan ceiling');
});

test('B12 item 1: a hookless pool initialized before deploymentBlock is found (the stream starts at v4FromBlock); the quotes stream still starts at deploymentBlock', async () => {
    const f = fixture(), queries: [bigint, bigint][] = [];
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    f.reader.rpc.request = logsBy([init(KEY, 15n), init({ ...KEY, fee: 3000 }, 1_100n),
        mkLog(admitted, { quote: USDC, kind: 0, isUsd: true, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), 1_000n, 0n)], queries);
    assert.equal(await f.monitor.v4Pools(MANAGER, 1_200n, 1), 2, 'two chunks: 10..1009 and 1010..1200');
    assert.deepEqual(queries, [[10n, 1_009n], [1_010n, 1_200n]]);
    assert.deepEqual(f.monitor.v4PoolsOf(MANAGER).map(p => [p.fee, p.block]), [[500, '15'], [3000, '1100']], 'the pool from block 15, before Portal 9\'s block 1,000, is recorded');
    queries.length = 0;
    await f.monitor.quotes(1_200n, 2);
    assert.deepEqual(queries, [[1_000n, 1_200n]], 'the registry did not exist before deploymentBlock');
    assert.deepEqual(f.monitor.usdQuotes(), [USDC]);
    // A manager the policy does not name starts at the real PoolManager's first block: nothing to read on this short chain.
    const other = a(91);
    assert.equal(f.monitor.v4Origin(other), 1_948_056n);
    queries.length = 0;
    assert.equal(await f.monitor.v4Pools(other, 1_200n, 3), 0);
    assert.deepEqual(queries, []);
    const state = getRuntime<{ fromBlock: string; cursor: number | null; remainingBlocks: string; caughtUp: boolean }>(f.store, `p9:${v4PoolsStream(other)}`)!;
    assert.deepEqual([state.fromBlock, state.cursor, state.remainingBlocks, state.caughtUp], ['1948056', null, '0', true]);
    f.store.close();
});

test('B12 item 1: v4FromBlock is a per-v4-entry monitor-file key, a decimal block string, default 1948056; only a v4 entry names it', () => {
    const f = fixture();
    const byDefault = createP9MonitorRuntime(f.module, CONFIG).monitor;
    assert.deepEqual(byDefault.policy.v4FromBlock, { [MANAGER]: 1_948_056n }, 'the default');
    assert.equal(byDefault.v4Origin(MANAGER), 1_948_056n);
    const set = createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [CONFIG.priceFactories[0], { kind: 'v4', manager: MANAGER, v4FromBlock: '10' }] }).monitor;
    assert.deepEqual(set.policy.v4FromBlock, { [MANAGER]: 10n });
    assert.equal(set.v4Origin(MANAGER), 10n);
    for (const bad of [10, '0x0a', '-1', '1.5', '', null, '01'])
        assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [{ kind: 'v4', manager: MANAGER, v4FromBlock: bad }] }), /v4FromBlock must be a decimal block number string/, String(bad));
    assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [{ factory: V3_FACTORY, kind: 'v3', tiers: [3000], v4FromBlock: '10' }] }), /only a v4 price venue names v4FromBlock/);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [{ factory: V3_FACTORY, kind: 'cl', tiers: [1], v4FromBlock: '10' }] }), /only a v4 price venue names v4FromBlock/);
    // The example's production value is the PoolManager's first block.
    assert.equal(createP9MonitorRuntime(f.module, { ...CONFIG, priceFactories: [{ kind: 'v4', manager: MANAGER, v4FromBlock: '1948056' }] }).monitor.v4Origin(MANAGER), V4_POOL_MANAGER_FIRST_BLOCK);
    f.store.close();
});

test('B12 item 1: the backfill is bounded per pass, its cursor is persisted, a restart resumes it, and /status shows it until it is caught up', async () => {
    const f = fixture(), queries: [bigint, bigint][] = [];
    const early = init(KEY, 15n), late = init({ ...KEY, fee: 3000 }, 40_000n);
    f.reader.rpc.request = logsBy([early, late], queries);
    const head = 50_000n;
    // Pass 1: 8 chunks of 1,000 from block 10; the early pool is recorded, the cursor stands at 8,009.
    assert.equal(await f.monitor.v4Pools(MANAGER, head, 1), SCAN_CHUNKS_PER_PASS);
    assert.deepEqual([queries[0], queries[7]], [[10n, 1_009n], [7_010n, 8_009n]]);
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 8_009);
    assert.deepEqual(f.monitor.v4PoolsOf(MANAGER).map(p => p.fee), [500]);
    type State = { manager: string; fromBlock: string; cursor: number | null; head: string; remainingBlocks: string; caughtUp: boolean; chunkSpan: number; chunksPerPass: number; chunksRead: number; passesLeft: number; pools: number; at: number };
    let state = getRuntime<State>(f.store, `p9:${v4PoolsStream(MANAGER)}`)!;
    assert.deepEqual(state, { manager: MANAGER, fromBlock: '10', cursor: 8_009, head: '50000', remainingBlocks: '41991', caughtUp: false, chunkSpan: 1_000, chunksPerPass: 8, chunksRead: 8, passesLeft: 6, pools: 1, at: 1 });
    // /status carries it (the key's suffix is the manager).
    const shown = status(f.store, [], 1).v4Pools;
    assert.equal(shown.length, 1);
    assert.deepEqual(shown[0], state);
    // Restart: a new monitor over the same store resumes at the persisted cursor, not at v4FromBlock.
    const restarted = new P9Monitor(f.module, f.policy);
    queries.length = 0;
    assert.equal(await restarted.v4Pools(MANAGER, head, 2), SCAN_CHUNKS_PER_PASS);
    assert.deepEqual(queries[0], [8_010n, 9_009n], 'resumed after the last committed chunk');
    assert.equal(restarted.cursor(v4PoolsStream(MANAGER))!.block, 16_009);
    assert.deepEqual([...queries].every(([from, to]) => to - from + 1n <= 1_000n), true, 'every chunk within the span');
    // The remaining passes: the late pool (block 40,000) turns up in pass 5 (32,010..40,009); pass 7 reads the last two
    // chunks (48,010..50,000) and the stream is caught up: seven passes for 49,991 blocks at 8,000 a pass, as /status said.
    for (let pass = 3; pass <= 6; pass++) assert.equal(await restarted.v4Pools(MANAGER, head, pass), SCAN_CHUNKS_PER_PASS);
    assert.equal(await restarted.v4Pools(MANAGER, head, 7), 2);
    assert.equal(restarted.cursor(v4PoolsStream(MANAGER))!.block, 50_000);
    assert.deepEqual(restarted.v4PoolsOf(MANAGER).map(p => p.fee), [500, 3000]);
    state = getRuntime<State>(f.store, `p9:${v4PoolsStream(MANAGER)}`)!;
    assert.deepEqual([state.cursor, state.remainingBlocks, state.caughtUp, state.passesLeft, state.pools, state.chunksRead, state.at], [50_000, '0', true, 0, 2, 2, 7]);
    // Caught up: a pass reads only the new blocks.
    queries.length = 0;
    assert.equal(await restarted.v4Pools(MANAGER, 50_100n, 8), 1);
    assert.deepEqual(queries, [[50_001n, 50_100n]]);
    // The quotes stream is not affected by v4FromBlock: it begins at deploymentBlock.
    queries.length = 0;
    await restarted.quotes(1_500n, 9);
    assert.deepEqual(queries, [[1_000n, 1_500n]]);
    assert.ok(f.monitor.cursor(QUOTES_STREAM));
    f.store.close();
});

test('B12 item 1: a reorg with no canonical checkpoint rescans a v4-pools stream from v4FromBlock (named in the reorg alert), not from deploymentBlock', async () => {
    const f = fixture(), queries: [bigint, bigint][] = [], TX = ('0x' + '22'.repeat(32)) as Hex;
    f.reader.rpc.request = logsBy([init(KEY, 15n)], queries);
    assert.equal(await f.monitor.v4Pools(MANAGER, 2_000n, 1), 2);
    assert.equal(f.monitor.v4PoolsOf(MANAGER).length, 1);
    // Every checkpoint's hash left the chain.
    f.module.header = async () => ({ hash: TX, timestamp: toHex(300000n) });
    queries.length = 0;
    assert.equal(await f.monitor.v4Pools(MANAGER, 2_000n, 2), 2, 'rescanned from the origin');
    assert.deepEqual(queries, [[10n, 1_009n], [1_010n, 2_000n]]);
    const reorg = f.store.db.get<{ payload: string }>('SELECT payload FROM alerts WHERE key=?', `p9-reorg:monitor:${v4PoolsStream(MANAGER)}`)!;
    assert.equal(JSON.parse(reorg.payload).rescanFrom, 10, 'the v4 stream\'s own origin, not "deployment floor"');
    assert.deepEqual(f.monitor.v4PoolsOf(MANAGER).map(p => p.block), ['15'], 'recorded again by the rescan');
    f.store.close();
});

/** An RpcPool over one fake endpoint (its measured getLogs range is 10,000 unless KEEPER_RPC_CAPS lowers it), wired as the fixture's reader. */
async function pooled(f: ReturnType<typeof fixture>, caps?: string) {
    const cfg = loadConfig({ KEEPER_DB_PATH: ':memory:', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', ...(caps ? { KEEPER_RPC_CAPS: `rpc.mainnet.arc.io=${caps}` } : {}) });
    const ep = new FakeEndpoint('https://rpc.mainnet.arc.io', { rangeLimit: 10_000 }), clock = new FakeClock();
    const pool = new RpcPool({ chainId: 5042, endpoints: cfg.rpc.endpoints, transport: fakeNet(ep), now: clock.now, sleep: clock.sleep, random: () => 0.5 });
    await pool.start();
    ep.log.length = 0; // the probe's own getLogs ladder is not the monitor's
    f.reader = new P9Reader(windowedReadRpc(pool));
    (f.planner as { reader: P9Reader }).reader = f.reader;
    const spans = () => ep.calls('eth_getLogs').map(c => { const q = c.params[0] as { fromBlock: string; toBlock: string }; return Number(BigInt(q.toBlock) - BigInt(q.fromBlock)) + 1; });
    return { pool, ep, spans };
}
test('B12 item 1: the caps hold: KEEPER_RPC_CAPS logs:100 keeps every request within 100 blocks and the budget at 8,000 blocks per pass', async () => {
    const f = fixture(), { pool, spans } = await pooled(f, 'logs:100');
    assert.equal(pool.logsRangeMax(), 100);
    assert.equal(f.reader.rpc.logsRange!(), 100);
    assert.equal(await f.monitor.v4Pools(MANAGER, 20_000n, 1), SCAN_CHUNKS_PER_PASS, '8 chunks of 1,000 (the span never goes under the monitor chunk)');
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 8_009, 'blocks 10..8009: 8,000 blocks this pass');
    const s = spans();
    assert.ok(s.length >= 80, `windowed into ${s.length} requests`);
    assert.ok(s.every(x => x <= 100), `every request within the cap: max ${Math.max(...s)}`);
    assert.equal(s.reduce((n, x) => n + x, 0), 8_000, 'the whole budget, once');
    assert.equal(getRuntime<{ chunkSpan: number }>(f.store, `p9:${v4PoolsStream(MANAGER)}`)!.chunkSpan, 1_000);
    f.store.close();
});
test('B12 item 1: the caps hold: a 5,000-block cap raises the chunk to 5,000 (8 requests, 40,000 blocks per pass); the measured 10,000 raises it to the ceiling (80,000 per pass)', async () => {
    const f = fixture(), { pool, spans } = await pooled(f, 'logs:5000');
    assert.equal(pool.logsRangeMax(), 5_000);
    assert.equal(await f.monitor.v4Pools(MANAGER, 100_000n, 1), SCAN_CHUNKS_PER_PASS);
    assert.equal(f.monitor.cursor(v4PoolsStream(MANAGER))!.block, 40_009, 'blocks 10..40009');
    assert.deepEqual(spans(), Array(8).fill(5_000), 'one request per chunk, each exactly the cap');
    assert.deepEqual([getRuntime<{ chunkSpan: number; passesLeft: number }>(f.store, `p9:${v4PoolsStream(MANAGER)}`)!.chunkSpan, getRuntime<{ passesLeft: number }>(f.store, `p9:${v4PoolsStream(MANAGER)}`)!.passesLeft], [5_000, 2], '59,990 blocks left at 40,000 a pass');
    f.store.close();
    const g = fixture(), full = await pooled(g);
    assert.equal(full.pool.logsRangeMax(), 10_000, 'measured by the probe ladder, no cap set');
    assert.equal(await g.monitor.v4Pools(MANAGER, 100_000n, 1), SCAN_CHUNKS_PER_PASS);
    assert.equal(g.monitor.cursor(v4PoolsStream(MANAGER))!.block, 80_009, 'blocks 10..80009: 80,000 blocks per pass at the ceiling');
    assert.deepEqual(full.spans(), Array(8).fill(10_000));
    assert.equal(getRuntime<{ chunkSpan: number }>(g.store, `p9:${v4PoolsStream(MANAGER)}`)!.chunkSpan, 10_000);
    g.store.close();
});
test('B12 item 1: the full backfill from 1,948,056 at the default budget: the pass count follows the head', () => {
    // Pass count = ceil((head - fromBlock + 1) / (chunkSpan × 8)). At the default (1,000-block chunks): 8,000 blocks per pass.
    const passes = (head: bigint, span: bigint) => { const n = head - V4_POOL_MANAGER_FIRST_BLOCK + 1n, per = span * 8n; return Number((n + per - 1n) / per); };
    // Head on 2026-10-25 estimated from the chain's two dated blocks in contracts-ark (1,948,056 at 2026-05-27T00:02Z,
    // 12,936,873 at 2026-07-30T05:29Z: 1.98 blocks/s): about 27.8 M; the exact figure is the head at the first pass.
    assert.equal(passes(27_800_000n, 1_000n), 3_232);
    assert.equal(passes(27_800_000n, 10_000n), 324);
    assert.equal(passes(1_948_056n, 1_000n), 1, 'a head at the origin itself is one chunk');
});

// Item 2 (B11 found #1): the floor alert's severity.
const v3Pool = (over: Partial<PricePool> = {}): PricePool => ({ reader: V3_READER, currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n, ...over });
test('B12 item 2: p9:price-liquidity is warn while another route pool still prices the quote, critical when none is above its floor; it de-escalates when a pool recovers', async () => {
    const f = fixture(), p1 = v3Pool({ pool: a(61), minLiquidity: 100n }), p2 = v3Pool({ pool: a(62), poolId: ('0x' + '22'.repeat(32)) as Hex, minLiquidity: 200n });
    const key = (p: PricePool) => `p9:price-liquidity:${QUOTE}:${poolIdentity(p)}`;
    const measured: Record<string, bigint> = { [a(61)]: 50n, [a(62)]: 250n };
    // Run B15 item 2 (AF-253): a drained PRIMARY (pricePools[0]) is critical even while the other pool prices, so the
    // pool drained here is the route's second one (p2 is the primary); the rule tested is the non-primary pool's.
    f.reader.call = async <T>() => [[p2, p1], 0] as T;
    f.policy.liquidity.measure = async pool => measured[pool.pool]!;
    // One of two below its floor: the other still prices the quote: warn.
    await f.monitor.prices(QUOTE, 1_000n, 1);
    assert.deepEqual([f.alert(key(p1))?.state, f.alert(key(p1))?.severity], ['firing', 'warn']);
    assert.equal(f.alert(key(p2)), undefined, 'the pool above its floor has no floor alert');
    let payload = JSON.parse(f.alert(key(p1))!.payload);
    assert.deepEqual([payload.measured, payload.minimum, payload.routePools, payload.otherPoolsAboveFloor], ['50', '100', 2, 1]);
    assert.match(payload.note, /another route pool still prices the quote/);
    // Both below their floors: the registry cannot price the quote: both critical.
    measured[a(62)] = 199n;
    await f.monitor.prices(QUOTE, 1_001n, 2);
    for (const p of [p1, p2]) {
        assert.deepEqual([f.alert(key(p))?.state, f.alert(key(p))?.severity], ['firing', 'critical'], p.pool);
        payload = JSON.parse(f.alert(key(p))!.payload);
        assert.equal(payload.otherPoolsAboveFloor, 0);
        assert.match(payload.note, /every launch on it stops pricing/);
    }
    // The second pool recovers: its alert resolves, the first de-escalates to warn.
    measured[a(62)] = 200n;
    await f.monitor.prices(QUOTE, 1_002n, 3);
    assert.equal(f.alert(key(p2))?.state, 'resolved', 'exactly the floor is not below it');
    assert.deepEqual([f.alert(key(p1))?.state, f.alert(key(p1))?.severity], ['firing', 'warn']);
    // Both recover: both resolved.
    measured[a(61)] = 100n;
    await f.monitor.prices(QUOTE, 1_003n, 4);
    assert.deepEqual([f.alert(key(p1))?.state, f.alert(key(p2))?.state], ['resolved', 'resolved']);
    f.store.close();
});
test('B12 item 2: a single-pool route below its floor is critical (no other pool can price the quote); the warning beside it stays warn', async () => {
    const f = fixture(), p1 = v3Pool({ minLiquidity: 100n }), id = poolIdentity(p1);
    f.reader.call = async <T>() => [[p1], 0] as T;
    f.policy.liquidity.measure = async () => 99n;
    await f.monitor.prices(QUOTE, 1_000n, 1);
    assert.deepEqual([f.alert(`p9:price-liquidity:${QUOTE}:${id}`)?.state, f.alert(`p9:price-liquidity:${QUOTE}:${id}`)?.severity], ['firing', 'critical']);
    assert.deepEqual([f.alert(`p9:price-liquidity-warn:${QUOTE}:${id}`)?.state, f.alert(`p9:price-liquidity-warn:${QUOTE}:${id}`)?.severity], ['firing', 'warn'], 'B11 item 1\'s warning keeps its severity');
    assert.equal(JSON.parse(f.alert(`p9:price-liquidity:${QUOTE}:${id}`)!.payload).otherPoolsAboveFloor, 0);
    f.policy.liquidity.measure = async () => 100n;
    await f.monitor.prices(QUOTE, 1_001n, 2);
    assert.equal(f.alert(`p9:price-liquidity:${QUOTE}:${id}`)?.state, 'resolved');
    f.store.close();
});
