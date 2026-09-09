#!/usr/bin/env node
// ARE THE THREE REBUILT TESTS STILL PROBES?
//
// Z5, A3 and H1 each used the CREATOR'S PAYOUT as their liveness signal. Under
// claim-only that payout is zero on every path, so all three went red - and the
// cheap repair, pointing the same subtraction at `claimableQuote6`, would have
// turned them green again while measuring nothing. A test that has stopped
// probing prints exactly the same word as one that passes.
//
// So each one was rebuilt on a signal that does not run through the creator's
// bucket, and each is proven here the only way that means anything: by breaking
// THE PROPERTY IT IS NAMED FOR in `src/` and requiring the test to go red.
//
// 🔴 EVERY CASE ALSO ASSERTS THE MUTATION APPLIED. A rotted anchor is a mutant
// that never ran, and a mutant that never runs produces a green that reads
// exactly like a survived one - which is the failure this repo already has a
// `make anchors` target for.
//
// Transient. Mutates src/ and restores it by BYTE COPY, verified with a
// comparison of the bytes - never `git checkout`, which would also silently
// revert unrelated edits in the tree. Do not run anything else against this
// working tree while it is running.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';

const CASES = [
  {
    id: 'Z5',
    property: 'one hostile destination cannot jam the other buckets',
    signal: 'the BURN (an ERC-20 transfer made downstream of the failed push)',
    file: 'src/ArgusV4HookedSplitter.sol',
    from: `        } else {
            claimableQuote6[to] += amountUsdc6;
            accountedQuote6 += amountUsdc6;
            emit PayFailed(to, quote, amountUsdc6);
        }`,
    to: `        } else {
            revert TransferFailed();
        }`,
    why: 'the quote push REVERTS instead of parking, so one hostile recipient takes the whole crank down',
    test: 'test_Z5_oneHostileDestinationDoesNotJamTheOthers',
  },
  {
    // 🔴 THE CASE THAT SHOWS THE REBUILD WAS NECESSARY RATHER THAN MERELY
    // DIFFERENT. Z5's cheap repair would have been
    // `assertGt(sp.claimableQuote6(creator), 0)`. This mutation deletes the BURN
    // and touches nothing else: `_accrueQuote` is unconditional and runs BEFORE
    // it, so the creator's accrual is bit-for-bit unchanged and that repair
    // stays GREEN over a crank that has stopped paying a whole bucket. The burn
    // signal sees it. That is the difference between updating an expectation
    // and keeping a probe.
    id: 'Z5b',
    property: 'the same, against a mutation the creator-side repair cannot see',
    signal: 'the BURN - and `claimableQuote6[creator]` is provably untouched here',
    file: 'src/ArgusV4HookedSplitter.sol',
    from: `        if (forNamed != 0) {
            if (_transfer(token, ArgusConstants.DEAD, forNamed)) {`,
    to: `        if (false) {
            if (_transfer(token, ArgusConstants.DEAD, forNamed)) {`,
    why: 'the burn is deleted outright, downstream of an untouched creator accrual',
    test: 'test_Z5_oneHostileDestinationDoesNotJamTheOthers',
  },
  {
    id: 'A3',
    property: "the splitter's netting swap is tax-neutral inside the opening window",
    signal: "the netting swap's own realised output (`Netted.amountOut`)",
    file: 'src/ArgusV4TaxHook.sol',
    from: 'if (sender != portal && sender != splitter) {',
    to: 'if (sender != portal && sender != address(0)) {',
    why: "the splitter's own exemption is deleted, so its netting swap is charged 99% inside the window (this is the repo's own MW3)",
    test: 'test_A3_theCrankIsTaxNeutralInsideTheWindow',
  },
  {
    id: 'H1',
    property: 'within one pot, two claimants split by their weight ratio and nothing else',
    signal: 'the DIVIDEND delta (a real transfer to the tracker) as the liveness control',
    file: 'src/ArgusV4HookedSplitter.sol',
    from: '        named = (pot * wNamed) / wTotal;',
    to: '        named = (pot * wNamed) / ArgusConstants.BPS;',
    why: "the named bucket is divided by the WHOLE allocation instead of by the pot's own claimants - the exact degeneracy H1 is named for",
    test: 'test_H1_V4sAllocationIsDegenerateAndTheRealOneHolds',
  },
];

function run(test) {
  try {
    const out = execFileSync(
      'forge',
      ['test', '-j', '4', '--match-test', `^${test}\\(\\)$`],
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env, maxBuffer: 1 << 28}
    );
    return {red: false, out};
  } catch (e) {
    return {red: true, out: `${e.stdout || ''}${e.stderr || ''}`};
  }
}

let failures = 0;
for (const c of CASES) {
  const original = readFileSync(c.file);
  const src = original.toString('utf8');
  const n = src.split(c.from).length - 1;
  console.log(`\n=== ${c.id}  ${c.test}`);
  console.log(`    property : ${c.property}`);
  console.log(`    signal   : ${c.signal}`);
  console.log(`    mutation : ${c.why}`);

  if (n !== 1) {
    console.log(`*** ANCHOR ROT: occurs ${n} times in ${c.file}, expected exactly 1. NOT RUN.`);
    failures++;
    continue;
  }

  writeFileSync(c.file, src.replace(c.from, c.to));
  let verdict;
  try {
    const r = run(c.test);
    // 🔴 THE INSTRUMENT'S OWN POSITIVE CONTROL, AND IT CAUGHT ME FIRST. The
    // first version of this file matched on `^name$`; forge matches the full
    // SIGNATURE, so the trailing `()` made every pattern miss and forge printed
    // "No tests found in project!" and exited 0. Every case would have been
    // scored as a survived mutant against a test that never ran. A zero-test run
    // is now a named failure rather than a verdict.
    if (/No tests found/.test(r.out)) {
      verdict = `*** MATCHED NO TEST - the pattern is wrong, nothing was measured`;
      failures++;
    } else if (!/Suite result|Ran \d+ test/.test(r.out)) {
      verdict = `*** DID NOT RUN (compile error?) - a mutant that cannot build proves nothing`;
      failures++;
    } else if (r.red) {
      const line = (r.out.match(/^\[FAIL[^\]]*\][^\n]*/m) || ['(revert)'])[0];
      verdict = `    RED as required   ${line.slice(0, 150)}`;
    } else {
      verdict = `*** SURVIVED - the rebuilt test cannot see its own property being broken`;
      failures++;
    }
  } finally {
    writeFileSync(c.file, original);
    const back = readFileSync(c.file);
    if (!back.equals(original)) {
      console.log(`*** RESTORE FAILED for ${c.file}`);
      process.exit(3);
    }
  }
  console.log(verdict);
  console.log(`    restored  : ${c.file} byte-identical`);
}

console.log(`\n${CASES.length - failures} of ${CASES.length} rebuilt tests went red against the mutation they must catch.`);
process.exit(failures ? 1 : 0);
