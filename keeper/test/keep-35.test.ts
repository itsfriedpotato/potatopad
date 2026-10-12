/**
 * KEEP-35 (Portal 9 audit 2026-10-07): the startup probe's eth_simulateV1 call had a different shape from the production
 * call, and production left the simulated block's timestamp to the provider default (geth: parent + 12 s).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcPool } from '../src/core/rpc/pool.ts';
import type { Transport } from '../src/core/rpc/transport.ts';
import { headerTimestamp, simulateV1Params } from '../src/core/rpc/simulate.ts';
import { P9Simulator } from '../src/modules/p9/simulation.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { FakeClock } from './fakes/arc.ts';

const W = ('0x' + '99'.repeat(20)) as `0x${string}`, EX = ('0x' + '33'.repeat(20)) as `0x${string}`, TOKEN = ('0x' + '11'.repeat(20)) as `0x${string}`;
/** The fields and nesting of a request, values ignored. */
const shape = (v: unknown): unknown => Array.isArray(v) ? v.map(shape) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]).sort()) : typeof v;

test('one request shape: explicit next number and time (parent + 1 s), validation off, value 0', () => {
    assert.deepEqual(simulateV1Params({ from: W, to: EX, data: '0xab', gas: 30_000_000n }, 10n, 100n), [{
        blockStateCalls: [{ blockOverrides: { number: '0xb', time: '0x65' }, calls: [{ from: W, to: EX, data: '0xab', value: '0x0', gas: '0x1c9c380' }] }],
        validation: false, traceTransfers: false }, '0xa']);
    assert.equal(headerTimestamp({ timestamp: '0x64' }), 100n);
    assert.throws(() => headerTimestamp(null), /timestamp/);
});

test('the probe, the recheck and the production simulator send the same request shape', async () => {
    const seen: unknown[][] = [];
    const clock = new FakeClock();
    const transport: Transport = async (_url, body) => {
        const r = JSON.parse(body) as { id: number; method: string; params: unknown[] };
        clock.advance(10);
        const answer = r.method === 'eth_chainId' ? { result: '0x13b2' } : r.method === 'eth_blockNumber' ? { result: '0x64' }
            : r.method === 'eth_simulateV1' ? (seen.push(r.params), { error: { code: -32601, message: 'no' } }) : { error: { code: -32601, message: 'no' } };
        return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: r.id, ...answer }) };
    };
    const pool = new RpcPool({ chainId: 5042, endpoints: [{ url: 'https://a.test/rpc', priority: 0, canSend: false }], transport, timeoutMs: 5000, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
    await pool.start();
    clock.advance(10 * 60_000);
    await pool.recheckSimulate();
    let production: unknown[] = [];
    await new P9Simulator({ async request<T>(m: string, p: unknown[] = []) { if (m === 'eth_getBlockByNumber') return { timestamp: '0x64' } as T; production = p; return [{ number: '0xb', calls: [{ status: '0x1', logs: [] }] }] as T; } }, 30_000_000n)
        .simulate(p9Action('crankBuy', EX, [TOKEN], 'buy', { token: TOKEN }), W, 10n);
    assert.ok(seen.length >= 2, `probe and recheck both asked (${seen.length})`);
    for (const probe of seen) assert.deepEqual(shape(probe), shape(production));
    const time = BigInt(((seen[0]![0] as { blockStateCalls: { blockOverrides: { time: string } }[] }).blockStateCalls[0]!.blockOverrides.time));
    assert.ok(time > BigInt(Math.floor(clock.now() / 1000) - 600), 'the probe time follows the wall clock (after the head)');
});
