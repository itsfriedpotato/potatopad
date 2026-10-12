/** Day-one D1 item 6: eth_simulateV1 falls back to eth_call when unsupported; other errors still throw. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Address } from 'viem';
import { P9Simulator } from '../src/modules/p9/simulation.ts';
import { p9Action, verifyP9 } from '../src/modules/p9/receipts.ts';
import { DeterministicRpcError, ExecutionRevert, EndpointFailure } from '../src/core/rpc/errors.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), EX = a(3);
const action = p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN });
const unsupported = () => new DeterministicRpcError('eth_simulateV1', 'unsupported', -32601, []);
// DR-K-13: the fallback needs a degraded-mode alert sink; these tests count its calls.
let hooked: string[] = [];
const hook = (a: { kind: string }) => { hooked.push(a.kind); };

test('unsupported eth_simulateV1 falls back to a non-reverting eth_call, marked fallback and accepted as proof', async () => {
    const methods: string[] = [];
    hooked = [];
    const rpc = { async request<T>(m: string) { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; methods.push(m === 'eth_call' ? `eth_call(after ${hooked.length} alert)` : m); if (m === 'eth_simulateV1') throw unsupported(); return '0x' as T; } };
    const receipt = await new P9Simulator(rpc, 1_000_000n, hook).simulate(action, W, 10n);
    assert.deepEqual(methods, ['eth_simulateV1', 'eth_call(after 1 alert)'], 'tried simulateV1, raised the degraded alert, then fell back to eth_call');
    assert.deepEqual(hooked, ['crankBuy']);
    assert.equal(receipt.status, '0x1');
    assert.equal(receipt.fallback, true);
    assert.equal(receipt.logs.length, 0, 'eth_call returns no logs');
    assert.equal(receipt.blockNumber, '0xb', 'reports the simulated next block');
    // Spec §8.4 degraded acceptance: a non-reverting fallback receipt proves the work.
    const v = verifyP9(receipt, action.proof, action.kind);
    assert.equal(v.verdict, 'proved');
    assert.deepEqual(v.proved, ['buy']);
});

test('a reverting eth_call fallback is status 0x0 with revert data and is NOT proved', async () => {
    const rpc = { async request<T>(m: string): Promise<T> { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; if (m === 'eth_simulateV1') throw unsupported(); throw new ExecutionRevert('ep', 3, 'reverted: BUCKET', '0x08c379a0'); } };
    const receipt = await new P9Simulator(rpc, 1_000_000n, hook).simulate(action, W, 10n);
    assert.equal(receipt.status, '0x0');
    assert.equal(receipt.fallback, true);
    assert.match(receipt.revert!, /BUCKET/);
    assert.equal(verifyP9(receipt, action.proof, action.kind).verdict, 'reverted');
});

test('a simulateV1 error that is NOT method-not-found still throws (no fallback, launch isolated as usual)', async () => {
    const rpc = { async request<T>(m: string): Promise<T> { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; if (m === 'eth_simulateV1') throw new EndpointFailure('timeout', 'ep', 'slow'); return '0x' as T; } };
    await assert.rejects(new P9Simulator(rpc, 1_000_000n, hook).simulate(action, W, 10n), /timeout/);
});

test('an eth_call fallback that fails for a non-revert reason throws rather than faking success', async () => {
    const rpc = { async request<T>(m: string): Promise<T> { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; if (m === 'eth_simulateV1') throw unsupported(); throw new EndpointFailure('network', 'ep', 'down'); } };
    await assert.rejects(new P9Simulator(rpc, 1_000_000n, hook).simulate(action, W, 10n), /network/);
});
