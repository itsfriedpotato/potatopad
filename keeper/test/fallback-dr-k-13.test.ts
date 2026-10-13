/**
 * Keeper follow-up Part D (DR-K-13, M 2026-10-12, final): the eth_call fallback is allowed ONLY as a degraded mode with
 * a CRITICAL alert, never normal operation. Critical; each use refreshes the row at the moment of use from any process; paged
 * at the first use, then hourly while uses continue (M, 2026-10-13, decision 2); resolves only once eth_simulateV1 is served
 * and the fallback unused for 5 min, from any process setup, and the return is announced.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { DEGRADED_REPEAT_MS, DEGRADED_SIMULATE_ALERT, deliverAlerts, due } from '../src/core/alerts/engine.ts';
import { P9Simulator, createP9Verifier, markSimulateFallback, settleSimulateFallback, settleSimulateFallbackIfServed, FALLBACK_SETTLE_MS } from '../src/modules/p9/simulation.ts';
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

test('R2-K-6 (M decision 2): paged at the first use, then hourly only while uses continue; other conditions keep their backoff', () => {
    const base = { kind: 'condition', severity: 'critical', sent_severity: 'critical', sends: 1, sent_at: 0 };
    const DEDUP = 900_000, used = (at: number) => JSON.stringify({ lastUsedAt: at });
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, sent_at: null, payload: used(5) }, 5, DEDUP), true, 'first use: paged at once');
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, payload: used(DEDUP) }, DEDUP, DEDUP), false, 'no 15-min repeat');
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, payload: used(10) }, DEGRADED_REPEAT_MS - 1, DEDUP), false);
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, payload: used(10) }, DEGRADED_REPEAT_MS, DEDUP), true, 'hourly while used since the last page');
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, sends: 9, payload: used(10) }, DEGRADED_REPEAT_MS, DEDUP), true, 'still hourly, never daily');
    assert.equal(due({ ...base, key: DEGRADED_SIMULATE_ALERT, payload: used(0) }, 5 * DEGRADED_REPEAT_MS, DEDUP), false, 'no use since the last page: no page');
    assert.equal(due({ ...base, key: 'second-sender:5042:0xabc', sends: 9 }, DEGRADED_REPEAT_MS, DEDUP), false, 'unchanged for others: daily');
    assert.equal(due({ ...base, key: 'second-sender:5042:0xabc' }, DEDUP, DEDUP), true, 'others: 15 min first repeat');
});

test('R2-K-6 / R2-K-9: delivered over two hours through deliverAlerts: one page at the first use, hourly while used, none after uses stop; the recovery notice clears it', async () => {
    const s = Store.open(':memory:');
    const hook = { kind: 'discord' as const, url: 'https://discord.com/api/webhooks/1/x' };
    const pages: { alert: string; at: number; lastUsedAt?: number }[] = [];
    let clock = 0;
    const send = (async (_u: string, init: { body: string }) => {
        const m = JSON.parse(JSON.parse(init.body).content) as { alert: string; data: { lastUsedAt?: number } };
        pages.push({ alert: m.alert, at: clock, ...(m.data.lastUsedAt !== undefined ? { lastUsedAt: m.data.lastUsedAt } : {}) });
        return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const MIN = 60_000;
    // a use every 5 minutes for 2 h 10 min; the alert loop runs every 30 s, as the crank's does
    for (clock = 0; clock <= 130 * MIN; clock += 30_000) {
        if (clock % (5 * MIN) === 0) markSimulateFallback(s, nullLogger, 'crankBuy', clock);
        await deliverAlerts(s, hook, clock, send);
    }
    const fallbackPages = pages.filter(p => p.alert === DEGRADED_SIMULATE_ALERT).map(p => p.at);
    assert.deepEqual(fallbackPages, [0, 60 * MIN, 120 * MIN], 'first use, then hourly');
    assert.equal(s.db.get<{ count: number }>('SELECT count FROM alerts WHERE key=?', DEGRADED_SIMULATE_ALERT)!.count, 27, 'every use refreshed the row');
    // uses stop (last at 130 min); eth_simulateV1 still unserved: the uses after the 120-min page are paged at 180 min,
    // then nothing for hours
    for (; clock <= 300 * MIN; clock += 30_000) await deliverAlerts(s, hook, clock, send);
    assert.deepEqual(pages.filter(p => p.alert === DEGRADED_SIMULATE_ALERT).map(p => [p.at, p.lastUsedAt]),
        [[0, 0], [60 * MIN, 60 * MIN], [120 * MIN, 120 * MIN], [180 * MIN, 130 * MIN]], 'the last uses are reported once; no page while nothing uses it');
    // served again: the recovery notice resolves it (any process: the holder-only setup is the next test)
    assert.equal(await settleSimulateFallbackIfServed(s, nullLogger, { supports: () => true, recheckSimulate: async () => true }, clock), true);
    await deliverAlerts(s, hook, clock, send);
    assert.equal(row(s)!.state, 'resolved');
    assert.equal(pages.at(-1)!.alert, 'rpc:simulate-restored');
    s.close();
});

test('R2-K-6: holder-only P9 (no crank P9 pass): the shared settle clears the alert once served and unused for 5 min; unserved keeps it', async () => {
    const s = Store.open(':memory:');
    markSimulateFallback(s, nullLogger, 'claimDividendsFor', 1000); // the holder service used it
    let served = false, rechecks = 0;
    const rpc = { supports: () => served, recheckSimulate: async () => { rechecks++; return served; } };
    assert.equal(await settleSimulateFallbackIfServed(s, nullLogger, rpc, 1000 + FALLBACK_SETTLE_MS), false, 'still unserved');
    assert.equal(rechecks, 1, 're-probed');
    assert.equal(row(s)!.state, 'firing');
    served = true;
    assert.equal(await settleSimulateFallbackIfServed(s, nullLogger, rpc, 1000 + FALLBACK_SETTLE_MS), true);
    assert.equal(row(s)!.state, 'resolved');
    assert.equal(row(s, 'rpc:simulate-restored')!.state, 'firing');
    assert.equal(await settleSimulateFallbackIfServed(s, nullLogger, { supports: () => { throw Error('not asked'); }, recheckSimulate: async () => { throw Error('not asked'); } }, 9e9), true, 'nothing firing: no probe');
    s.close();
});
