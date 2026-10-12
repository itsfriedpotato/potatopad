/**
 * KEEP-36 (Portal 9 audit 2026-10-07): outer retries and receipt polls must honour the RPC deadline. findFirst asked
 * every endpoint with a full timeout each (n hung endpoints = n × timeout inside the lane's serial section), and a
 * multicall chunk retried a whole failover 3 times.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcPool } from '../src/core/rpc/pool.ts';
import { TransportError } from '../src/core/rpc/transport.ts';
import type { Transport } from '../src/core/rpc/transport.ts';
import { AllEndpointsFailed } from '../src/core/rpc/errors.ts';
import { MulticallReader } from '../src/core/rpc/multicall.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { FakeClock } from './fakes/arc.ts';

const URLS = ['https://a.test/rpc', 'https://b.test/rpc', 'https://c.test/rpc'];
function net(clock: FakeClock, hung: () => Set<string>) {
    const transport: Transport = async (url, body, timeoutMs) => {
        const r = JSON.parse(body) as { id: number; method: string };
        if (hung().has(url)) { clock.advance(timeoutMs); throw new TransportError('timeout', 'no answer'); }
        clock.advance(20);
        const result = r.method === 'eth_chainId' ? '0x13b2' : r.method === 'eth_blockNumber' ? '0x64' : r.method === 'eth_getTransactionReceipt' ? null : undefined;
        return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: r.id, ...(result !== undefined || r.method === 'eth_getTransactionReceipt' ? { result } : { error: { code: -32601, message: 'no' } }) }) };
    };
    return new RpcPool({ chainId: 5042, endpoints: URLS.map((url, priority) => ({ url, priority, canSend: false })), transport,
        timeoutMs: 15_000, deadlineMs: 20_000, now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
}

test('findFirst never runs past the RPC deadline: two hung endpoints of three cost at most the deadline', async () => {
    const clock = new FakeClock();
    let hang = new Set<string>();
    const pool = net(clock, () => hang);
    await pool.start();
    hang = new Set(URLS.slice(0, 2));
    const t0 = clock.now();
    const out = await pool.findFirst('eth_getTransactionReceipt', ['0x' + 'ab'.repeat(32)]).then(r => r, e => e);
    const spent = clock.now() - t0;
    assert.ok(spent <= 20_000 + 100, `one receipt poll took ${spent} ms (deadline 20,000; before KEEP-36: 30,000+)`);
    assert.ok(out instanceof AllEndpointsFailed, 'the third endpoint was not asked in time: unavailable this tick, retried next');
});

test('a requireAll negative stays inconclusive when the deadline left an endpoint unasked', async () => {
    const clock = new FakeClock();
    let hang = new Set<string>();
    const pool = net(clock, () => hang);
    await pool.start();
    hang = new Set(URLS.slice(0, 2)); // a: 15 s, b: the 5 s left, c: not asked
    const t0 = clock.now();
    const out = await pool.findFirst('eth_getTransactionReceipt', ['0x' + 'cd'.repeat(32)], { requireAll: true }).catch(e => e);
    assert.ok(out instanceof AllEndpointsFailed, 'an endpoint left unasked by the deadline is not a "no"');
    assert.ok(clock.now() - t0 <= 20_100);
});

test('a multicall chunk does not retry a failover that already spent the deadline; a malformed answer is retried', async () => {
    let calls = 0;
    const down = new MulticallReader({ async request() { calls++; throw new AllEndpointsFailed('eth_call', [], 'every endpoint failed 4 rounds'); } }, '0x' + '11'.repeat(20) as `0x${string}`);
    await assert.rejects(down.read([{ target: '0x' + '22'.repeat(20) as `0x${string}`, data: '0x' }], 1), AllEndpointsFailed);
    assert.equal(calls, 1, 'before KEEP-36: 3 full failovers (3 × the deadline)');
    calls = 0;
    const garbled = new MulticallReader({ async request() { calls++; return '0x00'; } }, '0x' + '11'.repeat(20) as `0x${string}`);
    await assert.rejects(garbled.read([{ target: '0x' + '22'.repeat(20) as `0x${string}`, data: '0x' }], 1));
    assert.equal(calls, 3);
});
