/**
 * H22b: a P9 monitor cursor whose hash left the canonical chain is rewound to its newest canonical
 * checkpoint, and the state derived from the orphaned range is rolled back in the same transaction,
 * rate limited and alerted like the other H22 paths. Synthetic chain only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, keccak256, parseAbiParameters, toHex } from 'viem';
import type { Address, Hex, AbiEvent } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { setRuntime } from '../src/core/api/observations.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, SWAP } from '../src/modules/p9/monitor.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import { nullLogger } from '../src/core/log/index.ts';
import type { MonitorLog } from '../src/modules/p9/monitor.ts';
import { event } from '../src/modules/p9/abi.ts';
import type { Launch } from '../src/modules/p9/read.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const h = (n: number) => ('0x' + n.toString(16).padStart(64, '0')) as Hex;
const H = h(0x11), FORK = h(0xf0);
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };
const MANAGER = a(30), PAYEE = a(22);
function mk(abi: AbiEvent, args: Record<string, unknown>, address: Address, tx: Hex, block: bigint, index = 0n): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
        data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])),
        transactionHash: tx, blockNumber: toHex(block), logIndex: toHex(index) };
}
const ts = (block: bigint) => 300000n + block;

/** A chain of per-block hashes (default H) with mutable logs; reorg = change a hash and the logs. */
function fixture() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const hashes = new Map<bigint, Hex>(), logs: MonitorLog[] = [], swaps = new Map<string, MonitorLog>();
    let headers = 0;
    const reader = new P9Reader({ async request<T>(method: string, params?: unknown[]) {
        if (method === 'eth_getLogs') {
            const q = params![0] as { address: string; fromBlock: string; toBlock: string };
            return logs.filter(l => l.address.toLowerCase() === q.address.toLowerCase() && BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock)) as T;
        }
        if (method === 'eth_getTransactionReceipt') {
            const tx = params![0] as string, own = logs.filter(l => l.transactionHash === tx);
            return { transactionHash: tx, status: '0x1', blockNumber: own[0]!.blockNumber, logs: [swaps.get(tx)!, ...own] } as T;
        }
        throw Error(`unexpected ${method}`);
    } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>) => ({ poolManager: MANAGER, payeesOf: [PAYEE], creatorOfRecord: a(23), identityKeyOf: H, lastActive: 1n, isContested: false, pendingOf: [] }[name] as T);
    const module = new P9Module(planner);
    module.header = async (block: bigint) => { headers++; return { hash: hashes.get(block) ?? H, timestamp: toHex(ts(block)) }; };
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        liquidity: { async measure() { return 5n; }, async dollars() { return 5n * 10n ** 18n; }, async spot() { return 10n ** 18n; }, async alternatives() { return []; } } };
    const monitor = new P9Monitor(module, policy);
    /** A canonical payee buy in its own transaction: pool-manager Swap plus the direct Transfer. */
    const buy = (tx: Hex, block: bigint) => {
        swaps.set(tx, mk(SWAP, { id: H, sender: a(50), amount0: 10n, amount1: -1n, sqrtPriceX96: 1n << 96n, liquidity: 1n, tick: 0, fee: 0 }, MANAGER, tx, block));
        logs.push(mk(event('Token', 'Transfer'), { from: MANAGER, to: PAYEE, value: 10n }, launch.token, tx, block, 1n));
    };
    const claim = (tx: Hex, block: bigint, recipient: Address) =>
        logs.push(mk(event('IdentityClaims', 'Claimed'), { provider: H, subject: 1n, recipient, token: launch.token, quote: launch.quote, amount: 1n }, a(20), tx, block));
    const drop = (block: bigint) => { for (let i = logs.length - 1; i >= 0; i--) if (BigInt(logs[i]!.blockNumber!) === block) logs.splice(i, 1); hashes.set(block, FORK); };
    return { store, monitor, module, policy, hashes, logs, buy, claim, drop, headers: () => headers };
}
const plain = (r: unknown[]) => JSON.parse(JSON.stringify(r));
const rows = (s: Store, table: string) => plain(s.db.all(`SELECT * FROM ${table} ORDER BY 1,2`));
const alert = (s: Store, key: string) => s.db.get<{ severity: string; state: string; count: number; payload: string }>('SELECT severity,state,count,payload FROM alerts WHERE key=?', key);

test('H22b: an orphaned buy cannot refresh lastActive; the surviving buy is kept and the stream rescans canonically', async () => {
    const f = fixture();
    await f.monitor.buys(launch, 10n);
    f.buy(h(0xb1), 11n); // canonical
    await f.monitor.buys(launch, 11n);
    f.buy(h(0xb2), 12n); // will be orphaned
    await f.monitor.buys(launch, 12n);
    assert.equal((await f.monitor.cto(launch, 12n)).lastEffectiveActivity, Number(ts(12n)));
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence')!.n, 2);

    f.drop(12n); // block 12 left the chain with its buy
    await f.monitor.buys(launch, 13n);
    // Rewound to checkpoint 11: the aggregate falls back to the surviving block-11 buy (not rescanned).
    assert.deepEqual(plain(f.store.db.all('SELECT actor,kind,at FROM p9_monitor_activity')), [{ actor: PAYEE, kind: 'buy', at: Number(ts(11n)) }]);
    assert.deepEqual(plain(f.store.db.all('SELECT block,hash FROM p9_monitor_cursors')), [{ block: 13, hash: H }]);
    assert.equal(f.monitor.get(`cto:${launch.token}`), undefined, 'the snapshot derived from block 12 is dropped');
    const recovery = alert(f.store, `p9-reorg:monitor:buys:${launch.token}`)!;
    assert.deepEqual([recovery.severity, recovery.state], ['warn', 'firing']);
    const p = JSON.parse(recovery.payload);
    assert.deepEqual([p.from, p.to, p.orphanedEvidence], [{ block: 12, hash: H }, { block: 11, hash: H }, 1]);
    // cto() sees only canonical activity again; the snapshot it derived from block 12 was dropped first.
    assert.equal((await f.monitor.cto(launch, 13n)).lastEffectiveActivity, Number(ts(11n)));
    f.store.close();
});

test('H22b: with no canonical checkpoint left the stream rescans from the deployment floor; an orphan-only actor loses its activity', async () => {
    const f = fixture();
    f.buy(h(0xb2), 12n);
    await f.monitor.buys(launch, 12n);
    f.drop(12n);
    f.hashes.set(10n, FORK); f.hashes.set(11n, FORK);
    await f.monitor.buys(launch, 12n);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_activity')!.n, 0);
    assert.equal(JSON.parse(alert(f.store, `p9-reorg:monitor:buys:${launch.token}`)!.payload).rescanFrom, 'deployment floor');
    assert.equal((await f.monitor.cto(launch, 12n)).lastEffectiveActivity, 1);
    f.store.close();
});

test('H22b: a refused (rate-limited) recovery deletes nothing, skips the header walk and raises the critical loop alert', async () => {
    const f = fixture();
    await f.monitor.buys(launch, 10n);
    f.buy(h(0xb2), 12n);
    await f.monitor.buys(launch, 12n);
    await f.monitor.cto(launch, 12n);
    const now = Date.now();
    setRuntime(f.store, `p9:reorg:monitor:buys:${launch.token}`, { times: [now - 3000, now - 2000, now - 1000] }, now);
    const tables = ['p9_monitor_cursors', 'p9_monitor_checkpoints', 'p9_monitor_evidence', 'p9_monitor_activity', 'p9_monitor_state'];
    const before = tables.map(t => rows(f.store, t));
    f.drop(12n);
    const headers = f.headers();
    await assert.rejects(f.monitor.buys(launch, 13n), /rate limit/);
    assert.equal(f.headers() - headers, 1, 'only the cursor check; no checkpoint walk');
    assert.deepEqual(tables.map(t => rows(f.store, t)), before);
    const loop = alert(f.store, `p9-reorg-loop:monitor:buys:${launch.token}`)!;
    assert.deepEqual([loop.severity, loop.state], ['critical', 'firing']);
    assert.equal(alert(f.store, `p9-reorg:monitor:buys:${launch.token}`), undefined);
    f.store.close();
});

test('H22b: an orphaned identity claim is rolled back across both identity streams and re-announced when re-included', async () => {
    const f = fixture(), key = `identity:${keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [H, 1n]))}`;
    f.claim(h(0xc1), 15n, a(22));
    await f.monitor.identity(17n, 1000);
    f.claim(h(0xc2), 20n, a(23));
    await f.monitor.identity(20n, 2000);
    assert.equal(f.monitor.get<{ recipient: string }>(key)!.recipient, a(23));
    const second = `p9:identity:${h(0xc2)}:0x0`;
    assert.equal(JSON.parse(alert(f.store, second)!.payload).recipientChanged, true);

    // Block 20 leaves the chain with the second claim.
    f.drop(20n);
    await f.monitor.identity(21n, 3000);
    assert.deepEqual(f.monitor.get(key), { recipient: a(22), block: toHex(15n), index: '0x0' });
    const orphaned = alert(f.store, second)!;
    assert.equal(orphaned.state, 'resolved');
    assert.equal(JSON.parse(orphaned.payload).orphanedAt, 3000);
    assert.equal(alert(f.store, `p9:identity:${h(0xc1)}:0x0`)!.state, 'firing', 'the canonical claim is untouched');
    assert.deepEqual(plain(f.store.db.all('SELECT stream,block FROM p9_monitor_cursors ORDER BY stream')), [{ stream: 'identity:head', block: 21 }, { stream: 'identity:history', block: 21 }]);
    const recovery = JSON.parse(alert(f.store, 'p9-reorg:monitor:identity')!.payload);
    assert.deepEqual([recovery.stream, recovery.to.block, recovery.orphanedEvidence], ['identity:head', 17, 1]);

    // The same claim re-included later is announced again, not skipped as already seen.
    f.claim(h(0xc2), 22n, a(23));
    await f.monitor.identity(22n, 4000);
    const again = alert(f.store, second)!;
    assert.deepEqual([again.state, again.count], ['firing', 2]);
    assert.equal(JSON.parse(again.payload).orphanedAt, undefined);
    assert.deepEqual(f.monitor.get(key), { recipient: a(23), block: toHex(22n), index: '0x0' });
    f.store.close();
});

test('H22b: the recovery alert settles after the next clean scan once delivered; the checkpoint ring stays bounded', async () => {
    const f = fixture();
    for (let b = 10n; b <= 60n; b++) await f.monitor.buys(launch, b);
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM p9_monitor_checkpoints WHERE stream=?", `buys:${launch.token}`)!.n, 32);
    f.drop(60n);
    await f.monitor.buys(launch, 61n);
    const key = `p9-reorg:monitor:buys:${launch.token}`;
    assert.equal(alert(f.store, key)!.state, 'firing');
    f.store.db.run('UPDATE alerts SET sent_at=last_at+1 WHERE key=?', key);
    await f.monitor.buys(launch, 62n);
    assert.equal(alert(f.store, key)!.state, 'resolved');
    f.store.close();
});

test('H22b review: after a refused recovery cto() cannot clear cto-inactive from the orphaned buy, and the runner skips cto', async () => {
    const f = fixture(), inactive = `p9:cto-inactive:${launch.token}`;
    await f.monitor.buys(launch, 10n);
    await f.monitor.cto(launch, 10n); // lastActive 1, no buys, history complete: inactive
    assert.equal(alert(f.store, inactive)!.state, 'firing');
    f.buy(h(0xb2), 12n);
    await f.monitor.buys(launch, 12n);
    const now = Date.now();
    setRuntime(f.store, `p9:reorg:monitor:buys:${launch.token}`, { times: [now - 3000, now - 2000, now - 1000] }, now);
    f.drop(12n);
    await assert.rejects(f.monitor.buys(launch, 13n), /rate limit/);
    // History is no longer complete at 13 and the recency comes only from buys: unknown, alert kept.
    await f.monitor.cto(launch, 13n);
    assert.equal(alert(f.store, inactive)!.state, 'firing');
    // The runner does not call cto at all for a launch whose buys step failed this pass.
    let ctoCalls = 0;
    const stub = { module: { planner: { store: { launches: () => [launch] }, reader: { async call() { throw Error('not needed'); } }, addresses: {} } },
        store: f.store, log: nullLogger, condition() {}, put() {}, get() { return undefined; }, freshness() {},
        async buys() { throw Error('repeated monitor reorg recovery refused (rate limit)'); }, caughtUp: () => false,
        async cto() { ctoCalls++; }, async lanes() {}, async solvency() {}, async router() {}, async prices() {}, async quotes() {} } as unknown as P9Monitor;
    const result = await new P9MonitorRunner(stub).pass(13n, now);
    assert.equal(ctoCalls, 0);
    assert.ok(result.errors.some(e => e.target === `cto:${launch.token}` && /not canonical/.test(e.error)));
    f.store.close();
});

test('H22b review: state from before migration 014 is seeded as evidence once, so a rollback keeps canonical legacy history', async () => {
    const f = fixture();
    // Simulate a pre-014 store: an activity aggregate and a claim alert with no evidence, not yet seeded.
    f.store.db.run("INSERT INTO p9_monitor_activity(token,actor,kind,at) VALUES(?,?,'buy',300005)", launch.token, PAYEE);
    f.store.db.run("INSERT INTO alerts(key,severity,state,first_at,last_at,count,payload) VALUES(?,'info','firing',1,1,1,?)", `p9:identity:${h(0xc9)}:0x0`,
        JSON.stringify({ provider: H, subject: '1', recipient: a(22), block: '0xf' }));
    f.store.db.run("DELETE FROM p9_monitor_state WHERE key='evidence:seeded'");
    const monitor = new P9Monitor(f.module, f.policy);
    assert.deepEqual(plain(f.store.db.all('SELECT grp,key,block FROM p9_monitor_evidence ORDER BY grp')), [
        { grp: `buys:${launch.token}`, key: `legacy:buy:${PAYEE}`, block: 0 }, { grp: 'identity', key: `${h(0xc9)}:0x0`, block: 15 }]);
    new P9Monitor(f.module, f.policy); // seeding is once only
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence')!.n, 2);
    await monitor.buys(launch, 11n);
    f.buy(h(0xb2), 12n);
    await monitor.buys(launch, 12n);
    f.drop(12n);
    await monitor.buys(launch, 13n);
    assert.deepEqual(plain(f.store.db.all('SELECT at FROM p9_monitor_activity')), [{ at: 300005 }], 'falls back to the legacy buy, not deleted');
    f.store.close();
});
