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

interface ChainPool { factory: Address; tier: number; quote: Address; balances: [bigint, bigint]; /** created but never initialised: slot0 zero, observe reverts */ empty?: boolean;
    /** B16b: initialised, but observe reverts (no TWAP history) */ noHistory?: boolean; /** B16b: in-range liquidity (default 1e18) */ liquidity?: bigint; /** B16b: token0 throws this */ fail?: string }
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
        if ((p.empty || p.noHistory) && name === 'observe') throw Error('execution reverted: OLD');
        if (p.fail && name === 'token0') throw Error(p.fail);
        return ({ liquidity: p.empty ? 0n : p.liquidity ?? E18, token0: USDC, token1: p.quote, factory: p.factory, fee: p.tier, tickSpacing: p.tier, observe: [[0n, 0n], [0n, (10n << 128n) / 1000n]],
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

test('B16 item 1 (B16b): an empty Uniswap v3 pool on an unused fee tier next to a drained primary: the route check still raises the critical p9:price-liquidity (the floor is committed before the candidates are listed) and the empty pool raises no key (B16b: recorded as empty, not p9:route-candidate-skipped); the pass is not aborted', async () => {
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
        // Run B16b item 1: the empty tier raises no warn key; it is recorded as empty in the route check's state.
        const skipped = `${ROUTE_CANDIDATE_SKIPPED_ALERT}:${quote}:${EMPTY}`;
        assert.equal(f.alert(skipped), undefined, 'an empty tier raises no p9:route-candidate-skipped');
        const state = m.get<{ keys: string[]; empty: { id: string; tier: number; reason: string }[] }>(`prices:${quote}`);
        assert.ok(state, 'the route check completed (its block recorded)');
        assert.deepEqual(state!.empty.map(e => [e.id, e.tier, e.reason]), [[EMPTY, 3000, 'uninitialised: slot0 sqrtPriceX96 is zero']]);
        assert.ok(!state!.keys.some(k => k.includes(EMPTY)), 'no alert key is kept for the empty pool');
        // The pool is initialised later: it is a normal candidate at the next route check.
        f.pools[EMPTY]!.empty = false; f.pools[EMPTY]!.balances = [raw6(1), raw6(1)];
        await m.prices(quote, 700n, 2000);
        const after = m.get<{ keys: string[]; empty: unknown[]; candidates: { pool?: string }[] }>(`prices:${quote}`)!;
        assert.deepEqual([after.empty, after.candidates.map(c => c.pool)], [[], [EMPTY]]);
        assert.ok(after.keys.includes(`p9:deeper-pool:${quote}:${EMPTY}`));
        assert.equal(f.alert(skipped), undefined);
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

// ---------------------------------------------------------------- item 2 (AF-334): pools are marked before they are paid

import { FACTORY_EVENTS, OFFICIAL_SCAN_PACING, P9FactoryFollower } from '../src/modules/p9/factories.ts';
import { UNMARKABLE_POOL_ALERT } from '../src/modules/p9/planner.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { ExecutionRevert, AllEndpointsFailed } from '../src/core/rpc/errors.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { encodeAbiParameters as enc, encodeEventTopics, decodeFunctionData, parseAbi, parseAbiItem } from 'viem';

const TOKEN = a(0x701), ESCROW = a(0x702), QUOTE = a(0x703), WALLET = a(99);
const P9_LAUNCH: Launch = { token: TOKEN, hook: a(0x704), escrow: ESCROW, locker: a(0x705), quote: QUOTE, poolId: H, positionId: 1n, tickStart: 0, tickBond: 1, tokenIsToken0: true };
/** Holders: an account, a markable pool, a pool on an unlisted factory, a Safe-like wallet contract. */
const EOA = a(0x801), MARKABLE = a(0x802), UNLISTED = a(0x803), WALLET_CONTRACT = a(0x804);
function gateRig() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    ps.savePage(a(9), 0n, 1n, [P9_LAUNCH], 10n, H);
    const calls: string[] = [];
    let down = false;
    const reader = new P9Reader({ async request<T>(method: string, params?: unknown[]) {
        if (down) throw new AllEndpointsFailed(method, [], 'synthetic outage');
        const p = params as [Record<string, string> | string, string];
        if (method === 'eth_getCode') { calls.push(`code:${String(p[0])}`); return (p[0] === EOA ? '0x' : '0x6080') as T; }
        if (method === 'eth_call') {
            const { to, data } = p[0] as Record<string, string>;
            if (to === TOKEN) {
                const holder = (decodeFunctionData({ abi: parseAbi(['function markPool(address)']), data: data as Hex }).args[0] as string).toLowerCase();
                calls.push(`markPool:${holder}`);
                if (holder === MARKABLE) return '0x' as T;
                throw new ExecutionRevert('synthetic', 3, holder === UNLISTED ? 'FactoryNotListed(0x...)' : 'BadFactoryReturn()', '0x');
            }
            const fn = String(data).slice(0, 10);
            calls.push(`${fn === '0xc45a0155' ? 'factory' : fn}:${to}`);
            // Round 8 T8: the unlisted pool is a pair of the token (token0); a factory() answer alone is not a pool.
            if (to === UNLISTED && fn === '0xc45a0155') return enc([{ type: 'address' }], [a(0x999)]) as T;
            if (to === UNLISTED && fn === '0x0dfe1681') return enc([{ type: 'address' }], [TOKEN]) as T;
            throw new ExecutionRevert('synthetic', 3, 'execution reverted', '0x');
        }
        throw Error(`unexpected ${method}`);
    } }, a(9));
    reader.call = async <T>(...[, , name]: Parameters<P9Reader['call']>) => ({ isExcluded: false, pendingOf: 10n ** 9n } as Record<string, unknown>)[name] as T;
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [WALLET],
        { floorRaw: { [QUOTE]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('not used'); } });
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    return { store, ps, planner, calls, alert, setDown: (v: boolean) => { down = v; } };
}

test('B16 item 2(a): before claimDividendsFor on a holder with code the keeper eth_calls token.markPool(holder): a markable pool is planned as a mark (never paid), a pool that answers factory() but cannot be marked is not paid and alerted, a wallet contract and an account are paid; an RPC outage pays nobody', async () => {
    const f = gateRig();
    const out = await f.planner.dividends(P9_LAUNCH, WALLET, 100n, [EOA, MARKABLE, UNLISTED, WALLET_CONTRACT]);
    assert.deepEqual(out.map(x => [x.kind, x.targets[0]]), [
        ['claimDividendsFor', `${TOKEN}:dividend:${EOA}`],
        ['markPool', `${TOKEN}:pool:${MARKABLE}`],
        ['claimDividendsFor', `${TOKEN}:dividend:${WALLET_CONTRACT}`],
    ]);
    assert.ok(!f.calls.includes(`markPool:${EOA}`), 'an account is not probed');
    const key = `${UNMARKABLE_POOL_ALERT}:${TOKEN}:${UNLISTED}`;
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'warn']);
    const p = JSON.parse(f.alert(key)!.payload) as Record<string, string>;
    assert.deepEqual([p.holder, p.factory], [UNLISTED, a(0x999)]);
    assert.match(p.markRevert!, /FactoryNotListed/);
    f.setDown(true);
    await assert.rejects(f.planner.dividends(P9_LAUNCH, WALLET, 101n, [EOA]), /synthetic outage/, 'an outage is not an answer: nobody is paid this pass');
    f.store.close();
});

test('B16 item 2(b): marks are planned before dividends in every pass: the plan lists the factory scan\'s marks first, and a holder turned into a mark is one target with the scan\'s mark', async () => {
    const f = gateRig();
    const module = new P9Module(f.planner);
    module.header = async () => ({ hash: H, timestamp: '0x1' });
    const p = f.planner as unknown as Record<string, unknown>;
    p.assertWallets = async () => {}; p.creators = async () => ({ actions: [], nextEpoch: 0n }); p.cranks = async () => []; p.treasury = async () => [];
    p.desk = async () => []; p.singletonActions = async () => []; p.bondRefresh = async () => [];
    p.markPools = async () => [MARKABLE, a(0x805)].map(pool => p9Action('markPool', TOKEN, [pool], `${TOKEN}:pool:${pool}`, { pool }));
    p.verifiedWith = async () => ({ proved: true, revert: undefined });
    f.ps.store.db.run("INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,'1',10,0),(?,?,'1',10,0)", TOKEN.toLowerCase(), EOA, TOKEN.toLowerCase(), MARKABLE);
    const plan = await module.plan(P9_LAUNCH, WALLET, 100n);
    assert.deepEqual(plan.actions.map(x => x.targets[0]), [`${TOKEN}:pool:${MARKABLE}`, `${TOKEN}:pool:${a(0x805)}`, `${TOKEN}:dividend:${EOA}`]);
    f.store.close();
});

/**
 * Item 2(c)/(d): Andrew's 7-launch and 200-launch cases. Four configured factories (the three deploy-time ones and
 * Aero's 0x7F83 after step 12.11a), each created BACKFILL blocks before the Portal 9 deployment block D; a launch's
 * pool is created POOL_AT blocks after D; the head is HEAD_AT blocks after D. Every request (eth_getLogs, a header,
 * an approval read) is spaced one second from the last (the official host's serial rule; the clock moves only by the
 * scan's own waits). Returns the requests (= seconds) until the
 * pool is a markPool candidate, and the eth_getLogs among them.
 */
async function timeToCandidate(launches: number, pacing = OFFICIAL_SCAN_PACING) {
    const D = 28_500_000n, BACKFILL = 100_000n, POOL_AT = 3_000n, HEAD_AT = 5_000n;
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const tokens = Array.from({ length: launches }, (_, i) => a(0x10000 + i));
    ps.savePage(a(9), 0n, BigInt(launches), tokens.map((token, i) => ({ ...P9_LAUNCH, token, escrow: a(0x20000 + i), poolId: toHex(i + 1, { size: 32 }) })), D, H);
    const factories = [a(0x30), a(0x31), a(0x32), a(0x33)];
    const target = tokens[launches - 1]!, pool = a(0x50);
    const abi = FACTORY_EVENTS.v3, args = { token0: target, token1: QUOTE, fee: 3000, tickSpacing: 60, pool };
    const created: Log = { address: factories[3]!, blockNumber: `0x${(D + POOL_AT).toString(16)}`, topics: encodeEventTopics({ abi: [abi], eventName: 'PoolCreated', args }) as Hex[],
        data: enc([{ type: 'int24' }, { type: 'address' }], [60, pool]) };
    let requests = 0, logs = 0, t = 0;
    const reader = new P9Reader({ async request<T>(method: string, params?: unknown[]) {
        requests++;
        if (method !== 'eth_getLogs') throw Error(`unexpected ${method}`);
        logs++;
        const q = (params as [{ address: string; fromBlock: string; toBlock: string; topics: (string | null)[] }])[0];
        const hit = q.address.toLowerCase() === created.address && BigInt(q.fromBlock) <= D + POOL_AT && BigInt(q.toBlock) >= D + POOL_AT
            && (q.topics.length === 1 || q.topics.slice(1).some(x => x !== null && x.toLowerCase().endsWith(target.slice(2))));
        return (hit ? [created] : []) as T;
    } }, a(9));
    reader.call = async <T>() => { requests++; return [true, 1] as T; };
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [WALLET],
        { floorRaw: { [QUOTE]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('not used'); } });
    const module = new P9Module(planner);
    module.header = async () => { requests++; return { hash: H, timestamp: '0x1' }; };
    const follower = new P9FactoryFollower(module, factories.map(address => ({ address, kind: 'v3' as const, fromBlock: D - BACKFILL })),
        { deploymentBlock: D, pacing: () => pacing, clock: () => t, sleep: async ms => { t += ms; } });
    let ticks = 0;
    while (!follower.candidates(target).length && ticks < 2000) { await follower.tick(D + HEAD_AT); ticks++; }
    store.close();
    return { requests, logs, ticks, seconds: Math.round(t / 1000), found: ticks < 2000 };
}

test('B16 item 2(c)/(d): the factory scan keeps one cursor per factory, so the time to a launch\'s first markPool candidate does not grow with the launches (Andrew\'s 7 and 200): on the official host (2,000-block windows, one address, 1 s apart) a pool made after the deployment is found in the first tick, before the one-time backfill', async () => {
    const seven = await timeToCandidate(7), twoHundred = await timeToCandidate(200);
    console.log(`B16 item 2 time to candidate (official serial rules, 1 s/request): 7 launches ${JSON.stringify(seven)}; 200 launches ${JSON.stringify(twoHundred)}`);
    for (const r of [seven, twoHundred]) {
        assert.ok(r.found);
        assert.equal(r.ticks, 1, 'the forward cursors run before the backfill');
        assert.ok(r.logs <= 8, `two 2,000-block windows per factory reach D+3000 (${r.logs})`);
        assert.ok(r.seconds <= 30, `${r.seconds} s`);
    }
    assert.deepEqual([seven.requests, seven.logs], [twoHundred.requests, twoHundred.logs], 'independent of the number of launches');
    // Where the endpoint allows 10,000 blocks: one forward window per factory reaches the head (the tick's other four
    // windows are the backfill's), no spacing.
    const wide = await timeToCandidate(200, { span: 10_000, minGapMs: 0, windowsPerTick: 8 });
    assert.ok(wide.found && wide.ticks === 1 && wide.seconds === 0, JSON.stringify(wide));
});

test('B16 item 2(c): a pool made BEFORE the Portal 9 deployment for a predictable launch-token address is found by the one-time backfill from the factory\'s creation block; the backfill runs once, after the forward cursor, and never again', async () => {
    const store = Store.open(':memory:'), ps = new P9Store(store), D = 1_000n;
    ps.savePage(a(9), 0n, 1n, [P9_LAUNCH], D, H);
    const early = a(0x51), abi = FACTORY_EVENTS.cl;
    const log: Log = { address: a(0x30), blockNumber: '0x64', topics: encodeEventTopics({ abi: [abi], eventName: 'PoolCreated', args: { token0: TOKEN, token1: QUOTE, tickSpacing: 1 } }) as Hex[],
        data: enc([{ type: 'address' }], [early]) };
    const ranges: string[] = [];
    const reader = new P9Reader({ async request<T>(_m: string, params?: unknown[]) {
        const q = (params as [{ fromBlock: string; toBlock: string }])[0];
        ranges.push(`${BigInt(q.fromBlock)}-${BigInt(q.toBlock)}`);
        return (BigInt(q.fromBlock) <= 100n && BigInt(q.toBlock) >= 100n ? [log] : []) as T;
    } }, a(9));
    reader.call = async <T>() => [true, 2] as T;
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [WALLET],
        { floorRaw: { [QUOTE]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('not used'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: '0x1' });
    let t = 0;
    const follower = new P9FactoryFollower(module, [{ address: a(0x30), kind: 'cl', fromBlock: 50n }], { deploymentBlock: D, pacing: () => ({ span: 2000, minGapMs: 0, windowsPerTick: 8 }), clock: () => (t += 3_600_000) });
    await follower.tick(1_500n);
    assert.deepEqual(ranges, ['1000-1500', '50-999'], 'forward first (from the deployment block), then the backfill from the creation block');
    assert.deepEqual(follower.candidates(TOKEN).map(c => c.pool), [early]);
    ranges.length = 0;
    await follower.tick(1_600n);
    assert.deepEqual(ranges, ['1501-1600'], 'the backfill is done once');
    store.close();
});

// ---------------------------------------------------------------- item 3: every alert-sending process can read the webhook file

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

test('B16 item 3: every compose service whose process delivers alerts (it reads the operations file\'s webhook: crank, holder, ledger, and the api\'s watchdog) mounts the webhook file read-only; the api\'s frozen-crank watchdog can deliver', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const compose = parseYaml(readFileSync(join(root, 'deploy', 'compose.yaml'), 'utf8')) as { services: Record<string, { command: string[]; volumes: string[] }> };
    const ops = JSON.parse(readFileSync(join(root, 'deploy', 'operations.json.example'), 'utf8')) as Record<string, string>;
    // The senders, from the source: a process that builds the webhook (`webhook(config)`) delivers alerts.
    const dir = join(root, 'src', 'processes');
    const senders = readdirSync(dir).filter(f => f.endsWith('.ts') && /\bwebhook\(/.test(readFileSync(join(dir, f), 'utf8'))).map(f => `src/processes/${f}`).sort();
    assert.deepEqual(senders, ['src/processes/api.ts', 'src/processes/crank.ts', 'src/processes/holder.ts', 'src/processes/ledger.ts']);
    const services = Object.entries(compose.services).filter(([, s]) => senders.includes(s.command.at(-1)!));
    assert.deepEqual(services.map(([n]) => n).sort(), ['keeper-api', 'keeper-crank', 'keeper-holder', 'keeper-ledger'], 'every sender has a service');
    for (const [name, s] of services) {
        assert.ok(s.volumes.includes(`/etc/argus-keeper/secrets/webhook.json:${ops.webhookFile}:ro`), `${name}: the webhook file, read-only, at ${ops.webhookFile}`);
        assert.ok(posix.isAbsolute(ops.webhookFile!));
    }
    // The api still sees no keystore and nothing else of the secrets directory.
    const api = compose.services['keeper-api']!.volumes;
    assert.ok(!api.some(v => /secrets\/(crank|holder)|secrets:/.test(v)), 'the api sees no keystore');
});

// ---------------------------------------------------------------- item 4: a quote the registry cannot price is critical

test('B16 item 4: a quote the registry cannot price (priceUsd ok=false; here two TWAPs outside the band, every pool above its floor) raises the critical p9:quote-unpriced with the primary\'s spot as context only; it resolves when the registry prices again', async () => {
    const f = rig();
    const P1 = a(0x621), P2 = a(0x622);
    f.routes[CIRBTC] = [f.routePool(CIRBTC, P1, 500), f.routePool(CIRBTC, P2, 100)];
    f.admit(CIRBTC);
    const m = createP9MonitorRuntime(f.module, CONFIG).monitor;
    f.setPriceUsd([0n, 0n, false]);
    await m.prices(CIRBTC, 100n, 1000);
    const key = `p9:quote-unpriced:${CIRBTC}`;
    assert.deepEqual([f.alert(key)?.state, f.alert(key)?.severity], ['firing', 'critical']);
    const p = f.payload(key);
    assert.deepEqual([p.ok, p.otherPoolsAboveFloor, p.spotUsd, p.routePools], [false, 2, E18.toString(), 2], 'the spot fallback is context, not a reason for silence');
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9:price-liquidity:%' AND state='firing'")!.n, 0, 'no floor alert: the pools are deep');
    f.setPriceUsd([E18, 1n, true]);
    await m.prices(CIRBTC, 700n, 2000);
    assert.equal(f.alert(key)?.state, 'resolved');
    // A primary with no spot (an empty pool) cannot hide it either: the critical is committed before the fallback fails.
    f.setPriceUsd([0n, 0n, false]);
    const external = f.planner.external.bind(f.planner);
    f.planner.external = (async (...args: Parameters<P9Planner['external']>) => args[2] === 'slot0' ? [0n, 0] : external(...args)) as P9Planner['external'];
    await assert.rejects(m.prices(CIRBTC, 1300n, 3000), /no spot price/);
    assert.deepEqual([f.alert(key)?.state, f.payload(key).spotError], ['firing', 'Error: twapGuard: zero spot price']);
    f.store.close();
});

// ---------------------------------------------------------------- item 5: the Portal 8 cutover

import { P8_PASS_KEY, p8CutoverReadiness, p8SendStall, recordP8Pass } from '../src/modules/p8/operations.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';
import { P8_HOLDER_LAG_MIN_BLOCKS, p8HolderLagBlocks } from '../src/modules/p8/reader.ts';

test('B16 item 5(a): a P8 tick whose every send was refused (or dropped, or whose submit threw) is a stall, not a planned launch, so the cutover preflight cannot say "stoppable" after every send was refused', () => {
    assert.equal(p8SendStall(2, [{ status: 'refused', reason: 'send-off' }, { status: 'refused', reason: 'busy' }], false), 'refused');
    assert.equal(p8SendStall(1, [{ status: 'dropped' }], false), 'refused');
    assert.equal(p8SendStall(1, [], true), 'refused', 'a submit that threw');
    assert.equal(p8SendStall(1, [{ status: 'refused', reason: 'underfunded' }], false), 'underfunded');
    assert.equal(p8SendStall(2, [{ status: 'refused', reason: 'busy' }, { status: 'submitted' }], false), undefined, 'one send went out');
    assert.equal(p8SendStall(0, [], false), undefined, 'nothing to send is a planned launch');
    const store = Store.open(':memory:');
    try {
        const known = [a(0x901), a(0x902)], t0 = 1_000_000;
        recordP8Pass(store, { live: true, known, planned: false }, t0);
        // Every launch "planned" while every send was refused: the window breaks on each tick and nothing counts.
        for (const [i, token] of known.entries())
            recordP8Pass(store, { live: true, known, planned: token, stall: p8SendStall(1, [{ status: 'refused', reason: 'send-off' }], false)! }, t0 + 1000 * (i + 1));
        const verdict = p8CutoverReadiness(store, t0 + 3000);
        assert.equal(verdict.oldKeeperStoppable, false);
        assert.match(verdict.reasons.join(' | '), /every send of the planned launch was refused or dropped at the lane/);
        assert.equal(store.db.get<{ n: number }>('SELECT count(*) n FROM p8_pass_launches WHERE planned_at IS NOT NULL')!.n, 0);
        // The crank records the stall the tick's sends produced (not the launch as planned).
        const crank = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'processes', 'crank.ts'), 'utf8');
        assert.match(crank, /const stall = p8SendStall\(plan\.actions\.length, results, threw, plan\.errors\.length\);\n\s*recordP8Pass\(store, \{ live: true, known, planned: launch\.token, \.\.\.\(stall \? \{ stall \} : \{\}\), \.\.\.\(plan\.errors\.length \? \{ planErrors: plan\.errors \} : \{\}\), crankWallets \}/);
        assert.ok(store.db.get('SELECT 1 FROM keeper_runtime WHERE key=?', P8_PASS_KEY));
    } finally { store.close(); }
});

test('B16 item 5(b): the Portal 8 holder census reports caught up above 800 launches (900: nine groups, eight requests a tick, the head moving two blocks a tick): caught up is judged on each cursor\'s lag, so proof (1) (behind 0, caughtUp = launches) can pass', async () => {
    const N = 900, token = (i: number) => a(0x10000 + i);
    const launches: P8Launch[] = Array.from({ length: N }, (_, i) => ({ token: token(i), creator: a(2), hook: a(0x30000 + i), escrow: a(0x40000 + i), locker: a(5), positionId: String(i), tickStart: 0,
        tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: toHex(i + 1, { size: 32 }), burn: a(7), liquidity: a(8), lock: a(9) }));
    const rpc = {
        async request<T>(method: string, params: unknown[] = []): Promise<T> {
            if (method === 'eth_getBlockByNumber') { const b = Number(BigInt(params[0] as string)); return { hash: toHex(b + 1, { size: 32 }), timestamp: '0x1' } as T; }
            throw Error(`unexpected RPC ${method}`);
        },
        async getLogs(): Promise<never[]> { return []; },
    };
    const store = Store.open(':memory:');
    try {
        const runtime = new P8Runtime(store, rpc, { portal: a(0x20), fromBlock: 0, thresholds: {} });
        for (const l of launches) runtime.db.save(l, 10);
        let head = 1_000, census = await runtime.reader.censusHolders(launches, head, { span: 10_000 });
        const seen: { caughtUp: number; atHead: number }[] = [];
        for (let tick = 0; tick < 40; tick++) {
            head += 2;
            census = await runtime.reader.censusHolders(launches, head, { span: 10_000 });
            seen.push({ caughtUp: census.caughtUp, atHead: census.atHead });
        }
        assert.equal(census.lagBlocks, Math.max(P8_HOLDER_LAG_MIN_BLOCKS, p8HolderLagBlocks(N)));
        assert.ok(seen.every(x => x.atHead < N), 'never every launch AT the head at once (the old rule: caughtUp never reached 900)');
        assert.ok(seen.slice(2).every(x => x.caughtUp === N), 'every launch within the lag on every tick once the backfill is done');
        assert.deepEqual([census.behind, census.estimatedTicksLeft], [0, 0]);
        assert.ok(census.behindBlocks <= census.lagBlocks);
    } finally { store.close(); }
});

import { P8_REGISTRY_HEAD_LAG_BLOCKS } from '../src/modules/p8/runtime.ts';
import { encodeFunctionResult } from 'viem';
import { ACTIONS, FIELDS } from '../src/modules/p8/abi.ts';

test('B16 item 5(c): holder push mode plans at its own head, a few blocks from the crank\'s registry cursor (it threw on every tick when they differed); the head check is a tolerance (P8_REGISTRY_HEAD_LAG_BLOCKS, either side), completeness stays the launch count at the planning block, and a stale registry still refuses', async () => {
    const store = Store.open(':memory:');
    try {
        const l: P8Launch = { token: a(1), creator: a(2), hook: a(3), escrow: a(4), locker: a(5), positionId: '1', tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: H, burn: a(7), liquidity: a(8), lock: a(9) };
        const rpc = { async request<T>(_m: string, params?: unknown[]): Promise<T> {
            const d = decodeFunctionData({ abi: ACTIONS, data: (params![0] as { data: Hex }).data });
            return encodeFunctionResult({ abi: ACTIONS, functionName: d.functionName, result: 1n }) as T;
        }, async getLogs(): Promise<never[]> { return []; } };
        const runtime = new P8Runtime(store, rpc, { portal: a(20), fromBlock: 10, thresholds: { [l.quote]: '10' }, failover: { enabled: true, teamDecision: 'offline test decision', floors: { [l.quote]: '1' } } });
        runtime.db.save(l, 10);
        runtime.db.commit('launches', 1_000, H);                     // the crank's discovery, at the crank's head
        runtime.reader.header = async () => ({ hash: H, timestamp: '0xa' });
        runtime.reader.fields = async () => Object.fromEntries(FIELDS.map(x => [x, 11n])) as never;
        let count = 1n;
        runtime.reader.call = async () => count as never;
        for (const head of [1_000, 1_003, 997, 1_000 + P8_REGISTRY_HEAD_LAG_BLOCKS]) {
            const plan = await runtime.plan(l, a(99), head, 'CRANK', true, 'holders');
            assert.ok(Array.isArray(plan.actions), `planned at ${head}`);
        }
        await assert.rejects(runtime.plan(l, a(99), 1_000 + P8_REGISTRY_HEAD_LAG_BLOCKS + 1, 'CRANK', true, 'holders'), /registry incomplete .*at most 120 blocks/);
        count = 2n;                                                    // a launch the registry has not recorded yet
        await assert.rejects(runtime.plan(l, a(99), 1_003, 'CRANK', true, 'holders'), /registry incomplete \(1 recorded, launchCount 2/);
    } finally { store.close(); }
});

import { walletStopProof } from '../src/core/cutover/shadow.ts';
import type { ClassifiedTx } from '../src/core/cutover/shadow.ts';

test('B16 item 5(d): the stop proof is "no crank transaction since STOP", not "nonce unchanged": a wallet that also pushes Portal 8 dividends keeps moving its nonce and still proves stopped; one crank transaction (or an unclassified one) fails it; the runbook says who pushes in each phase', () => {
    const W1 = a(0xa1), W2 = a(0xa2);
    const tx = (from: Address, nonce: number, duties: ClassifiedTx['duties'], unclassified: ClassifiedTx['unclassified'] = []): ClassifiedTx =>
        ({ hash: toHex(nonce + 1, { size: 32 }), from, nonce, block: 100 + nonce, timestamp: 0, status: 1, gasUsed: '1', via: 'direct', duties, unclassified });
    const dividend = { module: 'p8' as const, kind: 'claimDividendsFor', token: a(1), to: a(2), proved: true, holder: a(3) };
    const crank = { module: 'p8' as const, kind: 'buyAndBurn', token: a(1), to: a(2), proved: true };
    const accounts = [{ address: W1, startNonce: 10, endNonce: 13, found: 3 }, { address: W2, startNonce: 5, endNonce: 7, found: 2 }];
    const proof = walletStopProof(accounts, [tx(W1, 10, [dividend]), tx(W1, 11, [dividend, dividend]), tx(W1, 12, [dividend]), tx(W2, 5, [dividend]), tx(W2, 6, [], [{ to: a(9), selector: '0x12345678', why: 'unknown' }])]);
    assert.deepEqual(proof.map(p => [p.address, p.sends, p.crankSends, p.p8DividendSends, p.stopped]), [[W1, 3, 0, 3, true], [W2, 2, 1, 1, false]]);
    const before = walletStopProof([{ address: W1, startNonce: 0, endNonce: 2, found: 2 }], [tx(W1, 0, [crank]), tx(W1, 1, [dividend])]);
    assert.deepEqual([before[0]!.sharesCrankAndDividends, before[0]!.stopped], [true, false], 'the 24 h before STOP shows the wallet shares');
    const root = fileURLToPath(new URL('..', import.meta.url));
    const runbook = readFileSync(join(root, 'docs', 'CUTOVER_RUNBOOK.md'), 'utf8'), cli = readFileSync(join(root, 'scripts', 'cutover-compare.ts'), 'utf8');
    assert.match(cli, /stopProof: walletStopProof\(txs\.accounts, classified\)/);
    assert.match(runbook, /\*\*Who pushes Portal 8 dividends, phase by phase \(run B16\)\.\*\*/);
    assert.match(runbook, /\| §B step 1 \(`STOP`\) until the census is proved \(`holderFile` `p8: "census"`\) \| GK crank wallets \| \*\*old keeper\*\*/);
    assert.match(runbook, /The old keeper keeps pushing until the new census is caught up by cursor lag and the new holder push has run\s+cleanly/);
    assert.match(runbook, /every\s+`stopProof\[\]\.stopped` must be `true`/);
    assert.match(runbook, /~~Every `wallets\[\]\.startNonce` must equal its `endNonce` \(no transaction since `STOP`\)\.~~/);
});

// ---------------------------------------------------------------- item 6: a slow per-launch holder rescan

import { RESCAN_ADDED_ALERT, holderRescanTick } from '../src/modules/holders/rescan.ts';
import { nullLogger } from '../src/core/log/index.ts';

test('B16 item 6: a silently truncated eth_getLogs answer no longer loses a holder for good: the slow per-launch rescan (one window of one launch a tick, up to the regular cursor, every launch in turn, then over again) finds the holder, inserts it and alerts holders:rescan-added; nothing new, nothing raised', async () => {
    const store = Store.open(':memory:');
    try {
        const T1 = a(0xb1), T2 = a(0xb2), lost = a(0xc1), known = a(0xc2);
        const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
        const logOf = (token: Address, from: Address, to: Address, block: number) => ({ address: token, topics: encodeEventTopics({ abi: [transfer], eventName: 'Transfer', args: { from, to } }) as string[],
            data: enc([{ type: 'uint256' }], [1n]), blockNumber: '0x' + block.toString(16), blockHash: H, transactionHash: H, transactionIndex: '0x0', logIndex: '0x0' });
        const chain = [logOf(T1, zeroAddress, known, 120), logOf(T1, known, lost, 1_500), logOf(T2, zeroAddress, known, 200)];
        const windows: string[] = [];
        const rpc = { async getLogs(f: { address?: string | string[]; fromBlock: number; toBlock: number }) {
            windows.push(`${String(f.address).slice(-2)}:${f.fromBlock}-${f.toBlock}`);
            return chain.filter(l => l.address === f.address && Number(l.blockNumber) >= f.fromBlock && Number(l.blockNumber) <= f.toBlock);
        } };
        // The regular scan's answer for T1 was truncated: it recorded `known` but never `lost` (0 dividend pushes to it).
        store.db.run("INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,'0',2000,0),(?,?,'0',2000,0)", T1, known, T2, known);
        const targets = [{ token: T1, origin: 100, cursor: 2_000 }, { token: T2, origin: 100, cursor: 2_000 }];
        const tick = () => holderRescanTick({ store, log: nullLogger, module: 'p9', targets, span: 1_000, rpc, now: 1 });
        for (let i = 0; i < 5; i++) await tick();
        assert.deepEqual(windows, ['b1:100-1099', 'b1:1100-2000', 'b2:100-1099', 'b2:1100-2000', 'b1:100-1099'], 'one window a tick, launch by launch, up to the regular cursor, then over again');
        const holders = store.db.all<{ holder: string }>('SELECT holder FROM holders WHERE source=? ORDER BY holder', T1).map(r => r.holder);
        assert.deepEqual(holders, [known, lost].sort());
        const key = `${RESCAN_ADDED_ALERT}:p9:${T1}`;
        const row = store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key)!;
        assert.deepEqual([row.state, row.severity, JSON.parse(row.payload).holders, JSON.parse(row.payload).toBlock], ['firing', 'warn', [lost], 2_000]);
        assert.equal(store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'holders:rescan-added:%'")!.n, 1, 'T2 had nothing missing: nothing raised');
        // The holder process runs it after each P9 and P8 holder tick.
        const proc = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'processes', 'holder.ts'), 'utf8');
        assert.match(proc, /await rescan\('p9', /);
        assert.match(proc, /await rescan\('p8', /);
    } finally { store.close(); }
});

// ---------------------------------------------------------------- item 7: Arc USDC's "Blocked address" is AR-5

import { ar5Revert } from '../src/modules/p9/ar5.ts';
import { revertText } from '../src/modules/p9/simulation.ts';
import { encodeErrorResult } from 'viem';

test('B16 item 7: Arc USDC\'s "Blocked address" revert is decoded as AR-5, from the Error(string) data and from the message alone; other reverts are not', () => {
    const data = encodeErrorResult({ abi: [parseAbiItem('error Error(string)')], errorName: 'Error', args: ['Blocked address'] });
    assert.deepEqual(ar5Revert(revertText({ code: 3, message: 'execution reverted: Blocked address', data })), { message: 'Blocked address' });
    assert.deepEqual(ar5Revert(revertText({ code: 3, message: 'execution reverted: Blocked address' })), { message: 'Blocked address' }, 'the eth_call fallback keeps only the message');
    assert.deepEqual(ar5Revert('execution reverted: Blocked address'), { message: 'Blocked address' });
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted: Address blocked by owner of pool', data: '0x' })), undefined);
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: [parseAbiItem('error Error(string)')], errorName: 'Error', args: ['insufficient balance'] }) })), undefined);
});

// ---------------------------------------------------------------- item 8: TwapGuardBandError names the deploy config's one-pool quotes

test('B16 item 8: TwapGuardBandError and EXAMPLES.md name the deploy config\'s one-pool quotes (EURC, XAUM, ARGUS at deploy; WETH and GBPA admitAtDeploy false), not GBPA at deploy', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    for (const file of [join(root, 'scripts', 'handoff-check.ts'), join(root, 'deploy', 'EXAMPLES.md')]) {
        const text = readFileSync(file, 'utf8');
        assert.match(text, /\(EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted/, file);
        assert.doesNotMatch(text, /GBPA at deploy/, file);
    }
});

// ---------------------------------------------------------------- run B16b item 1: an empty pool is not a warning

import { createLogger } from '../src/core/log/index.ts';

test('B16b item 1: an uninitialised or empty pool on an approved venue (slot0 zero; or in-range liquidity zero with no TWAP history) is logged once at info level as "empty, skipped" and keeps no alert key; any other failure (an RPC error) stays p9:route-candidate-skipped (warn); a pool with zero liquidity but TWAP history, or one that fills later, is a normal candidate', async () => {
    const f = rig();
    const PRIMARY = a(0x621), UNINIT = a(0x622), DRY = a(0x623), BROKEN = a(0x624), QUIET = a(0x625);
    f.routes[XAUM] = [f.routePool(XAUM, PRIMARY, 500, 10n ** 9n)];
    f.admit(XAUM);
    f.pools[UNINIT] = { factory: V3_FACTORY, tier: 3000, quote: XAUM, balances: [0n, 0n], empty: true };
    f.pools[DRY] = { factory: V3_FACTORY, tier: 100, quote: XAUM, balances: [0n, 0n], noHistory: true, liquidity: 0n };
    f.pools[BROKEN] = { factory: V3_FACTORY, tier: 10000, quote: XAUM, balances: [0n, 0n], fail: 'RPC: request timed out' };
    const lines: Record<string, unknown>[] = [];
    const m = createP9MonitorRuntime(f.module, CONFIG, createLogger({ level: 'info', sink: line => lines.push(JSON.parse(line)) })).monitor;
    const emptyLogs = () => lines.filter(l => l.msg === 'p9: route candidate empty, skipped');
    await m.prices(XAUM, 100n, 1000);
    const floor = f.alert(`p9:price-liquidity:${XAUM}:${poolIdentity(f.routes[XAUM]![0]!)}`);
    assert.deepEqual([floor?.state, floor?.severity], ['firing', 'critical'], 'the floor and primary alerts are unchanged');
    for (const pool of [UNINIT, DRY]) assert.equal(f.alert(`${ROUTE_CANDIDATE_SKIPPED_ALERT}:${XAUM}:${pool}`), undefined, `${pool}: no warn`);
    const byPool = (x: unknown[], y: unknown[]) => String(x[1]).localeCompare(String(y[1]));
    assert.deepEqual(emptyLogs().map(l => [l.level, l.pool, l.tier, l.reason]).sort(byPool), [
        ['info', UNINIT, 3000, 'uninitialised: slot0 sqrtPriceX96 is zero'],
        ['info', DRY, 100, 'empty: in-range liquidity is zero and the pool has no TWAP history'],
    ].sort(byPool));
    // Any other failure stays the B16 warning.
    const broken = `${ROUTE_CANDIDATE_SKIPPED_ALERT}:${XAUM}:${BROKEN}`;
    assert.deepEqual([f.alert(broken)?.state, f.alert(broken)?.severity, f.payload(broken).reason], ['firing', 'warn', 'RPC: request timed out']);
    // Once per pool: the next route check logs nothing new and still keeps no key for the empty pools.
    await m.prices(XAUM, 700n, 2000);
    assert.equal(emptyLogs().length, 2, 'logged once per pool');
    const state = m.get<{ keys: string[]; empty: { id: string }[] }>(`prices:${XAUM}`)!;
    assert.ok(!state.keys.some(k => k.includes(UNINIT) || k.includes(DRY)));
    // Zero in-range liquidity WITH TWAP history is not empty: valued as a candidate.
    f.pools[QUIET] = { factory: V3_FACTORY, tier: 3000, quote: XAUM, balances: [raw6(1), raw6(1)], liquidity: 0n };
    delete f.pools[UNINIT];
    // The dry pool fills later: a normal candidate at the next route check.
    f.pools[DRY]!.liquidity = E18; f.pools[DRY]!.balances = [raw6(1), raw6(1)];
    await m.prices(XAUM, 1300n, 3000);
    const after = m.get<{ empty: unknown[]; candidates: { pool?: string }[] }>(`prices:${XAUM}`)!;
    assert.deepEqual([after.empty, after.candidates.map(c => c.pool).sort()], [[], [DRY, QUIET].sort()]);
    assert.equal(emptyLogs().length, 2);
    f.store.close();
});

// ---------------------------------------------------------------- run B16b item 2: the caught-up lag follows the holder tick

import { ARC_BLOCK_MS, p8HolderBlocksPerTick } from '../src/modules/p8/reader.ts';
import { holderP8Tick } from '../src/modules/holders/p8.ts';
import type { HolderP8Source } from '../src/modules/holders/p8.ts';

test('B16b item 2: p8HolderLagBlocks is derived from holders.json intervalMs and the block time (B16 assumed two blocks a 1 s tick): intervalMs 1000 gives B16\'s value, 10000 ten times it (the 120-block floor kept), a measured head advance above the configured one widens it; the census at 900 launches reports caught up at both (and 2,000 launches at 60 s, where B16\'s fixed 120 did not), driven through the holder tick', async () => {
    const b16 = (n: number) => Math.max(P8_HOLDER_LAG_MIN_BLOCKS, 4 * Math.ceil(Math.ceil(n / 100) / 8));   // run B16's formula
    assert.equal(ARC_BLOCK_MS, 500);
    assert.deepEqual([p8HolderBlocksPerTick(1000), p8HolderBlocksPerTick(10000), p8HolderBlocksPerTick(100), p8HolderBlocksPerTick(1000, 500, 7)], [2, 20, 1, 7]);
    for (const n of [900, 14_000, 40_000]) {
        assert.equal(p8HolderLagBlocks(n, 100, 8, p8HolderBlocksPerTick(1000)), b16(n), `${n}: 1 s is B16's value`);
        assert.equal(p8HolderLagBlocks(n, 100, 8, p8HolderBlocksPerTick(10000)), 10 * b16(n), `${n}: 10 s is proportionally larger`);
        assert.ok(p8HolderLagBlocks(n, 100, 8, 1) >= P8_HOLDER_LAG_MIN_BLOCKS, 'the floor is kept');
    }
    const portal = a(0x20);
    const launches: P8Launch[] = Array.from({ length: 2000 }, (_, i) => ({ token: a(0x10000 + i), creator: a(2), hook: a(0x30000 + i), escrow: a(0x40000 + i), locker: a(5), positionId: String(i), tickStart: 0,
        tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: toHex(i + 1, { size: 32 }), burn: a(7), liquidity: a(8), lock: a(9) }));
    for (const [N, intervalMs] of [[900, 1000], [900, 10000], [2000, 60000]] as const) {
        const rpc = {
            async request<T>(method: string, params: unknown[] = []): Promise<T> {
                if (method === 'eth_getBlockByNumber') { const b = Number(BigInt(params[0] as string)); return { hash: toHex(b + 1, { size: 32 }), timestamp: '0x1' } as T; }
                throw Error(`unexpected RPC ${method}`);
            },
            async getLogs(): Promise<never[]> { return []; },
        };
        const store = Store.open(':memory:');
        try {
            const runtime = new P8Runtime(store, rpc, { portal, fromBlock: 0, thresholds: {} });
            for (const l of launches.slice(0, N)) runtime.db.save(l, 10);
            const perTick = intervalMs / ARC_BLOCK_MS;
            let head = 1_000, clock = 5_000_000;
            const tick = () => holderP8Tick({ p8: runtime as unknown as HolderP8Source, store, rpc: { async blockNumber() { return head; }, logsRangeMax: () => 10_000 },
                policy: { intervalMs, scanSpan: 10_000 }, mode: 'census', gate: () => false, lanes: [], deferred: new Map(), nextIndex: () => 0, now: () => clock });
            const seen: { caughtUp: number; lag: number; perTick: number; withinB16: number }[] = [];
            await tick();
            for (let t = 0; t < 30; t++) {
                head += perTick; clock += intervalMs;
                const { census } = await tick();
                const withinB16 = store.db.get<{ n: number }>('SELECT count(*) n FROM p8_cursors WHERE key>=? AND key<? AND block>=?', `${portal}:holders:`, `${portal}:holders;`, head - b16(N))!.n;
                seen.push({ caughtUp: census!.caughtUp, lag: census!.lagBlocks, perTick: census!.blocksPerTick, withinB16 });
            }
            const last = seen.at(-1)!;
            assert.deepEqual([last.perTick, last.lag], [perTick, intervalMs / 1000 * b16(N)], `${intervalMs} ms: derived from the tick`);
            assert.ok(seen.slice(2).every(x => x.caughtUp === N), `${intervalMs} ms: every launch caught up on every tick once the backfill is done`);
            // At the holders.json maximum (60 s, 120 blocks a tick), 2,000 launches (twenty groups, three ticks a round) lag
            // up to 240 blocks: B16's fixed 120 silently failed proof (1); the derived tolerance does not.
            if (intervalMs === 60000) assert.ok(seen.slice(2).some(x => x.withinB16 < N), 'B16\'s fixed lag would not count every launch caught up');
            else assert.ok(seen.slice(2).every(x => x.withinB16 === N));
        } finally { store.close(); }
    }
    // The head advance measured between consecutive ticks widens it when the tick is slower than configured (a slow census).
    let opts: { blocksPerTick?: number } = {};
    const store = Store.open(':memory:');
    try {
        const fake = { db: { launches: () => launches.slice(0, 1) }, reader: { async censusHolders(_l: readonly P8Launch[], head: number, o: { blocksPerTick?: number }) { opts = o; return { head } as never; } }, async plan() { return { actions: [] }; } };
        let head = 100, clock = 0;
        const tick = () => holderP8Tick({ p8: fake as unknown as HolderP8Source, store, rpc: { async blockNumber() { return head; }, logsRangeMax: () => 1000 },
            policy: { intervalMs: 1000, scanSpan: 1000 }, mode: 'census', gate: () => false, lanes: [], deferred: new Map(), nextIndex: () => 0, now: () => clock });
        await tick(); assert.equal(opts.blocksPerTick, 2, 'no previous tick: configured');
        head += 9; clock += 1000; await tick(); assert.equal(opts.blocksPerTick, 9, 'measured 9 blocks since the previous tick');
        head += 1; clock += 1000; await tick(); assert.equal(opts.blocksPerTick, 2, 'never below the configured value');
        head += 500; clock += 3_600_000; await tick(); assert.equal(opts.blocksPerTick, 2, 'not consecutive (a restart): configured');
    } finally { store.close(); }
});
