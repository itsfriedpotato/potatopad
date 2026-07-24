const RPC="https://potato.fm/api/rpc";
const PADS={"0x94085e08b91da3cb974c14fe6d51b20a014b6069":"CURVE","0xe26e17b552a3f0361b0546443ffe58f7cf509001":"OLD-DIRECT"};
async function batch(reqs){
 const r=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(reqs)});
 if(!r.ok) throw new Error("HTTP "+r.status);
 const j=await r.json();
 if(!Array.isArray(j)) throw new Error("non-array: "+JSON.stringify(j).slice(0,120));
 return j;
}
(async()=>{
 const [bn]=await batch([{jsonrpc:"2.0",id:0,method:"eth_blockNumber",params:[]}]);
 const latest=Number(BigInt(bn.result));
 const START=15000000, STEP=25;
 console.log("scan",START,"->",latest,"=",latest-START,"blocks, step",STEP);
 const hits=[]; let errs=0, scanned=0;
 for(let b=START;b<=latest;b+=STEP){
  const reqs=[];
  for(let i=0;i<STEP&&b+i<=latest;i++) reqs.push({jsonrpc:"2.0",id:b+i,method:"eth_getBlockByNumber",params:["0x"+(b+i).toString(16),true]});
  let res;
  try{ res=await batch(reqs) }catch(e){ errs++; if(errs<=3)console.log("  batch err @"+b+": "+e.message); continue }
  scanned+=reqs.length;
  for(const r of res) for(const tx of (r.result?.transactions||[])){
    const to=(tx.to||"").toLowerCase();
    if(PADS[to]) hits.push({hash:tx.hash,from:tx.from,to,value:BigInt(tx.value||"0x0"),block:Number(BigInt(tx.blockNumber))});
  }
  if((b-START)%5000<STEP) console.log("  @"+b+"  scanned="+scanned+" hits="+hits.length+" errs="+errs);
 }
 console.log("\nblocks scanned:",scanned,"| batch errors:",errs,"| txs to pads:",hits.length);
 if(errs>0) console.log("WARNING: "+errs+" batches failed - coverage incomplete");
 const byId={};
 for(let i=0;i<hits.length;i+=25){
  const slice=hits.slice(i,i+25);
  const res=await batch(slice.map((h,k)=>({jsonrpc:"2.0",id:i+k,method:"eth_getTransactionReceipt",params:[h.hash]})));
  res.forEach(r=>{ if(r.result) byId[r.id]={status:r.result.status}; });
 }
 const out=hits.map((h,i)=>({...h,status:byId[i]?.status}));
 const failed=out.filter(o=>o.status==="0x0");
 console.log("succeeded:",out.filter(o=>o.status==="0x1").length,"| FAILED:",failed.length);
 failed.forEach(f=>console.log("  FAIL block",f.block,PADS[f.to],(Number(f.value)/1e18).toFixed(6),"ETH  from",f.from,f.hash));
 const wv=failed.filter(f=>f.value>0n);
 console.log("\nfailed WITH ETH attached (dev buy):",wv.length,"of",failed.length);
 if(wv.length){const vs=wv.map(f=>Number(f.value)/1e18).sort((a,b)=>a-b);
  console.log("  values:",vs.map(v=>v.toFixed(5)).join(", "));
  console.log("  ABOVE real cap 0.026849:",vs.filter(v=>v>0.026849).length,"<-- explained by the cap bug");}
})();
