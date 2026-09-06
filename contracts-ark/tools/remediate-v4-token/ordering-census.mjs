#!/usr/bin/env node
// ORDERING AND RESTORATION CENSUS - the instrument for instance six.
//
// WHY A NEW ONE. Five instruments in this programme have measured SET
// MEMBERSHIP - which functions clear the marker, which functions pay - and all
// five are GREEN on the defect that shipped, because the defect is not a
// missing member. It is a POSITION: `_payOrPark` cleared `strandedSince`
// BEFORE a send that does not revert, and its park branch restored three of
// the four fields it had written. Set equality cannot see that, and the
// sibling's scan is additionally hardcoded to one filename.
//
// The auditor's `marker-path-census.mjs` does see it, and this is built on its
// idea. Four things it does not do, each of which is a way the next instance
// hides:
//
//   1. IT IS TOLD THE ANSWER. `clearFn` and `sendFn` are argv. An operator who
//      does not already know which function clears and which one sends cannot
//      run it, and a NEW tracker with different names is silently out of scope.
//      Here both are DISCOVERED from the AST.
//   2. ITS REVERT TEST IS PROXIMITY. `reverts.some(r => r > s && r - s < 200)`
//      counts any revert within 200 bytes after any send, function-wide - so a
//      function with one reverting send and one parking send is misclassified,
//      and moving a comment can change the answer. Here the failure path is
//      resolved STRUCTURALLY, from the `IfStatement` that branches on the send.
//   3. IT MODELS ONLY `.call{value:}`. Both trackers in this repo actually send
//      from INLINE ASSEMBLY (`ok := call(...)`), which is why three sites in
//      the remediated sibling came back `??` unclassified. Here Yul is walked,
//      and the `ok := call(...)` -> `if (!ok)` dataflow step is followed.
//   4. IT ONLY ASKS ABOUT THE MARKER. The general property is not "where is the
//      clear" but "IS EVERY FIELD WRITTEN BEFORE A NON-REVERTING SEND RESTORED
//      WHEN THAT SEND FAILS". The marker is one field; the defect would have
//      been equally real on any of the other three. RULE 1 below is that
//      general property, and it needs no marker identified at all.
//
// TWO RULES, and they catch OPPOSITE defects - which is the whole point,
// because instances 4/5 and instance 6 are inverses of each other:
//
//   RULE 1 (ORDERING / RESTORATION) - instance six.
//     For every function containing an external send whose failure path
//     CONTINUES rather than reverting: every state variable written before the
//     send must be written again on the failure path. A field written before a
//     send that is not restored when the send fails is a state change recording
//     an effect that did not happen.
//
//   RULE 2 (COMPLETENESS) - instances four and five.
//     A "marker" is any state variable that some sending function clears. Every
//     function that sends AND clears at least one marker must clear ALL of
//     them. A paying path that forgets the marker is the v3 defect.
//
// Writes are followed TRANSITIVELY through internal calls, because the clear
// this is about lives inside `_clearStranded`, not at the call site.
//
// WHAT `UNTESTED` MEANS, AND WHY IT IS NOT A VIOLATION.
//   A caller that sends through an internal helper has no failure branch of its
//   own: the `if (!ok)` lives inside the helper. RULE 1 needs a failure path to
//   compare the commit block against, so for those callers it has none, and the
//   row is `UNTESTED (low-level send whose success is never read)`. That is a
//   statement about THIS INSTRUMENT'S REACH, not about the code - there is no
//   edit to `ArgusV4FeeLocker.collect` that would make the census able to see
//   it. Failing the build on an UNTESTED row would therefore report the
//   instrument's blind spot as the code's defect, and would be red on the
//   shipped, correct tree - a gate everyone learns to type past.
//
//   🔴 BUT SILENCE IS THE OTHER HALF OF THE DEFECT, AND IT IS THE HALF THAT BIT.
//   `TOTAL VIOLATIONS: 0` used to be the whole summary while 16 of 76 paths -
//   BOTH permissionless payout entry points on each tracker and ALL FOUR
//   `collect` paths on both fee lockers, i.e. the fee harvest - went unexamined
//   and printed as `ok`. An independent close pass moved the shipped money
//   defect out of `_payOrPark` and into `withdrawFor` and this census stayed
//   GREEN AND EXITED 0, with `withdrawFor` printed as `ok ... UNTESTED`.
//
//   So the count is now DISCLOSED in the summary, the paths are LISTED, and
//   `--expect-untested N` pins it exactly - the same shape as
//   `--expect-contracts`, which has already fired in anger in this repo. A NEW
//   unexamined path is a hard failure; the existing 16 are a disclosed limit.
//   Exact match rather than a ceiling, in both directions, so that widening the
//   instrument's reach also forces the number in the Makefile to be re-stated.
//
//   🔴 WHAT THE PIN DOES NOT DO, SAID HERE SO THE HEADLINE DOES NOT OUTRUN IT.
//   It catches a NEW unexamined path. It does NOT catch a defect placed ON an
//   already-unexamined one: move the money defect into `withdrawFor` and the
//   count is still 16, this census still exits 0, and only the behavioural
//   tests go red. Closing THAT needs the failure path followed transitively
//   through the internal call - the callee's `if (!ok)` branch treated as the
//   caller's - which is a real extension of the analysis and is not in this
//   pass. Until it exists, the 16 rows are carried by `AuditP4` and by the
//   line-number read in the verification's 5.1, and this instrument says so.
//
// USAGE
//   node ordering-census.mjs                 # every contract under src/
//   node ordering-census.mjs --json          # machine-readable
//   node ordering-census.mjs --verbose       # per-site detail, with offsets
//   node ordering-census.mjs --out DIR       # artifact root (default ./out)
//   node ordering-census.mjs --src PREFIX    # source prefix (default src/)
//   node ordering-census.mjs --expect-untested N   # pin the unexamined count
// Exit 0 = clean, 1 = at least one violation, 2 = the instrument could not run
//   (which now includes: the UNTESTED count is not the number it was pinned to).
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] : d);
const JSON_OUT = has("--json");
const VERBOSE = has("--verbose");
const OUT_DIR = val("--out", "out");
const SRC_PREFIX = val("--src", "src/");

// ---------------------------------------------------------------- AST utils --
const off = (n) => parseInt(String(n.src).split(":")[0], 10);
const len = (n) => parseInt(String(n.src).split(":")[1], 10);
const end = (n) => off(n) + len(n);

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const c of node) walk(c, visit); return; }
  if (node.nodeType) { if (visit(node) === false) return; }
  for (const k of Object.keys(node)) {
    if (k === "src") continue;
    walk(node[k], visit);
  }
}
// Yul nodes use `nodeType: "Yul*"`, and live under an `AST` key on InlineAssembly.
function walkAny(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const c of node) walkAny(c, visit); return; }
  if (node.nodeType) { if (visit(node) === false) return; }
  for (const k of Object.keys(node)) {
    if (k === "src") continue;
    walkAny(node[k], visit);
  }
}

// -------------------------------------------------- what counts as a "send" --
// A node that hands control to a FOREIGN address in a way that can (a) move
// value or (b) run code that fails after we have already written state.
// STATICCALL is deliberately EXCLUDED: it cannot mutate anything, so there is
// nothing for a failure path to restore, and including it would make every
// contract that reads an external view look like it sends.
const LOWLEVEL_SENDING = new Set(["call", "callcode", "delegatecall", "transfer", "send"]);
const YUL_SENDING = new Set(["call", "callcode", "delegatecall"]);

function directSends(fnBody) {
  const sends = [];
  walk(fnBody, (n) => {
    if (n.nodeType === "FunctionCall" && n.expression) {
      // `to.call{value: v}(...)` / `.transfer(v)` / `.send(v)`
      const e = n.expression;
      const mem = e.nodeType === "FunctionCallOptions"
        ? (e.expression && e.expression.memberName)
        : e.memberName;
      if (mem && LOWLEVEL_SENDING.has(mem)) {
        const base = e.nodeType === "FunctionCallOptions" ? e.expression : e;
        const t = base.expression && base.expression.typeDescriptions
          && String(base.expression.typeDescriptions.typeString || "");
        // address / address payable / contract receivers only - not a local
        // helper that happens to be called `send`.
        if (!t || /^address|^contract |^bytes memory$/.test(t) || mem === "call") {
          sends.push({at: off(n), kind: `lowlevel:${mem}`, node: n});
        }
      }
      // An ordinary EXTERNAL call on a contract/interface value.
      if (e.nodeType === "MemberAccess" && e.expression && e.expression.typeDescriptions) {
        const t = String(e.expression.typeDescriptions.typeString || "");
        const mut = n.expression.typeDescriptions
          && String(n.expression.typeDescriptions.typeString || "");
        const isView = /\bview\b|\bpure\b/.test(mut || "");
        if (/^contract /.test(t) && !isView && !LOWLEVEL_SENDING.has(e.memberName)) {
          sends.push({at: off(n), kind: `external:${e.memberName}`, node: n});
        }
      }
    }
    if (n.nodeType === "InlineAssembly") {
      walkAny(n.AST || n, (y) => {
        if (y.nodeType === "YulFunctionCall" && y.functionName
            && YUL_SENDING.has(y.functionName.name)) {
          sends.push({at: off(n), kind: `yul:${y.functionName.name}`, node: n, yul: y, asm: n});
        }
      });
    }
  });
  return sends.sort((a, b) => a.at - b.at);
}

// --------------------------------------------- state writes, incl. through --
function stateWritesDirect(fnBody, stateIds) {
  const out = [];
  const record = (lhs, at, zero) => {
    let e = lhs;
    while (e && (e.nodeType === "IndexAccess" || e.nodeType === "MemberAccess")) {
      e = e.baseExpression || e.expression;
    }
    if (e && e.nodeType === "Identifier" && stateIds.has(e.referencedDeclaration)) {
      out.push({id: e.referencedDeclaration, name: stateIds.get(e.referencedDeclaration), at, zero});
    }
  };
  walk(fnBody, (n) => {
    if (n.nodeType === "Assignment") {
      const rhs = n.rightHandSide;
      const isZero = n.operator === "="
        && rhs && rhs.nodeType === "Literal" && String(rhs.value) === "0";
      record(n.leftHandSide, off(n), isZero);
    }
    if (n.nodeType === "UnaryOperation" && (n.operator === "++" || n.operator === "--")) {
      record(n.subExpression, off(n), false);
    }
  });
  return out;
}

function internalCalls(fnBody, fnById) {
  const out = [];
  walk(fnBody, (n) => {
    if (n.nodeType === "FunctionCall" && n.expression
        && n.expression.nodeType === "Identifier"
        && fnById.has(n.expression.referencedDeclaration)) {
      out.push({id: n.expression.referencedDeclaration, at: off(n)});
    }
    // `this.f()` is external; a plain MemberAccess on a library is not tracked.
  });
  return out;
}

// ---------------------------------------------------------- failure paths --
// Resolve, STRUCTURALLY, the branch taken when a send fails.
//
//   if (!send(...)) { FAIL }              -> trueBody is the failure path
//   if (send(...))  { OK; return; } FAIL  -> falseBody + statements AFTER the
//                                            if are the failure path
//   assembly { ok := call(...) } ... if (!ok || x) { FAIL }
//                                         -> one dataflow step through `ok`
//
// POLARITY IS COUNTED, NOT PATTERN-MATCHED. The failure branch is decided by
// how many `!` operators sit between the condition root and the success
// indicator: odd means "condition true == the send failed". A top-level-`!`
// test alone gets `if (!ok || (ret.length != 0 && !abi.decode(ret,(bool))))`
// wrong, which is exactly how the first draft of this instrument reported
// `ArgusV4RewardTracker.deposit` as never testing its send.
function findFailurePath(fn, send) {
  let asmVar = null;
  if (send.yul) {
    walkAny(send.asm.AST || send.asm, (y) => {
      if (y.nodeType === "YulAssignment" || y.nodeType === "YulVariableDeclaration") {
        let hit = false;
        walkAny(y.value, (z) => { if (z === send.yul) hit = true; });
        if (hit) {
          const vs = y.variableNames || y.variables || [];
          if (vs.length === 1) asmVar = vs[0].name;
        }
      }
    });
  }
  // A `(bool ok, ...) = to.call(...)` tuple: follow the bool out of the send.
  let tupleVar = null;
  walk(fn.body, (n) => {
    if (n.nodeType === "VariableDeclarationStatement" && n.initialValue) {
      let hit = false;
      walk(n.initialValue, (z) => { if (z === send.node) hit = true; });
      if (hit && Array.isArray(n.declarations) && n.declarations[0]) {
        tupleVar = n.declarations[0].name;
      }
    }
  });

  const ifs = [];
  const blocksOf = new Map();
  walk(fn.body, (n) => {
    if (n.nodeType === "Block" && Array.isArray(n.statements)) {
      for (const s of n.statements) if (s && s.nodeType === "IfStatement") blocksOf.set(s, n);
    }
    if (n.nodeType === "IfStatement") ifs.push(n);
  });

  // Count `!` operators on the path from `root` down to the success indicator.
  // Returns null when the indicator does not appear in this condition.
  function polarity(root) {
    let found = null;
    const rec = (n, negs) => {
      if (!n || typeof n !== "object" || found !== null) return;
      if (Array.isArray(n)) { for (const c of n) rec(c, negs); return; }
      const isTarget = (n === send.node)
        || (asmVar && n.nodeType === "Identifier" && n.name === asmVar)
        || (tupleVar && n.nodeType === "Identifier" && n.name === tupleVar);
      if (isTarget) { found = negs; return; }
      const bump = (n.nodeType === "UnaryOperation" && n.operator === "!") ? 1 : 0;
      for (const k of Object.keys(n)) {
        if (k === "src") continue;
        rec(n[k], negs + bump);
      }
    };
    rec(root, 0);
    return found;
  }

  for (const iff of ifs) {
    const pol = polarity(iff.condition);
    if (pol === null) continue;
    if ((asmVar || tupleVar) && off(iff) < send.at) continue;
    const enclosing = blocksOf.get(iff);
    const after = [];
    if (enclosing) {
      const i = enclosing.statements.indexOf(iff);
      for (let j = i + 1; j < enclosing.statements.length; j++) after.push(enclosing.statements[j]);
    }
    // Odd number of `!` => the condition being TRUE means the send FAILED.
    if (pol % 2 === 1) return {kind: "if-failure-true", nodes: [iff.trueBody].filter(Boolean), iff};
    return {kind: "if-success-true", nodes: [iff.falseBody, ...after].filter(Boolean), iff};
  }
  return null;
}

function pathReverts(nodes) {
  if (nodes.length === 0) return false;
  let sawRevert = false;
  for (const n of nodes) {
    walk(n, (x) => {
      if (x.nodeType === "RevertStatement") sawRevert = true;
      if (x.nodeType === "FunctionCall" && x.expression
          && x.expression.nodeType === "Identifier"
          && (x.expression.name === "require" || x.expression.name === "assert")) sawRevert = true;
    });
  }
  return sawRevert;
}

// ------------------------------------------------------------- the analysis --
function analyseContract(c, srcPath) {
  const stateIds = new Map();
  const stateType = new Map();
  for (const n of c.nodes) {
    if (n.nodeType === "VariableDeclaration" && n.stateVariable && !n.constant) {
      stateIds.set(n.id, n.name);
      stateType.set(n.id, String((n.typeDescriptions || {}).typeString || ""));
    }
  }
  const fns = c.nodes.filter((n) => n.nodeType === "FunctionDefinition");
  const fnById = new Map(fns.map((f) => [f.id, f]));
  const nameOf = (f) => f.kind === "receive" ? "receive"
    : f.kind === "constructor" ? "constructor"
    : f.kind === "fallback" ? "fallback" : f.name;

  const directW = new Map(), directS = new Map(), calls = new Map();
  for (const f of fns) {
    directW.set(f.id, stateWritesDirect(f.body, stateIds));
    directS.set(f.id, directSends(f.body));
    calls.set(f.id, internalCalls(f.body, fnById));
  }
  // Transitive closures over the internal call graph.
  const writesT = new Map(), lowSendT = new Map(), clearsT = new Map(), anySendT = new Map();
  for (const f of fns) {
    writesT.set(f.id, new Set(directW.get(f.id).map((w) => w.id)));
    clearsT.set(f.id, new Set(directW.get(f.id).filter((w) => w.zero).map((w) => w.id)));
    lowSendT.set(f.id, directS.get(f.id).some((s) => !s.kind.startsWith("external:")));
    anySendT.set(f.id, directS.get(f.id).length > 0);
  }
  for (let changed = true, guard = 0; changed && guard < 64; guard++) {
    changed = false;
    for (const f of fns) {
      for (const {id} of calls.get(f.id)) {
        if (!fnById.has(id)) continue;
        for (const w of writesT.get(id)) if (!writesT.get(f.id).has(w)) { writesT.get(f.id).add(w); changed = true; }
        for (const w of clearsT.get(id)) if (!clearsT.get(f.id).has(w)) { clearsT.get(f.id).add(w); changed = true; }
        if (lowSendT.get(id) && !lowSendT.get(f.id)) { lowSendT.set(f.id, true); changed = true; }
        if (anySendT.get(id) && !anySendT.get(f.id)) { anySendT.set(f.id, true); changed = true; }
      }
    }
  }

  // Every RULE 1 site: a direct send, PLUS a call to an internal function that
  // transitively performs a low-level send. Without the second half this
  // instrument never reaches `claim`, `claimTo`, `_payOrPark` or
  // `reclaimStranded` at all - every one of them sends through `_transfer`,
  // and the shipped defect is in the CALLER, not in the helper.
  function sendSites(f) {
    const out = directS.get(f.id).slice();
    walk(f.body, (n) => {
      if (n.nodeType === "FunctionCall" && n.expression
          && n.expression.nodeType === "Identifier"
          && fnById.has(n.expression.referencedDeclaration)
          && lowSendT.get(n.expression.referencedDeclaration)) {
        out.push({at: off(n), kind: `via:${fnById.get(n.expression.referencedDeclaration).name}`, node: n});
      }
    });
    return out.sort((a, b) => a.at - b.at);
  }

  const stateWritesOf = (node) => {
    const s = new Map();
    for (const w of stateWritesDirect(node, stateIds)) s.set(w.id, w.name);
    walk(node, (n) => {
      if (n.nodeType === "FunctionCall" && n.expression
          && n.expression.nodeType === "Identifier"
          && fnById.has(n.expression.referencedDeclaration)) {
        for (const wid of writesT.get(n.expression.referencedDeclaration)) s.set(wid, stateIds.get(wid));
      }
    });
    return s;
  };

  // THE COMMIT BLOCK - the scope RULE 1 is allowed to demand back.
  //
  // "Every field written before the send" is UNSOUND as written: in both
  // trackers `_settle` advances `_debtX128` long before the send, and rolling
  // that back on failure would DOUBLE-CREDIT the holder. The first draft of
  // this instrument reported exactly that as a defect in the remediated v3
  // tracker - an instrument that recommends a bug.
  //
  // What must be restored is the run of state writes made IN ANTICIPATION of
  // the send: the maximal chain of consecutive statements immediately before
  // it, skipping local-only statements and stopping at the first control-flow
  // statement. In both trackers that is exactly
  // `pending = 0; totalPaid += a; accountedBalance -= a; [_clearStranded]`,
  // and it excludes `_settle` because an `if (amount == 0) return 0;` sits
  // between them.
  const STOP = new Set(["IfStatement", "ForStatement", "WhileStatement", "DoWhileStatement",
    "Return", "RevertStatement", "Break", "Continue", "TryStatement", "UncheckedBlock",
    "EmitStatement", "PlaceholderStatement"]);
  function commitBlock(f, send) {
    // The statement (direct child of some Block) that contains the send.
    let target = null, block = null;
    walk(f.body, (n) => {
      if (n.nodeType === "Block" && Array.isArray(n.statements)) {
        for (const s of n.statements) {
          let hit = false;
          walk(s, (z) => { if (z === send.node || z === send.asm) hit = true; });
          if (hit && (target === null || off(s) > off(target))) { target = s; block = n; }
        }
      }
    });
    const acc = new Map();
    if (!block) return acc;
    let i = block.statements.indexOf(target);
    for (let j = i - 1; j >= 0; j--) {
      const st = block.statements[j];
      const w = stateWritesOf(st);
      if (w.size > 0) { for (const [k, v] of w) acc.set(k, v); continue; }
      if (STOP.has(st.nodeType)) break;
      // A local-only statement (declaration, local assignment): step over it.
      if (st.nodeType === "VariableDeclarationStatement" || st.nodeType === "ExpressionStatement"
          || st.nodeType === "InlineAssembly") continue;
      break;
    }
    return acc;
  }

  const sites = [], violations = [];

  // ---- RULE 1 ------------------------------------------------------------
  for (const f of fns) {
    for (const send of sendSites(f)) {
      const row = {rule: 1, contract: c.name, fn: nameOf(f), sendKind: send.kind, sendAt: send.at};
      const fail = findFailurePath(f, send);
      const isHighLevel = send.kind.startsWith("external:") || /^lowlevel:(transfer|send)$/.test(send.kind);
      if (!fail) {
        if (isHighLevel) {
          // A high-level external call bubbles the callee's revert. There is no
          // failure path to continue on, so there is nothing to restore.
          row.verdict = "SAFE (high-level external call; a failure reverts)";
        } else {
          row.verdict = "UNTESTED (low-level send whose success is never read)";
        }
        sites.push(row); continue;
      }
      row.branch = fail.kind;
      if (pathReverts(fail.nodes)) {
        row.verdict = "SAFE (failure reverts; the EVM rolls the writes back)";
        row.reverts = true; sites.push(row); continue;
      }
      row.reverts = false;
      const before = commitBlock(f, send);
      const restored = stateWritesOf({nodeType: "Block", statements: fail.nodes, src: "0:0:0"});
      const missing = [...before.entries()].filter(([id]) => !restored.has(id));
      row.writtenBefore = [...before.values()];
      row.restoredOnFailure = [...restored.values()];
      row.unrestored = missing.map(([, n]) => n);
      if (missing.length === 0) {
        row.verdict = before.size === 0
          ? "SAFE (parks, and nothing was committed before the send)"
          : "SAFE (parks, and every field committed before the send is restored)";
      } else {
        row.verdict = `DEFECT (parks, and ${missing.map(([, n]) => n).join(", ")} `
          + `${missing.length === 1 ? "is" : "are"} NOT restored on the failure path)`;
        violations.push(row);
      }
      sites.push(row);
    }
  }

  // ---- RULE 2 ------------------------------------------------------------
  // A MARKER is a per-holder flag that records a FAILED payout and must be
  // cleared by a SUCCESSFUL one. Three conditions, and each one is carrying a
  // false positive that an earlier draft of this instrument produced:
  //
  //   (a) it is a `mapping(address => ...)`.
  //       Without this, `heldPayout` and `heldSince` - scalars touched by
  //       `reclaimStranded`'s redistribution - were markers, and every paying
  //       function was reported for "never clearing" them.
  //   (b) it is written on the FAILURE path of a send.
  //       Without this, every state variable ever assigned zero was a marker.
  //   (c) it is cleared somewhere in a sending function OUTSIDE every failure
  //       path. Without this, `_share` was a marker: `_exclude` zeroes it, but
  //       ONLY on `reclaimStranded`'s failure path, which makes it part of the
  //       redistribution rather than a payout receipt.
  //
  // On this contract that yields exactly {pending, strandedSince}, which is the
  // pair the v3 defect was about. The first draft yielded five and reported 29
  // violations, all false.
  const failRanges = [];
  for (const f of fns) {
    for (const send of sendSites(f)) {
      const fail = findFailurePath(f, send);
      if (!fail || pathReverts(fail.nodes)) continue;
      for (const n of fail.nodes) failRanges.push([off(n), end(n)]);
    }
  }
  const inFailPath = (at) => failRanges.some(([a, b]) => at >= a && at < b);

  const writtenOnFailure = new Set();
  for (const f of fns) {
    for (const send of sendSites(f)) {
      const fail = findFailurePath(f, send);
      if (!fail || pathReverts(fail.nodes)) continue;
      for (const id of stateWritesOf({nodeType: "Block", statements: fail.nodes, src: "0:0:0"}).keys()) {
        writtenOnFailure.add(id);
      }
    }
  }
  // Clears performed outside every failure path, by a function that sends.
  const clearedOutsideFailure = new Set();
  for (const f of fns) {
    if (!anySendT.get(f.id)) continue;
    for (const w of directW.get(f.id)) if (w.zero && !inFailPath(w.at)) clearedOutsideFailure.add(w.id);
    for (const {id, at} of calls.get(f.id)) {
      if (!fnById.has(id) || inFailPath(at)) continue;
      for (const wid of clearsT.get(id)) clearedOutsideFailure.add(wid);
    }
  }

  const markers = new Set();
  for (const id of stateIds.keys()) {
    if (!/^mapping\(address =>/.test(stateType.get(id) || "")) continue;
    if (!writtenOnFailure.has(id)) continue;
    if (!clearedOutsideFailure.has(id)) continue;
    markers.add(id);
  }

  for (const f of fns) {
    if (!anySendT.get(f.id)) continue;
    const cl = clearsT.get(f.id);
    if ([...markers].every((m) => !cl.has(m))) continue;   // clears no marker: not a paying path
    for (const m of markers) {
      if (cl.has(m)) continue;
      const row = {rule: 2, contract: c.name, fn: nameOf(f), marker: stateIds.get(m),
        verdict: `DEFECT (moves value and clears other markers, but never clears ${stateIds.get(m)})`};
      violations.push(row); sites.push(row);
    }
  }

  return {contract: c.name, source: srcPath,
    markers: [...markers].map((m) => stateIds.get(m)).sort(), sites, violations};
}

// ------------------------------------------------------------------- driver --
function artifacts(dir) {
  const out = [];
  const rec = (d) => {
    for (const e of fs.readdirSync(d, {withFileTypes: true})) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p);
      else if (e.name.endsWith(".json")) out.push(p);
    }
  };
  if (fs.existsSync(dir)) rec(dir);
  return out;
}

const seen = new Set();
const results = [];
let sawAnyAst = false;
for (const p of artifacts(OUT_DIR)) {
  let art;
  try { art = JSON.parse(fs.readFileSync(p, "utf8")); } catch { continue; }
  if (!art.ast || !art.ast.absolutePath) continue;
  sawAnyAst = true;
  const src = art.ast.absolutePath;
  if (!src.startsWith(SRC_PREFIX)) continue;
  for (const c of art.ast.nodes) {
    if (c.nodeType !== "ContractDefinition" || c.contractKind !== "contract") continue;
    const key = `${src}::${c.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(analyseContract(c, src));
  }
}

if (!sawAnyAst) {
  console.error("NO ARTIFACT CARRIES AN AST. Run `forge build --ast --force` first.");
  process.exit(2);
}
if (results.length === 0) {
  console.error(`INSTRUMENT SAW NOTHING under ${SRC_PREFIX} - refusing to report a clean run.`);
  process.exit(2);
}
// A census that silently measured FEWER contracts than it should is the exact
// failure this programme keeps repeating - an instrument that is green because
// it looked at nothing. `--expect-contracts N` makes that loud. CI passes it.
const EXPECT = val("--expect-contracts", null);
if (EXPECT !== null && Number(EXPECT) !== results.length) {
  console.error(`INSTRUMENT SAW ${results.length} CONTRACTS, EXPECTED ${EXPECT}. `
    + `Either a source was added/removed (update the number) or an artifact lost its `
    + `AST (run \`forge build --ast --force\`). Refusing to report either way.`);
  console.error(`  saw: ${results.map((r) => r.contract).join(", ")}`);
  process.exit(2);
}

results.sort((a, b) => a.contract.localeCompare(b.contract));
const allViolations = results.flatMap((r) => r.violations);

// THE UNEXAMINED POPULATION, COUNTED. `TOTAL VIOLATIONS: 0` is not the whole
// answer while a fifth of the paths were never compared against anything. See
// the header note: this is disclosed and pinned, not failed on per-row.
const allSites = results.flatMap((r) => r.sites.map((s) => ({...s, contract: r.contract})));
const untested = allSites.filter((s) => s.verdict.startsWith("UNTESTED"));
const tally = new Map();
for (const s of allSites) {
  const k = s.verdict.replace(/\s+$/, "");
  tally.set(k, (tally.get(k) ?? 0) + 1);
}

if (JSON_OUT) {
  console.log(JSON.stringify({
    results,
    violations: allViolations.length,
    paths: allSites.length,
    untested: untested.length,
    untestedPaths: untested.map((s) => `${s.contract}.${s.fn}`),
  }, null, 2));
} else {
  console.log("\nORDERING AND RESTORATION CENSUS");
  console.log(`  artifact root : ${OUT_DIR}`);
  console.log(`  source prefix : ${SRC_PREFIX}`);
  console.log(`  contracts     : ${results.length}   (DISCOVERED, not listed)\n`);
  for (const r of results) {
    const interesting = r.sites.filter((s) => VERBOSE || s.rule === 2 || s.verdict.startsWith("DEFECT")
      || s.verdict.startsWith("UNBRANCHED") || r.violations.length > 0 || s.rule === 1);
    if (interesting.length === 0) continue;
    console.log(`  ${r.contract}   (${r.source})`);
    if (r.markers.length) console.log(`    markers discovered: ${r.markers.join(", ")}`);
    for (const s of interesting) {
      const tag = s.verdict.startsWith("DEFECT") ? "DEFECT " : s.verdict.startsWith("UNBRANCHED") ? "note   " : "ok     ";
      if (s.rule === 2) console.log(`    ${tag} R2  ${s.fn.padEnd(22)} ${s.verdict}`);
      else {
        console.log(`    ${tag} R1  ${s.fn.padEnd(22)} ${s.sendKind.padEnd(18)}${VERBOSE ? "@" + s.sendAt + " " : ""}${s.verdict}`);
        if (VERBOSE && s.writtenBefore) {
          console.log(`             before : ${s.writtenBefore.join(", ") || "(none)"}`);
          console.log(`             restored: ${s.restoredOnFailure.join(", ") || "(none)"}`);
        }
      }
    }
    console.log("");
  }
  console.log("  VERDICT TALLY over every path the census reached");
  for (const [k, n] of [...tally.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(4)}  ${k}`);
  }
  console.log(`    ${String(allSites.length).padStart(4)}  paths total`);
  console.log("");
  console.log(`  UNTESTED: ${untested.length} of ${allSites.length} paths were NOT compared against a failure`);
  console.log("  path - the census has no branch to read there, so these are a DISCLOSED LIMIT");
  console.log("  of the instrument and NOT a statement that the code is correct:");
  for (const s of untested) console.log(`    ${s.contract}.${s.fn}  (${s.sendKind})`);
  console.log("");
  console.log(`  TOTAL VIOLATIONS: ${allViolations.length}`);
  for (const v of allViolations) console.log(`    ${v.contract}.${v.fn}  [RULE ${v.rule}]  ${v.verdict}`);
  console.log("");
}

// A NEW unexamined path is the thing that must be loud. `--expect-untested`
// pins the count in both directions: one more and the census refuses; one
// fewer and it refuses too, so that widening its reach cannot land without the
// number - and the sentence beside it - being re-stated.
const EXPECT_UNTESTED = val("--expect-untested", null);
if (EXPECT_UNTESTED !== null && Number(EXPECT_UNTESTED) !== untested.length) {
  console.error(`INSTRUMENT REACHED ${allSites.length} PATHS AND COULD NOT EXAMINE `
    + `${untested.length} OF THEM, EXPECTED ${EXPECT_UNTESTED}. `
    + `${untested.length > Number(EXPECT_UNTESTED)
        ? "A path that used to be examined is not any more, or a new unexamined path was added - look at it before updating the number."
        : "The census can now see more than it could; update the number and the sentence that quotes it."}`);
  console.error(`  untested: ${untested.map((s) => `${s.contract}.${s.fn}`).join(", ")}`);
  process.exit(2);
}

process.exit(allViolations.length === 0 ? 0 : 1);
