import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

test("catch-up CLI persists, resumes without repeated logs, and refuses reorg/future progress", {timeout:30000}, async () => {
  const dir=await mkdtemp(join(tmpdir(),"argus-catchup-test-"));
  const hash="0x"+"1".repeat(64), other="0x"+"2".repeat(64);
  let canonical=hash, logs=0;
  const methods=[];
  const server=createServer(async (req,res)=>{
    let body="";for await (const chunk of req) body+=chunk;
    const p=JSON.parse(body);methods.push(p.method);
    let result;
    if(p.method==="eth_chainId")result="0x13b2";
    else if(p.method==="eth_getBlockByNumber")result={hash:canonical};
    else if(p.method==="eth_call")result="0x"+"0".repeat(64);
    else if(p.method==="eth_getLogs"){logs++;result=[];}
    else {res.writeHead(500);res.end();return;}
    res.setHeader("content-type","application/json");res.end(JSON.stringify({jsonrpc:"2.0",id:p.id,result}));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const discovery=join(dir,"discovery.json"),history=join(dir,"history.json"),output=join(dir,"out.json");
  const invoke=async()=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL("./catchup-benchmark.mjs",import.meta.url)),discovery,history,output],{
      env:{...process.env, ARC_RPC_URL:`http://127.0.0.1:${server.address().port}`,FEE_RPC_MIN_INTERVAL_MS:"1"},stdio:"pipe",
    });
    let stderr="";child.stderr.on("data",x=>stderr+=x);child.stdout.resume();
    const [code]=await once(child,"exit");
    let report;
    try { report=JSON.parse(await readFile(output,"utf8")); }
    catch { throw Error(`Catch-up child exited ${code} without report: ${stderr}`); }
    return {code,stderr,report};
  };
  try {
    await writeFile(discovery,JSON.stringify({block:"100",hash,passes:[{result:{problems:[],padLaunches:[{ok:true,tokenCount:1,launches:[{ok:true,kind:"v4hooked",index:0,token:"0x"+"3".repeat(40),locker:"0x"+"4".repeat(40)}]}]}}]}));
    let r=await invoke();assert.equal(r.code,0,r.stderr);assert.equal(r.report.complete,true);assert.equal(logs,1);
    const saved=JSON.parse(await readFile(history,"utf8"));assert.equal(saved.rows.length,1);
    r=await invoke();assert.equal(r.code,0,r.stderr);assert.equal(logs,1,"completed empty log interval reused after process restart");
    const before=await readFile(history,"utf8");
    canonical=other;r=await invoke();assert.equal(r.code,2);assert.equal(r.report.complete,false);
    assert.equal(await readFile(history,"utf8"),before);
    canonical=hash;saved.rows[0].block_number="101";await writeFile(history,JSON.stringify(saved));
    r=await invoke();assert.equal(r.code,2);assert.equal(r.report.complete,false);
    assert.equal(JSON.parse(await readFile(history,"utf8")).rows[0].block_number,"101");
    assert.ok(methods.every(m=>["eth_chainId","eth_getBlockByNumber","eth_call","eth_getLogs"].includes(m)));
  } finally {
    await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});
  }
});
