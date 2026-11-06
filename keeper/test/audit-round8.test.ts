// Portal 9 round 8 (2026-11-04 review, fixed 2026-11-06): the keeper items T5 to T8. T4 is in test/cutover.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Address } from 'viem';
import { Store } from '../src/core/store/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;

// ---------------------------------------------------------------- T5: plan errors are a Portal 8 stall

import { p8CutoverReadiness, p8SendStall, recordP8Pass } from '../src/modules/p8/operations.ts';

test('round 8 T5: a P8 tick whose every due duty failed simulation (plan.errors, no actions) is a stall, so the preflight never says stoppable while nothing was sent', () => {
    // Before: no actions and no results was "nothing to send", a planned launch.
    assert.equal(p8SendStall(0, [], false, 0), undefined, 'nothing due is still a planned launch');
    assert.equal(p8SendStall(0, [], false, 2), 'plan-error');
    assert.equal(p8SendStall(1, [{ status: 'submitted' }], false, 1), 'plan-error', 'a failing due duty beside a send is still a stall');
    assert.equal(p8SendStall(1, [{ status: 'refused', reason: 'underfunded' }], false, 1), 'underfunded', 'underfunded keeps its own name (the lane is deferred)');
    const store = Store.open(':memory:');
    try {
        const known = [a(0x901), a(0x902)], t0 = 1_000_000, errors = [{ target: 'p8:' + a(0x901) + ':claimTreasury', error: 'Error: P8 simulation did no work' }];
        recordP8Pass(store, { live: true, known, planned: false }, t0);
        for (const [i, token] of known.entries())
            recordP8Pass(store, { live: true, known, planned: token, stall: p8SendStall(0, [], false, errors.length)!, planErrors: errors }, t0 + 1000 * (i + 1));
        const v = p8CutoverReadiness(store, t0 + 3000);
        assert.equal(v.oldKeeperStoppable, false);
        assert.match(v.reasons.join(' | '), /failed simulation or its read \(plan errors\); first: p8:0x0+901:claimTreasury: Error: P8 simulation did no work/);
        assert.equal(v.p8?.planErrors?.length, 1);
        assert.equal(store.db.get<{ n: number }>('SELECT count(*) n FROM p8_pass_launches WHERE planned_at IS NOT NULL')!.n, 0, 'nothing counts as planned');
        // The same two ticks with clean plans pass (the control).
        for (const [i, token] of known.entries()) recordP8Pass(store, { live: true, known, planned: token }, t0 + 4000 + 1000 * i);
        assert.equal(p8CutoverReadiness(store, t0 + 6000).oldKeeperStoppable, true);
    } finally { store.close(); }
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(crank, /p8SendStall\(plan\.actions\.length, results, threw, plan\.errors\.length\)/, 'the crank passes the plan errors');
});

// ---------------------------------------------------------------- T6: the poke's reference is the median of recent blocks

import { decodeFunctionData, toHex } from 'viem';
import type { Hex } from 'viem';
import { P9Store } from '../src/modules/p9/persistence.ts';
import { P9Reader } from '../src/modules/p9/read.ts';
import { P9Planner } from '../src/modules/p9/planner.ts';
import { ADDON_MAX_DEV_TICKS, ADDON_REF_BLOCKS, AddonDuty, addonAbis, medianTick, parseAddonConfig } from '../src/modules/p9/addon.ts';
import type { AddonConfig, RecorderFeed } from '../src/modules/p9/addon.ts';

const RECORDER = a(0x7ec), MANAGER = a(0x71a), KEEPER = a(0xc01), WETH = a(0x42), POOL = ('0x' + '0e'.repeat(32)) as Hex;
const slot0Word = (tick: number) => toHex((BigInt.asUintN(24, BigInt(tick)) << 160n) | 1234n, { size: 32 });
const p9Planner = (store: Store, reader: P9Reader) => new P9Planner(reader, new P9Store(store), { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [KEEPER],
    { floorRaw: { [WETH]: 1n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('never'); } });
/** A recorder feed due at timestamp 1030, over a pool whose tick is `tickAt(block)`. Every extsload is logged with its block. */
function addonRig(tickAt: (block: bigint) => number, config: Partial<AddonConfig> = {}) {
    const store = Store.open(':memory:'), reader = new P9Reader({ async request<T>(): Promise<T> { throw Error('no raw RPC in this rig'); } });
    const planner = p9Planner(store, reader);
    const feed: RecorderFeed = { poolId: POOL, minSpacing: 30, maxAge: 150, minSamples: 10, index: 3, card: 4, lastTick: 0, nativeCounter: false, minLiquidity: 1000n, bandLo: 0n, bandHi: 0n };
    const slotReads: bigint[] = [];
    planner.external = (async <T>(...[_to, _sig, name, _args, block]: Parameters<P9Planner['external']>) => {
        if (name === 'isKeeper') return true as T;
        if (name === 'feed') return feed as T;
        if (name === 'observation') return ({ ts: 1000, tickCum: 0n, n: 4, liq: 1000n, secPerLiqCum: 0n }) as T;
        if (name === 'poolManager') return MANAGER as T;
        if (name === 'extsload') { slotReads.push(block); return slot0Word(tickAt(block)) as T; }
        throw Error(`unexpected read ${name}`);
    }) as P9Planner['external'];
    const cfg: AddonConfig = { recorder: RECORDER, keeper: KEEPER, feeds: [WETH], fromBlock: null, maxDevTicks: ADDON_MAX_DEV_TICKS, pokeSkipRunAlert: 3, refBlocks: ADDON_REF_BLOCKS, ...config };
    const duty = new AddonDuty(planner, cfg, store), sent: { data: Hex }[] = [];
    const lane = { wallet: KEEPER, submit: async (x: { data: Hex }) => { sent.push({ data: x.data }); return { status: 'submitted' }; } };
    const pokedTick = (i = sent.length - 1) => Number(decodeFunctionData({ abi: addonAbis.ArgusV6V4PriceRecorder, data: sent[i]!.data }).args![1]);
    const alert = (key: string) => store.db.get<{ state: string; payload: string }>('SELECT state,payload FROM alerts WHERE key=?', key);
    return { store, duty, sent, lane, pokedTick, slotReads, alert };
}
const BASE = -199106, PUSH = 500;

test('round 8 T6: refBlocks parses with default 9, odd 1 to 63; the median of an odd set is its middle tick', () => {
    assert.equal(parseAddonConfig({ recorder: RECORDER, keeper: KEEPER, feeds: [WETH] })!.refBlocks, 9);
    assert.equal(parseAddonConfig({ recorder: RECORDER, keeper: KEEPER, feeds: [WETH], refBlocks: 1 })!.refBlocks, 1);
    for (const bad of [0, 2, 65, 1.5, '9']) assert.throws(() => parseAddonConfig({ recorder: RECORDER, keeper: KEEPER, feeds: [WETH], refBlocks: bad }), /addon\.refBlocks/);
    assert.equal(medianTick([5, -3, 100, 7, 6]), 6);
    assert.equal(medianTick([BASE + PUSH, BASE, BASE, BASE + PUSH, BASE]), BASE, 'two pushed blocks of five do not move it');
});

test('round 8 T6: a push at the head before the public sample time is not written: the poke is deferred (nothing sent), retried next tick, and a run alerts', async () => {
    // The pool sits at BASE; a one-block push lands on the head block of each read (the keeper's due time is public).
    let head = 502n, pushing = true;
    const f = addonRig(b => pushing && b === head ? BASE + PUSH : BASE);
    const r = await f.duty.tick(head, 1030n, { lane: f.lane }, 51_000);
    assert.deepEqual([r.due, f.sent.length, r.deferred.length], [[WETH], 0, 1], 'due, deferred, not sent');
    assert.match(r.deferred[0]!.detail, /head's tick -198606 is 500 ticks from the 9-block median -199106 \(maxDevTicks 20\)/);
    assert.deepEqual(f.slotReads, [502n, 501n, 500n, 499n, 498n, 497n, 496n, 495n, 494n], 'the head and the eight blocks before it');
    assert.equal(f.duty.waiting(51_000), false, 'back next tick');
    assert.equal(f.duty.holdsLane(KEEPER), false, 'a deferred poke does not hold the lane');
    const row = JSON.parse(f.store.db.get<{ value: string }>('SELECT value FROM keeper_runtime WHERE key=?', `p9:addon:${WETH}`)!.value);
    assert.match(row.lastRefusal, /^deferred: /, '/status says why');
    // The push is renewed at every head: a run of three deferrals (threshold 3) alerts; past blocks come from the cache.
    for (const n of [1, 2]) { head = 502n + BigInt(n); await f.duty.tick(head, 1030n + BigInt(n), { lane: f.lane }, 51_000 + 1000 * n); }
    assert.equal(f.sent.length, 0);
    assert.equal(f.slotReads.length, 9 + 2 + 2, 'each later tick reads only the new head and the block it replaced');
    assert.equal(f.alert(`p9:addon-poke-skip-run:${WETH}`)?.state, 'firing');
    // The push stops: the next tick pokes, at the median.
    head = 600n; pushing = false;
    await f.duty.tick(head, 1040n, { lane: f.lane }, 60_000);
    assert.equal(f.sent.length, 1);
    assert.equal(f.pokedTick(), BASE);
    f.store.close();
});

test('round 8 T6: the poke vouches for the median, not the head: small noise sends at the median; a push held for 4 of 9 blocks cannot move it; held for 5 it can (the bound)', async () => {
    // Noise within maxDevTicks: sent, with the median as tickReadOffChain (the contract checks live against it at inclusion).
    const noise = [3, -4, 7, 0, -2, 5, 1, -6, 2];
    let f = addonRig(b => BASE + noise[Number(502n - b)]!);
    await f.duty.tick(502n, 1030n, { lane: f.lane }, 1_000);
    assert.deepEqual([f.sent.length, f.pokedTick()], [1, BASE + 1], 'the median of the nine, not the head tick BASE + 3');
    f.store.close();
    // A push held for the last 4 blocks: the median is still BASE, the head is 500 away: deferred.
    f = addonRig(b => b >= 499n ? BASE + PUSH : BASE);
    let r = await f.duty.tick(502n, 1030n, { lane: f.lane }, 1_000);
    assert.deepEqual([f.sent.length, r.deferred.length], [0, 1]);
    f.store.close();
    // Held for 5 of 9 blocks (2.5 s on Arc, open to arbitrage throughout): the median moves with it. This is the cost the
    // reference raises the push to, not a refusal.
    f = addonRig(b => b >= 498n ? BASE + PUSH : BASE);
    r = await f.duty.tick(502n, 1030n, { lane: f.lane }, 1_000);
    assert.deepEqual([f.sent.length, f.pokedTick(), r.deferred.length], [1, BASE + PUSH, 0]);
    f.store.close();
    // refBlocks 1 is the old behaviour: the head's tick, one read.
    f = addonRig(b => b === 502n ? BASE + PUSH : BASE, { refBlocks: 1 });
    await f.duty.tick(502n, 1030n, { lane: f.lane }, 1_000);
    assert.deepEqual([f.sent.length, f.pokedTick(), f.slotReads], [1, BASE + PUSH, [502n]]);
    f.store.close();
});
