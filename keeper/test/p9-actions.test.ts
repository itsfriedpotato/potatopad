import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Simulator, createP9Verifier } from '../src/modules/p9/simulation.ts';
import { event } from '../src/modules/p9/abi.ts';
import { p9Action, p9Verifier, verifyP9 } from '../src/modules/p9/receipts.ts';
import { nativeTopup, nativeTopupVerifier } from '../src/core/topup/index.ts';
import { GasPlanner } from '../src/core/gas/index.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, W = a(99), TOKEN = a(1), ESC = a(2), EX = a(3);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: ESC, locker: a(5), quote: a(6), poolId: H, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: EX, router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };
function log(contract: Parameters<typeof event>[0], name: string, args: Record<string, unknown>, address: Address): Log {
    const e = event(contract, name);
    return { address, topics: encodeEventTopics({ abi: [e], eventName: name, args }) as Hex[], data: encodeAbiParameters(e.inputs.filter(i => !i.indexed), e.inputs.filter(i => !i.indexed).map(i => args[i.name!])), blockNumber: '0xa' };
}
console.log('GK13 source population: 11 pinned production ABIs,18 declared action kinds,2 crank groups,4 skip reasons. No deployed P9 address: synthetic behavior tests only. Native transfer integration uses local Anvil only.');
test('creator epoch is bound before signing even though payout event omits epoch',()=>{
    for(const kind of ['claimCreatorLeg','claimCreatorEpoch'] as const){
        const args=kind==='claimCreatorLeg'?[2n,0n]:[2n];
        const action=p9Action(kind,ESC,args,'epoch-two',{token:TOKEN,leg:0n,payee:a(20),caller:W});
        p9Verifier.validate(action,W);
        const changed=p9Action(kind,ESC,kind==='claimCreatorLeg'?[3n,0n]:[3n],'epoch-three',{token:TOKEN,leg:0n,payee:a(20),caller:W});
        assert.throws(()=>p9Verifier.validate({...action,data:changed.data},W),/epoch mismatch/);
    }
    const current=p9Action('claimCreator',ESC,[],'current',{token:TOKEN,leg:0n,payee:a(20),caller:W});
    const historical=p9Action('claimCreatorEpoch',ESC,[3n],'historical',{token:TOKEN,leg:0n,payee:a(20),caller:W});
    assert.throws(()=>p9Verifier.validate({...current,data:historical.data},W),/overload mismatch/);
});
test('persisted discovery index/pool/token uniqueness, atomic cursor and no lost sold-out holders', () => {
    const s = Store.open(':memory:'), store = new P9Store(s);
    store.savePage(a(9), 0n, 2n, [launch], 10n, H);
    assert.equal(store.cursor(a(9)), 1n);
    assert.deepEqual(store.launches(), [launch]);
    assert.throws(() => store.savePage(a(9), 1n, 2n, [launch], 10n, H));
    assert.equal(store.cursor(a(9)), 1n);
    const incoming = log('Token', 'Transfer', { from: zeroAddress, to: a(20), value: 100n }, TOKEN);
    const outgoing = log('Token', 'Transfer', { from: a(20), to: a(21), value: 100n }, TOKEN);
    store.applyTransfers(TOKEN, 10n, 10n, H, [incoming, outgoing], 10n);
    assert.deepEqual(store.holders(TOKEN), [a(20), a(21)]);
    assert.throws(() => store.applyTransfers(TOKEN, 10n, 11n, H, [], 10n), /contiguous/);
    assert.throws(() => store.applyTransfers(TOKEN, 11n, 11n, H, [{ ...incoming, blockNumber: '0xb', removed: true }], 10n));
    assert.equal(store.scan(TOKEN)!.block, 10);
    s.close();
});
test('P9 receipt recognizes skipped group/reason but never completes it; exact calldata identities required', () => {
    const action = p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN });
    p9Verifier.validate(action, W);
    for (let reason = 0; reason < 4; reason++) {
        const receipt = { status: '0x1', blockNumber: '0xa', logs: [log('LaneExecutor', 'CrankSkipped', { token: TOKEN, group: 0, reason }, EX)] };
        const v = verifyP9(receipt, JSON.parse(JSON.stringify(action.proof)), 'crankBuy');
        assert.equal(v.verdict, 'no-proof');
        assert.deepEqual(v.unproved, ['buy']);
        assert.deepEqual(v.details, [{ target: 'buy', status: 'skipped', group: 0, reason }]);
    }
    const rc = { status: '0x1', blockNumber: '0xa', logs: [log('LaneExecutor', 'Cranked', { token: TOKEN, group: 0, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n }, EX)] };
    assert.equal(verifyP9(rc, action.proof, 'crankBuy').verdict, 'proved');
    assert.throws(() => p9Verifier.validate({ ...action, data: p9Action('crankBuy', EX, [a(88)], 'buy', { token: TOKEN }).data }, W), /argument/);
    assert.throws(() => p9Verifier.validate({ ...action, value: 1n }, W), /value/);
});
test('creator semantic proof survives serialization, checks caller/leg and rejects either activity flag', () => {
    const action = p9Action('claimCreatorLeg', ESC, [3n, 2n], 'creator', { token: TOKEN, leg: 2n, payee: a(20), caller: W });
    p9Verifier.validate(action, W);
    const args = { token: TOKEN, leg: 2n, payee: a(20), caller: W, amount: 2n, selfActive: false, byCreatorOfRecord: false };
    for (const flag of ['none', 'selfActive', 'byCreatorOfRecord']) {
        const logs = [log('Escrow', 'CreatorClaimed', { ...args, ...(flag === 'none' ? {} : { [flag]: true }) }, ESC)];
        assert.equal(verifyP9({ status: '0x1', blockNumber: '0xa', logs }, action.proof, action.kind).verdict, flag === 'none' ? 'proved' : 'no-proof');
    }
    assert.throws(() => p9Verifier.validate(action, a(98)), /caller/);
});
function fixture(values: Record<string, unknown> = {}) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.call = async <T>(...[_c, _to, name, args, _block]: Parameters<P9Reader["call"]>): Promise<T> => {
        if (name === 'legOwed')
            return [a(20), 10000, 10n] as T;
        if (name === 'epochInfo')
            return [0, 10n, [a(20)], [10000]] as T;
        return (values[name] ?? ({ creatorOfRecord: a(22), payeesOf: [a(20)], currentEpoch: 2n, isExcluded: false, pendingOf: 10n }[name as string])) as T;
    };
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } });
    return { s, store, reader, planner };
}
test('R-CR-7 startup/pass guard rejects creator/current or historical payee; closed epochs rotate', async () => {
    const f = fixture();
    await f.planner.assertWallets([launch], 10n);
    const page = await f.planner.creators(launch, W, 10n, 0n);
    assert.equal(page.actions.length, 2);
    assert.equal(page.nextEpoch, 2n);
    assert.equal((await f.planner.creators(launch, W, 10n, 2n)).nextEpoch, 0n);
    const old = f.reader.call;
    f.reader.call = async <T>(...[c, t, n, a, b]: Parameters<P9Reader["call"]>) => n === 'creatorOfRecord' ? W as T : old(c, t, n, a, b);
    await assert.rejects(f.planner.assertWallets([launch], 10n), /R-CR-7/);
    f.s.close();
});
test('dividends include zero-balance ex-holders by pendingOf and never read balanceOf', async () => {
    const f = fixture();
    const actions = await f.planner.dividends(launch, W, 10n, [a(20)]);
    assert.equal(actions.length, 1);
    const old = f.reader.call;
    f.reader.call = async <T>(...[c, t, n, a, b]: Parameters<P9Reader["call"]>) => n === 'isExcluded' ? true as T : old(c, t, n, a, b);
    assert.equal((await f.planner.dividends(launch, W, 10n, [a(20)])).length, 0);
    f.s.close();
});
test('skip scheduling RATE exact boundary, BUCKET ceil refill, ROOM and DUST next head', () => {
    const f = fixture();
    f.planner.reschedule(TOKEN, 0, 1, 100n, 95n, 1n, 2n);
    assert.equal(f.store.due(TOKEN, 0, 104n), false);
    assert.equal(f.store.due(TOKEN, 0, 105n), true);
    f.planner.reschedule(TOKEN, 0, 3, 100n, 0n, 1n, 3n);
    assert.equal(f.store.due(TOKEN, 0, 899n), false);
    assert.equal(f.store.due(TOKEN, 0, 900n), true);
    for (const r of [0, 2]) {
        f.planner.reschedule(TOKEN, 1, r, 100n, 0n, 0n, 0n);
        assert.equal(f.store.due(TOKEN, 1, 100n), false);
        assert.equal(f.store.due(TOKEN, 1, 101n), true);
    }
    assert.throws(() => f.planner.reschedule(TOKEN, 0, 9, 100n, 0n, 0n, 0n));
    f.s.close();
});
test('expiry uses PENDING=1 and each application snapshotted lapse', async () => {
    const f = fixture({ pendingOf: [1n], applicationOf: { token: TOKEN, status: 1, appliedAt: 100n, snap: { lapse: 20n } } });
    assert.equal((await f.planner.desk(launch, 10n, 119n)).length, 0);
    assert.equal((await f.planner.desk(launch, 10n, 120n)).length, 1);
    f.s.close();
});
test('simulation enforces exact next-block result and complete logs; no eth_call fallback', async () => {
    const action = p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN });
    let method = '';
    let overrides: unknown;
    const simulator = new P9Simulator({ async request<T>(m: string, p: unknown[] = []) { method = m; if (m === 'eth_getBlockByNumber') { assert.equal(p![0], '0xa', 'the pinned parent header'); return { timestamp: '0x64' } as T; } assert.equal(p![1], '0xa');
        overrides = (p![0] as { blockStateCalls: { blockOverrides: unknown }[] }).blockStateCalls[0]!.blockOverrides; return [{ number: '0xb', calls: [{ status: '0x1', logs: [] }] }] as T; } }, 1000000n);
    assert.equal((await simulator.simulate(action, W, 10n)).blockNumber, '0xb');
    assert.equal(method, 'eth_simulateV1');
    // KEEP-35: the simulated block's number and timestamp are explicit: parent + 1, parent's time + 1 s (0x64 + 1).
    assert.deepEqual(overrides, { number: '0xb', time: '0x65' });
    await assert.rejects(new P9Simulator({ async request<T>(m: string) { return (m === 'eth_getBlockByNumber' ? { timestamp: '0x64' } : []) as T; } }, 100n).simulate(action, W, 10n), /partial/);
    await assert.rejects(new P9Simulator({ async request<T>() { return null as T; } }, 100n).simulate(action, W, 10n), /timestamp/, 'no header, no simulation');
});
test('native topup cannot disguise calldata/recipient/value; gas reserves value plus floor', async () => {
    const action = nativeTopup(a(20), 100n);
    nativeTopupVerifier.validate(action, W);
    assert.throws(() => nativeTopupVerifier.validate({ ...action, value: 101n }, W));
    assert.throws(() => nativeTopupVerifier.validate({ ...action, data: '0x1234' }, W));
    let value: unknown;
    const gas = new GasPlanner({ async request<T>(m: string, p: unknown[] = []) { if (m === 'eth_call') {
            value = (p![0] as {
                value: string;
            }).value;
            return '0x' as T;
        } if (m === 'eth_createAccessList')
            return { accessList: [], gasUsed: '0x64' } as T; return (m === 'eth_gasPrice' ? '0x1' : '0xfa') as T; } }, { maxGas: 1000n, maxGasPriceWei: 10n, marginPct: 100, headroomPct: 100, balanceFloorWei: 50n });
    const plan = await gas.plan({ from: W, to: a(20), data: '0x', value: 75n });
    assert.equal(plan.balance, 250n);
    assert.equal(value, '0x4b');
    await assert.rejects(gas.plan({ from: W, to: a(20), data: '0x', value: 76n }), /floor/);
});
test('H22: holder follower rescans canonical history after a hash change, keeping membership; scans bounded chunks', async () => {
    const { getRuntime } = await import('../src/core/api/observations.ts');
    const f = fixture();
    const m = new P9Module(f.planner);
    let altered = false;
    const ranges: string[] = [];
    const H2 = ('0x' + '22'.repeat(32)) as Hex;
    const orphan = log('Token', 'Transfer', { from: zeroAddress, to: a(20), value: 1n }, TOKEN);
    const canonical = log('Token', 'Transfer', { from: zeroAddress, to: a(21), value: 1n }, TOKEN);
    f.reader.rpc.request = async <T>(method: string, params: unknown[] = []) => {
        if (method === 'eth_getBlockByNumber')
            return { hash: altered ? H2 : H, timestamp: '0x64' } as T;
        if (method === 'eth_getLogs') {
            const q = params[0] as { fromBlock: string; toBlock: string };
            ranges.push(`${BigInt(q.fromBlock)}-${BigInt(q.toBlock)}`);
            return (BigInt(q.fromBlock) === 10n ? [altered ? { ...canonical, blockNumber: '0xa' } : { ...orphan, blockNumber: '0xa' }] : []) as T;
        }
        throw Error('unexpected');
    };
    await m.followHolders(launch, 10n, 12n, 2n);
    assert.deepEqual(ranges, ['10-11', '12-12']);
    assert.deepEqual(f.store.holders(TOKEN), [a(20)]);
    altered = true;
    await assert.rejects(m.followHolders(launch, 10n, 11n), /regressed/, 'a lagging head is not a reorg');
    await m.followHolders(launch, 10n, 13n, 2n);
    assert.deepEqual(ranges.slice(2), ['10-11', '12-13'], 'rescan from the deployment block, not from the orphaned cursor');
    assert.deepEqual({ ...f.store.scan(TOKEN) }, { block: 13, block_hash: H2 });
    assert.deepEqual(f.store.holders(TOKEN), [a(20), a(21)], 'orphaned holder kept, canonical holder added');
    assert.equal(getRuntime<{ times: number[] }>(f.s, `p9:reorg:holders:${TOKEN}`)!.times.length, 1);
    assert.equal(f.s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=? AND state='firing'", `p9-reorg:holders:${TOKEN}`)!.severity, 'warn');
    // Repeated recoveries (e.g. failover endpoints on different forks) fail closed before deleting anything.
    const hashes = ['0x' + '33'.repeat(32), '0x' + '44'.repeat(32), '0x' + '55'.repeat(32)] as Hex[];
    for (const [i, h] of hashes.entries()) {
        f.reader.rpc.request = async <T>(method: string) => (method === 'eth_getBlockByNumber' ? { hash: h, timestamp: '0x64' } : []) as T;
        if (i < 2) await m.followHolders(launch, 10n, 13n, 2n);
        else await assert.rejects(m.followHolders(launch, 10n, 13n, 2n), /repeated holders reorg recovery/);
    }
    assert.equal(f.store.scan(TOKEN)!.block_hash, hashes[1], 'the refused recovery deleted nothing');
    assert.equal(f.s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=?", `p9-reorg-loop:holders:${TOKEN}`)!.severity, 'critical');
    f.s.close();
});
test('H22: discovery re-anchors after a reorg that left every persisted launch unchanged; a head change inside re-anchoring refuses', async () => {
    const { getRuntime } = await import('../src/core/api/observations.ts');
    const f = fixture();
    const m = new P9Module(f.planner);
    const H2 = ('0x' + '22'.repeat(32)) as Hex, second = { ...launch, token: a(41), poolId: ('0x' + '33'.repeat(32)) as Hex, escrow: a(42) };
    let hash: Hex = H, registry: Launch[] = [launch], reads = 0;
    m.header = async () => ({ hash, timestamp: '0x64' });
    f.reader.discover = async (block, start = 0n, limit = 100) => {
        reads++;
        const end = Math.min(registry.length, Number(start) + limit);
        return { status: 'configured' as const, total: BigInt(registry.length), next: BigInt(end), launches: registry.slice(Number(start), end), block };
    };
    await m.discover(10n);
    assert.deepEqual({ ...f.store.anchor(f.reader.portal!) }, { block: 10, block_hash: H.toLowerCase() });
    // Same registry, new canonical hash: verify the prefix, move the anchor, then page onwards.
    hash = H2;
    registry = [launch, second];
    await m.discover(11n);
    assert.deepEqual({ ...f.store.anchor(f.reader.portal!) }, { block: 11, block_hash: H2.toLowerCase() });
    assert.deepEqual(f.store.launches().map(l => l.token), [TOKEN, a(41)]);
    assert.equal(getRuntime<{ last: { verified: number } }>(f.s, `p9:reorg:discovery:${f.reader.portal!}`)!.last.verified, 1);
    // A launch the canonical chain replaced or removed is quarantined since H22c: test/h22c-p9-quarantine.test.ts.
    // The head itself changes while re-anchoring: refuse, keep the old anchor.
    registry = [launch, second];
    let calls = 0;
    const before = reads;
    // Block 11 is orphaned (new hash) AND block 13 changes between the two reads inside reanchor.
    m.header = async (b: bigint) => ({ hash: (b === 11n ? '0x' + '88'.repeat(32) : '0x' + (calls++ === 0 ? '66' : '77').repeat(32)) as Hex, timestamp: '0x64' });
    await assert.rejects(m.discover(13n), /discovery block changed/);
    assert.equal(reads - before, 1, 'the failure came from inside reanchor, after its registry read');
    assert.equal(calls, 2);
    assert.deepEqual({ ...f.store.anchor(f.reader.portal!) }, { block: 11, block_hash: H2.toLowerCase() });
    f.s.close();
});

test('basket treasury withdraws constituent allocations even with zero basket balance', async () => {
    const f = fixture({ owedTreasury: 0n, poolForfeitOwed: 0n, dividendSurplusOwed: 0n,
        poolManager: a(40), allocated: 0n, kind: 1, basketParts: [[a(30)], [1n]] });
    const old = f.reader.call;
    f.reader.call = async <T>(...[c, t, n, args, b]: Parameters<P9Reader['call']>) =>
        n === 'pending' ? (args[1] === a(30) && args[0] === 1 ? 10n : 0n) as T : old(c, t, n, args, b);
    f.planner.external = async <T>() => 0n as T;
    (f.planner.policy.floorRaw as Record<string, bigint>)[a(30)] = 2n;
    const actions = await f.planner.treasury(launch, 10n);
    assert.equal(actions.length, 1);
    assert.equal(actions[0]!.targets[0], `router:withdraw:1:${a(30)}`);
    p9Verifier.validate(actions[0]!, W);
    f.s.close();
});
test('production P9 verifier simulates exact final gas and refuses semantic skips', async () => {
    const action = p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN });
    let gasSeen = '', reason = false;
    const rpc = { async request<T>(method: string, params?: unknown[]) {
        if (method === 'eth_blockNumber') return '0xa' as T;
        if (method === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T;
        const payload = params![0] as { blockStateCalls: { calls: { gas: string }[] }[] };
        gasSeen = payload.blockStateCalls[0]!.calls[0]!.gas;
        const logs = reason ? [log('LaneExecutor', 'CrankSkipped', { token: TOKEN, group: 0, reason: 2 }, EX)] :
            [log('LaneExecutor', 'Cranked', { token: TOKEN, group: 0, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n }, EX)];
        return [{ number: '0xb', calls: [{ status: '0x1', logs }] }] as T;
    } };
    const verifier = createP9Verifier(rpc);
    await verifier.preflight!(action, W, 123456n);
    assert.equal(gasSeen, '0x1e240');
    reason = true;
    await assert.rejects(verifier.preflight!(action, W, 123456n), /did not prove/);
});

test('P9 runtime requires explicit deployment bindings and constituent floors', () => {
    const s = Store.open(':memory:');
    const params = { portal: a(80), ...addresses, deploymentBlock: '10', floorRaw: { [launch.quote]: '1' } };
    const input = { rpc: { async request<T>() { throw Error('config must not read RPC'); return undefined as T; } }, store: s, params, wallets: [W], maxGas: 1000000n };
    const runtime = createP9Runtime(input);
    assert.equal(runtime.deploymentBlock, 10n);
    assert.equal(runtime.reader.portal, a(80));
    assert.ok(runtime.verifier.preflight);
    assert.throws(() => createP9Runtime({ ...input, params: { ...params, deploymentBlock: 10 } }), /decimal string/);
    assert.throws(() => createP9Runtime({ ...input, params: { ...params, router: zeroAddress } }), /router/);
    assert.throws(() => createP9Runtime({ ...input, params: { ...params, typo: 1 } }), /unknown/);
    assert.throws(() => createP9Runtime({ ...input, params: { ...params, floorRaw: { [launch.quote]: '0' } } }), /positive/);
    s.close();
});

test('included crank scheduling recovers after restart and older late receipts cannot regress it',async()=>{
    const {reconcileP9Receipts}=await import('../src/modules/p9/operations.ts');
    const {Journal}=await import('../src/core/journal/index.ts');
    const f=fixture(), module=new P9Module(f.planner);
    f.store.savePage(a(9),0n,1n,[launch],10n,H);
    const journal=new Journal(f.s,31337);
    const action=p9Action('crankBuy',EX,[TOKEN],'buy',{token:TOKEN});
    const insert=(n:number)=>journal.insert({wallet:a(99+n),nonce:n,hash:('0x'+String(n+1).padStart(64,'0')),raw:'0x01',targets:action.targets,module:'p9',kind:action.kind,actionId:`recover:${n}`,to:EX,data:action.data,gas:100000n,gasPrice:1n,proof:action.proof});
    const old=insert(0),newer=insert(1);
    journal.markIncluded(newer,20,1,'proved',{proved:['buy'],unproved:[]});
    let calls=0;
    module.planner.reader.rpc.request=async<T>()=>{calls++;return {transactionHash:'0x'+String(2).padStart(64,'0'),status:'0x1',blockNumber:'0x14',logs:[log('LaneExecutor','Cranked',{token:TOKEN,group:0,refTick:0,anchorTickUp:0,bucketCharge:1n,bucketLevel:2n},EX)]} as T;};
    assert.equal(await reconcileP9Receipts(f.s,module),1);
    assert.equal(f.store.due(TOKEN,0,29n),false);
    assert.equal(f.store.due(TOKEN,0,30n),true);
    assert.equal(await reconcileP9Receipts(f.s,module),0);
    journal.markIncluded(old,10,1,'proved',{proved:['buy'],unproved:[]});
    assert.equal(await reconcileP9Receipts(f.s,module),1);
    assert.equal(calls,1);
    assert.equal(f.store.due(TOKEN,0,29n),false);
    f.s.close();
});

test('step 3b (F-2): a receipt that cannot be reconciled holds the high-water mark below itself and is retried',async()=>{
    const {reconcileP9Receipts}=await import('../src/modules/p9/operations.ts');
    const {Journal}=await import('../src/core/journal/index.ts');
    const f=fixture(), module=new P9Module(f.planner);
    f.store.savePage(a(9),0n,1n,[launch],10n,H);
    const journal=new Journal(f.s,31337);
    const action=p9Action('crankBuy',EX,[TOKEN],'buy',{token:TOKEN});
    const insert=(n:number)=>journal.insert({wallet:a(99+n),nonce:n,hash:('0x'+String(n+1).padStart(64,'0')),raw:'0x01',targets:action.targets,module:'p9',kind:action.kind,actionId:`hold:${n}`,to:EX,data:action.data,gas:100000n,gasPrice:1n,proof:action.proof});
    const old=insert(0),newer=insert(1);
    journal.markIncluded(old,10,1,'proved',{proved:['buy'],unproved:[]});
    journal.markIncluded(newer,20,1,'proved',{proved:['buy'],unproved:[]});
    let down=true;
    module.planner.reader.rpc.request=async<T>(_m:string,params:unknown[]=[])=>{
        if(down&&params[0]===('0x'+String(1).padStart(64,'0')))throw Error('receipt endpoint down');
        return {transactionHash:params[0],status:'0x1',blockNumber:params[0]===('0x'+String(1).padStart(64,'0'))?'0xa':'0x14',logs:[log('LaneExecutor','Cranked',{token:TOKEN,group:0,refTick:0,anchorTickUp:0,bucketCharge:1n,bucketLevel:2n},EX)]} as T;};
    assert.equal(await reconcileP9Receipts(f.s,module),1,'the newer row is processed; the older one fails');
    down=false;
    assert.equal(await reconcileP9Receipts(f.s,module),1,'the failed row is retried on the next pass, not skipped by the mark');
    assert.equal(await reconcileP9Receipts(f.s,module),0);
    f.s.close();
});

test('P9 status keeps five escrow lanes (lane removal: no lock) exact and separated by quote; partial/stale totals stay unknown',async()=>{
    const {observeP9Lanes,p9Snapshot,recordP9Plan}=await import('../src/modules/p9/status.ts');
    const {setRuntime}=await import('../src/core/api/observations.ts');
    const f=fixture({creatorAccrued:10n,creatorDrawn:3n,laneAccrued:20n,dividendSpent:5n,laneBudget:9007199254740993n,owedTreasury:2n});
    const module=new P9Module(f.planner);
    const other={...launch,token:a(2),escrow:a(50),poolId:('0x'+'22'.repeat(32)) as Hex,quote:a(60)};
    f.store.savePage(a(9),0n,2n,[launch,other],10n,H);
    setRuntime(f.s,'p9:registry-expected',2);
    await observeP9Lanes(module,launch,10n,100);
    assert.equal(p9Snapshot(f.s,module,100).escrowRawByQuote,null);
    await observeP9Lanes(module,other,10n,100);
    const snapshot=p9Snapshot(f.s,module,100);
    assert.equal(snapshot.escrowRawByQuote![launch.quote]!.burn,'9007199254740993');
    assert.deepEqual(Object.keys(snapshot.escrowRawByQuote![launch.quote]!),['creator','burn','dividends','liquidity','treasury']);
    assert.equal(snapshot.escrowRawByQuote![other.quote]!.creator,'7');
    assert.equal(snapshot.escrowRawByQuote![launch.quote]!.dividends,'15');
    assert.equal(snapshot.creatorCredit,null);
    assert.equal(snapshot.targetsKnown,false);
    recordP9Plan(f.s,launch.token,['ready-before-send'],100);
    recordP9Plan(f.s,other.token,[],100);
    assert.equal(p9Snapshot(f.s,module,100).targets,1);
    assert.equal(p9Snapshot(f.s,module,100).targetsKnown,true);
    assert.equal(p9Snapshot(f.s,module,3600101).targetsKnown,false);
    assert.equal(p9Snapshot(f.s,module,3600101).targets,1);
    const {evaluateAlerts}=await import('../src/core/alerts/engine.ts');
    const {recordSnapshot,status}=await import('../src/core/api/status.ts');
    const {nullLogger}=await import('../src/core/log/index.ts');
    for(const now of [100,900100]){
        recordSnapshot(f.s,{portals:[p9Snapshot(f.s,module,now)],wallets:[],dailyBurnUsd:null},now);
        evaluateAlerts(f.s,nullLogger,status(f.s,[],now),now);
    }
    assert.equal(f.s.db.get<{state:string}>("SELECT state FROM alerts WHERE key='send-idle'")!.state,'firing');
    recordP9Plan(f.s,launch.token,[],900100,['ready-before-send']);
    assert.equal(p9Snapshot(f.s,module,900100).targetsKnown,false);
    assert.equal(p9Snapshot(f.s,module,900100).targets,1);
    assert.equal(p9Snapshot(f.s,module,3600101).escrowRawByQuote,null);
    f.s.close();
});

test('P9 event binding and full reconciliation persist every launch before cursor recovery',async()=>{
    const {HeadFollower}=await import('../src/core/follower/index.ts');
    const {p9Follower}=await import('../src/modules/p9/follower.ts');
    const {reconcileP9}=await import('../src/modules/p9/reconcile.ts');
    const {getRuntime,setRuntime}=await import('../src/core/api/observations.ts');
    const f=fixture({creatorAccrued:10n,creatorDrawn:3n,laneAccrued:20n,dividendSpent:5n,laneBudget:1n,owedTreasury:2n});
    f.store.savePage(a(9),0n,1n,[launch],10n,H);
    const module=new P9Module(f.planner);module.header=async()=>({hash:H,timestamp:'0xa'});
    const binding=p9Follower(module,a(80),()=>{});binding.watches();
    const booked=log('TaxHook','FeeBooked',{poolId:H,isBuy:true,exactInput:true,fee:1n,toEscrow:1n,toRouter:0n,reclassified:0n,surcharge:0n},launch.hook);
    const asRpc={...booked,blockNumber:'0xa',blockHash:H,transactionHash:H,transactionIndex:'0x0',logIndex:'0x0',removed:false};
    assert.deepEqual(binding.tokens(asRpc),[TOKEN]);assert.deepEqual(binding.tokens({...asRpc,address:a(81)}),[]);
    const rpc={async request<T>(){return {hash:H} as T;},async getLogs(){return [];}};
    const follower=new HeadFollower(f.s,rpc,binding);
    f.reader.discover=async(block)=>({status:'configured' as const,total:1n,next:1n,launches:[launch],block});
    setRuntime(f.s,'p9:head-gap',true);
    assert.equal(await reconcileP9(module,follower,10n,100),true);
    assert.equal(getRuntime(f.s,'p9:head-gap'),false);assert.equal(follower.pending().length,1);
    assert.equal(await reconcileP9(module,follower,11n,101),false);
    setRuntime(f.s,'p9:head-gap',true);
    f.reader.discover=async(block)=>({status:'configured' as const,total:1n,next:1n,launches:[{...launch,escrow:a(99)}],block});
    await assert.rejects(reconcileP9(module,follower,11n,102),/immutable/);
    assert.equal(getRuntime(f.s,'p9:head-gap'),true);
    assert.equal(getRuntime<{block:number}>(f.s,'head:p9')!.block,10);
    f.s.close();
});
test('H22: discovery re-anchor is rate limited before moving the anchor; a stepped-back clock cannot reset the count', async () => {
    const { admitReorgRecovery, REORG_RECOVERY_WINDOW_MS } = await import('../src/modules/p9/reorg.ts');
    const f = fixture();
    const m = new P9Module(f.planner);
    let hash = '11';
    m.header = async () => ({ hash: ('0x' + hash.repeat(32)) as Hex, timestamp: '0x64' });
    f.reader.discover = async (block, start = 0n) => ({ status: 'configured' as const, total: 1n, next: 1n, launches: start === 0n ? [launch] : [], block });
    await m.discover(10n);
    for (const h of ['22', '33', '44']) { hash = h; await m.discover(11n); }
    hash = '55';
    await assert.rejects(m.discover(12n), /discovery reorg recovery refused/);
    assert.deepEqual({ ...f.store.anchor(f.reader.portal!) }, { block: 11, block_hash: '0x' + '44'.repeat(32) });
    assert.equal(f.s.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key=? AND state='firing'", `p9-reorg-loop:discovery:${f.reader.portal!}`)!.severity, 'critical');
    // Clock: three recoveries "in the future", then the clock steps back 100 ms: still refused.
    const now = 10 * REORG_RECOVERY_WINDOW_MS;
    for (let i = 0; i < 3; i++) admitReorgRecovery(f.s, 'holders', 'x', {}, now + i);
    assert.throws(() => admitReorgRecovery(f.s, 'holders', 'x', {}, now - 100), /rate limit/);
    // After the window the next recovery is admitted again and the critical alert is resolved.
    assert.throws(() => admitReorgRecovery(f.s, 'holders', 'x', {}, now + REORG_RECOVERY_WINDOW_MS - 1), /rate limit/);
    f.s.db.run("INSERT INTO alerts(key,severity,state,first_at,last_at) VALUES('p9-reorg-loop:holders:x','critical','firing',1,1) ON CONFLICT(key) DO UPDATE SET state='firing'");
    admitReorgRecovery(f.s, 'holders', 'x', {}, now + REORG_RECOVERY_WINDOW_MS + 5);
    assert.equal(f.s.db.get<{ state: string }>("SELECT state FROM alerts WHERE key='p9-reorg-loop:holders:x'")!.state, 'resolved');
    f.s.close();
});
test('H22: a recovery whose compare-and-swap fails is neither counted nor applied', async () => {
    const { admitReorgRecovery } = await import('../src/modules/p9/reorg.ts');
    const { getRuntime } = await import('../src/core/api/observations.ts');
    const f = fixture();
    f.store.savePage(a(9), 0n, 1n, [launch], 10n, H);
    const stale = { block: 9, block_hash: H.toLowerCase() };
    assert.throws(() => f.store.reanchor(a(9), stale, 11n, ('0x' + '22'.repeat(32)) as Hex, () => admitReorgRecovery(f.s, 'discovery', a(9), {})), /anchor moved/);
    assert.equal(getRuntime(f.s, `p9:reorg:discovery:${a(9)}`), undefined, 'rolled back with the CAS');
    assert.equal(f.s.db.get("SELECT key FROM alerts WHERE key LIKE 'p9-reorg:%'"), undefined);
    f.store.store.db.run("INSERT INTO p9_scans(token,block,block_hash) VALUES(?,?,?)", TOKEN, 10, H.toLowerCase());
    assert.throws(() => f.store.restartHolderScan(TOKEN, { block: 9, block_hash: H.toLowerCase() }, () => admitReorgRecovery(f.s, 'holders', TOKEN, {})), /moved during restart/);
    assert.equal(getRuntime(f.s, `p9:reorg:holders:${TOKEN}`), undefined);
    assert.equal(f.store.scan(TOKEN)!.block, 10);
    f.s.close();
});
