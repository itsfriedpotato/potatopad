#!/usr/bin/env node
// M25, M26 and M27 re-aimed at the HOOKED line's copy of the dev buy.
//
// The anchors are verbatim the ones in mutate.mjs. Only the FILE changed: lever
// B moved the hooked Portal's `_devBuy` and `unlockCallback` body into
// `src/libraries/ArgusV4DevBuy.sol`, so the guards now live there. Each anchor
// was confirmed to match the library copy exactly before this script was
// written, so a NOT_APPLIED here is a real failure to mutate, not a rename.
//
// WHAT COUNTS AS A KILL IS DIFFERENT FROM mutate.mjs, AND DELIBERATELY WIDER.
// The tests mutate.mjs names for these three (ArgusV4DevBuyMidSwapFeedTest,
// ArgusV4DevBuyOverspendTest, ArgusV4DevBuySignTest) all drive
// `ArgusV4PortalHarness`, which is the FROZEN line and keeps its own inline copy
// of the dev buy. Mutating the library cannot reach them. So this runs the WHOLE
// suite, fork and non-fork, and a mutant is killed if ANY test anywhere goes
// red. That is the most generous possible reading, which is the right one when
// the question being asked is whether a guard is covered at all.
//
// The same three are then run against `src/ArgusV4Portal.sol` as a CONTROL. If
// the frozen copies die and the library copies live, the difference is coverage
// rather than anything lever B did.
//
// Usage:  node tools/v4-portal/mutate-hooked-devbuy.mjs
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, copyFileSync, unlinkSync} from 'node:fs';

const LIB = 'src/libraries/ArgusV4DevBuy.sol';
const FROZEN = 'src/ArgusV4Portal.sol';

const MUTANTS = [
  {
    id: 'M25-devbuy-spend-reconciliation-removed',
    why: 'CHECK 1. The equality between what the venue SAID it spent and what actually left is deleted.',
    from: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) != nativeBefore) {
            revert QuoteConsumed();
        }`,
    to: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) == type(uint256).max) {
            revert QuoteConsumed();
        }`,
  },
  {
    id: 'M26-devbuy-offer-bound-removed',
    why: 'CHECK 2. A venue may spend past the offer into whatever the Portal happens to hold.',
    from: `        if (reportedSpend6 > offered6) revert QuoteConsumed();`,
    to: `        if (reportedSpend6 > type(uint256).max) revert QuoteConsumed();`,
  },
  {
    id: 'M27-devbuy-sign-check-removed',
    why: 'The delta no longer has to describe a purchase. AND rather than a deletion, so each leg is checked on its own.',
    from: `        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();`,
    to: `        if (quoteDelta > 0 && tokenDelta < 0) revert NotSingleSided();`,
  },
];

function suite() {
  // Both halves, because a library mutant has no named test to aim at.
  for (const args of [['test', '--match-path', 'test/fork/*', '-j', '1'],
                      ['test', '--no-match-path', 'test/fork/*', '-j', '1']]) {
    try {
      execFileSync('forge', args, {stdio: 'pipe', encoding: 'utf8'});
    } catch (e) {
      const out = (e.stdout || '') + (e.stderr || '');
      if (/Compiler run failed|Compilation failed/.test(out)) return 'NOT_APPLIED';
      const m = out.match(/\[FAIL[^\]]*\]\s*(\S+)/);
      return `KILLED by ${m ? m[1] : 'a test'}`;
    }
  }
  return 'SURVIVED';
}

for (const [label, src] of [['LIBRARY (hooked line, lever B)', LIB], ['CONTROL: frozen ArgusV4Portal', FROZEN]]) {
  console.log(`\n===== ${label} : ${src} =====`);
  const bak = src + '.mutbak';
  for (const m of MUTANTS) {
    copyFileSync(src, bak);
    const orig = readFileSync(src, 'utf8');
    if (!orig.includes(m.from)) {
      console.log(`${m.id.padEnd(45)} NOT_APPLIED (anchor did not match)`);
      unlinkSync(bak);
      continue;
    }
    writeFileSync(src, orig.replace(m.from, m.to));
    let verdict;
    try { verdict = suite(); } finally { copyFileSync(bak, src); unlinkSync(bak); }
    console.log(`${m.id.padEnd(45)} ${verdict}`);
  }
}
