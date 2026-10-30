import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, toHex } from 'viem';
import type { Address, Hex, AbiEvent } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, SWAP, identityBurst, poolIdentity } from '../src/modules/p9/monitor.ts';
import type { MonitorLog, PricePool } from '../src/modules/p9/monitor.ts';
import type { RouteCandidate } from '../src/modules/p9/monitor-route.ts';
import { wholeUsd } from '../src/modules/p9/monitor-route.ts';
import { P9MonitorRunner } from '../src/modules/p9/monitor-runner.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import { StandardLiquidityMonitor } from '../src/modules/p9/monitor-liquidity.ts';
import { sqrtAtTick, bucketQuote } from '../src/modules/p9/monitor-math.ts';
import { deviationBps, parseTwapGuard, usdFromSqrtPrice, v4PoolId } from '../src/modules/p9/monitor-twap-guard.ts';
import { event } from '../src/modules/p9/abi.ts';
import { deliverAlerts } from '../src/core/alerts/engine.ts';
import type { Launch } from '../src/modules/p9/read.ts';
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex, TX = ('0x' + '22'.repeat(32)) as Hex;
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };
function log(abi: AbiEvent, args: Record<string, unknown>, address: Address, block = 10n, index = 0n): MonitorLog {
    return { address, topics: encodeEventTopics({ abi: [abi], eventName: abi.name, args }) as Hex[],
        data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), abi.inputs.filter(i => !i.indexed).map(i => args[i.name!])),
        transactionHash: TX, blockNumber: toHex(block), logIndex: toHex(index) };
}
function fixture() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        liquidity: { async measure() { return 5n; }, async dollars() { return 5n * 10n ** 18n; }, async spot() { return 10n ** 18n; }, async alternatives(): Promise<RouteCandidate[]> { return []; } } };
    const monitor = new P9Monitor(module, policy);
    return { store, ps, reader, planner, module, policy, monitor };
}
/** Run B11 item 3: a verified route candidate as the adapter returns it, `usd` in 1e18 dollars, in price agreement with the route. */
const candidate = (id: string, usd: bigint, over: Partial<RouteCandidate> = {}): RouteCandidate => ({ id, kind: 'v3', venue: a(80), reader: a(60), quoteIsToken0: true, usdToken: a(6), tier: 500, usd, measure: 'tvl', price: 10n ** 18n, priceSource: 'twap', deviationBps: 0n, pool: id as Address, ...over });
console.log('GK14 provenance:11 pinned production ABIs, 9 monitored pinned contract surfaces plus PoolManager Swap and external liquidity views, source-pinned escrow liability and bucket formulas. Configured P9 deployment bindings in these offline fixtures=0 (no live census); synthetic vectors only, no notification transport.');
test('durable empty-bucket clock has exact30min boundary, unknown preserves, recovery resolves', () => {
    const f = fixture();
    f.monitor.condition('bucket', true, 1800000, 1000);
    const restarted = new P9Monitor(f.module, f.policy);
    restarted.condition('bucket', null, 1800000, 1800999);
    assert.equal(f.store.db.get('SELECT key FROM alerts WHERE key=?', 'bucket'), undefined);
    restarted.condition('bucket', true, 1800000, 1801000);
    assert.equal(f.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', 'bucket')!.state, 'firing');
    restarted.condition('bucket', false, 1800000, 1801001);
    assert.equal(f.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', 'bucket')!.state, 'resolved');
    f.store.close();
});
test('identity head scan precedes history, alerts once, preserves cursor atomically and recovers a reorg (H22b)', async () => {
    const f = fixture(), ranges: string[] = [];
    const e = log(event('IdentityClaims', 'Claimed'), { provider: H, subject: 1n, recipient: a(22), token: launch.token, quote: launch.quote, amount: 100n }, a(20), 999n);
    f.reader.rpc.request = async <T>(_method: string, params?: unknown[]) => {
        const q = params![0] as { fromBlock: string; toBlock: string }; ranges.push(q.fromBlock);
        return (BigInt(q.fromBlock) <= 999n && BigInt(q.toBlock) >= 999n ? [e] : []) as T;
    };
    await f.monitor.identity(1000n, 10000);
    assert.equal(ranges[0], toHex(991n));
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM alerts')!.n, 1);
    await f.monitor.identity(1000n, 20000);
    assert.equal(f.store.db.get<{ count: number }>('SELECT count FROM alerts')!.count, 1);
    // Every hash changed and no checkpoint is canonical: both identity streams rescan from their
    // floors; the claim, still in the new chain, is announced once more rather than skipped.
    f.module.header = async () => ({ hash: TX, timestamp: '0x1' });
    await f.monitor.identity(1001n, 30000);
    assert.equal(f.store.db.get<{ count: number; state: string }>("SELECT count FROM alerts WHERE key LIKE 'p9:identity:%'")!.count, 2);
    assert.equal(f.store.db.get<{ severity: string }>("SELECT severity FROM alerts WHERE key='p9-reorg:monitor:identity'")!.severity, 'warn');
    await assert.rejects(f.monitor.identity(1000n), /head regressed/);
    f.store.close();
});
test('identity scan failure rolls back alert and cursor together', async () => {
    const f = fixture();
    const e = log(event('IdentityClaims', 'Claimed'), { provider: H, subject: 1n, recipient: a(22), token: launch.token, quote: launch.quote, amount: 1n }, a(20));
    f.reader.rpc.request = async <T>() => [e] as T;
    f.store.db.exec("CREATE TRIGGER reject_cursor BEFORE INSERT ON p9_monitor_cursors BEGIN SELECT RAISE(ABORT,'cursor failure'); END");
    await assert.rejects(f.monitor.identity(10n), /cursor failure/);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM alerts')!.n, 0);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_cursors')!.n, 0);
    f.store.close();
});
test('CTO follows current payees and canonical activity, records notice/lapse and contested state', async () => {
    const f = fixture(); let payees = [a(22)];
    f.reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>) => ({ payeesOf: payees, creatorOfRecord: a(23), identityKeyOf: H, lastActive: 1n, isContested: true, pendingOf: [7n],
        applicationOf: { token: launch.token, appliedAt: 299900n, status: 1, snap: { minAge: 200n, lapse: 1000n, inactivityWindow: 259200n } } }[name] as T);
    f.monitor.activity(launch.token, a(22), 'buy', 299999);
    let s = await f.monitor.cto(launch, 10n);
    assert.equal(s.lastEffectiveActivity, 299999); assert.equal(s.applications[0]!.noticeElapsed, false);
    payees = [a(24)];
    f.store.db.run('INSERT INTO p9_monitor_cursors VALUES(?,?,?)', `buys:${launch.token}`, 11, H);
    s = await f.monitor.cto(launch, 11n);
    assert.equal(s.lastEffectiveActivity, 1); assert.equal(s.contested, true);
    assert.ok(f.store.db.get('SELECT key FROM alerts WHERE key=?', `p9:cto-inactive:${launch.token}`));
    f.store.close();
});
test('payee buys need same-receipt canonical pool buy plus positive Transfer; third-party payout is not buy', async () => {
    const f = fixture(); const transfer = log(event('Token', 'Transfer'), { from: a(30), to: a(22), value: 10n }, launch.token);
    let logs = [log(SWAP, { id: H, sender: a(50), amount0: 10n, amount1: -1n, sqrtPriceX96: 1n << 96n, liquidity: 1n, tick: 0, fee: 0 }, a(30))];
    f.reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>) => (name === 'poolManager' ? a(30) : [a(22)]) as T;
    f.reader.rpc.request = async <T>(method: string) => (method === 'eth_getLogs' ? [transfer] : { transactionHash: TX, status: '0x1', blockNumber: '0xa', logs: [...logs,transfer] }) as T;
    await f.monitor.buys(launch, 10n);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_activity')!.n, 1);
    f.store.db.run('DELETE FROM p9_monitor_activity'); f.store.db.run('DELETE FROM p9_monitor_cursors');
    logs = [];
    await f.monitor.buys(launch, 10n);
    assert.equal(f.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_activity')!.n, 0);
    f.store.close();
});
test('daily solvency includes ERC20+6909 and every undrawn liability, retries failed reads', async () => {
    const f = fixture(); let reads = 0; const lanes: unknown[] = [];
    // Lane removal: the undrawn lane budgets are BURN (1) and LIQUIDITY (3) only; 1+6+2+3+4 + 2×3 = 22.
    f.reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => { reads++; if (name === 'laneBudget') lanes.push(args[0]); return ({ owedTreasury: 1n, creatorAccrued: 10n, creatorDrawn: 4n, poolForfeitOwed: 2n, dividendSurplusOwed: 3n, claims6909: 10n, rawLiability: 4n, laneBudget: 3n }[name] as T); };
    f.planner.external = async <T>() => 12n as T;
    const result = await f.monitor.solvency(launch, 10n, 1000);
    assert.deepEqual(result, { held: 22n, owed: 22n }); const before = reads;
    assert.deepEqual(lanes, [1, 3]);
    await f.monitor.solvency(launch, 11n, 86400999); assert.equal(reads, before);
    f.planner.external = async <T>() => 11n as T;
    await f.monitor.solvency(launch, 12n, 86401000);
    assert.equal(f.store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `p9:insolvent:${launch.token}`)!.state, 'firing');
    f.store.close();
});
test('bucket interpolation uses integer source rounding and keeper freshness does not count a failed pass', async () => {
    assert.equal(sqrtAtTick(0), 1n << 96n); assert.equal(bucketQuote(1000000n, 0n), 0n);
    assert.equal(bucketQuote(1000000n, 1000000n), 49n);
    const f = fixture(); const runner = new P9MonitorRunner(f.monitor);
    await assert.rejects(runner.pass(10n), /empty/);
    f.monitor.freshness(1000, 1000, 3001);
    assert.ok(f.store.db.get('SELECT key FROM alerts WHERE key=?', 'p9:keeper-pass-stale'));
    f.store.close();
});
test('standard V3 harmonic liquidity uses registered window; unknown reader refuses', async () => {
    const f = fixture();
    const pool: PricePool = { reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n };
    f.planner.external = async <T>() => [[0n, 0n], [0n, (10n << 128n) / 1000n]] as T;
    const adapter = new StandardLiquidityMonitor(f.planner, { [a(60)]: { mode: 'v3' } }, async () => []);
    assert.equal(await adapter.measure(pool, 10n), 1000n);
    await assert.rejects(adapter.measure({ ...pool, reader: a(70) }, 10n), /binding missing/);
    f.store.close();
});
test('price liquidity and verified deeper-pool alarms preserve exact source identity', async () => {
    const f = fixture();
    const pool: PricePool = { reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 10n };
    f.reader.call = async <T>(...[, , name]: Parameters<P9Reader['call']>) => (name === 'priceUsd' ? [10n ** 18n, 1n, true] : [[pool], 0]) as T; // run B16 item 4: the registry prices
    f.policy.liquidity.alternatives = async () => [candidate('alternative', 6n * 10n ** 18n)];
    await f.monitor.prices(launch.quote, 10n, 1);
    // Run B11 item 1: below the floor the warning (p9:price-liquidity-warn) holds beside the floor alert and the deeper pool.
    assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE state='firing'")!.n, 3);
    f.store.close();
});
test('incomplete buy history cannot certify CTO inactivity; current canonical activity can resolve', async () => {
    const f = fixture(); let active = 1n;
    f.reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>) => ({ payeesOf: [a(22)], creatorOfRecord: a(23), identityKeyOf: H, lastActive: active, isContested: false, pendingOf: [] }[name] as T);
    const s = await f.monitor.cto(launch, 10000n);
    assert.equal(s.buyHistoryComplete, false);
    assert.equal(f.store.db.get('SELECT key FROM alerts WHERE key=?', `p9:cto-inactive:${launch.token}`), undefined);
    f.monitor.condition(`p9:cto-inactive:${launch.token}`, true, 0, 1);
    active = 299999n;
    await f.monitor.cto(launch, 10000n);
    assert.equal(f.store.db.get<{state:string}>('SELECT state FROM alerts WHERE key=?', `p9:cto-inactive:${launch.token}`)!.state, 'resolved');
    f.store.close();
});
test('price pass: the candidate part is atomic on partial failure (the floor part commits first, run B16 item 1) and resolves a removed alternative after complete census', async () => {
    const f = fixture();
    const pool: PricePool = { reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 10n };
    f.reader.call = async <T>(...[, , name]: Parameters<P9Reader['call']>) => (name === 'priceUsd' ? [10n ** 18n, 1n, true] : [[pool], 0]) as T; // run B16 item 4: the registry prices
    f.policy.liquidity.alternatives = async () => [candidate('alternative', 6n * 10n ** 18n)];
    await f.monitor.prices(launch.quote, 10n, 1);
    f.policy.liquidity.measure = async () => 100n;
    f.policy.liquidity.alternatives = async () => { throw Error('partial response'); };
    await assert.rejects(f.monitor.prices(launch.quote, 11n, 2), /partial/);
    // Run B16 item 1: the floor and its warning are committed before the candidates are listed (they resolve: the pool is
    // back above its floor); the candidate part stays as it was (the deeper pool still firing) until a complete check.
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM alerts WHERE state='firing'")!.n, 1);
    assert.ok(f.store.db.get<{key:string}>("SELECT key FROM alerts WHERE state='firing'")!.key.startsWith('p9:deeper-pool:'));
    f.policy.liquidity.alternatives = async () => [];
    await f.monitor.prices(launch.quote, 12n, 3);
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM alerts WHERE state='firing'")!.n, 0);
    f.store.close();
});
test('V4 liquidity reads source slot and ignores high packed bits; non-current binding refuses', async () => {
    const f = fixture(); let method = '';
    const pool: PricePool = { reader:a(60), currentPriceOnly:true, kind:H, pool:a(61), poolId:H, quoteIsToken0:true, usdDecimals:6, twapWindow:0, minLiquidity:10n };
    f.planner.external = async <T>(...[_to, _sig, name]: Parameters<P9Planner['external']>) => { method = name; return toHex((3n << 128n) + 123n, { size:32 }) as T; };
    const adapter = new StandardLiquidityMonitor(f.planner, {[a(60)]:{mode:'v4',manager:a(70)}}, async()=>[]);
    assert.equal(await adapter.measure(pool,10n),123n); assert.equal(method,'extsload');
    await assert.rejects(adapter.measure({...pool,currentPriceOnly:false},10n),/invalid/);
    f.store.close();
});
test('runtime strict parsing and automatic approved factory candidate verification', async () => {
    const f = fixture(), USDC = a(6), K3 = ('0x' + 'a3'.repeat(32)) as Hex;
    const pool:PricePool={reader:a(60),currentPriceOnly:false,kind:K3,pool:a(61),poolId:H,quoteIsToken0:true,usdDecimals:6,twapWindow:10,minLiquidity:10n};
    const config={identityClaims:a(20),deploymentBlock:'10',identityLargeRaw:{[a(5)]:'100'},routerPendingRaw:{[a(5)]:'50'},maxTxAgeMs:1000,maxPassAgeMs:2000,identityPollMs:10000,identityHeadLookbackBlocks:'10',readers:{[a(60)]:{mode:'v3'}},priceFactories:[{factory:a(80),kind:'v3',tiers:[3000]}]};
    let approved=true, factory=a(80);
    // Run B11 item 2: the venue's approval and kind, the reader of that kind (bound in `readers`), its mode.
    f.reader.call=async <T>(...[_c,_to,name]:Parameters<P9Reader['call']>)=>({pricePools:[[pool],0],priceVenues:[approved,K3],priceReader:a(60),isCurrentPriceOnly:false,decimals:6} as Record<string,unknown>)[name] as T;
    // Run B11 item 3: the candidate's TVL (1 quote + 1 USDC at $1 = $2) and its TWAP price (tick 0: $1, in agreement).
    f.planner.external=async <T>(...[_to,_sig,name]: Parameters<P9Planner['external']>)=>({token0:a(5),token1:USDC,getPool:a(62),factory,fee:3000,observe:[[0n,0n],[0n,(10n<<128n)/1000n]],balanceOf:1_000_000n}[name] as T);
    const ctx={usd:[USDC],quoteUsd:10n**18n,quoteDecimals:6,agreementBps:100n,twapWindow:10};
    const runtime=createP9MonitorRuntime(f.module,config);
    const candidates=await runtime.monitor.policy.liquidity.alternatives(a(5),[pool],ctx,10n);
    assert.equal(candidates.length,1);assert.equal(wholeUsd(candidates[0]!.usd),'2');
    assert.deepEqual([candidates[0]!.id,candidates[0]!.kind,candidates[0]!.venue,candidates[0]!.reader,candidates[0]!.tier,candidates[0]!.usdToken,candidates[0]!.measure,candidates[0]!.priceSource,candidates[0]!.deviationBps],[a(62),'v3',a(80),a(60),3000,USDC,'tvl','twap',0n]);
    approved=false; assert.deepEqual(await runtime.monitor.policy.liquidity.alternatives(a(5),[pool],ctx,10n),[]);
    approved=true; factory=a(81);
    // Run B16 item 1: the pool must name the factory it was enumerated from; one that does not is skipped and named, never a candidate (it no longer aborts the check).
    assert.deepEqual(await runtime.monitor.policy.liquidity.alternatives(a(5),[pool],ctx,10n),[],'the pool must name the factory it was enumerated from');
    assert.deepEqual((await runtime.monitor.policy.liquidity.routeCandidates!(a(5),[pool],ctx,10n)).failed?.map(x=>[x.id,x.error]),[[a(62),'alternative pool pair/factory mismatch']]);
    assert.throws(()=>createP9MonitorRuntime(f.module,{...config,identityPollMs:60000}),/polling/);
    assert.throws(()=>createP9MonitorRuntime(f.module,{...config,unknown:true}),/unknown/);
    assert.throws(()=>createP9MonitorRuntime(f.module,{...config,priceFactories:[{factory:a(80),kind:'algebra',tiers:[1]}]}),/unsupported/);
    f.store.close();
});
test('lane monitors use own-position depth in both currency orderings and do not alarm normal ROOM', async()=>{
    const f=fixture();
    f.reader.state=async()=>({block:10n,launchState:[1n<<96n,9,0,0],bucketState:[0,0,0,1000000n],bucketLevelsNow:[0n,1n,500000n,500000n],budgets:{burn:50n,liquidity:2n},minCrankRaw:1n});
    f.reader.call=async<T>(...[_c,_to,name]:Parameters<P9Reader['call']>)=>(name==='effectiveRefTick'?0:a(30)) as T;
    f.planner.external=async<T>(...[_to,_sig,name]:Parameters<P9Planner['external']>)=>(name==='extsload'?toHex(1n<<96n,{size:32}):1000000n) as T;
    await f.monitor.lanes(launch,10n,1000);
    assert.equal(f.monitor.get<{threshold:string}>(`lanes:${launch.token}`)!.threshold,'49');
    assert.ok(f.store.db.get('SELECT key FROM alerts WHERE key=?',`p9:buy-backlog:${launch.token}`));
    assert.equal(f.store.db.get('SELECT key FROM alerts WHERE key=?',`p9:bucket-empty:${launch.token}:0`),undefined);
    await f.monitor.lanes({...launch,tokenIsToken0:false},11n,1801000);
    assert.equal(f.monitor.get<{depth:string}>(`lanes:${launch.token}`)!.depth,'999950');
    assert.ok(f.store.db.get('SELECT key FROM alerts WHERE key=?',`p9:bucket-empty:${launch.token}:0`));
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM alerts WHERE key LIKE '%ROOM%'")!.n,0);
    f.store.close();
});
test('canonical buy to stranger plus third-party push to payee never refreshes activity; ambiguity stays unknown',async()=>{
    const f=fixture();
    const push=log(event('Token','Transfer'),{from:a(50),to:a(22),value:10n},launch.token,10n,2n);
    const output=log(event('Token','Transfer'),{from:a(30),to:a(51),value:10n},launch.token,10n,1n);
    const swap=log(SWAP,{id:H,sender:a(50),amount0:10n,amount1:-1n,sqrtPriceX96:1n<<96n,liquidity:1n,tick:0,fee:0},a(30));
    f.reader.call=async<T>(...[_c,_to,name]:Parameters<P9Reader['call']>)=>({poolManager:a(30),payeesOf:[a(22)],creatorOfRecord:a(23),identityKeyOf:H,lastActive:1n,isContested:false,pendingOf:[]}[name] as T);
    f.reader.rpc.request=async<T>(method:string)=>(method==='eth_getLogs'?[output,push]:{transactionHash:TX,status:'0x1',blockNumber:'0xa',logs:[swap,output,push]}) as T;
    await f.monitor.buys(launch,10n);
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM p9_monitor_activity WHERE kind='buy'")!.n,0);
    const snapshot=await f.monitor.cto(launch,10n);
    assert.equal(snapshot.lastEffectiveActivity,1);assert.equal(snapshot.lastUncertainBuy,300000);
    assert.equal(snapshot.buyHistoryComplete,true);
    assert.equal(f.store.db.get('SELECT key FROM alerts WHERE key=?',`p9:cto-inactive:${launch.token}`),undefined);
    f.store.close();
});
test('manager payout amount mismatch cannot prove buy even with canonical Swap',async()=>{
    const f=fixture();const transfer=log(event('Token','Transfer'),{from:a(30),to:a(22),value:20n},launch.token);
    const swap=log(SWAP,{id:H,sender:a(50),amount0:10n,amount1:-1n,sqrtPriceX96:1n<<96n,liquidity:1n,tick:0,fee:0},a(30));
    f.reader.call=async<T>(...[_c,_to,name]:Parameters<P9Reader['call']>)=>(name==='poolManager'?a(30):[a(22)]) as T;
    f.reader.rpc.request=async<T>(method:string)=>(method==='eth_getLogs'?[transfer]:{transactionHash:TX,status:'0x1',blockNumber:'0xa',logs:[swap,transfer]}) as T;
    await f.monitor.buys(launch,10n);
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM p9_monitor_activity WHERE kind='buy'")!.n,0);
    assert.equal(f.store.db.get<{n:number}>("SELECT count(*) n FROM p9_monitor_activity WHERE kind='uncertain-buy'")!.n,1);
    f.store.close();
});

test('deeper venue warning fires against the weakest registered pool whatever the candidate order (run B11 item 2: no same-kind reference)',async()=>{
    const f=fixture();
    const first:PricePool={reader:a(60),currentPriceOnly:false,kind:H,pool:a(61),poolId:H,quoteIsToken0:true,usdDecimals:6,twapWindow:10,minLiquidity:1n};
    const second={...first,pool:a(62),twapWindow:100};
    f.reader.call=async<T>()=>[[first,second],0] as T;
    f.monitor.policy.liquidity.dollars=async(pool)=>(pool.twapWindow===10?100n:50n)*10n**18n;
    const alternatives=[candidate('deeper',60n*10n**18n,{kind:'v4',poolId:H}),candidate('shallower',40n*10n**18n,{kind:'v4',poolId:H})];
    for(const rows of [alternatives,[...alternatives].reverse()]){
        f.monitor.policy.liquidity.alternatives=async()=>rows;
        await f.monitor.prices(launch.quote,10n,1);
        assert.equal(f.store.db.get<{state:string}>("SELECT state FROM alerts WHERE key=?",`p9:deeper-pool:${launch.quote}:deeper`)!.state,'firing','$60 beats the weakest registered pool ($50)');
        assert.equal(f.store.db.get("SELECT state FROM alerts WHERE key=?",`p9:deeper-pool:${launch.quote}:shallower`),undefined,'$40 beats neither');
    }
    f.store.close();
});

// AF-29 (PRICE-1 guard): the registry TWAP of a single-source quote against its spot on a second venue.
const isqrt = (n: bigint) => { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };
/** sqrtPriceX96 for `num/den` token1 per token0 in raw units. */
const sqrtFor = (num: bigint, den: bigint) => isqrt(num * (1n << 192n) / den);
test('AF-29: twapGuard config: the band is required (no default) once a venue is watched; strict shapes', () => {
    const USDC = a(0x36), Q = a(5);
    // Run B14 item 1: an absent key is the defaults (no band, no pin, the 30,000-dollar bar); a band with no pin is kept for the automatic choice.
    assert.deepEqual(parseTwapGuard(undefined), { venues: {}, autoMinUsd: 30_000 });
    assert.deepEqual(parseTwapGuard({ band: { warnBps: 100, criticalBps: 300 } }), { band: { warnBps: 100, criticalBps: 300 }, venues: {}, autoMinUsd: 30_000 }, 'a band with nothing pinned is valid and kept');
    assert.throws(() => parseTwapGuard({ venues: { [Q]: { kind: 'v3', pool: a(70) } } }), /twapGuard\.band is required .*no default/);
    const ok = parseTwapGuard({ band: { warnBps: 100, criticalBps: 300 }, venues: { [Q]: { kind: 'v3', pool: a(70) } } })!;
    assert.deepEqual(ok.band, { warnBps: 100, criticalBps: 300 });
    for (const band of [{ warnBps: 0, criticalBps: 300 }, { warnBps: 300, criticalBps: 100 }, { warnBps: 100 }, { warnBps: 100, criticalBps: 20000 }, { warnBps: 1.5, criticalBps: 3 }])
        assert.throws(() => parseTwapGuard({ band, venues: { [Q]: { kind: 'v3', pool: a(70) } } }), /band/);
    assert.throws(() => parseTwapGuard({ band: { warnBps: 1, criticalBps: 2 }, venues: { [Q]: { kind: 'v2', pool: a(70) } } }), /kind/);
    const key = { currency0: Q, currency1: USDC, fee: 500, tickSpacing: 10, hooks: a(0) };
    const v4 = parseTwapGuard({ band: { warnBps: 1, criticalBps: 2 }, venues: { [Q]: { kind: 'v4', manager: a(71), key } } })!;
    assert.equal(v4.venues[Q]!.kind === 'v4' && v4.venues[Q]!.poolId, v4PoolId(key));
    assert.throws(() => parseTwapGuard({ band: { warnBps: 1, criticalBps: 2 }, venues: { [Q]: { kind: 'v4', manager: a(71), key: { ...key, currency0: USDC, currency1: Q } } } }), /sorted/);
    assert.throws(() => parseTwapGuard({ band: { warnBps: 1, criticalBps: 2 }, venues: { [Q]: { kind: 'v4', manager: a(71), key: { ...key, currency0: a(1) } } } }), /does not contain its quote/);
    // The monitor file is refused whole (the crank then refuses to start, with config-invalid:p9MonitorFile).
    const f = fixture();
    const config = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [a(5)]: '100' }, routerPendingRaw: { [a(5)]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [] };
    assert.throws(() => createP9MonitorRuntime(f.module, { ...config, twapGuard: { venues: { [Q]: { kind: 'v3', pool: a(70) } } } }), /band is required/);
    assert.equal(createP9MonitorRuntime(f.module, { ...config, twapGuard: { band: { warnBps: 50, criticalBps: 150 }, venues: { [Q]: { kind: 'v3', pool: a(70) } } } }).monitor.policy.twapGuard!.band!.criticalBps, 150);
    f.store.close();
});

test('AF-29: spot price math in USD per whole quote (1e18), both orientations and mixed decimals', () => {
    const near = (x: bigint, y: bigint) => assert.ok((x > y ? x - y : y - x) * 1_000_000_000n <= y, `${x} vs ${y}`);
    // EURC (6) as token0, USDC (6) as token1, 1.08 USDC per EURC.
    near(usdFromSqrtPrice(sqrtFor(108n, 100n), true, 6, 6), 1_080_000_000_000_000_000n);
    // Quote as token1: raw1/raw0 = 1/1.08 means 1.08 USD per quote.
    near(usdFromSqrtPrice(sqrtFor(100n, 108n), false, 6, 6), 1_080_000_000_000_000_000n);
    // ARGUS (18) as token0 against native USDC-like 6 decimals at $0.25: raw1/raw0 = 0.25e6/1e18.
    near(usdFromSqrtPrice(sqrtFor(25n * 10n ** 4n, 10n ** 18n), true, 18, 6), 250_000_000_000_000_000n);
    assert.equal(deviationBps(1_010n, 1_000n), 100n);
    assert.equal(deviationBps(990n, 1_000n), 100n);
    assert.equal(deviationBps(1_000n, 1_000n), 0n);
});

test('AF-29: TWAP versus second-venue spot: warning above warnBps, critical above criticalBps, resolved inside; unguarded single source warns', async () => {
    const f = fixture(), Q = a(5), USDC = a(0x36), POOL = a(70);
    const pool: PricePool = { reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 10n };
    let twap = 1_080_000_000_000_000_000n, pools: PricePool[] = [pool];
    f.reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>) => ({
        pricePools: [pools, 0], priceUsd: [twap, 1n, true], isUsd: String(args?.[0]).toLowerCase() === USDC,
    } as Record<string, unknown>)[name] as T;
    f.planner.external = async <T>(...[_to, _sig, name]: Parameters<P9Planner['external']>) => ({
        token0: Q, token1: USDC, slot0: [sqrtFor(108n, 100n), 0], decimals: 6,
    } as Record<string, unknown>)[name] as T;
    const alert = () => f.store.db.get<{ severity: string; state: string; payload: string }>("SELECT severity,state,payload FROM alerts WHERE key=?", `p9:twap-deviation:${Q}`);
    const missing = () => f.store.db.get<{ state: string }>("SELECT state FROM alerts WHERE key=?", `p9:twap-guard-missing:${Q}`);
    // No venue configured for a single-source (one pool, band 0) quote: unguarded is a warning, not silence.
    await f.monitor.twapGuard(Q, 100n, 1000);
    assert.equal(missing()?.state, 'firing');
    pools = [pool, { ...pool, pool: a(62) }];
    await f.monitor.twapGuard(Q, 100n, 1001);
    assert.equal(missing()?.state, 'resolved', 'a quote with an on-chain cross-check is not single-source');
    pools = [pool];
    const guarded = new P9Monitor(f.module, { ...f.policy, twapGuard: parseTwapGuard({ band: { warnBps: 100, criticalBps: 300 }, venues: { [Q]: { kind: 'v3', pool: POOL } } }) });
    await guarded.twapGuard(Q, 100n, 1002);
    assert.equal(missing()?.state, 'resolved');
    assert.equal(alert(), undefined, 'TWAP equals spot');
    twap = 1_080_000_000_000_000_000n * 1015n / 1000n; // +1.5%: over warn (1%), under critical (3%)
    await guarded.twapGuard(Q, 101n, 1003);
    assert.deepEqual([alert()?.state, alert()?.severity], ['firing', 'warn']);
    const payload = JSON.parse(alert()!.payload);
    assert.ok(['150', '151'].includes(payload.deviationBps), payload.deviationBps); // the spot floors a hair under 1.08; deviation rounds up
    assert.equal(payload.venue.pool, POOL);
    twap = 1_080_000_000_000_000_000n * 95n / 100n; // −5%: over critical
    await guarded.twapGuard(Q, 102n, 1004);
    assert.deepEqual([alert()?.state, alert()?.severity], ['firing', 'critical'], 'the same alert escalates');
    twap = 1_080_000_000_000_000_000n * 1005n / 1000n; // +0.5%: inside the band
    await guarded.twapGuard(Q, 103n, 1005);
    assert.equal(alert()?.state, 'resolved');
    // A venue whose other side is not a registry USD quote, or a failed TWAP read, is an error (p9:monitor-error:twap:*).
    f.planner.external = async <T>(...[_to, _sig, name]: Parameters<P9Planner['external']>) => ({ token0: Q, token1: a(0x77), slot0: [sqrtFor(1n, 1n), 0], decimals: 6 } as Record<string, unknown>)[name] as T;
    await assert.rejects(guarded.twapGuard(Q, 104n, 1006), /not a registry USD quote/);
    f.store.close();
});

// AF-34 (b) and (d): the claim alert goes through the webhook; a first claim to a fresh recipient is a warning, and
// several identities claiming to fresh recipients within one hour (block time) is critical.
test('AF-34: fresh-recipient claims warn, three identities within an hour is critical, and every claim alert is delivered through the webhook', async () => {
    const f = fixture(), claimed = event('IdentityClaims', 'Claimed');
    const T0 = 1_000_000n, ts = (b: bigint) => T0 + b * 600n + (b >= 16n ? 7_200n : 0n); // 10 min a block; block 16 two hours on
    f.module.header = async (b: bigint) => ({ hash: H, timestamp: toHex(ts(b)) });
    const claims: [bigint, bigint, number][] = [ // block, identity subject, recipient
        [11n, 1n, 0x31], [12n, 1n, 0x31], [13n, 2n, 0x31], [14n, 2n, 0x32], [15n, 3n, 0x33], [16n, 4n, 0x34]];
    const logs = claims.map(([block, subject, r]) => log(claimed, { provider: H, subject, recipient: a(r), token: launch.token, quote: launch.quote, amount: 1n }, a(20), block, block));
    f.reader.rpc.request = async <T>(_method: string, params?: unknown[]) => {
        const q = params![0] as { fromBlock: string; toBlock: string };
        return logs.filter(l => BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock)) as T;
    };
    await f.monitor.identity(20n, 10_000);
    const alert = (block: bigint) => {
        return f.store.db.all<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key LIKE 'p9:identity:%'")
            .map(x => ({ severity: x.severity, payload: JSON.parse(x.payload) })).find(x => BigInt(x.payload.block) === block)!;
    };
    assert.deepEqual([alert(11n).severity, alert(11n).payload.freshRecipient], ['warn', true], 'first claim to a fresh recipient: warning (was info)');
    assert.deepEqual([alert(12n).severity, alert(12n).payload.freshRecipient], ['info', false], 'same identity, same recipient, small');
    assert.deepEqual([alert(13n).severity, alert(13n).payload.freshRecipient], ['info', false], 'a recipient already paid is not fresh');
    assert.equal(alert(14n).severity, 'warn', 'second identity to a fresh recipient: still a warning');
    assert.equal(alert(15n).severity, 'critical', 'third identity to a fresh recipient within the hour');
    assert.equal(alert(15n).payload.burst.identities, 3);
    assert.equal(alert(15n).payload.burst.windowSeconds, 3600);
    assert.equal(alert(16n).severity, 'warn', 'two hours later the window holds only this one');
    // (b) Delivered through the keeper's webhook, critical first; no claim alert is held back for its severity.
    const sent: { alert: string; severity: string }[] = [];
    const send: typeof fetch = async (_u, init) => { const t = JSON.parse(String(init!.body)).text; sent.push(JSON.parse(t)); return new Response('{"ok":true}'); };
    await deliverAlerts(f.store, { kind: 'telegram', url: 'https://api.telegram.org/bot1:x/sendMessage', chatId: '-100123' }, 20_000, send);
    const claimsSent = sent.filter(s => s.alert.startsWith('p9:identity:'));
    assert.equal(claimsSent.length, claims.length, 'every claim alert went through the webhook');
    assert.equal(claimsSent[0]!.severity, 'critical', 'critical first');
    f.store.close();
});

// AF-86 (AF-34 (d), run B4): the history backfill runs after the head scan, so a burst can straddle the boundary.
test('AF-86 (AF-34): a burst straddling the head/history boundary is caught (C at t=200 first, then A at t=0 and B at t=100), one burst alert', async () => {
    const f = fixture(), claimed = event('IdentityClaims', 'Claimed'), T0 = 1_000_000n;
    // A and B are older than the head lookback (10 blocks below 30): only the history scan, run second, sees them.
    const at: Record<string, bigint> = { '11': T0, '12': T0 + 100n, '25': T0 + 200n };
    f.module.header = async (b: bigint) => ({ hash: H, timestamp: toHex(at[String(b)] ?? T0 + b * 600n) });
    const claims: [bigint, bigint, number][] = [[11n, 1n, 0x41], [12n, 2n, 0x42], [25n, 3n, 0x43]]; // A, B, C: block, identity, recipient
    const logs = claims.map(([block, subject, r]) => log(claimed, { provider: H, subject, recipient: a(r), token: launch.token, quote: launch.quote, amount: 1n }, a(20), block, block));
    const order: bigint[] = [];
    f.reader.rpc.request = async <T>(_method: string, params?: unknown[]) => {
        const q = params![0] as { fromBlock: string; toBlock: string };
        const hit = logs.filter(l => BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock));
        order.push(...hit.map(l => BigInt(l.blockNumber!)));
        return hit as T;
    };
    await f.monitor.identity(30n, 10_000);
    assert.deepEqual(order.slice(0, 1), [25n], 'C (t=200) is processed first, by the head scan');
    const alerts = f.store.db.all<{ key: string; severity: string; payload: string }>("SELECT key,severity,payload FROM alerts WHERE key LIKE 'p9:identity%' ORDER BY key")
        .map(x => ({ ...x, payload: JSON.parse(x.payload) }));
    const claim = (block: bigint) => alerts.find(x => x.key.startsWith('p9:identity:') && BigInt(x.payload.block) === block)!;
    assert.equal(claim(25n).severity, 'warn', 'C alone');
    assert.equal(claim(11n).severity, 'warn', 'A with C: two identities');
    assert.equal(claim(12n).severity, 'critical', 'B completes the burst: A at 0, B at 100, C at 200, within one hour (the old backward-only window saw two)');
    assert.equal(claim(12n).payload.burst.identities, 3);
    assert.equal(claim(12n).payload.burst.alert, `p9:identity-burst:${T0}`);
    const bursts = alerts.filter(x => x.key.startsWith('p9:identity-burst:'));
    assert.equal(bursts.length, 1, 'one dedicated burst alert');
    assert.deepEqual([bursts[0]!.key, bursts[0]!.severity, bursts[0]!.payload.identities, bursts[0]!.payload.claims.length], [`p9:identity-burst:${T0}`, 'critical', 3, 3]);
    f.store.close();
});

test('AF-86 (AF-34): identityBurst slides a one-hour window over both sides of the claim; overlapping bursts share one alert', async () => {
    const r = (subject: string, ts: number) => ({ subject, key: `k${subject}${ts}`, ts });
    assert.equal(identityBurst([r('a', 0), r('b', 100)], 100), null, 'two identities');
    assert.deepEqual(identityBurst([r('c', 200), r('a', 0), r('b', 100)], 100)?.firstTs, 0);
    assert.equal(identityBurst([r('a', 0), r('b', 100), r('a', 200)], 200), null, 'distinct identities, not claims');
    // The claim must be inside the window: a burst an hour and more away is not this claim's.
    assert.equal(identityBurst([r('a', 0), r('b', 100), r('c', 200), r('d', 3_801)], 3_801), null);
    assert.equal(identityBurst([r('a', 0), r('b', 100), r('c', 200), r('d', 3_700)], 3_700)?.firstTs, 100, 'window [100, 3700]');
    assert.equal(identityBurst([r('a', 0), r('b', 3_600), r('c', 7_200)], 3_600), null, 'never two hours in one window');
    // The dedicated alert is deduplicated per burst: a claim joining it raises the same key with the claims merged.
    const f = fixture(), b1 = { firstTs: 0, identities: 3, claims: ['x', 'y', 'z'] };
    assert.equal(f.monitor.burstAlert(b1, 1), 'p9:identity-burst:0');
    assert.equal(f.monitor.burstAlert({ firstTs: 100, identities: 3, claims: ['y', 'z', 'w'] }, 2), 'p9:identity-burst:0', 'the window slid: same burst');
    assert.equal(f.monitor.burstAlert({ firstTs: 9_000, identities: 3, claims: ['p', 'q', 'r'] }, 3), 'p9:identity-burst:9000', 'a separate burst');
    const rows = f.store.db.all<{ key: string; payload: string; count: number }>("SELECT key,payload,count FROM alerts WHERE key LIKE 'p9:identity-burst:%' ORDER BY key");
    assert.equal(rows.length, 2);
    assert.deepEqual(JSON.parse(rows[0]!.payload).claims, ['x', 'y', 'z', 'w']);
    assert.equal(rows[0]!.count, 2);
    f.store.close();
});

// AF-86 (run B5): a rollback that orphans claims recomputes the p9:identity-burst alert naming them.
test('AF-86 (AF-34): a reorg orphaning burst claims recomputes the burst alert: still a burst keeps the survivors, otherwise resolved and marked orphanedAt', async () => {
    const T0 = 1_000_000n, burstKey = `p9:identity-burst:${T0 + 11n * 60n}`;
    const scan = async () => {
        const f = fixture(), claimed = event('IdentityClaims', 'Claimed');
        f.module.header = async (b: bigint) => ({ hash: H, timestamp: toHex(T0 + b * 60n) }); // a minute a block: all in one hour
        // Four identities, each to a fresh recipient, at blocks 11 to 14: a burst from block 13, joined by 14.
        const logs = [11n, 12n, 13n, 14n].map(b => log(claimed, { provider: H, subject: b, recipient: a(0x50 + Number(b)), token: launch.token, quote: launch.quote, amount: 1n }, a(20), b, b));
        f.reader.rpc.request = async <T>(_method: string, params?: unknown[]) => {
            const q = params![0] as { fromBlock: string; toBlock: string };
            return logs.filter(l => BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock)) as T;
        };
        await f.monitor.identity(20n, 10_000);
        const id = (b: bigint) => `${TX}:${toHex(b)}`;
        assert.deepEqual(JSON.parse(f.store.db.get<{ payload: string }>('SELECT payload FROM alerts WHERE key=?', burstKey)!.payload).claims, [11n, 12n, 13n, 14n].map(id));
        return { f, id };
    };
    // A reorg below block `cut`: a canonical checkpoint at the cut, every block above it replaced.
    const reorg = async (f: ReturnType<typeof fixture>, cut: bigint) => {
        f.store.db.run('INSERT INTO p9_monitor_checkpoints(stream,block,hash) VALUES(?,?,?)', 'identity:history', Number(cut), H.toLowerCase());
        f.module.header = async (b: bigint) => ({ hash: b <= cut ? H : TX, timestamp: toHex(T0 + b * 60n) });
        await f.monitor.recover('identity:history', f.monitor.cursor('identity:history')!, 50_000);
        const row = f.store.db.get<{ state: string; payload: string }>('SELECT state,payload FROM alerts WHERE key=?', burstKey)!;
        return { state: row.state, payload: JSON.parse(row.payload) };
    };
    {   // Block 14 orphaned: 11, 12 and 13 are still three identities within the hour.
        const { f, id } = await scan();
        // Run B8 item 5 (B5 #1): as the history backfill can leave them (a claim recorded after a later one): the burst
        // alert's firstTs earlier than any claim it names, and claim 13's own alert naming claim 14 in its burst.
        f.store.db.run("UPDATE alerts SET payload=json_set(payload,'$.firstTs',1) WHERE key=?", burstKey);
        f.store.db.run("UPDATE alerts SET payload=json_set(payload,'$.burst.claims',json(?)) WHERE key=?", JSON.stringify([11n, 12n, 13n, 14n].map(id)), `p9:identity:${id(13n)}`);
        const burst = await reorg(f, 13n);
        assert.deepEqual(burst.payload.claims, [11n, 12n, 13n].map(id));
        assert.equal(burst.payload.identities, 3);
        assert.deepEqual(burst.payload.orphanedClaims, [id(14n)]);
        assert.equal(burst.payload.orphanedAt, undefined, 'still a burst');
        assert.equal(burst.payload.firstTs, Number(T0 + 11n * 60n), 'firstTs: the earliest surviving claim (the key keeps its own)');
        const own = JSON.parse(f.store.db.get<{ payload: string }>('SELECT payload FROM alerts WHERE key=?', `p9:identity:${id(13n)}`)!.payload);
        assert.deepEqual(own.burst.claims, [11n, 12n, 13n].map(id), "a surviving claim's own alert drops the orphaned claim from its burst");
        assert.equal(own.burst.identities, 3);
        assert.deepEqual(own.burst.orphanedClaims, [id(14n)]);
        assert.equal(own.burst.orphanedAt, undefined);
        assert.equal(own.orphanedAt, undefined, 'the claim itself survives');
        f.store.close();
    }
    {   // Blocks 13 and 14 orphaned: two identities left, no burst.
        const { f, id } = await scan();
        // Run B8 item 5 (B5 #1): claim 12's own alert carrying the burst (as a backfill can leave it).
        f.store.db.run("UPDATE alerts SET payload=json_set(payload,'$.burst',json(?)) WHERE key=?", JSON.stringify({ claims: [11n, 12n, 13n].map(id), identities: 3 }), `p9:identity:${id(12n)}`);
        const burst = await reorg(f, 12n);
        const own = JSON.parse(f.store.db.get<{ payload: string }>('SELECT payload FROM alerts WHERE key=?', `p9:identity:${id(12n)}`)!.payload);
        assert.deepEqual([own.burst.claims, own.burst.identities, own.burst.orphanedClaims, own.burst.orphanedAt, own.orphanedAt],
            [[11n, 12n].map(id), 2, [id(13n)], 50_000, undefined], 'no longer a burst: burst.orphanedAt; the claim itself survives');
        assert.equal(burst.state, 'resolved');
        assert.equal(burst.payload.orphanedAt, 50_000);
        assert.deepEqual(burst.payload.claims, [11n, 12n].map(id));
        assert.equal(burst.payload.identities, 2);
        assert.deepEqual(burst.payload.orphanedClaims, [13n, 14n].map(id));
        // The claims' own alerts: the orphaned ones resolved and marked, as before, and (run B8 item 5, B5 #2) with resolved_at.
        const marked = f.store.db.all<{ key: string; state: string; resolved_at: number | null }>("SELECT key,state,resolved_at FROM alerts WHERE key LIKE 'p9:identity:%' AND json_extract(payload,'$.orphanedAt') IS NOT NULL ORDER BY key");
        assert.deepEqual(marked.map(r => r.key), [13n, 14n].map(b => `p9:identity:${id(b)}`).sort());
        for (const r of marked) assert.deepEqual([r.state, r.resolved_at], ['resolved', 50_000]);
        assert.equal(f.store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE state='resolved' AND resolved_at IS NULL")!.n, 0, 'no resolved row without resolved_at');
        f.store.close();
    }
});

// Run B9 item 2 (AF-162): an identity rollback recomputes each surviving claim's severity and the burst alert's key.
test('Run B9 item 2 (AF-162): a rollback returns claims no longer in a burst to their own severity and re-keys a burst that holds to its earliest surviving claim', async () => {
    const T0 = 1_000_000n, claimed = event('IdentityClaims', 'Claimed');
    // Head blocks 25-27 (identities 3-5) are scanned first and form the burst, keyed at block 25's time. The history
    // backfill then adds the older blocks 11 and 12 (identities 1, 2) and, with `extra`, 13 (identity 6): each is
    // raised critical with the burst it joins, and the burst alert keeps its first key.
    const at: Record<string, bigint> = { '11': T0, '12': T0 + 100n, '13': T0 + 150n, '25': T0 + 200n, '26': T0 + 300n, '27': T0 + 400n };
    const scan = async (extra: boolean) => {
        const f = fixture();
        f.module.header = async (b: bigint) => ({ hash: H, timestamp: toHex(at[String(b)] ?? T0 + b * 600n) });
        const blocks: [bigint, bigint][] = [[11n, 1n], [12n, 2n], ...(extra ? [[13n, 6n] as [bigint, bigint]] : []), [25n, 3n], [26n, 4n], [27n, 5n]];
        const logs = blocks.map(([b, subject]) => log(claimed, { provider: H, subject, recipient: a(0x60 + Number(b)), token: launch.token, quote: launch.quote, amount: 1n }, a(20), b, b));
        f.reader.rpc.request = async <T>(_method: string, params?: unknown[]) => {
            const q = params![0] as { fromBlock: string; toBlock: string };
            return logs.filter(l => BigInt(l.blockNumber!) >= BigInt(q.fromBlock) && BigInt(l.blockNumber!) <= BigInt(q.toBlock)) as T;
        };
        await f.monitor.identity(30n, 10_000);
        return f;
    };
    const id = (b: bigint) => `${TX}:${toHex(b)}`;
    const rows = (f: ReturnType<typeof fixture>) => f.store.db.all<{ key: string; severity: string; state: string; payload: string }>("SELECT key,severity,state,payload FROM alerts WHERE key LIKE 'p9:identity%' ORDER BY key")
        .map(r => ({ ...r, payload: JSON.parse(r.payload) }));
    const claim = (f: ReturnType<typeof fixture>, b: bigint) => rows(f).find(r => r.key === `p9:identity:${id(b)}`)!;
    const reorg = async (f: ReturnType<typeof fixture>, cut: bigint) => {
        f.store.db.run('INSERT INTO p9_monitor_checkpoints(stream,block,hash) VALUES(?,?,?)', 'identity:history', Number(cut), H.toLowerCase());
        f.module.header = async (b: bigint) => ({ hash: b <= cut ? H : TX, timestamp: toHex(at[String(b)] ?? T0 + b * 600n) });
        await f.monitor.recover('identity:history', f.monitor.cursor('identity:history')!, 50_000);
    };
    const firstKey = `p9:identity-burst:${T0 + 200n}`;
    {   // Below the threshold: blocks 25-27 orphaned leave identities 1 and 2.
        const f = await scan(false);
        assert.deepEqual([11n, 12n, 25n, 26n, 27n].map(b => claim(f, b).severity), ['critical', 'critical', 'warn', 'warn', 'critical']);
        assert.deepEqual(rows(f).filter(r => r.key.startsWith('p9:identity-burst:')).map(r => r.key), [firstKey]);
        await reorg(f, 24n);
        for (const b of [11n, 12n]) {
            const c = claim(f, b);
            assert.equal(c.severity, 'warn', `claim ${b}: its own severity (a fresh recipient), no longer critical`);
            assert.equal(c.payload.burst.orphanedAt, 50_000);
            assert.equal(c.payload.orphanedAt, undefined, 'the claim itself stands');
        }
        const bursts = rows(f).filter(r => r.key.startsWith('p9:identity-burst:'));
        assert.deepEqual(bursts.map(r => [r.key, r.state, r.payload.orphanedAt]), [[firstKey, 'resolved', 50_000]], 'the burst alert resolves');
        f.store.close();
    }
    {   // Still a burst: blocks 25-27 orphaned leave identities 1, 2 and 6, from block 11's time.
        const f = await scan(true);
        await reorg(f, 24n);
        const newKey = `p9:identity-burst:${T0}`;
        const bursts = rows(f).filter(r => r.key.startsWith('p9:identity-burst:'));
        assert.deepEqual(bursts.map(r => [r.key, r.state, r.severity]), [[newKey, 'firing', 'critical']], 'the burst holds, re-keyed to its earliest surviving claim');
        assert.deepEqual([bursts[0]!.payload.firstTs, bursts[0]!.payload.identities, bursts[0]!.payload.orphanedAt], [Number(T0), 3, undefined]);
        assert.deepEqual([...bursts[0]!.payload.claims].sort(), [11n, 12n, 13n].map(id).sort());
        for (const b of [11n, 12n, 13n]) {
            const c = claim(f, b);
            assert.equal(c.severity, 'critical', `claim ${b} is still in the burst`);
            assert.deepEqual([c.payload.burst.alert, c.payload.burst.firstTs, c.payload.burst.orphanedAt], [newKey, Number(T0), undefined]);
        }
        f.store.close();
    }
    {   // No rollback of a claim (the reorg is above every claim): nothing changes.
        const f = await scan(true);
        const before = rows(f);
        await reorg(f, 28n);
        assert.deepEqual(rows(f), before);
        assert.ok(before.some(r => r.key === firstKey) && before.filter(r => r.severity === 'critical').length >= 4);
        f.store.close();
    }
});
