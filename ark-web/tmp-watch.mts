import {publicClient} from "@/lib/swap";
const pc = publicClient();
const SPL = "0x62265dBF38bcE30f7fBc370DFa58f71Dc2749e62" as const;
const DIST = "0xf7576d8c2653e9d07af5ef229acf59b339e327d4e0eaddb4a96615534cf148f8";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function lastCranks() {
  const head = await pc.getBlockNumber();
  const logs = await pc.getLogs({address: SPL, fromBlock: head - 9_499n, toBlock: head}).catch(() => []);
  const d = logs.filter((l: any) => l.topics[0] === DIST);
  return {head, n: d.length, last: d.length ? d[d.length - 1] : null};
}
const start = await lastCranks();
const c0 = start.last ? BigInt("0x" + (start.last as any).data.slice(2 + 128, 2 + 192)) : -1n;
console.log(`start: ${start.n} cranks in the last 9500 blocks, carry $${c0 >= 0n ? (Number(c0)/1e6).toFixed(2) : "?"}`);
for (let i = 1; i <= 24; i++) {
  await sleep(300_000); // 5 min
  const s = await lastCranks();
  const c = s.last ? BigInt("0x" + (s.last as any).data.slice(2 + 128, 2 + 192)) : -1n;
  const cs = c >= 0n ? (Number(c)/1e6).toFixed(2) : "?";
  console.log(`  +${i*5}m  cranks/9500blk ${s.n}  carry $${cs}`);
  if (c >= 0n && c0 >= 0n && c < c0 - 50_000_000n) {
    console.log(`\n=== DRAINING. carry fell from $${(Number(c0)/1e6).toFixed(2)} to $${cs}. The keeper fix is working. ===`);
    process.exit(0);
  }
  if (s.n >= 3) {
    console.log(`\n=== MULTI-CRANK PASS SEEN (${s.n} cranks in ~80 min of blocks). The drain loop is live. ===`);
    process.exit(0);
  }
}
console.log("\n=== 2h, no multi-crank pass and no material carry drop. Investigate the fee-keeper logs. ===");
process.exit(1);
