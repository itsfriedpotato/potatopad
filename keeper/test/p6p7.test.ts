import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { decodeFunctionData, encodeFunctionResult, encodeAbiParameters, parseAbiParameters } from "viem";
import type { Address, Hex } from "viem";
import { MulticallReader, AGGREGATE3 } from "../src/core/rpc/multicall.ts";
import { Store } from "../src/core/store/index.ts";
import { LaunchRegistry } from "../src/core/registry/index.ts";
import type { Launch } from "../src/core/registry/index.ts";
import { PORTALS, ZERO, discoverRange } from "../src/modules/p6p7/discover.ts";
import { buckets, summarize, usd, QUOTES } from "../src/modules/p6p7/buckets.ts";
import type { RawState } from "../src/modules/p6p7/buckets.ts";
import { readStates } from "../src/modules/p6p7/read.ts";
import { Census } from "../src/modules/p6p7/census.ts";
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const launch: Launch = { token: a(99), quote: a(20), portal: PORTALS[0]!, creator: a(3), locker: a(4), splitter: a(5), tracker: ZERO, payout: ZERO, hook: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex };
const raw: RawState = { launch, collect0: 5n, collect1: 50n, balanceQuote: 120n, accountedQuote: 100n, balanceToken: 99n, accountedToken: 2n, creatorQuote: 3n, creatorToken: 4n, holderReserve: 10n, principalQuote: 1000n, failures: [] };
const word = (n: bigint) => encodeAbiParameters(parseAbiParameters('uint256'), [n]);
function fake(handler: (data: Hex, target: Address) => {
    success: boolean;
    returnData: Hex;
}) {
    const requests: {
        method: string;
        params: unknown[];
    }[] = [];
    const rpc = { async request(method: string, params: unknown[]) {
            requests.push({ method, params });
            const p = params[0] as {
                data: Hex;
            };
            const d = decodeFunctionData({ abi: AGGREGATE3, data: p.data });
            return encodeFunctionResult({ abi: AGGREGATE3, functionName: 'aggregate3', result: d.args[0].map(c => { assert.equal(c.allowFailure, true); return handler(c.callData, c.target); }) });
        } };
    return { reader: new MulticallReader(rpc, a(1)), requests };
}
test('five buckets: balance minus accounted, quote leg flip, principal excluded, no events input', () => {
    assert.deepEqual(buckets(raw), { collectable: 5n, unallocated: 20n, creatorCredit: 3n, holderReserve: 10n, parkedPrincipal: 1000n });
    assert.equal(buckets({ ...raw, launch: { ...launch, token: a(2) } }).collectable, 50n);
    assert.equal(buckets({ ...raw, accountedQuote: 121n }).unallocated, 0n);
    assert.equal(buckets({ ...raw, balanceQuote: null }).unallocated, null);
    const s = { ...raw, launch: { ...launch, quote: '0x3600000000000000000000000000000000000000' as Address, payout: '0x3600000000000000000000000000000000000000' as Address } };
    const sum = summarize([s], { [s.launch.quote]: 1 });
    assert.ok(Math.abs(sum.backlogUSD - 73 / 1e6) < 1e-12);
    assert.equal(sum.tokenSideLaunches, 1);
});
test('cirBTC 8 decimals, all seven quotes metadata; unknown/missing valuation stays unknown', () => {
    assert.equal(Object.keys(QUOTES).length, 7);
    const btc = '0x171a4217b86a807a64eb94757db6849fb4bdbaa0';
    assert.equal(usd(100000000n, btc, { [btc]: 81084 }), 81084);
    assert.equal(usd(1n, a(1), {}), null);
    assert.equal(usd(null, btc, { [btc]: 1 }), null);
});
test('aggregate3 heavy cap 40; pinned block, explicit from, allowFailure and read only', async () => {
    const { reader, requests } = fake(() => ({ success: true, returnData: word(1n) }));
    const r = await reader.read(Array.from({ length: 81 }, () => ({ target: a(1), data: '0xe5225381' as Hex })), 100, true);
    assert.equal(r.length, 81);
    assert.equal(requests.length, 3);
    for (const req of requests) {
        assert.equal(req.method, 'eth_call');
        assert.equal(req.params[1], '0x64');
        assert.equal((req.params[0] as {
            from: string;
        }).from, a(1));
    }
    await assert.rejects(reader.read([], Number.NaN), /pinned/);
});
test('partial/empty aggregate is retried and cannot become zero work', async () => {
    let calls = 0;
    const reader = new MulticallReader({ async request() { calls++; return encodeFunctionResult({ abi: AGGREGATE3, functionName: 'aggregate3', result: [] }); } }, a(1));
    await assert.rejects(reader.read([{ target: a(1), data: '0x' }], 100), /partial/);
    assert.equal(calls, 3);
});
test('failed balance/accounted/collect is unknown, retried; true zero tracker is distinct', async () => {
    const { reader, requests } = fake(data => ({ success: data === '0x66c179ce', returnData: data === '0x66c179ce' ? word(50n) : '0x' }));
    const [s] = await readStates(reader, [launch], 100);
    assert.equal(s!.holderReserve, 0n);
    assert.equal(s!.balanceQuote, null);
    assert.equal(buckets(s!).unallocated, null);
    assert.equal(s!.collect0, null);
    assert.ok(s!.failures.includes('collect'));
    assert.ok(requests.length > 2);
});
test('registry commits pages atomically, refuses changed immutable data, restart needs zero RPC', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-reg-'));
    try {
        const file = join(dir, 'k.sqlite');
        let store = Store.open(file), reg = new LaunchRegistry(store);
        reg.savePage([launch], launch.portal, 1, 100);
        assert.equal(reg.cursor(launch.portal), 1);
        assert.throws(() => reg.savePage([{ ...launch, creator: a(9) }], launch.portal, 2, 101), /immutable/);
        assert.equal(reg.cursor(launch.portal), 1);
        store.close();
        store = Store.open(file);
        reg = new LaunchRegistry(store);
        const census = new Census(store, new MulticallReader({ async request() { throw new Error('restart must not read'); } }, a(1)));
        assert.deepEqual(census.restored(), [launch]);
        store.close();
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('short discovery page never advances a cursor', async () => {
    const { reader } = fake(() => ({ success: true, returnData: encodeAbiParameters(parseAbiParameters('address[]'), [[a(1)]]) }));
    const s = Store.open(':memory:'), r = new LaunchRegistry(s);
    try {
        await assert.rejects(discoverRange(reader, r, PORTALS[0]!, 0, 2, 100), /partial/);
        assert.equal(r.cursor(PORTALS[0]!), 0);
        assert.equal(r.list().length, 0);
    }
    finally {
        s.close();
    }
});
test('persisted cadence: no work under90s, daily/head gap retained, registry gap alerts after5min', async () => {
    const { reader } = fake(() => ({ success: true, returnData: word(1n) }));
    const s = Store.open(':memory:');
    const c = new Census(s, reader);
    s.db.run("UPDATE registry_schedule SET tail_at=1000,full_at=1000 WHERE module='p6p7'");
    assert.equal(await c.tick(100, 90999), null);
    c.markHeadGap();
    assert.equal(s.db.get<{
        head_gap: number;
    }>("SELECT head_gap FROM registry_schedule")!.head_gap, 1);
    await c.checkGap(100, 1000);
    await c.checkGap(100, 301001);
    assert.equal(s.db.get<{
        count: number;
    }>("SELECT count FROM alerts WHERE key='registry-gap:p6p7'")!.count, 1);
    s.close();
});
test('recorded 3323 real launches replay every read offline at the exact pin', async () => {
    const f = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/census-2026-10-06.json.gz', import.meta.url))).toString());
    const transcript = f.transcript.filter((r: {
        method: string;
    }) => r.method === 'eth_call');
    let cursor = 0;
    const reader = new MulticallReader({ async request(method, params) { assert.equal(method, 'eth_call'); const r = transcript[cursor++]; assert.ok(r, 'unexpected replay request'); assert.deepEqual(params, r.params); return r.result; } }, a(1));
    const store = Store.open(':memory:'), registry = new LaunchRegistry(store);
    const launches: Launch[] = [];
    // tokenCount is the first multicall in the recording.
    await reader.read(PORTALS.map(target => ({ target, data: '0x9f181b5e' })), f.block);
    for (const r of f.ranges)
        launches.push(...await discoverRange(reader, registry, r.portal, r.from, r.to, f.block));
    assert.equal(launches.length, 3323);
    assert.equal(f.counts[0], 323);
    assert.equal(f.counts[1], 179063);
    const states = await readStates(reader, launches, f.block);
    assert.deepEqual(JSON.parse(JSON.stringify(states, (_k, v) => typeof v === 'bigint' ? v.toString() : v)), f.states);
    assert.deepEqual(summarize(states, f.prices), f.summary);
    assert.equal(cursor, transcript.length);
    assert.equal(registry.cursor(PORTALS[0]!), 323);
    assert.equal(registry.cursor(PORTALS[1]!), 0, 'tail sample never certifies unseen prefix');
    store.close();
});
test('archived swarm JSONL rounded bucket golden values agree within $1', () => {
    const f = JSON.parse(readFileSync(new URL('./fixtures/swarm-census-golden.json', import.meta.url), 'utf8'));
    const prices: Record<string, number> = { USDC: 1, ARGUS: f.ARGUS_USD, ARCASH: .000279, EURC: 1.1604, cirBTC: 81084, WETH: 2603.51, XAUM: 3450 };
    assert.ok(f.rows.length > 0);
    for (const r of f.rows)
        for (const k of ['unallocated', 'collectable', 'creatorCredit']) {
            const value = Object.entries(r[k + 'By'] as Record<string, number>).reduce((sum, [sym, amount]) => { const [asset, meta] = Object.entries(QUOTES).find(([, q]) => q.symbol === sym)!; return sum + usd(BigInt(Math.round(amount * 10 ** meta.decimals)), asset as Address, { [asset]: prices[sym]! })!; }, 0);
            assert.ok(Math.abs(value - r[k + 'USD']) < 1, `${r.t} ${k} ${value} vs ${r[k + 'USD']}`);
        }
});
test('independent public endpoint verified every recorded bucket with a $1 margin', () => {
    const f = JSON.parse(readFileSync(new URL('../docs/census-independent-2026-10-06.json', import.meta.url), 'utf8'));
    assert.equal(f.launches, 3323);
    assert.equal(f.requests, 251);
    assert.equal(f.withinOneDollar, true);
    for (const difference of Object.values(f.differences) as number[])
        assert.equal(difference, 0);
});
test('failed full census leaves a persisted reconciliation request, tail is independently callable', async () => {
    const { reader } = fake(() => ({ success: false, returnData: '0x' }));
    const store = Store.open(':memory:');
    const census = new Census(store, reader);
    store.db.run("UPDATE registry_schedule SET tail_at=1000,full_at=1000 WHERE module='p6p7'");
    census.markHeadGap();
    await assert.rejects(census.fullCensus(100, 2000), /unreadable/);
    assert.equal(store.db.get<{
        head_gap: number;
    }>("SELECT head_gap FROM registry_schedule")!.head_gap, 1);
    assert.equal(await census.tick(100, 2001), null);
    store.close();
});
test('H22a: a repeated page under new indices or a same-count replacement quarantines, never silently re-registers', () => {
    const store = Store.open(':memory:');
    const registry = new LaunchRegistry(store);
    registry.savePage([launch], launch.portal, 1, 100, 1, [{index: 0, token: launch.token}]);
    // The same token at a new index: its recorded position is quarantined, not trusted twice.
    registry.savePage([], launch.portal, 1, 100, 2, [{index: 1, token: launch.token}]);
    assert.equal(registry.isQuarantined(launch.token), true);
    assert.equal(registry.cursor(launch.portal), 1);
    assert.equal(registry.list().length, 0);
    const replacement = {...launch, token: a(100)};
    registry.savePage([replacement], launch.portal, 1, 101, 3, [{index: 0, token: replacement.token}]);
    assert.deepEqual(registry.list().map(l => l.token), [replacement.token]);
    assert.ok(registry.get(launch.token), 'the quarantined launch is kept');
    assert.equal(store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'registry-quarantine:%' AND severity='critical'")!.n, 1);
    store.close();
});
