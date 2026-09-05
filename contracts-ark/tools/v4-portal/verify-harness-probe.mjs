#!/usr/bin/env node
// VERIFICATION INSTRUMENT (verify/v4-portal). THE HARNESS DEFEAT, RUNNABLE.
//
// HISTORY, AND WHAT THIS PROBE MEASURES NOW.
//
// `mutate.mjs`'s per-mutant control used to run ONLY inside the mutant's own
// forge invocation, where forge puts it LAST (measured across all eight
// selectors). A fault confined to the SUBJECT's window was therefore invisible
// to it, and a false kill came back with `canary: GREEN` and exit 0. That is
// what this probe was built to demonstrate, and it did.
//
// The closing pass landed the before-and-after control: the canary is now also
// run in its OWN invocation ahead of the subject, and either sample red is a
// red control. Against the window below (5-22) the false kill is GONE - the
// fault lands on the pre-control, which reports RED, and the probe comes back
// `SURVIVED (expected KILLED) *** UNEXPECTED ***`, which is the truth.
//
// 🔴 THE FIX IS PARTIAL AND THIS PROBE IS ALSO THE PROOF OF THAT. Re-aim the
// window ONE invocation later - `7-24` instead of `5-22`, i.e. strictly between
// the two control samples - and the defeat returns intact:
// `KILLED (expected KILLED) as expected`, canaryPre GREEN, canaryPost GREEN,
// exit 0. Bracketing narrowed the undetectable window to the subject's own
// (2 requests / ~0.8 s warm); it did not close it. See V4_PORTAL_VERIFICATION.md,
// CLOSING PASS.
//
// The score-improving case cannot be shown with the shipped mutant set, because
// its only true survivors carry `expectSurvive` and therefore print
// `*** UNEXPECTED ***` when they flip. The silent case needs a mutant that
// NOTHING can kill, declared as one a test must kill. This injects two such
// probes into a TEMPORARY copy of the harness - the shipped mutant set is never
// modified - and runs them.
//
//   node tools/v4-portal/verify-harness-probe.mjs null   # A.1.4  silent false kill
//   node tools/v4-portal/verify-harness-probe.mjs q4     # A.4    the fourth quadrant
//   node tools/v4-portal/verify-harness-probe.mjs control# A.1.4  the positive control
//
// `null` and `q4` need a proxy in front of ARC_RPC_URL; the script prints the
// exact invocation. `control` runs against the live endpoint and MUST report
// SURVIVED *** UNEXPECTED *** - if it does not, this probe is broken, not the
// harness.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const MODE = process.argv[2] || 'control';
const SELECTOR = MODE === 'q4' ? 'ArgusV4PortalUnitTest' : 'V4PortalLaunchTest';
const ID = MODE === 'q4' ? 'MQ4-no-op-unit-selector' : 'MNULL-no-op-declared-as-killable';
// q4 wants the probe to SURVIVE (it is a unit selector under a red canary);
// null/control want it declared killable so a false kill reads "as expected".
const EXPECT_SURVIVE = MODE === 'q4' ? '\n    expectSurvive: true,' : '';

const probe = `  {
    id: '${ID}',
    why: 'VERIFICATION PROBE. A behaviour-preserving edit. Nothing can kill it.',
    from: \`    address public constant HOOKS = address(0);\`,
    to: \`    address public constant HOOKS = address(0); // verify probe\`,
    tests: '${SELECTOR}',${EXPECT_SURVIVE}
  },
];`;

const src = readFileSync('tools/v4-portal/mutate.mjs', 'utf8');
const marker = '];\n\nconst args = process.argv.slice(2);';
if (!src.includes(marker)) {
  console.error('verify-harness-probe: mutate.mjs no longer has the anchor this injects at.');
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), 'v4probe-'));
const out = join(dir, 'mutate-probe.mjs');
writeFileSync(out, src.replace(marker, probe + '\n\nconst args = process.argv.slice(2);'));

if (MODE !== 'control') {
  console.error(`
To aim a fault at the SUBJECT only, start the recovery proxy first and point
ARC_RPC_URL at it. Requests 1-4 are the harness's baseline invocation (warm
cache); 5-22 are the mutant's subject burning its nine-attempt retry budget;
23-24 are the canary, which runs last and gets a healthy endpoint.

  node tools/v4-portal/verify-recover-proxy.mjs 8705 5-22 &
  ARC_RPC_URL=http://127.0.0.1:8705 node tools/v4-portal/verify-harness-probe.mjs ${MODE}

Under the REPAIRED harness the warm request sequence is 1-2 baseline subject,
3-4 baseline canary, 5-6 PRE-control, 7-8 subject, 9-10 POST-control. So 5-22
now lands on the pre-control. To aim inside the bracket instead - the residual -
use 7-24:

  node tools/v4-portal/verify-recover-proxy.mjs 8707 7-24 &
  ARC_RPC_URL=http://127.0.0.1:8707 node tools/v4-portal/verify-harness-probe.mjs ${MODE}

For 'q4' use the repo's own trip-proxy instead (healthy, then broken forever):

  node tools/v4-portal/trip-proxy.mjs 8714 6000 &
  ARC_RPC_URL=http://127.0.0.1:8714 node tools/v4-portal/verify-harness-probe.mjs q4
`);
}

let code = 0;
try {
  execFileSync('node', [out, '--only', ID], {stdio: 'inherit'});
} catch (e) {
  code = e.status ?? 1;
}
console.error(`\nharness exit code: ${code}`);
console.error(MODE === 'control'
  ? 'EXPECTED: SURVIVED (expected KILLED) *** UNEXPECTED ***  - the harness catching an unkillable mutant.'
  : MODE === 'null'
    ? [
        'EXPECTED, against the REPAIRED harness:',
        '  window 5-22  -> SURVIVED (expected KILLED) *** UNEXPECTED ***, canaryPre RED, canaryPost GREEN.',
        '                  The false kill is gone: the fault lands on the pre-control.',
        '  window 7-24  -> KILLED (expected KILLED) as expected, canaryPre GREEN, canaryPost GREEN, exit 0.',
        '                  THE DEFEAT SURVIVES, re-aimed inside the bracket. This is the residual,',
        '                  and it is the reason the fix is labelled partial rather than closing.',
      ].join('\n')
    : 'THE FOURTH QUADRANT: SURVIVED with canary RED_BUT_SUBJECT_GREEN, exit 0.');
process.exit(0);
