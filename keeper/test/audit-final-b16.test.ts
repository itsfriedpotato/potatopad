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

// ---------------------------------------------------------------- item 2 (AF-334): pools are marked before they are paid

import { FACTORY_EVENTS, OFFICIAL_SCAN_PACING, P9FactoryFollower } from '../src/modules/p9/factories.ts';
import { UNMARKABLE_POOL_ALERT } from '../src/modules/p9/planner.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { ExecutionRevert, AllEndpointsFailed } from '../src/core/rpc/errors.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { encodeAbiParameters as enc, encodeEventTopics, decodeFunctionData, parseAbi } from 'viem';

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
            calls.push(`factory:${to}`);
            if (to === UNLISTED) return enc([{ type: 'address' }], [a(0x999)]) as T;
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
