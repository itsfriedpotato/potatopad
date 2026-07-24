const {ethers}=require("ethers");
const RPC="https://potato.fm/api/rpc";
const CP="0x94085E08B91dA3cB974c14FE6d51B20a014b6069";
const FROM="0xcd388D6F27F5E3E086b2d2C2C2b6dbEBd2A50a95";
const errs=["InvalidConfig()","EthTransferFailed()","UnexpectedCallback()","NotSingleSided()","SeedFailed()","TickRangeInvalid()","LaunchGriefed()","UnknownToken()","AlreadyBonded()","NotBonded()","DevBuyExceedsCap()","Banned()","OnlyOwner()","ReentrancyGuardReentrantCall()","DeployFailed()","Error(string)","Panic(uint256)"];
const map={};errs.forEach(e=>map[ethers.id(e).slice(0,10)]=e);
const iface=new ethers.Interface([
 "function createToken(string name,string symbol,(string,string,string,string) meta,bytes32 salt) payable returns (address)",
 "function createRewardToken(string name,string symbol,(string,string,string,string) meta,bytes32 salt,uint16 creatorFeeBps) payable returns (address)",
]);
async function call(data,value){
 const r=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{from:FROM,to:CP,data,value}, "latest"]})});
 return r.json();
}
function decode(j){
 if(j.result) return "OK -> "+j.result;
 const d=j.error?.data;
 if(typeof d==="string"&&d.startsWith("0x")&&d.length>=10){
   const sel=d.slice(0,10);
   if(sel===ethers.id("Error(string)").slice(0,10)){
     try{return "revert string: "+ethers.AbiCoder.defaultAbiCoder().decode(["string"],"0x"+d.slice(10))[0]}catch(e){}
   }
   return (map[sel]||"UNKNOWN "+sel)+"   [raw "+d.slice(0,42)+"]";
 }
 return "no data: "+JSON.stringify(j.error);
}
(async()=>{
 const salt=()=>ethers.hexlify(ethers.randomBytes(32));
 const meta=["ipfs://QmTest","","",""];
 for(const [label,data,val] of [
   ["createToken, 0 dev buy",   iface.encodeFunctionData("createToken",["TestSpud","TSPUD",meta,salt()]), "0x0"],
   ["createToken, 0.01 ETH buy",iface.encodeFunctionData("createToken",["TestSpud2","TSPUD2",meta,salt()]), "0x"+(10n**16n).toString(16)],
   ["createRewardToken 1000bps",iface.encodeFunctionData("createRewardToken",["TestSpud3","TSPUD3",meta,salt(),1000]), "0x0"],
   ["banned name (FOX)",        iface.encodeFunctionData("createToken",["FOX","FOX",meta,salt()]), "0x0"],
 ]){
   const j=await call(data,val);
   console.log(("  "+label).padEnd(32),"->",decode(j));
 }
})();
