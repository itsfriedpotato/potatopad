const {ethers}=require("ethers");
const RPC="https://potato.fm/api/rpc",CP="0x94085E08B91dA3cB974c14FE6d51B20a014b6069",FROM="0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const iface=new ethers.Interface(["function createToken(string,string,(string,string,string,string),bytes32) payable returns (address)"]);
const rpc=(m,p)=>fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:m,params:p})}).then(r=>r.json());
const ok=async(wei)=>{const j=await rpc("eth_call",[{from:FROM,to:CP,
  data:iface.encodeFunctionData("createToken",["S"+wei,"S"+wei,["ipfs://Q","","",""],ethers.hexlify(ethers.randomBytes(32))]),
  value:"0x"+wei.toString(16)},"latest"]); return !!(j.result&&j.result!=="0x")};
(async()=>{
 let lo=0n, hi=ethers.parseEther("0.05");
 while(hi-lo>10n**13n){const mid=(lo+hi)/2n; if(await ok(mid))lo=mid;else hi=mid;}
 console.log("  MAX dev buy ~", ethers.formatEther(lo), "ETH");
 const p=await fetch("https://potato.fm/api/eth-price").then(r=>r.json()).catch(()=>null);
 console.log("  (eth price endpoint:", JSON.stringify(p).slice(0,120), ")");
})();
