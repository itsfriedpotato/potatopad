/**
 * Run B14 (2026-10-26): the TWAP guard picks its own second venue (item 1, M's ruling: every quote gets the same
 * protection with no per-token setup), a census-only Portal 8 holder mode (item 2), AF-238 (item 3, docs only).
 * Synthetic fixtures only: no RPC, no network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, encodeEventTopics, toHex, zeroAddress } from 'viem';
import type { AbiEvent, Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { status } from '../src/core/api/status.ts';
import { getRuntime } from '../src/core/api/observations.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, TWAP_GUARD_VENUE_ALERT } from '../src/modules/p9/monitor.ts';
import type { MonitorLog, MonitorPolicy, PricePool } from '../src/modules/p9/monitor.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { v4PoolsStream } from '../src/modules/p9/monitor-route.ts';
import type { RouteCandidate } from '../src/modules/p9/monitor-route.ts';
import { GUARD_SWITCH_FACTOR, TWAP_AUTO_MIN_USD, autoVenueOf, chooseGuardVenue, guardClass, parseTwapGuard, v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import type { AutoGuardState } from '../src/modules/p9/monitor-twap-guard.ts';
import { event } from '../src/modules/p9/abi.ts';
import { H23_REMINDER, checkHandoff } from '../scripts/handoff-check.ts';
import { HOLDER_P8_VALUES, holderPolicy } from '../src/modules/holders/runtime.ts';
import { HOLDER_P8_CENSUS_REASON, holderGateReason, holderModuleGate } from '../src/modules/holders/control.ts';
import { holderP8Tick } from '../src/modules/holders/p8.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';
import type { Action, SubmitResult } from '../src/core/sender/index.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, E18 = 10n ** 18n;
const usd = (whole: number) => BigInt(whole) * E18;
/** The deploy-time one-pool quotes (XAUM, ARGUS, GBPA), WETH (admitted later), USDC; synthetic addresses. */
const XAUM = a(0x41), ARGUS = a(0x42), GBPA = a(0x43), WETH = a(0x44), USDC = a(0x36);
const V3_FACTORY = a(80), MANAGER = a(90), V3_READER = a(60), V4_READER = a(62);
const isqrt = (n: bigint) => { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };
const sqrtFor = (num: bigint, den: bigint) => isqrt(num * (1n << 192n) / den);
const pool = (over: Partial<PricePool> = {}): PricePool => ({ reader: V3_READER, currentPriceOnly: false, kind: H, pool: a(0x61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 10n, ...over });
/** A verified route candidate as the adapter returns it: a v3 pool with a usable oracle, in agreement, `whole` dollars of TVL. */
const cand = (id: Address | Hex, whole: number, over: Partial<RouteCandidate> = {}): RouteCandidate => ({ id: id.toLowerCase(), kind: 'v3', venue: V3_FACTORY, reader: V3_READER, quoteIsToken0: true, usdToken: USDC, tier: 500,
    usd: usd(whole), measure: 'tvl', price: E18, priceSource: 'twap', deviationBps: 0n, pool: id.toLowerCase() as Address, ...over });
const V4_KEY = (quote: Address) => ({ currency0: quote, currency1: USDC, fee: 500, tickSpacing: 10, hooks: zeroAddress });
const v4cand = (quote: Address, whole: number, over: Partial<RouteCandidate> = {}): RouteCandidate => {
    const key = V4_KEY(quote), id = v4PoolId(key);
    const { pool: _pool, ...base } = cand(id, whole);
    return { ...base, kind: 'v4', venue: MANAGER, reader: V4_READER, tier: key.fee, measure: 'depth', priceSource: 'spot', poolId: id, tickSpacing: key.tickSpacing, ...over };
};

/**
 * The monitor over a synthetic registry: per quote its route pools and the adapter's candidates; every pool and
 * token answers the views the guard reads (token0/token1/slot0/decimals, extsload for a v4 pool); the registry
 * prices every quote at $1 (priceUsd) unless `twap` says otherwise.
 */
function fixture(over: Partial<MonitorPolicy> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [XAUM]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const routes: Record<string, { pools: PricePool[]; band: number }> = {}, candidates: Record<string, RouteCandidate[]> = {}, twap: Record<string, bigint> = {};
    const route = (q: Address, pools: PricePool[], band = 0) => { routes[q] = { pools, band }; };
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => {
        const q = String(args?.[0] ?? '').toLowerCase();
        return ({ pricePools: routes[q] ? [routes[q]!.pools, routes[q]!.band] : [[], 0], priceUsd: [twap[q] ?? E18, 1n, true], isUsd: q === USDC, kind: 0, revoked: false, decimals: 6, poolManager: a(30) } as Record<string, unknown>)[name] as T;
    };
    planner.external = async <T>(...[to, _sig, name, args]: Parameters<P9Planner['external']>) => {
        if (name === 'decimals') return 6 as T;
        if (name === 'extsload') return toHex(sqrtFor(1n, 1n), { size: 32 }) as T;
        const quote = [XAUM, ARGUS, GBPA, WETH].find(q => Object.values(candidates).flat().some(c => (c.pool ?? '') === to.toLowerCase() && candidates[q]?.includes(c))) ?? XAUM;
        return ({ token0: quote, token1: USDC, slot0: [sqrtFor(1n, 1n), 0] } as Record<string, unknown>)[name] as T;
    };
    const policy: MonitorPolicy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [XAUM]: 100n }, routerPendingRaw: { [XAUM]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        twapGuard: { band: { warnBps: 100, criticalBps: 300 }, venues: {}, autoMinUsd: TWAP_AUTO_MIN_USD },
        liquidity: { async measure() { return 50n; }, async dollars() { return usd(5_000); }, async spot() { return E18; }, async alternatives(q) { return candidates[q.toLowerCase()] ?? []; } }, ...over };
    const monitor = new P9Monitor(module, policy);
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string; count: number }>('SELECT state,severity,payload,count FROM alerts WHERE key=?', key);
    const payload = (key: string) => JSON.parse(alert(key)!.payload) as Record<string, unknown>;
    const venueAlert = (q: Address) => alert(`${TWAP_GUARD_VENUE_ALERT}:${q}`);
    const missing = (q: Address) => alert(`p9:twap-guard-missing:${q}`);
    const deviation = (q: Address) => alert(`p9:twap-deviation:${q}`);
    const guard = (q: Address) => getRuntime<Record<string, unknown>>(store, `p9:twap-guard:${q}`)!;
    /** One route check, then one guard pass, as the runner orders them. */
    const check = async (q: Address, block: bigint, now: number) => { await monitor.prices(q, block, now); await monitor.twapGuard(q, block, now); };
    return { store, ps, reader, planner, module, policy, monitor, routes, candidates, twap, route, alert, payload, venueAlert, missing, deviation, guard, check };
}
function mkLog(abi: AbiEvent, args: Record<string, unknown>, address: Address, block: bigint, index = 0n): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
        data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])),
        transactionHash: toHex(0x2200000000n + block, { size: 32 }), blockNumber: toHex(block), logIndex: toHex(index) };
}
const logsBy = (logs: MonitorLog[]) => async <T>(_m: string, params?: unknown[]) => { const q = params![0] as { address: string; fromBlock: string; toBlock: string };
    return logs.filter(x => x.address.toLowerCase() === q.address.toLowerCase() && BigInt(x.blockNumber!) >= BigInt(q.fromBlock) && BigInt(x.blockNumber!) <= BigInt(q.toBlock)) as T; };

// ---------------------------------------------------------------- item 1: the guard picks its own venue

test('B14 item 1: twapGuard.autoMinUsd (default 30000, the routeThinUsd bar) is a whole number of dollars, refused out of range; the band stays optional without a pin and required with one', () => {
    assert.equal(TWAP_AUTO_MIN_USD, 30_000);
    assert.equal(parseTwapGuard(undefined).autoMinUsd, 30_000);
    assert.equal(parseTwapGuard({ autoMinUsd: 50_000 }).autoMinUsd, 50_000);
    assert.equal(parseTwapGuard({ band: { warnBps: 200, criticalBps: 500 }, autoMinUsd: 1 }).autoMinUsd, 1);
    for (const bad of [0, -1, 1.5, '30000', 10 ** 12 + 1, null, true])
        assert.throws(() => parseTwapGuard({ autoMinUsd: bad }), /twapGuard autoMinUsd must be a whole number of dollars from 1 to 1000000000000/, String(bad));
    assert.throws(() => parseTwapGuard({ venues: { [XAUM]: { kind: 'v3', pool: a(70) } } }), /band is required/);
    assert.throws(() => parseTwapGuard({ bogus: 1 }), /unknown twapGuard value key/);
    // Through the monitor file: the key is carried to the policy; the runtime refuses the bad value by name.
    const f = fixture();
    const config = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [XAUM]: '100' }, routerPendingRaw: { [XAUM]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [V3_READER]: { mode: 'v3' } }, priceFactories: [] };
    assert.equal(createP9MonitorRuntime(f.module, config).monitor.policy.twapGuard!.autoMinUsd, 30_000);
    assert.equal(createP9MonitorRuntime(f.module, { ...config, twapGuard: { autoMinUsd: 40_000 } }).monitor.policy.twapGuard!.autoMinUsd, 40_000);
    assert.throws(() => createP9MonitorRuntime(f.module, { ...config, twapGuard: { autoMinUsd: 0 } }), /autoMinUsd must be a whole number/);
    f.store.close();
});

test('B14 item 1: the selection rule: eligible above the bar, chosen only in agreement, v3/CL with an oracle before spot-priced v3/CL before v4, deepest within the class, kept while eligible, replaced by a better class or a pool twice as deep', () => {
    const bar = usd(30_000);
    assert.deepEqual([guardClass(cand(a(1), 1)), guardClass(cand(a(1), 1, { priceSource: 'spot' })), guardClass(v4cand(XAUM, 1))], [0, 1, 2]);
    assert.equal(GUARD_SWITCH_FACTOR, 2n);
    const none = chooseGuardVenue(null, [cand(a(1), 29_999)], bar, 100n);
    assert.deepEqual([none.change, none.candidate, none.eligible], ['none', null, 0]);
    assert.match(none.why, /^no candidate above \$30000 \(1 candidate seen\)$/);
    // A disagreeing candidate is never chosen: it would page at once.
    const off = chooseGuardVenue(null, [cand(a(1), 100_000, { deviationBps: 101n })], bar, 100n);
    assert.equal(off.change, 'none');
    assert.match(off.why, /no candidate above \$30000 that agrees with the route's primary within 100 bps \(1 above the bar, closest 101 bps off\)/);
    // The deepest within the best class; a v4 pool loses to a shallower v3 pool with an oracle, a spot-priced v3 pool too.
    const chosen = chooseGuardVenue(null, [v4cand(XAUM, 500_000), cand(a(2), 40_000, { priceSource: 'spot' }), cand(a(1), 35_000), cand(a(3), 60_000)], bar, 100n);
    assert.deepEqual([chosen.change, chosen.candidate?.id, chosen.v4Only, chosen.eligible], ['chosen', a(3), false, 4]);
    assert.match(chosen.why, /the deepest choosable candidate, a v3\/CL pool with a usable oracle: v3 pool 0x0+3 \(TVL \$60000, oracle over the route window, 0 bps from the route\) \(4 candidates, 4 above \$30000\)/);
    // v4 only when it is the only one above the bar, and flagged.
    const v4 = chooseGuardVenue(null, [v4cand(XAUM, 50_000), cand(a(1), 20_000)], bar, 100n);
    assert.deepEqual([v4.change, v4.candidate?.kind, v4.v4Only], ['chosen', 'v4', true]);
    assert.match(v4.why, /a v4 pool: no v3\/CL pool qualified/);
    // Hysteresis: a slightly deeper pool does not replace the current one; twice as deep does; a drained current one is replaced; a better class replaces a v4 choice.
    const current = { id: a(1).toLowerCase() };
    const kept = chooseGuardVenue(current, [cand(a(1), 50_000), cand(a(2), 99_999)], bar, 100n);
    assert.deepEqual([kept.change, kept.candidate?.id], ['kept', a(1)]);
    assert.match(kept.why, /^kept while eligible: v3 pool 0x0+1 \(TVL \$50000/);
    const twice = chooseGuardVenue(current, [cand(a(1), 50_000), cand(a(2), 100_000)], bar, 100n);
    assert.deepEqual([twice.change, twice.candidate?.id], ['switched', a(2)]);
    assert.match(twice.why, /at least 2× as deep as the current choice/);
    const drained = chooseGuardVenue(current, [cand(a(1), 1_000), cand(a(2), 31_000)], bar, 100n);
    assert.deepEqual([drained.change, drained.candidate?.id], ['switched', a(2)]);
    assert.match(drained.why, /the current choice stopped qualifying; the deepest choosable candidate/);
    const gone = chooseGuardVenue(current, [cand(a(1), 1_000)], bar, 100n);
    assert.deepEqual([gone.change, gone.candidate], ['dropped', null]);
    assert.match(gone.why, /^the current choice stopped qualifying and no candidate above \$30000/);
    // The current choice is kept while eligible even when it now disagrees (that is what the guard alerts on), unless a better class qualifies.
    const disagreeing = chooseGuardVenue(current, [cand(a(1), 50_000, { deviationBps: 400n }), cand(a(2), 60_000)], bar, 100n);
    assert.deepEqual([disagreeing.change, disagreeing.candidate?.id], ['kept', a(1)]);
    const v4Current = { id: v4PoolId(V4_KEY(XAUM)).toLowerCase() };
    const better = chooseGuardVenue(v4Current, [v4cand(XAUM, 500_000), cand(a(1), 31_000)], bar, 100n);
    assert.deepEqual([better.change, better.candidate?.id], ['switched', a(1)]);
    assert.match(better.why, /a better class qualified/);
    assert.throws(() => chooseGuardVenue(null, [], 0n, 100n), /invalid selection bounds/);
    // The venue the guard reads, rebuilt from the choice (v4: the hookless key, checked against the pool id).
    const v4Choice = { ...v4cand(XAUM, 1), usd: '1', deviationBps: '0', v4Only: true, why: '', chosenAt: 0, chosenBlock: '0' };
    assert.deepEqual(autoVenueOf(XAUM, v4Choice), { kind: 'v4', manager: MANAGER, key: V4_KEY(XAUM), poolId: v4PoolId(V4_KEY(XAUM)) });
    assert.throws(() => autoVenueOf(XAUM, { ...v4Choice, tier: 3000 }), /does not match its pool id/);
    assert.throws(() => autoVenueOf(XAUM, { ...v4Choice, tickSpacing: undefined }), /lacks its key/);
    assert.deepEqual(autoVenueOf(XAUM, { ...cand(a(7), 1), usd: '1', deviationBps: '0', v4Only: false, why: '', chosenAt: 0, chosenBlock: '0' }), { kind: 'v3', pool: a(7) });
});

test('B14 item 1: the three deploy-time one-pool quotes each get a choice at their route check with nothing configured; the guard compares against it; one event per change; /status shows each', async () => {
    const f = fixture();
    for (const q of [XAUM, ARGUS, GBPA]) f.route(q, [pool({ pool: a(0x61) })]);
    f.candidates[XAUM] = [cand(a(0x71), 120_000), cand(a(0x72), 80_000)];
    f.candidates[ARGUS] = [v4cand(ARGUS, 2_000_000), cand(a(0x73), 45_000)];
    f.candidates[GBPA] = [cand(a(0x74), 31_000, { kind: 'cl', priceSource: 'spot' }), cand(a(0x75), 200_000, { deviationBps: 250n })];
    for (const q of [XAUM, ARGUS, GBPA]) await f.check(q, 100n, 1000);
    // XAUM: the deepest v3 pool; ARGUS: the v3 pool over the far deeper v4 pool; GBPA: the spot-priced CL pool over the disagreeing deeper one.
    assert.deepEqual([XAUM, ARGUS, GBPA].map(q => [f.monitor.autoGuard(q)!.choice!.pool, f.monitor.autoGuard(q)!.choice!.usd, f.monitor.autoGuard(q)!.choice!.v4Only]),
        [[a(0x71), '120000', false], [a(0x73), '45000', false], [a(0x74), '31000', false]]);
    for (const q of [XAUM, ARGUS, GBPA]) {
        assert.equal(f.missing(q), undefined, `${q} is guarded`);
        assert.equal(f.deviation(q), undefined, 'TWAP equals the venue spot');
        const v = f.venueAlert(q)!;
        assert.deepEqual([v.state, v.severity, v.count], ['firing', 'warn', 1], 'one event');
        assert.deepEqual([f.payload(`${TWAP_GUARD_VENUE_ALERT}:${q}`).change, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${q}`).from], ['chosen', null]);
        const g = f.guard(q);
        assert.deepEqual([g.source, g.needsGuard, g.routePools, g.missing, g.deviationBps], ['auto', true, 1, null, '0']);
    }
    assert.deepEqual((f.guard(XAUM).venue as { pool: string }).pool, a(0x71));
    assert.match((f.guard(XAUM).choice as { why: string }).why, /the deepest choosable candidate, a v3\/CL pool with a usable oracle/);
    assert.equal((f.guard(XAUM).choice as { chosenBlock: string }).chosenBlock, '100');
    // The guard then runs every pass against the chosen venue: a TWAP 2 % off is a warning, 4 % critical, resolved inside the band.
    f.twap[XAUM] = E18 * 102n / 100n;
    await f.monitor.twapGuard(XAUM, 101n, 1001);
    assert.deepEqual([f.deviation(XAUM)?.state, f.deviation(XAUM)?.severity, f.payload(`p9:twap-deviation:${XAUM}`).source, (f.payload(`p9:twap-deviation:${XAUM}`).venue as { pool: string }).pool], ['firing', 'warn', 'auto', a(0x71)]);
    assert.equal((f.payload(`p9:twap-deviation:${XAUM}`).chosen as { usd: string }).usd, '120000');
    f.twap[XAUM] = E18 * 104n / 100n;
    await f.monitor.twapGuard(XAUM, 102n, 1002);
    assert.equal(f.deviation(XAUM)?.severity, 'critical');
    f.twap[XAUM] = E18;
    await f.monitor.twapGuard(XAUM, 103n, 1003);
    assert.equal(f.deviation(XAUM)?.state, 'resolved');
    assert.equal(f.guard(XAUM).deviationBps, '0');
    // /status lists every quote's guard, by key range.
    const rows = (status(f.store, [], 2000) as unknown as { twapGuard: { quote: string; source: string }[] }).twapGuard;
    assert.deepEqual(rows.map(r => [r.quote, r.source]), [[XAUM, 'auto'], [ARGUS, 'auto'], [GBPA, 'auto']]);
    f.store.close();
});

test('B14 item 1: a quote admitted after deploy (WETH, the quotes stream) is covered at its first route check with nothing configured', async () => {
    const f = fixture();
    const admitted = event('QuoteRegistry', 'QuoteAdmitted');
    const admit = (q: Address, block: bigint, isUsd = false) => mkLog(admitted, { quote: q, kind: 0, isUsd, decimals: 6, symbolHash: H, minCrankRaw: 1n, flags: 0 }, a(15), block, 0n);
    const logs = [admit(USDC, 10n, true), admit(XAUM, 11n)];
    f.reader.rpc.request = logsBy(logs);
    f.route(XAUM, [pool()]); f.route(WETH, [pool({ pool: a(0x62) })]);
    f.candidates[XAUM] = [cand(a(0x71), 100_000)];
    f.candidates[WETH] = [cand(a(0x76), 70_000)];
    const runner = new P9MonitorRunner(f.monitor);
    await assert.rejects(runner.pass(100n, 1000), /empty P9 population/);
    assert.equal(f.monitor.autoGuard(XAUM)!.choice!.pool, a(0x71));
    assert.equal(f.monitor.autoGuard(WETH), undefined, 'not admitted yet');
    // The Safe admits WETH later (contracts runbook §6.4): the next due route check chooses its venue; nothing was configured.
    logs.push(admit(WETH, 150n));
    await assert.rejects(runner.pass(700n, 2000), /empty P9 population/);
    assert.deepEqual([f.monitor.autoGuard(WETH)!.choice!.pool, f.monitor.autoGuard(WETH)!.choice!.chosenBlock], [a(0x76), '700']);
    assert.equal(f.missing(WETH), undefined);
    assert.deepEqual([f.payload(`${TWAP_GUARD_VENUE_ALERT}:${WETH}`).change, f.guard(WETH).source], ['chosen', 'auto']);
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9:monitor-error:%' AND state='firing'")!.n, 0, 'no step failed');
    f.store.close();
});

test('B14 item 1: no qualifying candidate keeps p9:twap-guard-missing with the reason; a disagreeing candidate is not chosen; the v4 backfill behind is named rather than read as none', async () => {
    const f = fixture({ v4Managers: [MANAGER] });
    f.route(XAUM, [pool()]);
    // No route check yet: missing says so.
    await f.monitor.twapGuard(XAUM, 99n, 999);
    assert.equal(f.missing(XAUM)?.state, 'firing');
    assert.match(String(f.payload(`p9:twap-guard-missing:${XAUM}`).reason), /no route check of this quote yet/);
    // Nothing above the bar, and the v4 backfill has not caught up: the reason names it first.
    f.candidates[XAUM] = [cand(a(0x71), 29_000)];
    await f.check(XAUM, 100n, 1000);
    assert.equal(f.missing(XAUM)?.state, 'firing');
    let reason = String(f.payload(`p9:twap-guard-missing:${XAUM}`).reason);
    assert.match(reason, new RegExp(`^the v4 backfill is not caught up \\(manager ${MANAGER} at block none of 100\\): the hookless v4 pools are only partly known yet; no candidate above \\$30000 \\(1 candidate seen\\)$`));
    assert.deepEqual([f.payload(`p9:twap-guard-missing:${XAUM}`).candidates, f.payload(`p9:twap-guard-missing:${XAUM}`).eligible, f.payload(`p9:twap-guard-missing:${XAUM}`).autoMinUsd], [1, 0, 30_000]);
    assert.equal(f.venueAlert(XAUM), undefined, 'no choice, no change event');
    assert.deepEqual([f.guard(XAUM).source, f.guard(XAUM).missing], [null, reason]);
    // Caught up: the plain reason. A deep but disagreeing candidate is still not chosen.
    f.store.db.run('INSERT INTO p9_monitor_cursors(stream,block,hash) VALUES(?,?,?)', v4PoolsStream(MANAGER), 200, H);
    f.candidates[XAUM] = [cand(a(0x71), 29_000), cand(a(0x72), 500_000, { deviationBps: 101n })];
    await f.check(XAUM, 200n, 2000);
    reason = String(f.payload(`p9:twap-guard-missing:${XAUM}`).reason);
    assert.equal(reason, 'no candidate above $30000 that agrees with the route\'s primary within 100 bps (1 above the bar, closest 101 bps off)');
    assert.equal(f.missing(XAUM)?.state, 'firing');
    // It agrees now: chosen, the missing alert resolves.
    f.candidates[XAUM] = [cand(a(0x71), 29_000), cand(a(0x72), 500_000, { deviationBps: 100n })];
    await f.check(XAUM, 300n, 3000);
    assert.deepEqual([f.missing(XAUM)?.state, f.monitor.autoGuard(XAUM)!.choice!.pool, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).change], ['resolved', a(0x72), 'chosen']);
    f.store.close();
});

test('B14 item 1: hysteresis through route checks: no switch for a slightly deeper pool, a switch at twice the depth, a switch when the current one drains, a drop when nothing qualifies; each change one event', async () => {
    const f = fixture();
    f.route(XAUM, [pool()]);
    const A = a(0x71), B = a(0x72), changes: string[] = [];
    const record = () => { const p = f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`); changes.push(`${p.change}:${(p.to as { pool?: string } | null)?.pool ?? '-'}`); };
    f.candidates[XAUM] = [cand(A, 50_000)];
    await f.check(XAUM, 100n, 1000); record();
    f.candidates[XAUM] = [cand(A, 50_000), cand(B, 99_000)];
    await f.check(XAUM, 700n, 2000);
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice!.pool, f.monitor.autoGuard(XAUM)!.choice!.chosenBlock, f.venueAlert(XAUM)!.count], [A, '100', 1], 'kept: no event');
    assert.match(f.monitor.autoGuard(XAUM)!.reason, /^kept while eligible/);
    f.candidates[XAUM] = [cand(A, 50_000), cand(B, 100_000)];
    await f.check(XAUM, 1300n, 3000); record();
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice!.pool, f.monitor.autoGuard(XAUM)!.choice!.chosenBlock], [B, '1300']);
    assert.equal((f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).from as { pool: string }).pool, A);
    f.candidates[XAUM] = [cand(A, 50_000), cand(B, 2_000)];
    await f.check(XAUM, 1900n, 4000); record();
    assert.equal(f.monitor.autoGuard(XAUM)!.choice!.pool, A);
    f.candidates[XAUM] = [cand(A, 2_000), cand(B, 2_000)];
    await f.check(XAUM, 2500n, 5000); record();
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice, f.missing(XAUM)?.state, f.deviation(XAUM)], [null, 'firing', undefined]);
    assert.match(f.monitor.autoGuard(XAUM)!.reason, /^the current choice stopped qualifying and no candidate above \$30000/);
    assert.deepEqual(changes, [`chosen:${A}`, `switched:${B}`, `switched:${A}`, 'dropped:-']);
    assert.equal(f.venueAlert(XAUM)!.count, 4);
    assert.match(String(f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).note), /unguarded until a candidate qualifies again/);
    f.store.close();
});

test('B14 item 1: a manual pin (twapGuard.venues) wins over the automatic choice, as today', async () => {
    const PIN = a(0x79);
    const f = fixture({ twapGuard: { band: { warnBps: 100, criticalBps: 300 }, venues: { [XAUM]: { kind: 'v3', pool: PIN } }, autoMinUsd: 30_000 } });
    f.route(XAUM, [pool()]); f.route(ARGUS, [pool()]);
    f.candidates[XAUM] = [cand(a(0x71), 500_000)]; f.candidates[ARGUS] = [cand(a(0x73), 500_000)];
    // The pinned quote makes no automatic choice; its guard reads the pin. The other quote chooses as usual.
    await f.check(XAUM, 100n, 1000); await f.check(ARGUS, 100n, 1000);
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice, f.monitor.autoGuard(ARGUS)!.choice!.pool], [null, a(0x73)]);
    assert.match(f.monitor.autoGuard(XAUM)!.reason, /^pinned: twapGuard.venues names this quote/);
    assert.deepEqual([f.guard(XAUM).source, (f.guard(XAUM).venue as { pool: string }).pool, f.guard(XAUM).choice, f.guard(ARGUS).source], ['manual', PIN, null, 'auto']);
    assert.equal(f.venueAlert(XAUM), undefined, 'a pin with no prior automatic choice announces nothing');
    f.twap[XAUM] = E18 * 102n / 100n;
    await f.monitor.twapGuard(XAUM, 101n, 1001);
    assert.deepEqual([f.deviation(XAUM)?.state, f.payload(`p9:twap-deviation:${XAUM}`).source, (f.payload(`p9:twap-deviation:${XAUM}`).venue as { pool: string }).pool], ['firing', 'manual', PIN]);
    // A pin added over an existing automatic choice (a restart with the new monitor file): the choice is dropped, announced as pinned.
    const pinned = new P9Monitor(f.module, { ...f.policy, twapGuard: { ...f.policy.twapGuard!, venues: { [XAUM]: { kind: 'v3', pool: PIN }, [ARGUS]: { kind: 'v3', pool: PIN } } } });
    await pinned.prices(ARGUS, 700n, 2000);
    assert.deepEqual([pinned.autoGuard(ARGUS)!.choice, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).change], [null, 'pinned']);
    f.store.close();
});

test('B14 item 1: a route that grows to two pools needs no guard (the choice is dropped, both alerts resolve, at once between route checks); back to one pool it is chosen again', async () => {
    const f = fixture();
    f.route(XAUM, [pool()]);
    f.candidates[XAUM] = [cand(a(0x71), 100_000)];
    await f.check(XAUM, 100n, 1000);
    f.twap[XAUM] = E18 * 102n / 100n;
    await f.monitor.twapGuard(XAUM, 101n, 1001);
    assert.equal(f.deviation(XAUM)?.state, 'firing');
    // The Safe adds a second TWAP pool (band 25): the next guard pass drops the choice without waiting for the route check.
    f.route(XAUM, [pool(), pool({ pool: a(0x63) })], 25);
    await f.monitor.twapGuard(XAUM, 102n, 1002);
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).change, f.deviation(XAUM)?.state, f.missing(XAUM)], [null, 'dropped', 'resolved', undefined]);
    assert.match(f.monitor.autoGuard(XAUM)!.reason, /^the route has 2 price pools: the registry cross-checks them/);
    assert.deepEqual([f.guard(XAUM).needsGuard, f.guard(XAUM).source, f.guard(XAUM).routePools, f.guard(XAUM).maxDeviationBps], [false, null, 2, 25]);
    // The route check agrees and stays quiet (no second event); the candidates are still scored for p9:route-thin and p9:deeper-pool.
    await f.check(XAUM, 700n, 2000);
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice, f.venueAlert(XAUM)!.count], [null, 2], 'chosen at 100, dropped at 102, nothing since');
    // Back to one pool (a pool removed): chosen again at the route check.
    f.route(XAUM, [pool()]);
    await f.check(XAUM, 1300n, 3000);
    assert.deepEqual([f.monitor.autoGuard(XAUM)!.choice!.pool, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${XAUM}`).change, f.venueAlert(XAUM)!.count, f.missing(XAUM)], [a(0x71), 'chosen', 3, undefined]);
    f.store.close();
});

test('B14 item 1: a v4-only choice is flagged (AF-193), read through the PoolManager, and replaced as soon as a v3/CL pool qualifies', async () => {
    const f = fixture();
    f.route(ARGUS, [pool()]);
    f.candidates[ARGUS] = [v4cand(ARGUS, 150_000), cand(a(0x73), 20_000)];
    await f.check(ARGUS, 100n, 1000);
    const choice = f.monitor.autoGuard(ARGUS)!.choice!;
    assert.deepEqual([choice.kind, choice.poolId, choice.tickSpacing, choice.v4Only, choice.measure], ['v4', v4PoolId(V4_KEY(ARGUS)), 10, true, 'depth']);
    assert.match(choice.why, /a v4 pool: no v3\/CL pool qualified/);
    assert.deepEqual([f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).v4Only, (f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).to as { kind: string }).kind], [true, 'v4']);
    assert.match(String(f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).note), /can overstate a narrow position \(AF-193\)/);
    assert.deepEqual(f.guard(ARGUS).venue, { kind: 'v4', manager: MANAGER, poolId: v4PoolId(V4_KEY(ARGUS)) });
    assert.equal(f.missing(ARGUS), undefined);
    f.twap[ARGUS] = E18 * 102n / 100n;
    await f.monitor.twapGuard(ARGUS, 101n, 1001);
    assert.deepEqual([f.deviation(ARGUS)?.state, (f.payload(`p9:twap-deviation:${ARGUS}`).chosen as { v4Only: boolean }).v4Only], ['firing', true]);
    f.candidates[ARGUS] = [v4cand(ARGUS, 150_000), cand(a(0x73), 31_000)];
    await f.check(ARGUS, 700n, 2000);
    assert.deepEqual([f.monitor.autoGuard(ARGUS)!.choice!.pool, f.monitor.autoGuard(ARGUS)!.choice!.v4Only, f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).change], [a(0x73), false, 'switched']);
    assert.match(String(f.payload(`${TWAP_GUARD_VENUE_ALERT}:${ARGUS}`).why), /a better class qualified/);
    f.store.close();
});

test('B14 item 1: the choice survives a restart (the store), and with no band it is made and shown while the guard reports missing with reason "no band"', async () => {
    const f = fixture();
    f.route(XAUM, [pool()]);
    f.candidates[XAUM] = [cand(a(0x71), 100_000)];
    await f.check(XAUM, 100n, 1000);
    // A new monitor over the same store, before any route check: the guard compares against the persisted choice.
    const restarted = new P9Monitor(f.module, f.policy);
    f.twap[XAUM] = E18 * 102n / 100n;
    await restarted.twapGuard(XAUM, 101n, 1001);
    assert.deepEqual([f.deviation(XAUM)?.state, (f.payload(`p9:twap-deviation:${XAUM}`).venue as { pool: string }).pool, f.missing(XAUM)], ['firing', a(0x71), undefined]);
    assert.equal(restarted.autoGuard(XAUM)!.choice!.chosenAt, 1000, 'the original choice time');
    // No band (a monitor file before the deploy measurements): the choice is still made and shown; nothing is compared.
    const unbanded = new P9Monitor(f.module, { ...f.policy, twapGuard: { venues: {}, autoMinUsd: 30_000 } });
    f.candidates[ARGUS] = [cand(a(0x73), 100_000)];
    f.route(ARGUS, [pool()]);
    await unbanded.prices(ARGUS, 100n, 2000); await unbanded.twapGuard(ARGUS, 100n, 2000);
    assert.equal(unbanded.autoGuard(ARGUS)!.choice!.pool, a(0x73));
    assert.deepEqual([f.missing(ARGUS)?.state, f.deviation(ARGUS)], ['firing', undefined]);
    assert.match(String(f.payload(`p9:twap-guard-missing:${ARGUS}`).reason), /^no band: twapGuard.band is a deploy-day measurement with no default \(AF-29\)/);
    assert.deepEqual([f.guard(ARGUS).source, (f.guard(ARGUS).venue as { pool: string }).pool, f.guard(ARGUS).band], ['auto', a(0x73), null]);
    assert.match(String(f.guard(ARGUS).missing), /^no band/);
    // The choice was made against the 100 bps agreement floor (no band to take warnBps from).
    f.candidates[GBPA] = [cand(a(0x74), 100_000, { deviationBps: 101n })];
    f.route(GBPA, [pool()]);
    await unbanded.prices(GBPA, 100n, 3000);
    assert.equal(unbanded.autoGuard(GBPA)!.choice, null);
    assert.match(unbanded.autoGuard(GBPA)!.reason, /within 100 bps/);
    f.store.close();
});

test('B14 item 1: handoff-check --post-deploy refuses by name (TwapGuardBandError) when Portal 9 is on and the monitor file sets no twapGuard.band; the full and --pre-deploy modes do not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b14-band-'));
    try {
        const operations = join(dir, 'operations.json'), modules = join(dir, 'modules'), monitor = join(dir, 'p9-monitor.json');
        writeFileSync(join(dir, 'api-token'), 'a'.repeat(32));
        writeFileSync(join(dir, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
        writeFileSync(join(dir, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: 'https://api.telegram.org/bot1:SECRET/sendMessage', chatId: '-100123' }));
        const policy = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [a(5)]: '100' }, routerPendingRaw: { [a(5)]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10',
            readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [{ factory: a(80), kind: 'v3', tiers: [3000] }] };
        writeFileSync(monitor, JSON.stringify(policy));
        writeFileSync(operations, JSON.stringify({ apiTokenFile: join(dir, 'api-token'), port: 8787, wallets: [{ address: a(0x300), role: 'crank', gasFloorWei: '0' }], sendControlFile: join(dir, 'send.json'), webhookFile: join(dir, 'webhook.json'), p9MonitorFile: monitor }));
        mkdirSync(modules);
        writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
        writeFileSync(join(modules, 'p9.yaml'), `mode: MONITOR\nsend: false\nparams:\n${['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry'].map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join('')}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`);
        writeFileSync(join(modules, 'p8.yaml'), `mode: OFF\nsend: false\nparams:\n  portal: "${a(0x200)}"\n  fromBlock: 1\n`);
        const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
        assert.equal(checkHandoff(env).send, false, 'the full mode (the band cannot exist before the deploy measurements)');
        assert.throws(() => checkHandoff(env, 'post-deploy'), (e: Error) => e.name === 'TwapGuardBandError'
            && e.message === 'Portal 9 is on (p9.yaml mode MONITOR) and p9MonitorFile sets no twapGuard.band: every one-pool quote (EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted) has its second venue chosen automatically but nothing is compared until the band is set from the deploy measurements (AF-29, no default); set twapGuard.band.warnBps and band.criticalBps');
        // The band set: accepted. A band with no pin is a valid monitor file (AF-29's refusal is for a pin without a band).
        writeFileSync(monitor, JSON.stringify({ ...policy, twapGuard: { band: { warnBps: 200, criticalBps: 500 } } }));
        assert.equal(checkHandoff(env, 'post-deploy').mode, 'post-deploy');
        writeFileSync(monitor, JSON.stringify({ ...policy, twapGuard: { band: { warnBps: 200, criticalBps: 500 }, autoMinUsd: 0 } }));
        assert.throws(() => checkHandoff(env, 'post-deploy'), /p9-monitor: twapGuard autoMinUsd must be a whole number of dollars/, 'the monitor file itself is refused first');
        // P9 off: nothing to guard yet; --pre-deploy against a host with no p9.yaml is as before.
        rmSync(join(modules, 'p9.yaml'));
        assert.equal(checkHandoff(env, 'pre-deploy').mode, 'pre-deploy');
        // The CLI prints the name.
        const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/handoff-check.ts', import.meta.url)), '--post-deploy'], { env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', ...env }, encoding: 'utf8' });
        writeFileSync(join(modules, 'p9.yaml'), `mode: MONITOR\nsend: false\nparams:\n${['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry'].map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join('')}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`);
        writeFileSync(monitor, JSON.stringify(policy));
        const refused = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/handoff-check.ts', import.meta.url)), '--post-deploy'], { env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', ...env }, encoding: 'utf8' });
        assert.equal(r.status, 1, 'p9 off: --post-deploy fails the D-1 conditions as before');
        assert.equal(refused.status, 1);
        assert.match(refused.stderr, /^handoff check failed: TwapGuardBandError: Portal 9 is on \(p9.yaml mode MONITOR\) and p9MonitorFile sets no twapGuard\.band: .*; inspect host config locally\n$/);
        assert.ok(!refused.stderr.includes(dir) && !refused.stderr.includes('SECRET'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B14 item 1: the monitor-file example pins nothing and keeps the band; the alert catalogue and EXAMPLES name the new key and alert', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const example = JSON.parse(readFileSync(join(root, 'deploy', 'p9-monitor.json.example'), 'utf8')) as { twapGuard: unknown };
    assert.deepEqual(parseTwapGuard(example.twapGuard), { band: { warnBps: 200, criticalBps: 500 }, venues: {}, autoMinUsd: 30_000 });
    const handoff = readFileSync(join(root, 'HANDOFF.md'), 'utf8'), examples = readFileSync(join(root, 'deploy', 'EXAMPLES.md'), 'utf8');
    assert.match(handoff, /\| `p9:twap-guard-venue:<quote>` \| warn, event \|/);
    assert.match(handoff, /\| `p9:twap-guard-missing:<quote>` \| warn \| .*Run B14 item 1/);
    assert.match(examples, /`twapGuard\.autoMinUsd`/);
    assert.match(examples, /`twapGuard\.venues`.*(pin|pins)/);
});

// ---------------------------------------------------------------- item 2: census-only Portal 8 holders

test('B14 item 2: holderFile p8 is true (census and pushes), false or "census" (census only); anything else is refused by name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b14-holders-'));
    try {
        const file = (p8: unknown) => { const f = join(dir, 'holders.json'); writeFileSync(f, JSON.stringify({ p6p7FromBlock: {}, p9: true, ...(p8 === undefined ? {} : { p8 }), intervalMs: 1000, scanSpan: 1000 })); return f; };
        assert.deepEqual([holderPolicy(file('census')).p8, holderPolicy(file('census')).p8Push], [true, false]);
        assert.deepEqual([holderPolicy(file(true)).p8, holderPolicy(file(true)).p8Push], [true, true]);
        assert.deepEqual([holderPolicy(file(false)).p8, holderPolicy(file(false)).p8Push], [false, false]);
        assert.deepEqual([holderPolicy(file(undefined)).p8, holderPolicy(file(undefined)).p8Push], [false, false]);
        assert.equal(HOLDER_P8_VALUES, 'true, false or "census"');
        for (const bad of ['Census', 'push', 'true', 1, null, {}]) assert.throws(() => holderPolicy(file(bad)), /^Error: invalid holder p8 flag: holderFile p8 must be true, false or "census"$/, JSON.stringify(bad));
        // A policy of census mode alone (no P6/P7 start, no P9) is a configured module.
        writeFileSync(join(dir, 'holders.json'), JSON.stringify({ p6p7FromBlock: {}, p9: false, p8: 'census', intervalMs: 1000, scanSpan: 1000 }));
        assert.equal(holderPolicy(join(dir, 'holders.json')).p8, true);
        // The shipped example is census mode.
        const example = holderPolicy(join(fileURLToPath(new URL('..', import.meta.url)), 'deploy', 'holders.json.example'));
        assert.deepEqual([example.p8, example.p8Push], [true, false]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('B14 item 2: the holder module gate: census mode with holders, p8 and p9 all true never opens p8 (and says why); p8: true opens it; P9 holder pushes are unaffected', () => {
    const allOn = { allowed: () => true, closedReason: () => null };
    const census = { p9: true, p8Push: false }, push = { p9: true, p8Push: true };
    assert.deepEqual([holderModuleGate(allOn, census, () => true, 'p8'), holderModuleGate(allOn, census, () => true, 'p9'), holderModuleGate(allOn, census, () => true, 'holders')], [false, true, true]);
    assert.deepEqual([holderModuleGate(allOn, push, () => true, 'p8'), holderModuleGate(allOn, push, () => false, 'p8'), holderModuleGate(allOn, push, () => true, 'p9')], [true, false, true]);
    assert.equal(holderModuleGate({ allowed: m => m !== 'p8' }, push, () => true, 'p8'), false, 'send.json p8 false');
    assert.equal(holderModuleGate({ allowed: m => m !== 'holders' }, push, () => true, 'p8'), false, 'send.json holders false');
    assert.equal(holderModuleGate(allOn, { p9: false, p8Push: true }, () => true, 'p9'), false);
    assert.equal(holderGateReason(allOn, true, () => true, 'p8', true), HOLDER_P8_CENSUS_REASON);
    assert.match(holderGateReason(allOn, true, () => false, 'p8', false), /P8 live gate is closed/);
    assert.match(holderGateReason(allOn, true, () => undefined, 'p8'), /policy\.p8 is false/, 'the old four-argument call is unchanged');
});

test('B14 item 2: the holder P8 tick in census mode runs the census and records it (mode census) and never plans or submits a push, whatever send.json says; in push mode it plans and submits; the rotation and the underfunded deferral as before', async () => {
    const store = Store.open(':memory:');
    try {
        const launch = (i: number) => ({ token: a(0x10000 + i), creator: a(2), hook: a(3), escrow: a(4), locker: a(5), positionId: String(i), tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: USDC, payout: USDC, quoteDecimals: 6, poolId: H, burn: a(7), liquidity: a(8), lock: a(9) } as P8Launch);
        const launches = [launch(0), launch(1)], censusCalls: unknown[] = [], plans: string[] = [], submits: string[] = [];
        const census = { head: 100, span: 10_000, maxEmitters: 100, budget: 8, requests: 1, pages: 1, launches: 2, caughtUp: 2, behind: 0, lagBlocks: 120, atHead: 2, blocksPerTick: 2, minCursor: 100, behindBlocks: 0, reset: [], estimatedTicksLeft: 0 };
        const action = (token: string): Action => ({ module: 'p8', kind: 'claimDividendsFor', to: a(4), data: '0x', targets: [`p8:${token}`], proof: [] });
        const p8 = { db: { launches: () => launches }, reader: { async censusHolders(ls: readonly P8Launch[], head: number, o: unknown) { censusCalls.push([ls.length, head, o]); return census; } },
            async plan(l: P8Launch) { plans.push(l.token); return { actions: [action(l.token)] }; } };
        let refuse: SubmitResult | null = null;
        const lane = { wallet: a(0x300), halted: undefined, hasPending: () => false, async submit(x: Action) { submits.push(x.targets[0]!); return refuse ?? { status: 'submitted', actionId: 'a', id: 1, hash: '0x', nonce: 0, send: 'sent' } as unknown as SubmitResult; } };
        const rpc = { async blockNumber() { return 100; }, logsRangeMax: () => 10_000 }, deferred = new Map<string, number>();
        let index = 0, now = 1000;
        const tick = (mode: 'census' | 'push', gate = true) => holderP8Tick({ p8, store, rpc, policy: { intervalMs: 1000, scanSpan: 1000 }, mode, gate: () => gate, lanes: [lane], deferred, nextIndex: () => index++, now: () => now });
        // Census mode, every switch open: the census runs, nothing is planned.
        let r = await tick('census');
        assert.deepEqual([r.census?.caughtUp, r.planned, r.submitted, plans, submits], [2, null, null, [], []]);
        assert.deepEqual(censusCalls, [[2, 100, { span: 10_000, budget: 8, blocksPerTick: 2 }]], 'the widest span the endpoints take, the 8-window budget (run B16b item 2: two blocks a 1 s tick)');
        assert.deepEqual(getRuntime<{ mode: string; caughtUp: number; intervalMs: number; at: number }>(store, 'holders:p8'), { ...census, mode: 'census', intervalMs: 1000, at: 1000 });
        assert.equal((status(store, [], 2000) as unknown as { p8Holders: { mode: string } }).p8Holders.mode, 'census');
        await tick('census'); await tick('census');
        assert.deepEqual([plans, submits, index], [[], [], 0], 'the rotation does not move either');
        // Push mode with the gate open: one launch's plan in rotation, submitted; the gate closed: census only.
        r = await tick('push');
        assert.deepEqual([r.planned, r.submitted?.status, plans, submits], [launches[0]!.token, 'submitted', [launches[0]!.token], [`p8:${launches[0]!.token}`]]);
        assert.equal(getRuntime<{ mode: string }>(store, 'holders:p8')!.mode, 'push');
        r = await tick('push', false);
        assert.deepEqual([r.planned, plans.length], [null, 1]);
        r = await tick('push');
        assert.equal(r.planned, launches[1]!.token, 'the rotation');
        // Underfunded: the wallet is deferred 30 s and nothing more is tried on it.
        refuse = { status: 'refused', reason: 'underfunded', detail: 'x' } as SubmitResult;
        r = await tick('push');
        assert.deepEqual([r.submitted?.status, deferred.get(lane.wallet)], ['refused', now + 30000]);
        r = await tick('push');
        assert.deepEqual([r.planned, r.census?.launches], [null, 2], 'deferred: the census still ran, no lane for the plan');
        // No launch yet: nothing at all.
        launches.length = 0;
        assert.deepEqual(await tick('push'), { census: null, planned: null, submitted: null });
    } finally { store.close(); }
});

test('B14 item 2: the holder process starts the P8 runtime for census mode with p8.yaml present (any mode), requires the module enabled only for pushes, and routes the gate and its reason through census mode', () => {
    const holder = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'processes', 'holder.ts'), 'utf8');
    assert.match(holder, /if \(policy\.p8 && !cfg\.modules\.p8\) throw Error\("holder P8 requires p8\.yaml \(params\.portal and params\.fromBlock; mode OFF is enough for the census\)"\);/);
    assert.match(holder, /if \(policy\.p8Push && cfg\.modules\.p8!\.mode === "OFF"\) throw Error\("holder P8 requires enabled p8 module"\);/);
    assert.match(holder, /const p8Mode = policy\.p8Push \? "push" : "census";/);
    assert.match(holder, /const moduleGate = \(module: string\) => holderModuleGate\(control, policy, \(\) => !!p8 && p8LiveGate\(p8\.config\), module\);/);
    assert.match(holder, /holderGateReason\(control, policy\.p9, \(\) => p8 \? p8LiveGate\(p8\.config\) : undefined, module, !!p8 && !policy\.p8Push\)/);
    assert.doesNotMatch(holder, /p8\.plan\(/, 'the process plans nothing itself: the tick does, in push mode only');
});

test('B14 item 2: handoff-check validates holderFile through holderPolicy (HolderPolicyError by name, no path); census mode is accepted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b14-holderfile-'));
    try {
        const operations = join(dir, 'operations.json'), modules = join(dir, 'modules'), monitor = join(dir, 'p9-monitor.json'), holders = join(dir, 'holders.json');
        writeFileSync(join(dir, 'api-token'), 'a'.repeat(32));
        writeFileSync(join(dir, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
        writeFileSync(join(dir, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: 'https://api.telegram.org/bot1:SECRET/sendMessage', chatId: '-100123' }));
        writeFileSync(monitor, JSON.stringify({ identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [a(5)]: '100' }, routerPendingRaw: { [a(5)]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10',
            readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [{ factory: a(80), kind: 'v3', tiers: [3000] }], twapGuard: { band: { warnBps: 200, criticalBps: 500 } } }));
        writeFileSync(operations, JSON.stringify({ apiTokenFile: join(dir, 'api-token'), port: 8787, wallets: [{ address: a(0x300), role: 'crank', gasFloorWei: '0' }], sendControlFile: join(dir, 'send.json'), webhookFile: join(dir, 'webhook.json'), p9MonitorFile: monitor, holderFile: holders }));
        mkdirSync(modules);
        writeFileSync(join(modules, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
        writeFileSync(join(modules, 'p9.yaml'), `mode: MONITOR\nsend: false\nparams:\n${['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry'].map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join('')}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`);
        writeFileSync(join(modules, 'p8.yaml'), `mode: OFF\nsend: false\nparams:\n  portal: "${a(0x200)}"\n  fromBlock: 1\n`);
        const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
        const policy = (p8: unknown) => writeFileSync(holders, JSON.stringify({ p6p7FromBlock: {}, p9: false, p8, intervalMs: 1000, scanSpan: 1000 }));
        policy('census');
        assert.equal(checkHandoff(env).send, false);
        assert.equal(checkHandoff(env, 'post-deploy').mode, 'post-deploy');
        policy(true);
        assert.equal(checkHandoff(env).send, false);
        policy('push');
        assert.throws(() => checkHandoff(env), (e: Error) => e.name === 'HolderPolicyError' && e.message === 'operations.json holderFile: invalid holder p8 flag: holderFile p8 must be true, false or "census"');
        writeFileSync(holders, '{');
        assert.throws(() => checkHandoff(env), (e: Error) => e.name === 'HolderPolicyError' && e.message === 'operations.json holderFile: not valid JSON');
        writeFileSync(holders, JSON.stringify({ p6p7FromBlock: {}, p9: false, intervalMs: 1000, scanSpan: 1000 }));
        assert.throws(() => checkHandoff(env, 'post-deploy'), /HolderPolicyError: operations.json holderFile: no holder modules configured/);
        policy('push');
        const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/handoff-check.ts', import.meta.url))], { env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', ...env }, encoding: 'utf8' });
        assert.equal(r.status, 1);
        assert.match(r.stderr, /^handoff check failed: HolderPolicyError: operations.json holderFile: invalid holder p8 flag: holderFile p8 must be true, false or "census"; inspect host config locally\n$/);
        assert.ok(!r.stderr.includes(dir));
        // The docs name the mode.
        const root = fileURLToPath(new URL('..', import.meta.url));
        assert.match(readFileSync(join(root, 'deploy', 'EXAMPLES.md'), 'utf8'), /`"census"` \(the example's value\)/);
        assert.match(readFileSync(join(root, 'docs', 'CUTOVER_RUNBOOK.md'), 'utf8'), /`holderFile` `p8: "census"`/);
        assert.match(readFileSync(join(root, 'HANDOFF.md'), 'utf8'), /Run B14 item 2 \(2026-10-26\):\*\* until then `holderFile` carries `p8: "census"`/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- item 3: AF-238, the external dead-man monitor is required before sending (docs; one reminder line)

test('B14 item 3 (AF-238): handoff-check prints one reminder line on stderr after the full and --post-deploy success line (never with --pre-deploy), and the docs say the monitor is required before KEEPER_SEND=1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-b14-h23-'));
    try {
        const operations = join(dir, 'operations.json'), modules = join(dir, 'modules'), monitor = join(dir, 'p9-monitor.json'), pre = join(dir, 'modules-pre-deploy');
        writeFileSync(join(dir, 'api-token'), 'a'.repeat(32));
        writeFileSync(join(dir, 'send.json'), JSON.stringify({ send: false, modules: { p6p7: false, p9: false, ops: false } }));
        writeFileSync(join(dir, 'webhook.json'), JSON.stringify({ kind: 'telegram', url: 'https://api.telegram.org/bot1:SECRET/sendMessage', chatId: '-100123' }));
        writeFileSync(monitor, JSON.stringify({ identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [a(5)]: '100' }, routerPendingRaw: { [a(5)]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10',
            readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [{ factory: a(80), kind: 'v3', tiers: [3000] }], twapGuard: { band: { warnBps: 200, criticalBps: 500 } } }));
        writeFileSync(operations, JSON.stringify({ apiTokenFile: join(dir, 'api-token'), port: 8787, wallets: [{ address: a(0x300), role: 'crank', gasFloorWei: '0' }], sendControlFile: join(dir, 'send.json'), webhookFile: join(dir, 'webhook.json'), p9MonitorFile: monitor }));
        mkdirSync(modules); mkdirSync(pre);
        for (const d of [modules, pre]) {
            writeFileSync(join(d, 'p6p7.yaml'), 'mode: MONITOR\nsend: false\nparams: {}\n');
            writeFileSync(join(d, 'p8.yaml'), `mode: OFF\nsend: false\nparams:\n  portal: "${a(0x200)}"\n  fromBlock: 1\n`);
        }
        writeFileSync(join(modules, 'p9.yaml'), `mode: MONITOR\nsend: false\nparams:\n${['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry'].map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join('')}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`);
        const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, KEEPER_CHAIN_ID: '5042', KEEPER_DB_PATH: join(dir, 'state.sqlite'), KEEPER_SEND: '0', KEEPER_RPC_URLS: 'https://rpc.mainnet.arc.io', KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
        const cli = (args: string[], over: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/handoff-check.ts', import.meta.url)), ...args], { env: { NODE_NO_WARNINGS: '1', ...env, ...over }, encoding: 'utf8' });
        const line = `${H23_REMINDER}\n`;
        assert.match(H23_REMINDER, /^reminder \(AF-238; not checked here\): the external dead-man monitor \(HANDOFF step 4, H23\) .* is required before KEEPER_SEND=1; handoff-check cannot see it$/);
        const full = cli([]);
        assert.deepEqual([full.status, full.stdout, full.stderr], [0, '{"chainId":5042,"endpoints":1,"modules":["p6p7","p9"],"wallets":{"crank":1,"holder":0,"hub":0},"send":false}\n', line], 'the success line is unchanged on stdout; the reminder is on stderr');
        const post = cli(['--post-deploy']);
        assert.deepEqual([post.status, post.stderr], [0, line]);
        assert.match(post.stdout, /^\{"chainId":5042,.*"mode":"post-deploy","d1":\{"webhook":"ok","p9-module-on":"ok","p9-deployment":"ok","p9-monitor":"ok","p8-source":"ok"\}\}\n$/);
        const preDeploy = cli(['--pre-deploy'], { KEEPER_MODULES_DIR: pre });
        assert.deepEqual([preDeploy.status, preDeploy.stderr], [0, ''], 'before the deploy the step is not due yet: no reminder');
        const refused = cli([], { KEEPER_SEND: '1' });
        assert.equal(refused.status, 1);
        assert.doesNotMatch(refused.stderr, /reminder/, 'a refusal carries no reminder');
        // The docs: HANDOFF step 3.5's list, step 4, §D H23; the runbook §0 and §B step 3; the Potato draft.
        const root = fileURLToPath(new URL('..', import.meta.url)), read = (p: string) => readFileSync(join(root, p), 'utf8');
        const handoff = read('HANDOFF.md');
        assert.match(handoff, /REQUIRED before `KEEPER_SEND=1` \(AF-238, M 2026-10-26; run B14\)\.\*\* The api process's alert watchdog \(run B13\)/);
        assert.match(handoff, /\*\*Run B14 item 3, AF-238 \(M, 2026-10-26\): this monitor is REQUIRED before `KEEPER_SEND=1`\*\*/);
        assert.match(handoff, /~~Only the crank delivers alerts, so a dead or crash-looping crank cannot report itself\.~~/);
        assert.match(handoff, /\| H23 \| external: `GET \/healthz` with the `apiTokenFile` bearer \| open \(step 4\); \*\*required before `KEEPER_SEND=1` \(AF-238, M 2026-10-26; run B14\)\*\* \|/);
        assert.match(read('docs/CUTOVER_RUNBOOK.md'), /required before `KEEPER_SEND=1`: AF-238, M 2026-10-26,\n   run B14/);
        assert.match(read('docs/CUTOVER_RUNBOOK.md'), /3\. \*\*Switch the GK's sending on\*\* exactly as HANDOFF step 3\.5: \*\*the external dead-man monitor \(HANDOFF step 4, H23\)/);
        assert.match(read('docs/POTATO_HOST_HANDOFF_DRAFT.md'), /## Before any live sending\n\n- \*\*Run the external dead-man monitor \(HANDOFF step 4, H23\) before `KEEPER_SEND=1`: required \(AF-238, M 2026-10-26;\n  run B14\)\.\*\*/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
