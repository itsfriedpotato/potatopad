const {ethers}=require("ethers");
const RPC="https://potato.fm/api/rpc",CP="0x94085E08B91dA3cB974c14FE6d51B20a014b6069",FROM="0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const iface=new ethers.Interface(["function createToken(string,string,(string,string,string,string),bytes32) payable returns (address)"]);
const rpc=(m,p)=>fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:m,params:p})}).then(r=>r.json());
(async()=>{
 for(const [label,eth] of [["NEW UI cap (2%)","0.026277"],["just under","0.0262"],["just over real cap","0.0270"],["OLD UI cap (5%)","0.067631"]]){
  const j=await rpc("eth_call",[{from:FROM,to:CP,
   data:iface.encodeFunctionData("createToken",["V"+eth.replace(".",""),"V"+eth.replace(".",""),["ipfs://Q","","",""],ethers.hexlify(ethers.randomBytes(32))]),
   value:"0x"+ethers.parseEther(eth).toString(16)},"latest"]);
  const ok=!!(j.result&&j.result!=="0x");
  console.log("  "+label.padEnd(20),eth.padEnd(10),"->",ok?"LAUNCHES OK":"REVERTS");
 }
})();
