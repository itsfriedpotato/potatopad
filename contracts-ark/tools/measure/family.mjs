import { rpc } from "./scan.mjs";
import fs from "node:fs";
const files = fs.readdirSync("tools/measure").filter(f=>/^shard-s\d+\.json$/.test(f));
let rows = [];
for (const f of files) rows.push(...JSON.parse(fs.readFileSync("tools/measure/"+f)).rows);
const created = rows.filter(r => r.event === "TokenCreated_CONTROL");
const ARGUS_TOKEN_IMPL = "0x122c82cfca7a3a2227285cc21f4522e8f551db3a";
const ARK_TOKEN_IMPL   = "0xfad4e87b07a0e012e21cb48addac252a499a1efa";
console.log(`# TokenCreated events chain-wide: ${created.length}, from ${new Set(created.map(r=>r.address)).size} pads`);
const impls = {}; let argusFamily = [];
for (const r of created) {
  const t = "0x" + r.topics[1].slice(26);
  const code = await rpc("eth_getCode", [t, "latest"]);
  const size = (code.length-2)/2;
  const impl = size === 45 && code.toLowerCase().startsWith("0x363d3d373d3d3d363d73") ? "0x"+code.slice(22,62).toLowerCase() : `standalone-${size}B`;
  impls[impl] = (impls[impl]||0)+1;
  if (impl === ARGUS_TOKEN_IMPL || impl === ARK_TOKEN_IMPL) argusFamily.push({ token: t, pad: r.address, block: r.block, impl });
}
console.log("\n## launched tokens by implementation");
for (const [k,v] of Object.entries(impls).sort((a,b)=>b[1]-a[1])) {
  const tag = k===ARGUS_TOKEN_IMPL ? "  <== ArgusTaxToken impl" : k===ARK_TOKEN_IMPL ? "  <== ArkTaxToken impl" : "";
  console.log(`  ${String(v).padStart(4)}  ${k}${tag}`);
}
console.log(`\n## ARGUS/ARK-FAMILY TOKENS ON ARC: ${argusFamily.length}`);
for (const t of argusFamily) console.log(`   ${t.token}  pad=${t.pad}  block=${t.block}`);
fs.writeFileSync("tools/measure/family.json", JSON.stringify({ totalLaunches: created.length, byImpl: impls, argusFamily }, null, 2));
