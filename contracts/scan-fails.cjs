const RPC="https://potato.fm/api/rpc";
const PADS={"0x94085e08b91da3cb974c14fe6d51b20a014b6069":"CURVE","0xe26e17b552a3f0361b0546443ffe58f7cf509001":"OLD-DIRECT"};
const batch=(reqs)=>fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(reqs)}).then(r=>r.json());
(async()=>{
 const bn=await batch([{jsonrpc:"2.0",id:1,method:"eth_blockNumber",params:[]}]);
 const latest=Number(BigInt(bn[0].result));
 const FROM=14984902, STEP=100;
 console.log("scanning",FROM,"->",latest,"("+(latest-FROM)+" blocks)");
 const hits=[];
 for(let b=FROM;b<=latest;b+=STEP){
  const reqs=[];
  for(let i=0;i<STEP&&b+i<=latest;i++) reqs.push({jsonrpc:"2.0",id:i,method:"eth_getBlockByNumber",params:["0x"+(b+i).toString(16),true]});
  let res; try{res=await batch(reqs)}catch(e){continue}
  if(!Array.isArray(res))continue;
  for(const r of res){
   for(const tx of (r.result?.transactions||[])){
    const to=(tx.to||"").toLowerCase();
    if(PADS[to]) hits.push({hash:tx.hash,from:tx.from,to,value:BigInt(tx.value||"0x0"),block:Number(BigInt(tx.blockNumber))});
   }
  }
  if((b-FROM)%5000<STEP) console.log("  ..."+b+"  hits so far:"+hits.length);
 }
 console.log("\ntotal txs to pads:",hits.length);
 const out=[];
 for(let i=0;i<hits.length;i+=50){
  const reqs=hits.slice(i,i+50).map((h,k)=>({jsonrpc:"2.0",id:k,method:"eth_getTransactionReceipt",params:[h.hash]}));
  const res=await batch(reqs);
  res.forEach((r,k)=>{const h=hits[i+k]; if(r.result) out.push({...h,status:r.result.status})});
 }
 const failed=out.filter(o=>o.status==="0x0");
 console.log("succeeded:",out.filter(o=>o.status==="0x1").length,"| FAILED:",failed.length);
 console.log("\n--- FAILED TXS ---");
 failed.forEach(f=>console.log("  block",f.block,PADS[f.to],"value",(Number(f.value)/1e18).toFixed(6),"ETH  from",f.from.slice(0,10),f.hash));
 const withValue=failed.filter(f=>f.value>0n);
 console.log("\nfailed WITH a dev buy attached:",withValue.length,"of",failed.length);
 if(withValue.length){const vs=withValue.map(f=>Number(f.value)/1e18);
  console.log("  values:",vs.map(v=>v.toFixed(4)).join(", "));
  console.log("  above real cap 0.026849:",vs.filter(v=>v>0.026849).length);}
})();
