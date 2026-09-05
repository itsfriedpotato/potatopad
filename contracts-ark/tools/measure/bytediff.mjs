import fs from "node:fs";
const [aF, bF, la, lb] = process.argv.slice(2);
const a = Buffer.from(fs.readFileSync(aF,"utf8").trim().replace(/^0x/,""),"hex");
const b = Buffer.from(fs.readFileSync(bF,"utf8").trim().replace(/^0x/,""),"hex");
console.log(`${la}: ${a.length} bytes\n${lb}: ${b.length} bytes`);
if (a.length !== b.length) console.log("LENGTHS DIFFER");
let first = -1, diffs = 0;
for (let i = 0; i < Math.min(a.length,b.length); i++) if (a[i] !== b[i]) { if (first < 0) first = i; diffs++; }
if (first < 0 && a.length === b.length) { console.log("BYTE-IDENTICAL"); process.exit(0); }
// CBOR metadata length = last 2 bytes big-endian, + 2
const mlA = a.readUInt16BE(a.length-2)+2, mlB = b.readUInt16BE(b.length-2)+2;
console.log(`first differing byte offset: ${first}`);
console.log(`differing bytes: ${diffs}`);
console.log(`CBOR metadata trailer: ${la} last ${mlA} bytes (code body = ${a.length-mlA}); ${lb} last ${mlB} bytes (code body = ${b.length-mlB})`);
const bodyA = a.subarray(0, a.length-mlA), bodyB = b.subarray(0, b.length-mlB);
console.log(`EXECUTABLE BODIES ${bodyA.equals(bodyB) ? "IDENTICAL" : "DIFFER"}  (${bodyA.length} vs ${bodyB.length} bytes)`);
console.log(`metadata A: ${a.subarray(a.length-mlA).toString("hex")}`);
console.log(`metadata B: ${b.subarray(b.length-mlB).toString("hex")}`);
