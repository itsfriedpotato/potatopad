import fs from "node:fs";
const files = fs.readdirSync("tools/measure").filter(f => /^shard-s\d+\.json$/.test(f)).sort();
let rows = [], from = Infinity, to = -Infinity;
for (const f of files) { const j = JSON.parse(fs.readFileSync("tools/measure/" + f)); rows.push(...j.rows); from = Math.min(from, j.from); to = Math.max(to, j.to); }
console.log(`# shards: ${files.length}, contiguous range ${from}..${to}, total logs ${rows.length}`);
const byEvent = {};
for (const r of rows) byEvent[r.event] = (byEvent[r.event] || 0) + 1;
console.log("\n## logs by event");
for (const [k, v] of Object.entries(byEvent).sort((a,b)=>b[1]-a[1])) console.log(`  ${String(v).padStart(5)}  ${k}`);

const TRACKER = ["ShareUpdated","Deposited","Claimed","ClaimFailed","DepositHeld","PoolExcluded","DepositHeldReleased","ClaimedTo","StrandedProbed","StrandedRedistributed"];
const trackerRows = rows.filter(r => TRACKER.includes(r.event));
console.log(`\n## TRACKER events (all 10): ${trackerRows.length}`);
console.log(`   StrandedProbed:        ${rows.filter(r=>r.event==="StrandedProbed").length}`);
console.log(`   StrandedRedistributed: ${rows.filter(r=>r.event==="StrandedRedistributed").length}`);
const emitters = {};
for (const r of trackerRows) emitters[r.address] = (emitters[r.address]||0)+1;
console.log(`   distinct emitter addresses: ${Object.keys(emitters).length}`);
for (const [a,c] of Object.entries(emitters)) console.log(`     ${a}  ${c}`);

const ctrl = rows.filter(r => r.event === "TokenCreated_CONTROL");
const ce = {};
for (const r of ctrl) ce[r.address] = (ce[r.address]||0)+1;
console.log(`\n## POSITIVE CONTROL TokenCreated: ${ctrl.length} logs from ${Object.keys(ce).length} emitters`);
for (const [a,c] of Object.entries(ce).sort((x,y)=>y[1]-x[1])) console.log(`     ${a}  ${c} launches   first block ${Math.min(...ctrl.filter(r=>r.address===a).map(r=>r.block))}`);
fs.writeFileSync("tools/measure/aggregate.json", JSON.stringify({range:{from,to},total:rows.length,byEvent,trackerEvents:trackerRows.length,strandedProbed:rows.filter(r=>r.event==="StrandedProbed").length,strandedRedistributed:rows.filter(r=>r.event==="StrandedRedistributed").length,controlTokenCreated:ctrl.length,controlEmitters:ce},null,2));
