// Extract every PUSH4 immediate from a runtime, skipping PUSHn data bytes so we
// never mistake a constant's payload for an opcode. Then intersect with the ABI.
import fs from "node:fs";

function push4s(hex) {
  const b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  const out = new Set();
  for (let i = 0; i < b.length; i++) {
    const op = b[i];
    if (op === 0x63 && i + 4 < b.length) out.add(b.subarray(i + 1, i + 5).toString("hex"));
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip immediate
  }
  return out;
}
const [runtimeFile, abiFile, label] = process.argv.slice(2);
const runtime = fs.readFileSync(runtimeFile, "utf8").trim();
const found = push4s(runtime);
const artifact = JSON.parse(fs.readFileSync(abiFile, "utf8"));

// build selector -> signature from the artifact's methodIdentifiers
const ids = artifact.methodIdentifiers || {};
const rows = Object.entries(ids).map(([sig, sel]) => ({ sig, sel, present: found.has(sel.toLowerCase()) }));
rows.sort((a, b) => Number(a.present) - Number(b.present) || a.sig.localeCompare(b.sig));
console.log(`\n### ${label}  (${(runtime.length - 2) / 2} bytes runtime, ${found.size} PUSH4 immediates)`);
for (const r of rows) console.log(`  ${r.present ? "PRESENT" : "ABSENT "}  0x${r.sel}  ${r.sig}`);
const absent = rows.filter(r => !r.present).map(r => r.sig);
console.log(`  -> ${rows.length - absent.length}/${rows.length} of the CURRENT-SOURCE ABI present; absent: ${absent.length ? absent.join(", ") : "(none)"}`);
