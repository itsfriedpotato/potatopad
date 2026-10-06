import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Address } from 'viem';
import { decodeFunctionData } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { Planner, PriceGate } from '../src/core/planner/index.ts';
import type { TargetRow } from '../src/core/planner/index.ts';
import { Pricer, PRICE_TTL_MS, quotePerToken, tokenSideValue } from '../src/core/pricer/index.ts';
import { sqrtAtTick } from '../src/core/pricer/tick.ts';
import { LaunchRegistry } from '../src/core/registry/index.ts';
import { enqueueState } from '../src/modules/p6p7/planner.ts';
import { action, bundle } from '../src/modules/p6p7/actions.ts';
import { dispatch } from '../src/modules/p6p7/runner.ts';
import { AGGREGATE3 } from '../src/core/rpc/multicall.ts';
import { verifyReceipt } from '../src/core/verify/index.ts';
import { QUOTES } from '../src/modules/p6p7/buckets.ts';
import type { RawState } from '../src/modules/p6p7/buckets.ts';
const addr = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const fixture = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/census-2026-10-06.json.gz', import.meta.url))).toString());
const state = (i = 0): RawState => Object.fromEntries(Object.entries(fixture.states[i]).map(([k, v]) => [k, k === 'launch' || k === 'failures' ? v : v === null ? null : BigInt(v as string)])) as unknown as RawState;
const input = (n: number, valueUsd: number, kind = 'distribute') => ({ module: 'p6p7', kind, token: addr(n), calldata: '0x', valueUsd, hasValue: true, floorEligible: false });
test('pool drawdown pause survives a zero balance and target recreation',()=>{
    const s=Store.open(':memory:'),p=new Planner(s),g=new PriceGate(s);
    const row=p.enqueue(input(1,10),1000)!;g.observe(row.token,100,1000);
    assert.equal(g.check(row,90,1001).allow,false);
    p.enqueue({...input(1,0),hasValue:false},1002);
    const replacement=p.enqueue(input(1,10),1003)!;assert.notEqual(replacement.id,row.id);
    assert.equal(g.check(replacement,100,1004).allow,false);
    assert.equal(g.check(replacement,100,901001).allow,true);s.close();
});
test('streaming queue is immediately durable; .01 floor, no gas multiple; lanes and oldest tail', () => {
    const s = Store.open(':memory:'), p = new Planner(s);
    assert.equal(p.enqueue(input(1, .009), 1), undefined);
    const first = p.enqueue(input(2, .01), 2)!;
    assert.equal(p.due('normal', 2).length, 1);
    p.enqueue(input(3, 6000), 3);
    p.enqueue(input(4, 50), 4);
    assert.equal(p.due('big', 4)[0]!.token, addr(3));
    assert.equal(p.due('tail', 4)[0]!.id, first.id);
    assert.equal(p.due('normal', 4)[0]!.token, addr(4));
    assert.equal(p.enqueue({ ...input(5, 0), floorEligible: true }, 5)!.value_usd, 0);
    assert.equal(p.enqueue({ ...input(6, 0), floorEligible: false }, 6), undefined);
    s.close();
});
test('big cadence allows30/hour; atomic reservation prevents another worker taking same target', () => {
    const s = Store.open(':memory:'), p = new Planner(s), r = p.enqueue(input(1, 5000), 0)!;
    assert.equal(p.reserve(r, 0), true);
    assert.equal(p.reserve(r, 0), false);
    p.markSubmitted(r, 0);
    assert.equal(p.due('big', 119999).length, 0);
    assert.equal(p.due('big', 120000).length, 1);
    p.reserve(p.due('big', 120000)[0]!, 120000);
    p.recoverReservations(120001);
    assert.equal(p.due('big', 120001).length, 1);
    s.close();
});
test('pool-local drawdown pauses only that pool, lowest price selected, big15% bound', () => {
    const s = Store.open(':memory:'), p = new Planner(s), g = new PriceGate(s), a = p.enqueue(input(1, 100), 0)!, b = p.enqueue(input(2, 6000), 0)!;
    g.observe(a.token, 1, 0);
    g.observe(b.token, 1, 0);
    assert.equal(g.check(a, .969, 1).allow, false);
    assert.equal(g.check(b, .86, 1).allow, true);
    assert.equal(p.due('normal', 2).length, 0);
    assert.equal(p.due('big', 2).length, 1);
    assert.equal(g.check(b, undefined, 1).reason, 'price-unavailable');
    s.close();
});
test('pricing order, minimum disagreement, per-asset failure, lastgood expiry and no hardcoded USD', async () => {
    const s = Store.open(':memory:');
    let now = 1000, chain = [2, 1.5], llamaCalls = 0;
    const p = new Pricer(s, { now: () => now, onchain: async () => chain, defillama: async () => { llamaCalls++; return { price: 1, at: now }; } });
    assert.equal((await p.resolve(addr(1)))!.price, 1.5);
    assert.equal(llamaCalls, 0);
    chain = [];
    assert.equal((await p.resolve(addr(1)))!.source, 'defillama');
    const fallback = new Pricer(s, { now: () => now, onchain: async () => { throw new Error('rpc'); }, defillama: async () => undefined });
    now += PRICE_TTL_MS;
    assert.equal((await fallback.resolve(addr(1)))!.source, 'last-good');
    now++;
    assert.equal(await fallback.resolve(addr(1)), undefined);
    assert.equal(await fallback.resolve(addr(2)), undefined);
    s.close();
});
test('token raw cap and dust exception require positive credible price/reserve, zero remains truthful', () => {
    assert.deepEqual(tokenSideValue(10n ** 18n, 18, 10, 2, 1), { usd: 2, floorEligible: true });
    assert.deepEqual(tokenSideValue(10n ** 18n, 18, 10, 20, 0), { usd: 0, floorEligible: true });
    for (const [spot, reserve] of [[undefined, 10], [10, undefined], [0, 10], [10, 0], [NaN, 10]])
        assert.deepEqual(tokenSideValue(1n, 18, spot, reserve, 0), { usd: 0, floorEligible: false });
    assert.equal(quotePerToken(1n << 96n, addr(1), addr(2), 18, 6), 1e12);
    assert.equal(quotePerToken(2n << 96n, addr(2), addr(1), 18, 18), .25);
    assert.equal(sqrtAtTick(0), 1n << 96n);
    assert.equal(sqrtAtTick(-887272), 4295128739n);
    assert.equal(sqrtAtTick(887272), 1461446703485210103287273052203988822378723970342n);
    assert.throws(() => sqrtAtTick(887273));
});
test('real3323 population: planner targets contain independent swarm .01 targets', () => {
    const s = Store.open(':memory:'), p = new Planner(s);
    const expected = new Set<string>();
    let c = 0, d = 0, cl = 0;
    for (let i = 0; i < fixture.states.length; i++) {
        const r = state(i), quote = r.launch.quote, scale = 10 ** QUOTES[quote]!.decimals, price = fixture.prices[quote];
        const col = Number(BigInt(quote) < BigInt(r.launch.token) ? r.collect0! : r.collect1!) / scale * price;
        const un = Number(r.balanceQuote! > r.accountedQuote! ? r.balanceQuote! - r.accountedQuote! : 0n) / scale * price;
        const claim = Number(r.creatorQuote!) / scale * price;
        for (const [k, value] of [['collect', col], ['distribute', un], ['claim', claim]] as const)
            if (value >= .01) {
                expected.add(k + ':' + r.launch.token);
                if (k === 'collect')
                    c++;
                if (k === 'distribute')
                    d++;
                if (k === 'claim')
                    cl++;
            }
        enqueueState(p, r, { quotePrices: fixture.prices, tokenDecimals: 18 }, 1);
    }
    const actual = new Set(p.due('tail', 1, 10000).map(r => r.kind + ':' + r.token));
    assert.equal(expected.size, 5);
    assert.deepEqual({ c, d, cl }, { c: 2, d: 3, cl: 0 });
    for (const t of expected)
        assert.ok(actual.has(t), t);
    assert.ok(actual.size >= expected.size);
    s.close();
});
test('failed raw read preserves target; token-only read is eligible only with measured price and reserve', () => {
    const s = Store.open(':memory:'), p = new Planner(s);
    const r = state();
    r.balanceQuote = 0n;
    r.accountedQuote = 0n;
    r.balanceToken = 1n << 100n;
    r.accountedToken = 0n;
    const value = { quotePrices: fixture.prices, tokenDecimals: 18, tokenSpotUsd: 1, poolQuoteReserveUsd: 20 };
    const rows = enqueueState(p, r, value, 1);
    assert.ok(rows.some(t => t.kind === 'distribute' && t.value_usd === 0));
    r.balanceQuote = null;
    enqueueState(p, r, value, 2);
    assert.ok(p.due('tail', 2).some(t => t.kind === 'distribute'));
    s.close();
});
test('same-kind bundles25/100/20, max25 distribute, proofs consume distinct logs', () => {
    const s = Store.open(':memory:'), p = new Planner(s);
    const l = state().launch;
    const rows = Array.from({ length: 25 }, (_, i) => ({ row: p.enqueue(input(i + 1, 1, 'collect'), 0)!, launch: { ...l, token: addr(i + 1), locker: addr(i + 100) } }));
    const b = bundle(rows), decoded = decodeFunctionData({ abi: AGGREGATE3, data: b.data });
    assert.equal(decoded.args[0].length, 25);
    assert.ok(decoded.args[0].every(c => c.allowFailure));
    assert.throws(() => bundle([...rows, { ...rows[0]!, row: { ...rows[0]!.row, id: 99 } }]), /over-cap/);
    assert.equal(verifyReceipt({ status: '0x1', blockNumber: '0x1', logs: [{ address: b.proof[0]!.address, topics: [b.proof[0]!.topic0], data: '0x'+ '0'.repeat(63)+'1'+'0'.repeat(64) }] }, b.proof).verdict, 'partial');
    const dr = rows.slice(0, 2).map(x => ({ ...x, row: { ...x.row, kind: 'distribute', value_usd: 26 } }));
    assert.throws(() => bundle(dr), /alone/);
    s.close();
});
test('dispatch releases reservations on sender refusal and validates recipient proof', async () => {
    const s = Store.open(':memory:'), p = new Planner(s), l = state().launch, reg = new LaunchRegistry(s);
    reg.savePage([l], l.portal, 1, 1);
    const r = p.enqueue({ ...input(1, 2, 'claim'), token: l.token }, 0)!;
    const a = action(r, l);
    assert.equal(a.proof[0]!.topics!.length, 1);
    const result = await dispatch({ planner: p, registry: reg, priceNow: async () => 1, submit: async () => ({ status: 'refused', reason: 'send-off', detail: 'dry' }) }, 'normal', 1);
    assert.equal(result!.status, 'refused');
    assert.equal(p.due('normal', 1001).length, 1);
    s.close();
});
test('pending journal survives cooldown, proof reconciliation requeues only unproved, IDs never reused', async () => {
    const { Journal } = await import('../src/core/journal/index.ts');
    const s = Store.open(':memory:'), p = new Planner(s), j = new Journal(s, 31337, () => 10);
    const one = p.enqueue(input(1, 10, 'collect'), 0)!, two = p.enqueue(input(2, 10, 'collect'), 0)!;
    const id = j.insert({ wallet: addr(500), nonce: 0, hash: '0x' + '11'.repeat(32), raw: '0x00', targets: [String(one.id), String(two.id)], module: 'p6p7', kind: 'bundle-collect', actionId: 'two-targets', to: addr(500), data: '0x00', gas: 100000n, gasPrice: 1n, proof: [] });
    p.markSubmitted(one, 0);
    p.markSubmitted(two, 0);
    assert.equal(p.due('tail', 100000000).length, 0);
    assert.equal(p.reserve(one, 100000000), false);
    j.markIncluded(id, 10, 1, 'partial', { proved: [String(one.id)], unproved: [String(two.id)] });
    p.reconcileJournal(100);
    assert.equal(s.db.get('SELECT id FROM targets WHERE id=?', one.id), undefined);
    assert.equal(p.due('tail', 100)[0]!.id, two.id);
    p.requeue(two.id, 10000, 'manual-pause');
    p.reconcileJournal(200);
    assert.equal(p.due('tail', 200).length, 0, 'already-applied receipt must not undo pause');
    const replacement = p.enqueue(input(1, 12, 'collect'), 300)!;
    assert.ok(replacement.id > two.id);
    s.close();
});
test('real sevenquote source replay:14 positive pool/unit observations, no historical constants', async () => {
    const { onchainQuotePrices } = await import('../src/modules/p6p7/quote-pricer.ts');
    const f = JSON.parse(readFileSync(new URL('../docs/GK-4_PRICE_EVIDENCE_drpc.json', import.meta.url), 'utf8'));
    let i = 2;
    const rpc = { async request(method: string, params: unknown[]) {
            const r = f.transcript[i++];
            assert.equal(r.method, method);
            assert.deepEqual(r.params, params);
            if (r.response.error)
                throw new Error('recorded RPC failure');
            return r.response.result;
        } };
    let observations = 0;
    for (const expected of f.results) {
        assert.equal(expected.error, undefined);
        const prices = await onchainQuotePrices(rpc, expected.asset, f.block);
        assert.deepEqual(prices, expected.prices);
        observations += prices.length;
    }
    assert.equal(observations, 14);
    assert.equal(i, f.transcript.length);
});
test('zero to positive observations cannot replace pending or reserved target identity', async () => {
    const { Journal } = await import('../src/core/journal/index.ts');
    const s = Store.open(':memory:'), p = new Planner(s), j = new Journal(s, 31337);
    const row = p.enqueue(input(1, 2, 'collect'), 0)!;
    assert.ok(p.reserve(row, 0));
    p.enqueue({ ...input(1, 0, 'collect'), hasValue: false }, 1);
    assert.equal(p.enqueue(input(1, 3, 'collect'), 2)!.id, row.id);
    j.insert({ wallet: addr(500), nonce: 0, hash: '0x' + '22'.repeat(32), raw: '0x00', targets: [String(row.id)], module: 'p6p7', kind: 'collect', actionId: 'pending-zero', to: addr(500), data: '0x00', gas: 100000n, gasPrice: 1n, proof: [] });
    p.markSubmitted(row, 3);
    p.enqueue({ ...input(1, 0, 'collect'), hasValue: false }, 4);
    assert.equal(p.enqueue(input(1, 4, 'collect'), 5)!.id, row.id);
    assert.equal(p.due('normal', 999999999).length, 0);
    s.close();
});
test('failed included big action retains the30perhour cadence', async () => {
    const { Journal } = await import('../src/core/journal/index.ts');
    const s = Store.open(':memory:'), p = new Planner(s), j = new Journal(s, 31337);
    const row = p.enqueue(input(1, 5000), 0)!;
    const id = j.insert({ wallet: addr(500), nonce: 0, hash: '0x' + '33'.repeat(32), raw: '0x00', targets: [String(row.id)], module: 'p6p7', kind: 'distribute', actionId: 'big-revert', to: addr(500), data: '0x00', gas: 100000n, gasPrice: 1n, proof: [] });
    p.markSubmitted(row, 0);
    j.markIncluded(id, 1, 0, 'reverted', { proved: [], unproved: [String(row.id)] });
    p.reconcileJournal(100);
    assert.equal(p.due('big', 119999).length, 0);
    assert.equal(p.due('big', 120000).length, 1);
    s.close();
});
test('census read callback streams first40 before next chunk, awaits callback, propagates enqueue failure', async () => {
    const { MulticallReader } = await import('../src/core/rpc/multicall.ts');
    const { readStates } = await import('../src/modules/p6p7/read.ts');
    const { encodeAbiParameters, parseAbiParameters } = await import('viem');
    let calls = 0;
    const reader = new MulticallReader({ request: async () => { throw new Error('offline'); } }, addr(1));
    reader.read = async (reqs) => { calls++; return reqs.map(r => ({ success: true, data: r.data === '0xe5225381' ? encodeAbiParameters(parseAbiParameters('uint256,uint256'), [1n, 1n]) : encodeAbiParameters(parseAbiParameters('uint256'), [1n]) })); };
    const launch = state().launch, batches: number[] = [];
    await readStates(reader, Array.from({ length: 41 }, () => launch), 100, async (batch) => { batches.push(batch.length); if (batches.length === 1) {
        assert.equal(calls, 2);
        await Promise.resolve();
        assert.equal(calls, 2);
    } });
    assert.deepEqual(batches, [40, 1]);
    calls = 0;
    await assert.rejects(readStates(reader, Array.from({ length: 41 }, () => launch), 100, () => { throw new Error('queue failed'); }), /queue failed/);
    assert.equal(calls, 2);
});

test('successful completion and re-observation preserve per-pool send cadence', () => {
 const store=Store.open(':memory:'), planner=new Planner(store);
 const row=planner.enqueue(input(91,6000),0)!;
 planner.markSubmitted(row,0);
 planner.complete(row.id);
 const newer=planner.enqueue(input(91,6000),1)!;
 assert.notEqual(newer.id,row.id);
 assert.equal(planner.due('big',119999).length,0);
 assert.equal(planner.due('big',120000).length,1);
 const restarted=new Planner(store);
 assert.equal(restarted.due('tail',119999).length,0);
 store.close();
});

test('zero-value or malformed P6P7 event cannot complete queued work',()=>{
    const s=Store.open(':memory:'),p=new Planner(s),l=state().launch;
    for(const kind of ['collect','distribute','claim'] as const){
        const row=p.enqueue({...input(1,2,kind),token:l.token},0)!;
        const built=action(row,l),proof=JSON.parse(JSON.stringify(built.proof));
        const words=proof[0].nonzeroDataWords;
        const topics=[proof[0].topic0,...(proof[0].topics??[])];
        const verdict=(data:string)=>verifyReceipt({status:'0x1',blockNumber:'0x1',logs:[{address:proof[0].address,topics,data}]},proof).verdict;
        assert.equal(verdict('0x'+'0'.repeat(64*words)),'no-proof');
        assert.equal(verdict('0x'+'0'.repeat(64*words-1)+'1'),'proved');
        assert.equal(verdict('0x01'),'no-proof');
        assert.equal(verdict('0x'+'0'.repeat(64*words)+'1'),'no-proof');
    }
    s.close();
});

test('unpriced top100 are deferred so healthy lower-ranked pool is reached next pass',async()=>{
    const s=Store.open(':memory:'),p=new Planner(s),registry=new LaunchRegistry(s),l=state().launch;
    const launches=Array.from({length:101},(_,i)=>({...l,token:addr(i+1),splitter:addr(i+1000),poolId:('0x'+(i+1).toString(16).padStart(64,'0')) as `0x${string}`}));
    registry.savePage(launches,l.portal,101,1);
    launches.forEach((launch,i)=>{p.enqueue({...input(i+1,i===100?10:1000,'distribute'),token:launch.token},0);new PriceGate(s).observe(launch.token,1,0);});
    let submissions=0;
    const deps={planner:p,registry,priceNow:async(row:TargetRow)=>row.token===launches[100]!.token?1:undefined,
        submit:async()=>{submissions++;return {status:'refused',reason:'send-off',detail:'test'} as const;}};
    await dispatch(deps,'normal',1);
    assert.equal(submissions,0);assert.equal(p.due('normal',1).length,1);
    await dispatch(deps,'normal',2);
    assert.equal(submissions,1);
    s.close();
});

test('one failed optional pool cannot discard an earlier verified lower onchain quote',async()=>{
    const {onchainQuotePrices}=await import('../src/modules/p6p7/quote-pricer.ts');
    const asset='0xece5ca8bf9220718e5727754026757512212cb3c',usdc='0x3600000000000000000000000000000000000000',pool=addr(111);
    const word=(x:bigint|string)=>'0x'+BigInt(x).toString(16).padStart(64,'0');
    const replies=[word(pool),word(usdc),word(asset),word(100n),word(1000n),word(1000000n),word((1n<<96n)*1000000n)];let i=0, fallbacks=0;
    const rpc={async request(){if(i>=replies.length)throw Error('later pool unavailable');return replies[i++]!;}};
    const store=Store.open(':memory:');
    const price=await new Pricer(store,{onchain:a=>onchainQuotePrices(rpc,a,1),defillama:async()=>{fallbacks++;return {price:10,at:100};},now:()=>100}).resolve(asset);
    assert.equal(i,7);assert.equal(price!.price,1);assert.equal(price!.source,'pool');assert.equal(fallbacks,0);
    store.close();
});
