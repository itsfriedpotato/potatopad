#!/usr/bin/env node
// VERIFICATION INSTRUMENT (verify/v4-portal).
//
// Asks whether the REPLACEMENT envelope instrument (`test_L7_*`) and the
// REPLACEMENT anchor instrument (`test_L8_*`) can fail by a route OTHER than
// the single mutant each was shipped with. M22 is a copy of M13's mutation
// aimed at L7 and M23 neuters the anchor's own comparison; a test whose only
// proof of life is the one mutant written for it is one step from the
// tautology it replaced.
//
// Deliberately NOT built on `mutate.mjs`. Verifying an instrument with the
// engine under verification is the same-model mistake this branch keeps
// finding, so this is a standalone patch/run/restore of ~40 lines.
//
//   node tools/v4-portal/verify-instrument-mutants.mjs [--only <id>]
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, copyFileSync, unlinkSync} from 'node:fs';

const SRC = 'src/ArgusV4Portal.sol';
const BAK = 'src/ArgusV4Portal.sol.verifybak';

const MUTANTS = [
  {
    id: 'MV1-align-ties-round-toward-plus-infinity',
    why: 'The ONE character that produces the spacing/2+1 overrun: the negative branch breaks ties AWAY FROM ZERO. Rounding them toward +inf instead removes the overrun entirely, so L7 REACHABILITY CONTROL (assertGe(overs,3)) must go red.',
    from: `        else if (r <= -spacing / 2) q -= 1;`,
    to: `        else if (r < -spacing / 2) q -= 1;`,
    tests: 'V4PortalOpenedPriceMarginTest',
    expect: 'RED',
  },
  {
    id: 'MV2-tickstart-shifted-by-one-spacing',
    why: 'The opened price is one whole spacing away from the target. Nothing to do with alignment ROUNDING; it is a pricing displacement. L7 BOUND assertion (assertLe(|m|,100)) must go red.',
    from: `        b.tickStart =
            _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(b, p.startFdvUsdc6)), spacing);`,
    to: `        b.tickStart =
            _alignToSpacing(TickMath.getTickAtSqrtRatio(_sqrtPriceX96FromFdv(b, p.startFdvUsdc6)), spacing) + spacing;`,
    tests: 'V4PortalOpenedPriceMarginTest',
    expect: 'RED',
  },
  {
    id: 'MV3-sqrt-price-shifted-one-bit',
    why: 'The FORWARD pricing maths is wrong by one bit of the Q-shift - a price error, not a tick error. L7 must go red rather than silently re-centre on the wrong target.',
    from: `        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 32;`,
    to: `        uint256 sqrtPriceX96 = Math.sqrt(Math.mulDiv(amount1, 1 << 128, amount0)) << 33;`,
    tests: 'V4PortalOpenedPriceMarginTest',
    expect: 'RED',
  },
  {
    id: 'MV4-anchor-reads-the-argument-not-the-token',
    why: "THE F3 FIX, DEFEATED THE WAY A REAL DEFECT WOULD DEFEAT IT: the anchor still compares, still reverts, still has the error - but reads b.supply on both sides instead of the token. M23 neuters the COMPARISON; this one neuters the READ. L8 must go red for BOTH to be covered.",
    from: `        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();`,
    to: `        if (b.supply != b.supply) revert SupplyNotAnchored();`,
    tests: 'V4PortalSupplyAnchorTest',
    expect: 'RED',
  },
  {
    id: 'MV5-anchor-read-neutered-against-the-seam-gate',
    why: 'The same defeat as MV4, aimed at the NEW seam gate. Proves W7 - the row the audit published as LAUNCHES and this branch turned into a refusal - is itself a live instrument and not another log line.',
    from: `        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();`,
    to: `        if (b.supply != b.supply) revert SupplyNotAnchored();`,
    tests: 'VerifyV4PortalSeamGateTest',
    expect: 'RED',
  },
  {
    id: 'MV6-anchor-read-neutered-against-the-class-suite',
    why: 'The same defeat, aimed at the F3 CLASS suite. V2 (a token that inflates during the mint) must stop being refused, so the suite must go red.',
    from: `        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();`,
    to: `        if (b.supply != b.supply) revert SupplyNotAnchored();`,
    tests: 'VerifyV4PortalAnchorClassTest',
    expect: 'RED',
  },
];

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const forge = a => execFileSync('forge', a, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});

function run(contract) {
  let out = '';
  try { out = forge(['test', '--match-contract', `${contract}|V4PortalMutationCanary`, '--threads', '1']); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  const head = out.split(/^Failing tests:$/m)[0];
  const suites = {}; let cur = null;
  for (const line of head.split('\n')) {
    const ran = line.match(/^Ran \d+ tests? for \S+:(\S+)$/);
    if (ran) { cur = ran[1]; suites[cur] = {failing: [], passing: 0, msgs: []}; continue; }
    if (!cur) continue;
    const f = line.match(/^\[FAIL([^\]]*)\] (\S+)/);
    if (f) { suites[cur].failing.push(f[2]); suites[cur].msgs.push(f[1].trim()); continue; }
    if (/^\[PASS\]/.test(line)) suites[cur].passing++;
    if (/^Suite result:/.test(line)) cur = null;
  }
  return suites;
}

copyFileSync(SRC, BAK);
const original = readFileSync(SRC, 'utf8');
let bad = 0;
try {
  for (const m of MUTANTS) {
    if (only && m.id !== only) continue;
    if ((original.split(m.from).length - 1) !== 1) { console.error(`[${m.id}] ANCHOR NOT UNIQUE - skipped`); bad++; continue; }
    writeFileSync(SRC, original.replace(m.from, m.to));
    let compiled = true;
    try { forge(['build']); } catch { compiled = false; }
    if (!compiled) { console.error(`[${m.id}] DOES NOT COMPILE`); bad++; continue; }
    const s = run(m.tests);
    const subj = s[m.tests], can = s.V4PortalMutationCanary;
    if (!subj || !can) { console.error(`[${m.id}] ENV_FAULT - a suite did not run`); bad++; continue; }
    if (can.failing.length) { console.error(`[${m.id}] ENV_FAULT - canary red`); bad++; continue; }
    const red = subj.failing.length > 0;
    const got = red ? 'RED' : 'GREEN';
    const verdict = got === m.expect ? 'as expected' : '*** UNEXPECTED - THE INSTRUMENT DID NOT NOTICE ***';
    if (got !== m.expect) bad++;
    console.error(`[${m.id}] ${got} ${verdict}`);
    if (red) console.error(`    ${subj.failing[0]}  ${subj.msgs[0].slice(0, 240)}`);
  }
} finally {
  copyFileSync(BAK, SRC); unlinkSync(BAK);
  try { forge(['build']); } catch {}
}
process.exit(bad ? 1 : 0);
