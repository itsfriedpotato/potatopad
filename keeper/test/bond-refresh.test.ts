/** Day-one D1 item 1: QuoteRegistry.refreshBondPrice insurance duty. Synthetic reads only; DEFAULTS OFF. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData } from 'viem';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import type { P9Policy } from '../src/modules/p9/planner.ts';
import { createP9Runtime } from '../src/modules/p9/runtime.ts';
import { abis } from '../src/modules/p9/abi.ts';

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
