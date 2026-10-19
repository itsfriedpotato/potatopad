/** P9 audit final, phase 2, run B7: the keeper synced to contracts 45f3f996 (run A5c build) and B6's leftovers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { event } from '../src/modules/p9/abi.ts';
import { proveAction } from '../src/modules/p9/events.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), DESK = a(12), ROUTER = a(10);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: a(2), locker: a(5), quote: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: a(3), router: ROUTER, creatorRegistry: a(11), desk: DESK, lineControl: a(13), quoteRegistry: a(14) };
const log = (name: string, args: Record<string, unknown>, address: Address = DESK): Log => {
    const e = event('TakeoverDesk', name), bare = e.inputs.filter(i => !i.indexed);
    return { address, topics: encodeEventTopics({ abi: [e], eventName: name, args }) as Hex[], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])) };
};

function planner(reads: Record<string, unknown>) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>): Promise<T> => {
        const v = reads[name];
        return (typeof v === 'function' ? (v as (x: readonly unknown[]) => unknown)(args) : v) as T;
    };
    return { s, p: new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } }) };
}

// ---------------------------------------------------------------- 2e: TakeoverDesk REJECTED (AF-102)

test('AF-102: a REJECTED application\'s fee goes to routerFeesOwed; withdrawRouterFees is planned for it and proved by the larger amount', async () => {
    const DEPOSIT = 1_000n, FEE = 250_000_000n; // 250 USDC: the fee a rejected round now costs
    // Only a rejection happened: the deposit was credited to the applicant, the fee owed to the router.
    const f = planner({ routerFeesOwed: FEE });
    const actions = await f.p.singletonActions(100n);
    assert.deepEqual(actions.map(x => x.kind), ['withdrawRouterFees']);
    assert.deepEqual(actions[0]!.targets, ['desk:routerFees']);
    // The proof names no amount: whatever routerFeesOwed holds (approved fees plus rejected fees) is proved.
    const input = { action: 'withdrawRouterFees' as const, emitter: DESK, match: {} };
    assert.equal(proveAction(input, '0x1', [log('RouterFeesWithdrawn', { router: ROUTER, amount: FEE + 3n * FEE })]), 'proved');
    assert.equal(proveAction(input, '0x1', []), 'no-proof', 'routerFeesOwed == 0 is a silent return');
    // A refund is the applicant's to withdraw: no keeper action claims, expects or counts it.
    assert.equal(proveAction(input, '0x1', [log('RefundCredited', { applicant: a(7), asset: TOKEN, amount: DEPOSIT })]), 'no-proof');
    f.s.close();
    assert.equal((await planner({ routerFeesOwed: 0n }).p.singletonActions(100n)).length, 0);
});

test('AF-102: only a PENDING application past its lapse is expired; REJECTED, EXPIRED and CANCELLED are left alone', async () => {
    const apps: Record<string, { token: Address; appliedAt: bigint; status: number; snap: { lapse: bigint } }> = {
        '1': { token: TOKEN, appliedAt: 0n, status: 1, snap: { lapse: 10n } }, // PENDING, lapsed
        '2': { token: TOKEN, appliedAt: 0n, status: 3, snap: { lapse: 10n } }, // REJECTED
        '3': { token: TOKEN, appliedAt: 0n, status: 4, snap: { lapse: 10n } }, // EXPIRED
        '4': { token: TOKEN, appliedAt: 0n, status: 5, snap: { lapse: 10n } }, // CANCELLED
    };
    const f = planner({ pendingOf: [1n, 2n, 3n, 4n], applicationOf: (args: readonly unknown[]) => apps[String(args[0])] });
    const out = await f.p.desk(launch, 100n, 1_000n);
    assert.deepEqual(out.map(x => x.targets[0]), ['desk:expire:1']);
    f.s.close();
});
