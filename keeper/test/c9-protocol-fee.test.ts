/**
 * Keeper follow-up Part C (C9, M 2026-10-12: disclose + monitor): any Uniswap v4 `ProtocolFeeUpdated` on a Portal 9 or
 * Portal 8 pool the keeper knows raises a CRITICAL alert through the keeper's alerting; other pools are ignored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, keccak256, parseAbi, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, PROTOCOL_FEE_UPDATED, PROTOCOL_FEE_CONTROLLER_UPDATED, PROTOCOL_FEE_STREAM, FEE_CHECKED, FEE_UNKNOWN, FEE_UNKNOWN_CAP, FEE_UNKNOWN_MAX_AGE_BLOCKS, knownPools, slot0Slot, splitProtocolFee } from '../src/modules/p9/monitor.ts';
import { c9P8Source, stateC9Watch } from '../src/modules/p9/c9.ts';
import { getRuntime } from '../src/core/api/observations.ts';
import { status } from '../src/core/api/status.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';
import type { MonitorLog } from '../src/modules/p9/monitor.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const id = (n: number) => ('0x' + n.toString(16).padStart(64, '0')) as Hex;
const H = ('0x' + '11'.repeat(32)) as Hex, H2 = ('0x' + '33'.repeat(32)) as Hex;
const MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951' as Address;
const P9_POOL = id(0x99), P8_POOL = id(0x88), Q_POOL = id(0x77), OTHER_POOL = id(0x66);
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: P9_POOL, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };

function feeLog(pool: Hex, protocolFee: number, block: bigint, index: number, address: Address = MANAGER): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [PROTOCOL_FEE_UPDATED], eventName: 'ProtocolFeeUpdated', args: { id: pool } }) as Hex[],
        data: encodeAbiParameters([{ type: 'uint24' }], [protocolFee]), transactionHash: ('0x' + '22'.repeat(32)) as Hex, blockNumber: toHex(block), logIndex: toHex(index) };
}
const byslot: Record<string, string> = {};
for (let n = 0; n < 0x100; n++) byslot[slot0Slot(id(n))] = id(n);
const EXTSLOAD = parseAbi(['function extsload(bytes32[] slots) view returns (bytes32[])']);
/** A slot0 word carrying `protocolFee` (bits 184..207) over a non-zero price, tick and lpFee. */
const slot0 = (protocolFee: number) => toHex((1n << 96n) | (5n << 160n) | (BigInt(protocolFee) << 184n) | (3000n << 208n), { size: 32 });
function controllerLog(controller: Address, block: bigint, index: number): MonitorLog {
    return { address: MANAGER, topics: encodeEventTopics({ abi: [PROTOCOL_FEE_CONTROLLER_UPDATED], eventName: 'ProtocolFeeControllerUpdated', args: { protocolFeeController: controller } }) as Hex[],
        data: '0x', transactionHash: ('0x' + '44'.repeat(32)) as Hex, blockNumber: toHex(block), logIndex: toHex(index) };
}
function fixture(logs: MonitorLog[], fees: Record<string, number> = {}) {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    store.tx(db => ps.insertLaunch(db, a(30), 0, launch, 10n));
    store.db.run("INSERT INTO p8_launches(portal,token,record,block) VALUES(?,?,?,?)", a(31), a(40), JSON.stringify({ token: a(40), poolId: P8_POOL }), 5);
    store.db.run("INSERT INTO p9_quarantine(portal,idx,token,cause,block,block_hash,record,detail,quarantined_at) VALUES(?,?,?,?,?,?,?,?,?)",
        a(30), 1, a(41), 'removed', 12, H, JSON.stringify({ token: a(41), poolId: Q_POOL }), '{}', 1);
    const queries: { address: string; topics: unknown[]; fromBlock: string; toBlock: string }[] = [];
    const slotReads: { block: string; pools: string[] }[] = [];
    const reader = new P9Reader({ async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method === 'eth_call') {
            // R2-K-1: the current fee of a newly known pool, read from the PoolManager's slot0 (extsload).
            const [call, block] = params as [{ to: string; data: Hex }, string];
            assert.equal(call.to, MANAGER);
            const slots = decodeFunctionData({ abi: EXTSLOAD, data: call.data }).args[0] as Hex[];
            const pools = slots.map(sl => { assert.ok(byslot[sl], 'a slot0 slot of a test pool'); return byslot[sl]!; });
            slotReads.push({ block, pools });
            return encodeFunctionResult({ abi: EXTSLOAD, functionName: 'extsload', result: pools.map(pool => fees[pool] === undefined ? toHex(0n, { size: 32 }) : slot0(fees[pool]!)) }) as T;
        }
        assert.equal(method, 'eth_getLogs');
        const q = params[0] as { address: string; topics: unknown[]; fromBlock: string; toBlock: string };
        queries.push(q);
        return logs.filter(l => BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock)) as T;
    } });
    reader.call = async <T>(...[c, to, name]: Parameters<P9Reader['call']>) => {
        assert.deepEqual([c, to, name], ['LaneExecutor', a(10), 'poolManager'], 'the PoolManager is the one the executor uses');
        return MANAGER as T;
    };
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    let hash = H;
    module.header = async () => ({ hash, timestamp: toHex(300000n) });
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: {}, routerPendingRaw: {}, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        liquidity: { async measure() { return 5n; }, async dollars() { return 5n * 10n ** 18n; }, async spot() { return 10n ** 18n; }, async alternatives() { return []; } } };
    return { store, queries, slotReads, monitor: new P9Monitor(module, policy), setHash: (h: Hex) => { hash = h; } };
}
const alert = (s: Store, pool: Hex) => s.db.get<{ severity: string; state: string; kind: string; count: number; payload: string }>('SELECT severity,state,kind,count,payload FROM alerts WHERE key=?', `v4-protocol-fee:${pool}`);

test('v4 packs zeroForOne in the low 12 bits and oneForZero in the high 12 bits (pips, 1,000 = 0.1%)', () => {
    assert.deepEqual(splitProtocolFee(1000 | (125 << 12)), { zeroForOnePips: 1000, oneForZeroPips: 125 });
    assert.deepEqual(splitProtocolFee(0), { zeroForOnePips: 0, oneForZeroPips: 0 });
});

test('known pools: recorded and quarantined Portal 9 launches and Portal 8 launches', () => {
    const f = fixture([]);
    const k = knownPools(f.store);
    assert.deepEqual(k.get(P9_POOL), { portal: 'p9', token: a(1) });
    assert.deepEqual(k.get(Q_POOL), { portal: 'p9', token: a(41) });
    assert.deepEqual(k.get(P8_POOL), { portal: 'p8', token: a(40) });
    assert.equal(k.size, 3);
    f.store.close();
});

test('a ProtocolFeeUpdated on a known P9 or P8 pool is a critical alert (a reset to 0 too); an unknown pool is not', async () => {
    const f = fixture([feeLog(P9_POOL, 1000 | (500 << 12), 12n, 0), feeLog(OTHER_POOL, 1000, 12n, 1), feeLog(P8_POOL, 0, 13n, 2), feeLog(Q_POOL, 250, 14n, 3)]);
    assert.equal(await f.monitor.protocolFees(20n, 5000), true);
    const q = f.queries[0]!;
    assert.equal(q.address, MANAGER);
    assert.deepEqual(q.topics, [[keccak256(toHex('ProtocolFeeUpdated(bytes32,uint24)')), keccak256(toHex('ProtocolFeeControllerUpdated(address)'))]], 'R2-K-2: the controller topic too');
    assert.deepEqual([q.fromBlock, q.toBlock], [toHex(10n), toHex(20n)], 'from the P9 deployment block');
    const p9 = alert(f.store, P9_POOL)!;
    assert.equal(p9.severity, 'critical');
    assert.equal(p9.state, 'firing');
    assert.equal(p9.kind, 'event', 'each update is announced; nothing resolves it by hand');
    assert.deepEqual(JSON.parse(p9.payload), { poolId: P9_POOL, portal: 'p9', token: a(1), poolManager: MANAGER, protocolFee: 1000 | (500 << 12), zeroForOnePips: 1000, oneForZeroPips: 500, block: '12', tx: '0x' + '22'.repeat(32), source: 'event' });
    const p8 = JSON.parse(alert(f.store, P8_POOL)!.payload);
    assert.equal(alert(f.store, P8_POOL)!.severity, 'critical');
    assert.deepEqual([p8.portal, p8.protocolFee], ['p8', 0]);
    assert.equal(JSON.parse(alert(f.store, Q_POOL)!.payload).portal, 'p9');
    assert.equal(alert(f.store, OTHER_POOL), undefined, 'not a pool the keeper knows');
    // Caught up: the next pass scans nothing new and announces nothing again.
    assert.equal(await f.monitor.protocolFees(20n, 6000), false);
    assert.equal(alert(f.store, P9_POOL)!.count, 1);
    f.store.close();
});

test('a log from another emitter is refused (noncanonical), never alerted', async () => {
    const f = fixture([feeLog(P9_POOL, 1000, 12n, 0, a(77))]);
    await assert.rejects(f.monitor.protocolFees(20n, 5000), /noncanonical/);
    assert.equal(alert(f.store, P9_POOL), undefined);
    f.store.close();
});

test('the stream is reorg-checked: an orphaned cursor rewinds and the canonical update is announced again', async () => {
    const f = fixture([feeLog(P9_POOL, 1000, 12n, 0)]);
    await f.monitor.protocolFees(20n, 5000);
    f.setHash(H2); // the cursor block's hash changed: no checkpoint is canonical, rescan from the deployment floor
    await f.monitor.protocolFees(20n, 6000);
    assert.equal(alert(f.store, P9_POOL)!.count, 2);
    assert.equal(f.store.db.get<{ hash: string }>('SELECT hash FROM p9_monitor_cursors WHERE stream=?', PROTOCOL_FEE_STREAM)!.hash, H2);
    assert.ok(f.store.db.get("SELECT 1 FROM alerts WHERE key=? AND state='firing'", `p9-reorg:monitor:${PROTOCOL_FEE_STREAM}`), 'the recovery itself is announced (H22b)');
    f.store.close();
});

test('the monitor pass runs the step, and a failing step raises p9:monitor-error:v4-protocol-fee (never silent)', async () => {
    const f = fixture([]);
    let ran = 0;
    f.monitor.protocolFees = async () => { ran++; throw Error('getLogs 403'); };
    const runner = new P9MonitorRunner(f.monitor);
    const r = await runner.pass(20n, 5000);
    assert.equal(ran, 1);
    assert.ok(r.errors.some(e => e.target === 'v4-protocol-fee'));
    assert.ok(f.store.db.get("SELECT 1 FROM alerts WHERE key='p9:monitor-error:v4-protocol-fee' AND state='firing'"));
    f.store.close();
});

// ---- Audit round 2 (R2-K-1, R2-K-2, R2-K-3, R2-K-9) ----
const NEW_POOL = id(0x55);

test('R2-K-1 (audit proof inverted): a ProtocolFeeUpdated on a pool recorded AFTER the scan is announced once discovery records it', async () => {
    const f = fixture([feeLog(NEW_POOL, 1000 | (1000 << 12), 15n, 0)]);
    assert.equal(await f.monitor.protocolFees(20n, 5000), true);
    assert.equal(alert(f.store, NEW_POOL), undefined, 'not known yet at scan time');
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_UNKNOWN)!.n, 1, 'kept, not discarded');
    // discovery catches up: the launch of NEW_POOL (created at block 14) is recorded now
    const ps = new P9Store(f.store);
    f.store.tx(db => ps.insertLaunch(db, a(30), 1, { ...launch, token: a(50), poolId: NEW_POOL }, 14n));
    await f.monitor.protocolFees(30n, 6000);
    const row = alert(f.store, NEW_POOL)!;
    assert.equal(row.severity, 'critical');
    const p = JSON.parse(row.payload);
    assert.deepEqual([p.portal, p.token, p.protocolFee, p.zeroForOnePips, p.oneForZeroPips, p.block, p.source], ['p9', a(50), 1000 | (1000 << 12), 1000, 1000, '15', 'event before the pool was recorded']);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_UNKNOWN)!.n, 0, 'announced once, then dropped');
    for (let i = 0; i < 3; i++) await f.monitor.protocolFees(30n, 7000 + i);
    assert.equal(alert(f.store, NEW_POOL)!.count, 1, 'never announced twice');
    f.store.close();
});

test('R2-K-1: a newly known pool has its current fee read from slot0 (extsload) once, and a non-zero fee is critical', async () => {
    const f = fixture([], { [NEW_POOL]: 400 | (400 << 12) });
    await f.monitor.protocolFees(20n, 5000);
    assert.deepEqual(f.slotReads.map(r => r.pools.sort()), [[P9_POOL, P8_POOL, Q_POOL].sort()], 'every known pool read once, at the scanned head');
    assert.equal(f.slotReads[0]!.block, toHex(20n));
    assert.equal(alert(f.store, P9_POOL), undefined, 'a zero fee is no alert');
    // the pool is recorded with no event in any scanned range (e.g. the fee was set before the stream's floor)
    f.store.db.run("INSERT INTO p8_launches(portal,token,record,block) VALUES(?,?,?,?)", a(31), a(42), JSON.stringify({ token: a(42), poolId: NEW_POOL }), 5);
    await f.monitor.protocolFees(25n, 6000);
    assert.deepEqual(f.slotReads[1]!.pools, [NEW_POOL], 'only the new pool is read');
    const row = alert(f.store, NEW_POOL)!;
    assert.equal(row.severity, 'critical');
    assert.deepEqual((({ portal, protocolFee, zeroForOnePips, oneForZeroPips, block, source }) => ({ portal, protocolFee, zeroForOnePips, oneForZeroPips, block, source }))(JSON.parse(row.payload)),
        { portal: 'p8', protocolFee: 400 | (400 << 12), zeroForOnePips: 400, oneForZeroPips: 400, block: '25', source: 'slot0 read when the pool became known' });
    await f.monitor.protocolFees(26n, 7000);
    assert.equal(f.slotReads.length, 2, 'a read pool is not read again (later changes come from the event stream)');
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_CHECKED)!.n, 4);
    f.store.close();
});

test('R2-K-1: a reorg drops kept updates of the orphaned range; the rescan keeps the canonical one again', async () => {
    const f = fixture([feeLog(NEW_POOL, 250, 15n, 0)]);
    await f.monitor.protocolFees(20n, 5000);
    f.setHash(H2);
    await f.monitor.protocolFees(20n, 6000);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_UNKNOWN)!.n, 1, 'one kept update, not two');
    f.store.close();
});

test('R2-K-2: every ProtocolFeeControllerUpdated is a critical alert (D-1)', async () => {
    const f = fixture([controllerLog(a(0x2f), 12n, 0)]);
    await f.monitor.protocolFees(20n, 5000);
    const row = f.store.db.get<{ severity: string; state: string; kind: string; payload: string }>("SELECT severity,state,kind,payload FROM alerts WHERE key='v4-protocol-fee-controller'")!;
    assert.deepEqual([row.severity, row.state, row.kind], ['critical', 'firing', 'event']);
    const p = JSON.parse(row.payload);
    assert.deepEqual([p.protocolFeeController, p.poolManager, p.block, p.tx], [a(0x2f), MANAGER, '12', '0x' + '44'.repeat(32)]);
    f.store.close();
});

test('R2-K-3: with zero Portal 9 launches the C9 step still runs, and a fee on a Portal 8 pool is alerted', async () => {
    const f = fixture([feeLog(P8_POOL, 1000, 12n, 0)], { [P8_POOL]: 1000 });
    f.store.db.run('DELETE FROM p9_launches');
    f.store.db.run('DELETE FROM p9_quarantine');
    await assert.rejects(new P9MonitorRunner(f.monitor).pass(20n, 5000), /empty P9 population/, 'the pass itself is still not a completed pass');
    assert.equal(alert(f.store, P8_POOL)!.severity, 'critical');
    assert.equal(f.monitor.cursor(PROTOCOL_FEE_STREAM)!.block, 20, 'the stream advanced');
    const watch = getRuntime<{ p9: { pools: number }; p8: { pools: number } }>(f.store, 'c9:watch')!;
    assert.deepEqual([watch.p9.pools, watch.p8.pools], [0, 1]);
    f.store.close();
});

const P8_PORTAL = '0xeed7559b8a6abf64427dc41cb5cc6400109c5d93' as Address;
const p8Mod = (mode: 'OFF' | 'MONITOR' | 'CRANK', params: Record<string, unknown>) => ({ name: 'p8' as const, mode, send: false, params });

test('R2-K-3: with the P8 module OFF a read-only watcher discovers Portal 8 launches, whose pools are then watched', async () => {
    const f = fixture([], { [NEW_POOL]: 125 | (125 << 12) });
    const rpc = { async request<T>(): Promise<T> { throw Error('the watcher only discovers'); }, async getLogs() { return []; } };
    const made: P8Runtime[] = [];
    const c9 = c9P8Source(p8Mod('OFF', { portal: P8_PORTAL, fromBlock: 1 }), undefined, params => { const r = new P8Runtime(f.store, rpc, params); made.push(r); return r; });
    assert.deepEqual(c9.source, { source: 'p8-read-only-discovery', mode: 'OFF', portal: P8_PORTAL });
    assert.equal(c9.watcher, made[0]);
    // discovery (stubbed at the reader) records one Portal 8 launch
    c9.watcher!.reader.discover = async () => {
        c9.watcher!.db.save({ token: a(60), poolId: NEW_POOL } as unknown as P8Launch, 7);
        return { seen: 1, expected: '1', complete: true, scanned: true };
    };
    await c9.watcher!.discover(100);
    stateC9Watch(f.store, nullLogger, true, c9.source, 4000);
    await f.monitor.protocolFees(20n, 5000);
    assert.equal(JSON.parse(alert(f.store, NEW_POOL)!.payload).portal, 'p8');
    const watch = status(f.store).c9 as { p8: { source: string; mode: string; pools: number; census: { complete: boolean } } };
    assert.deepEqual([watch.p8.source, watch.p8.mode, watch.p8.pools, watch.p8.census.complete], ['p8-read-only-discovery', 'OFF', 2, true], '/status states the set and its size');
    assert.equal(f.store.db.get("SELECT 1 FROM alerts WHERE key='c9:p8-unwatched' AND state='firing'"), undefined);
    // a running P8 module is the source itself; nothing extra is built
    const running = c9P8Source(p8Mod('MONITOR', { portal: P8_PORTAL, fromBlock: 1 }), made[0], () => { throw Error('not built'); });
    assert.deepEqual([running.source.source, running.watcher], ['p8-module', undefined]);
    f.store.close();
});

test('R2-K-3: no Portal 8 source (no p8.yaml, or params without a portal) is stated and critical, never silent', async () => {
    for (const module of [undefined, p8Mod('OFF', {})]) {
        const f = fixture([]);
        const c9 = c9P8Source(module, undefined, params => new P8Runtime(f.store, { async request<T>(): Promise<T> { throw Error('x'); }, async getLogs() { return []; } }, params));
        assert.equal(c9.source.source, 'none');
        assert.equal(c9.watcher, undefined);
        const lines: unknown[] = [];
        const log = { ...nullLogger, error: (...x: unknown[]) => { lines.push(x); } } as typeof nullLogger;
        stateC9Watch(f.store, log, true, c9.source, 4000);
        assert.equal(lines.length, 1, 'stated at startup as an error line');
        await f.monitor.protocolFees(20n, 5000);
        assert.equal(f.store.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key='c9:p8-unwatched' AND state='firing'")!.severity, 'critical');
        f.store.close();
    }
});

test('R2-K-3: an incomplete Portal 8 census warns after an hour; a complete one clears it', async () => {
    const f = fixture([]);
    stateC9Watch(f.store, nullLogger, true, { source: 'p8-module', mode: 'MONITOR', portal: P8_PORTAL }, 0);
    f.store.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES('p8:registry',?,0)", JSON.stringify({ seen: 10, expected: '6227', complete: false }));
    f.monitor.c9Coverage(undefined, 20n, 1000);
    f.monitor.c9Coverage(undefined, 20n, 1000 + 3600000);
    assert.ok(f.store.db.get("SELECT 1 FROM alerts WHERE key='c9:p8-census-incomplete' AND state='firing'"));
    f.store.db.run("UPDATE keeper_runtime SET value=? WHERE key='p8:registry'", JSON.stringify({ seen: 6227, expected: '6227', complete: true }));
    f.monitor.c9Coverage(undefined, 21n, 2000 + 3600000);
    assert.equal(f.store.db.get("SELECT 1 FROM alerts WHERE key='c9:p8-census-incomplete' AND state='firing'"), undefined);
    f.store.close();
});

test('R2-K-3: with the P9 module OFF the startup statement says C9 is not watching, and why', () => {
    const store = Store.open(':memory:');
    const w = stateC9Watch(store, nullLogger, false, { source: 'p8-module', mode: 'CRANK', portal: P8_PORTAL }, 1);
    assert.equal(w.watching, false);
    assert.match(String((getRuntime<{ reason: string }>(store, 'c9:watch'))!.reason), /P9 module is OFF/);
    store.close();
});

// ---- Re-audit (REAUDIT_KEEPER_SITE.md), M's rulings of 2026-10-13: RA-K-2, RA-K-3, RA-K-5 ----

test('RA-K-2: with the P9 module OFF the C9 watch is off: a critical condition (c9:not-watching), on /status too; a start with P9 on resolves it', () => {
    const store = Store.open(':memory:');
    const lines: unknown[][] = [];
    const log = { ...nullLogger, error: (...x: unknown[]) => { lines.push(x); } } as typeof nullLogger;
    stateC9Watch(store, log, false, { source: 'p8-module', mode: 'CRANK', portal: P8_PORTAL }, 1);
    const row = store.db.get<{ severity: string; state: string; kind: string }>("SELECT severity,state,kind FROM alerts WHERE key='c9:not-watching'");
    assert.deepEqual(row && [row.severity, row.state, row.kind], ['critical', 'firing', 'condition'], 'not a warn line: a critical alert');
    assert.ok(lines.some(l => l[0] === 'c9-watch'), 'the startup line is an error line');
    const s = status(store) as unknown as { c9: { watching: boolean; alert: { key: string; severity: string } }; alerts: { key: string; severity: string }[] };
    assert.deepEqual([s.c9.watching, s.c9.alert.key, s.c9.alert.severity], [false, 'c9:not-watching', 'critical']);
    assert.ok(s.alerts.some(a => a.key === 'c9:not-watching' && a.severity === 'critical'), '/status lists it among the firing alerts');
    stateC9Watch(store, nullLogger, true, { source: 'p8-module', mode: 'CRANK', portal: P8_PORTAL }, 2);
    assert.equal(store.db.get<{ state: string }>("SELECT state FROM alerts WHERE key='c9:not-watching'")!.state, 'resolved');
    store.close();
});

const keptCount = (s: Store) => s.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_UNKNOWN)!.n;
const keep = (s: Store, n: number, block: number) => s.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?)', FEE_UNKNOWN, `0x${n.toString(16).padStart(64, '0')}:0`, block, id(0x1000 + n), JSON.stringify({ protocolFee: 1, block: String(block), tx: '0x' }));

test('RA-K-3: kept updates on unknown pools are capped (newest kept) by every pass, and the count is on /status', async () => {
    const f = fixture([]);
    stateC9Watch(f.store, nullLogger, true, { source: 'p8-module', mode: 'MONITOR', portal: P8_PORTAL }, 0);
    f.store.tx(() => { for (let n = 0; n < FEE_UNKNOWN_CAP + 5; n++) keep(f.store, n, 11 + (n % 9)); });
    await f.monitor.protocolFees(20n, 5000);
    assert.equal(keptCount(f.store), FEE_UNKNOWN_CAP, 'the hard cap holds');
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=? AND block=11', FEE_UNKNOWN)!.n, Math.ceil((FEE_UNKNOWN_CAP + 5) / 9) - 5, 'the oldest go first');
    const watch = status(f.store).c9 as { updatesOnUnknownPools: number; unknownPoolUpdatesPruned: { age: number; cap: number; maxAgeBlocks: number } };
    assert.deepEqual([watch.updatesOnUnknownPools, watch.unknownPoolUpdatesPruned.cap, watch.unknownPoolUpdatesPruned.age, watch.unknownPoolUpdatesPruned.maxAgeBlocks],
        [FEE_UNKNOWN_CAP, 5, 0, Number(FEE_UNKNOWN_MAX_AGE_BLOCKS)]);
    f.store.close();
});

test('RA-K-3: kept updates are pruned by age in blocks only once no pool source is catching up (Portal 8 census complete)', () => {
    const f = fixture([]);
    stateC9Watch(f.store, nullLogger, true, { source: 'p8-module', mode: 'MONITOR', portal: P8_PORTAL }, 0);
    const head = FEE_UNKNOWN_MAX_AGE_BLOCKS + 1000n;
    keep(f.store, 1, 500); keep(f.store, 2, 999); keep(f.store, 3, 1000); keep(f.store, 4, Number(head));
    f.store.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES('p8:registry',?,0)", JSON.stringify({ seen: 10, expected: '6227', complete: false }));
    f.monitor.pruneUnknown(head, 1);
    assert.equal(keptCount(f.store), 4, 'the census is still running: a Portal 8 pool may yet be recorded');
    f.store.db.run("UPDATE keeper_runtime SET value=? WHERE key='p8:registry'", JSON.stringify({ seen: 6227, expected: '6227', complete: true }));
    f.monitor.pruneUnknown(head, 2);
    assert.deepEqual(f.store.db.all<{ block: number }>('SELECT block FROM p9_monitor_evidence WHERE grp=? ORDER BY block', FEE_UNKNOWN).map(r => r.block), [1000, Number(head)], 'older than the horizon dropped');
    assert.deepEqual(getRuntime(f.store, 'c9:fee-unknown-pruned'), { age: 2, cap: 0 });
    f.store.close();
});

/** A P8 reader over a fake chain: one header, the portal's code, launchCount, and no Launched logs. */
function p8Chain(code: Hex, launchCount: bigint) {
    return { async request<T>(method: string): Promise<T> {
        if (method === 'eth_getBlockByNumber') return { hash: H, timestamp: '0x1' } as T;
        if (method === 'eth_getCode') return code as T;
        if (method === 'eth_call') return encodeAbiParameters([{ type: 'uint256' }], [launchCount]) as T;
        throw Error(`unexpected ${method}`);
    }, async getLogs() { return []; } };
}
const unwatchedReason = (s: Store) => { const r = s.db.get<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key='c9:p8-unwatched' AND state='firing'"); return r && [r.severity, JSON.parse(r.payload).reason as string] as const; };

test('RA-K-5: p8.yaml params that parse but name no Portal 8 contract raise the critical c9:p8-unwatched (not only warns)', async () => {
    const f = fixture([]);
    const c9 = c9P8Source(p8Mod('OFF', { portal: P8_PORTAL, fromBlock: 1 }), undefined, params => new P8Runtime(f.store, p8Chain('0x', 0n), params));
    stateC9Watch(f.store, nullLogger, true, c9.source, 0);
    await assert.rejects(c9.watcher!.discover(100, 1000, 10), /has no code/);
    f.monitor.c9Coverage(undefined, 20n, 20);
    const r = unwatchedReason(f.store);
    assert.equal(r?.[0], 'critical');
    assert.match(r![1], /has no code at block 100: not a Portal 8 contract/);
    assert.equal(f.store.db.get("SELECT 1 FROM alerts WHERE key='c9:p8-census-incomplete' AND state='firing'"), undefined, 'the census warn does not double it');
    f.store.close();
});

test('RA-K-5: a census that scanned to the head and found no launch (wrong portal, fromBlock past every launch) is c9:p8-unwatched; a real census clears it', async () => {
    for (const launchCount of [6227n, 0n]) {
        const f = fixture([]);
        const c9 = c9P8Source(p8Mod('OFF', { portal: P8_PORTAL, fromBlock: 50 }), undefined, params => new P8Runtime(f.store, p8Chain('0x6080', launchCount), params));
        stateC9Watch(f.store, nullLogger, true, c9.source, 0);
        const result = await c9.watcher!.discover(100, 1000, 10);
        assert.deepEqual([result.seen, result.scanned, result.complete], [0, true, launchCount === 0n], 'the reader says it scanned to the head');
        f.monitor.c9Coverage(undefined, 20n, 20);
        const r = unwatchedReason(f.store);
        assert.equal(r?.[0], 'critical', `launchCount ${launchCount}`);
        assert.match(r![1], /found no launch/);
        f.store.db.run("UPDATE keeper_runtime SET value=? WHERE key='p8:registry'", JSON.stringify({ seen: 6227, expected: '6227', complete: true, scanned: true }));
        f.monitor.c9Coverage(undefined, 21n, 30);
        assert.equal(unwatchedReason(f.store), undefined, 'resolved by a census that finds the launches');
        f.store.close();
    }
});
