import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, parseAbiParameters, toHex, pad, decodeFunctionData, encodeFunctionResult } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { importLedger } from '../src/core/store/import.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { LedgerStore } from '../src/modules/ledger/store.ts';
import { LedgerCrawler, TRANSFER } from '../src/modules/ledger/crawler.ts';
import { TOPICS, V3, USDC, NATIVE, TREASURY } from '../src/modules/ledger/constants.ts';
import { arcTransfers } from '../src/modules/ledger/transfers.ts';
import { postings } from '../src/modules/ledger/decode.ts';
import { publish } from '../src/modules/ledger/publish.ts';
import { LegacyMonitor, DISCOVERY_ABI } from '../src/modules/legacy/index.ts';
import { V3Monitor } from '../src/modules/v3/index.ts';
import type { Binding, LedgerLog, LedgerRpc } from '../src/modules/ledger/types.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, H2 = ('0x' + '22'.repeat(32)) as Hex, TX = ('0x' + '33'.repeat(32)) as Hex;
const words = (...values: bigint[]) => encodeAbiParameters(parseAbiParameters(values.map(() => 'uint256').join(',')), values);
const snapshotPath = fileURLToPath(new URL('../../../outputs/ARGUS_GK_PHASE0_KIT_2026-10-05/files/ledger/ledger-state-v2.json', import.meta.url));
const snapshot = existsSync(snapshotPath) ? JSON.parse(readFileSync(snapshotPath, 'utf8')) : undefined;
console.log(`GK11 source census: ${snapshot ? Object.keys(snapshot.sp).length : 0} recorded emitter rows, ${V3.length} fixed v3 bindings, 12 original+1 P9 topic; snapshot head${snapshot?.head ?? "unavailable"}. Zero new live balance observations. Tests below are synthetic mechanisms except explicit snapshot import.`);
function setup() { const store = Store.open(':memory:'), db = new LedgerStore(store); importLedger(store, Buffer.from(JSON.stringify({ v: 2, head: 10, from: 1, sp: { [a(1)]: { token: a(2), quote: USDC } }, day: {}, not: [], anchors: {}, fails: [], cranks: 0, events: 0, bf: { p8: { head: 10 }, v3: { head: 10 }, hp: { head: 10 } } }))); return { store, db }; }
function log(topic: Hex = TOPICS.BURNED, data: Hex = words(7n), topics: Hex[] = [topic]): LedgerLog { return { address: a(1), topics, data, blockNumber: '0xb', blockHash: H, transactionHash: TX, logIndex: '0x0' }; }
function binding(kind: Binding['kind'] = 'splitter', detail = '{}'): Binding { return { emitter: a(1), kind, token: a(2), quote: USDC, parent: null, detail, checked_block: 11, updated_at: 0 }; }
test('real snapshot import retains exact47,411 rows without generating actionable state', { skip: !snapshot ? 'external real snapshot absent; no real snapshot acceptance' : false }, () => {
    const store = Store.open(':memory:');
    try {
        const result = importLedger(store, readFileSync(snapshotPath));
        assert.equal(result.records, 47411);
        assert.equal(result.bytes, 20325016);
        assert.equal(result.sha256, '12c4b23adb626665d36121bbd7e2144599660b064662584e44e7c89017c7c874');
        assert.equal(store.db.get<{
            n: number;
        }>('SELECT count(*) n FROM tx_journal')!.n, 0);
    }
    finally {
        store.close();
    }
});
test('crawler cursor/log transaction is idempotent, retry-safe and canonical across restart', async () => {
    const f = setup();
    let fail = true;
    const rpc: LedgerRpc = { async request() { return { hash: H, timestamp: '0x1' }; }, async getLogs() { if (fail)
            throw Error('endpoint outage'); return [log(), log()]; } };
    const crawler = new LedgerCrawler(f.db, rpc);
    await crawler.seed();
    await assert.rejects(crawler.tick('fees', 11), /outage/);
    assert.equal(crawler.head('fees')!.block, 10);
    fail = false;
    await crawler.tick('fees', 11);
    assert.equal(f.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM ledger_logs')!.n, 1);
    await new LedgerCrawler(new LedgerStore(f.store), rpc).tick('fees', 11);
    assert.equal(crawler.head('fees')!.block, 11);
    f.store.close();
});
test('orphan page refuses; reorg rolls back post-baseline logs; historical baseline change refuses', async () => {
    const f = setup();
    let fork = false, baseline = false, bad = false;
    const rpc: LedgerRpc = { async request(_m, p) { const block = Number(BigInt(p[0] as string)); return { hash: (block === 10 ? baseline : fork) ? H2 : H, timestamp: '0x1' }; }, async getLogs() { return [{ ...log(), blockHash: bad ? H2 : H }]; } };
    const c = new LedgerCrawler(f.db, rpc);
    await c.seed();
    bad = true;
    await assert.rejects(c.tick('fees', 11), /noncanonical/);
    assert.equal(c.head('fees')!.block, 10);
    bad = false;
    await c.tick('fees', 11);
    fork = true;
    assert.equal((await c.tick('fees', 12)).rebuilding, true);
    assert.equal(c.head('fees')!.block, 10);
    assert.equal(f.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM ledger_logs')!.n, 0);
    baseline = true;
    await assert.rejects(c.tick('fees', 12), /baseline/);
    f.store.close();
});
test('atomic cursor failure cannot leave counted event rows behind', async () => {
    const f = setup(), c = new LedgerCrawler(f.db, { async request() { return { hash: H, timestamp: '0x1' }; }, async getLogs() { return [log()]; } });
    await c.seed();
    f.store.db.exec("CREATE TRIGGER refuse_head BEFORE UPDATE ON ledger_heads BEGIN SELECT RAISE(ABORT,'cursor failure'); END");
    await assert.rejects(c.tick('fees', 11), /cursor failure/);
    assert.equal(f.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM ledger_logs')!.n, 0);
    f.store.close();
});
test('Arc dual transfers pair one-to-one by tx, participants and exact decimals; native-only stays', () => {
    const transfer = (emitter: Address, amount: bigint, index: number, tx = TX) => ({ ...log(TRANSFER, words(amount), [TRANSFER, pad(a(2)), pad(TREASURY)]), address: emitter, logIndex: toHex(index), transactionHash: tx });
    const rows = arcTransfers([transfer(USDC, 1n, 1), transfer(NATIVE, 1000000000000n, 2), transfer(USDC, 1n, 3), transfer(NATIVE, 1000000000000n, 4), transfer(NATIVE, 9n, 5), transfer(NATIVE, 1000000000000n, 1, H2)]);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.filter(r => r.erc).map(r => r.pair), [2, 4]);
    assert.equal(rows.filter(r => !r.erc).length, 2);
    assert.equal(rows.reduce((n, r) => n + BigInt(r.raw18), 0n), 3000000000009n);
});
test('all13 topic mechanisms decode with role-specific assets and distinct categories', () => {
    const vectors: [
        Binding,
        LedgerLog
    ][] = [
        [binding(), log(TOPICS.PAID, words(1n), [TOPICS.PAID, pad(TREASURY), pad(USDC)])],
        [binding(), log(TOPICS.ACCRUED, words(1n), [TOPICS.ACCRUED, pad(a(3)), pad(USDC)])],
        [binding(), log(TOPICS.BURNED)],
        [binding(), log(TOPICS.DIVF, words(1n), [TOPICS.DIVF, pad(USDC)])],
        [binding(), log(TOPICS.DIVU, words(1n), [TOPICS.DIVU, pad(USDC)])],
        [binding(), log(TOPICS.NETTED, words(0n, 1n, 2n, 3n, 0n))],
        [binding(), log(TOPICS.PDEL, words(1n, 2n, 3n))],
        [binding('p8', JSON.stringify({ bps: [1000, 3000, 1000, 3000, 2000, 1000] })), log(TOPICS.QFT, words(10000n, 20n, 1n, 0n))],
        [binding('escrow'), log(TOPICS.DIVC, words(1n, 9n, 0n), [TOPICS.DIVC, pad(a(3))])],
        [binding('v3-processor'), log(TOPICS.PAYOUT, words(1n), [TOPICS.PAYOUT, pad(TREASURY)])],
        [binding('v3-locker'), log(TOPICS.QPAID, words(1n), [TOPICS.QPAID, pad(a(3))])],
        [binding('v3-locker'), log(TOPICS.TFB)],
        [binding('p9', JSON.stringify({ poolId: H })), log(TOPICS.FEEBOOKED, words(1n, 0n, 10n, 7n, 3n, 0n, 0n), [TOPICS.FEEBOOKED, H])]
    ];
    for (const [b, l] of vectors)
        assert.ok(postings(l, b).length > 0, l.topics[0]);
    const tracker = { ...binding('tracker'), quote: a(99) };
    assert.equal(postings(log(TOPICS.PAID, words(1n), [TOPICS.PAID, pad(a(3)), pad(a(4))]), tracker)[0]!.asset, a(99));
    assert.throws(() => postings({ ...vectors[12]![1], topics: [TOPICS.FEEBOOKED, H2] }, vectors[12]![0]), /pool/);
    assert.throws(() => postings(log(TOPICS.BURNED, '0x'), binding()), /shape/);
    assert.equal(postings(vectors[0]![1], binding('v3-locker')).length, 0);
});
test('unknown emitters retain raw evidence and publisher cadence survives restart, without fabricated USD', async () => {
    const f = setup(), dir = mkdtempSync(join(tmpdir(), 'ledger-publish-')), path = join(dir, 'data.js');
    try {
        const c = new LedgerCrawler(f.db, { async request() { return { hash: H, timestamp: '0x1' }; }, async getLogs() { return [log()]; } });
        await c.seed();
        await c.tick('fees', 11);
        assert.equal(publish(f.db, path, 100), true);
        let text = readFileSync(path, 'utf8');
        assert.match(text, /"unresolvedEvents":1/);
        assert.match(text, /"usd":null/);
        assert.equal(publish(new LedgerStore(f.store), path, 101), false);
        f.db.bind(binding());
        assert.equal(publish(f.db, path, 1800100), true);
        text = readFileSync(path, 'utf8');
        assert.match(text, /"raw":"7"/);
        assert.match(text, /"resolvedEvents":1/);
    }
    finally {
        f.store.close();
        rmSync(dir, { recursive: true });
    }
});
test('legacy discovery retries incomplete reads and binds actual tracker payout currency', async () => {
    const f = setup(), monitor = new LegacyMonitor(f.db, { async request() { return { hash: H, timestamp: '0x1' }; }, async getLogs() { return []; } }, nullLogger);
    f.db.candidate(a(1));
    let fail = true;
    monitor.reader.read = async (calls) => calls.map(c => { const { functionName } = decodeFunctionData({ abi: DISCOVERY_ABI, data: c.data }); const addresses: Record<string, Address> = { treasury: TREASURY, token: a(2), quoteAsset: USDC, rewardTracker: a(9), payoutAsset: a(99) }; const value = addresses[functionName]; return { success: !!value && !(fail && functionName === 'quoteAsset'), data: value ? encodeFunctionResult({ abi: DISCOVERY_ABI, functionName: functionName as 'treasury', result: value }) : '0x' }; });
    assert.equal((await monitor.discover(11, 10, 0)).resolved, 0);
    assert.equal(f.db.binding(a(1)), undefined);
    fail = false;
    assert.equal((await monitor.discover(11, 10, 30000)).resolved, 1);
    assert.equal(f.db.binding(a(9))!.quote, a(99));
    f.store.close();
});
test('v3 monitor retains raw unknown valuation and isolates balance failures', async () => {
    const f = setup();
    let failed = '';
    const monitor = new V3Monitor(f.db, { async request(method, params) { if (params[0] === failed)
            throw Error('unavailable'); return method === 'eth_getBalance' ? '0x1' : words(0n); }, async getLogs() { return []; } }, nullLogger);
    assert.equal(monitor.seed(10, 0), 59);
    failed = f.store.db.get<{
        emitter: string;
    }>("SELECT emitter FROM ledger_bindings ORDER BY emitter LIMIT 1")!.emitter;
    const result = await monitor.tick(11, 2, 1);
    assert.equal(result.errors.length, 1);
    assert.equal(result.observations.length, 1);
    assert.equal(result.observations[0]!.usd, null);
    assert.equal(result.observations[0]!.nativeRaw, '1');
    f.store.close();
});
test('production RpcPool splits all13 topics and ranges, fails over, and scans both Arc transfer emitters', async () => {
    const { RpcPool } = await import('../src/core/rpc/pool.ts');
    const { FakeEndpoint, FakeClock, fakeNet, CHAIN_ID } = await import('./fakes/arc.ts');
    const clock = new FakeClock(), primary = new FakeEndpoint('https://ledger-primary.test', { rangeLimit: 1000, maxTopics: 4 }), secondary = new FakeEndpoint('https://ledger-secondary.test', { rangeLimit: 100, maxTopics: 4 }), net = fakeNet(primary, secondary);
    let live = false, failed = false;
    const filters: any[] = [];
    const pool = new RpcPool({ chainId: CHAIN_ID, endpoints: [primary, secondary].map((e, i) => ({ url: e.url, priority: i, canSend: false })), now: clock.now, sleep: clock.sleep, random: () => .5, transport: async (url, body, timeout) => {
            const q = JSON.parse(body);
            if (live && !Array.isArray(q) && q.method === 'eth_getBlockByNumber')
                return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: q.id, result: { hash: H, timestamp: '0x1' } }) };
            if (live && !Array.isArray(q) && q.method === 'eth_getLogs') {
                if (url === primary.url && !failed) {
                    failed = true;
                    return { status: 503, body: 'unavailable' };
                }
                const filter = q.params[0];
                filters.push(filter);
                const from = Number(BigInt(filter.fromBlock)), to = Number(BigInt(filter.toBlock));
                const logs = Array.isArray(filter.topics[0]) && filter.topics[0].includes(TOPICS.BURNED) && from <= 11 && to >= 11 ? [{ ...log(), transactionIndex: '0x0' }] : [];
                return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: q.id, result: logs }) };
            }
            return net(url, body, timeout);
        } });
    await pool.start();
    live = true;
    const f = setup(), crawler = new LedgerCrawler(f.db, pool);
    await crawler.seed();
    await crawler.tick('fees', 1500, 2000);
    await crawler.tick('treasury-transfers', 11);
    assert.ok(failed);
    assert.equal(crawler.head('fees')!.block, 1500);
    assert.equal(f.store.db.get<{
        n: number;
    }>("SELECT count(*) n FROM ledger_logs WHERE stream='fees'")!.n, 1);
    const feeFilters = filters.filter(f => Array.isArray(f.topics[0]));
    assert.ok(feeFilters.length > 4);
    assert.ok(feeFilters.every(f => f.topics[0].length <= 4));
    assert.equal(new Set(feeFilters.flatMap(f => f.topics[0])).size, 13);
    assert.deepEqual(filters.find(f => f.address)?.address, [USDC, NATIVE]);
    f.store.close();
});
test('publisher resolves P9 pool+hook for shared hook without conflating two launch quotes', async () => {
    const f = setup(), dir = mkdtempSync(join(tmpdir(), 'ledger-p9-'));
    try {
        for (const [i, poolId, quote] of [[0, H, USDC], [1, H2, a(90)]] as const) {
            const record = { token: a(10 + i), hook: a(1), quote, poolId };
            f.store.db.run('INSERT INTO p9_launches VALUES(?,?,?,?,?,?)', a(20), i, record.token, poolId, JSON.stringify(record), 10);
        }
        const logs = [H, H2].map((pool, i) => ({ ...log(TOPICS.FEEBOOKED, words(1n, 0n, 10n, 7n, 3n, 0n, 0n), [TOPICS.FEEBOOKED, pool]), logIndex: toHex(i) }));
        const c = new LedgerCrawler(f.db, { async request() { return { hash: H, timestamp: '0x1' }; }, async getLogs() { return logs; } });
        await c.seed();
        await c.tick('fees', 11);
        const path = join(dir, 'data.js');
        publish(f.db, path, 1);
        const data = JSON.parse(readFileSync(path, 'utf8').replace(/^window.ARGUS_DATA = /, '').replace(/;\n$/, ''));
        assert.equal(data.counts.resolvedEvents, 2);
        assert.equal(data.incrementalRawTotals.filter((r: any) => r.category === 'p9-fee-booked').length, 2);
    }
    finally {
        f.store.close();
        rmSync(dir, { recursive: true });
    }
});
test('legacy bucket reads retain raw units, token order, unknowns and informational principal', async () => {
    const f = setup(), monitor = new LegacyMonitor(f.db, { async request(_m, p) { const call = p[0] as any; const decoded = decodeFunctionData({ abi: DISCOVERY_ABI, data: call.data }); if (decoded.functionName === 'collect')
            return words(8n, 9n); if (decoded.functionName === 'payoutAsset')
            return pad(a(77)); return words(500n); }, async getLogs() { return []; } }, nullLogger);
    monitor.reader.read = async (calls) => calls.map(c => { const decoded = decodeFunctionData({ abi: DISCOVERY_ABI, data: c.data }); const values: Record<string, bigint | Address> = { creator: a(3), locker: a(4), rewardTracker: a(5), accountedQuote6: 20n, accountedToken18: 10n, pendingPrincipalQuote6: 1000n, claimableQuote6: 4n, claimableToken18: 5n }; const value = values[decoded.functionName]; return { success: value !== undefined, data: typeof value === 'string' ? pad(value) : words(value ?? 0n) }; });
    const result = await monitor.buckets(binding(), 11, ['100', '200']);
    assert.equal(result.unallocatedQuoteRaw, '180');
    assert.equal(result.unallocatedTokenRaw, '90');
    assert.equal(result.collectQuoteRaw, '9');
    assert.equal(result.collectTokenRaw, '8');
    assert.equal(result.creatorQuoteRaw, '4');
    assert.equal(result.holderReserveRaw, '500');
    assert.equal(result.parkedPrincipalQuoteRaw, '1000');
    assert.equal(result.parkedPrincipalIsBacklog, false);
    monitor.reader.read = async (calls) => calls.map(() => ({ success: false, data: '0x' }));
    const unknown = await monitor.buckets(binding(), 11, ['100', '200']);
    assert.equal(unknown.unallocatedQuoteRaw, null);
    assert.equal(unknown.collectQuoteRaw, null);
    assert.equal(unknown.creatorQuoteRaw, null);
    f.store.close();
});
test('failed publication cannot consume30-minute publish slot or replace existing good file', () => {
    const f = setup(), dir = mkdtempSync(join(tmpdir(), 'ledger-write-'));
    try {
        assert.throws(() => publish(f.db, dir, 100));
        const path = join(dir, 'data.js');
        assert.equal(publish(f.db, path, 101), true);
        const old = readFileSync(path, 'utf8');
        assert.equal(publish(f.db, path, 102), false);
        assert.equal(readFileSync(path, 'utf8'), old);
    }
    finally {
        f.store.close();
        rmSync(dir, { recursive: true });
    }
});
test('reorg invalidates dynamic roots and aliases for canonical asset rebinding', async () => {
    const f = setup(); let fork = false;
    const c = new LedgerCrawler(f.db, { async request(_m,p) { return { hash: fork && p[0] !== '0xa' ? H2 : H, timestamp:'0x1' }; }, async getLogs() { return [{...log(),blockHash:fork?H2:H}]; } });
    await c.seed(); await c.tick('fees',11);
    f.db.bind(binding()); f.db.bind({...binding('tracker'),emitter:a(9),parent:a(1)});
    fork=true; await c.tick('fees',11);
    assert.equal(f.db.binding(a(1)),undefined); assert.equal(f.db.binding(a(9)),undefined);
    assert.equal(f.store.db.all('SELECT * FROM ledger_candidates').length,2);
    assert.throws(()=>f.db.assertPublishable(),/coverage invalid/);
    await c.tick('fees',11);
    f.db.bind({...binding(),quote:a(99)});
    f.db.bind({...binding('tracker'),emitter:a(9),parent:a(1),quote:a(98)});
    assert.equal(f.db.binding(a(1))!.quote,a(99)); assert.equal(f.db.binding(a(9))!.quote,a(98));
    f.db.assertPublishable(); f.store.close();
});
test('baseline refusal persists publication block across runtime recreation and force', async () => {
    const f=setup(),dir=mkdtempSync(join(tmpdir(),'ledger-invalid-')),path=join(dir,'data.js'); let fork=false;
    const c=new LedgerCrawler(f.db,{async request(){return {hash:fork?H2:H,timestamp:'0x1'};},async getLogs(){return [log()];}});
    try {
        await c.seed(); await c.tick('fees',11); f.db.bind(binding()); publish(f.db,path,100);
        const before=readFileSync(path,'utf8'); fork=true;
        await assert.rejects(c.tick('fees',12),/baseline/);
        assert.throws(()=>publish(new LedgerStore(f.store),path,1800100,true),/coverage invalid/);
        assert.equal(readFileSync(path,'utf8'),before);
        fork=false; await c.tick('fees',11); assert.equal(publish(f.db,path,1800100),true);
    } finally { f.store.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('discovery reorg between binding reads refuses both root and alias atomically', async () => {
    const f=setup(); let headers=0;
    const monitor=new LegacyMonitor(f.db,{async request(){return {hash:++headers===1?H:H2,timestamp:'0x1'};},async getLogs(){return[];}},nullLogger);
    f.db.candidate(a(1));
    monitor.reader.read=async calls=>calls.map(c=>{const {functionName}=decodeFunctionData({abi:DISCOVERY_ABI,data:c.data});const values:Record<string,Address>={treasury:TREASURY,token:a(2),quoteAsset:USDC,rewardTracker:a(9),payoutAsset:a(99)};const v=values[functionName];return {success:!!v,data:v?encodeFunctionResult({abi:DISCOVERY_ABI,functionName:'treasury',result:v}):'0x'};});
    const result=await monitor.discover(11,10,0);assert.equal(result.resolved,0);assert.match(result.errors[0]!.error,/pin changed/);
    assert.equal(f.db.binding(a(1)),undefined);assert.equal(f.db.binding(a(9)),undefined);f.store.close();
});
