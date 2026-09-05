import { rpc } from "./scan.mjs";
const TOKEN = "0xeCe5cA8bf9220718E5727754026757512212cb3c";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const FROM = 18819901, TO = Number(process.env.PIN || 19325000);
const h = n => "0x" + n.toString(16);
const addr = t => "0x" + t.slice(26);

let logs = [], lo = FROM, windows = 0;
while (lo <= TO) {
  let hi = Math.min(lo + 9999, TO), span = hi - lo;
  for (;;) {
    try { const l = await rpc("eth_getLogs", [{ fromBlock: h(lo), toBlock: h(hi), address: TOKEN, topics: [TRANSFER] }]); logs.push(...l); windows++; break; }
    catch (e) { if (span <= 1) throw e; span = Math.floor(span/2); hi = lo + span; }
  }
  lo = hi + 1;
}
console.log(`# ARGUS Transfer logs ${FROM}..${TO}: ${logs.length} in ${windows} windows`);

const bal = new Map();
const add = (a, v) => bal.set(a, (bal.get(a) ?? 0n) + v);
for (const l of logs) { const v = BigInt(l.data); add(addr(l.topics[1]), -v); add(addr(l.topics[2]), v); }
const ZERO = "0x0000000000000000000000000000000000000000";
const holders = [...bal.entries()].filter(([a, v]) => v > 0n && a !== ZERO).sort((a,b) => (b[1] > a[1] ? 1 : -1));

// cross-check the reconstruction against live balanceOf for the top rows
console.log(`\n# distinct addresses ever touched: ${bal.size}; positive balance now: ${holders.length}`);
console.log(`# CONTROL: reconstructed balance vs live balanceOf(), top 8`);
let ok = 0;
for (const [a, v] of holders.slice(0, 8)) {
  const live = BigInt(await rpc("eth_call", [{ to: TOKEN, data: "0x70a08231" + a.slice(2).padStart(64, "0") }, h(TO)]));
  const match = live === v;
  if (match) ok++;
  const code = await rpc("eth_getCode", [a, "latest"]);
  console.log(`  ${a} recon=${v} live=${live} ${match ? "MATCH" : "MISMATCH"} code=${(code.length-2)/2}B`);
}
console.log(`  -> ${ok}/8 match`);

const contracts = [];
for (const [a, v] of holders) {
  const code = await rpc("eth_getCode", [a, "latest"]);
  if (code !== "0x") contracts.push({ address: a, balance: v.toString(), codeBytes: (code.length-2)/2 });
}
console.log(`\n# CONTRACT holders (the class reclaimStranded can be aimed at): ${contracts.length}`);
for (const c of contracts) console.log(`  ${c.address}  ${c.codeBytes}B  bal=${c.balance}`);
console.log(`# EOA holders: ${holders.length - contracts.length}`);
