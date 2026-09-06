// THE SIBLING'S CENSUS, PORTED, IN TWO FORMS.
//
// `test_fix_docstring_everyValueBearingCallSiteAlsoClears` (arc-chain,
// ArgusStrandedSinceFix.t.sol) is the instrument built to close the FIFTH
// `strandedSince` instance. It is `vm.readFile("src/ArgusDividendTracker.sol")`,
// hardcoded. Two questions, and this answers both:
//
//   VERBATIM  - point its exact algorithm at the new tracker. It produces a
//               STRUCTURAL false alarm, because the v4 tracker routed its one
//               value call into a helper.
//   REPAIRED  - repair it the only natural way (count a CALL to `_transfer` as a
//               value site) and re-run both directions. It goes GREEN, with the
//               ordering defect sitting in the file.
//
// This runs in Node rather than in Solidity because the subject branch's
// `foundry.toml` is `fs_permissions = [{access="read", path="./out"}]` - reading
// `src/` from a test is REFUSED. `arc-chain` widened it to include `./src` as
// part of the very merge that shipped the census, so the census could not
// execute on this branch even if it were pointed here.
import fs from "node:fs";

const SUBJECT = process.argv[2] || "src/ArgusV4RewardTracker.sol";
const lines = fs.readFileSync(SUBJECT, "utf8").split("\n");

const isComment = (l) => /^\s*(\/\/|\/\*|\*)/.test(l);
const fnName = (l) => {
  const i = l.indexOf("function ") + 9;
  const j = l.indexOf("(", i);
  return l.slice(i, j).trim();
};
// The sibling's `_hasOpcodeToken`: present, and not preceded by an identifier
// character or a dot. That boundary separates the Yul `call(` from `staticcall(`
// and from `someContract.call(`.
const opcodeToken = (l, op) => {
  for (let i = 0; i + op.length <= l.length; i++) {
    if (l.slice(i, i + op.length) !== op) continue;
    if (i === 0) return true;
    if (!/[A-Za-z0-9_$.]/.test(l[i - 1])) return true;
  }
  return false;
};

function census(valueSiteFn) {
  const valueFns = [], clearFns = [];
  let sites = 0, current = "<file scope>";
  for (const raw of lines) {
    if (isComment(raw)) continue;
    if (raw.includes("function ")) current = fnName(raw);
    if (valueSiteFn(raw)) {
      sites++;
      if (!valueFns.includes(current)) valueFns.push(current);
    }
    if (raw.includes("_clearStranded(") && !raw.includes("function _clearStranded")) {
      if (!clearFns.includes(current)) clearFns.push(current);
    }
  }
  return {valueFns, clearFns, sites};
}

function report(label, r) {
  const fwd = r.valueFns.filter((f) => !r.clearFns.includes(f));
  const rev = r.clearFns.filter((f) => !r.valueFns.includes(f));
  console.log(`\n=== ${label} ===`);
  console.log(`  value-call functions : [${r.valueFns.join(", ")}]  (${r.sites} sites)`);
  console.log(`  clearing functions   : [${r.clearFns.join(", ")}]`);
  console.log(`  FORWARD violations (pays, never clears) : ${fwd.length ? fwd.join(", ") : "none"}`);
  console.log(`  REVERSE violations (clears, never pays) : ${rev.length ? rev.join(", ") : "none"}`);
  const green = fwd.length === 0 && rev.length === 0;
  console.log(`  VERDICT: ${green ? "GREEN - both directions pass, all counts equal" : "RED"}`);
  return green;
}

// VERBATIM: the sibling's own tokenisation.
const verbatim = census(
  (l) => (l.includes(".call{") && l.includes("value:")) || opcodeToken(l, "call(") || opcodeToken(l, "callcode(")
);
report("VERBATIM PORT of the sibling's census", verbatim);

// REPAIRED: this file's single outbound value call is `_transfer`.
const repaired = census((l) => l.includes("_transfer(") && !l.includes("function _transfer"));
const green = report("REPAIRED for this file's shape", repaired);

console.log(
  green
    ? "\n  🔴 The repaired census PASSES on code carrying the ordering defect that\n" +
      "     test_A1_aFailedPayoutErasesTheStrandedMarker reproduces. The instrument\n" +
      "     asks WHICH FUNCTIONS clear; the defect is WHERE IN A FUNCTION, and on\n" +
      "     WHICH BRANCH, the clear sits. It is blind to this class by construction.\n"
    : "\n  The repaired census fails - re-read, this changes the finding.\n"
);
