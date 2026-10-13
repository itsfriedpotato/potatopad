/**
 * KEEP-34 (Portal 9 audit 2026-10-07): a lagging endpoint's "header not found" (a data-less -32000, the same shape as a
 * geth revert without reason) must fail over, not be taken as a deterministic revert that isolates a Portal 9 launch.
 * Classified structurally (no message text is read): a call pinned ABOVE the answering endpoint's known head.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RpcPool } from '../src/core/rpc/pool.ts';
import type { Transport } from '../src/core/rpc/transport.ts';
import { AllEndpointsFailed, DeterministicRpcError, EndpointFailure, deterministicKind, pinnedBlock } from '../src/core/rpc/errors.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { FakeClock } from './fakes/arc.ts';

const CHAIN = 5042, HEAD = 1_000_000, hex = (n: number) => '0x' + n.toString(16);
const A = 'https://a.test/rpc', B = 'https://b.test/rpc';
type Rpc = { id: number; method: string; params: unknown[] };
/** A node at `head()` that answers a data-less -32000 ("header not found") for a call pinned above its head. */
function node(head: () => number, revertAt?: number) {
    return (r: Rpc) => {
        if (r.method === 'eth_chainId') return { result: hex(CHAIN) };
        if (r.method === 'eth_blockNumber') return { result: hex(head()) };
        if (r.method === 'eth_call') {
            const at = parseInt(r.params[1] as string, 16);
            if (at > head()) return { error: { code: -32000, message: 'header not found' } };
            if (at === revertAt) return { error: { code: -32000, message: 'execution reverted' } };
            return { result: '0x' + '00'.repeat(31) + '2a' };
        }
        return { error: { code: -32601, message: 'method not found' } };
    };
}
function pool(clock: FakeClock, nodes: Record<string, (r: Rpc) => unknown>, deadlineMs?: number, timeoutMs = 5_000) {
    const transport: Transport = async (url, body) => {
        const r = JSON.parse(body) as Rpc;
        clock.advance(20);
        return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: r.id, ...(nodes[url]!(r) as object) }) };
    };
    return new RpcPool({ chainId: CHAIN, endpoints: [{ url: A, priority: 0, canSend: false }, { url: B, priority: 1, canSend: false }],
        transport, timeoutMs, ...(deadlineMs ? { deadlineMs } : {}), now: clock.now, sleep: clock.sleep, random: () => 0.5, logger: nullLogger });
}

test('pinnedBlock reads the block parameter of execution methods only', () => {
    assert.equal(pinnedBlock('eth_call', [{}, '0x10']), 16);
    assert.equal(pinnedBlock('eth_simulateV1', [{}, '0xf4240']), 1_000_000);
    assert.equal(pinnedBlock('eth_call', [{}, 'latest']), undefined);
    assert.equal(pinnedBlock('eth_getBalance', ['0x1', '0x10']), undefined);
    const f = (behind: boolean) => new EndpointFailure('rpc-error', 'a', '-32000', { rpcCode: -32000, behind });
    assert.equal(deterministicKind('eth_call', f(false)), 'revert', 'a data-less revert at a block the node has stays deterministic (D-3)');
    assert.equal(deterministicKind('eth_call', f(true)), undefined, 'above its head: the endpoint may lag, fail over');
});

test('every endpoint behind the pinned block: unavailable (retried next pass), not a deterministic revert', async () => {
    const clock = new FakeClock(), LAG = HEAD - 50;
    const p = pool(clock, { [A]: node(() => LAG), [B]: node(() => LAG) });
    await p.start();
    const err = await p.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, hex(HEAD)]).then(() => undefined, e => e);
    assert.ok(err instanceof AllEndpointsFailed, String(err));
    assert.ok(!(err instanceof DeterministicRpcError), 'before KEEP-34 this was DeterministicRpcError(revert): the launch was isolated');
});

test('a lagging node that catches up within the call answers after failover; a real revert stays deterministic', async () => {
    const clock = new FakeClock(), start = clock.now(), LAG = HEAD - 3;
    // A catches up 600 ms after start (between failover rounds); B stays behind.
    const p = pool(clock, { [A]: node(() => (clock.now() - start > 600 ? HEAD : LAG)), [B]: node(() => LAG) });
    await p.start();
    assert.equal(await p.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, hex(HEAD)]), '0x' + '00'.repeat(31) + '2a');
    const q = pool(new FakeClock(), { [A]: node(() => HEAD, HEAD - 1), [B]: node(() => HEAD, HEAD - 1) });
    await q.start();
    await assert.rejects(q.request('eth_call', [{}, hex(HEAD - 1)]), (e: unknown) => e instanceof DeterministicRpcError && e.kind === 'revert');
});

test('R2-K-7: a real data-less revert is never turned into AllEndpointsFailed by an endpoint whose RECORDED head is stale (fresh head read first)', async () => {
    const clock = new FakeClock();
    let tip = HEAD - 100, failABlockNumber = 0;
    const a = node(() => tip, HEAD - 1), b = node(() => tip, HEAD - 1);
    // A answers one eth_blockNumber with a transient error, so the pool learns the new tip from B only: A's recorded
    // head stays at the start value though A is not lagging (it has the block and answers the revert at it).
    // A 1.5 s deadline: the retry rounds (0.5 + 1 + 2 s of backoff) the stale head used to cause end as AllEndpointsFailed.
    const p = pool(clock, { [A]: r => r.method === 'eth_blockNumber' && failABlockNumber-- > 0 ? { error: { code: -32603, message: 'internal' } } : a(r), [B]: b }, 1_500, 1_000);
    await p.start();
    tip = HEAD;
    failABlockNumber = 1;
    assert.equal(await p.blockNumber(), HEAD);
    const err = await p.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, hex(HEAD - 1)]).then(() => undefined, e => e);
    assert.ok(err instanceof DeterministicRpcError && err.kind === 'revert', `a deterministic revert, got ${String(err)}`);
    assert.ok(err.attempts.length <= 2, `decided in one round (${err.attempts.length} attempts)`);
});

test('R2-K-7: a node truly behind the pinned block still fails over after the fresh head read (KEEP-34 kept)', async () => {
    const clock = new FakeClock(), start = clock.now();
    const p = pool(clock, { [A]: node(() => HEAD - 5), [B]: node(() => (clock.now() - start > 600 ? HEAD : HEAD - 5)) });
    await p.start();
    assert.equal(await p.request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x' }, hex(HEAD)]), '0x' + '00'.repeat(31) + '2a', 'failed over until a node had the block');
});
