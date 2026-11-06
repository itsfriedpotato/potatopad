import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { encodeAbiParameters, encodeEventTopics, toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9FactoryFollower, FACTORY_EVENTS, scanP9Factories } from '../src/modules/p9/factories.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import type { P9Monitor } from '../src/modules/p9/monitor.ts';
import { EndpointFailure } from '../src/core/rpc/errors.ts';
import { alertText } from '../src/core/alerts/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex;
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H,
    positionId: 1n, tickStart: 0, tickBond: 1, tokenIsToken0: true };
console.log('O6 population: 4 official factory interfaces opened (V2,V3,CL,Algebra); 0 configured deployed P9 factories queried. SQLite/log tests are synthetic mechanisms.');
function fixture(kind: keyof typeof FACTORY_EVENTS) {
    const db = Store.open(':memory:'), store = new P9Store(db);
    store.savePage(a(9), 0n, 1n, [launch], 10n, H);
    const requests: unknown[][] = [];
    let page: Log[] = [];
    const reader = new P9Reader({ async request<T>(_method: string, params?: unknown[]) {
        requests.push(params!);
        return page as T;
    } });
    reader.call = async <T>() => [true, ({ v2: 0, v3: 1, cl: 2, algebra: 3 })[kind]] as T;
    const planner = new P9Planner(reader, store, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13),
        lineControl: a(14), quoteRegistry: a(15) }, [a(20)], { floorRaw: { [a(5)]: 1n }, rateBlocks: 10n,
        bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('not used'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: '0x1' });
    const config = [{ address: a(30), kind, fromBlock: 10n }];
    const follower = new P9FactoryFollower(module, config);
    function event(token0 = launch.token, token1 = a(88)): Log {
        const abi = FACTORY_EVENTS[kind];
        const args = { token0, token1, pair: a(50), count: 1n, fee: 3000, tickSpacing: 60, pool: a(50) };
        return { address: a(30), blockNumber: '0xa', topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
            data: encodeAbiParameters(abi.inputs.filter(i => !('indexed' in i && i.indexed)), abi.inputs.filter(i => !('indexed' in i && i.indexed)).map(i => (args as Record<string, unknown>)[i.name])) };
    }
    return { db, store, reader, module, follower, requests, config, event, setPage: (logs: Log[]) => { page = logs; } };
}
test('factory event ABI hashes and topics remain pinned to opened official interfaces', () => {
    const pins = JSON.parse(readFileSync(new URL('../abi/p9/FACTORY_SOURCES.json', import.meta.url), 'utf8'));
    for (const [kind, abi] of Object.entries(FACTORY_EVENTS)) {
        assert.equal(pins.events[kind].sha256, createHash('sha256').update(JSON.stringify(abi)).digest('hex'));
        assert.equal(pins.events[kind].topic0, toEventSelector(abi));
    }
});
test('All four factory schemas queue once, scan both token orderings, and survive follower restart', async () => {
    for (const kind of ['v2', 'v3', 'cl', 'algebra'] as const) {
        const f = fixture(kind);
        f.setPage([f.event(a(88), launch.token)]);
        assert.deepEqual(await f.follower.tick(10n), { scans: 1, queued: 1 });
        assert.equal(f.requests.length, 2);
        assert.equal((f.requests[1]![0] as { topics: unknown[] }).topics[1], null);
        assert.deepEqual(f.follower.candidates(launch.token).map(row => ({ ...row })), [{ token: launch.token, pool: a(50), factory: a(30) }]);
        const restarted = new P9FactoryFollower(f.module, f.config);
        assert.equal(restarted.candidates(launch.token).length, 1);
        assert.deepEqual(await restarted.tick(10n), { scans: 0, queued: 0 });
        f.db.close();
    }
});
test('factory kind and foreign/removed logs refuse without advancing; H22 reorg rebuilds candidates from the configured start', async () => {
    const f = fixture('v2');
    f.reader.call = async <T>() => [true, 1] as T;
    await assert.rejects(f.follower.tick(10n), /not approved/);
    f.reader.call = async <T>() => [true, 0] as T;
    for (const bad of [{ ...f.event(), removed: true }, { ...f.event(), address: a(99) }, f.event(a(87), a(88))]) {
        f.setPage([bad]);
        await assert.rejects(f.follower.tick(10n));
        assert.equal(f.follower.candidates(launch.token).length, 0);
        assert.equal(f.db.db.get<{ n: number }>("SELECT count(*) n FROM p9_anchors WHERE name LIKE 'factory:%'")!.n, 0);
    }
    f.setPage([f.event()]);
    await f.follower.tick(10n);
    assert.equal(f.follower.candidates(launch.token).length, 1);
    await assert.rejects(f.follower.tick(9n), /regressed/, 'a lagging head is not a reorg');
    // H22: the anchor left the canonical chain and the orphaned pool is gone from the canonical logs.
    f.module.header = async () => ({ hash: ('0x' + '22'.repeat(32)) as Hex, timestamp: '0x1' });
    f.setPage([]);
    await f.follower.tick(11n);
    assert.equal(f.follower.candidates(launch.token).length, 0, 'orphaned candidate dropped');
    assert.equal(f.db.db.get<{ block: number }>("SELECT block FROM p9_anchors WHERE name LIKE 'factory:%'")!.block, 11);
    assert.equal(f.db.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9-reorg:factory:%' AND state='firing'")!.n, 1);
    f.db.close();
});
test('newly discovered launches start independent factory history, not the older launch cursor', async () => {
    const f = fixture('v3');
    await f.follower.tick(12n, 1n);
    const next = { ...launch, token: a(60), poolId: ('0x' + '33'.repeat(32)) as Hex };
    f.store.savePage(a(9), 1n, 2n, [next], 12n, H);
    f.requests.length = 0;
    await f.follower.tick(12n, 1n);
    const starts = f.requests.map(r => (r[0] as { fromBlock: string }).fromBlock);
    assert.deepEqual(starts, ['0xb', '0xb', '0xa', '0xa']);
    f.db.close();
});

test('factory candidate and cursor commit atomically when checkpoint write fails', async () => {
    const f = fixture('v2');
    f.setPage([f.event()]);
    f.db.db.exec("CREATE TRIGGER reject_factory_anchor BEFORE INSERT ON p9_anchors WHEN NEW.name LIKE 'factory:%' BEGIN SELECT RAISE(ABORT, 'injected checkpoint failure'); END");
    await assert.rejects(f.follower.tick(10n), /injected checkpoint/);
    assert.equal(f.follower.candidates(launch.token).length, 0);
    f.db.db.exec('DROP TRIGGER reject_factory_anchor');
    await f.follower.tick(10n);
    assert.equal(f.follower.candidates(launch.token).length, 1);
    f.db.close();
});
test('H22: factory recovery is rate limited before deleting; one refused pair does not stall the others; alerts settle', async () => {
    const f = fixture('v2');
    const second = { ...launch, token: a(61), poolId: ('0x' + '44'.repeat(32)) as Hex };
    f.store.savePage(a(9), 1n, 2n, [second], 10n, H);
    const forFirst = (params?: unknown[]) => (params![0] as { topics: (string | null)[] }).topics
        .some(t => t !== null && t.toLowerCase().endsWith(launch.token.slice(2).toLowerCase()));
    let firstLogs: Log[] = [];
    f.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => (forFirst(params) ? firstLogs : []) as T;
    f.setPage = (logs: Log[]) => { firstLogs = logs; };
    f.setPage([f.event()]);
    await f.follower.tick(10n);
    const key = (t: Address) => `p9-reorg:factory:${a(30)}:${t}`.toLowerCase();
    // Three admitted recoveries for both pairs; pages differ per token so a(1) keeps its candidate.
    for (const [i, h] of ['22', '33', '44'].entries()) {
        f.module.header = async () => ({ hash: ('0x' + h.repeat(32)) as Hex, timestamp: '0x1' });
        f.setPage(i === 2 ? [f.event()] : []);
        await f.follower.tick(BigInt(11 + i));
    }
    assert.equal(f.db.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=?", key(launch.token))!.severity, 'warn');
    // The 4th recovery in the window refuses for both pairs, keeps the candidate, raises a critical alert,
    // and the follower still reports the failure after trying every pair.
    f.module.header = async () => ({ hash: ('0x' + '55'.repeat(32)) as Hex, timestamp: '0x1' });
    await assert.rejects(f.follower.tick(14n), /2 pair\(s\).*rate limit/);
    assert.equal(f.follower.candidates(launch.token).length, 1, 'refused recovery deleted nothing');
    assert.equal(f.db.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9-reorg-loop:factory:%' AND state='firing' AND severity='critical'")!.n, 2);
    // Pair isolation: a malformed log for one token does not stop the other token's scan.
    const g = fixture('v2');
    g.store.savePage(a(9), 1n, 2n, [second], 10n, H);
    g.reader.rpc.request = async <T>(_m: string, params?: unknown[]) => {
        return (forFirst(params) ? [{ ...g.event(), removed: true }] : []) as T;
    };
    await assert.rejects(g.follower.tick(10n), /1 pair\(s\)/);
    assert.equal(g.db.db.get<{ n: number }>(`SELECT count(*) n FROM p9_anchors WHERE name LIKE 'factory:%${second.token.slice(2)}'`)!.n, 1, 'healthy pair advanced');
    // A delivered recovery alert resolves on the next successful scan of that pair.
    const h = fixture('v2');
    h.setPage([]);
    await h.follower.tick(10n);
    h.module.header = async () => ({ hash: ('0x' + '22'.repeat(32)) as Hex, timestamp: '0x1' });
    await h.follower.tick(11n);
    h.db.db.run("UPDATE alerts SET sent_at=last_at+1 WHERE key=?", key(launch.token));
    await h.follower.tick(12n);
    assert.equal(h.db.db.get<{ state: string }>("SELECT state FROM alerts WHERE key=?", key(launch.token))!.state, 'resolved');
    // A later recovery re-raises the same key; the old sent_at predates it, so it stays firing until delivered.
    // That delivery happened in the past; the new raise below stamps last_at = now, after it.
    h.db.db.run("UPDATE alerts SET last_at=last_at-10, sent_at=last_at-9 WHERE key=?", key(launch.token));
    h.module.header = async () => ({ hash: ('0x' + '33'.repeat(32)) as Hex, timestamp: '0x1' });
    await h.follower.tick(13n);
    assert.equal(h.db.db.get<{ state: string }>("SELECT state FROM alerts WHERE key=?", key(launch.token))!.state, 'firing', 'second recovery not resolved before delivery');
    h.db.db.run("UPDATE alerts SET sent_at=last_at+1 WHERE key=?", key(launch.token));
    await h.follower.tick(14n);
    assert.equal(h.db.db.get<{ state: string }>("SELECT state FROM alerts WHERE key=?", key(launch.token))!.state, 'resolved');
    f.db.close(); g.db.close(); h.db.close();
});

/** Two configured v2 factories, a(30) and a(31); `approval` answers dexFactories per factory. */
function twoFactories(approval: (factory: string) => readonly [boolean, number]) {
    const f = fixture('v2');
    f.reader.call = async <T>(...[, , , args]: Parameters<P9Reader['call']>) => approval(String(args![0]).toLowerCase()) as T;
    const config = [{ address: a(30), kind: 'v2' as const, fromBlock: 10n }, { address: a(31), kind: 'v2' as const, fromBlock: 10n }];
    const follower = new P9FactoryFollower(f.module, config);
    const raise = (factory: Address, prefix: string, delivered: boolean, at: number) => f.db.db.run(
        "INSERT INTO alerts(key,severity,state,first_at,last_at,count,payload,sent_at) VALUES(?,?,'firing',?,?,1,'{}',?)",
        `${prefix}:factory:${factory}:${launch.token}`.toLowerCase(), prefix === 'p9-reorg' ? 'warn' : 'critical', at, at, delivered ? at + 1 : null);
    const state = (factory: Address, prefix: string) => f.db.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `${prefix}:factory:${factory}:${launch.token}`.toLowerCase())!.state;
    return { ...f, follower, raise, state };
}
test('round-4 Low 1+4: a de-approved factory fails alone, the next factory still scans, and retired factories\' reorg alerts settle', async () => {
    const now = Date.now();
    const f = twoFactories(factory => factory === a(30) ? [false, 0] : [true, 0]);
    f.setPage([]);
    f.raise(a(30), 'p9-reorg', true, now - 1000);          // de-approved, delivered: settles
    f.raise(a(30), 'p9-reorg-loop', false, now - 1000);    // de-approved, undelivered and fresh: stays until visible 15 min
    f.raise(a(32), 'p9-reorg', false, now - 900_001);      // no longer configured, visible > 15 min: settles
    f.raise(a(31), 'p9-reorg-loop', false, now - 1000);    // approved and configured: untouched by this rule
    await assert.rejects(f.follower.tick(10n, 1000n, now), /1 pair\(s\).*not approved/);
    assert.equal(f.db.db.get<{ n: number }>("SELECT count(*) n FROM p9_anchors WHERE name LIKE ?", `factory:${a(31)}:%`)!.n, 1, 'the factory after the de-approved one scanned');
    assert.deepEqual([f.state(a(30), 'p9-reorg'), f.state(a(30), 'p9-reorg-loop'), f.state(a(32), 'p9-reorg'), f.state(a(31), 'p9-reorg-loop')],
        ['resolved', 'firing', 'resolved', 'firing']);
    await assert.rejects(f.follower.tick(11n, 1000n, now + 900_000), /not approved/);
    assert.equal(f.state(a(30), 'p9-reorg-loop'), 'resolved');
});
test('round-4 Low 2: an RPC failure on one factory\'s approval read fails only that factory and settles nothing', async () => {
    const now = Date.now();
    const f = twoFactories(factory => { if (factory === a(30)) throw new EndpointFailure('timeout', 'paid', 'request timed out'); return [true, 0]; });
    f.setPage([]);
    f.raise(a(30), 'p9-reorg', true, now - 1000);
    await assert.rejects(f.follower.tick(10n, 1000n, now), /1 pair\(s\): .*approval read failed/);
    assert.equal(f.db.db.get<{ n: number }>("SELECT count(*) n FROM p9_anchors WHERE name LIKE ?", `factory:${a(31)}:%`)!.n, 1);
    assert.equal(f.state(a(30), 'p9-reorg'), 'firing', 'approval unknown: not treated as retired');
});
test('round-4 Low 3+4: the crank\'s p9-factory-scan alert carries sanitised text, raises on failure and resolves on the next clean pass', async () => {
    const db = Store.open(':memory:');
    const body = '<html><script>token=SECRET</script>\u0007' + 'x'.repeat(5000);
    let fail: Error | undefined = new AggregateError([Error('x')], `factory scan failed for 1 pair(s): ${a(30)}: ${new EndpointFailure('http-4xx', 'paid', `HTTP 403: ${body}`).message}`);
    const factories = { async tick() { if (fail) throw fail; return { scans: 1, queued: 0 }; } };
    assert.equal(await scanP9Factories(db, nullLogger, factories, 10n, 1000), undefined);
    const row = db.db.get<{ severity: string; state: string; payload: string }>("SELECT severity,state,payload FROM alerts WHERE key='p9-factory-scan'")!;
    assert.deepEqual([row.severity, row.state], ['warn', 'firing']);
    const text = JSON.parse(row.payload).error as string;
    assert.match(text, /HTTP 403: \[remote body withheld\]$/);
    assert.ok(!/SECRET|<|script/.test(text) && text.length <= 240, text);
    fail = undefined;
    assert.deepEqual(await scanP9Factories(db, nullLogger, factories, 11n, 2000), { scans: 1, queued: 0 });
    assert.equal(db.db.get<{ state: string }>("SELECT state FROM alerts WHERE key='p9-factory-scan'")!.state, 'resolved');
    // P9 monitor alerts use the same text; any remote text that is not an HTTP body is still capped and stripped.
    const monitor = { store: db, log: nullLogger, condition() {}, async identity() { throw new EndpointFailure('http-4xx', 'paid', `HTTP 400: ${body}`); } } as unknown as P9Monitor;
    await assert.rejects(new P9MonitorRunner(monitor).identity(10n, 3000));
    assert.equal(JSON.parse(db.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key='p9:identity-monitor-error'")!.payload).error,
        'EndpointFailure: http-4xx from paid: HTTP 400: [remote body withheld]');
    const long = alertText(Error(`execution reverted: "${'\u0000'.repeat(3)}<b>${'y'.repeat(400)}`));
    assert.ok(long.length === 240 && long.endsWith('…') && !/[<>"\u0000]/.test(long));
    db.close();
});
