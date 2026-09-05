import { rpc } from "./scan.mjs";
import fs from "node:fs";
const files = fs.readdirSync("tools/measure").filter(f=>/^shard-s\d+\.json$/.test(f));
const TRACKER = new Set(["ShareUpdated","Deposited","Claimed","ClaimFailed","DepositHeld","PoolExcluded","DepositHeldReleased","ClaimedTo","StrandedProbed","StrandedRedistributed"]);
let rows = [];
for (const f of files) rows.push(...JSON.parse(fs.readFileSync("tools/measure/"+f)).rows);
const trackerRows = rows.filter(r => TRACKER.has(r.event));
const emitters = [...new Set(trackerRows.map(r => r.address))];

function push4s(hexstr) {
  const b = Buffer.from(hexstr.replace(/^0x/, ""), "hex");
  const out = new Set();
  for (let i = 0; i < b.length; i++) {
    const op = b[i];
    if (op === 0x63 && i + 4 < b.length) out.add(b.subarray(i+1, i+5).toString("hex"));
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f;
  }
  return out;
}
const SEL = {
  strandedSince: "8d1305a5", STRANDED_GRACE: "399685e6", reclaimStranded: "935e6d00",
  flushBank: "4ca436bc", HELD_FLUSH_MAX_WAIT: "26fda72d", totalShares: "3a98ef39",
  withdrawableDividendOf: "a8b9d240", setShare: "14b6ca96",
};
// resolve a clone's implementation before reading selectors
async function runtimeOf(a) {
  const code = await rpc("eth_getCode", [a, "latest"]);
  if ((code.length - 2) / 2 === 45 && code.toLowerCase().startsWith("0x363d3d373d3d3d363d73")) {
    const impl = "0x" + code.slice(22, 62);
    return { size: 45, impl, runtime: await rpc("eth_getCode", [impl, "latest"]) };
  }
  return { size: (code.length - 2) / 2, impl: null, runtime: code };
}
const out = [];
for (const a of emitters) {
  const { size, impl, runtime } = await runtimeOf(a);
  const found = push4s(runtime);
  const has = Object.fromEntries(Object.entries(SEL).map(([k, s]) => [k, found.has(s)]));
  const n = trackerRows.filter(r => r.address === a).length;
  const events = [...new Set(trackerRows.filter(r => r.address === a).map(r => r.event))].join(",");
  out.push({ address: a, logs: n, events, codeBytes: size, implementation: impl, implBytes: (runtime.length-2)/2, ...has });
  console.log(`${a} logs=${String(n).padStart(4)} code=${String(size).padStart(5)}B impl=${impl ?? "(standalone)"} implSize=${String((runtime.length-2)/2).padStart(5)} strandedSince=${has.strandedSince} isArgusFamily(HELD_FLUSH_MAX_WAIT)=${has.HELD_FLUSH_MAX_WAIT} events=${events}`);
}
fs.writeFileSync("tools/measure/emitters.json", JSON.stringify(out, null, 2));
console.log(`\n## emitters whose code contains strandedSince: ${out.filter(o=>o.strandedSince).length} / ${out.length}`);
console.log(`## emitters in the Argus/Ark tracker family (HELD_FLUSH_MAX_WAIT present): ${out.filter(o=>o.HELD_FLUSH_MAX_WAIT).length} / ${out.length}`);
console.log(`## POSITIVE CONTROL - the same extractor on the CURRENT local build:`);
const local = fs.readFileSync("/tmp/tracker_local.hex","utf8").trim();
const lf = push4s(local);
console.log(`   strandedSince=${lf.has(SEL.strandedSince)} STRANDED_GRACE=${lf.has(SEL.STRANDED_GRACE)} reclaimStranded=${lf.has(SEL.reclaimStranded)} HELD_FLUSH_MAX_WAIT=${lf.has(SEL.HELD_FLUSH_MAX_WAIT)}`);
