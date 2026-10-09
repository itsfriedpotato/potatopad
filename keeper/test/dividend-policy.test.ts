/** Day-one D1 item 4: dividend pushes follow the holder POLICY (policy.p9), not the mere presence of a holderFile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holderPolicy } from '../src/modules/holders/runtime.ts';
import { dividendPushedByHolder } from '../src/modules/holders/control.ts';

const dir = mkdtempSync(join(tmpdir(), 'holderpol-'));
function policyFile(body: Record<string, unknown>): string {
    const p = join(dir, `holder-${Math.abs(JSON.stringify(body).length)}-${body.p9}.json`);
    writeFileSync(p, JSON.stringify({ p6p7FromBlock: {}, intervalMs: 1000, scanSpan: 100, ...body }));
    return p;
}

test('crank drops claimDividendsFor only when the holder policy owns P9 dividends', () => {
    // Decision is purely policy.p9, never "a holderFile exists".
    assert.equal(dividendPushedByHolder(true, 'claimDividendsFor'), true, 'policy owns P9 dividends -> crank yields');
    assert.equal(dividendPushedByHolder(false, 'claimDividendsFor'), false, 'policy does not own them -> crank still pushes');
    assert.equal(dividendPushedByHolder(true, 'crankBuy'), false, 'only dividend pushes are affected');
    assert.equal(dividendPushedByHolder(true, 'pushTreasury'), false);
});

test('a holder policy scoped to P9 yields; one scoped to P6/P7 (p9:false) does not strip P9 dividends', () => {
    const p9Owned = holderPolicy(policyFile({ p9: true }));
    assert.equal(p9Owned.p9, true);
    assert.equal(dividendPushedByHolder(p9Owned.p9, 'claimDividendsFor'), true);

    const nonP9 = holderPolicy(policyFile({ p9: false, p8: true }));
    assert.equal(nonP9.p9, false);
    assert.equal(dividendPushedByHolder(nonP9.p9, 'claimDividendsFor'), false, 'P9 dividends keep flowing from the crank');
});
