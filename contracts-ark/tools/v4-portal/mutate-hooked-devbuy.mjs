#!/usr/bin/env node
// The dev buy's guards, re-aimed at the HOOKED line.
//
// WHY THIS FILE EXISTS SEPARATELY FROM mutate.mjs. M25 to M29 there are written
// against `src/ArgusV4Portal.sol` and name tests that all instantiate
// `ArgusV4PortalHarness`. Lever B moved the hooked line's copy of the same code
// into `src/libraries/ArgusV4DevBuy.sol`, and the frozen line kept its own
// inline copy, so the two are now genuinely separate bodies with separate
// tests. Mutating one says nothing about the other. The anchors are verbatim
// the ones in mutate.mjs; only the file changed.
//
// 🔴 THE POINT IS ATTRIBUTION, NOT A GREEN TICK. A guard that moved into a
// delegatecall and stopped being reachable looks exactly like a guard that
// works, so each mutant names the SUITE that must go red and the run reports
// WHICH TEST killed it. Before `ArgusV4HookedDevBuy.t.sol` and
// `ArgusV4HookedDevBuyVenue.t.sol` existed, every one of these survived a full
// 631-test fork run.
//
// A mutant that stays GREEN is reported as a finding, never quietly patched.
// A mutant that does not COMPILE is NOT_APPLIED and is worth no more than an
// untested guard.
//
// 🔴 LINE ENDINGS ARE LOAD-BEARING HERE. Anchors are matched as literal
// strings, so a CRLF source silently fails every multi-line anchor. That is not
// hypothetical: `ArgusV4DevBuy.sol` was written CRLF and M25, the only
// multi-line anchor of the three, was the only one reported NOT_APPLIED.
//
// Usage:  node tools/v4-portal/mutate-hooked-devbuy.mjs [--only <id>]
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, copyFileSync, unlinkSync} from 'node:fs';

const LIB = 'src/libraries/ArgusV4DevBuy.sol';
const HOOK = 'src/ArgusV4TaxHook.sol';

const MUTANTS = [
  {
    id: 'M25h-devbuy-spend-reconciliation',
    src: LIB,
    why: 'CHECK 1. The equality between what the venue SAID it spent and what actually left the Portal is deleted, so the refunded and emitted figure becomes the venue self-report the natspec says it is not.',
    from: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) != nativeBefore) {
            revert QuoteConsumed();
        }`,
    to: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) == type(uint256).max) {
            revert QuoteConsumed();
        }`,
    tests: 'HookedDevBuyMidSwapFeedTest',
  },
  {
    id: 'M26h-devbuy-offer-bound',
    src: LIB,
    why: 'CHECK 2. Without it a venue can spend past the offer into whatever the Portal happens to be holding, which belongs to nobody.',
    from: `        if (reportedSpend6 > offered6) revert QuoteConsumed();`,
    to: `        if (reportedSpend6 > type(uint256).max) revert QuoteConsumed();`,
    tests: 'HookedDevBuyOverspendTest',
  },
  {
    id: 'M27h-devbuy-sign-check',
    src: LIB,
    why: 'The delta is no longer required to describe a purchase - a quote credit or a token debt is accepted and then settled as if it were the other sign.',
    from: `        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();`,
    to: `        if (quoteDelta > 0 && tokenDelta < 0) revert NotSingleSided();`,
    tests: 'HookedDevBuySignTest',
    note: 'AND rather than a deletion, so each leg has to be checked on its own. A deletion is killed by either test; this one only by both.',
  },
  {
    id: 'M28h-devbuy-supply-cap',
    src: LIB,
    why: 'The ceiling on measured tokens out stops binding, so a creator can take the whole supply at the opening tick before the pool is visible to anyone.',
    from: `        if (tokensOut > (supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();`,
    to: `        if (tokensOut > type(uint256).max) revert DevBuyExceedsCap();`,
    tests: 'HookedDevBuyCapTest',
  },
  {
    id: 'M29h-devbuy-refund-failure-ignored',
    src: LIB,
    why: 'A refund that could not be delivered is swallowed, and the unspent quote stays in a Portal with no function to move it.',
    from: `            if (!ok) revert RefundFailed();`,
    to: `            ok;`,
    tests: 'HookedDevBuyRefundTest',
    note: 'SURVIVED on the first pass and the gap is now closed. Killing it needs a creator that refuses its refund AND a venue that leaves change to refund: at the default quote scale the venue charges exactly the offer, so the refund branch was never entered at all. HookedDevBuyRefundTest sets the scale to half and supplies both doubles.',
  },
  {
    id: 'M30h-snipe-exemption-inverted',
    src: HOOK,
    why: 'THE ONE THAT MATTERS MOST, AND IT IS IN THE HOOK RATHER THAN THE LIBRARY. Inverting the test makes the OPENING BUY pay the 9900 bps opening tax and exempts everyone else. Nothing reverts and the launch still succeeds; the creator simply receives a hundredth of what they paid for. This is also the mutant that proves the delegatecall keeps address(this) as the Portal, because the exemption is decided on afterSwap.sender.',
    from: `        if (sender != portal && sender != splitter) {`,
    to: `        if (sender == portal) {`,
    tests: 'HookedDevBuySnipeExemptionTest',
    note: 'RE-ANCHORED when the splitter joined the exemption. The old anchor read `if (sender != portal) {`, stopped matching, and prove-mutant-anchors.mjs called it ROT: the mutant was not being applied at all, so it could not have failed anything. The replacement deliberately drops the splitter clause too, which keeps this the mutant that inverts the WHOLE exemption rather than one that half-edits it.',
  },
];

const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null;

// Run ONLY the suite this mutant names, so a verdict attributes the kill to a
// specific test rather than to "something, somewhere, went red".
function run(matchContract) {
  try {
    execFileSync('forge', ['test', '--match-contract', matchContract, '-j', '1'],
                 {stdio: 'pipe', encoding: 'utf8'});
  } catch (e) {
    const out = (e.stdout || '') + (e.stderr || '');
    if (/Compiler run failed|Compilation failed/.test(out)) return 'NOT_APPLIED';
    const names = [...out.matchAll(/\[FAIL[^\]]*\]\s*(\S+?)\(/g)].map(m => m[1]);
    return names.length
      ? `KILLED by ${names[0]}${names.length > 1 ? ` +${names.length - 1} more` : ''}`
      : 'KILLED';
  }
  return 'SURVIVED';
}

for (const m of MUTANTS) {
  if (only && m.id !== only) continue;
  const bak = m.src + '.mutbak';
  copyFileSync(m.src, bak);
  const orig = readFileSync(m.src, 'utf8');
  if (!orig.includes(m.from)) {
    console.log(`${m.id.padEnd(38)} NOT_APPLIED (anchor did not match ${m.src})`);
    unlinkSync(bak);
    continue;
  }
  writeFileSync(m.src, orig.replace(m.from, m.to));
  let verdict;
  try { verdict = run(m.tests); } finally { copyFileSync(bak, m.src); unlinkSync(bak); }
  console.log(`${m.id.padEnd(38)} ${verdict}`);
}
