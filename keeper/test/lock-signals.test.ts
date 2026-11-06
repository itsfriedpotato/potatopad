/** Day-one D1 item 3: every LockDeferred event, and any lockPending > 0, raises an alert. Opaque signals only. */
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
function lockDeferredLog(): Log {
    const e = event('LaneExecutor', 'LockDeferred'), bare = e.inputs.filter(i => !i.indexed);
    const args: Record<string, unknown> = { token: TOKEN, quoteSpent: 1n, tokensDeferred: 2n, tokensPending: 3n };
    return { address: EX, topics: encodeEventTopics({ abi: [e], eventName: 'LockDeferred', args }) as Hex[], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])), blockNumber: '0xa' };
}
// No crank group is eligible (all budgets zero); only the lockPending/retryLock branch runs.
const state = (lockPending: bigint) => ({ block: 0n, launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n, lockPending], bucketLevelsNow: [0n, 0n, 0n, 0n], budgets: { burn: 0n, liquidity: 0n, lock: 0n }, minCrankRaw: 1n });

function build(lockPending: bigint, receipt: ReceiptLike) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.state = async () => state(lockPending) as unknown as Awaited<ReturnType<P9Reader['state']>>;
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { return receipt; } });
    return { s, store, planner };
}
const fired = (s: Store, key: string) => s.db.get<{ severity: string; payload: string }>("SELECT severity,payload FROM alerts WHERE key=? AND state='firing'", key);

test('lockPending > 0 and a LockDeferred in the retry simulation both alert; the vault is not sent', async () => {
    const f = build(5n, { status: '0x0', blockNumber: '0xb', logs: [lockDeferredLog()] });
    const out = await f.planner.cranks(launch, W, 1000n);
    assert.equal(out.length, 0, 'a deferring vault is not sent');
    const pending = fired(f.s, `lock-pending:${TOKEN}`);
    assert.ok(pending, 'lockPending > 0 alerts');
    assert.equal(JSON.parse(pending!.payload).lockPending, '5');
    assert.ok(fired(f.s, `lock-deferred:${TOKEN}`), 'LockDeferred event alerts');
    f.s.close();
});

test('lockPending back to 0 resolves the standing alert and raises nothing', async () => {
    const f = build(5n, { status: '0x0', blockNumber: '0xb', logs: [lockDeferredLog()] });
    await f.planner.cranks(launch, W, 1000n);
    assert.ok(fired(f.s, `lock-pending:${TOKEN}`));
    // lockPending cleared on a later pass.
    f.planner.reader.state = async () => state(0n) as unknown as Awaited<ReturnType<P9Reader['state']>>;
    await f.planner.cranks(launch, W, 1010n);
    assert.equal(fired(f.s, `lock-pending:${TOKEN}`), undefined, 'cleared lock resolves the alert');
    f.s.close();
});
