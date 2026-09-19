#!/usr/bin/env node
// THE CI SHARDS MUST BE EXACTLY `make verify-no-rpc`, NO MORE AND NO LESS.
//
// The `gate` job runs `verify-no-rpc` split across several runners, because run
// in series it never finished inside its timeout. A split is a second copy of
// the target list, and a second copy drifts: add a target to `verify-no-rpc`
// and forget the workflow, and CI silently stops running it while every check
// stays green. That is the shape of the hole this repository's CI file exists to
// close ("a green check over a lane nobody ran"), so the two lists are compared
// here rather than trusted.
//
// Aggregate targets - a rule with prerequisites and no recipe, like `keeper` -
// are expanded to their leaves on both sides, so a shard may name `keeper-fakes`
// where `verify-no-rpc` says `keeper`. Every leaf must appear in exactly one
// shard: missing is a lane CI skips, twice is a runner doing the same work.
//
//   node tools/ci/check-gate-shards.mjs              check the tree
//   node tools/ci/check-gate-shards.mjs --selftest   prove it can fail
//
// Imports only `node:` builtins, like every tool under tools/, so CI needs no
// `npm ci` to run it.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAKEFILE = path.join(ROOT, "Makefile");
const WORKFLOW = path.join(ROOT, "..", ".github", "workflows", "contracts-ark.yml");
const TARGET = "verify-no-rpc";

function rules(makefile) {
  const out = new Map();
  const lines = makefile.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z0-9_][A-Za-z0-9_.-]*)\s*:(?!=)\s*(.*)$/);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith("\t")) j++;
    out.set(m[1], {prereqs: m[2].split(/\s+/).filter(Boolean), hasRecipe: j > i + 1});
  }
  return out;
}

function expand(R, t, seen = new Set()) {
  const r = R.get(t);
  if (!r) return [t];
  if (r.hasRecipe || r.prereqs.length === 0) return [t];
  if (seen.has(t)) throw new Error(`cycle through ${t}`);
  seen.add(t);
  return r.prereqs.flatMap((p) => expand(R, p, seen));
}

function shards(workflow) {
  return [...workflow.matchAll(/^\s*targets:\s*['"]?([^'"\n#]+?)['"]?\s*(?:#.*)?$/gm)]
    .map((m) => m[1].trim().split(/\s+/));
}

export function check(makefile, workflow) {
  const R = rules(makefile);
  if (!R.has(TARGET)) return [`the Makefile has no ${TARGET} target`];
  const want = expand(R, TARGET);
  const S = shards(workflow);
  if (S.length === 0) return ["the workflow declares no `targets:` shard for the gate"];
  const problems = [];
  const got = [];
  for (const s of S) for (const t of s) {
    if (!R.has(t)) problems.push(`shard names \`${t}\`, and there is no such target`);
    got.push(...expand(R, t));
  }
  const count = new Map();
  for (const t of got) count.set(t, (count.get(t) ?? 0) + 1);
  for (const t of want) if (!count.has(t)) problems.push(`\`${t}\` is in ${TARGET} and in no shard: CI would not run it`);
  for (const [t, n] of count) {
    if (n > 1) problems.push(`\`${t}\` runs in ${n} shards`);
    if (!want.includes(t)) problems.push(`\`${t}\` is in a shard and not in ${TARGET}: CI would gate on more than the target says`);
  }
  return problems;
}

const makefile = fs.readFileSync(MAKEFILE, "utf8");
const workflow = fs.readFileSync(WORKFLOW, "utf8");

if (process.argv.includes("--selftest")) {
  const real = check(makefile, workflow);
  const firstShard = shards(workflow)[0];
  const victim = firstShard[firstShard.length - 1];
  const line = workflow.match(/^\s*targets:.*$/m)[0];
  const vline = makefile.match(new RegExp(`^${TARGET}:.*$`, "m"))[0];
  const cases = [
    ["CONTROL the committed files", makefile, workflow, 0],
    [`drop \`${victim}\` from the first shard`, makefile, workflow.replace(line, line.replace(new RegExp(`\\s${victim}\\b`), "")), 1],
    [`run \`${victim}\` in a second shard too`, makefile, workflow.replace(/(^\s*targets:\s*['"]?)(keeper-fakes)/m, `$1$2 ${victim}`), 1],
    ["name a target the Makefile does not have", makefile, workflow.replace(line, `${line} no-such-target`), 1],
    [`drop \`keeper\` from ${TARGET} but not from CI`, makefile.replace(vline, vline.replace(/\skeeper\b/, "")), workflow, 1],
  ];
  let bad = 0;
  for (const [name, mk, wf, wantFail] of cases) {
    const p = check(mk, wf);
    const ok = wantFail ? p.length > 0 : p.length === 0;
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "FAIL"}  ${name}${p.length ? `  -> ${p[0]}` : ""}`);
  }
  if (real.length) console.log(`(the committed files currently fail: ${real.join("; ")})`);
  console.log(bad ? `${bad} case(s) misbehaved` : "check-gate-shards selftest: all cases behaved");
  process.exit(bad ? 1 : 0);
}

const problems = check(makefile, workflow);
if (problems.length) {
  for (const p of problems) console.error(`GATE SHARDS: ${p}`);
  process.exit(1);
}
console.log(`gate shards: ${shards(workflow).length} shards cover ${TARGET} exactly (${expand(rules(makefile), TARGET).join(" ")})`);
