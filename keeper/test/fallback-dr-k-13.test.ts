/**
 * Keeper follow-up Part D (DR-K-13, M 2026-10-12, final): the eth_call fallback is allowed ONLY as a degraded mode with
 * a CRITICAL alert, never normal operation. Critical; raised at the moment of use from any process; repeats hourly while
 * degraded; resolves only once eth_simulateV1 is served and unused-fallback for 5 min, and the return is announced.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { DEGRADED_REPEAT_MS, DEGRADED_SIMULATE_ALERT, due } from '../src/core/alerts/engine.ts';
import { P9Simulator, createP9Verifier, markSimulateFallback, settleSimulateFallback, FALLBACK_SETTLE_MS } from '../src/modules/p9/simulation.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { DeterministicRpcError } from '../src/core/rpc/errors.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), EX = a(3);
const action = p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN });
const noSimulate = { async request<T>(m: string): Promise<T> { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; if (m === 'eth_simulateV1') throw new DeterministicRpcError('eth_simulateV1', 'unsupported', -32601, []); return (m === 'eth_blockNumber' ? '0xa' : '0x') as T; } };
const row = (s: Store, key = DEGRADED_SIMULATE_ALERT) => s.db.get<{ severity: string; state: string; kind: string; payload: string }>('SELECT severity,state,kind,payload FROM alerts WHERE key=?', key);

test('without a degraded-mode alert sink the fallback is refused: the unsupported error is thrown, nothing is sent on eth_call', async () => {
    const methods: string[] = [];
    const rpc = { async request<T>(m: string): Promise<T> { methods.push(m); return noSimulate.request<T>(m); } };
    await assert.rejects(new P9Simulator(rpc, 1_000_000n).simulate(action, W, 10n), /eth_simulateV1/);
    assert.deepEqual(methods, ['eth_getBlockByNumber', 'eth_simulateV1'], 'no eth_call: an un-alerted fallback never happens');
});

test('the first fallback use raises the CRITICAL degraded alert in that same call, before any send (planning)', async () => {
    const s = Store.open(':memory:');
    const sim = new P9Simulator(noSimulate, 1_000_000n, x => markSimulateFallback(s, nullLogger, x.kind, 1000));
    const receipt = await sim.simulate(action, W, 10n);
    assert.equal(receipt.fallback, true);
    const r = row(s)!;
    assert.deepEqual([r.severity, r.state, r.kind], ['critical', 'firing', 'condition']);
    assert.equal(JSON.parse(r.payload).degraded, true);
    assert.equal(JSON.parse(r.payload).lastAction, 'crankBuy');
    s.close();
});

test('a lane final-gas preflight (any process: crank lanes, holder service) on the fallback raises it too', async () => {
    const s = Store.open(':memory:');
    const verifier = createP9Verifier(noSimulate, x => markSimulateFallback(s, nullLogger, x.kind, 1000));
    await verifier.preflight!(action, W, 1_000_000n);
    assert.equal(row(s)!.severity, 'critical');
    // And without a sink the preflight refuses rather than signing on an un-alerted eth_call.
    await assert.rejects(createP9Verifier(noSimulate).preflight!(action, W, 1_000_000n));
    s.close();
});

test('the way back: served again but used < 5 min ago stays degraded; then it resolves and announces the return', () => {
    const s = Store.open(':memory:');
    assert.equal(settleSimulateFallback(s, nullLogger, 0), true, 'nothing firing: normal, and nothing announced');
    assert.equal(row(s, 'rpc:simulate-restored'), undefined);
    markSimulateFallback(s, nullLogger, 'crankBuy', 10_000);
    assert.equal(settleSimulateFallback(s, nullLogger, 10_000 + FALLBACK_SETTLE_MS - 1), false, 'a process still used it recently');
    assert.equal(row(s)!.state, 'firing');
    assert.equal(settleSimulateFallback(s, nullLogger, 10_000 + FALLBACK_SETTLE_MS), true);
    assert.equal(row(s)!.state, 'resolved');
    const back = row(s, 'rpc:simulate-restored')!;
    assert.deepEqual([back.severity, back.kind, back.state], ['info', 'event', 'firing']);
    assert.equal(JSON.parse(back.payload).degradedMs, FALLBACK_SETTLE_MS);
    // A later use is a new episode: critical again at once.
    markSimulateFallback(s, nullLogger, 'claimDividendsFor', 10_000 + FALLBACK_SETTLE_MS + 1);
    assert.equal(row(s)!.state, 'firing');
    s.close();
});

test('while degraded the critical alert repeats at least hourly (other conditions keep the daily backoff)', () => {
    const base = { kind: 'condition', severity: 'critical', sent_severity: 'critical', sends: 9, sent_at: 0 };
    const DEDUP = 900_000;
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT }, DEGRADED_REPEAT_MS - 1, DEDUP), false);
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT }, DEGRADED_REPEAT_MS, DEDUP), true);
    assert.equal(due({ ...base, key: 'second-sender:5042:0xabc' }, DEGRADED_REPEAT_MS, DEDUP), false, 'unchanged for others: daily');
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, sends: 1 }, DEDUP, DEDUP), true, 'the first repeat is still 15 min');
});
