import { rpc } from "./scan.mjs";
const head = parseInt(await rpc("eth_blockNumber", []), 16);
const ARGUS_TRACKER_IMPL = "0xE12D948844dEb5D87A5185d8499224c2592d4AC3";
const ARK_TRACKER_IMPL   = "0xa40F772BD63668EFC938c46d6989a91b01F5D672";
const h = n => "0x" + n.toString(16);
console.log("head", head);
for (const off of [0, 1, 10, 100, 1000, 10000, 100000, 500000, 1000000]) {
  const b = head - off;
  try {
    const c = await rpc("eth_getCode", [ARGUS_TRACKER_IMPL, h(b)]);
    console.log(`  block ${b} (head-${off}): argus tracker impl code = ${(c.length-2)/2} bytes`);
  } catch (e) { console.log(`  block ${b} (head-${off}): ERROR ${e.message}`); }
}
