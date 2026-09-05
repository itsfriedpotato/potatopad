#!/usr/bin/env node
// VERIFICATION INSTRUMENT (verify/v4-portal). THE HARNESS DEFEAT, RUNNABLE.
//
// `mutate.mjs`'s per-mutant control runs LAST in every forge invocation the
// harness makes (measured across all eight selectors). So a fault confined to
// the SUBJECT's window is invisible to it, and a false kill comes back with
// `canary: GREEN` and exit 0.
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
    ? 'THE DEFEAT: KILLED (expected KILLED) as expected, canary GREEN, exit 0 - a mutant nothing can kill, scored as a clean kill.'
    : 'THE FOURTH QUADRANT: SURVIVED with canary RED_BUT_SUBJECT_GREEN, exit 0.');
process.exit(0);
