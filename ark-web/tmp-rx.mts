import {publicClient} from "@/lib/swap";
import {parseAbi, formatUnits} from "viem";
const pc = publicClient();
const WHO = "0x55e4f74dd5a1032ab932cb54da98ab962a52baaf";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = `0x000000000000000000000000${WHO.slice(2)}`;
const A = parseAbi(["function balanceOf(address) view returns (uint256)","function symbol() view returns (string)"]);
const head = await pc.getBlockNumber();
const toks = new Map<string, number>();
for (let hi = head; hi > head - 300_000n; hi -= 9_500n) {
  const logs = await pc.getLogs({fromBlock: hi - 9_499n, toBlock: hi, topics: [TRANSFER, null, pad] as any}).catch(() => []);
  for (const l of logs) toks.set((l.address as string).toLowerCase(), (toks.get(l.address.toLowerCase()) ?? 0) + 1);
}
console.log(`distinct tokens received in ~300k blocks: ${toks.size}\n`);
for (const [a, n] of toks) {
  const [sym, bal] = await Promise.all([
    pc.readContract({address: a as any, abi: A, functionName: "symbol"}).catch(() => "?"),
    pc.readContract({address: a as any, abi: A, functionName: "balanceOf", args: [WHO as any]}).catch(() => 0n),
  ]);
  console.log(`  ${String(sym).padEnd(10)} ${a}  ${n} transfers in  balance ${Number(formatUnits(bal as bigint,18)).toLocaleString("en-US",{maximumFractionDigits:2})}`);
}
