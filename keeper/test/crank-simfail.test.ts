/** Day-one D1 item 2: a crank whose simulation fails twice in a row alerts (token, group, revert) and backs off. */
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
import type { ReceiptLike } from '../src/core/verify/index.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), ESC = a(2), EX = a(3);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: ESC, locker: a(5), quote: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: EX, router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };
function log(name: string, args: Record<string, unknown>): Log {
    const e = event('LaneExecutor', name), bare = e.inputs.filter(i => !i.indexed);
    return { address: EX, topics: encodeEventTopics({ abi: [e], eventName: name, args }) as Hex[], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])), blockNumber: '0xa' };
}
const REVERT: ReceiptLike = { status: '0x0', blockNumber: '0xb', logs: [], revert: '{"message":"execution reverted: BUCKET","data":"0x12"}' };
const PROVED: ReceiptLike = { status: '0x1', blockNumber: '0xb', logs: [log('Cranked', { token: TOKEN, group: 0, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n })] };

// Only crank group 0 is eligible (group 1 budget is zero), so each pass makes exactly one attempt.
const STATE = { block: 0n, launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], budgets: { burn: 10n, liquidity: 0n, lock: 0n }, minCrankRaw: 1n };

function build(receipt: () => ReceiptLike) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.state = async () => STATE as unknown as Awaited<ReturnType<P9Reader['state']>>;
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { return receipt(); } });
    return { s, store, planner };
}
const fired = (s: Store) => s.db.get<{ severity: string; payload: string; count: number }>("SELECT severity,payload,count FROM alerts WHERE key=? AND state='firing'", `reverted:${TOKEN}:0`);

test('first revert is silent backoff; the second in a row alerts with token, group and revert data', async () => {
    const f = build(() => REVERT);
    assert.deepEqual(await f.planner.cranks(launch, W, 1000n), [], 'reverting crank is not sent');
    assert.equal(fired(f.s), undefined, 'one failure does not alert');
    assert.equal(f.store.due(TOKEN, 0, 1009n), false, 'backed off, not re-simulated every block');
    assert.equal(f.store.due(TOKEN, 0, 1010n), true);

    assert.deepEqual(await f.planner.cranks(launch, W, 1010n), []);
    const alert = fired(f.s);
    assert.ok(alert, 'second consecutive failure alerts');
    const payload = JSON.parse(alert!.payload);
    assert.equal(payload.group, 0);
    assert.equal(payload.fails, 2);
    assert.equal(payload.verdict, 'reverted');
    assert.match(payload.revert, /BUCKET/);
    f.s.close();
});

test('a proving simulation clears the streak so the next isolated failure starts over', async () => {
    let outcome = REVERT;
    const f = build(() => outcome);
    await f.planner.cranks(launch, W, 1000n);   // fail 1
    outcome = PROVED;
    const sent = await f.planner.cranks(launch, W, 1010n);  // success clears the streak
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.kind, 'crankBuy');
    outcome = REVERT;
    await f.planner.cranks(launch, W, 1020n);   // a fresh single failure
    assert.equal(fired(f.s), undefined, 'streak reset: one post-success failure does not alert');
    f.s.close();
});
