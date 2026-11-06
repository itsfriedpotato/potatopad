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

// ---------------------------------------------------------------- T7: the holder rescan on a live chain

import { encodeAbiParameters, encodeEventTopics, parseAbiItem, zeroAddress } from 'viem';
import { RESCAN_ADDED_ALERT, holderRescanTick, p9RescanTargets } from '../src/modules/holders/rescan.ts';
import { nullLogger } from '../src/core/log/index.ts';
import { setRuntime } from '../src/core/api/observations.ts';

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const H32 = ('0x' + 'ab'.repeat(32)) as Hex;
const transferLog = (token: Address, from: Address, to: Address, block: number) => ({ address: token, topics: encodeEventTopics({ abi: [TRANSFER], eventName: 'Transfer', args: { from, to } }) as string[],
    data: encodeAbiParameters([{ type: 'uint256' }], [1n]), blockNumber: '0x' + block.toString(16), blockHash: H32, transactionHash: H32, transactionIndex: '0x0', logIndex: '0x0' });

test('round 8 T7: with the cursor advancing every tick (a live chain), the rescan still finishes each launch and reaches the next, so a lost holder of a later launch is restored', async () => {
    const store = Store.open(':memory:');
    try {
        const T1 = a(0xb1), T2 = a(0xb2), T3 = a(0xb3), lost = a(0xc1), known = a(0xc2);
        const chain = [transferLog(T1, zeroAddress, known, 120), transferLog(T2, zeroAddress, known, 150), transferLog(T3, zeroAddress, known, 130), transferLog(T3, known, lost, 900)];
        const windows: string[] = [];
        const rpc = { async getLogs(f: { address?: string | string[]; fromBlock: number; toBlock: number }) {
            windows.push(`${String(f.address).slice(-2)}:${f.fromBlock}-${f.toBlock}`);
            return chain.filter(l => l.address === f.address && Number(l.blockNumber) >= f.fromBlock && Number(l.blockNumber) <= f.toBlock);
        } };
        store.db.run("INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,'0',0,0),(?,?,'0',0,0),(?,?,'0',0,0)", T1, known, T2, known, T3, known);
        // The regular scan's cursor moves 400 blocks a tick (faster than the rescan's 300-block windows): before the fix
        // the walk never ended for T1 (next > cursor never held) and T3's lost holder was never found.
        let head = 1_000;
        const tick = () => { head += 400; return holderRescanTick({ store, log: nullLogger, module: 'p9', targets: [T1, T2, T3].map(token => ({ token, origin: 100, cursor: head })), span: 300, rpc, now: head }); };
        let found = -1;
        for (let i = 0; i < 40 && found < 0; i++) {
            await tick();
            if (store.db.get('SELECT 1 FROM holders WHERE source=? AND holder=?', T3, lost)) found = i;
        }
        assert.ok(found >= 0, `the lost holder of the third launch was restored (windows: ${windows.slice(0, 20).join(' ')})`);
        // T1's walk was bounded by its cursor when it began (1,400): windows 100-399, 400-699, 700-999, 1000-1299, 1300-1400.
        assert.deepEqual(windows.slice(0, 6), ['b1:100-399', 'b1:400-699', 'b1:700-999', 'b1:1000-1299', 'b1:1300-1400', 'b2:100-399']);
        assert.equal(store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `${RESCAN_ADDED_ALERT}:p9:${T3}`)?.state, 'firing');
        // A whole round over three launches ends, and the next round starts over with T1.
        for (let i = 0; i < 80; i++) await tick();
        const rounds = JSON.parse(store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key='holders:rescan:p9'")!.value).rounds;
        assert.ok(rounds >= 1, `rounds ${rounds}`);
    } finally { store.close(); }
});

test('round 8 T7: a record from before the fix (no bound) ends at the cursor of its next tick; the bound never exceeds a cursor that went back (a reorg)', async () => {
    const store = Store.open(':memory:');
    try {
        const T1 = a(0xb1), T2 = a(0xb2), windows: string[] = [];
        const rpc = { async getLogs(f: { address?: string | string[]; fromBlock: number; toBlock: number }) { windows.push(`${String(f.address).slice(-2)}:${f.fromBlock}-${f.toBlock}`); return []; } };
        setRuntime(store, 'holders:rescan:p9', { token: T1, next: 500, rounds: 0, at: 0 }, 0);
        const run = (cursor: number) => holderRescanTick({ store, log: nullLogger, module: 'p9', targets: [{ token: T1, origin: 100, cursor }, { token: T2, origin: 100, cursor }], span: 1_000, rpc, now: 1 });
        await run(900);
        await run(5_000);
        assert.deepEqual(windows, ['b1:500-900', 'b2:100-1099'], 'the old walk ended at 900, the cursor it first saw');
        await run(400);
        assert.deepEqual(windows.at(-1), 'b1:100-400', 'a cursor that went back below the walk ends it, and the next walk is bounded by it');
    } finally { store.close(); }
});

test('round 8 T7: the crank runs the rescan when it owns Portal 9 dividends (holderFile absent or p9 false), the holder service when it does', () => {
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8'), jobs = readFileSync(join(root, 'src', 'core', 'supervisor', 'crank.ts'), 'utf8');
    assert.match(crank, /\.\.\.\(p9 && !p9DividendsByHolder \? \{ p9HolderRescan: async \(\) => \{\s*await holderRescanAlerted\(\{ store, log, module: "p9", targets: p9RescanTargets\(p9\.module\.planner\.store, p9\.deploymentBlock\), rpc,/);
    assert.match(jobs, /jobs\.p9HolderRescan \? \[run\("p9-holder-rescan", jobs\.p9HolderRescan, 1000\)\]/);
    const holder = readFileSync(join(root, 'src', 'processes', 'holder.ts'), 'utf8');
    assert.match(holder, /await rescan\('p9', p9RescanTargets\(p9\.module\.planner\.store, p9\.deploymentBlock\)\);/);
    // The targets: every launch, from the deployment block to its holder scan cursor (null before its first scan).
    const s = { launches: () => [{ token: a(0xB1) }, { token: a(0xb2) }], scan: (t: Address) => t.toLowerCase() === a(0xb1) ? { block: 700 } : undefined };
    assert.deepEqual(p9RescanTargets(s, 100n), [{ token: a(0xb1), origin: 100, cursor: 700 }, { token: a(0xb2), origin: 100, cursor: null }]);
});
