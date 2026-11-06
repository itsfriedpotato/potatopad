// Portal 9 round 8 (2026-11-04 review, fixed 2026-11-06): the keeper items T5 to T8. T4 is in test/cutover.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;

// ---------------------------------------------------------------- T5: plan errors are a Portal 8 stall

import { p8CutoverReadiness, p8SendStall, recordP8Pass } from '../src/modules/p8/operations.ts';

test('round 8 T5: a P8 tick whose every due duty failed simulation (plan.errors, no actions) is a stall, so the preflight never says stoppable while nothing was sent', () => {
    // Before: no actions and no results was "nothing to send", a planned launch.
    assert.equal(p8SendStall(0, [], false, 0), undefined, 'nothing due is still a planned launch');
    assert.equal(p8SendStall(0, [], false, 2), 'plan-error');
    assert.equal(p8SendStall(1, [{ status: 'submitted' }], false, 1), 'plan-error', 'a failing due duty beside a send is still a stall');
    assert.equal(p8SendStall(1, [{ status: 'refused', reason: 'underfunded' }], false, 1), 'underfunded', 'underfunded keeps its own name (the lane is deferred)');
    const store = Store.open(':memory:');
    try {
        const known = [a(0x901), a(0x902)], t0 = 1_000_000, errors = [{ target: 'p8:' + a(0x901) + ':claimTreasury', error: 'Error: P8 simulation did no work' }];
        recordP8Pass(store, { live: true, known, planned: false }, t0);
        for (const [i, token] of known.entries())
            recordP8Pass(store, { live: true, known, planned: token, stall: p8SendStall(0, [], false, errors.length)!, planErrors: errors }, t0 + 1000 * (i + 1));
        const v = p8CutoverReadiness(store, t0 + 3000);
        assert.equal(v.oldKeeperStoppable, false);
        assert.match(v.reasons.join(' | '), /failed simulation or its read \(plan errors\); first: p8:0x0+901:claimTreasury: Error: P8 simulation did no work/);
        assert.equal(v.p8?.planErrors?.length, 1);
        assert.equal(store.db.get<{ n: number }>('SELECT count(*) n FROM p8_pass_launches WHERE planned_at IS NOT NULL')!.n, 0, 'nothing counts as planned');
        // The same two ticks with clean plans pass (the control).
        for (const [i, token] of known.entries()) recordP8Pass(store, { live: true, known, planned: token }, t0 + 4000 + 1000 * i);
        assert.equal(p8CutoverReadiness(store, t0 + 6000).oldKeeperStoppable, true);
    } finally { store.close(); }
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(crank, /p8SendStall\(plan\.actions\.length, results, threw, plan\.errors\.length\)/, 'the crank passes the plan errors');
});
