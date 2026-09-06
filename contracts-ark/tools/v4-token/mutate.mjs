#!/usr/bin/env node
// Mutation harness for the v4 launch-token line:
//   src/ArgusV4LaunchToken.sol, src/ArgusV4RewardTracker.sol,
//   src/ArgusV4LaunchConfig.sol
//
// A GREEN TEST IS NOT EVIDENCE THE TEST WORKS. Each entry breaks exactly one
// guard and names the suite that must go RED. A mutant that stays GREEN is a
// hole: it is REPORTED, never quietly patched, and it stays in this file so it
// goes stale loudly rather than becoming a sentence in a comment.
// A mutant that does not COMPILE is NOT_APPLIED and is worth no more than an
// untested guard.
//
// Shape, safety guard and control discipline are `tools/v4-portal/mutate.mjs`'s,
// deliberately: that harness was defeated once by a mid-run endpoint fault and
// the fixes it grew are not worth re-deriving.
//
// Usage:  node tools/v4-token/mutate.mjs [--only <id>] [--list]
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, copyFileSync, unlinkSync, existsSync} from 'node:fs';

const FILES = {
  token:   'src/ArgusV4LaunchToken.sol',
  tracker: 'src/ArgusV4RewardTracker.sol',
  config:  'src/ArgusV4LaunchConfig.sol',
};
const UNIT = 'V4LaunchTokenSeamTest|V4RewardTrackerTest';

const MUTANTS = [
  // ------------------------------------------------------------ the token --
  {
    id: 'T1-update-order-inverted',
    file: 'token',
    why: 'The tracker is told the balances BEFORE the transfer instead of after, so every share settles against the window that has not happened yet.',
    from: `        super._update(from, to, value);

        address tracker = rewardTracker;
        if (tracker == address(0)) return;

        // A mint has \`from == 0\` and a burn \`to == 0\`; neither is a holder and
        // both are excluded in the tracker anyway. Skipped here so the launch
        // mint does not pay for a call whose answer is known.
        if (from != address(0)) _trySetShare(tracker, from);
        if (to != address(0)) _trySetShare(tracker, to);`,
    to: `        address tracker = rewardTracker;
        if (tracker != address(0)) {
            if (from != address(0)) _trySetShare(tracker, from);
            if (to != address(0)) _trySetShare(tracker, to);
        }
        super._update(from, to, value);`,
    tests: UNIT,
  },
  {
    id: 'T2-no-try-catch-on-setShare',
    file: 'token',
    why: 'A reverting tracker bricks every transfer of the token, including the launch mint.',
    from: `        try ArgusV4RewardTracker(payable(tracker)).setShare{gas: SHARE_SYNC_GAS}(user, balanceOf(user)) {}
        catch {
            emit ShareSyncFailed(user);
        }`,
    to: `        ArgusV4RewardTracker(payable(tracker)).setShare{gas: SHARE_SYNC_GAS}(user, balanceOf(user));`,
    tests: UNIT,
  },
  {
    id: 'T3-sender-share-not-updated',
    file: 'token',
    why: 'Only the recipient is reported, so a seller keeps their share forever and the denominator inflates without bound.',
    from: `        if (from != address(0)) _trySetShare(tracker, from);`,
    to: `        if (false) _trySetShare(tracker, from);`,
    tests: UNIT,
  },
  {
    id: 'T4-recipient-share-not-updated',
    file: 'token',
    why: 'Only the sender is reported, so a buyer never becomes a shareholder.',
    from: `        if (to != address(0)) _trySetShare(tracker, to);`,
    to: `        if (false) _trySetShare(tracker, to);`,
    tests: UNIT,
  },
  {
    id: 'T5-hidden-premint-to-owner',
    file: 'token',
    why: 'THE PORTAL CANNOT SEE THIS. `totalSupply()` still reports the anchor value while the creator is credited ten times more - the audit\'s test_S8/test_V1 shape, reproduced against this token.',
    from: `        _mint(supplyRecipient, totalSupply_);`,
    to: `        _mint(supplyRecipient, totalSupply_);
        _mint(owner_, totalSupply_ * 10);`,
    tests: UNIT,
  },
  {
    id: 'T6-portal-not-exempt',
    file: 'token',
    why: 'The Portal is left out of the shared exclusion list, so the two sets disagree.',
    from: `        exempt[0] = portal_;`,
    to: `        exempt[0] = address(0);`,
    tests: UNIT,
  },
  {
    id: 'T7-in-kind-pays-the-quote-asset',
    file: 'token',
    why: 'The one ternary that IS the reward mode is collapsed, so IN_KIND silently behaves as QUOTE.',
    from: `        address payoutAsset = m == RewardMode.IN_KIND ? address(this) : quoteAsset;`,
    to: `        address payoutAsset = quoteAsset;`,
    tests: UNIT,
  },
  {
    id: 'T8-initialize-is-not-one-shot',
    file: 'token',
    why: 'A clone can be re-initialized, so a launched token can be re-pointed at a new owner and a new tracker.',
    from: `        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        _initialized = true;

        if (portal_ == address(0)`,
    to: `        if (portal_ == address(0)`,
    tests: UNIT,
  },
  {
    id: 'T9-venue-not-exempt-on-the-token',
    file: 'token',
    why: 'The PoolManager is left out of the token\'s own exempt set.',
    from: `        isExempt[poolManager] = true;`,
    to: `        isExempt[poolManager] = false;`,
    tests: UNIT,
  },

  // ---------------------------------------------------------- the tracker --
  {
    id: 'R1-pending-zeroed-after-the-transfer',
    file: 'tracker',
    why: '🔴 EXPECTED SURVIVOR, AND THE REASON IS DEPTH RATHER THAN A HOLE. Zeroing `pending` after the transfer would matter if the reentrant `_settle` could still credit - but the `_settle` at the top of `_payOrPark` has already advanced `_debtX128`, so it returns on its first line. Measured: this SURVIVES the whole suite. The ordering is the layer that would hold if the settle were removed, and the compound R1b is what measures the stack. Do NOT read this survivor as a hole; read it as depth a single-line mutation cannot see through, exactly as ArgusV4Portal D-5 reads its own M6/M7.',
    expectSurvive: true,
    // RE-ANCHORED by the strandedSince remediation: `_clearStranded(user)` now
    // sits INSIDE the success branch, so the old anchor - which had it above the
    // `if` - stopped matching and this mutant silently became NOT_APPLIED. The
    // mutation itself is unchanged; only the surrounding lines moved.
    from: `        pending[user] = 0;
        totalPaid += amount;
        accountedBalance -= amount;

        if (_transfer(payoutAsset, destination, amount)) {`,
    to: `        totalPaid += amount;
        accountedBalance -= amount;

        if (_transfer(payoutAsset, destination, amount)) {
            pending[user] = 0;`,
    tests: UNIT,
  },
  {
    id: 'R1b-compound-no-settle-and-pending-zeroed-late',
    file: 'tracker',
    why: 'THE COMPOUND R1 COULD NOT SEE. R1 alone survives because the outer `_settle` has already advanced `_debtX128`, which is what makes the reentrant settle a no-op. Removing the settle AND zeroing late is what the ordering is depth against.',
    from: `        if (user == address(0)) return 0;

        _settle(user);

        amount = pending[user];
        if (amount == 0) return 0;

        pending[user] = 0;`,
    to: `        if (user == address(0)) return 0;

        amount = pending[user] + ((_share[user] * (accPerShareX128 - _debtX128[user])) >> 128);
        if (amount == 0) return 0;
`,
    tests: UNIT,
  },
  {
    id: 'R2-stranded-marker-not-cleared-on-payment',
    file: 'tracker',
    why: '🔴 P-4, THE PORTED DEFECT. A holder paid in full keeps a live stranded marker and loses its whole grace window - the exact finding ARC_V4_NOTES.md blocked this port on.',
    from: `    function _clearStranded(address user) internal {
        if (strandedSince[user] != 0) strandedSince[user] = 0;
    }`,
    to: `    function _clearStranded(address user) internal {
        if (false && strandedSince[user] != 0) strandedSince[user] = 0;
    }`,
    tests: UNIT,
  },
  {
    id: 'R3-settle-against-the-argument',
    file: 'tracker',
    why: 'setShare settles against the POST-transfer balance instead of the stored share, repricing the window that just closed.',
    from: `        _settle(user);

        _share[user] = newShare;`,
    to: `        _share[user] = newShare;
        _settle(user);`,
    tests: UNIT,
  },
  {
    id: 'R4-venue-not-excluded',
    file: 'tracker',
    why: 'The PoolManager becomes a shareholder, so the pool swallows every distribution into a share nobody can claim.',
    from: `        _excluded[venue_] = true;`,
    to: `        _excluded[venue_] = false;`,
    tests: UNIT,
  },
  {
    id: 'R5-native-accepted-in-every-mode',
    file: 'tracker',
    why: 'An IN_KIND tracker accepts native it can never pay out, and has no owner, no sweep and no rescue to get it back.',
    from: `        if (mode != RewardMode.QUOTE) revert NativeNotThePayoutAsset();`,
    to: `        if (false) revert NativeNotThePayoutAsset();`,
    tests: UNIT,
  },
  {
    id: 'R6-decimals-ceiling-removed',
    file: 'tracker',
    why: 'A payout asset with more than 18 decimals is accepted.',
    from: `            if (d > 18) revert PayoutAssetUnreadable();`,
    to: `            if (d > 255) revert PayoutAssetUnreadable();`,
    tests: UNIT,
  },
  {
    id: 'R7-unreadable-decimals-defaulted',
    file: 'tracker',
    why: 'An asset that cannot answer decimals() is defaulted to 18 instead of refused, so its event stream is uninterpretable.',
    from: `        } catch {
            revert PayoutAssetUnreadable();
        }`,
    to: `        } catch {
            payoutDecimals = 18;
        }`,
    tests: UNIT,
  },
  {
    id: 'R8-deposit-burnt-instead-of-banked',
    file: 'tracker',
    why: 'A deposit arriving with no eligible holder advances the accumulator against a zero denominator instead of banking - it is destroyed rather than held.',
    from: `        if (shares == 0) {
            // Nobody eligible holds anything. Do NOT advance the checkpoint:`,
    to: `        if (false) {
            // Nobody eligible holds anything. Do NOT advance the checkpoint:`,
    tests: UNIT,
  },
  {
    id: 'R9-accounted-balance-not-debited',
    file: 'tracker',
    why: 'The contract believes it still holds what it has already paid out, so syncDeposit under-counts every later donation.',
    // RE-ANCHORED by the strandedSince remediation - see R1.
    from: `        totalPaid += amount;
        accountedBalance -= amount;

        if (_transfer(payoutAsset, destination, amount)) {`,
    to: `        totalPaid += amount;

        if (_transfer(payoutAsset, destination, amount)) {`,
    tests: UNIT,
  },
  {
    id: 'R10-sync-counts-the-whole-balance',
    file: 'tracker',
    why: 'syncDeposit distributes the entire balance rather than the unaccounted delta, so already-owed rewards are distributed a second time.',
    from: `        amount = real - known;
        accountedBalance = real;`,
    to: `        amount = real;
        accountedBalance = real;`,
    tests: UNIT,
  },
  {
    id: 'R11-exclude-after-the-fold',
    file: 'tracker',
    why: 'A redistributed holder is still in the denominator when its own value is folded back, so it earns a slice of its own reclaimed rewards and strands that too.',
    from: `        _exclude(user);

        uint256 remaining = totalShares;`,
    to: `        uint256 remaining = totalShares;
        _exclude(user);`,
    tests: UNIT,
  },
  {
    id: 'R12-hardcoded-1e12-scale',
    file: 'tracker',
    why: '🔴 THE DECIMALS DEFECT §C NAMES. A 1e12 scale is introduced on the payout path, which is correct for a 6-decimal quote on Arc and wrong for every other asset - including the launched token in IN_KIND mode.',
    from: `        accPerShareX128 += (total << 128) / shares;`,
    to: `        accPerShareX128 += ((total * 1e12) << 128) / shares;`,
    tests: UNIT,
  },
  {
    id: 'R13-false-return-treated-as-success',
    file: 'tracker',
    why: 'An ERC-20 that returns false without reverting marks a holder paid and moves nothing.',
    from: `        if (retSize == 0) return true;
        return word != bytes32(0);`,
    to: `        return true;`,
    tests: UNIT,
  },
  {
    id: 'R14-failed-payout-reverts',
    file: 'tracker',
    why: 'A failed payout bubbles instead of parking, so one blocked holder takes the other 199 in the batch down with it.',
    from: `        pending[user] = amount;
        totalPaid -= amount;
        accountedBalance += amount;
        emit PayFailed(user, amount);
        return 0;`,
    to: `        revert PayoutFailed();`,
    tests: UNIT,
  },

  // ----------------------------------------------------------- the config --
  {
    id: 'C1-config-keyed-on-tx-origin',
    file: 'config',
    why: 'The config is keyed on tx.origin, so a creator launching through any contract reads the EOA\'s config - and one creator\'s choice can land on another\'s launch.',
    from: `        configOf[msg.sender] = cfg;`,
    to: `        configOf[tx.origin] = cfg;`,
    tests: UNIT,
  },
];

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const m of MUTANTS) console.log(`${m.id.padEnd(38)} ${m.file.padEnd(8)} ${m.tests}`);
  process.exit(0);
}
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const selected = only ? MUTANTS.filter((m) => m.id === only) : MUTANTS;
if (!selected.length) { console.error(`no mutant matches ${only}`); process.exit(2); }

function forge(a) {
  return execFileSync('forge', a, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});
}

function runSuites(pattern) {
  let out = '';
  try {
    out = forge(['test', '--match-contract', pattern, '--threads', '1']);
  } catch (e) {
    out = (e.stdout || '') + (e.stderr || '');
  }
  const head = out.split(/^Failing tests:$/m)[0];
  const suites = {};
  let current = null;
  for (const line of head.split('\n')) {
    const ran = line.match(/^Ran \d+ tests? for \S+:(\S+)$/);
    if (ran) { current = ran[1]; suites[current] = {failing: [], passing: 0}; continue; }
    if (!current) continue;
    const fail = line.match(/^\[FAIL[^\]]*\] (\S+)/);
    if (fail) { suites[current].failing.push(fail[1]); continue; }
    if (/^\[PASS\]/.test(line)) { suites[current].passing++; continue; }
    if (/^Suite result:/.test(line)) { current = null; }
  }
  return {suites, out};
}

// SAFETY GUARD, INHERITED VERBATIM IN INTENT FROM tools/v4-portal/mutate.mjs.
// A killed run leaves a MUTANT in the working tree next to a .mutbak. Running
// again from that state would overwrite the good backup with the mutant and make
// it the new original - every anchor would then miss and a run that measures
// nothing would look clean. So: refuse.
for (const [k, f] of Object.entries(FILES)) {
  if (existsSync(f + '.mutbak')) {
    console.error(`REFUSING TO RUN: ${f}.mutbak already exists.`);
    console.error('A previous run did not finish, so the source on disk may be MUTATED. Restore first:');
    console.error(`  cp ${f}.mutbak ${f} && rm ${f}.mutbak`);
    process.exit(2);
  }
}
for (const f of Object.values(FILES)) copyFileSync(f, f + '.mutbak');
const originals = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(f, 'utf8')]));

let restored = false;
function restore() {
  if (restored) return;
  restored = true;
  for (const f of Object.values(FILES)) {
    try { copyFileSync(f + '.mutbak', f); unlinkSync(f + '.mutbak'); } catch (e) {}
  }
}

const results = [];
let notApplied = 0, survived = 0, killed = 0;

try {
  // BASELINE GATE. The subject suites must be GREEN before anything is mutated,
  // or every later result is uninterpretable.
  const base = runSuites(UNIT);
  const baseRed = Object.values(base.suites).some((s) => s.failing.length > 0);
  if (baseRed) {
    console.error('BASELINE IS RED. Nothing below would be a measurement. Failing:');
    for (const [n, s] of Object.entries(base.suites)) if (s.failing.length) console.error(` ${n}: ${s.failing.join(', ')}`);
    restore();
    process.exit(4);
  }
  const baseCount = Object.values(base.suites).reduce((a, s) => a + s.passing, 0);
  console.error(`baseline GREEN: ${baseCount} tests across ${Object.keys(base.suites).length} suites\n`);

  for (const m of selected) {
    const file = FILES[m.file];
    const src = originals[m.file];
    if (!src.includes(m.from)) {
      notApplied++;
      results.push({id: m.id, status: 'NOT_APPLIED', note: 'anchor did not match', why: m.why});
      console.error(`[${m.id}] NOT_APPLIED *** anchor did not match - this guard is UNMEASURED ***`);
      continue;
    }
    writeFileSync(file, src.replace(m.from, m.to));

    const {suites} = runSuites(m.tests);
    // restore immediately, so a throw below cannot leave the mutant on disk
    writeFileSync(file, src);

    const ran = Object.keys(suites).length > 0;
    const anyRed = Object.values(suites).some((s) => s.failing.length > 0);
    const failing = Object.values(suites).flatMap((s) => s.failing);

    if (!ran) {
      // Either the mutant does not compile, or the suites vanished. Both are
      // NOT_APPLIED - an uncompilable mutant measures nothing.
      notApplied++;
      results.push({id: m.id, status: 'NOT_APPLIED', note: 'suites did not run (likely a compile failure)', why: m.why});
      console.error(`[${m.id}] NOT_APPLIED *** did not compile / did not run - UNMEASURED ***`);
      continue;
    }

    const status = anyRed ? 'KILLED' : 'SURVIVED';
    if (anyRed) killed++; else survived++;
    const expected = m.expectSurvive ? 'SURVIVED' : 'KILLED';
    results.push({
      id: m.id, status, expected, why: m.why, tests: m.tests,
      killers: failing.slice(0, 6),
      verdict: status === expected ? 'as expected' : '*** UNEXPECTED ***',
    });
    console.error(`[${m.id}] ${status} (expected ${expected}) ${status === expected ? '' : '*** UNEXPECTED ***'}  killers: ${failing.slice(0, 3).join(', ')}`);
  }
} finally {
  restore();
  try { forge(['build']); } catch (e) {}
}

console.log(JSON.stringify(results, null, 1));
console.error(`\nKILLED ${killed}  SURVIVED ${survived}  NOT_APPLIED ${notApplied}  of ${selected.length}`);
if (notApplied) {
  console.error('*** NOT_APPLIED mutants measure NOTHING. Their guards are unmeasured, not proven. ***');
}
