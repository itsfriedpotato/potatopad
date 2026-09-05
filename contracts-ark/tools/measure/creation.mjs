import { rpc } from "./scan.mjs";
const h = n => "0x" + n.toString(16);
const codeSize = async (a, b) => ((await rpc("eth_getCode", [a, h(b)])).length - 2) / 2;

const TARGETS = {
  "ArgusDividendTracker impl": "0xE12D948844dEb5D87A5185d8499224c2592d4AC3",
  "ArkDividendTracker impl":   "0xa40F772BD63668EFC938c46d6989a91b01F5D672",
  "ArgusPortal":               "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A",
  "ArkPortal (retired)":       "0x31198FF00ADE358Ce533e8eA728e25E4810d5756",
  "ARGUS token":               "0xeCe5cA8bf9220718E5727754026757512212cb3c",
};
const head = parseInt(await rpc("eth_blockNumber", []), 16);
console.log("head", head, "\n");
const out = {};
for (const [name, a] of Object.entries(TARGETS)) {
  const now = await codeSize(a, head);
  if (now === 0) { console.log(`${name}: NO CODE at head`); continue; }
  let lo = 0, hi = head;                 // invariant: code(lo)==0 (checked), code(hi)>0
  if (await codeSize(a, 0) > 0) { console.log(`${name}: code at genesis?!`); continue; }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await codeSize(a, mid) > 0) hi = mid; else lo = mid;
  }
  const blk = await rpc("eth_getBlockByNumber", [h(hi), false]);
  const ts = parseInt(blk.timestamp, 16);
  out[name] = { address: a, createdAtBlock: hi, runtimeBytes: now, utc: new Date(ts*1000).toISOString() };
  console.log(`${name}\n  addr ${a}\n  created at block ${hi}  (${new Date(ts*1000).toISOString()})\n  runtime ${now} bytes\n`);
}
console.log(JSON.stringify(out, null, 2));
