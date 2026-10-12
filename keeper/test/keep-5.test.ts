/**
 * KEEP-5 (Portal 9 audit 2026-10-07): the final gas check on an allowFailure aggregate3 bundle must not ignore the
 * per-call success flags. A starved or reverting inner call is refused before signing, and only that row backs off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { encodeFunctionData, encodeFunctionResult } from 'viem';
import type { Address } from 'viem';
import { GasPlanner, GasRefusal, INNER_CALLS_FAILED, failedInnerCalls } from '../src/core/gas/index.ts';
import { AGGREGATE3, MULTICALL3 } from '../src/core/rpc/multicall.ts';
import { Store } from '../src/core/store/index.ts';
import { Planner } from '../src/core/planner/index.ts';
import { LaunchRegistry } from '../src/core/registry/index.ts';
import { dispatch, innerFailures } from '../src/modules/p6p7/runner.ts';

const addr = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const bundleData = encodeFunctionData({ abi: AGGREGATE3, functionName: 'aggregate3', args: [[{ target: addr(1), allowFailure: true, callData: '0x' }, { target: addr(2), allowFailure: true, callData: '0x' }, { target: addr(3), allowFailure: true, callData: '0x' }]] });
const result = (ok: boolean[]) => encodeFunctionResult({ abi: AGGREGATE3, functionName: 'aggregate3', result: ok.map(success => ({ success, returnData: '0x' as const })) });
const planner = (callResult: string) => new GasPlanner({ async request<T>(m: string): Promise<T> { assert.equal(m, 'eth_call'); return callResult as T; } },
    { maxGas: 10_000_000n, maxGasPriceWei: 10n, marginPct: 120, headroomPct: 110 });

test('failedInnerCalls reads the per-call flags of a Multicall3 aggregate3 only', () => {
    assert.deepEqual(failedInnerCalls(MULTICALL3, bundleData, result([true, false, true])), [1]);
    assert.deepEqual(failedInnerCalls(MULTICALL3.toUpperCase().replace('0X', '0x'), bundleData, result([false, true, false])), [0, 2]);
    assert.deepEqual(failedInnerCalls(MULTICALL3, bundleData, result([true, true, true])), []);
    assert.deepEqual(failedInnerCalls(addr(9), bundleData, result([false, false, false])), [], 'not the Multicall3: a plain call');
    assert.deepEqual(failedInnerCalls(MULTICALL3, '0x12345678', '0x'), [], 'another Multicall3 function');
    assert.throws(() => failedInnerCalls(MULTICALL3, bundleData, undefined), GasRefusal);
});

test('assertExecutable refuses a bundle whose inner call fails at the exact signed gas, naming it; a clean bundle passes', async () => {
    await assert.rejects(planner(result([true, false, true])).assertExecutable({ from: addr(5), to: MULTICALL3, data: bundleData }, 1_000_000n),
        (e: GasRefusal) => e instanceof GasRefusal && e.reason === 'simulated-revert' && e.message === `${INNER_CALLS_FAILED}1`);
    await planner(result([true, true, true])).assertExecutable({ from: addr(5), to: MULTICALL3, data: bundleData }, 1_000_000n);
});

test('dispatch backs off only the failed rows (a minute); their bundle mates are retried at once', async () => {
    const fixture = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/census-2026-10-06.json.gz', import.meta.url))).toString());
    const l = { ...fixture.states[0].launch } as { token: Address; portal: Address; splitter: Address; poolId: string };
    const s = Store.open(':memory:'), p = new Planner(s), reg = new LaunchRegistry(s);
    const launches = [1, 2, 3].map(i => ({ ...l, token: addr(i), splitter: addr(1000 + i), poolId: '0x' + i.toString(16).padStart(64, '0') }));
    reg.savePage(launches as never, l.portal, 3, 1);
    for (const launch of launches) p.enqueue({ module: 'p6p7', kind: 'claim', token: launch.token, calldata: '0x', valueUsd: 2, hasValue: true, floorEligible: false }, 0);
    let bundled = 0;
    const r = await dispatch({ planner: p, registry: reg, priceNow: async () => 1,
        submit: async a => { bundled = a.targets.length; return { status: 'refused', reason: 'simulated-revert', detail: `${INNER_CALLS_FAILED}1` }; } }, 'normal', 1);
    assert.equal(r!.status, 'refused');
    assert.equal(bundled, 3);
    const next = s.db.all<{ token: string; next_eligible_at: number; last_error: string }>('SELECT token,next_eligible_at,last_error FROM targets ORDER BY id');
    assert.deepEqual(next.map(x => x.next_eligible_at), [1001, 60_001, 1001]);
    assert.equal(next[1]!.last_error, 'inner-call-failed');
    assert.deepEqual([...innerFailures(`${INNER_CALLS_FAILED}0,2`)!], [0, 2]);
    assert.equal(innerFailures('send-off'), undefined);
    s.close();
});
