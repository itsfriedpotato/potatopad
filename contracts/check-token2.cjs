const {ethers}=require("ethers");
const provider=new ethers.JsonRpcProvider("https://potato.fm/api/rpc",{chainId:4663,name:"rh"},{staticNetwork:true});
const T="0x1e4d3243a287edb687a4cbf2a1223da54e8c835f";
const WETH="0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
(async()=>{
 const erc=new ethers.Contract(T,[
  "function name() view returns (string)","function symbol() view returns (string)",
  "function pad() view returns (address)","function pool() view returns (address)",
  "function totalSupply() view returns (uint256)","function balanceOf(address) view returns (uint256)",
 ],provider);
 const [nm,sym]=await Promise.all([erc.name(),erc.symbol()]);
 console.log("token:",nm,"$"+sym);
 let pad="?",pool="?";
 try{pad=await erc.pad()}catch(e){console.log("  pad(): reverted")}
 try{pool=await erc.pool()}catch(e){console.log("  pool(): reverted")}
 console.log("pad:",pad,"\npool:",pool);
 if(pool==="?"||pool===ethers.ZeroAddress)return;
 const pc=new ethers.Contract(pool,[
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)",
  "function liquidity() view returns (uint128)","function token0() view returns (address)",
 ],provider);
 const [s0,liq,t0]=await Promise.all([pc.slot0(),pc.liquidity(),pc.token0()]);
 const isT0=t0.toLowerCase()===T.toLowerCase();
 console.log("current tick:",s0.tick.toString(),"| in-range liquidity NOW:",liq.toString(),"| token is token0:",isT0);
 const sp=Number(s0.sqrtPriceX96)/2**96;const pr=sp*sp;const priceWeth=isT0?pr:1/pr;
 console.log("price:",priceWeth.toExponential(4),"WETH/token | FDV:",(priceWeth*1e9).toFixed(2),"ETH");
 console.log("tokens left in pool:",ethers.formatEther(await erc.balanceOf(pool)));
 console.log("WETH in pool:",ethers.formatEther(await new ethers.Contract(WETH,["function balanceOf(address) view returns (uint256)"],provider).balanceOf(pool)));
})();
