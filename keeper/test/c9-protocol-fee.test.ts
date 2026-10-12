/**
 * Keeper follow-up Part C (C9, M 2026-10-12: disclose + monitor): any Uniswap v4 `ProtocolFeeUpdated` on a Portal 9 or
 * Portal 8 pool the keeper knows raises a CRITICAL alert through the keeper's alerting; other pools are ignored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, PROTOCOL_FEE_UPDATED, PROTOCOL_FEE_STREAM, knownPools, splitProtocolFee } from '../src/modules/p9/monitor.ts';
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
function fixture(logs: MonitorLog[]) {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    store.tx(db => ps.insertLaunch(db, a(30), 0, launch, 10n));
    store.db.run("INSERT INTO p8_launches(portal,token,record,block) VALUES(?,?,?,?)", a(31), a(40), JSON.stringify({ token: a(40), poolId: P8_POOL }), 5);
    store.db.run("INSERT INTO p9_quarantine(portal,idx,token,cause,block,block_hash,record,detail,quarantined_at) VALUES(?,?,?,?,?,?,?,?,?)",
        a(30), 1, a(41), 'removed', 12, H, JSON.stringify({ token: a(41), poolId: Q_POOL }), '{}', 1);
    const queries: { address: string; topics: unknown[]; fromBlock: string; toBlock: string }[] = [];
    const reader = new P9Reader({ async request<T>(method: string, params: unknown[] = []): Promise<T> {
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
        liquidity: { async measure() { return 5n; }, async alternatives() { return []; } } };
    return { store, queries, monitor: new P9Monitor(module, policy), setHash: (h: Hex) => { hash = h; } };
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
    assert.deepEqual(q.topics, [keccak256(toHex('ProtocolFeeUpdated(bytes32,uint24)'))]);
    assert.deepEqual([q.fromBlock, q.toBlock], [toHex(10n), toHex(20n)], 'from the P9 deployment block');
    const p9 = alert(f.store, P9_POOL)!;
    assert.equal(p9.severity, 'critical');
    assert.equal(p9.state, 'firing');
    assert.equal(p9.kind, 'event', 'each update is announced; nothing resolves it by hand');
    assert.deepEqual(JSON.parse(p9.payload), { poolId: P9_POOL, portal: 'p9', token: a(1), poolManager: MANAGER, protocolFee: 1000 | (500 << 12), zeroForOnePips: 1000, oneForZeroPips: 500, block: '12', tx: '0x' + '22'.repeat(32) });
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
