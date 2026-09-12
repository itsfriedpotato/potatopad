import {readFileSync} from "node:fs";
import {publicClient} from "@/lib/swap";
import {parseAbi, formatUnits} from "viem";
const j = JSON.parse(readFileSync("public/arc-tokens.json","utf8"));
const arr: any[] = j.tokens ?? j.rows ?? (Array.isArray(j) ? j : []);
console.log(`index generated ${j.generatedAt} at block ${j.generatedAtBlock}`);
console.log(`tokens in the index: ${arr.length}`);
const addrs: string[] = [...new Set(arr.map((t:any)=>String(t.address ?? t.token ?? "").toLowerCase()).filter((a:string)=>/^0x[0-9a-f]{40}$/.test(a)))];
console.log(`distinct addresses: ${addrs.length}\n`);
const pc = publicClient();
const A = parseAbi(["function balanceOf(address) view returns (uint256)","function symbol() view returns (string)"]);
const WHO = "0x55e4f74dd5a1032ab932cb54da98ab962a52baaf" as const;
let held = 0;
const LIMIT = 8;
for (let i = 0; i < addrs.length; i += LIMIT) {
  const out = await Promise.all(addrs.slice(i, i+LIMIT).map(async (a) => {
    const b = await pc.readContract({address: a as any, abi: A, functionName: "balanceOf", args: [WHO]}).catch(() => 0n) as bigint;
    return [a, b] as const;
  }));
  for (const [a, b] of out) {
    if (b > 0n) {
      held++;
      const s = await pc.readContract({address: a as any, abi: A, functionName: "symbol"}).catch(() => "?");
      console.log(`  HOLDS ${String(s).padEnd(12)} ${a}  ${Number(formatUnits(b,18)).toLocaleString("en-US",{maximumFractionDigits:2})}`);
    }
  }
}
console.log(`\ntokens held from the chain-wide index: ${held}`);
