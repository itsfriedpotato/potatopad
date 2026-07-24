const {ethers}=require("ethers");
const RPC="https://potato.fm/api/rpc";
const CP="0x94085E08B91dA3cB974c14FE6d51B20a014b6069";
const NPM="0x73991a25c818bf1f1128deaab1492d45638de0d3";
const T="0x1e4d3243a287edb687a4cbf2a1223da54e8c835f";
const provider=new ethers.JsonRpcProvider(RPC,{chainId:4663,name:"robinhood"},{staticNetwork:true});
(async()=>{
 const pad=new ethers.Contract(CP,[
  "function curves(address) view returns (address creator,address pool,uint256 positionId,bool bonded)",
  "function tickFloor() view returns (int24)","function tickCeil() view returns (int24)",
  "function actualStartFdv() view returns (uint256)","function actualTopFdv() view returns (uint256)",
  "function curveProgressBps(address) view returns (uint256)","function bondable(address) view returns (bool)",
 ],provider);
 const c=await pad.curves(T);
 console.log("curves():",{creator:c.creator,pool:c.pool,positionId:c.positionId.toString(),bonded:c.bonded});
 if(c.creator===ethers.ZeroAddress){console.log("NOT a curve-pad token");return}
 const [tf,tc,sf,tp]=await Promise.all([pad.tickFloor(),pad.tickCeil(),pad.actualStartFdv(),pad.actualTopFdv()]);
 console.log("pad ticks: floor",tf.toString(),"ceil",tc.toString());
 console.log("actualStartFdv:",ethers.formatEther(sf),"ETH | actualTopFdv:",ethers.formatEther(tp),"ETH");
 const pool=new ethers.Contract(c.pool,[
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)",
  "function liquidity() view returns (uint128)","function token0() view returns (address)",
 ],provider);
 const [s0,liq,t0]=await Promise.all([pool.slot0(),pool.liquidity(),pool.token0()]);
 const isT0=t0.toLowerCase()===T.toLowerCase();
 console.log("pool tick:",s0.tick.toString(),"| in-range liquidity:",liq.toString(),"| token is token0:",isT0);
 const npm=new ethers.Contract(NPM,["function positions(uint256) view returns (uint96,address,address,address,uint24,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256,uint256,uint128,uint128)"],provider);
 const p=await npm.positions(c.positionId);
 console.log("LP position: tickLower",p.tickLower.toString(),"tickUpper",p.tickUpper.toString(),"liquidity",p.liquidity.toString());
 // price/FDV from sqrtPrice
 const sp=Number(s0.sqrtPriceX96)/2**96; const pRaw=sp*sp;
 const priceWeth=isT0?pRaw:1/pRaw;
 console.log("price (WETH/token):",priceWeth.toExponential(4),"| FDV:",(priceWeth*1e9).toFixed(2),"ETH");
 const prog=await pad.curveProgressBps(T); console.log("curveProgressBps:",prog.toString(),"| bonded:",c.bonded,"| bondable:",await pad.bondable(T));
 // token balances
 const erc=new ethers.Contract(T,["function balanceOf(address) view returns (uint256)","function totalSupply() view returns (uint256)","function symbol() view returns (string)","function name() view returns (string)"],provider);
 console.log("token:",await erc.name(),"$"+await erc.symbol());
 console.log("tokens left in pool:",ethers.formatEther(await erc.balanceOf(c.pool)));
})();
