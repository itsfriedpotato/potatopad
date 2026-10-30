import type { ReadRpc } from '../src/core/rpc/multicall.ts';
import type { LogFilter } from '../src/core/rpc/pool.ts';
function fakeHolderRpc(rpc: ReadRpc) { return {request: rpc.request.bind(rpc), async getLogs(f:LogFilter) { return await rpc.request('eth_getLogs',[{...f,fromBlock:toHex(f.fromBlock),toBlock:toHex(f.toBlock)}]) as unknown[]; }}; }
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WalletLease } from '../src/core/sender/lease.ts';
import { gunzipSync } from 'node:zlib';
import { decodeFunctionData, encodeFunctionResult, encodeEventTopics, encodeAbiParameters, parseAbiParameters, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { Journal } from '../src/core/journal/index.ts';
import { verifyReceipt } from '../src/core/verify/index.ts';
import { MulticallReader } from '../src/core/rpc/multicall.ts';
import type { ReadCall } from '../src/core/rpc/multicall.ts';
import { HolderStore } from '../src/modules/holders/store.ts';
import { HolderFollower } from '../src/modules/holders/follower.ts';
import { HolderPlanner } from '../src/modules/holders/planner.ts';
import { HolderRuntime } from '../src/modules/holders/runtime.ts';
import { payout, maintenance, holderTarget } from '../src/modules/holders/actions.ts';
import { TRACKER } from '../src/modules/holders/abi.ts';
import type { P9Module } from '../src/modules/p9/module.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address, H = ('0x' + '11'.repeat(32)) as Hex, TX = ('0x' + '22'.repeat(32)) as Hex;
const fixture = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/census-2026-10-06.json.gz', import.meta.url))).toString());
const trackers = new Set(fixture.states.map((s: any) => s.launch.tracker).filter((s: string) => BigInt(s) > 0n));
console.log(`GK7 measured provenance: ${fixture.states.length} recorded launches, ${trackers.size} nonzero trackers, pin ${fixture.block}.0 recorded ShareUpdated/withdrawable holder opportunities in this fixture; following tests prove synthetic mechanisms only.`);
function setup() {
    const store = Store.open(':memory:'), db = new HolderStore(store);
    db.register({ source: a(1), token: a(2), payout: a(3), portal: a(4), fromBlock: 10 }, 0);
    return { store, db, source: db.get(a(1))! };
}
function share(user: Address, oldShare: bigint, newShare: bigint, block = 10, index = 0) { return { address: a(1), topics: encodeEventTopics({ abi: TRACKER, eventName: 'ShareUpdated', args: { user } }) as Hex[], data: encodeAbiParameters(parseAbiParameters('uint256,uint256'), [oldShare, newShare]), blockNumber: toHex(block), transactionHash: TX, logIndex: toHex(index) }; }
function addHolders(db: HolderStore, count: number) {
    for (let i = 0; i < count; i++)
        db.store.db.run('INSERT INTO holders VALUES(?,?,?,?,?)', a(1), a(i + 100), '0', 10, 0);
}
function reads(f: ReturnType<typeof setup>) {
    const amounts = new Map<string, bigint>(), failed = new Set<string>();
    let balance = 1000000n, accounted = 1000000n, bank = 0n, shares = 1000n;
    const reader = new MulticallReader({ async request() { throw Error('unexpected network'); } }, a(9));
    reader.read = async (calls: ReadCall[]) => calls.map(c => {
        if (c.target === a(3))
            return { success: true, data: encodeAbiParameters(parseAbiParameters('uint256'), [balance]) };
        if (c.target === a(2))
            return { success: true, data: encodeAbiParameters(parseAbiParameters('uint256'), [1000000n]) };
        const decoded = decodeFunctionData({ abi: TRACKER, data: c.data }), name = decoded.functionName;
        if (name === 'withdrawableOf') {
            const holder = decoded.args[0].toLowerCase();
            return { success: !failed.has(holder), data: encodeFunctionResult({ abi: TRACKER, functionName: name, result: amounts.get(holder) ?? 250000n }) };
        }
        const values: Record<string, unknown> = { token: a(2), payoutAsset: a(3), payoutDecimals: 6, accountedBalance: accounted, heldPayout: bank, heldSince: 1n, totalShares: shares, HELD_FLUSH_MAX_WAIT: 604800n, HELD_FLUSH_MIN_SHARE_BPS: 10 };
        return { success: true, data: encodeFunctionResult({ abi: TRACKER, functionName: name, result: values[name] as never }) };
    });
    return { reader, amounts, failed, setBalance: (v: bigint) => { balance = v; }, setAccounted: (v: bigint) => { accounted = v; }, setBank: (v: bigint) => { bank = v; }, setShares: (v: bigint) => { shares = v; } };
}
test('real bounded registry has291 trackers, no invented holder opportunity', () => { assert.equal(trackers.size, 291); assert.equal(fixture.states.length, 3323); });
test('ShareUpdated sold-out holder persists and restart scans from committed cursor', async () => {
    const f = setup();
    let logs = [share(a(100), 0n, 10n, 10, 0), share(a(100), 10n, 0n, 10, 1)];
    const starts: string[] = [];
    const rpc = { async request(method: string, params: unknown[]) {
            if (method === 'eth_getBlockByNumber')
                return { hash: H, timestamp: '0x1' };
            starts.push((params[0] as any).fromBlock);
            return logs;
        } };
    await new HolderFollower(f.db, fakeHolderRpc(rpc)).tick(10);
    assert.deepEqual(f.db.holders(a(1)), [a(100)]);
    assert.equal(f.store.db.get<{
        share: string;
    }>('SELECT share FROM holders')!.share, '0');
    logs = [];
    await new HolderFollower(new HolderStore(f.store), fakeHolderRpc(rpc)).tick(11);
    assert.deepEqual(starts, ['0xa', '0xb']);
    f.store.close();
});
test('wrong emitter, continuity gaps and reorgs refuse without advancing', async () => {
    const f = setup();
    let hash = H, logs = [{ ...share(a(100), 0n, 1n), address: a(99) }];
    const rpc = { async request(method: string) { return method === 'eth_getBlockByNumber' ? { hash, timestamp: '0x1' } : logs; } };
    const follower = new HolderFollower(f.db, fakeHolderRpc(rpc));
    assert.match((await follower.tick(10)).errors[0]!.error, /invalid holder log/);
    assert.equal(f.db.get(a(1))!.scanned_block, null);
    logs = [share(a(100), 1n, 2n)];
    assert.match((await follower.tick(10)).errors[0]!.error, /history gap/);
    assert.deepEqual(f.db.holders(a(1)), []);
    logs = [share(a(100), 0n, 2n)];
    await follower.tick(10);
    hash = TX;
    assert.match((await follower.tick(11)).errors[0]!.error, /reorg/);
    f.store.close();
});
test('source binding cannot be silently replaced', () => { const f = setup(); assert.throws(() => f.db.register({ source: a(1), token: a(99), payout: a(3), portal: a(4), fromBlock: 10 }), /immutable/); f.store.close(); });
test('funded$1 and owed$.25 boundaries are exact and former holders stay candidates', async () => {
    const f = setup();
    addHolders(f.db, 2);
    const r = reads(f);
    r.amounts.set(a(100), 249999n);
    r.amounts.set(a(101), 250000n);
    const p = new HolderPlanner(f.db, r.reader, async () => ({ price: 1, decimals: 6 }));
    r.setBalance(999999n);
    assert.equal((await p.plan(f.source, 10, 100, 0)).eligible, 0);
    r.setBalance(1000000n);
    assert.equal((await p.plan(f.source, 11, 100, 0)).eligible, 1);
    assert.equal(f.db.due(1)[0]!.holder, a(101));
    assert.equal(f.db.holders(a(1)).length, 2);
    f.store.close();
});
test('partial withdrawable read preserves queued target; successful zero clears it', async () => {
    const f = setup();
    addHolders(f.db, 1);
    const r = reads(f), p = new HolderPlanner(f.db, r.reader, async () => ({ price: 1, decimals: 6 }));
    await p.plan(f.source, 10, 100, 0);
    r.failed.add(a(100));
    const result = await p.plan(f.source, 11, 100, 0);
    assert.deepEqual(result.failures, [a(100)]);
    assert.equal(f.db.due(1).length, 1);
    r.failed.clear();
    r.amounts.set(a(100), 0n);
    await p.plan(f.source, 12, 100, 0);
    assert.equal(f.db.due(1).length, 0);
    f.store.close();
});
test('unsynced deposits and releasable bank plan maintenance without inventing funded payout', async () => {
    const f = setup(), r = reads(f), p = new HolderPlanner(f.db, r.reader, async () => ({ price: 1, decimals: 6 }));
    r.setBalance(1n);
    r.setAccounted(0n);
    r.setBank(1n);
    r.setShares(1n);
    let result = await p.plan(f.source, 10, 604801, 0);
    assert.equal(result.funded, false);
    assert.equal(result.canFlush, true);
    assert.deepEqual(f.db.due(1).map(j => j.kind), ['syncDeposit', 'flushBank']);
    r.setShares(0n);
    result = await p.plan(f.source, 11, 604802, 0);
    assert.equal(result.canFlush, false);
    assert.deepEqual(f.db.due(1).map(j => j.kind), ['syncDeposit']);
    f.store.close();
});
test('Paid requires tracker emitter, exact holder/destination and nonzero amount for each target', () => {
    const action = payout(a(1), [a(100), a(101)]);
    const log = (holder: Address, amount: bigint) => ({ address: a(1), topics: encodeEventTopics({ abi: TRACKER, eventName: 'Paid', args: { user: holder, destination: holder } }) as string[], data: encodeAbiParameters(parseAbiParameters('uint256'), [amount]) });
    const receipt = { status: '0x1', blockNumber: '0xa', logs: [log(a(100), 1n), log(a(101), 0n)] };
    assert.deepEqual(verifyReceipt(receipt, action.proof).proved, [holderTarget(a(1), a(100))]);
    receipt.logs[0]!.address = a(90);
    assert.equal(verifyReceipt(receipt, action.proof).verdict, 'no-proof');
    assert.throws(() => payout(a(1), Array.from({ length: 41 }, (_, i) => a(100 + i))), /1..40/);
    assert.throws(() => payout(a(1), [a(100), a(100)]), /unique/);
});
test('81 queued payouts dispatch40/40/1 and all calldata recipients have distinct proof requirements', async () => {
    const f = setup();
    for (let i = 0; i < 81; i++)
        f.db.observe(payout(a(1), [a(100 + i)]), a(1), a(100 + i), 10, .25, 0);
    const runtime = new HolderRuntime(f.store, fakeHolderRpc({ async request() { return encodeAbiParameters(parseAbiParameters('uint256'), [40n]); } }), { p6p7FromBlock: { [a(4)]: 10 }, p9: false, intervalMs: 1000, scanSpan: 1000 });
    const sizes: number[] = [];
    for (let n = 0; n < 3; n++)
        await runtime.dispatch(a(9), async (action) => { sizes.push(action.targets.length); assert.equal(action.proof.length, action.targets.length); return { status: 'refused', reason: 'send-off', detail: 'synthetic' }; }, undefined, 1);
    assert.deepEqual(sizes, [40, 40, 1]);
    f.store.close();
});
test('zero payout simulation never submits and defers retry', async () => {
    const f = setup();
    f.db.observe(payout(a(1), [a(100)]), a(1), a(100), 10, .25, 0);
    const runtime = new HolderRuntime(f.store, fakeHolderRpc({ async request() { return encodeAbiParameters(parseAbiParameters('uint256'), [0n]); } }), { p6p7FromBlock: { [a(4)]: 10 }, p9: false, intervalMs: 1000, scanSpan: 1000 });
    let calls = 0;
    await assert.rejects(runtime.dispatch(a(9), async () => { calls++; throw Error('unexpected'); }, undefined, 1), /zero/);
    assert.equal(calls, 0);
    assert.equal(f.db.due(2).length, 0);
    f.store.close();
});
test('pending targets survive zero observations; partial receipt requeues only unpaid holders and survives restart', () => {
    const f = setup(), journal = new Journal(f.store, 31337, () => 1), action = payout(a(1), [a(100), a(101)]);
    for (const h of [a(100), a(101)])
        f.db.observe(payout(a(1), [h]), a(1), h, 10, .25, 0);
    const id = journal.insert({ ...action, wallet: a(9), nonce: 0, hash: H, raw: '0x01', actionId: 'holders', gas: 100000n, gasPrice: 1n });
    f.db.clear(action.targets[0]!, 11);
    assert.equal(f.db.due(1).length, 0);
    assert.equal(f.store.db.get<{
        n: number;
    }>('SELECT count(*) n FROM holder_jobs')!.n, 2);
    journal.markIncluded(id, 11, 1, 'partial', { proved: [action.targets[0]!], unproved: [action.targets[1]!] });
    new HolderStore(f.store).reconcile(100);
    assert.equal(f.db.due(30100).length, 1);
    assert.equal(f.db.due(30100)[0]!.holder, a(101));
    f.db.reconcile(50000);
    assert.equal(f.db.due(50000).length, 1);
    f.store.close();
});
test('P9 uses Token.pendingOf, retains sold-out candidates, checks every-wallet guard before planning', async () => {
    const f = setup(), runtime = new HolderRuntime(f.store, fakeHolderRpc({ async request() { throw Error('unexpected'); } }), { p6p7FromBlock: {}, p9: true, intervalMs: 1000, scanSpan: 1000 });
    let blocked = false, guards = 0, follows = 0, total = 1n;
    const module = { planner: { store: { launches: () => [{ token: a(20), escrow: a(21), quote: a(3) }], recordedCount: () => 1, holders: () => [a(100), a(101)] }, addresses: { quoteRegistry: a(30) }, assertWallets: async () => {
                guards++;
                if (blocked)
                    throw Error('R-CR-7');
            }, reader: { portal: a(99), call: async (c: string, _to: string, name: string, args: unknown[]) => {
                    if (name === 'launchCount')
                        return total;
                    if (name === 'priceUsd')
                        return [10n ** 18n, 0n, true];
                    assert.equal(c, 'Token');
                    if (name === 'isExcluded')
                        return args[0] === a(101);
                    if (name === 'pendingOf')
                        return 250000n;
                    throw Error(name);
                } }, external: async () => 6, poolGate: async () => "pay" }, followHolders: async () => { follows++; } } as unknown as P9Module;
    const result = await runtime.p9(module, 1n, 10n, a(9));
    assert.equal(result.eligible, 1);
    assert.equal(follows, 1);
    assert.equal(guards, 1);
    assert.equal(f.db.due()[0]!.holder, a(100));
    blocked = true;
    // Audit C-1 (step 3a): R-CR-7 stops THAT launch (reported, not followed or planned), never the whole pass.
    const isolated = await runtime.p9(module, 1n, 11n, a(9));
    assert.match(isolated.errors.map(e => e.error).join(), /R-CR-7/);
    assert.equal(isolated.eligible, 0);
    assert.equal(follows, 1);
    blocked = false;
    total = 2n;
    await assert.rejects(runtime.p9(module, 1n, 12n, a(9)), /registry incomplete/);
    f.store.close();
});
test('file-backed restart restores source cursor and pending jobs; same wallet cannot lease twice', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk7-restart-')), path = join(dir, 'state.sqlite');
    let first = Store.open(path);
    try {
        const db = new HolderStore(first);
        db.register({ source: a(1), token: a(2), payout: a(3), portal: a(4), fromBlock: 10 }, 0);
        await new HolderFollower(db, fakeHolderRpc({ async request(method) { return method === 'eth_getBlockByNumber' ? { hash: H, timestamp: '0x1' } : [share(a(100), 0n, 1n)]; } })).tick(10);
        db.observe(payout(a(1), [a(100)]), a(1), a(100), 10, .25, 0);
        first.close();
        first = Store.open(path);
        const second = Store.open(path), restored = new HolderStore(second), one = new WalletLease(first, 31337, a(9), { ttlMs: 1000, owner: 'holder', now: () => 10 }), two = new WalletLease(second, 31337, a(9), { ttlMs: 1000, owner: 'crank', now: () => 10 });
        try {
            assert.equal(restored.get(a(1))!.scanned_block, 10);
            assert.equal(restored.due(1).length, 1);
            one.acquire();
            assert.throws(() => two.acquire(), /another process/);
            one.release();
            two.acquire();
            two.release();
        }
        finally {
            second.close();
        }
    }
    finally {
        first.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
test('failure before cursor commit rolls back shareholder set atomically', async () => {
    const f = setup();
    f.store.db.exec("CREATE TRIGGER reject_holder_cursor BEFORE UPDATE OF scanned_block ON holder_sources BEGIN SELECT RAISE(ABORT,'cursor write failed'); END");
    const follower = new HolderFollower(f.db, fakeHolderRpc({ async request(method) { return method === 'eth_getBlockByNumber' ? { hash: H, timestamp: '0x1' } : [share(a(100), 0n, 10n)]; } }));
    assert.match((await follower.tick(10)).errors[0]!.error, /cursor write failed/);
    assert.equal(f.db.get(a(1))!.scanned_block, null);
    assert.equal(f.db.holders(a(1)).length, 0);
    f.store.close();
});
test('production RpcPool log windowing/failover feeds holder cursor and resumes without generic request',async()=>{
    const {RpcPool}=await import('../src/core/rpc/pool.ts');
    const {FakeEndpoint,FakeClock,fakeNet,CHAIN_ID}=await import('./fakes/arc.ts');
    const clock=new FakeClock(),primary=new FakeEndpoint('https://holder-primary.test',{rangeLimit:1000}),secondary=new FakeEndpoint('https://holder-secondary.test',{rangeLimit:100});
    const net=fakeNet(primary,secondary);let live=false,failed=false;const spans:number[]=[];
    const pool=new RpcPool({chainId:CHAIN_ID,endpoints:[primary,secondary].map((e,i)=>({url:e.url,priority:i,canSend:false})),now:clock.now,sleep:clock.sleep,random:()=>.5,
        transport:async(url,body,timeout)=>{
            const q=JSON.parse(body);
            if(live&&!Array.isArray(q)&&q.method==='eth_getBlockByNumber')return {status:200,body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:{hash:H,timestamp:'0x1'}})};
            if(live&&!Array.isArray(q)&&q.method==='eth_getLogs'){
                if(url===primary.url&&!failed){failed=true;return {status:503,body:'unavailable'};}
                const filter=q.params[0],from=Number(BigInt(filter.fromBlock)),to=Number(BigInt(filter.toBlock));spans.push(to-from+1);
                const logs=from<=10&&to>=10?[{...share(a(100),0n,1n),blockHash:H,transactionIndex:'0x0'}]:[];
                return {status:200,body:JSON.stringify({jsonrpc:'2.0',id:q.id,result:logs})};
            }
            return net(url,body,timeout);
        }});
    await pool.start();live=true;await assert.rejects(pool.request('eth_getLogs',[]),/use getLogs/);
    const f=setup();await new HolderFollower(f.db,pool).tick(1500,2000);
    assert.equal(f.db.get(a(1))!.scanned_block,1500);assert.deepEqual(f.db.holders(a(1)),[a(100)]);assert.ok(spans.length>1);assert.ok(pool.stats.failovers>0);
    await new HolderFollower(f.db,pool).tick(1501,2000);assert.equal(f.db.get(a(1))!.scanned_block,1501);f.store.close();
});
test('holder master allows P9-only while P6 gate remains mandatory for tracker sends',async()=>{
    const {holderGate}=await import('../src/modules/holders/control.ts');
    const flags:Record<string,boolean>={holders:true,p6p7:false,p9:true},control={allowed:(name:string)=>flags[name]===true};
    assert.equal(holderGate(control,true,'p9'),true);assert.equal(holderGate(control,true,'holders'),false);
    flags.holders=false;assert.equal(holderGate(control,true,'p9'),false);flags.holders=true;flags.p9=false;assert.equal(holderGate(control,true,'p9'),false);
});
test('P9 first-launch price failure cannot starve healthy later launch or erase earlier queued work',async()=>{
    const f=setup(),runtime=new HolderRuntime(f.store,fakeHolderRpc({async request(){throw Error('unexpected');}}),{p6p7FromBlock:{},p9:true,intervalMs:1000,scanSpan:1000});
    const launches=[{token:a(20),escrow:a(21),quote:a(3)},{token:a(30),escrow:a(31),quote:a(4)}];
    const module={planner:{store:{launches:()=>launches,recordedCount:()=>launches.length,holders:()=>[a(100)]},addresses:{quoteRegistry:a(40)},assertWallets:async()=>{},reader:{portal:a(99),call:async(_c:string,_to:string,name:string,args:unknown[])=>{
        if(name==='launchCount')return 2n;if(name==='priceUsd')return [10n**18n,0n,args[0]!==a(3)];if(name==='isExcluded')return false;if(name==='pendingOf')return 250000n;throw Error(name);
    }},external:async()=>6,poolGate:async()=>"pay"},followHolders:async()=>{}} as unknown as P9Module;
    const result=await runtime.p9(module,1n,10n,a(9));assert.equal(result.errors.length,1);assert.equal(result.eligible,1);assert.equal(f.db.due()[0]!.source,a(31));f.store.close();
});

test('failed cursor group and same-page share gap do not starve healthy sources', async () => {
    const f = setup();
    f.db.register({ source:a(5),token:a(6),payout:a(3),portal:a(4),fromBlock:11 });
    const rpc = { async request() { return {hash:H,timestamp:'0x1'}; }, async getLogs(filter:LogFilter) {
        if (filter.fromBlock === 10) throw Error('first group unavailable');
        return [{...share(a(101),0n,1n,11),address:a(5)}];
    }};
    let result=await new HolderFollower(f.db,rpc).tick(11,1);
    assert.equal(result.errors.length,1);assert.equal(result.complete,false);
    assert.equal(f.db.get(a(1))!.scanned_block,null);assert.equal(f.db.get(a(5))!.scanned_block,11);
    f.db.register({ source:a(7),token:a(8),payout:a(3),portal:a(4),fromBlock:10 });
    rpc.getLogs=async()=>[share(a(100),9n,10n),{...share(a(102),0n,1n),address:a(7),logIndex:'0x1'}];
    result=await new HolderFollower(f.db,rpc).tick(10,1,[f.db.get(a(1))!,f.db.get(a(7))!]);
    assert.equal(result.errors.length,1);assert.match(result.errors[0]!.error,/history gap/);
    assert.equal(f.db.get(a(1))!.scanned_block,null);assert.equal(f.db.get(a(7))!.scanned_block,10);
    f.store.close();
});
test('older or same-block included receipt cannot erase a newer holder observation', () => {
    for (const observed of [11,12]) {
        const f=setup(), action=payout(a(1),[a(100)]), journal=new Journal(f.store,31337,()=>1);
        f.db.observe(action,a(1),a(100),10,.25,0);
        const id=journal.insert({...action,wallet:a(9),nonce:0,hash:H,raw:'0x01',actionId:'old',gas:100000n,gasPrice:1n});
        f.db.observe(action,a(1),a(100),observed,.5,1);
        journal.markIncluded(id,11,1,'proved',{proved:action.targets,unproved:[]});
        f.db.reconcile(100);
        assert.equal(f.db.due(100).length,1);assert.equal(f.db.due(100)[0]!.observed_block,observed);
        f.store.close();
    }
});

test('canonical reorg rebuild is bounded, retains candidate union and pending work, and isolates healthy trackers', async () => {
    const f=setup();
    f.db.register({source:a(5),token:a(6),payout:a(3),portal:a(4),fromBlock:10});
    let reorg=false;
    const rpc={async request(){return {hash:reorg?TX:H,timestamp:'0x1'};},async getLogs(filter:LogFilter){
        const emitters=filter.address as Address[];
        return emitters.includes(a(1)) && filter.fromBlock<=10 && filter.toBlock>=10
            ? [share(reorg?a(101):a(100),0n,reorg?7n:5n)] : [];
    }};
    await new HolderFollower(f.db,rpc).tick(10,1);
    const action=payout(a(1),[a(100)]);
    f.db.observe(action,a(1),a(100),10,.25,0);
    const journal=new Journal(f.store,31337,()=>1);
    journal.insert({...action,wallet:a(9),nonce:0,hash:H,raw:'0x01',actionId:'pending-reorg',gas:100000n,gasPrice:1n});
    // Only the affected source's stored hash differs; the second stays canonical.
    f.store.db.run('UPDATE holder_sources SET block_hash=? WHERE source=?',TX,a(5));
    reorg=true;
    let result=await new HolderFollower(f.db,rpc).tick(12,1);
    assert.equal(result.complete,false);assert.deepEqual(result.rebuilding,[a(1)]);
    assert.equal(f.db.get(a(5))!.scanned_block,11);
    assert.equal(f.db.get(a(1))!.scanned_block,null);
    assert.deepEqual(f.db.holders(a(1)),[a(100)]);
    assert.equal(f.store.db.get<{share:string}>('SELECT share FROM holders WHERE source=?',a(1))!.share,'0');
    assert.equal(f.db.pending(action.targets[0]!),true);
    // Recreate follower/store wrapper to prove the marker is durable, not local state.
    const restored=new HolderStore(f.store), follower=new HolderFollower(restored,rpc);
    result=await follower.tick(12,1);assert.equal(restored.rebuilding(a(1)),true);
    assert.equal(restored.get(a(1))!.scanned_block,10);
    assert.deepEqual(restored.holders(a(1)),[a(100),a(101)]);
    const runtime=new HolderRuntime(f.store,rpc,{p6p7FromBlock:{[a(4)]:10},p9:false,intervalMs:1000,scanSpan:1});
    f.db.observe(payout(a(1),[a(101)]),a(1),a(101),12,.25,0);
    let submitted=0;await runtime.dispatch(a(9),async()=>{submitted++;throw Error('must not send during rebuild');},undefined,1);
    assert.equal(submitted,0);
    await follower.tick(12,1);result=await follower.tick(12,1);
    assert.equal(result.complete,true);assert.deepEqual(result.rebuilding,[]);
    assert.equal(restored.get(a(1))!.block_hash,TX);
    assert.equal(f.db.pending(action.targets[0]!),true);
    assert.equal(f.store.db.get<{n:number}>('SELECT count(*) n FROM holder_jobs')!.n,2);
    f.store.close();
});

test('invalid replay start remains rebuilding and cannot certify completion', async()=>{
    const f=setup();f.db.beginRebuild(f.source,12);
    const result=await new HolderFollower(f.db,{async request(){return {hash:H,timestamp:'0x1'};},async getLogs(){return [share(a(100),5n,7n)];}}).tick(10);
    assert.equal(result.complete,false);assert.match(result.errors[0]!.error,/history gap/);
    assert.equal(f.db.rebuilding(a(1)),true);assert.equal(f.db.get(a(1))!.scanned_block,null);f.store.close();
});
test('H22c: a P9 holder job whose launch was quarantined after planning is not sent', async () => {
    const f = setup(), runtime = new HolderRuntime(f.store, fakeHolderRpc({ async request() { return '0xa'; } }), { p6p7FromBlock: {}, p9: true, intervalMs: 1000, scanSpan: 1000 });
    let launches = [{ token: a(20), escrow: a(21), quote: a(3) }];
    const module = { planner: { store: { launches: () => launches, recordedCount: () => 1, holders: () => [a(100)] }, addresses: { quoteRegistry: a(30) }, assertWallets: async () => {},
        verified: async () => true, reader: { portal: a(99), call: async (_c: string, _to: string, name: string) => {
            if (name === 'launchCount') return 1n;
            if (name === 'priceUsd') return [10n ** 18n, 0n, true];
            if (name === 'isExcluded') return false;
            if (name === 'pendingOf') return 250000n;
            throw Error(name);
        } }, external: async () => 6, poolGate: async () => "pay" }, followHolders: async () => {} } as unknown as P9Module;
    assert.equal((await runtime.p9(module, 1n, 10n, a(9))).eligible, 1);
    launches = []; // quarantined by discovery in the crank while this job waited (the registry stays complete: recordedCount 1)
    let sent = 0;
    const at = Date.now() + 10_000_000;
    assert.equal(await runtime.dispatch(a(9), async () => { sent++; return { status: 'submitted' } as never; }, module, at), undefined, 'skipped without throwing, other lanes unaffected');
    assert.equal(sent, 0);
    assert.equal(f.db.due(at + 60_000).length, 0, 'deferred, not retried every 30 s');
    assert.equal(f.db.due(at + 3_600_001).length, 1, 'kept: it waits an hour, nothing deleted');
    // Quarantined between selection and submit (after simulation): refused at the re-check.
    let flips = 0;
    const racing = { ...module, planner: { ...(module as unknown as { planner: object }).planner, store: { launches: () => flips++ === 0 ? [{ token: a(20), escrow: a(21), quote: a(3) }] : [], recordedCount: () => 1, holders: () => [a(100)] } } } as unknown as P9Module;
    await assert.rejects(runtime.dispatch(a(9), async () => { sent++; return { status: 'submitted' } as never; }, racing, at + 3_600_001), /quarantined/);
    assert.equal(sent, 0);
    f.store.close();
});
