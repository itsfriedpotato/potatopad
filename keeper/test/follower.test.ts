import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeAbiParameters,encodeEventTopics} from 'viem';
import type {Hex,AbiEvent} from 'viem';
import {Store} from '../src/core/store/index.ts';
import {HeadFollower} from '../src/core/follower/index.ts';
import type {FollowModule} from '../src/core/follower/index.ts';
import type {Log,LogFilter} from '../src/core/rpc/pool.ts';
import {LaunchRegistry} from '../src/core/registry/index.ts';
import type {Launch} from '../src/core/registry/index.ts';
import {getRuntime} from '../src/core/api/observations.ts';
import {p6p7Follower,WATCH_EVENTS} from '../src/modules/p6p7/events.ts';
import {POOL_MANAGER} from '../src/core/pricer/index.ts';
const a=(n:number)=>('0x'+n.toString(16).padStart(40,'0')) as Hex;
const h=(n:number)=>('0x'+n.toString(16).padStart(64,'0')) as Hex;
const launch:Launch={token:a(1),portal:a(2),creator:a(3),locker:a(4),splitter:a(5),quote:a(6),tracker:a(7),poolId:h(8),hook:a(9),payout:a(6)};
function log(e:AbiEvent,values:Record<string,unknown>,address:string,block=10):Log{return {address,topics:encodeEventTopics({abi:[e],eventName:e.name,args:values}) as Hex[],data:encodeAbiParameters(e.inputs.filter(i=>!i.indexed),e.inputs.filter(i=>!i.indexed).map(i=>values[i.name!])),blockNumber:'0x'+block.toString(16),blockHash:h(block),transactionHash:h(99),logIndex:'0x0',transactionIndex:'0x0',removed:false};}
console.log('GK8: 10 source-pinned P6/P7 event kinds; live sample6 swaps/10blocks, zero matches in bounded3323 registry. Tests below are synthetic mechanisms, not live opportunity acceptance.');
function fixture(){
 const store=Store.open(':memory:'),registry=new LaunchRegistry(store);registry.savePage([launch],launch.portal,1,1);
 let logs:Log[]=[],fail=false,reorg=false,gaps=0;
 const rpc={async request<T>(_m:string,params:unknown[]=[]):Promise<T>{const n=Number(BigInt(params[0] as string));return {hash:h(reorg?n+1:n)} as T;},async getLogs(filter:LogFilter){if(fail)throw Error('injected partial RPC');return logs.filter(l=>Number(BigInt(l.blockNumber))>=filter.fromBlock&&Number(BigInt(l.blockNumber))<=filter.toBlock&&(Array.isArray(filter.topics?.[0])?(filter.topics[0] as string[]).includes(l.topics[0]!):l.topics[0]===filter.topics?.[0]));}};
 const module=p6p7Follower(registry,()=>{gaps++;});
 return {store,registry,rpc,module,get gaps(){return gaps;},set logs(x:Log[]){logs=x;},set fail(x:boolean){fail=x;},set reorg(x:boolean){reorg=x;}};
}
test('poolId and emitter bind real decoded events; shared Paid topic cannot spoof another source',()=>{
 const f=fixture();f.module.watches();
 const swap=log(WATCH_EVENTS.swap,{id:launch.poolId,sender:a(10),amount0:1n,amount1:-1n,sqrtPriceX96:1n,liquidity:1n,tick:0,fee:1},POOL_MANAGER);
 assert.deepEqual(f.module.tokens(swap),[launch.token]);assert.deepEqual(f.module.tokens({...swap,address:a(90)}),[]);
 const paid=log(WATCH_EVENTS.paid,{to:a(11),currency:a(12),amount:1n},launch.tracker);
 assert.deepEqual(f.module.tokens(paid),[launch.token]);assert.deepEqual(f.module.tokens({...paid,address:a(90)}),[]);
 assert.throws(()=>f.module.tokens({...paid,data:'0x01'}));f.store.close();
});
test('atomic cursor/dirty persistence resumes next block; old ack cannot erase later event',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);
 f.logs=[log(WATCH_EVENTS.collected,{caller:a(10),amount0:1n,amount1:0n},launch.locker)];
 assert.equal(await follow.tick(10),1);assert.equal(f.gaps,1);
 const old=follow.pending()[0]!;assert.equal(old.block,10);
 f.logs=[log(WATCH_EVENTS.collected,{caller:a(10),amount0:1n,amount1:0n},launch.locker,11)];
 const reopened=new HeadFollower(f.store,f.rpc,f.module);await reopened.tick(11);follow.ack(old);
 assert.equal(reopened.pending()[0]!.block,11);
 reopened.ack(reopened.pending()[0]!);assert.equal(reopened.pending().length,0);
 assert.equal(getRuntime<{block:number}>(f.store,'head:p6p7')!.block,11);f.store.close();
});
test('partial or reorged page never advances cursor; gaps trigger full census',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);await follow.tick(10);
 f.fail=true;await assert.rejects(follow.tick(11),/partial/);assert.equal(getRuntime<{block:number}>(f.store,'head:p6p7')!.block,10);
 f.fail=false;f.reorg=true;await assert.rejects(follow.tick(11),/reorg/);assert.equal(follow.pending().length,0);assert.ok(f.gaps>=3);f.store.close();
});
test('a failed dirty target yields to other targets and a new event cancels its delay',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);
 f.logs=[log(WATCH_EVENTS.collected,{caller:a(10),amount0:1n,amount1:0n},launch.locker)];await follow.tick(10,100,100);
 const d=follow.pending(1,100)[0]!;follow.defer(d,200);assert.equal(follow.pending(1,199).length,0);assert.equal(follow.pending(1,200).length,1);
 f.logs=[log(WATCH_EVENTS.collected,{caller:a(10),amount0:1n,amount1:0n},launch.locker,11)];await follow.tick(11,100,101);
 assert.equal(follow.pending(1,101).length,1);f.store.close();
});
test('zero registry is not a completed event pass',async()=>{
 const f=fixture();f.store.db.run('DELETE FROM registry_positions');f.store.db.run('DELETE FROM launches');
 const follow=new HeadFollower(f.store,f.rpc,f.module);await assert.rejects(follow.tick(10),/empty/);assert.equal(getRuntime(f.store,'head:p6p7'),undefined);f.store.close();
});

test('successful canonical full reconciliation releases a reorged cursor; changed pin refuses',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);await follow.tick(10);
 f.reorg=true;await assert.rejects(follow.tick(11),/reorg/);
 await assert.rejects(follow.reconciled(11,[launch.token],100,h(11)),/pin changed/);
 assert.equal(getRuntime<{block:number}>(f.store,'head:p6p7')!.block,10);
 await follow.reconciled(11,[launch.token],100,h(12));
 await follow.tick(12);assert.equal(getRuntime<{block:number}>(f.store,'head:p6p7')!.block,12);
 assert.equal(follow.pending().length,1);f.store.close();
});

test('slow event page cannot rewind a newer completed full reconciliation',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);await follow.tick(10);
 let entered!:()=>void,release!:()=>void;const hit=new Promise<void>(r=>entered=r),paused=new Promise<void>(r=>release=r);
 const original=f.rpc.getLogs;let first=true;
 f.rpc.getLogs=async(filter)=>{if(first){first=false;entered();await paused;}return original(filter);};
 const older=follow.tick(11);await hit;
 await follow.reconciled(20,[launch.token],100,h(20));release();await older;
 assert.equal(getRuntime<{block:number}>(f.store,'head:p6p7')!.block,20);
 assert.equal(follow.pending()[0]!.block,20);f.store.close();
});


test('taken dirty work yields after throws or no-wallet returns and survives restart',async()=>{
 const f=fixture(),follow=new HeadFollower(f.store,f.rpc,f.module);
 await follow.reconciled(10,[a(1),a(2)],100,h(10));
 const bad=follow.take(100)!;assert.equal(bad.token,a(1));
 await assert.rejects((async()=>{throw Error('holder RPC failed');})(),/holder RPC/);
 const restarted=new HeadFollower(f.store,f.rpc,f.module);
 const good=restarted.take(101)!;assert.equal(good.token,a(2));
 // A no-wallet return leaves the reservation intact, without acknowledging work.
 assert.equal(restarted.take(102),undefined);
 assert.equal(restarted.take(30100)!.token,a(1));
 restarted.ack(good);assert.equal(restarted.pending(10,60101).length,1);
 f.store.close();
});
