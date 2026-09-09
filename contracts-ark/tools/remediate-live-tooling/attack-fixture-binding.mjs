#!/usr/bin/env node
/**
 * THE TWO ATTACKS ON `test/HookFixtureBinding.t.sol`, RUN RATHER THAN DESCRIBED.
 *
 *   node tools/remediate-live-tooling/attack-fixture-binding.mjs --attack a1
 *   node tools/remediate-live-tooling/attack-fixture-binding.mjs --attack a2
 *   node tools/remediate-live-tooling/attack-fixture-binding.mjs --attack none
 *
 * The class fix that shipped on `fix/live-tooling-defects` claims: *"the only
 * way to make this green after a hook change is to RE-RUN THE GENERATOR."* The
 * independent audit measured that claim false and named two attacks. This
 * harness is that measurement, re-executable:
 *
 *   A1  ONE LINE in `src/ArgusV4HookedPortal.sol` - a domain separator added to
 *       `_hookCreate2Salt` - moves EVERY mined address in the fixture and every
 *       address the Portal will deploy to. No fixture edit at all.
 *
 *   A2  A comment-only edit to `src/ArgusV4TaxHook.sol` (which moves the CBOR
 *       metadata trailer and therefore the creation code hash), plus the THREE
 *       binding fields and the pin recomputed from the freshly compiled
 *       artifact with `forge inspect` + keccak. No generator, no RPC.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS HARNESS ASSERTS, AND WHY IT IS NOT "RUN A TEST AND LOOK"
 * ---------------------------------------------------------------------------
 *   - The mutation is VERIFIED PRESENT (a grep count) before any verdict is
 *     believed. §2.4 of the subject report records a probe that reported GREEN
 *     because its `perl` pattern never matched; a mutation harness that does
 *     not check its own edit landed is measuring nothing.
 *   - Every mutated file is restored from a byte copy taken before the first
 *     edit, and restoration is verified with sha256 - not assumed.
 *   - `--attack none` is the POSITIVE CONTROL: the same harness, the same
 *     command line, no mutation. If `none` is not green the run is unusable and
 *     the attack rows mean nothing.
 *   - It runs in the repository's OWN `out/`, deliberately. Seven unit suites
 *     read compiled artifacts out of `out/` with `vm.readFile`, and
 *     `foundry.toml` pins the literal `./out`; under a redirected `FOUNDRY_OUT`
 *     they read a directory this run is not writing, so a mutation would be
 *     invisible to them and the green would be a FALSE PASS. See
 *     `tools/lib/private-artifacts.mjs`, which documents that interaction. The
 *     cost is that `out/` is left holding the mutated build - so this harness
 *     rebuilds after restoring, and says so.
 *
 * NOTHING HERE TOUCHES A CHAIN. No RPC, no key, no broadcast.
 */
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {keccak256} from "../hook-salt-miner/keccak256.mjs";

// 🔴 `fileURLToPath`, NOT `new URL(...).pathname`: this tree's root directory
// name contains a space and `.pathname` returns it percent-encoded.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const PORTAL = path.join(ROOT, "src", "ArgusV4HookedPortal.sol");
const HOOK = path.join(ROOT, "src", "ArgusV4TaxHook.sol");
const PIN = path.join(ROOT, "test", "HookCreationCodePin.t.sol");
const FIXTURE = path.join(ROOT, "test", "fixtures", "hook-salt-miner.json");

const argv = process.argv.slice(2);
const attack = (() => {
  const i = argv.indexOf("--attack");
  return i === -1 ? "none" : argv[i + 1];
})();
if (!["none", "a1", "a2"].includes(attack)) {
  console.error(`unknown --attack ${attack}; expected none, a1 or a2`);
  process.exit(2);
}

const say = (s = "") => console.log(s);
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const hex = (b) => "0x" + Buffer.from(b).toString("hex");

// ------------------------------------------------------------- restoration --

const TOUCHABLE = [PORTAL, HOOK, PIN, FIXTURE];
const before = new Map(TOUCHABLE.map((p) => [p, fs.readFileSync(p)]));
const beforeSha = new Map(TOUCHABLE.map((p) => [p, sha(p)]));
let restored = false;

function restore() {
  if (restored) return;
  restored = true;
  for (const p of TOUCHABLE) fs.writeFileSync(p, before.get(p));
  let bad = 0;
  for (const p of TOUCHABLE) {
    const ok = sha(p) === beforeSha.get(p);
    if (!ok) bad++;
    say(`  ${ok ? "OK  " : "BAD "} ${path.relative(ROOT, p)}`);
  }
  if (bad) {
    say("*** RESTORATION FAILED. The tree is NOT as it was found.");
    process.exitCode = 3;
  }
}
process.on("exit", restore);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { restore(); process.exit(130); });

// ------------------------------------------------------------------ forge --

function forge(args, {quiet = false} = {}) {
  let out;
  let exit = 0;
  try {
    out = execFileSync("forge", args, {cwd: ROOT, encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 28});
  } catch (e) {
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    exit = e.status ?? 1;
  }
  if (!quiet && exit !== 0) say(out.split("\n").slice(-25).join("\n"));
  return {out, exit};
}

/** The suite totals `forge test` prints, or nulls if it did not get that far. */
function totals(out) {
  const m = out.match(/(\d+) tests passed, (\d+) failed/);
  const s = out.match(/Ran (\d+) test suites/);
  return {passed: m ? Number(m[1]) : null, failed: m ? Number(m[2]) : null, suites: s ? Number(s[1]) : null};
}

/** The per-suite line for one contract, so a green total cannot hide a red file. */
function suiteLine(out, contract) {
  const lines = out.split("\n");
  const i = lines.findIndex((l) => new RegExp(`^Ran \\d+ tests? for [^\\s]*:${contract}$`).test(l.trim()));
  if (i === -1) return "(that suite did not run)";
  const r = lines.slice(i, i + 40).find((l) => l.startsWith("Suite result:"));
  const fails = lines.slice(i, i + 40).filter((l) => l.trim().startsWith("[FAIL")).map((l) => l.trim().slice(0, 150));
  return [r ?? "(no suite result line)", ...fails.map((f) => `\n      ${f}`)].join("");
}

// -------------------------------------------------------------- mutations --

/** Replace exactly one occurrence, and REFUSE if it is not exactly one. */
function editOnce(file, from, to) {
  const s = fs.readFileSync(file, "utf8");
  const n = s.split(from).length - 1;
  if (n !== 1) {
    say(`*** ANCHOR MISS in ${path.relative(ROOT, file)}: the anchor occurs ${n} times, not once.`);
    say(`    ${from}`);
    process.exit(4);
  }
  fs.writeFileSync(file, s.replace(from, to));
  const after = fs.readFileSync(file, "utf8");
  const applied = after.split(to).length - 1;
  if (applied !== 1) {
    say(`*** MUTATION NOT APPLIED to ${path.relative(ROOT, file)}. Refusing to report a verdict.`);
    process.exit(4);
  }
  return true;
}

const A1_FROM = "        return keccak256(abi.encode(creator, hookSalt));";
const A1_TO = '        return keccak256(abi.encode(creator, hookSalt, "ARGUS_V4_HOOK"));';

function applyA1() {
  editOnce(PORTAL, A1_FROM, A1_TO);
  say("  applied: src/ArgusV4HookedPortal.sol  _hookCreate2Salt gains a domain separator");
  say("  verified present (exactly one occurrence of the mutated line)");
}

const A2_MARK = "// A2: a comment-only edit. The CBOR metadata trailer moves; the code does not.";

function applyA2() {
  // 1. move the hook's creation code without changing one instruction.
  const s = fs.readFileSync(HOOK, "utf8");
  fs.writeFileSync(HOOK, `${s.trimEnd()}\n${A2_MARK}\n`);
  if (!fs.readFileSync(HOOK, "utf8").includes(A2_MARK)) {
    say("*** MUTATION NOT APPLIED to src/ArgusV4TaxHook.sol");
    process.exit(4);
  }
  say("  applied: src/ArgusV4TaxHook.sol  one trailing comment line");

  // 2. rebuild, then read the new creation code OUT OF THE ARTIFACT.
  const b = forge(["build"]);
  if (b.exit !== 0) { say("*** the mutated tree does not compile"); process.exit(4); }
  const ins = forge(["inspect", "ArgusV4TaxHook", "bytecode"]);
  if (ins.exit !== 0) { say("*** forge inspect failed"); process.exit(4); }
  const code = Buffer.from(ins.out.trim().replace(/^0x/, ""), "hex");

  const fx = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const tail = Buffer.from(fx.binding.hookConstructorArgs.replace(/^0x/, ""), "hex");
  const newCodeHash = hex(keccak256(new Uint8Array(code)));
  const newInitHash = hex(keccak256(new Uint8Array(Buffer.concat([code, tail]))));

  say(`  new creation code    ${newCodeHash}  (${code.length} bytes, was ${fx.binding.hookCreationCodeLen})`);
  say(`  new init code hash   ${newInitHash}`);

  // 3. hand-patch the three binding fields and the pin. No generator, no RPC.
  const oldCodeHash = fx.binding.hookCreationCodeHash;
  const oldInitHash = fx.binding.initCodeHash;
  const oldLen = fx.binding.hookCreationCodeLen;
  fx.binding.hookCreationCodeHash = newCodeHash;
  fx.binding.hookCreationCodeLen = code.length;
  fx.binding.initCodeHash = newInitHash;
  fs.writeFileSync(FIXTURE, JSON.stringify(fx, null, 2) + "\n");
  editOnce(PIN, oldCodeHash, newCodeHash);
  if (oldLen !== code.length) editOnce(PIN, `${oldLen}`.replace(/(\d)(\d{3})$/, "$1_$2"), `${code.length}`.replace(/(\d)(\d{3})$/, "$1_$2"));
  say("  patched: fixture binding.{hookCreationCodeHash,hookCreationCodeLen,initCodeHash} + test/HookCreationCodePin.t.sol PINNED");
  say(`  the fixture still promises mined.hook ${fx.mined.hook}`);
  return {oldInitHash, newInitHash, minedHook: fx.mined.hook, minedSalt: fx.mined.hookSalt, portal: fx.portal,
          creator: fx.binding.creator};
}

// ------------------------------------------------------------------- run --

say(`ATTACK ${attack.toUpperCase()} on test/HookFixtureBinding.t.sol`);
say(`  tree ${execFileSync("git", ["rev-parse", "--short", "HEAD"], {cwd: ROOT, encoding: "utf8"}).trim()}`);
say();

let a2 = null;
if (attack === "a1") applyA1();
else if (attack === "a2") a2 = applyA2();
else say("  no mutation - this is the positive control");
say();

say("BUILD + `forge test --no-match-path 'test/fork/*'` (this is `make test`)");
const t = forge(["test", "--no-match-path", "test/fork/*"], {quiet: true});
const tot = totals(t.out);
say(`  EXIT=${t.exit}   ${tot.passed} passed, ${tot.failed} failed, ${tot.suites} suites`);
say(`  HookFixtureBindingTest      ${suiteLine(t.out, "HookFixtureBindingTest")}`);
say(`  HookCreationCodePinTest     ${suiteLine(t.out, "HookCreationCodePinTest")}`);
if (t.exit !== 0) {
  const fails = t.out.split("\n").filter((l) => /^\[FAIL/.test(l.trim())).slice(0, 12);
  for (const f of fails) say(`    ${f.trim()}`);
}
say();

// A1's harm, computed offline so it does not depend on a fork suite being run.
if (attack === "a1") {
  const fx = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const enc = (a, b, dom) => {
    const parts = [Buffer.from(a.replace(/^0x/, "").padStart(64, "0"), "hex"),
                   Buffer.from(b.replace(/^0x/, "").padStart(64, "0"), "hex")];
    if (dom) {
      // abi.encode(address,bytes32,string): head is 3 words (the string's offset
      // is the third), then the string's length and its right-padded bytes.
      const off = Buffer.alloc(32); off.writeUInt32BE(96, 28);
      const len = Buffer.alloc(32); len.writeUInt32BE(dom.length, 28);
      const body = Buffer.alloc(32); Buffer.from(dom, "utf8").copy(body, 0);
      parts.push(off, len, body);
      return Buffer.concat([parts[0], parts[1], parts[2], parts[3], parts[4]]);
    }
    return Buffer.concat(parts);
  };
  const create2 = (deployer, salt, initHash) => {
    const pre = Buffer.concat([
      Buffer.from("ff", "hex"),
      Buffer.from(deployer.replace(/^0x/, ""), "hex"),
      Buffer.from(salt.replace(/^0x/, ""), "hex"),
      Buffer.from(initHash.replace(/^0x/, ""), "hex"),
    ]);
    return "0x" + Buffer.from(keccak256(new Uint8Array(pre))).toString("hex").slice(24);
  };
  const cleanSalt = hex(keccak256(new Uint8Array(enc(fx.binding.creator, fx.mined.hookSalt))));
  const dirtySalt = hex(keccak256(new Uint8Array(enc(fx.binding.creator, fx.mined.hookSalt, "ARGUS_V4_HOOK"))));
  const clean = create2(fx.portal, cleanSalt, fx.binding.initCodeHash);
  const dirty = create2(fx.portal, dirtySalt, fx.binding.initCodeHash);
  const bits = (a) => "0x" + (BigInt(a) & 0x3fffn).toString(16).padStart(4, "0");
  say("THE HARM, DERIVED OFFLINE (no chain, no fork suite):");
  say(`  the fixture promises      ${fx.mined.hook}   low 14 bits ${bits(fx.mined.hook)}`);
  say(`  unmutated derivation      ${clean}   low 14 bits ${bits(clean)}   <- control: reproduces the fixture`);
  say(`  under A1 the Portal uses  ${dirty}   low 14 bits ${bits(dirty)}`);
  say(`  the hook constructor asserts its own address carries 0x2044, so the launch reverts HookDeployFailed()`);
  say();
}
if (attack === "a2" && a2) {
  say("THE HARM: the fixture's three binding fields now describe the NEW hook, and every salt in");
  say(`  it was mined against ${a2.oldInitHash} - the OLD one. \`mined.hook\` is still`);
  say(`  ${a2.minedHook}, which the mutated tree will never deploy to.`);
  say();
}

say("RESTORE");
restore();
say();
say("REBUILD (the mutated artifacts must not be left in out/)");
const rb = forge(["build", "--force"], {quiet: true});
say(`  forge build --force EXIT=${rb.exit}`);
