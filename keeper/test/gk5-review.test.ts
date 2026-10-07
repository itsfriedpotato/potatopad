import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SendControl } from '../src/core/supervisor/send-control.ts';
import { routeAction } from '../src/core/gasmgr/routing.ts';
import { Signer } from '../src/core/signer/index.ts';
import { Secret } from '../src/core/log/index.ts';
import { ANVIL_KEYS, Rig } from './fakes/rig.ts';
import { Anvil, ANVIL_CHAIN_ID, FaultyWire } from './fakes/anvil.ts';
import { Store } from '../src/core/store/index.ts';
import { Planner, PriceGate } from '../src/core/planner/index.ts';
import { GasPlanner } from '../src/core/gas/index.ts';
import { GasManager } from '../src/core/gasmgr/manager.ts';
import type { WalletSnapshot } from '../src/core/api/status.ts';
import { nativeTopup, nativeTopupVerifier } from '../src/core/topup/index.ts';
import type { Action, SubmitResult } from '../src/core/sender/index.ts';

console.log('GK5 review population: 2 opened process entrypoints (crank/API),3 send-control modules (p6p7,p9,ops),0 live deployments measured. Tests below prove synthetic control flow and one local unforked31337 journal/broadcast mechanism.');
const recipient = '0x0000000000000000000000000000000000009999' as const;

test('live send control rereads module and global pauses; malformed/missing files fail closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gk5-review-'));
  try {
    const file = join(dir, 'send.json'), modules = join(dir, 'modules');
    mkdirSync(modules);
    for (const name of ['p6p7','p9']) writeFileSync(join(modules,name+'.yaml'),'mode: CRANK\nsend: true\nparams: {}\n');
    const env = { KEEPER_DB_PATH: join(dir,'state.sqlite'), KEEPER_RPC_URLS:'https://rpc.example', KEEPER_SEND:'1', KEEPER_MODULES_DIR: modules };
    const control = new SendControl(file,env);
    const set = (value: unknown) => writeFileSync(file,JSON.stringify(value));
    assert.equal(control.allowed('p6p7'),false);
    set({send:true,modules:{p6p7:true,p9:false,ops:true}});
    assert.equal(control.allowed('p6p7'),true);
    assert.equal(control.allowed('p9'),false);
    assert.equal(control.allowed('ops'),true);
    set({send:true,modules:{p6p7:false,p9:true,ops:false}});
    assert.equal(control.allowed('p6p7'),false);
    assert.equal(control.allowed('p9'),true);
    writeFileSync(join(modules,'p9.yaml'),'mode: MONITOR\nsend: false\nparams: {}\n');
    assert.equal(control.allowed('p9'),false);
    for (const malformed of [{send:false,modules:{p6p7:true}}, {send:true,modules:{p6p7:'true'}}, {send:true,modules:{typo:true}}, {send:true,modules:{p6p7:true},typo:1}]) {
      set(malformed); assert.equal(control.allowed('p6p7'),false);
    }
    writeFileSync(join(modules,'p6p7.yaml'),'mode: OFF\nsend: false\nparams: {}\n');
    writeFileSync(join(modules,'p9.yaml'),'mode: CRANK\nsend: true\nparams: {}\n');
    set({send:true,modules:{holders:true,p6p7:false,p9:true}});
    assert.equal(control.allowed('holders'),true);
    assert.equal(control.allowed('p6p7'),false);
    assert.equal(control.allowed('p9'),true);
    set({send:true,modules:{holders:false,p6p7:false,p9:true}});
    assert.equal(control.allowed('holders'),false);
    writeFileSync(file,'{'); assert.equal(control.allowed(),false);
    rmSync(file); assert.equal(control.allowed('ops'),false);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('module pause during first chain check prevents the signature itself', async () => {
  let enabled=true;
  const signer = new Signer(new Secret(ANVIL_KEYS[0]), {chainId:31337,gate:()=>true,chainIdOf:async()=>{enabled=false;return 31337;}});
  await assert.rejects(signer.sign({nonce:0,to:recipient,data:'0x',gas:21000n,gasPrice:1n},()=>enabled),/kill switch/);
  assert.equal(signer.signatures,0);
});

test('routing moves past underfunded/busy lanes but does not bypass send-off', async () => {
  const action = nativeTopup(recipient,1n);
  const attempts:string[]=[], deferred:string[]=[];
  const lane=(wallet:string,result:SubmitResult)=>({wallet,halted:undefined,hasPending:()=>false,submit:async(_a:Action)=>{attempts.push(wallet);return result;}});
  const submitted:SubmitResult={status:'submitted',actionId:'a',id:1,hash:'0x'+'11'.repeat(32),nonce:0,send:'accepted'};
  const result=await routeAction([lane('poor',{status:'refused',reason:'underfunded',detail:'floor'}),lane('busy',{status:'refused',reason:'busy',detail:'race'}),lane('funded',submitted)],action,()=>true,w=>deferred.push(w));
  assert.equal(result,submitted); assert.deepEqual(attempts,['poor','busy','funded']); assert.deepEqual(deferred,['poor']);
  attempts.length=0;
  const stopped=await routeAction([lane('paused',{status:'refused',reason:'send-off',detail:'pause'}),lane('other',submitted)],action,()=>true,()=>{});
  assert.equal(stopped.status,'refused'); assert.deepEqual(attempts,['paused']);
});

test('module pause after journaling blocks initial/restart broadcasts despite global permission', async () => {
  const anvil=await Anvil.start(); let rig:Rig|undefined;
  let ops=true;
  try {
    const wire = new FaultyWire();
    rig=await Rig.open({chainId:ANVIL_CHAIN_ID,transport:wire.transport,urls:[{url:anvil.url,canSend:true}]});
    const lane=await rig.lane(0,{gate:module=>module==='ops'?ops:true,semanticVerifiers:{ops:nativeTopupVerifier},hooks:{afterInsert:()=>{ops=false;}}});
    const sent=await lane.submit(nativeTopup(recipient,1n));
    // Audit B-L4 (step 3b): signed and journaled but not broadcast is reported as such, no longer as 'submitted'.
    assert.equal(sent.status,'journaled-unsent');
    if(sent.status!=='journaled-unsent')throw Error('expected durable signed row');
    assert.equal(rig.journal.get(sent.id)!.broadcasts,0);
    await lane.tick(); assert.equal(rig.journal.get(sent.id)!.broadcasts,0);
    const original=rig.journal.get(sent.id)!;
    lane.close();
    const restarted=await rig.lane(0,{gate:module=>module==='ops'?ops:true,semanticVerifiers:{ops:nativeTopupVerifier}});
    await restarted.tick(); assert.equal(rig.journal.get(sent.id)!.broadcasts,0);
    ops=true; await restarted.tick();
    assert.equal(rig.journal.get(sent.id)!.broadcasts,1);
    assert.equal(rig.journal.get(sent.id)!.raw,original.raw);
    assert.equal(rig.journal.byAction(sent.actionId).length,1,'resume broadcasts same row without a replacement');
  } finally { rig?.close(); anvil.stop(); }
});


test('root price-pause correction survives zero/delete/reinsert and database reopen', () => {
  const dir=mkdtempSync(join(tmpdir(),'gk4-pause-review-')), file=join(dir,'state.sqlite');
  let store=Store.open(file);
  try {
    const planner=new Planner(store), gate=new PriceGate(store);
    const input={module:'p6p7',kind:'distribute',token:recipient,calldata:'0x',valueUsd:100,hasValue:true,floorEligible:false};
    const row=planner.enqueue(input,0)!;
    gate.observe(recipient,1,0);
    assert.equal(gate.check(row,.96,1).allow,false);
    planner.enqueue({...input,hasValue:false,valueUsd:0},2);
    assert.equal(store.db.get('SELECT id FROM targets WHERE id=?',row.id),undefined);
    const replacement=planner.enqueue(input,3)!;
    gate.observe(recipient,1,3);
    store.close(); store=Store.open(file);
    const restored=new PriceGate(store);
    assert.equal(restored.check(replacement,1,900000).allow,false);
    assert.equal(restored.check(replacement,1,900001).allow,true);
    assert.equal(restored.check({...replacement,kind:'collect'},1,4).allow,true);
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});

test('local31337 GasManager drains/refills once, preserves hub floor, and routes work past a poor lane', async () => {
  const anvil=await Anvil.start(); let rig:Rig|undefined;
  const unit=10n**18n, reserve=50n*unit, floor=2n*unit;
  const hex=(n:bigint)=>'0x'+n.toString(16);
  try {
    assert.equal(await anvil.rpc('eth_chainId'),'0x7a69');
    rig=await Rig.open({chainId:ANVIL_CHAIN_ID,transport:new FaultyWire().transport,urls:[{url:anvil.url,canSend:true}],gas:{balanceFloorWei:floor}});
    const hub=await rig.lane(0,{gas:new GasPlanner(rig.pool,{...rig.gas.limits,balanceFloorWei:reserve}),semanticVerifiers:{ops:nativeTopupVerifier}});
    const poor=await rig.lane(1), funded=await rig.lane(2);
    await anvil.rpc('anvil_setBalance',[hub.wallet,hex(100n*unit)]);
    await anvil.rpc('anvil_setBalance',[poor.wallet,hex(unit)]);
    await anvil.rpc('anvil_setBalance',[funded.wallet,hex(20n*unit)]);
    const snapshots=async():Promise<WalletSnapshot[]>=>Promise.all([hub,poor,funded].map(async(lane,i)=>({address:lane.wallet,role:i===0?'hub' as const:'crank' as const,gasFloorWei:String(i===0?reserve:floor),balanceWei:String(BigInt(await anvil.rpc<string>('eth_getBalance',[lane.wallet,'latest']))),balanceUsd:null})));
    const manager=new GasManager(rig.store,{submit:(to,value,actionId)=>hub.submit({...nativeTopup(to as typeof recipient,value),actionId}),outcome:id=>hub.outcome(id)});
    const inventory=async()=>({hub:hub.wallet,balances:await snapshots(),hubReserveWei:reserve,maxFeeWei:rig!.gas.limits.maxGas*rig!.gas.limits.maxGasPriceWei});
    const sent=await manager.tick(await inventory(),1000);
    assert.equal(sent?.status,'submitted');
    if(sent?.status!=='submitted')throw Error('expected refill');
    assert.equal(await manager.tick(await inventory(),3601001),undefined,'cross-hour pending topup does not double-send');
    await anvil.mine(); await hub.tick();
    assert.equal(hub.outcome(sent.actionId).state,'included');
    assert.equal(BigInt(await anvil.rpc<string>('eth_getBalance',[poor.wallet,'latest'])),20n*unit);
    assert.ok(BigInt(await anvil.rpc<string>('eth_getBalance',[hub.wallet,'latest']))>=reserve);
    assert.equal(await manager.tick(await inventory(),3601002),undefined,'fresh full recipient is not topped up');
    // Drain both balances locally to prove the reserve policy refuses a new refill.
    await anvil.rpc('anvil_setBalance',[poor.wallet,hex(unit)]);
    await anvil.rpc('anvil_setBalance',[hub.wallet,hex(reserve+18n*unit)]);
    const rows=rig.journal.all().length;
    assert.equal(await manager.tick(await inventory(),7201002),undefined);
    assert.equal(rig.journal.all().length,rows,'floor stop creates no transaction');
    assert.equal(BigInt(await anvil.rpc<string>('eth_getBalance',[hub.wallet,'latest'])),reserve+18n*unit);
    const topic='0x'+'ab'.repeat(32);
    await anvil.rpc('anvil_setCode',[recipient,'0x7f'+topic.slice(2)+'5f5fa100']);
    const action:Action={module:'p6p7',kind:'collect',to:recipient,data:'0x',targets:['local-work'],proof:[{target:'local-work',address:recipient,topic0:topic}]};
    const deferred:string[]=[];
    const work=await routeAction([poor,funded],action,()=>true,w=>deferred.push(w));
    assert.equal(work.status,'submitted'); assert.deepEqual(deferred,[poor.wallet]);
    if(work.status!=='submitted')throw Error('expected reroute');
    assert.equal(rig.journal.get(work.id)!.wallet,funded.wallet);
    await anvil.mine();await funded.tick();
    const outcome=funded.outcome(work.actionId);
    assert.equal(outcome.state,'included');
    if(outcome.state==='included')assert.equal(outcome.verdict,'proved');
  } finally {rig?.close();anvil.stop();}
});
