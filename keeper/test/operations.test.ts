import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { Store } from "../src/core/store/index.ts";
import { nullLogger } from "../src/core/log/index.ts";
import { status, recordSnapshot } from "../src/core/api/status.ts";
import type { RuntimeSnapshot, WalletSnapshot } from "../src/core/api/status.ts";
import { apiServer } from "../src/core/api/index.ts";
import { evaluateAlerts, deliverAlerts } from "../src/core/alerts/engine.ts";
import { raiseAlert } from "../src/core/alerts/index.ts";
import { fundedWallets, topups } from "../src/core/gasmgr/index.ts";
import { observe, portalSnapshot } from "../src/core/api/observations.ts";
import { runCrank } from "../src/core/supervisor/crank.ts";
import { GasManager } from "../src/core/gasmgr/manager.ts";

const unit = 10n ** 18n;
const wallet = (address: string, role: WalletSnapshot["role"], dollars: number | null): WalletSnapshot => ({
  address, role, balanceWei: dollars === null ? null : String(BigInt(dollars) * unit), balanceUsd: dollars, gasFloorWei: String(5n * unit),
});
const snapshot = (): RuntimeSnapshot => ({
  portals: [{ portal: "p6", collectable: 1000, unallocatedQuote: 1200, unallocatedToken: null, creatorCredit: 0, holderReserve: 0,
    escrowLanes: {}, registrySeen: 323, registryExpected: 323, followerLag: null, censusAt: 1, tailAt: 1, targets: 1, largeLaunches: [], oldestLargeTargetAt: null }],
  wallets: [wallet("hub", "hub", 100), wallet("low", "crank", 2), wallet("holder", "holder", 19), wallet("missing", "crank", null)], dailyBurnUsd: 60,
  // Day-one D1 item 5: one send costs 5 ether at the ceiling; the "low" crank (2 ether) is below it, the rest are not.
  oneSendWei: String(5n * unit),
});

test("health requires every configured process; observations remain unknown before first snapshot", () => {
  const store = Store.open(":memory:");
  store.heartbeat("keeper-api", 1, 100);
  let s = status(store, undefined, 100);
  assert.equal(s.healthy, false); assert.equal(s.successRate10m, null); assert.deepEqual(s.portals, []);
  store.heartbeat("keeper-crank", 2, 100);
  // Audit G-4: a live crank is healthy only once its observation pass has run.
  assert.equal(status(store, undefined, 120100).healthy, false);
  recordSnapshot(store, snapshot(), 100);
  assert.equal(status(store, undefined, 120100).healthy, true);
  assert.equal(status(store, undefined, 120101).healthy, false);
  store.close();
});

test("status preserves null token valuation and exposes no journal raw bytes", () => {
  const store = Store.open(":memory:"); recordSnapshot(store, snapshot(), 100);
  const s = status(store, [], 101);
  assert.equal(s.portals[0]!.unallocatedToken, null);
  assert.equal(s.wallets.find(w => w.address === "missing")!.balanceWei, null);
  assert.equal(JSON.stringify(s).includes('"raw"'), false);
  assert.equal(s.observationsStale, false); store.close();
});

test("durable sustained thresholds distinguish unknown totals, strict boundaries and recovery", () => {
  const store = Store.open(":memory:"); const snap = snapshot();
  const evaluate = (at: number) => { recordSnapshot(store, snap, at); evaluateAlerts(store, nullLogger, status(store, [], at), at); };
  evaluate(1000); evaluate(3_601_001);
  assert.equal(store.db.get("SELECT key FROM alerts WHERE key='backlog:p6'"), undefined);
  snap.portals[0]!.unallocatedToken = 0;
  evaluate(3_601_002); evaluate(7_201_001);
  assert.equal(store.db.get("SELECT key FROM alerts WHERE key='backlog:p6'"), undefined);
  evaluate(7_201_002);
  assert.equal(store.db.get<{state:string}>("SELECT state FROM alerts WHERE key='backlog:p6'")!.state, "firing");
  snap.portals[0]!.collectable = 0; evaluate(7_201_003);
  assert.equal(store.db.get<{state:string}>("SELECT state FROM alerts WHERE key='backlog:p6'")!.state, "resolved");
  assert.equal(store.db.get<{state:string}>("SELECT state FROM alerts WHERE key='wallet-low:low'")!.state, "firing");
  assert.equal(store.db.get<{state:string}>("SELECT state FROM alerts WHERE key='hub-low:hub'")!.state, "firing"); store.close();
});

test("alert delivery retries failure, deduplicates success and uses no Discord mentions", async () => {
  const store = Store.open(":memory:"); raiseAlert(store, nullLogger, "failure", "warn", { message: "@everyone" }, 100);
  const hook = { url: "https://example.invalid/hook", kind: "discord" as const };
  await assert.rejects(deliverAlerts(store, hook, 100, async () => new Response("no", {status: 429})), /429/);
  assert.equal(store.db.get<{sent_at:number|null}>("SELECT sent_at FROM alerts")!.sent_at, null);
  let calls = 0;
  const send: typeof fetch = async (_url, init) => { calls++; const body = JSON.parse(String(init!.body)); assert.deepEqual(body.allowed_mentions.parse, []); return new Response(null, {status: 204}); };
  assert.equal(await deliverAlerts(store, hook, 101, send), 1);
  assert.equal(await deliverAlerts(store, hook, 102, send), 0); assert.equal(calls, 1);
  assert.equal(await deliverAlerts(store, hook, 900101, send), 1); store.close();
});

test("Telegram HTTP200 with ok=false is not delivered", async () => {
  const store = Store.open(":memory:"); raiseAlert(store, nullLogger, "x", "warn", {}, 1);
  const hook = {url:"https://example.invalid/bot",kind:"telegram" as const,chatId:"1"};
  await assert.rejects(deliverAlerts(store,hook,2,async()=>new Response('{"ok":false}')),/refused/);
  assert.equal(await deliverAlerts(store,hook,3,async()=>new Response('{"ok":true}')),1); store.close();
});

test("gas drain plans exact role targets, reserves hub fee/floor and routes around low wallets", () => {
  const snap = snapshot();
  const plan = topups({hub:"hub",balances:snap.wallets,hubReserveWei:50n*unit,maxFeeWei:unit});
  assert.deepEqual(plan,[{to:"low",value:18n*unit},{to:"holder",value:16n*unit}]);
  assert.deepEqual(fundedWallets(snap.wallets,"crank"),[]);
  snap.wallets.push(wallet("ready","crank",8));
  assert.deepEqual(fundedWallets(snap.wallets,"crank"),["ready"]);
  assert.deepEqual(topups({hub:"hub",balances:snap.wallets,hubReserveWei:99n*unit,maxFeeWei:unit}),[]);
  assert.throws(()=>topups({hub:"hub",balances:[...snap.wallets,snap.wallets[0]!],hubReserveWei:0n,maxFeeWei:0n}),/duplicate/);
});

test("HTTP auth protects status and health; dead required process produces503", async () => {
  const store = Store.open(":memory:"); const token="test-only-api-bearer-32-characters";
  const server = apiServer(store,token); server.listen(0,"127.0.0.1"); await once(server,"listening");
  try {
    const address=server.address(); assert.ok(address && typeof address==="object"); const url=`http://127.0.0.1:${address.port}`;
    assert.equal((await fetch(url+"/status")).status,401);
    const headers={authorization:`Bearer ${token}`};
    assert.equal((await fetch(url+"/healthz",{headers})).status,503);
    store.heartbeat("keeper-api",1); store.heartbeat("keeper-crank",2);
    assert.equal((await fetch(url+"/healthz",{headers})).status,503, "audit G-4: no observation pass yet");
    recordSnapshot(store,{portals:[],wallets:[],dailyBurnUsd:null});
    assert.equal((await fetch(url+"/healthz",{headers})).status,200);
    assert.equal((await fetch(url+"/status",{headers})).status,200);
    assert.equal((await fetch(url+"/unknown",{headers})).status,404);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve())); store.close(); }
});

test("partial registry coverage never becomes a whole-portal total; old full passes cannot overwrite new tail observations", () => {
  const store=Store.open(":memory:");
  for(const token of ["one","two"]) store.db.run("INSERT INTO launches(module,token,portal,discovered_block,created_at,updated_at) VALUES('p6p7',?,'p6',1,1,1)",token);
  const metrics={collectable:10,unallocatedQuote:2,unallocatedToken:0,creatorCredit:3,holderReserve:4};
  observe(store,"p6p7","p6","one",100,metrics,1000);
  observe(store,"p6p7","p6","orphan",100,metrics,1000);
  assert.equal(portalSnapshot(store,"p6p7","p6",2,1001).collectable,null);
  observe(store,"p6p7","p6","two",100,metrics,1000);
  assert.equal(portalSnapshot(store,"p6p7","p6",2,1001).collectable,20);
  observe(store,"p6p7","p6","one",99,{...metrics,collectable:999},1002);
  assert.equal(portalSnapshot(store,"p6p7","p6",2,1003).collectable,20);
  assert.equal(portalSnapshot(store,"p6p7","p6",2,86_402_000).collectable,null);
  store.close();
});

test("long full census does not starve tail, sends, observations or heartbeat", async () => {
  const store=Store.open(":memory:"); const controller=new AbortController(); const seen:string[]=[];
  let finish!:()=>void; const blocked=new Promise<void>(r=>{finish=r;});
  const job=(name:string)=>async()=>{seen.push(name);};
  const running=runCrank(store,{full:async()=>{seen.push("full");await blocked;},tail:job("tail"),dispatch:job("dispatch"),observe:job("observe"),gas:job("gas"),alerts:job("alerts")},controller.signal,nullLogger,e=>{throw e;});
  await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(new Set(seen),new Set(["full","tail","dispatch","observe","gas","alerts"]));
  assert.ok(store.db.get("SELECT process FROM heartbeats WHERE process='keeper-crank'"));
  controller.abort();finish();await running;store.close();
});

test("hub retries use a stable hourly id and completed transfers cannot refill twice in the hour", async () => {
  const store=Store.open(":memory:"); const ids:string[]=[]; const done=new Set<string>();
  const sender={
    outcome:(id:string)=>done.has(id)?{state:"included" as const,hash:"h",nonce:0,block:1,verdict:"proved" as const,proved:[],unproved:[]}:{state:"unknown-action" as const},
    submit:async(_to:string,_value:bigint,id:string)=>{ids.push(id);return {status:"refused" as const,reason:"busy" as const,detail:"test"};},
  };
  const inventory={hub:"hub",balances:snapshot().wallets,hubReserveWei:50n*unit,maxFeeWei:unit};
  const manager=new GasManager(store,sender);
  await manager.tick(inventory,1000);await manager.tick(inventory,2000);
  assert.equal(ids[0],ids[1]); done.add(ids[0]!);
  await manager.tick(inventory,3000);assert.notEqual(ids[1],ids[2]);done.add(ids[2]!);
  assert.equal(await manager.tick(inventory,4000),undefined);
  await manager.tick(inventory,3_601_000);assert.notEqual(ids[0],ids[3]);store.close();
});

test("production API process survives SIGKILL/restart with persisted status and no RPC", {timeout:30000}, async () => {
  const dir=mkdtempSync(join(tmpdir(),"gk-api-restart-"));
  const socket=createServer(); socket.listen(0,"127.0.0.1"); await once(socket,"listening");
  const address=socket.address(); assert.ok(address&&typeof address==="object"); const port=address.port;
  await new Promise<void>(r=>socket.close(()=>r()));
  const token="test-only-restart-bearer-32-characters";
  writeFileSync(join(dir,"token"),token,{mode:0o600});
  writeFileSync(join(dir,"ops.json"),JSON.stringify({apiTokenFile:join(dir,"token"),port,wallets:[]}));
  const store=Store.open(join(dir,"state.sqlite")); recordSnapshot(store,snapshot()); store.close();
  const env={...process.env,KEEPER_DB_PATH:join(dir,"state.sqlite"),KEEPER_OPERATIONS_FILE:join(dir,"ops.json"),KEEPER_RPC_URLS:"http://127.0.0.1:1"};
  let child:ReturnType<typeof spawn>|undefined;
  const start=async()=>{
    child=spawn(process.execPath,["src/processes/api.ts"],{env,stdio:"ignore"});
    for(let i=0;i<100;i++){
      try { const r=await fetch(`http://127.0.0.1:${port}/status`,{headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(100)}); if(r.ok)return await r.json() as {portals:{portal:string}[]}; } catch { /* process booting */ }
      if(child.exitCode!==null)throw new Error("API exited during boot");
      await new Promise(r=>setTimeout(r,25));
    }
    throw new Error("API did not restart within2.5s");
  };
  try {
    assert.equal((await start()).portals[0]!.portal,"p6");
    const exited=once(child!,"exit");child!.kill("SIGKILL");await exited;
    const began=Date.now(); assert.equal((await start()).portals[0]!.portal,"p6");
    assert.ok(Date.now()-began<120000);
  } finally {
    if(child&&child.exitCode===null&&child.signalCode===null){const exited=once(child,"exit");child.kill("SIGTERM");await exited;}
    rmSync(dir,{recursive:true,force:true});
  }
});
