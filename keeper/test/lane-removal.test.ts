/**
 * Keeper follow-up Part A (LANE_REMOVAL.md §6): Portal 9 has no LOCK lane. BUY = burn only, bucketState is a 4-tuple,
 * no retryLock, no lock-pending / lock-deferred signals. Replaces test/lock-signals.test.ts (D1 item 3, retired).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, encodeFunctionResult, toEventSelector, toFunctionSelector } from 'viem';
import type { Abi, AbiFunction, Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { raiseAlert } from '../src/core/alerts/index.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { abis, vendored, event } from '../src/modules/p9/abi.ts';
import { applyDelta } from '../src/modules/p9/abi-delta.ts';
import { ACTION_EVENTS } from '../src/modules/p9/events.ts';
import { P9_GROUPS } from '../src/modules/p9/receipts.ts';
import type { ReceiptLike } from '../src/core/verify/index.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), ESC = a(2), EX = a(3);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: ESC, locker: a(5), quote: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: EX, router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };
const fn = (abi: Abi, name: string) => abi.find(i => i.type === 'function' && i.name === name) as AbiFunction | undefined;
const names = (abi: Abi) => abi.map(i => `${i.type}:${'name' in i ? i.name : ''}`);

test('the keeper ABI has no lock lane: retryLock, lockVault, LOCK_VAULT_GAS, Locked, LockDeferred, InsufficientGasForVault are gone', () => {
    for (const gone of ['function:retryLock', 'function:lockVault', 'function:LOCK_VAULT_GAS', 'event:Locked', 'event:LockDeferred', 'error:InsufficientGasForVault']) {
        assert.ok(names(vendored.LaneExecutor).includes(gone), `vendored still has ${gone} (the delta removes something real)`);
        assert.ok(!names(abis.LaneExecutor).includes(gone), `keeper ABI drops ${gone}`);
    }
    assert.throws(() => event('LaneExecutor', 'LockDeferred'), /unknown event/);
    const ctor = abis.LaneExecutor.find(i => i.type === 'constructor') as { inputs: readonly { type: string }[] };
    assert.equal(ctor.inputs.length, 3, 'constructor (poolManager, positionManager, deployer)');
    assert.equal(fn(abis.LaneExecutor, 'bucketState')!.outputs.map(o => o.type).join(), 'uint32,uint32,uint32,uint64');
    assert.equal(fn(abis.Escrow, 'alloc')!.outputs[0]!.type, 'uint16[4]');
    // alloc() and bucketState keep their selectors; only the returned tuples are shorter (LANE_REMOVAL.md §6).
    for (const [c, n] of [['LaneExecutor', 'bucketState'], ['Escrow', 'alloc']] as const)
        assert.equal(toFunctionSelector(fn(abis[c], n)!), toFunctionSelector(fn(vendored[c], n)!));
});

test('lane-removal selectors and topics equal LANE_REMOVAL.md §6 (written by hand, checked against the doc)', () => {
    assert.equal(toEventSelector(event('Portal', 'Launched')), '0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c');
    assert.equal(toEventSelector(event('Escrow', 'Bound')), '0x4e3e21a314cd47ce8f9b195ddaa43f8c014292650ad828504ddab09f639bb02e');
    assert.equal(toFunctionSelector(fn(abis.Portal, 'previewTerms')!), '0x78a639da');
    assert.equal(toFunctionSelector(fn(abis.Escrow, 'bind')!), '0x81fdf1fe');
});

test('a delta that removes an item the vendored ABI lacks is refused (no silent drift)', () => {
    assert.throws(() => applyDelta(vendored.Token, { remove: ['function:retryLock'], put: [] }), /does not have/);
});

test('retryLock is not an action, and the launch group holds only the cranks and the treasury push', () => {
    assert.equal(Object.hasOwn(ACTION_EVENTS, 'retryLock'), false);
    assert.deepEqual(P9_GROUPS.launch, ['crankBuy', 'crankLiquidity', 'pushTreasury']);
});

test('state() decodes the 4-tuple bucketState and never reads laneBudget(4)', async () => {
    const lanes: bigint[] = [];
    const rpc = { async request<T>(_m: string, p: unknown[] = []): Promise<T> {
        const call = p[0] as { to: Address; data: Hex };
        const abi = call.to === ESC ? abis.Escrow : abis.LaneExecutor;
        const d = decodeFunctionData({ abi, data: call.data });
        if (d.functionName === 'laneBudget') lanes.push(d.args![0] as bigint);
        const result = d.functionName === 'laneBudget' ? 7n : d.functionName === 'minCrankRaw' ? 1n : d.functionName === 'launchState' ? [0n, 0, 0, 0]
            : d.functionName === 'bucketState' ? [5, 6, 7, 8n] : [0n, 0n, 0n, 0n];
        return encodeFunctionResult({ abi, functionName: d.functionName, result }) as T;
    } };
    const s = await new P9Reader(rpc).state(EX, launch, 10n);
    assert.deepEqual(lanes.map(Number).sort(), [1, 3]);
    assert.deepEqual(s.bucketState, [5, 6, 7, 8n]);
    assert.deepEqual(Object.keys(s.budgets).sort(), ['burn', 'liquidity']);
});

function build(budgets: { burn: bigint; liquidity: bigint }, simulated: string[]) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.state = async () => ({ block: 0n, launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], budgets, minCrankRaw: 10n }) as unknown as Awaited<ReturnType<P9Reader['state']>>;
    const receipt: ReceiptLike = { status: '0x0', blockNumber: '0xb', logs: [] };
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate(action) { simulated.push(action.kind); return receipt; } });
    return { s, planner };
}

test('BUY budget is the burn lane alone: below minCrankRaw no crankBuy is simulated; at it, one is', async () => {
    const low: string[] = [];
    const f = build({ burn: 9n, liquidity: 0n }, low);
    await f.planner.cranks(launch, W, 1000n);
    assert.deepEqual(low, [], 'burn 9 < minCrankRaw 10: nothing to crank, and no retryLock simulated');
    f.s.close();
    const ok: string[] = [];
    const g = build({ burn: 10n, liquidity: 0n }, ok);
    await g.planner.cranks(launch, W, 1000n);
    assert.deepEqual(ok, ['crankBuy']);
    assert.equal(g.s.db.get("SELECT key FROM alerts WHERE key LIKE 'lock-%'"), undefined, 'no lock signal is ever raised');
    g.s.close();
});

test('lock-pending / lock-deferred alerts left firing by a pre-follow-up build are retired at startup; others are kept', () => {
    const s = Store.open(':memory:');
    raiseAlert(s, nullLogger, `lock-pending:${TOKEN}`, 'warn', { token: TOKEN }, 1);
    raiseAlert(s, nullLogger, `lock-deferred:${TOKEN}`, 'warn', { token: TOKEN }, 1, { event: true });
    raiseAlert(s, nullLogger, `reverted:${TOKEN}:0`, 'warn', { token: TOKEN }, 1, { event: true });
    new P9Planner(new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9)), new P9Store(s), addresses, [W],
        { floorRaw: {}, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('unused'); } });
    const state = (k: string) => s.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', k)!.state;
    assert.equal(state(`lock-pending:${TOKEN}`), 'resolved');
    assert.equal(state(`lock-deferred:${TOKEN}`), 'resolved');
    assert.equal(state(`reverted:${TOKEN}:0`), 'firing');
    s.close();
});
