const {ethers}=require("ethers");
const provider=new ethers.JsonRpcProvider("https://potato.fm/api/rpc",{chainId:4663,name:"rh"},{staticNetwork:true});
const POOL="0x3D8975ca929585831b6588fa5e8Db55D58011345";
(async()=>{
 const MINT=ethers.id("Mint(address,address,int24,int24,uint128,uint256,uint256)");
 const logs=await provider.getLogs({address:POOL,topics:[MINT],fromBlock:11400000,toBlock:"latest"});
 console.log("Mint events:",logs.length);
 const iface=new ethers.Interface(["event Mint(address sender,address indexed owner,int24 indexed tickLower,int24 indexed tickUpper,uint128 amount,uint256 amount0,uint256 amount1)"]);
 for(const l of logs){
  const e=iface.parseLog(l);
  const lo=Number(e.args.tickLower),hi=Number(e.args.tickUpper);
  console.log("  position:",{owner:e.args.owner,tickLower:lo,tickUpper:hi,liquidity:e.args.amount.toString()});
  // token is token1: price WETH/CHIP = 1.0001^(-tick). Price max at tickLower.
  const fdvAt=(t)=>Math.pow(1.0001,-t)*1e9;
  console.log("    FDV at range floor (tickUpper "+hi+"):",fdvAt(hi).toFixed(2),"ETH");
  console.log("    FDV at range TOP  (tickLower "+lo+"):",fdvAt(lo).toFixed(2),"ETH");
 }
 // distance to top
 const pc=new ethers.Contract(POOL,["function slot0() view returns (uint160,int24 tick,uint16,uint16,uint16,uint8,bool)"],provider);
 const s=await pc.slot0(); console.log("current tick:",Number(s.tick));
})();
