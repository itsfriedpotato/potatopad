/**
 * Run B11 (2026-10-25): the keeper's price-route monitoring gaps found by contracts run A11. Synthetic fixtures only:
 * no RPC, no network. M's rulings (2026-10-25): WETH is not admitted at deploy (the Safe admits it later); EURC gets a
 * second TWAP route pool (Uniswap v3 fee 500); adding a price pool stays a Safe decision: the keeper alerts, never sends.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { P9Module } from '../src/modules/p9/module.ts';
import { P9Monitor, PRICE_WARN_RATIO, poolIdentity, warnRatioPpm } from '../src/modules/p9/monitor.ts';
import type { PricePool } from '../src/modules/p9/monitor.ts';
import { createP9MonitorRuntime } from '../src/modules/p9/monitor-runtime.ts';
import type { Launch } from '../src/modules/p9/read.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const H = ('0x' + '11'.repeat(32)) as Hex;
const launch: Launch = { token: a(1), hook: a(2), escrow: a(3), locker: a(4), quote: a(5), poolId: H, positionId: 1n, tickStart: 0, tickBond: 100, tokenIsToken0: true };
const QUOTE = a(5), USDC = a(0x36);
const CONFIG = { identityClaims: a(20), deploymentBlock: '10', identityLargeRaw: { [QUOTE]: '100' }, routerPendingRaw: { [QUOTE]: '50' }, maxTxAgeMs: 1000, maxPassAgeMs: 2000,
    identityPollMs: 10000, identityHeadLookbackBlocks: '10', readers: { [a(60)]: { mode: 'v3' } }, priceFactories: [{ factory: a(80), kind: 'v3', tiers: [3000] }] };

function fixture() {
    const store = Store.open(':memory:'), ps = new P9Store(store);
    const reader = new P9Reader({ async request<T>() { return [] as T; } });
    const addresses = { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) };
    const planner = new P9Planner(reader, ps, addresses, [a(99)], { floorRaw: { [launch.quote]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('monitor must not simulate/send'); } });
    const module = new P9Module(planner);
    module.header = async () => ({ hash: H, timestamp: toHex(300000n) });
    const policy = { identityClaims: a(20), deploymentBlock: 10n, identityLargeRaw: { [launch.quote]: 100n }, routerPendingRaw: { [launch.quote]: 50n }, maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: 10n,
        liquidity: { async measure() { return 5n; }, async alternatives() { return []; } } };
    const monitor = new P9Monitor(module, policy);
    const alert = (key: string) => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    return { store, ps, reader, planner, module, policy, monitor, alert };
}
const v3Pool = (over: Partial<PricePool> = {}): PricePool => ({ reader: a(60), currentPriceOnly: false, kind: H, pool: a(61), poolId: H, quoteIsToken0: true, usdDecimals: 6, twapWindow: 10, minLiquidity: 100n, ...over });

// Item 1 (A11 (a)): a warning before the floor.
test('B11 item 1: p9:price-liquidity-warn fires at 1.49x minLiquidity and not at 1.51x; it is a warning beside the floor alert', async () => {
    const f = fixture(), pool = v3Pool({ minLiquidity: 100n });
    const id = poolIdentity(pool), warn = `p9:price-liquidity-warn:${QUOTE}:${id}`, floor = `p9:price-liquidity:${QUOTE}:${id}`;
    f.reader.call = async <T>() => [[pool], 0] as T;
    let measured = 149n;
    f.policy.liquidity.measure = async () => measured;
    await f.monitor.prices(QUOTE, 10n, 1);
    assert.deepEqual([f.alert(warn)?.state, f.alert(warn)?.severity], ['firing', 'warn'], '149 < 1.5 × 100');
    assert.equal(f.alert(floor), undefined, 'above the floor: no floor alert');
    const payload = JSON.parse(f.alert(warn)!.payload);
    assert.deepEqual([payload.measured, payload.minimum, payload.warnRatio, payload.warnBelow], ['149', '100', 1.5, '150']);
    assert.match(payload.note, /add or replace a price pool/);
    measured = 151n;
    await f.monitor.prices(QUOTE, 11n, 2);
    assert.equal(f.alert(warn)?.state, 'resolved', '151 ≥ 1.5 × 100');
    measured = 150n;
    await f.monitor.prices(QUOTE, 12n, 3);
    assert.equal(f.alert(warn)?.state, 'resolved', 'exactly the ratio is not under it');
    // Below the floor both hold: the warning never replaces the floor alert.
    measured = 99n;
    await f.monitor.prices(QUOTE, 13n, 4);
    assert.deepEqual([f.alert(warn)?.state, f.alert(floor)?.state, f.alert(floor)?.severity], ['firing', 'firing', 'warn']);
    // The policy's ratio is honoured (2.0: 199 warns, 201 does not).
    const wide = new P9Monitor(f.module, { ...f.policy, warnRatio: 2 });
    measured = 199n;
    await wide.prices(QUOTE, 14n, 5);
    assert.equal(f.alert(warn)?.state, 'firing');
    measured = 201n;
    await wide.prices(QUOTE, 15n, 6);
    assert.equal(f.alert(warn)?.state, 'resolved');
    f.store.close();
});

test('B11 item 1: warnRatio comes from the monitor config, default 1.5, refused unless a number above 1', () => {
    const f = fixture();
    assert.equal(PRICE_WARN_RATIO, 1.5);
    assert.equal(createP9MonitorRuntime(f.module, CONFIG).monitor.policy.warnRatio, 1.5, 'the default');
    assert.equal(createP9MonitorRuntime(f.module, { ...CONFIG, warnRatio: 1.25 }).monitor.policy.warnRatio, 1.25);
    for (const bad of [1, 0.5, 0, -2, '1.5', null, true, Number.NaN, Number.POSITIVE_INFINITY, 101])
        assert.throws(() => createP9MonitorRuntime(f.module, { ...CONFIG, warnRatio: bad }), /warnRatio must be a number above 1/, String(bad));
    assert.equal(warnRatioPpm(1.5), 1_500_000n);
    assert.throws(() => warnRatioPpm(1), /above 1/);
    assert.throws(() => new P9Monitor(f.module, { ...f.policy, warnRatio: 1 }), /above 1/, 'a policy built by hand is checked too');
    f.store.close();
});
