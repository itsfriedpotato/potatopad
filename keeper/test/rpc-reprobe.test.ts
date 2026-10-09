/** Day-one D1 item 9: an endpoint that permanently lacks a method is not full-probed every minute. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcPool, REPROBE_UNSUPPORTED_MS } from '../src/core/rpc/pool.ts';
import type { Transport } from '../src/core/rpc/transport.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { FakeClock } from './fakes/arc.ts';

const CHAIN = 5042, HEAD = 1_000_000, hex = (n: number) => '0x' + n.toString(16);
const A = 'https://a.test/rpc';

/** A healthy node that measures fully — but answers -32601 to eth_simulateV1 (a common fallback endpoint). */
function counting() {
    const counts: Record<string, number> = {};
    const answer = (method: string): unknown => {
        counts[method] = (counts[method] ?? 0) + 1;
        switch (method) {
            case 'eth_chainId': return hex(CHAIN);
            case 'eth_blockNumber': return hex(HEAD);
            case 'eth_getLogs': return [];
            case 'eth_call': return '0x' + '00'.repeat(32);
            case 'eth_getBlockByNumber': return { number: hex(HEAD), hash: '0x' + '11'.repeat(32) };
            case 'eth_simulateV1': return { __error: { code: -32601, message: 'method not found' } };
            default: return { __error: { code: -32601, message: 'method not found' } };
        }
    };
    const transport: Transport = async (_url, body) => {
        const parsed = JSON.parse(body) as { id: number; method: string } | { id: number; method: string }[];
        const one = (r: { id: number; method: string }) => { const a = answer(r.method) as { __error?: unknown }; return a && typeof a === 'object' && '__error' in a ? { jsonrpc: '2.0', id: r.id, error: a.__error } : { jsonrpc: '2.0', id: r.id, result: a }; };
        const wire = Array.isArray(parsed) ? parsed.map(one) : one(parsed);
        return { status: 200, body: JSON.stringify(wire) };
    };
    return { transport, counts };
}

test('a fully-measured endpoint that only lacks eth_simulateV1 is not re-probed every minute', async () => {
    const clock = new FakeClock();
    const net = counting();
    const pool = new RpcPool({ chainId: CHAIN, endpoints: [{ url: A, priority: 0, canSend: false }], transport: net.transport, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
    await pool.start();
    assert.equal(pool.supports('eth_simulateV1'), false, 'endpoint does not serve eth_simulateV1');
    const afterStart = net.counts['eth_simulateV1'];
    assert.ok(afterStart! >= 1, 'the startup probe asked eth_simulateV1 once');

    // The crank's 60 s timer would call this repeatedly. It must NOT re-run the full ladder each time.
    for (let i = 0; i < 5; i++) { clock.advance(60_000); await pool.reprobeIncomplete(); }
    assert.equal(net.counts['eth_simulateV1'], afterStart, 'no re-probe storm within REPROBE_UNSUPPORTED_MS');

    // After the rate-limit window, it IS re-probed once (so a provider enabling the method is picked up).
    clock.advance(REPROBE_UNSUPPORTED_MS);
    await pool.reprobeIncomplete();
    assert.equal(net.counts['eth_simulateV1'], afterStart! + 1, 're-probed once after the window');
});
