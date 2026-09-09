#!/usr/bin/env node
// PROVE THAT EVERY MUTANT IS STILL POINTED AT SOMETHING.
//
// A mutation harness proves that the guards KILL. It cannot prove that the
// mutants are still AIMED, because a mutant whose anchor no longer matches its
// source does not fail: it is simply not there, and the total quietly gets
// smaller. Nothing goes red. Nobody is told.
//
// 🔴 THE GUARD FOR THIS ALREADY EXISTS AND THAT IS THE POINT.
// `prove-hooked-mutants.mjs` does `if (n !== 1) throw`, counts the case and
// exits 1. It has never caught an instance, because catching one requires
// running the full manifest, and the full manifest is a several-hour fork job
// that nobody runs after an ordinary source edit. A guard that only fires
// inside a run nobody makes is a guard in name. This file is the same
// assertion, extracted from the run it was trapped inside: no `forge`, no
// fork, no RPC, no network. It reads text and counts substrings, so it costs
// seconds and can live in `make verify`, where the several-hour job never can.
//
// FOUR INSTANCES OF THIS ON THIS REPO IN ONE DAY, and each is a check below:
//
//   1. ROT - zero occurrences. An anti-snipe window renamed a local from
//      `taxBps` to `rate` inside `ArgusV4TaxHook._feeOn`, and MH7's anchor
//      still named `taxBps`. The mutant stopped being applied and the manifest
//      still counted it. Caught here as OCCURS ZERO TIMES.
//
//   2. AMBIGUITY - more than one occurrence. A new `unlockCallback` made M19's
//      anchor non-unique, and since both harnesses mutate with
//      `String.prototype.replace`, which replaces the FIRST match only, the
//      mutant silently narrowed to whichever hit came first in the file. It
//      still ran, still went red, and was no longer testing what it names.
//      That is worse than rot, because rot at least leaves a hole a count can
//      see. Caught here as OCCURS 2 TIMES.
//
//   3. LINE ENDINGS - a library written CRLF matched no multi-line anchor at
//      all, because every anchor in every manifest is authored LF. This reads
//      identically to rot and has a completely different fix, so when an
//      anchor misses, this file retries it against a CRLF-normalised copy and
//      says which of the two it is rather than making somebody find out.
//
//   4. A miss that was counted nowhere, so a run that mutated nothing exited
//      0. Everything here is counted, and the exit code is the count.
//
// WHAT THIS DOES NOT DO, said plainly: it does not prove a mutant is
// MEANINGFUL. An anchor can match exactly once and still sit on a line whose
// mutation no test can observe. Only the full harness answers that. This
// answers the cheaper question that was going unasked, which is whether the
// expensive answer is still about the code in front of you.
//
// Nothing is broadcast, on any network. Nothing is written. The working tree
// is never modified, including by `--self-test`.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ARK = path.resolve(HERE, "../..");

// 🔴 A FIFTH FAILURE MODE, ADDED BY THE BLOB-EXTRACTION REMEDIATION: A MUTANT
// AIMED AT A TEST THAT NO LONGER EXISTS.
//
//   5. DANGLING TEST - `mustFail`/`mustPass` names a test function that is not
//      declared anywhere under `test/`. Every check above asks whether the
//      mutant still reaches the SOURCE. None asks whether the verdict it is
//      scored against still exists. Measured when this check was written: 20
//      of 278 named test references across the three JSON manifests resolved
//      to nothing, including ALL SEVEN of MN1-MN7, of which the anchor check
//      could see only four. The other three were aimed at live source lines
//      and scored against tests deleted three commits earlier - a mutant that
//      applies, runs, and is graded against a name the runner will never
//      print. `--match-test` on a name that matches nothing runs zero tests
//      and exits 0, which is the "green while measuring nothing" shape this
//      whole file exists to refuse.
//
//      WHAT IT DOES NOT COVER, SAID PLAINLY: the two `.mjs` manifests declare
//      no structured test names at all - they use `expectSurvive` and a
//      free-text `note` - so this check is over the JSON manifests only, and
//      the banner prints which.
//
// ---------------------------------------------------------------- manifests --
//
// EIGHT manifests, four shapes, one assertion. They are listed rather than
// discovered on purpose: a glob that silently stops matching a manifest is
// the same defect one level up, and this file exists because of that class.
//
// 🔴 THE WORD "EIGHT" IS THE SIXTH VALUE THIS SENTENCE HAS CARRIED. The
// settable-pointer manifest made it eight; every correction before that is kept
// below because the pattern is the point and not the number.
//
// 🔴 "SEVEN" WAS THE FIFTH CORRECTION OF THIS SENTENCE, AND IT WAS THE
// SECOND CONSECUTIVE ONE CAUSED BY A MERGE RATHER THAN BY AN EDIT. It said
// "Three" against a list of four, which the audit found; arc-chain made it
// five when the blob-extraction manifest arrived; #37 made it six by bringing
// that entry together with `tools/keeper/prove-guards.mjs`, which #37 had
// added independently. This branch then added
// `tools/nonce-ledger/mutants.json` as ITS sixth, counting against a list that
// did not yet have the keeper's in it. Both counts were right on their own
// branch and both are wrong here: the union is seven.
//
// THAT IS THE SAME FAILURE #37 CORRECTED, REPEATED ONE COMMIT LATER, WHICH IS
// THE ARGUMENT AND NOT AN ASIDE. A count in prose is a claim about a list in
// another file region, and neither branch can see the other's addition until
// they meet - so this sentence will keep going stale on exactly the merges
// that add to the list, which is every merge that matters to it. The count is
// PRINTED by the banner at the bottom from `MANIFESTS.length`; that number
// cannot drift, and a reader who does not trust this sentence should use it.
//
// The shape count did NOT move. `tools/nonce-ledger/mutants.json` is JSON and
// is read by `readJsonManifest`, the first shape in the list below - it adds a
// manifest, not a reader. Only the keeper's entry added the fourth shape.//
//   - `tools/hooked-line/mutants.json` is JSON. Each mutant carries
//     `edits: [[file, from, to], ...]`, so the target is per EDIT.
//   - `tools/v4-portal/mutate.mjs` is a script with `const MUTANTS = [...]`.
//     Entries carry `from`/`to` and sometimes `from2`/`to2`, and the target is
//     the module's own `SRC` constant, the same for every entry.
//   - `tools/v4-portal/mutate-hooked-devbuy.mjs` has the same shape but names
//     its target per entry, as `src: LIB` or `src: HOOK`.
//   - `tools/keeper/prove-guards.mjs` is a script whose entries name their
//     target as `file: F.discover`, where `F` is a map of `path.join` calls
//     rather than string literals - so `readMjsManifest`, which evaluates in a
//     context holding only top-level string constants, throws on it and it
//     needs `readKeeperManifest`.
//
// 🔴 "four shapes" IS ALSO A CORRECTION, AND OF THIS BRANCH RATHER THAN OF
// arc-chain. The keeper entry arrived here with its own reader and the bullet
// list was not extended, so the sentence said three against a list of four for
// as long as the manifest count said five against a list of six. Same defect,
// same paragraph, different side of the merge - named here so the merge is not
// credited with catching only the half that was not its own.
const MANIFESTS = [
  { file: "tools/hooked-line/mutants.json", read: readJsonManifest },
  { file: "tools/v4-portal/mutate.mjs", read: readMjsManifest },
  { file: "tools/v4-portal/mutate-hooked-devbuy.mjs", read: readMjsManifest },
  // The hooked-line DEPLOY SCRIPT's manifest. Same JSON shape as the first
  // entry, and it was outside this check until the deploy chain was integrated
  // - which is the gap worth naming rather than just closing: its anchors are
  // verified only by `tools/v4-hooked-deploy/prove-deploy-mutants.mjs`, which
  // runs a fork suite per case and takes minutes. This costs milliseconds and
  // catches the failure that actually happens, which is an anchor string going
  // stale under an edit to the script.
  //
  // 🔴 ITS SIBLING IS NOT HERE AND CANNOT BE. The HOOKLESS deploy script's
  // manifest lives in `tools/deploy-v4/prove-deploy-assertions.mjs` as
  // `const CASES = [...]`, and most of its anchors are built by a `del()` call
  // rather than written as literals. `readMjsManifest` evaluates in a context
  // holding only top-level string constants precisely so a manifest that grew a
  // function call throws instead of being half-read, so that file would throw
  // here by design. Its anchors are checked by its own harness.
  { file: "tools/v4-hooked-deploy/mutants.json", read: readJsonManifest },
  // 🔴 THE KEEPER'S OWN MANIFEST, ADDED 2026-09-08, AND IT WAS OUTSIDE THIS
  // CHECK ON THE RUN THAT BROKE IT. `tools/keeper/prove-guards.mjs` carries 51
  // mutants; a change to `discover.mjs` rotted `M5`'s anchor to zero
  // occurrences and duplicated `M28`'s to two, and `make anchors` printed
  // nothing about either - on the component the Makefile's own comment calls
  // "the ONE component in this program where the test-double defect class
  // actually happened".
  //
  // WHAT THE GAP WAS AND WHAT IT WAS NOT: `prove-guards.mjs` DOES check this
  // itself (`if (n !== 1) throw "MUTANT NOT APPLIED"`, caught and printed as
  // `ANCHOR LOST`), and `make keeper` is inside `make verify`, so a rotted
  // anchor was never invisible - it cost 51 suite runs to learn instead of
  // milliseconds, and it landed after the census and the whole test suite
  // rather than first. That is a COST gap, not a coverage gap, and it is the
  // same distinction the deploy-script entry above draws.
  //
  // Its shape is the fourth one in the list above: `file: F.discover`, where
  // `F` is a map of `path.join` calls rather than string literals, so it needs
  // its own reader. (It said "the third one" when it was written, because the
  // bullet list it counts against did not yet have a row for it.)
  { file: "tools/keeper/prove-guards.mjs", read: readKeeperManifest },
  // 🔴 THE HOOK-BLOB EXTRACTION's manifest. AUDIT F-2: it was absent from this
  // list while `prove-blob-mutants.mjs` was in no make target either, so seven
  // (now twelve) anchors aimed at `src/ArgusV4HookedPortal.sol` sat outside
  // every guard - on the same file whose four rotted anchors this tool was
  // reporting at the time. Five of the twelve are the MA1-MA5 guard mutants,
  // whose anchors are ALSO the needles `test/PortalHookStoreGuards.t.sol` pins,
  // so a reworded guard is reported here in milliseconds instead of by a
  // forge run.
  { file: "tools/blob-extraction/mutants.json", read: readJsonManifest },
  // 🔴 THE NONCE-LEDGER manifest, added with the prover it drives. It is here
  // for the reason the blob manifest is: a mutation manifest outside this check
  // is a set of anchors nothing verifies, and half of these aim at `test/`
  // rather than `src/`, which is a target that moves more often. Its FORK cases
  // run only behind a flag and are in no make target, so this is the ONLY thing
  // in this repository that looks at them at all between one fork run and the
  // next.
  { file: "tools/nonce-ledger/mutants.json", read: readJsonManifest },
  // 🔴 THE SETTABLE-POINTER manifest, added with the Portal's admin surface. It
  // is here for the reason the two above it are - a mutation manifest outside
  // this check is a set of anchors nothing verifies - and for one more that is
  // specific to it: fourteen of its fifteen anchors are single lines inside
  // `src/ArgusV4HookedPortal.sol`, the same file whose four rotted anchors this
  // tool was written to report, and every one of them is a REFUSAL that a
  // reviewer might reasonably reword. A reworded gate makes its mutant
  // unapplied, which reads as a smaller manifest rather than as a failure.
  //
  // TWO OF ITS CASES SHARE AN ANCHOR WITH A THIRD (MS10 and MS13 both aim at
  // `_assertCandidate`'s store floor). That is legal and is checked: the
  // duplicate rule below is about the same anchor appearing in two DIFFERENT
  // manifests, which is the case no per-manifest check can see. Inside one
  // manifest it is how a two-edit mutant is written, and `tools/blob-extraction`
  // already does it with MA1/MA3.
  { file: "tools/settable-pointers/mutants.json", read: readJsonManifest },
];

/// A JSON manifest. One record per (mutant, edit, anchor).
function readJsonManifest(abs) {
  const mutants = JSON.parse(readFileSync(abs, "utf8"));
  const out = [];
  for (const m of mutants) {
    for (const [i, e] of (m.edits ?? []).entries()) {
      out.push({ id: m.id, slot: `edits[${i}]`, src: e[0], anchor: e[1] });
    }
  }
  return out;
}

/// The test names a JSON manifest grades its mutants against. Separate from the
/// anchor records because they are a different question about a different tree:
/// an anchor points at `src/`, a verdict points at `test/`.
function readJsonTestRefs(abs) {
  const mutants = JSON.parse(readFileSync(abs, "utf8"));
  const out = [];
  for (const m of mutants) {
    for (const key of ["mustFail", "mustPass"]) {
      for (const t of m[key] ?? []) out.push({ id: m.id, slot: key, test: t });
    }
  }
  return out;
}

/// A `.mjs` manifest.
///
/// 🔴 THE ARRAY IS EXTRACTED AND EVALUATED, NEVER IMPORTED. Both of these
/// modules run their mutation at the top level: importing one would check the
/// old source in over the working tree and start a fork suite. So the literal
/// is sliced out by its delimiters and evaluated in a `node:vm` context whose
/// globals are ONLY the module's own top-level string constants, which is what
/// lets `src: LIB` resolve. The entries are pure data, verified by the fact
/// that this context has nothing else in it: any manifest that grows a
/// function call, a template interpolation or an import will throw here rather
/// than be quietly half-read.
function readMjsManifest(abs) {
  const text = readFileSync(abs, "utf8");

  const consts = Object.create(null);
  for (const m of text.matchAll(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*['"]([^'"]*)['"]\s*;/gm)) {
    consts[m[1]] = m[2];
  }

  const head = text.indexOf("const MUTANTS = [");
  if (head < 0) throw new Error(`${abs}: no 'const MUTANTS = [' to read`);
  const open = text.indexOf("[", head);
  const close = text.indexOf("\n];", open);
  if (close < 0) throw new Error(`${abs}: the MUTANTS array has no '\\n];' terminator`);

  const literal = text.slice(open, close + 2);
  const mutants = runInContext(`(${literal})`, createContext({ ...consts }), { timeout: 5000 });

  const out = [];
  for (const m of mutants) {
    const src = m.src ?? consts.SRC;
    if (!src) throw new Error(`${abs}: mutant ${m.id} names no src and the module has no SRC`);
    if (m.from) out.push({ id: m.id, slot: "from", src, anchor: m.from });
    if (m.from2) out.push({ id: m.id, slot: "from2", src, anchor: m.from2 });
  }
  return out;
}

/// The keeper's manifest: `const MUTANTS = [...]` with `file: F.<key>`.
///
/// 🔴 `F` IS READ, NOT GUESSED. Its entries are `path.join(HERE, "lib", "x.mjs")`
/// calls, so the map is rebuilt here from the literal segments and every key is
/// resolved to a repo-relative path. A `file:` naming a key `F` does not have
/// throws rather than defaulting - the same rule the other readers follow, for
/// the same reason: a half-read manifest is a check that silently shrinks.
function readKeeperManifest(abs) {
  const text = readFileSync(abs, "utf8");

  const fHead = text.indexOf("const F = {");
  if (fHead < 0) throw new Error(`${abs}: no 'const F = {' to read`);
  const fClose = text.indexOf("\n};", fHead);
  if (fClose < 0) throw new Error(`${abs}: the F map has no '\\n};' terminator`);
  const F = Object.create(null);
  for (const m of text.slice(fHead, fClose).matchAll(/(\w+):\s*path\.join\(HERE,\s*([^)]*)\)/g)) {
    const segs = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    F[m[1]] = ["tools", "keeper", ...segs].join("/");
  }
  if (Object.keys(F).length === 0) throw new Error(`${abs}: the F map read as empty`);

  const head = text.indexOf("const MUTANTS = [");
  if (head < 0) throw new Error(`${abs}: no 'const MUTANTS = [' to read`);
  const open = text.indexOf("[", head);
  const close = text.indexOf("\n];", open);
  if (close < 0) throw new Error(`${abs}: the MUTANTS array has no '\\n];' terminator`);

  const mutants = runInContext(`(${text.slice(open, close + 2)})`, createContext({F}), {timeout: 5000});
  const out = [];
  for (const m of mutants) {
    if (!m.file) throw new Error(`${abs}: mutant ${m.id} names no file`);
    if (m.from) out.push({id: m.id, slot: "from", src: m.file, anchor: m.from});
    if (m.from2) out.push({id: m.id, slot: "from2", src: m.file, anchor: m.from2});
  }
  return out;
}

// -------------------------------------------------------------------- check --
//
// EXACTLY ONCE, which is the harness's own rule (`if (n !== 1) throw`) and not
// a stricter one invented here. Zero is rot; more than one is a mutation that
// lands on whichever hit `String.replace` reaches first.
//
// `overrides` exists for `--self-test` alone. It is consulted in place of the
// disk so that a positive control can plant a broken anchor without writing a
// tracked file, which is the failure mode two provers in this directory have
// already had.
function countAll(records, overrides = new Map()) {
  const cache = new Map();
  const findings = [];

  for (const r of records) {
    const abs = path.join(ARK, r.src);
    if (!cache.has(r.src)) {
      if (overrides.has(r.src)) cache.set(r.src, overrides.get(r.src));
      else if (!existsSync(abs)) cache.set(r.src, null);
      else cache.set(r.src, readFileSync(abs, "utf8"));
    }
    const text = cache.get(r.src);

    if (text === null) {
      findings.push({ ...r, kind: "MISSING FILE", n: 0 });
      continue;
    }

    const n = occurrences(text, r.anchor);
    if (n === 1) continue;

    if (n === 0) {
      // Is it rot, or is it line endings? These read identically and have
      // completely different fixes, so answer it here rather than leaving it.
      const lf = occurrences(text.replace(/\r\n/g, "\n"), r.anchor.replace(/\r\n/g, "\n"));
      findings.push({ ...r, kind: lf > 0 ? "CRLF" : "ROT", n, lf });
    } else {
      findings.push({ ...r, kind: "AMBIGUOUS", n });
    }
  }

  // -------------------------------------------------------------------------
  // A FOURTH VERDICT: THE SAME ANCHOR IN TWO MANIFESTS.
  // -------------------------------------------------------------------------
  // 🔴 EVERY CHECK ABOVE IS PER-MANIFEST. "Exactly once in its target file" is
  // satisfied by two DIFFERENT manifests pointing at the SAME line, and both
  // pass, silently, forever. That is not hypothetical: `MP21`/`MP22` in
  // `tools/hooked-line/mutants.json` and `M31h`/`M32h` in
  // `tools/v4-portal/mutate-hooked-devbuy.mjs` were written independently
  // against the same two lines of `ArgusV4HookedPortal.unlockCallback`, and this
  // tool called all four healthy.
  //
  // Duplicates are not merely waste. Two entries at one site drift apart, and
  // then a run that proves one and skips the other reads as covering both -
  // which is the same "green while measuring nothing" shape the rest of this
  // file exists to refuse. It is reported rather than fatal, because a duplicate
  // is a decision to make and not always a defect: two harnesses may
  // legitimately mutate one line if they assert different things about it.
  const bySite = new Map();
  for (const r of records) {
    const key = `${r.src}
>>>ANCHOR<<<
${r.anchor}`;
    if (!bySite.has(key)) bySite.set(key, []);
    bySite.get(key).push(r);
  }
  for (const [, group] of bySite) {
    const manifests = new Set(group.map((g) => g.manifest ?? "?"));
    if (group.length > 1 && manifests.size > 1) {
      findings.push({
        ...group[0],
        kind: "DUPLICATE ACROSS MANIFESTS",
        n: group.length,
        also: group.map((g) => `${g.manifest ?? "?"}:${g.id}`).join(", "),
      });
    }
  }


  return findings;
}

// ------------------------------------------------------- declared tests --
//
// EVERY `function test*(` DECLARED UNDER `test/`, read off the sources. A regex
// rather than the compiled AST for the same reason the rest of this file reads
// text: no `forge`, no build, no artifacts, so it still answers on a tree that
// does not compile - which is exactly the tree somebody is standing on when a
// mutant stops being aimed.
//
// THE POPULATION IS PRINTED AND IS ITSELF ASSERTED. A scanner that found ZERO
// test functions would report every reference as dangling, which reads as a
// catastrophic finding and is really a broken instrument; and one that found
// them all but matched loosely would report none. Both are refused below.
function declaredTests(root) {
  const names = new Set();
  const stack = [root];
  let files = 0;
  while (stack.length) {
    const dir = stack.pop();
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.endsWith(".sol")) {
        files++;
        const text = readFileSync(p, "utf8");
        for (const m of text.matchAll(/function\s+(test\w*)\s*\(/g)) names.add(m[1]);
      }
    }
  }
  return { names, files };
}

/// A named verdict that no longer exists. `--match-test` on a name matching
/// nothing runs zero tests and exits 0, so this is silent by default.
function checkTestRefs(refs, declared, overrides = new Set()) {
  const findings = [];
  for (const r of refs) {
    if (declared.has(r.test) || overrides.has(r.test)) continue;
    findings.push({ ...r, kind: "DANGLING TEST" });
  }
  return findings;
}

function describeTestRef(f) {
  return `*** DANGLING TEST ${f.id} (${f.slot}) -> ${f.test}
      no function of that name is declared anywhere under test/. The mutant is
      graded against a verdict that cannot be produced: \`--match-test\` on a
      name matching nothing runs zero tests and exits 0, so this mutant reads
      as covered and measures nothing. Re-point it at the test that replaced
      it, or delete the mutant.`;
}

/// Non-overlapping occurrences. `indexOf` in a loop rather than a regex,
/// because every anchor here is Solidity source full of characters a regex
/// would read as syntax.
function occurrences(haystack, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) {
    n++;
  }
  return n;
}

function describe(f) {
  const where = `${f.id} (${f.slot}) -> ${f.src}`;
  if (f.kind === "MISSING FILE") return `*** MISSING FILE  ${where}\n      the target file does not exist`;
  if (f.kind === "ROT") {
    return `*** ROT           ${where}\n      anchor OCCURS ZERO TIMES: the mutation is never applied and this\n      mutant is not being run at all. Re-anchor it on the surviving text.`;
  }
  if (f.kind === "CRLF") {
    return `*** LINE ENDINGS  ${where}\n      anchor occurs zero times as written but ${f.lf} time(s) after normalising\n      CRLF to LF. The FILE has Windows line endings and every anchor in\n      every manifest is authored LF. Fix the file, not the anchor.`;
  }
  if (f.kind === "DUPLICATE ACROSS MANIFESTS") {
    return `*** DUPLICATE     ${where}
      the SAME anchor in the SAME file is claimed by ${f.n} manifest entries:
        ${f.also}
      Every other check here is per-manifest, so two manifests pointing at one
      line both pass "exactly once in its target file" and neither notices the
      other. Two entries at one site drift apart, and then a run that proves
      one and skips the other reads as covering both. Decide which owns it.`;
  }
  return `*** AMBIGUOUS     ${where}\n      anchor OCCURS ${f.n} TIMES. Both harnesses mutate with String.replace,\n      which takes the FIRST match, so this mutant silently narrows to\n      whichever hit comes first and no longer tests what it names.\n      Lengthen the anchor until it is unique.`;
}

// ---------------------------------------------------------------- self-test --
//
// A checker with no positive control is the instrument defect this engagement
// keeps finding, so this one falsifies itself before it is believed. It plants
// each of the two failure modes into an in-memory copy of a real source file
// and requires the check to go red on each, then requires the untouched tree to
// come back green. Nothing is written to disk at any point.
function selfTest(records) {
  let bad = 0;
  const ok = (label, cond) => {
    console.log(`  ${cond ? "CONTROL FIRES" : "*** CONTROL FAILED"}: ${label}`);
    if (!cond) bad++;
  };

  const subject = records.find((r) => existsSync(path.join(ARK, r.src)));
  if (!subject) {
    console.error("*** self-test found no readable manifest record to work with");
    return 1;
  }
  const real = readFileSync(path.join(ARK, subject.src), "utf8");

  // ROT: delete the anchor from the copy and require the check to notice.
  const deleted = new Map([[subject.src, real.split(subject.anchor).join("// anchor removed by self-test")]]);
  const rot = countAll([subject], deleted);
  ok(
    `a deleted anchor is reported as ROT (${subject.id})`,
    rot.length === 1 && rot[0].kind === "ROT",
  );

  // AMBIGUITY: duplicate the anchor and require the check to notice. This is
  // the mode `String.replace` hides, so it is the one worth proving.
  const doubled = new Map([[subject.src, real + "\n" + subject.anchor + "\n"]]);
  const amb = countAll([subject], doubled);
  ok(
    `a duplicated anchor is reported as AMBIGUOUS (${subject.id})`,
    amb.length === 1 && amb[0].kind === "AMBIGUOUS" && amb[0].n === 2,
  );

  // CRLF: rewrite the copy with Windows line endings. Only meaningful for a
  // multi-line anchor, so this arm is skipped rather than faked when the
  // subject is a single line.
  if (subject.anchor.includes("\n")) {
    const crlf = new Map([[subject.src, real.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n")]]);
    const c = countAll([subject], crlf);
    ok(
      `a CRLF source is reported as LINE ENDINGS, not as ROT (${subject.id})`,
      c.length === 1 && c[0].kind === "CRLF",
    );
  } else {
    const multi = records.find((r) => r.anchor.includes("\n") && existsSync(path.join(ARK, r.src)));
    if (multi) {
      const src = readFileSync(path.join(ARK, multi.src), "utf8");
      const crlf = new Map([[multi.src, src.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n")]]);
      const c = countAll([multi], crlf);
      ok(
        `a CRLF source is reported as LINE ENDINGS, not as ROT (${multi.id})`,
        c.length === 1 && c[0].kind === "CRLF",
      );
    }
  }

  // DANGLING TEST, both directions. A fabricated verdict must be reported and a
  // real one must not - and the second half is what stops this check from being
  // a function that reports everything.
  const { names: declaredNames } = declaredTests(path.join(ARK, "test"));
  const realTestName = [...declaredNames][0];
  ok(
    "a fabricated verdict name is reported as DANGLING TEST",
    checkTestRefs([{id: "SELFTEST", slot: "mustFail", test: "test_ZZ_thisTestDoesNotExist"}], declaredNames).length === 1,
  );
  ok(
    `a real verdict name is NOT reported (${realTestName})`,
    checkTestRefs([{id: "SELFTEST", slot: "mustFail", test: realTestName}], declaredNames).length === 0,
  );

  // AND THE NEGATIVE CONTROL. Reds prove nothing if the check is red on
  // everything, so the untouched tree must come back clean.
  ok("the untouched tree comes back GREEN", countAll(records).length === 0);
  ok("every committed verdict resolves", checkTestRefs(testRefs, declaredNames).length === 0);

  console.log();
  console.log(bad === 0 ? "SELF-TEST PASSED: the check fires on rot, on ambiguity, on CRLF and on a dangling verdict, and only then." : `*** SELF-TEST FAILED: ${bad} control(s) did not behave`);
  return bad === 0 ? 0 : 1;
}

// --------------------------------------------------------------------- main --

const ARGS = process.argv.slice(2);
const UNKNOWN = ARGS.filter((a) => a !== "--self-test" && a !== "--help" && a !== "-h");
if (ARGS.includes("--help") || ARGS.includes("-h") || UNKNOWN.length) {
  if (UNKNOWN.length) console.error(`*** unknown argument(s): ${UNKNOWN.join(", ")}\n`);
  console.log("prove-mutant-anchors - assert every mutant anchor occurs EXACTLY ONCE.");
  console.log();
  console.log("  --self-test   plant rot, ambiguity and CRLF in memory and require a red");
  console.log("  --help, -h    this text");
  console.log();
  console.log("Reads text and counts substrings. No forge, no fork, no RPC, and it");
  console.log("never writes. Exit 0 clean, 1 with findings, 2 if a manifest is unreadable.");
  process.exit(UNKNOWN.length ? 2 : 0);
}

let records = [];
let testRefs = [];
try {
  for (const m of MANIFESTS) {
    const abs = path.join(ARK, m.file);
    if (!existsSync(abs)) {
      console.error(`*** manifest missing: ${m.file}`);
      process.exit(2);
    }
    // Tagged with its manifest so the cross-manifest duplicate check below can
    // tell "one entry, read twice" from "two entries at one site".
    const got = m.read(abs).map((r) => ({...r, manifest: m.file}));
    records.push(...got);
    // Test verdicts, from the JSON manifests only. The `.mjs` ones declare no
    // structured test names, so they contribute zero here and the banner says
    // so rather than letting a zero read as "clean".
    const refs = m.read === readJsonManifest
      ? readJsonTestRefs(abs).map((r) => ({...r, manifest: m.file}))
      : [];
    testRefs.push(...refs);
    console.log(
      `  ${String(got.length).padStart(4)} anchors  ${String(refs.length).padStart(4)} test refs  ${m.file}`
      + (m.read === readJsonManifest ? "" : "   (no structured test names in this shape)")
    );
  }
} catch (e) {
  console.error(`*** a manifest could not be read, which is itself a finding: ${e.message}`);
  process.exit(2);
}
console.log(
  `  ${String(records.length).padStart(4)} anchors  ${String(testRefs.length).padStart(4)} test refs`
  + `  TOTAL, across ${MANIFESTS.length} manifests`
);

// THE POPULATION, MEASURED AND PRINTED BEFORE ANY CONCLUSION IS DRAWN FROM IT.
const { names: DECLARED, files: TEST_FILES } = declaredTests(path.join(ARK, "test"));
console.log(`  ${String(DECLARED.size).padStart(4)} test functions declared across ${TEST_FILES} files under test/`);
if (DECLARED.size === 0 || TEST_FILES === 0) {
  console.error("*** the test-function scan found nothing. That is this instrument being broken,");
  console.error("    not every mutant being dangling. Refusing to report.");
  process.exit(2);
}
console.log();

if (ARGS.includes("--self-test")) process.exit(selfTest(records));

const findings = countAll(records);
for (const f of findings) console.log(describe(f));

const dangling = checkTestRefs(testRefs, DECLARED);
for (const f of dangling) console.log(describeTestRef(f));

if (findings.length || dangling.length) {
  console.log();
  if (findings.length) {
    console.log(`*** ${findings.length} of ${records.length} anchors are not pointed at exactly one place.`);
    console.log("    Every one of these is a mutant that is not testing what it says it tests,");
    console.log("    and none of them would have failed anything.");
  }
  if (dangling.length) {
    console.log(`*** ${dangling.length} of ${testRefs.length} named verdicts do not exist under test/.`);
    console.log("    Every one of these is a mutant graded against a test the runner cannot find.");
  }
  process.exit(1);
}
console.log(`all ${records.length} anchors occur exactly once,`);
console.log(`and all ${testRefs.length} named verdicts resolve to a declared test.`);
