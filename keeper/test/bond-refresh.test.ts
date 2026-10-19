/** Day-one D1 item 1: QuoteRegistry.refreshBondPrice insurance duty. Synthetic reads only; DEFAULTS OFF. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics } from 'viem';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import type { P9Policy } from '../src/modules/p9/planner.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { abis, event } from '../src/modules/p9/abi.ts';
import { p9Verifier, verifyP9 } from '../src/modules/p9/receipts.ts';
import { proveAction } from '../src/modules/p9/events.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const W = a(99), TOKEN = a(1), HOOK = a(4), QUOTE = a(6);
const launch: Launch = { token: TOKEN, hook: HOOK, escrow: a(2), locker: a(5), quote: QUOTE, poolId: ('0x' + '11'.repeat(32)) as `0x${string}`, positionId: 1n, tickStart: -1, tickBond: 1, tokenIsToken0: true };
const addresses = { executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14) };

/** reads: canned view values keyed by function name (isUsd, bonded, bondTickLive, effectiveRefTick, BOND_NEAR_TICKS). */
function planner(bondRefresh: P9Policy['bondRefresh'], reads: Record<string, unknown>) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.call = async <T>(...[_c, _to, name]: Parameters<P9Reader['call']>): Promise<T> => reads[name] as T;
    const policy: P9Policy = { floorRaw: { [QUOTE]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2, bondRefresh };
    return { s, store, p: new P9Planner(reader, store, addresses, [W], policy, { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } }) };
}
const NEAR = { isUsd: false, bonded: false, bondTickLive: [100, 7n], effectiveRefTick: 95, BOND_NEAR_TICKS: 10n };

test('duty emits one refreshBondPrice for a non-USD, unbonded, near-bond launch and respects the cadence', async () => {
    const f = planner({ cadenceBlocks: 100n }, NEAR);
    const out = await f.p.bondRefresh(launch, 1000n);
    assert.equal(out.length, 1);
    const action = out[0]!;
    assert.equal(action.kind, 'refreshBondPrice');
    assert.equal(action.to, addresses.quoteRegistry);
    assert.deepEqual(action.targets, [`registry:refreshBondPrice:${QUOTE}`]);
    const decoded = decodeFunctionData({ abi: abis.QuoteRegistry, data: action.data });
    assert.equal(decoded.functionName, 'refreshBondPrice');
    assert.equal(String(decoded.args![0]).toLowerCase(), QUOTE);
    // Scheduled under 120 blocks: due again only at block + cadence, not before.
    assert.equal(f.store.bondRefreshDue(QUOTE, 1099n), false);
    assert.equal(f.store.bondRefreshDue(QUOTE, 1100n), true);
    assert.equal((await f.p.bondRefresh(launch, 1099n)).length, 0, 'cadence floor blocks a second emit in-window');
    f.s.close();
});

test('duty is OFF by default (no policy) and for every disqualifying signal', async () => {
    assert.equal((await planner(undefined, NEAR).p.bondRefresh(launch, 1000n)).length, 0, 'disabled: no policy');
    assert.equal((await planner({ cadenceBlocks: 100n }, { ...NEAR, isUsd: true }).p.bondRefresh(launch, 1000n)).length, 0, 'USD quote');
    assert.equal((await planner({ cadenceBlocks: 100n }, { ...NEAR, bonded: true }).p.bondRefresh(launch, 1000n)).length, 0, 'already bonded');
    assert.equal((await planner({ cadenceBlocks: 100n }, { ...NEAR, effectiveRefTick: 80 }).p.bondRefresh(launch, 1000n)).length, 0, 'tick 20 away, outside the 10-tick near band');
});

test('J10 (AF-100): a launch-block buy past the bond is not a latch; the duty reads bonded() and never infers it from the tick', async () => {
    // The opening buy left the pool past the bond tick (100) but nothing latched: the launch never latches and the launch
    // block's public swaps do not either; the next block's first public swap does. Until the hook says bonded, the
    // launch is unbonded to the keeper whatever its tick.
    const reads: string[] = [];
    const f = planner({ cadenceBlocks: 100n }, { ...NEAR, effectiveRefTick: 105 });
    const call = f.p.reader.call;
    f.p.reader.call = async <T>(...args: Parameters<P9Reader['call']>): Promise<T> => { reads.push(args[2]); return call(...args) as Promise<T>; };
    assert.equal((await f.p.bondRefresh(launch, 1000n)).length, 1, 'past the bond, within the band, not bonded: still refreshed');
    assert.ok(reads.includes('bonded'));
    assert.equal((await planner({ cadenceBlocks: 100n }, { ...NEAR, effectiveRefTick: 105, bonded: true }).p.bondRefresh(launch, 1000n)).length, 0, 'latched (next block): no refresh');
    // Far past the bond (outside BOND_NEAR_TICKS) is unchanged by J10: the band rule, as for any large public swap.
    assert.equal((await planner({ cadenceBlocks: 100n }, { ...NEAR, effectiveRefTick: 200 }).p.bondRefresh(launch, 1000n)).length, 0);
    assert.ok(!abis.Portal.some(i => i.type === 'error' && i.name === 'BundleCrossedTheBond'), 'AF-100: the error left the Portal');
});

test('config switch defaults OFF; enabling is config-only and the cadence must stay under 120 blocks', () => {
    const base = {
        rpc: { async request<T>() { return '0x0' as T; } }, store: Store.open(':memory:'), wallets: [W], maxGas: 1_000_000n,
        params: { portal: a(9), executor: a(3), router: a(10), creatorRegistry: a(11), desk: a(12), lineControl: a(13), quoteRegistry: a(14), deploymentBlock: '0', floorRaw: { [QUOTE]: '1' } } as Record<string, unknown>,
    };
    assert.equal(createP9Runtime({ ...base, params: { ...base.params } }).module.planner.policy.bondRefresh, undefined, 'absent => OFF');
    assert.equal(createP9Runtime({ ...base, params: { ...base.params, bondRefresh: { enabled: false } } }).module.planner.policy.bondRefresh, undefined, 'enabled:false => OFF');
    const on = createP9Runtime({ ...base, params: { ...base.params, bondRefresh: { enabled: true } } }).module.planner.policy.bondRefresh;
    assert.equal(on?.cadenceBlocks, 100n, 'default cadence when enabled');
    assert.equal(createP9Runtime({ ...base, params: { ...base.params, bondRefresh: { enabled: true, cadenceBlocks: '60' } } }).module.planner.policy.bondRefresh!.cadenceBlocks, 60n);
    assert.throws(() => createP9Runtime({ ...base, params: { ...base.params, bondRefresh: { enabled: true, cadenceBlocks: '120' } } }), /under 120 blocks/);
    assert.throws(() => createP9Runtime({ ...base, params: { ...base.params, bondRefresh: { enabled: true, nope: 1 } } }), /unknown P9 bondRefresh key/);
    base.store.close();
});

// AF-20 (R2 J5 M-1): refreshBondPrice(basket) emits one BondPriceUpdated per non-USD constituent and none naming the
// basket, so the proof must accept the per-constituent events for every constituent, and only all of them.
const BASKET = a(20), C1 = a(21), C2 = a(22), USDC = a(23), REG = addresses.quoteRegistry;
function basketPlanner(parts: readonly Address[], usd: ReadonlySet<string>) {
    const s = Store.open(':memory:'), store = new P9Store(s);
    const reader = new P9Reader({ async request<T>() { return '0x0' as T; } }, a(9));
    reader.call = async <T>(...[_c, _to, name, args]: Parameters<P9Reader['call']>): Promise<T> => {
        if (name === 'kind') return (String(args?.[0]).toLowerCase() === BASKET ? 1 : 0) as T;
        if (name === 'basketParts') return [parts, parts.map(() => 1n)] as T;
        if (name === 'isUsd') return usd.has(String(args?.[0]).toLowerCase()) as T;
        return (NEAR as Record<string, unknown>)[name] as T;
    };
    const policy: P9Policy = { floorRaw: { [BASKET]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2, bondRefresh: { cadenceBlocks: 100n } };
    return { s, store, p: new P9Planner(reader, store, addresses, [W], policy, { async simulate() { return { status: '0x1', blockNumber: '0xb', logs: [] }; } }) };
}
const bondLog = (quote: Address, emitter: Address = REG) => {
    const ev = event('QuoteRegistry', 'BondPriceUpdated');
    return { address: emitter, topics: encodeEventTopics({ abi: [ev], eventName: 'BondPriceUpdated', args: { quote } }) as string[], data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [10n ** 18n, 1000n]) as string };
};
const receiptOf = (logs: ReturnType<typeof bondLog>[]) => ({ status: '0x1', blockNumber: '0x3e8', logs });

test('AF-20: a basket refresh names every non-USD constituent once, and is proved only by an event for each', async () => {
    const f = basketPlanner([C1, USDC, C2, C1], new Set([USDC]));
    const [action] = await f.p.bondRefresh({ ...launch, quote: BASKET }, 1000n);
    assert.ok(action, 'a basket near its level gets a refresh');
    assert.equal(action.kind, 'refreshBondPrice');
    assert.equal(String(decodeFunctionData({ abi: abis.QuoteRegistry, data: action.data }).args![0]).toLowerCase(), BASKET, 'the call still names the basket');
    assert.equal(JSON.parse(action.proof[0]!.semantic!).match.constituents, `${C1},${C2}`, 'USD constituents and duplicates dropped');
    p9Verifier.validate(action, W);
    const verdict = (logs: ReturnType<typeof bondLog>[]) => verifyP9(receiptOf(logs), action.proof, action.kind).verdict;
    assert.equal(verdict([bondLog(C1), bondLog(C2)]), 'proved', 'one event per constituent proves it');
    assert.equal(verdict([bondLog(C2), bondLog(C1), bondLog(C1)]), 'proved', 'order and repeats do not matter');
    assert.equal(verdict([bondLog(C1)]), 'no-proof', 'stopped at the second constituent: the contract keeps C1 but returns (0,false)');
    assert.equal(verdict([bondLog(BASKET)]), 'no-proof', 'an event naming the basket is not what the registry emits');
    assert.equal(verdict([bondLog(C1), bondLog(C2, a(77))]), 'no-proof', 'an event from another emitter does not count');
    assert.equal(verdict([]), 'no-proof');
    assert.equal(verifyP9({ status: '0x0', blockNumber: '0x3e8', logs: [bondLog(C1), bondLog(C2)] }, action.proof, action.kind).verdict, 'reverted');
    f.s.close();
});

test('AF-20: the token-quote proof is unchanged, and a basket of USD constituents only gets no refresh', async () => {
    const token = basketPlanner([], new Set());
    const [action] = await token.p.bondRefresh(launch, 1000n);
    assert.equal(JSON.parse(action!.proof[0]!.semantic!).match.constituents, undefined);
    assert.equal(verifyP9(receiptOf([bondLog(QUOTE)]), action!.proof, action!.kind).verdict, 'proved');
    assert.equal(verifyP9(receiptOf([bondLog(C1)]), action!.proof, action!.kind).verdict, 'no-proof');
    token.s.close();
    const usdOnly = basketPlanner([USDC], new Set([USDC]));
    assert.deepEqual(await usdOnly.p.bondRefresh({ ...launch, quote: BASKET }, 1000n), []);
    // AF-86 (run B4): the next check is scheduled all the same (it used to re-read the basket every pass).
    assert.equal(usdOnly.store.bondRefreshDue(BASKET, 1099n), false);
    assert.equal(usdOnly.store.bondRefreshDue(BASKET, 1100n), true, 'one cadence (100 blocks) on');
    usdOnly.s.close();
    assert.throws(() => proveAction({ action: 'refreshBondPrice', emitter: REG, match: { quote: BASKET, constituents: '' } }, '0x1', []), /non-USD constituents/);
});
