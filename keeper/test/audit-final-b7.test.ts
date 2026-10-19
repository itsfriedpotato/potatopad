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
import { P9Module } from '../src/modules/p9/module.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import type { ReceiptLike } from '../src/core/verify/index.ts';
import { raiseAlert } from '../src/core/alerts/index.ts';
import { createLogger, Secret, registerSecret, _clearRegisteredSecrets } from '../src/core/log/index.ts';
import { registerUrlSecrets } from '../src/core/config/index.ts';
import { event } from '../src/modules/p9/abi.ts';
import { proveAction } from '../src/modules/p9/events.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), DESK = a(12), ROUTER = a(10);
const launch: Launch = { token: TOKEN, hook: a(4), escrow: a(2), locker: a(5), quote: a(6), poolId: ('0x' + '11'.repeat(32)) as Hex, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: a(3), router: ROUTER, creatorRegistry: a(11), desk: DESK, lineControl: a(13), quoteRegistry: a(14) };
const log = (name: string, args: Record<string, unknown>, address: Address = DESK, contract: 'TakeoverDesk' | 'LaneExecutor' = 'TakeoverDesk'): Log => {
    const e = event(contract, name), bare = e.inputs.filter(i => !i.indexed);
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

// ---------------------------------------------------------------- B6 #2: an older skipped-crank receipt never shortens a hold

test('B6 #2: a crank receipt from a block below the stored hold\'s block leaves p9_groups alone; a newer one moves it', async () => {
    const s = Store.open(':memory:'), store = new P9Store(s), EX = addresses.executor;
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    let stateReads = 0;
    reader.state = async () => { stateReads++; return { block: 0n, launchState: [0n, 0, 0, 0], bucketState: [0, 0, 0, 0n], bucketLevelsNow: [0n, 0n, 0n, 0n], budgets: { burn: 10n, liquidity: 0n }, minCrankRaw: 1n } as unknown as Awaited<ReturnType<P9Reader['state']>>; };
    const planner = new P9Planner(reader, store, addresses, [W], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 },
        { async simulate() { return { status: '0x1', blockNumber: '0x1', logs: [] }; } });
    const module = new P9Module(planner), buy = p9Action('crankBuy', EX, [TOKEN], `${TOKEN}:crankBuy`, { token: TOKEN });
    const hold = () => s.db.get<{ next_block: number; reason: string; hold_block: number | null }>('SELECT next_block,reason,hold_block FROM p9_groups WHERE token=? AND group_id=0', TOKEN)!;
    const skipped = (block: number, reason: number): ReceiptLike => ({ status: '0x1', blockNumber: '0x' + block.toString(16), logs: [
        log('CrankSkipped', { token: TOKEN, group: 0, reason }, EX, 'LaneExecutor'), log('CrankSkipped', { token: TOKEN, group: 1, reason }, EX, 'LaneExecutor')] });
    const cranked = (block: number): ReceiptLike => ({ status: '0x1', blockNumber: '0x' + block.toString(16), logs: [0, 1].map(group =>
        log('Cranked', { token: TOKEN, group, refTick: 0, anchorTickUp: 0, bucketCharge: 1n, bucketLevel: 2n }, EX, 'LaneExecutor')) });

    // A pass at block 200 holds the BUY group until 500 (BUCKET).
    planner.reschedule(TOKEN, 0, 3, 200n, 0n, 0n, 0n);
    store.schedule(TOKEN, 0, 500n, 'BUCKET', 200n);
    assert.deepEqual({ ...hold() }, { next_block: 500, reason: 'BUCKET', hold_block: 200 });
    // A ROOM skip receipt from block 150 (settled late) would schedule 151: ignored, and no state read for it.
    await module.receipt(buy, skipped(150, 2), launch);
    assert.deepEqual({ ...hold() }, { next_block: 500, reason: 'BUCKET', hold_block: 200 });
    assert.equal(stateReads, 0);
    // An older EXECUTED receipt is older evidence too.
    await module.receipt(buy, cranked(199), launch);
    assert.equal(hold().next_block, 500);
    // The same block, or a newer one, still moves it (the receipt is at least as new as the hold).
    await module.receipt(buy, skipped(200, 2), launch);
    assert.deepEqual({ ...hold() }, { next_block: 201, reason: 'ROOM: re-simulate after head/sell pressure', hold_block: 200 });
    await module.receipt(buy, cranked(210), launch);
    assert.deepEqual({ ...hold() }, { next_block: 220, reason: 'EXECUTED', hold_block: 210 });
    // A hold written before migration 021 has no hold_block: nothing to compare, the receipt applies as before.
    s.db.run('UPDATE p9_groups SET next_block=900, hold_block=NULL WHERE token=?', TOKEN);
    await module.receipt(buy, skipped(150, 2), launch);
    assert.equal(hold().next_block, 151);
    s.close();
});

// ---------------------------------------------------------------- B6 #3: alert payloads are scrubbed before they are stored

test('B6 #3: an alert payload quoting an RPC URL and a key is STORED redacted (and logged the same), not only sent redacted', () => {
    _clearRegisteredSecrets();
    try {
        const s = Store.open(':memory:'), lines: string[] = [];
        const KEY = 'qn' + 'K3yQ'.repeat(8), PRIV = '0x' + 'ab'.repeat(32), RPC = `https://paid-node.example.com/${KEY}/?apikey=${KEY}`;
        registerUrlSecrets([RPC]); // as config does for every KEEPER_RPC_URLS entry
        registerSecret('7700000000:BOT_TOKEN_SECRET_VALUE'); // a webhook bot token, registered by the webhook config
        raiseAlert(s, createLogger({ sink: l => lines.push(l) }), 'rpc:unreachable:test', 'critical', {
            error: `fetch failed: ${RPC} (timeout)`,
            unregistered: 'see https://other.example.org/v2/SECRETPATH?token=abc then retry',
            nested: { privateKey: PRIV, apiKey: 'plain-api-key-value', authorization: 'Bearer abcdefgh12345678', wrapped: new Secret('wrapped-secret-value') },
            note: 'webhook 7700000000:BOT_TOKEN_SECRET_VALUE refused',
            token: TOKEN, amount: 5n,
        }, 1_000);
        const stored = s.db.get<{ payload: string }>("SELECT payload FROM alerts WHERE key='rpc:unreachable:test'")!.payload;
        for (const leak of [KEY, PRIV, 'plain-api-key-value', 'abcdefgh12345678', 'wrapped-secret-value', 'BOT_TOKEN_SECRET_VALUE', 'SECRETPATH', 'token=abc', 'paid-node.example.com/q'])
            assert.ok(!stored.includes(leak), `stored payload leaks ${leak}: ${stored}`);
        const p = JSON.parse(stored);
        assert.equal(p.error, 'fetch failed: [redacted] (timeout)', 'a registered RPC URL is redacted whole');
        assert.equal(p.unregistered, 'see https://other.example.org/… then retry', 'an unregistered URL keeps its scheme and host only');
        assert.deepEqual(p.nested, { privateKey: '[redacted]', apiKey: '[redacted]', authorization: '[redacted]', wrapped: '[redacted]' });
        assert.equal(p.token, TOKEN, 'a P9 token address is not a secret');
        assert.equal(p.amount, '5');
        for (const leak of [KEY, PRIV, 'SECRETPATH']) assert.ok(!lines.join('\n').includes(leak));
        s.close();
    } finally { _clearRegisteredSecrets(); }
});
