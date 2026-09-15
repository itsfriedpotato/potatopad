import test from "node:test";
import assert from "node:assert/strict";
import { registryPopulation, catchupRound } from "./catchup.mjs";
const address = n => "0x" + n.toString(16).padStart(40,"0");
const launches = [0,1,2].map(index => ({ ok:true, kind:"v4hooked", index, token:address(index+1), locker:address(index+10) }));
const evidence = () => ({ block:"100", hash:"0x"+"1".repeat(64), passes:[{result:{problems:[],padLaunches:[{ok:true,tokenCount:3,launches:structuredClone(launches)}]}}] });
test("catch-up refuses partial/warm, duplicate, broken and empty registry inventories", () => {
  assert.equal(registryPopulation(evidence()).length,3);
  for (const mutate of [
    d=>d.passes[0].result.padLaunches[0].launches.pop(),
    d=>d.passes[0].result.problems.push("RPC failure"),
    d=>d.passes[0].result.padLaunches[0].launches[1].index=0,
    d=>d.passes[0].result.padLaunches[0].launches[1].token=address(1),
    d=>d.passes[0].result.padLaunches[0].launches[0].ok=false,
    d=>{d.passes[0].result.padLaunches[0].launches=[];d.passes[0].result.padLaunches[0].tokenCount=0;},
  ]) {
    const d=evidence();mutate(d);assert.throws(()=>registryPopulation(d));
  }
});
test("partial progress never certifies catch-up and restart rotates through the population", async () => {
  const visits=[], offsets=[];
  const options={ metadata:async(_r,_k,t)=>{visits.push(t);return {tracker:address(30),readProblems:[]};},
    holders:async()=>({ok:false,scannedTo:"50"}), collection:async()=>({}),
    shouldStop:()=>visits.length===2, onProgress:async n=>offsets.push(n) };
  const first=await catchupRound({},launches,100n,{},options);
  assert.equal(first.completePopulation,false);assert.equal(first.incomplete,2);
  assert.deepEqual(offsets,[1,2]);
  visits.length=0;
  const resumed=await catchupRound({},launches,100n,{}, {...options,offset:first.nextOffset});
  assert.deepEqual(visits,[address(3),address(1)]);assert.equal(resumed.completePopulation,false);
});
test("missing tracker and failed collection cannot masquerade as complete; failures do not starve others", async () => {
  let calls=0;
  const r=await catchupRound({},launches,100n,{}, {
    metadata:async()=>++calls===1?{}:{tracker:null,readProblems:[]},
    collection:async()=>{if(calls===2)throw Error("RPC failure");},
    holders:async()=>{throw Error("no tracker must not scan");},
  });
  assert.equal(r.examined,3);assert.equal(r.unavailable,2);assert.equal(r.complete,1);
  assert.equal(r.completePopulation,false);
});
test("all required histories must complete and checkpoint failure cannot advance durable coverage", async () => {
  const r=await catchupRound({},launches,100n,{}, {
    metadata:async()=>({tracker:address(30),readProblems:[]}),
    holders:async()=>({ok:true}),collection:async()=>({}),
  });
  assert.equal(r.completePopulation,true);
  await assert.rejects(catchupRound({},launches,100n,{}, {
    metadata:async()=>({tracker:null,readProblems:[]}),collection:async()=>({}),
    onProgress:async()=>{throw Error("checkpoint failed");},
  }),/checkpoint failed/);
});
