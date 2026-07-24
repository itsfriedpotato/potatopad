const {ethers}=require("ethers");
const provider=new ethers.JsonRpcProvider("https://potato.fm/api/rpc",{chainId:4663,name:"rh"},{staticNetwork:true});
const POOL="0x3D8975ca929585831b6588fa5e8Db55D58011345";
const WALL=144600; // top of locked range (tick below = above $1M FDV)
(async()=>{
 const SWAP=ethers.id("Swap(address,address,int256,int256,uint160,uint128,int24)");
 const iface=new ethers.Interface(["event Swap(address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)"]);
 const logs=await provider.getLogs({address:POOL,topics:[SWAP],fromBlock:16930000,toBlock:16940000});
 console.log("swaps in blocks 16930000-16940000:",logs.length);
 const fdv=(t)=>Math.pow(1.0001,-t)*1e9;
 let above=0; const actors={};
 for(const l of logs){
  const e=iface.parseLog(l);
  const tick=Number(e.args.tick);
  const wethDelta=Number(e.args.amount0)/1e18; // token0=WETH; +ve = WETH in (buy CHIP)
  if(tick<WALL){above++;
   actors[e.args.recipient]=(actors[e.args.recipient]||0)+1;
   if(above<=14) console.log("  b"+l.blockNumber,(wethDelta>0?"BUY ":"SELL"),Math.abs(wethDelta).toFixed(4).padStart(9),"WETH -> tick",tick,"($"+(fdv(tick)*1926.49/1e6).toFixed(2)+"M FDV)","liq="+e.args.liquidity.toString());
  }
 }
 console.log("\nswaps ABOVE the $1M wall:",above,"of",logs.length);
 console.log("distinct recipients above wall:",Object.keys(actors).length);
 Object.entries(actors).sort((a,b)=>b[1]-a[1]).slice(0,5).forEach(([a,n])=>console.log("  "+a+" x"+n));
})();
