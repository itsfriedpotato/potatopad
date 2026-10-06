/** Synthetic mechanism proof: local31337 only, no fork or real deployment claims. */
import {writeFileSync} from 'node:fs';import {Anvil} from '../test/fakes/anvil.ts';
const a=await Anvil.start();const target='0x0000000000000000000000000000000000009999';
const quantity=(n:bigint)=>'0x'+n.toString(16);const word=(n:bigint)=>'0x'+n.toString(16).padStart(64,'0');
const out:unknown[]=[];
try{
 const from=(await a.rpc<string[]>('eth_accounts'))[0]!;
 //20dirty-to-zero SSTORE operations, followed bySTOP. Seed20nonzero slots first.
 const runtime='0x'+Array.from({length:20},(_,i)=>'600060'+i.toString(16).padStart(2,'0')+'55').join('')+'00';
 await a.rpc('anvil_setCode',[target,runtime]);for(let i=0;i<20;i++)await a.rpc('anvil_setStorageAt',[target,word(BigInt(i)),word(1n)]);
 const snap=await a.rpc('evm_snapshot');
 const call={from,to:target,data:'0x'};
 const simulated=await a.rpc<{gasUsed:string}>('eth_createAccessList',[call,'latest']);
 for(const margin of [120,150]){
  const gas=(BigInt(simulated.gasUsed)*BigInt(margin)+99n)/100n;
  const hash=await a.rpc<string>('eth_sendTransaction',[{...call,gas:quantity(gas)}]);let receipt:any=null;
  for(let k=0;k<100&&!receipt;k++){receipt=await a.rpc('eth_getTransactionReceipt',[hash]);if(!receipt)await new Promise(r=>setTimeout(r,20));}if(!receipt)throw new Error('local receipt missing');
  const trace=await a.rpc<any>('debug_traceTransaction',[hash,{disableMemory:true,disableStorage:true,disableStack:true}]);
  out.push({margin,simulatedNetGas:BigInt(simulated.gasUsed).toString(),gasLimit:gas.toString(),receiptGas:BigInt(receipt.gasUsed).toString(),status:receipt.status,traceGas:trace.gas,failed:trace.failed,steps:trace.structLogs?.length,lastStep:trace.structLogs?.at(-1)});
  if(margin===120)await a.rpc('evm_revert',[snap]);
 }
 writeFileSync('docs/GK-4_REFUND_PROOF.json',JSON.stringify({mechanism:'synthetic SSTORE clear',realInstances:0,syntheticSlots:20,chainId:31337,source:'EIP-3529 refund quotient5',results:out},null,2)+'\n');console.log(JSON.stringify(out));
}finally{a.stop();}
