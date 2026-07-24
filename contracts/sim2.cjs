const {ethers}=require("ethers");
const RPC="https://potato.fm/api/rpc";
const CP="0x94085E08B91dA3cB974c14FE6d51B20a014b6069";
const errs=["InvalidConfig()","EthTransferFailed()","UnexpectedCallback()","NotSingleSided()","SeedFailed()","TickRangeInvalid()","LaunchGriefed()","UnknownToken()","AlreadyBonded()","NotBonded()","DevBuyExceedsCap()","Banned()","OnlyOwner()","DeployFailed()","Error(string)","Panic(uint256)"];
const map={};errs.forEach(e=>map[ethers.id(e).slice(0,10)]=e);
const iface=new ethers.Interface(["function createToken(string,string,(string,string,string,string),bytes32) payable returns (address)"]);
const rpc=(m,p)=>fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:m,params:p})}).then(r=>r.json());
function dec(j){ if(j.result&&j.result!=="0x") return "OK";
 const d=j.error?.data; if(typeof d==="string"&&d.length>=10){const s=d.slice(0,10);
  if(s===ethers.id("Error(string)").slice(0,10)){try{return "revert: "+ethers.AbiCoder.defaultAbiCoder().decode(["string"],"0x"+d.slice(10))[0]}catch(e){}}
  return map[s]||("UNKNOWN "+s);} return (j.error?.message||"?").slice(0,110);}
(async()=>{
 const cands=["0xd3358b1F39A6a71911c6e33717D185F99d43e80d","0xcd388D6F27F5E3E086b2d2C2C2b6dbEBd2A50a95"];
 let FROM=null;
 for(const a of cands){const b=await rpc("eth_getBalance",[a,"latest"]);
   const wei=BigInt(b.result||"0x0"); console.log("  balance",a,ethers.formatEther(wei),"ETH");
   if(wei>10n**16n&&!FROM)FROM=a;}
 if(!FROM){console.log("  no funded candidate; dev-buy path untestable from here");return}
 console.log("\n  simulating dev buys from",FROM);
 for(const eth of ["0","0.001","0.01","0.05","0.2","1"]){
  const v="0x"+ethers.parseEther(eth).toString(16);
  const data=iface.encodeFunctionData("createToken",["SimSpud"+eth.replace(".",""),"SIM"+eth.replace(".",""),["ipfs://QmTest","","",""],ethers.hexlify(ethers.randomBytes(32))]);
  const j=await rpc("eth_call",[{from:FROM,to:CP,data,value:v},"latest"]);
  console.log(("    devBuy "+eth+" ETH").padEnd(24),"->",dec(j));
 }
})();
