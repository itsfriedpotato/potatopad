const {ethers}=require("ethers");
const provider=new ethers.JsonRpcProvider("https://potato.fm/api/rpc",{chainId:4663,name:"rh"},{staticNetwork:true});
const POOL="0x3D8975ca929585831b6588fa5e8Db55D58011345";
(async()=>{
 const SWAP=ethers.id("Swap(address,address,int256,int256,uint160,uint128,int24)");
 const latest=await provider.getBlockNumber();
 const iface=new ethers.Interface(["event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)"]);
 // scan back in chunks until we find the tick low (price high)
 let minTick=null,minAt=null,count=0;
 for(let to=latest;to>latest-400000&&to>11400000;to-=50000){
  const from=Math.max(to-49999,11400000);
  let logs;try{logs=await provider.getLogs({address:POOL,topics:[SWAP],fromBlock:from,toBlock:to})}catch(e){console.log("  chunk err",from,to,e.message.slice(0,60));continue}
  count+=logs.length;
  for(const l of logs){const e=iface.parseLog(l);const t=Number(e.args.tick);
   if(minTick===null||t<minTick){minTick=t;minAt=l.blockNumber}}
 }
 console.log("swaps scanned (last ~400k blocks):",count);
 const fdv=(t)=>Math.pow(1.0001,-t)*1e9;
 if(minTick!==null){
  console.log("highest price reached: tick",minTick,"=> FDV",fdv(minTick).toFixed(2),"ETH ($"+Math.round(fdv(minTick)*1926.49).toLocaleString()+") at block",minAt);
  const b=await provider.getBlock(minAt);
  console.log("  when:",new Date(b.timestamp*1000).toISOString());
  console.log("  range top: tick 144600 => FDV 525.31 ETH ($"+Math.round(525.31*1926.49).toLocaleString()+")");
 }
})();
