import type { Address, Hex } from 'viem';
import type { RawState } from '../src/modules/p6p7/buckets.ts';
import type { RpcPool } from '../src/core/rpc/pool.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../src/core/store/index.ts';
import { P6P7Runtime } from '../src/modules/p6p7/runtime.ts';
import { setRuntime, getRuntime } from '../src/core/api/observations.ts';
import { encodeAbiParameters, parseAbiParameters, toFunctionSelector } from 'viem';
console.log('GK5 probes: one synthetic launch, two interleaved snapshots, two tail outcomes; actual P6P7Runtime with injected read responses, memory DB only; zero live endpoints.');
const a = (n: number): Address => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const launch: RawState["launch"] = { token: '0xf000000000000000000000000000000000000001', quote: '0x3600000000000000000000000000000000000000', payout: '0x3600000000000000000000000000000000000000', portal: a(1), creator: a(2), locker: a(3), hook: a(4), splitter: a(5), tracker: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex };
const base: RawState = { launch, collect0: 0n, collect1: 0n, balanceQuote: 0n, accountedQuote: 0n, balanceToken: 0n, accountedToken: 0n, creatorQuote: 0n, creatorToken: 0n, holderReserve: 0n, principalQuote: 0n, failures: [] };
test('older full pass cannot overwrite newer tail', async () => {
    const store = Store.open(':memory:');
    let release!: () => void, entered!: () => void;
    const stalled = new Promise<void>(r => release = r), hit = new Promise<void>(r => entered = r);
    const rpc = { async request(_method: string, params: unknown[]) { const call = params[0] as {
            data: Hex;
        }, block = params[1]; if (call.data === toFunctionSelector('decimals()'))
            return encodeAbiParameters(parseAbiParameters('uint8'), [6]); if (block === '0x64') {
            entered();
            await stalled;
        } throw Error('deliberate unavailable price'); } };
    const runtime = new P6P7Runtime(store, rpc as unknown as RpcPool);
    const older = runtime.accept([base], 100);
    await hit;
    await runtime.accept([{ ...base, balanceQuote: 100000000n }], 101);
    assert.equal(store.db.get<{
        value_usd: number;
    }>('SELECT value_usd FROM targets')!.value_usd, 100);
    release();
    await older;
    assert.equal(store.db.get('SELECT value_usd FROM targets')?.value_usd, 100, 'stale full state deleted/replaced newer target');
    assert.equal(store.db.get<{
        block: number;
    }>('SELECT block FROM keeper_observations')!.block, 101);
    console.log('PASS race: newer101 $100 target survives stalled full100 zero state');
    store.close();
});
test('failed tail does not renew successful freshness', async () => {
    const store = Store.open(':memory:');
    const runtime = new P6P7Runtime(store, { async blockNumber() { return 200; } } as unknown as RpcPool);
    runtime.census.reader.read = async () => [1, 1].map(() => ({ success: true, data: encodeAbiParameters(parseAbiParameters('uint256'), [1n]) }));
    setRuntime(store, 'tail:p6p7', 123);
    runtime.census.tick = async () => ({ full: false, block: 200, states: [{ ...base, failures: ['balanceQuote'] }] });
    await runtime.scan(false);
    assert.equal(getRuntime(store, 'tail:p6p7'), 123, 'failed tail was presented as fresh');
    runtime.census.tick = async () => { store.db.run("UPDATE registry_schedule SET tail_at=777 WHERE module='p6p7'"); return { full: false, block: 201, states: [base] }; };
    await runtime.scan(false);
    assert.equal(getRuntime(store, 'tail:p6p7'), 777, 'successful tail should use Census successful timestamp');
    console.log('PASS tail: partial failure preserves123; actual successful timestamp777 propagates');
    store.close();
});


test('failing first dirty batch yields to the forty-first launch before any RPC',async()=>{
 const store=Store.open(':memory:');
 const runtime=new P6P7Runtime(store,{async blockNumber(){throw Error('head RPC unavailable');}} as unknown as RpcPool);
 const now=Date.now();
 for(let n=1;n<=41;n++) setRuntime(store,`dirty:p6p7:${a(n)}`,{token:a(n),block:10,at:now},now);
 await assert.rejects(runtime.dirty(),/head RPC unavailable/);
 assert.equal(runtime.follower.pending(40).length,1);
 assert.equal(runtime.follower.pending(1)[0]!.token,a(41));
 store.close();
});
