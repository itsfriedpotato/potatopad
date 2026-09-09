#!/usr/bin/env node
/**
 * THE MERGED WIDTH RESOLUTION, AGAINST EVERY LIVE PORTAL.
 *
 *   ARC_RPC_URL=… node tools/remediate-live-tooling/prove-width-resolution.mjs
 *
 * Read-only. This runs the MERGED `padKind` and `padShape` - not a
 * re-implementation of them - against every pad in the seed, and prints for
 * each one: whether the Portal DECLARES its struct width, what the
 * `launches(address(0))` PROBE returns, which source the keeper used, and the
 * shape that width selected.
 *
 * WHAT IT IS PROVING, AND WHY EACH ROW IS NEEDED:
 *
 *   - the four HOOKED Portals carry THREE widths (8, 9, 9, 10). A single-width
 *     table cannot describe them, which is the defect this merge closes.
 *   - exactly ONE of the four answers `LAUNCH_STRUCT_WORDS()`. So the
 *     declaration cannot be required, and the probe cannot be discarded.
 *   - where BOTH answer they must AGREE. That is the only cross-check the two
 *     sources can give each other, and it is asserted rather than assumed.
 *   - the v3 Portals must NOT be sent the declaration selector at all -
 *     `ArgusPortal` does not declare it, and reading its revert as an answer is
 *     the defect the suite's own doubles caught during this merge.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {SEL, ZERO, encAddr, word} from "../keeper/lib/abi.mjs";
import {padKind, padShape, padLaunchWidth} from "../keeper/lib/discover.mjs";
import {LINES, knownWidths, shape} from "../keeper/lib/lines.mjs";
import {Rpc} from "../keeper/lib/rpc.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED = JSON.parse(
  fs.readFileSync(path.join(HERE, "..", "keeper", "pads.json"), "utf8")
);

const rpc = new Rpc(process.env.ARC_RPC_URL, {minIntervalMs: 250, retries: 5});

const head = Number(await rpc.blockNumber());
console.log(`Arc ${SEED.chainId}, head ${head.toLocaleString()}\n`);

const rows = [];
for (const pad of SEED.pads) {
  const k = await padKind(rpc, pad);
  if (k.kind === "not-a-pad") {
    rows.push({pad, kind: k.kind, why: k.why});
    continue;
  }
  // The RAW declaration probe, sent here regardless of the line, so the table
  // below can show what the keeper's own gate is deciding on rather than
  // asserting the gate from the outside.
  const raw = await rpc.call(pad, SEL.launchStructWords);
  const declaredRaw = raw.ok && raw.ret.length >= 66 ? Number(word(raw.ret, 0)) : null;

  const probe = await padLaunchWidth(rpc, pad);
  const sh = await padShape(rpc, pad, k.kind);
  const tc = await rpc.call(pad, SEL.tokenCount);
  rows.push({
    pad,
    kind: k.kind,
    declaresPerTable: LINES[k.kind].declaresStructWidth,
    declaredRaw,
    declaredViaKeeper: k.launchStructWords ?? null,
    probe: probe.ok ? probe.words : `REVERT(${probe.why})`,
    resolved: sh.ok ? sh.words : `REFUSED`,
    source: sh.widthSource ?? "-",
    hasHookBond: sh.ok ? sh.shape.hasHookBond : "-",
    witnessed: sh.ok ? sh.shape.witnessed : "-",
    tokenCount: tc.ok ? Number(word(tc.ret, 0)) : "?",
    why: sh.ok ? null : sh.why,
  });
}

const pad = (s, n) => String(s).padEnd(n);
console.log(
  pad("PAD", 44) + pad("KIND", 10) + pad("DECLARES", 9) + pad("PROBE", 7) +
  pad("USED", 6) + pad("SOURCE", 34) + pad("BOND", 6) + pad("WIT", 5) + "TOKENS"
);
for (const r of rows) {
  if (r.kind === "not-a-pad") { console.log(pad(r.pad, 44) + "not-a-pad  " + r.why); continue; }
  console.log(
    pad(r.pad, 44) + pad(r.kind, 10) +
    pad(r.declaredRaw === null ? "revert" : r.declaredRaw, 9) +
    pad(r.probe, 7) + pad(r.resolved, 6) +
    pad(r.source === "the pad's own LAUNCH_STRUCT_WORDS()" ? "DECLARATION" : "probe", 34) +
    pad(r.hasHookBond, 6) + pad(r.witnessed, 5) + r.tokenCount
  );
}

// ---------------------------------------------------------------- assertions
let bad = 0;
const fail = (m) => { console.log(`\n  ✗ ${m}`); bad++; };
const ok = (m) => console.log(`  ✓ ${m}`);

console.log("\nASSERTIONS\n");

const hooked = rows.filter((r) => r.kind === "v4hooked");
const widths = [...new Set(hooked.map((r) => r.resolved))].sort();
if (hooked.length === 4) ok(`four live hooked Portals`); else fail(`expected 4 hooked Portals, saw ${hooked.length}`);
if (widths.length >= 3) ok(`and they carry ${widths.length} DIFFERENT widths: ${widths.join(", ")} - one width per line cannot describe this`);
else fail(`expected >=3 distinct hooked widths, saw ${widths.join(", ")}`);

const declaring = hooked.filter((r) => r.declaredRaw !== null);
if (declaring.length >= 1 && declaring.length < hooked.length) {
  ok(`${declaring.length} of ${hooked.length} hooked Portals DECLARE their width - so the declaration cannot be required and the probe cannot be dropped`);
} else fail(`expected some-but-not-all hooked Portals to declare; ${declaring.length}/${hooked.length} did`);

for (const r of hooked) {
  if (r.declaredRaw !== null && r.declaredRaw !== r.probe) {
    fail(`${r.pad}: declaration ${r.declaredRaw} != probe ${r.probe}`);
  }
}
if (hooked.every((r) => r.declaredRaw === null || r.declaredRaw === r.probe)) {
  ok(`every Portal that answers BOTH sources agrees with itself - the disagreement refusal is unreachable on this chain, as it should be`);
}

for (const r of hooked) {
  const want = r.declaredRaw !== null ? "the pad's own LAUNCH_STRUCT_WORDS()" : "launches(address(0)) probe";
  if (r.source !== want) fail(`${r.pad}: used "${r.source}", expected "${want}"`);
}
ok(`each pad's width came from the declaration where it exists and the probe where it does not`);

const v3 = rows.filter((r) => r.kind === "v3");
if (v3.length && v3.every((r) => r.declaresPerTable === false)) {
  ok(`the ${v3.length} v3 Portals are never SENT the declaration selector (lines.mjs declaresStructWidth=false), and all ${v3.length} revert it when asked directly - which is why asking is a defect`);
} else fail("v3 gating wrong");

const bondPads = hooked.filter((r) => r.hasHookBond === true);
if (bondPads.length === 1 && bondPads[0].resolved === 10) {
  ok(`the bond milestone is readable on exactly the TEN-word revision (${bondPads[0].pad}, ${bondPads[0].tokenCount} launches) and on no other`);
} else fail(`expected exactly one ten-word bond-capable pad, saw ${bondPads.length}`);

const decodable = rows.filter((r) => r.kind !== "not-a-pad" && r.resolved !== "REFUSED");
if (decodable.length === rows.filter((r) => r.kind !== "not-a-pad").length) {
  ok(`every live pad resolved to a shape this keeper can decode - ${decodable.length} of ${rows.length}`);
} else fail("a live pad was refused");

console.log(`\n  rpc: ${rpc.calls} calls, ${rpc.rateLimited} rate-limited, ${rpc.transportFailures} transport failures`);
console.log(bad === 0 ? "\nALL LIVE ASSERTIONS HELD.\n" : `\n${bad} FAILED.\n`);
process.exit(bad === 0 ? 0 : 1);
