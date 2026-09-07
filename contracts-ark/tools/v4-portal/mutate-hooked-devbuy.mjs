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
// The PORTAL itself. It joined this manifest when the callback guard on it was
// measured to have no mutant at all - see the three M31h-M33h entries below.
const PORTAL = 'src/ArgusV4HookedPortal.sol';

const MUTANTS = [
  {
    id: 'M31h-hooked-callback-sender-check',
    src: PORTAL,
    why: 'THE HALF THAT HAD NO MUTANT AND NO TEST. `unlockCallback` stops caring WHO called it and trusts the guard flag alone, so anything the Portal hands control to while a launch is in flight - the token `safeTransfer` to the creator, the native refund `call` to the creator - can drive the callback as the address `ArgusV4TaxHook.afterSwap` EXEMPTS from a 9,900 bps opening tax.',
    from: `        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {`,
    to: `        if (!_reentrancyGuardEntered()) {`,
    tests: 'HookedPortalCallbackGuard|HookedPortalPoolManagerReach',
    note: 'MEASURED SURVIVING, 2026-09-07, BEFORE `test/unit/HookedPortalUnlockSurface.t.sol` EXISTED: all 579 unit tests AND all 885 fork tests stayed green with this half deleted. The sibling on the FROZEN Portal (M30 in mutate.mjs) has been killed since it was written, by `ArgusV4DevBuyCallbackGuardTest`, which drives a stranger in mid-unlock through a hostile venue. The hooked line had no counterpart: both of its callback tests call in with NEITHER condition holding, which is a cell both halves refuse.',
  },
  {
    id: 'M32h-hooked-callback-reentrancy-flag',
    src: PORTAL,
    why: 'The other half. The callback stops caring WHETHER a launch is in flight and trusts the sender alone, so a PoolManager that unlocked for some other reason - or any future path that reaches this contract as the PoolManager - drives a swap as the exempt address.',
    from: `        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {`,
    to: `        if (msg.sender != address(poolManager)) {`,
    tests: 'HookedPortalCallbackGuard|HookedPortalPoolManagerReach',
    note: 'SEPARATE FROM M31h ON PURPOSE, AND THE FIRST DRAFT OF THIS MANIFEST HAD ONLY ONE. A single mutant that deletes the whole condition is killed by either half, so it proves neither: the surviving half rots behind the other one. `mutate.mjs` says so in M32\'s note and then does not do it, because on the frozen Portal the complementary case was argued to be covered elsewhere. Measured here rather than argued: before this suite existed, this half was killed by exactly ONE test in the tree, `test_D2_control_evenThePoolManagerIsRefusedOutsideALaunch`, which is a FORK test that `make verify` does not run - and it fails there on `ManagerLocked()` (0x54e3ca0d), which is Arc\'s PoolManager refusing a swap outside a lock rather than this Portal refusing a caller. The kill was borrowed from the venue.',
  },
  {
    id: 'M33h-hooked-portal-second-unlock-entry-point',
    src: PORTAL,
    why: 'NOT A DELETED GUARD - AN ADDED DOOR, which is the shape the guard cannot defend against. A second `nonReentrant` entry point sets the flag `unlockCallback` reads, so a permissionless caller reaches `poolManager.unlock` and the callback then admits the PoolManager legitimately. Both halves of the guard hold throughout; the conjunction that makes them safe is what breaks.',
    from: `    function unlockCallback(bytes calldata data) external returns (bytes memory) {`,
    to: `    function sweepDust(address t) external nonReentrant returns (bytes memory) {
        return poolManager.unlock(abi.encode(t, address(0), uint256(1)));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {`,
    tests: 'HookedPortalSurfacePin|HookedPortalPoolManagerReach',
    note: 'THE ANCHOR IS THE FUNCTION DECLARATION AND THE MUTATION PREPENDS, so this is an insertion rather than a substitution. It is here because the three conditions that make the callback safe today - the tax floor, the two-condition guard, and there being no third-party route to `unlock` - are a CONJUNCTION that no test asserted. This mutant falsifies the third conjunct while leaving the other two intact, which no deletion mutant can do.',
  },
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
    if (/Compiler run failed|Compilation failed/.test(out)) return {v: 'NOT_APPLIED', names: [], out};
    const names = [...out.matchAll(/\[FAIL[^\]]*\]\s*(\S+?)\(/g)].map(m => m[1]);
    return {
      v: names.length
        ? `KILLED by ${names[0]}${names.length > 1 ? ` +${names.length - 1} more` : ''}`
        : 'KILLED',
      names,
      out,
    };
  }
  return {v: 'SURVIVED', names: [], out: ''};
}

// ---------------------------------------------------------------------------
// A PRE-CONTROL PER MUTANT, AND WHY THIS HARNESS DID NOT HAVE ONE.
// ---------------------------------------------------------------------------
// 🔴 THIS PROGRAM USED TO TREAT ANY `[FAIL]` AS A KILL. No pre-control, no
// `mustSay`, no `mustPass`, and no exit code. That is not a small omission: a
// mutant is only evidence if the suite was GREEN before it was applied, and
// nothing here established that.
//
// Measured rather than imagined, on 2026-09-07. `AnsweringPoolManager.swap`, the
// double these suites drive, was made to revert unconditionally - a merely
// broken double, committed to `test/unit/`, which this harness does not treat as
// mutable and therefore never restores or checks. `M31h` then reported
// `KILLED by test_HP5... +5 more`, an unqualified pass. On the UNMUTATED tree
// the same double made `test_HP7_control_thePoolManagerINWindowIsNOTRefused` and
// `test_HP10_control_theSameProbeSEESTheInWindowSwap` report CONTROL FAILED.
//
// So the suite HAS the controls that detect a broken double and the harness
// never read them. The pre-control below is what reads them: if the named suite
// is red before the mutation, this is not a measurement and it says so instead
// of scoring one.
//
// `mustSay` is the second half. A mutant that dies because a payload stopped
// decoding is red for a reason that has nothing to do with the guard, and only
// naming the expected killer separates the two.
let failures = 0;
let unmeasured = 0;

for (const m of MUTANTS) {
  if (only && m.id !== only) continue;
  const bak = m.src + '.mutbak';
  copyFileSync(m.src, bak);
  const orig = readFileSync(m.src, 'utf8');
  if (!orig.includes(m.from)) {
    console.log(`${m.id.padEnd(38)} NOT_APPLIED (anchor did not match ${m.src}) *** NOT MEASURED ***`);
    unlinkSync(bak);
    unmeasured++;
    continue;
  }

  // BEFORE the mutation, on the tree as committed.
  const pre = run(m.tests);
  if (pre.v !== 'SURVIVED') {
    console.log(
      `${m.id.padEnd(38)} *** PRE-CONTROL RED: ${m.tests} does not pass unmutated ` +
      `(${pre.names.slice(0, 3).join(', ') || pre.v}). NOT A MEASUREMENT ***`,
    );
    unlinkSync(bak);
    unmeasured++;
    continue;
  }

  writeFileSync(m.src, orig.replace(m.from, m.to));
  let post;
  try { post = run(m.tests); } finally { copyFileSync(bak, m.src); unlinkSync(bak); }

  let verdict = post.v;
  if (post.v === 'SURVIVED' && !m.expectSurvive) {
    failures++;
  } else if (m.mustSay && post.names.length) {
    const said = m.mustSay.every((want) => post.names.some((n) => n.includes(want)));
    if (!said) {
      verdict += `  *** RED FOR THE WRONG REASON: expected ${m.mustSay.join(', ')} ***`;
      failures++;
    }
  }
  console.log(`${m.id.padEnd(38)} ${verdict}`);
}

if (unmeasured) {
  console.error(`
*** ${unmeasured} mutant(s) were NOT MEASURED. This run is incomplete. ***`);
}
if (failures || unmeasured) process.exit(1);
