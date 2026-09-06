// P-4 PATH CENSUS, FROM THE COMPILED AST — not from the source text.
//
// The sibling's instrument (test_fix_docstring_everyValueBearingCallSiteAlsoClears)
// asks WHICH FUNCTIONS clear and which pay, and asserts the two sets are equal.
// That question is answered at FUNCTION granularity. This one asks the two
// questions function granularity cannot reach:
//
//   (1) for each clear, is it ORDERED BEFORE or AFTER the outbound value call in
//       the same function?
//   (2) if before, does the function REVERT when the value call fails, or does it
//       continue (park)? A clear before a non-reverting send is a clear on a path
//       where NO VALUE MOVED.
//
// A clear that is before the send AND on a non-reverting path is the defect.
//
// Usage: node tools/audit-v4-token/marker-path-census.mjs <ArtifactPath> <clearFn> <sendFn>
import fs from "node:fs";

const [artifactPath, clearFn, sendFn] = process.argv.slice(2);
if (!artifactPath || !clearFn || !sendFn) {
  console.error("usage: marker-path-census.mjs <artifact.json> <clearFnName> <sendFnName>");
  process.exit(2);
}

const art = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
if (!art.ast) { console.error("artifact carries no AST; run `forge build --ast`"); process.exit(2); }

const contractNode = art.ast.nodes.find((n) => n.nodeType === "ContractDefinition" && n.contractKind === "contract");
if (!contractNode) { console.error("no ContractDefinition in AST"); process.exit(2); }

function walk(node, visit, parent = null) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const c of node) walk(c, visit, parent); return; }
  if (node.nodeType) visit(node, parent);
  for (const k of Object.keys(node)) {
    if (k === "nodeType" || k === "src") continue;
    walk(node[k], visit, node.nodeType ? node : parent);
  }
}

// Byte offset from a solc `src` string "start:len:file".
const off = (n) => parseInt(String(n.src).split(":")[0], 10);

const fns = contractNode.nodes.filter((n) => n.nodeType === "FunctionDefinition");
const rows = [];

for (const fn of fns) {
  const name = fn.kind === "receive" ? "receive" : fn.kind === "constructor" ? "constructor" : fn.name;
  const clears = [];
  const sends = [];
  const reverts = [];

  walk(fn.body, (n) => {
    if (n.nodeType === "FunctionCall" && n.expression) {
      const callee = n.expression.name || n.expression.memberName;
      if (callee === clearFn) clears.push(off(n));
      if (callee === sendFn) sends.push(off(n));
      // A LOW-LEVEL native send: `to.call{value: v}("")`. In the AST this is a
      // FunctionCall whose expression is FunctionCallOptions over a MemberAccess
      // named `call`, with `value` among its option names. Included so this
      // instrument runs unchanged on the sibling, whose payout has that shape and
      // no named send helper - which is the positive control.
      if (sendFn === "@lowlevel" && n.expression.nodeType === "FunctionCallOptions") {
        const inner = n.expression.expression;
        if (inner && inner.memberName === "call" && (n.expression.names || []).includes("value")) {
          sends.push(off(n));
        }
      }
    }
    // A revert reachable in this function: `revert X()` or `require`.
    if (n.nodeType === "RevertStatement") reverts.push(off(n));
  });

  if (clears.length === 0 && sends.length === 0) continue;

  // Does the function revert when the send fails? Detect the shape
  // `if (!send(...)) revert ...` / `if (send(...)) {...}` by asking whether a
  // RevertStatement sits within 200 bytes AFTER a send offset.
  const revertsOnSendFailure = sends.some((s) => reverts.some((r) => r > s && r - s < 200));

  for (const c of clears) {
    const laterSend = sends.find((s) => s > c);
    const earlierSend = sends.filter((s) => s < c).pop();
    let verdict;
    if (earlierSend !== undefined && laterSend === undefined) {
      verdict = "SAFE (clear AFTER the send)";
    } else if (laterSend !== undefined && revertsOnSendFailure) {
      verdict = "SAFE (clear BEFORE the send, but the send failing reverts and rolls it back)";
    } else if (laterSend !== undefined) {
      verdict = "🔴 DEFECT (clear BEFORE a send that does NOT revert on failure)";
    } else {
      verdict = "?? (a clear with no send in the same function)";
    }
    rows.push({ fn: name, clearAt: c, sendAt: laterSend ?? earlierSend ?? null, revertsOnSendFailure, verdict });
  }
  // A paying function that never clears at all.
  if (sends.length > 0 && clears.length === 0) {
    rows.push({ fn: name, clearAt: null, sendAt: sends[0], revertsOnSendFailure, verdict: "🔴 PAYS AND NEVER CLEARS" });
  }
}

console.log(`\n${artifactPath}  —  clear=${clearFn}()  send=${sendFn}()\n`);
console.log("  fn".padEnd(24) + "clear@".padEnd(9) + "send@".padEnd(9) + "reverts?".padEnd(10) + "verdict");
console.log("  " + "-".repeat(104));
for (const r of rows) {
  console.log(
    "  " + r.fn.padEnd(22) +
    String(r.clearAt ?? "-").padEnd(9) +
    String(r.sendAt ?? "-").padEnd(9) +
    String(r.revertsOnSendFailure).padEnd(10) +
    r.verdict
  );
}
const bad = rows.filter((r) => r.verdict.startsWith("🔴"));
console.log(`\n  ${rows.length} clear/pay sites, ${bad.length} DEFECTIVE\n`);
process.exit(bad.length === 0 ? 0 : 1);
