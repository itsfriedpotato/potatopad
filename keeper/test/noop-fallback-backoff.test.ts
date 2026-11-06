/** Day-one D1 follow-up: while the eth_call fallback is active, a silent-no-op crank is backed off, not re-sent. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import type { ActionSimulator } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { event } from '../src/modules/p9/abi.ts';
import type { ReceiptLike } from '../src/core/verify/index.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), ESC = a(2), EX = a(3);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: ESC, locker: a(5), quote: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: EX, router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };
const buyAction = p9Action('crankBuy', EX, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN });
function crankedLog(): Log {
    const e = event('LaneExecutor', 'Cranked'), bare = e.inputs.filter(i => !i.indexed);
    const args: Record<string, unknown> = { token: TOKEN, group: 0, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n };
    return { address: EX, topics: encodeEventTopics({ abi: [e], eventName: 'Cranked', args }) as Hex[], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])), blockNumber: '0xa' };
}
// Only crank group 0 is eligible (group 1 budget is zero); each cranks() pass makes one attempt.
const STATE = { block: 0n, launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], budgets: { burn: 10n, liquidity: 0n }, minCrankRaw: 1n };

/** A simulator whose fallback flag and returned receipt are controllable. */
class FakeSim implements ActionSimulator {
    fallbackActive = false;
    receipt: ReceiptLike = { status: '0x1', blockNumber: '0xb', logs: [], fallback: true };
    async simulate(): Promise<ReceiptLike> { return this.receipt; }
}
function build() {
    const s = Store.open(':memory:'), store = new P9Store(s), sim = new FakeSim();
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.state = async () => STATE as unknown as Awaited<ReturnType<P9Reader['state']>>;
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, sim);
    return { s, store, sim, planner, module: new P9Module(planner) };
}
const noop = (block: number): ReceiptLike => ({ status: '0x1', blockNumber: '0x' + block.toString(16), logs: [] });
const fired = (s: Store) => s.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key=? AND state='firing'", `silent-noop:p9-fallback:${TOKEN}:crankBuy`);
const produces = async (p: P9Planner, block: bigint) => (await p.cranks(launch, W, block)).some(x => x.kind === 'crankBuy');

test('(a) in fallback mode a repeated no-op crank is not re-sent until its backoff expires, and alerts with the count', async () => {
    const f = build();
    f.sim.fallbackActive = true;
    assert.equal(await produces(f.planner, 1000n), true, 'first pass attempts the crank');

    // Its on-chain receipt is a silent no-op: record a backoff of K=10 blocks and alert (count 1).
    await f.module.receipt(buyAction, noop(1000), launch);
    const alert1 = fired(f.s);
    assert.ok(alert1, 'silent no-op in fallback mode alerts');
    assert.equal(JSON.parse(alert1!.payload).count, 1);
    assert.equal(JSON.parse(alert1!.payload).kind, 'crankBuy');

    // Not re-sent until block + 10 (the group rate window).
    assert.equal(await produces(f.planner, 1009n), false, 'held off within the backoff window');
    assert.equal(await produces(f.planner, 1010n), true, 're-attempted once the backoff expires');

    // A second no-op doubles the backoff to 20 blocks (count 2).
    await f.module.receipt(buyAction, noop(1010), launch);
    assert.equal(JSON.parse(fired(f.s)!.payload).count, 2);
    assert.equal(await produces(f.planner, 1029n), false, 'doubled window still holding');
    assert.equal(await produces(f.planner, 1030n), true);

    // A proving receipt clears the streak.
    await f.module.receipt(buyAction, { status: '0x1', blockNumber: '0x40a', logs: [crankedLog()] }, launch);
    assert.equal(f.store.noopBackoffDue(TOKEN, 'crankBuy', 0n), true, 'proved receipt cleared the backoff');
    f.s.close();
});

test('(b) outside fallback mode the backoff is neither recorded nor consulted', async () => {
    const f = build();
    f.sim.fallbackActive = false;
    f.sim.receipt = { status: '0x1', blockNumber: '0xb', logs: [crankedLog()] }; // real simulateV1 would prove

    // A silent no-op receipt records NOTHING outside fallback mode, and raises no fallback alert.
    await f.module.receipt(buyAction, noop(1000), launch);
    assert.equal(fired(f.s), undefined, 'no fallback alert outside fallback mode');
    assert.equal(f.store.noopBackoffDue(TOKEN, 'crankBuy', 0n), true);

    // Even a pre-existing (stale) backoff record is ignored when not in fallback mode: the crank still attempts.
    f.store.recordNoopBackoff(TOKEN, 'crankBuy', 1_000_000n, 10n);
    assert.equal(f.store.noopBackoffDue(TOKEN, 'crankBuy', 1000n), false, 'record exists and is in-window');
    assert.equal(await produces(f.planner, 1000n), true, 'normal mode ignores the backoff and re-sends');
    f.s.close();
});

function skippedLog(reason: number): Log {
    const e = event('LaneExecutor', 'CrankSkipped'), bare = e.inputs.filter(i => !i.indexed);
    const args: Record<string, unknown> = { token: TOKEN, group: 0, reason };
    return { address: EX, topics: encodeEventTopics({ abi: [e], eventName: 'CrankSkipped', args }) as Hex[], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])), blockNumber: '0xa' };
}

test('(c) AF-21: in fallback mode a receipt with a skip reason (ROOM, BUCKET) counts as a no-op and is backed off', async () => {
    for (const [reason, name] of [[2, 'ROOM'], [3, 'BUCKET']] as const) {
        const f = build();
        f.sim.fallbackActive = true;
        assert.equal(await produces(f.planner, 1000n), true, `${name}: first pass attempts the crank`);
        await f.module.receipt(buyAction, { status: '0x1', blockNumber: '0x3e8', logs: [skippedLog(reason)] }, launch);
        const alert = fired(f.s);
        assert.ok(alert, `${name}: a skipped crank in fallback mode alerts`);
        assert.equal(JSON.parse(alert!.payload).count, 1);
        assert.equal(JSON.parse(alert!.payload).skipReason, reason);
        // The skip's own reschedule is one block for both here; the no-op backoff (rate window, 10 blocks) holds it.
        assert.equal(await produces(f.planner, 1001n), false, `${name}: not re-sent on the next block`);
        assert.equal(await produces(f.planner, 1009n), false, `${name}: held off within the backoff window`);
        assert.equal(await produces(f.planner, 1010n), true, `${name}: re-attempted once the backoff expires`);
        await f.module.receipt(buyAction, { status: '0x1', blockNumber: '0x3f2', logs: [skippedLog(reason)] }, launch);
        assert.equal(JSON.parse(fired(f.s)!.payload).count, 2, `${name}: a repeated skip doubles the backoff`);
        assert.equal(await produces(f.planner, 1029n), false);
        f.s.close();
    }
    // Outside fallback mode a skip only reschedules (the simulation sees the skip itself); no backoff, no alert.
    const g = build();
    await g.module.receipt(buyAction, { status: '0x1', blockNumber: '0x3e8', logs: [skippedLog(2)] }, launch);
    assert.equal(fired(g.s), undefined);
    assert.equal(g.store.noopBackoffDue(TOKEN, 'crankBuy', 1001n), true);
    g.s.close();
});
