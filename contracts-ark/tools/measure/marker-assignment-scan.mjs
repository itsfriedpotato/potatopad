// THE ASSIGNMENT-COUNT SCAN, as a program.
//
// STRANDED_SINCE_FIX.md section 7.1 reported a defect in "the assignment-count
// scan" / "the measurement's pattern-count instrument" and printed a transcript,
// as though a program had been run. No such program existed on any branch, in
// any language: the measurement's pattern table was a HAND inventory written in
// prose, and section 7.1 retro-named it. An independent audit found that (F-9)
// and reproduced the transcript by writing the instrument itself. This is that
// instrument, shipped, so the transcript is reproducible by anyone rather than
// quoted from a document.
//
//   node tools/measure/marker-assignment-scan.mjs <file.sol> <markerName> [label]
//
// WHAT IT DOES: finds every assignment to `marker[...]`, classifies it SET (a
// non-zero right-hand side) or CLEAR (a literal 0), and prints the counts.
//
// WHAT IT CANNOT DO, AND THIS IS THE WHOLE POINT: it counts ASSIGNMENTS, and the
// `strandedSince` defect changed neither count. Broken and fixed both read
// 1 SET / 1 CLEAR, because the fix routed five call sites through one clearing
// function. The count that carries the verdict is HOW MANY PATHS CAN END THE
// CONDITION versus how many clear, and no assignment scan can see it - that
// question needs the call graph, and it is asked in Solidity instead by
// `test_fix_docstring_theExternalSurfaceIsCensused` and
// `test_fix_docstring_everyValueBearingCallSiteAlsoClears`.
//
// So this program is a NEGATIVE CONTROL on a method, not a check. It is worth
// shipping because a documented blindness that nobody can re-run is a claim.
import fs from "node:fs";

const [file, marker, label] = process.argv.slice(2);
if (!file || !marker) {
  console.error("usage: marker-assignment-scan.mjs <file.sol> <markerName> [label]");
  process.exit(2);
}

const lines = fs.readFileSync(file, "utf8").split("\n");
const sites = [];
for (let i = 0; i < lines.length; i++) {
  const raw = lines[i];
  const code = raw.replace(/\/\/.*$/, "");           // strip trailing line comments
  if (/^\s*(\/\/|\/\*|\*)/.test(raw)) continue;      // skip comment lines outright
  // `marker[ ... ] =` for a mapping, or a bare `marker =` for a scalar - but
  // never `==`, `>=`, `<=`, `!=`, and never a declaration (`uint64 public x;`).
  // The scalar form matters: `heldSince` in this very file is a scalar, and an
  // instrument that silently returns "0 assignment sites" for it would be blind
  // in a second, undocumented way while being shipped to document a blindness.
  const re = new RegExp(
    `(?<![A-Za-z0-9_$.])${marker}\\s*(?:\\[[^\\]]*\\])?\\s*(?<op>[+\\-*/|&^]?=)(?![=])\\s*(?<rhs>[^;]*)`
  );
  const m = code.match(re);
  if (!m) continue;
  if (new RegExp(`\\b(uint\\d*|int\\d*|bool|address|bytes\\d*|string|mapping)\\b[\\s\\S]*${marker}\\s*=`).test(code)) continue;
  const rhs = m.groups.rhs.trim();
  const kind = /^0(\s|;|$)/.test(rhs) || rhs === "0" ? "CLEAR" : "SET";
  sites.push([i + 1, kind, rhs]);
}

const set = sites.filter((s) => s[1] === "SET").length;
const clear = sites.filter((s) => s[1] === "CLEAR").length;
const tag = label ?? file;
console.log(
  `${tag}: ${sites.length} assignment sites -> [${sites.map(([l, k]) => `(${l}, '${k}')`).join(", ")}]`
);
console.log(`  SET: ${set}   CLEAR: ${clear}`);
for (const [l, k, rhs] of sites) console.log(`  ${String(l).padStart(5)}  ${k.padEnd(5)}  ${marker} = ${rhs}`);
console.log(
  "  NOTE: this counts ASSIGNMENTS. It cannot count PATHS THAT END THE CONDITION,\n" +
  "        which is the count that carries the verdict. See the header."
);
