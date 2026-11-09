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

// ---------------------------------------------------------------- round 9 F7: a buy that fails only on its size is a plan error
// docs/portal9/audit/round9/FIX_F7.md. RETEST round 9 (T5 mode d, fork): the three P8 executors always reverting
// PriceMovedTooFar(0,0); the halving ran each due buy below the floor, nothing reached plan.errors, and the preflight
// said stoppable (exit 0) with the buys still owed. Now such a lane is one named entry, so T5's path above stalls it.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { encodeFunctionResult } from 'viem';
import type { Log } from '../src/core/rpc/pool.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import { ACTIONS as P8_ACTIONS, FIELDS as P8_FIELDS } from '../src/modules/p8/abi.ts';
import type { Field as P8Field } from '../src/modules/p8/abi.ts';
import type { Kind as P8Kind } from '../src/modules/p8/actions.ts';
import type { Launch as P8Launch } from '../src/modules/p8/store.ts';
import { main as cutoverMain } from '../scripts/cutover-compare.ts';

const F7_LAUNCH: P8Launch = { token: a(0xf71), creator: a(0xf72), hook: a(0xf73), escrow: a(0xf74), locker: a(0xf75), positionId: '1', tickStart: 0, tickBond: 200, tokenIsToken0: true,
    quote: a(0xf76), payout: a(0xf76), quoteDecimals: 18, poolId: ('0x' + '11'.repeat(32)) as Hex, burn: a(0xf77), liquidity: a(0xf78), lock: a(0xf79) };
const F7_WALLET = a(0xf99), ARGUS = 10n ** 18n, F7_FLOOR = ARGUS / 10n; // T5's ARGUS floor, 0.1
const BURN_DUE = 20_898_538n * 10n ** 12n, ADD_DUE = 39_743_184n * 10n ** 12n; // T5's launch 0xf32e...: 20.898538 and 39.743184 ARGUS
const f7Target = (kind: P8Kind) => `p8:${F7_LAUNCH.token}:${kind}`;
const f7Sizing = (name: 'PriceMovedTooFar' | 'FillBelowReference') => Object.assign(Error('execution reverted'), {
    data: name === 'PriceMovedTooFar' ? encodeErrorResult({ abi: P8_ACTIONS, errorName: name, args: [0, 0] }) : encodeErrorResult({ abi: P8_ACTIONS, errorName: name, args: [1n, 2n] }) });
const f7SizeOf = (data: Hex) => decodeFunctionData({ abi: P8_ACTIONS, data }).args!.at(-1);
/**
 * The P8 runtime on one launch with `floor`, its fields from `fields` (0 when absent), and every buy simulation answered
 * by `answer(kind, amount)`: 'pass' (the call did work) or the error it throws; claimTreasury always does work. `tried`
 * keeps each buy size simulated, per kind. `plan()` is the crank's call (crank.ts:296).
 */
function f7Rig(fields: Partial<Record<P8Field, bigint>>, answer: (kind: P8Kind, amount: bigint, store: Store) => 'pass' | Error, floor = 1n, path = ':memory:') {
    const store = Store.open(path), tried: Partial<Record<P8Kind, bigint[]>> = {};
    const rpc = { async request<T>(_method?: string, params?: unknown[]): Promise<T> {
        const d = decodeFunctionData({ abi: P8_ACTIONS, data: (params![0] as { data: Hex }).data }), kind = d.functionName as P8Kind;
        if (kind !== 'claimTreasury') {
            const amount = d.args!.at(-1) as bigint;
            (tried[kind] ??= []).push(amount);
            const verdict = answer(kind, amount, store);
            if (verdict !== 'pass') throw verdict;
        }
        return encodeFunctionResult({ abi: P8_ACTIONS, functionName: kind, result: 1n }) as T;
    }, async getLogs(): Promise<Log[]> { return []; } };
    const runtime = new P8Runtime(store, rpc, { portal: a(0xf20), fromBlock: 10, thresholds: { [F7_LAUNCH.quote]: '10' },
        failover: { enabled: true, teamDecision: 'offline test decision', floors: { [F7_LAUNCH.quote]: String(floor) } } });
    runtime.db.save(F7_LAUNCH, 10);
    runtime.db.commit('launches', 10, ('0x' + '11'.repeat(32)) as Hex);
    runtime.reader.call = async () => 1n as never; // launchCount: the one launch
    runtime.reader.fields = async () => Object.fromEntries(P8_FIELDS.map(f => [f, fields[f] ?? 0n])) as never;
    return { store, tried, plan: () => runtime.plan(F7_LAUNCH, F7_WALLET, 10, 'CRANK', true, 'crank') };
}
/** crank.ts:297-313 after the plan: the lane accepts the first action, then the tick's stall and its pass record. */
function f7CrankTick(store: Store, plan: Awaited<ReturnType<P8Runtime['plan']>>, now: number) {
    const results = plan.actions.length ? [{ status: 'submitted' }] : [];
    const stall = p8SendStall(plan.actions.length, results, false, plan.errors.length);
    return recordP8Pass(store, { live: true, known: [F7_LAUNCH.token], planned: F7_LAUNCH.token, ...(stall ? { stall } : {}), ...(plan.errors.length ? { planErrors: plan.errors } : {}) }, now);
}
/** `cutover-compare.ts preflight` on the store at `path`, in process (its `main`): the exit code and the printed report. */
async function f7Preflight(path: string, now: number) {
    let out = '', err = '';
    const code = await cutoverMain(['preflight'], { KEEPER_DB_PATH: path }, { out: s => { out += s; }, err: s => { err += s; } }, { chain: undefined as never, now });
    assert.equal(err, '');
    return { code, report: JSON.parse(out) as { oldKeeperStoppable: boolean; reasons: string[] } };
}
/** One of our own P8 sends of `kind` in flight (pending), as the journal holds it. */
const f7Pending = (store: Store, kind: P8Kind) => store.db.run(`INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, created_at, updated_at, module, kind, action_id,
    to_addr, calldata, gas, gas_price, out, send_status) VALUES (5042, ?, 0, ?, '0x', ?, 'pending', 0, 0, 'p8', ?, ?, ?, '0x', 1, '1', 1, 'accepted')`,
    F7_WALLET, '0x' + 'f7'.repeat(32), JSON.stringify([f7Target(kind)]), kind, `f7-${kind}`, F7_LAUNCH.burn);

test('round 9 F7: every buyAndBurn size reverting PriceMovedTooFar (0x3992b8cb) is one plan.errors entry naming p8:<token>:buyAndBurn, a plan-error stall, and a preflight that is not stoppable and names it', async () => {
    const d = mkdtempSync(join(tmpdir(), 'r9-f7-')), t0 = 3_000_000;
    try {
        assert.equal(f7Sizing('PriceMovedTooFar').data.slice(0, 10), '0x3992b8cb', "the fork's revert");
        const path = join(d, 'keeper.sqlite'), f = f7Rig({ owedTreasury: 373n * 10n ** 16n, budgetBurn: BURN_DUE }, () => f7Sizing('PriceMovedTooFar'), F7_FLOOR, path);
        const plan = await f.plan();
        assert.deepEqual(plan.actions.map(x => x.kind), ['claimTreasury'], 'the claim is planned, no buy');
        assert.deepEqual([f.tried.buyAndBurn!.length, f.tried.buyAndBurn![0], f.tried.buyAndBurn!.at(-1)], [8, BURN_DUE, 163_269_828_125_000_000n], '20.90 down to 0.163 ARGUS, as on the fork');
        assert.deepEqual(plan.errors, [{ target: f7Target('buyAndBurn'),
            error: `SizingExhausted: buyAndBurn on ${F7_LAUNCH.token} reverted PriceMovedTooFar at every size from 20898538000000000000 down to 163269828125000000 (8 sizes, floor 100000000000000000)` }]);
        recordP8Pass(f.store, { live: true, known: [F7_LAUNCH.token], planned: false }, t0); // the live window opens
        assert.equal(f7CrankTick(f.store, plan, t0 + 1000).stall, 'plan-error', 'a plan-error stall although the claim went out');
        f.store.close();
        const v = await f7Preflight(path, t0 + 2000);
        assert.deepEqual([v.code, v.report.oldKeeperStoppable], [2, false]);
        assert.match(v.report.reasons.join(' | '), /\(plan errors\); first: p8:0x0+f71:buyAndBurn: SizingExhausted: buyAndBurn on 0x0+f71 reverted PriceMovedTooFar at every size from 20898538000000000000 down to 163269828125000000 \(8 sizes, floor 100000000000000000\)/);
        // The control is the keeper before the fix: the same tick without the entry counts the launch as planned, and the
        // preflight prints stoppable with no reason (exit 0), the fork's output.
        const before = join(d, 'before.sqlite'), g = Store.open(before);
        recordP8Pass(g, { live: true, known: [F7_LAUNCH.token], planned: false }, t0);
        assert.equal(f7CrankTick(g, { ...plan, errors: [] }, t0 + 1000).stall, null);
        g.close();
        const was = await f7Preflight(before, t0 + 2000);
        assert.deepEqual([was.code, was.report.oldKeeperStoppable, was.report.reasons], [0, true, []]);
    } finally { rmSync(d, { recursive: true, force: true }); }
});

test("round 9 F7: T5 mode d's launch (buyAndAdd 39.743184, buyAndBurn 20.898538 ARGUS, every executor reverting): 9 and 8 sizes, 17 reverts a tick (the fork's 34 over two), one entry per lane", async () => {
    const f = f7Rig({ owedTreasury: 373n * 10n ** 16n, budgetBurn: BURN_DUE, budgetLiquidity: ADD_DUE }, () => f7Sizing('PriceMovedTooFar'), F7_FLOOR);
    const plan = await f.plan();
    assert.deepEqual([f.tried.buyAndAdd!.length, f.tried.buyAndAdd!.at(-1), f.tried.buyAndBurn!.length], [9, 155_246_812_500_000_000n, 8], 'the larger lane first, then the next');
    assert.deepEqual(plan.errors.map(e => e.target), [f7Target('buyAndAdd'), f7Target('buyAndBurn')]);
    assert.match(plan.errors[0]!.error, /^SizingExhausted: buyAndAdd on 0x0+f71 reverted PriceMovedTooFar at every size from 39743184000000000000 down to 155246812500000000 \(9 sizes, floor 100000000000000000\)$/);
    assert.ok(plan.errors.every(e => e.error.length <= 300), 'kept whole on the record (operations.ts:141 cuts at 300)');
    f.store.close();
});

test('round 9 F7: the 13-size cap ends the halving above the floor and is an entry too, naming the last size tried; mixed sizing errors are both named', async () => {
    let f = f7Rig({ budgetBurn: 1n << 20n }, () => f7Sizing('FillBelowReference'));
    let plan = await f.plan();
    assert.equal(plan.actions.length, 0);
    assert.deepEqual([f.tried.buyAndBurn!.length, f.tried.buyAndBurn!.at(-1)], [13, 256n]);
    assert.deepEqual(plan.errors, [{ target: f7Target('buyAndBurn'), error: `SizingExhausted: buyAndBurn on ${F7_LAUNCH.token} reverted FillBelowReference at every size from 1048576 down to 256 (13 sizes, floor 1)` }]);
    f.store.close();
    f = f7Rig({ budgetBurn: 11n }, (_kind, amount) => f7Sizing(amount === 11n || amount === 2n ? 'PriceMovedTooFar' : 'FillBelowReference'));
    plan = await f.plan();
    assert.deepEqual(plan.errors.map(e => e.error), [`SizingExhausted: buyAndBurn on ${F7_LAUNCH.token} reverted PriceMovedTooFar or FillBelowReference at every size from 11 down to 1 (4 sizes, floor 1)`]);
    f.store.close();
});

test('round 9 F7 control: a sizing revert at the full amount that passes at half plans with no plan error, at the size it planned before', async () => {
    // Passes at half only: the half is planned (the safer quarter's own sizing revert keeps it).
    let f = f7Rig({ budgetBurn: BURN_DUE }, (_kind, amount) => amount === BURN_DUE / 2n ? 'pass' : f7Sizing('PriceMovedTooFar'), F7_FLOOR);
    let plan = await f.plan();
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(f.tried.buyAndBurn, [BURN_DUE, BURN_DUE / 2n, BURN_DUE / 4n]);
    assert.deepEqual(plan.actions.map(x => [x.kind, f7SizeOf(x.data)]), [['buyAndBurn', BURN_DUE / 2n]]);
    f.store.close();
    // Passes at half and below: the safer quarter passes too and is the one planned (unchanged); the next lane is not tried.
    f = f7Rig({ budgetBurn: BURN_DUE, budgetLiquidity: BURN_DUE }, (_kind, amount) => amount > BURN_DUE / 2n ? f7Sizing('PriceMovedTooFar') : 'pass', F7_FLOOR);
    plan = await f.plan();
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(f.tried, { buyAndBurn: [BURN_DUE, BURN_DUE / 2n, BURN_DUE / 4n] });
    assert.deepEqual(plan.actions.map(x => [x.kind, f7SizeOf(x.data)]), [['buyAndBurn', BURN_DUE / 4n]]);
    f.store.close();
});

test('round 9 F7 control: a pending action still breaks the halving with no plan error, at the first size or after sizing reverts', async () => {
    // In flight before the plan: buyAndBurn is not simulated; the other two lanes exhaust and are named.
    let f = f7Rig({ budgetBurn: 11n, budgetLiquidity: 11n, budgetLock: 11n }, () => f7Sizing('PriceMovedTooFar'));
    f7Pending(f.store, 'buyAndBurn');
    let plan = await f.plan();
    assert.equal(f.tried.buyAndBurn, undefined);
    assert.deepEqual(plan.errors.map(e => e.target), [f7Target('buyAndAdd'), f7Target('buyAndLock')]);
    f.store.close();
    // In flight after the first sizing revert (a send of it journaled meanwhile): the halving stops there, unnamed.
    f = f7Rig({ budgetBurn: 11n }, (kind, _amount, store) => { f7Pending(store, kind); return f7Sizing('PriceMovedTooFar'); });
    plan = await f.plan();
    assert.deepEqual(f.tried.buyAndBurn, [11n]);
    assert.deepEqual(plan.errors, []);
    f.store.close();
});

test('round 9 F7: a sizing revert then another fault is one plan error, the fault; a later lane that passes still acts, and an exhausted lane beside a send is a plan-error stall', async () => {
    let f = f7Rig({ budgetBurn: 11n, budgetLiquidity: 11n }, (kind, amount) => kind !== 'buyAndBurn' ? 'pass' : amount === 11n ? f7Sizing('PriceMovedTooFar') : Error('boom'));
    let plan = await f.plan();
    assert.deepEqual(f.tried, { buyAndBurn: [11n, 5n], buyAndAdd: [11n] });
    assert.deepEqual(plan.errors, [{ target: f7Target('buyAndBurn'), error: 'Error: boom' }]);
    assert.deepEqual(plan.actions.map(x => [x.kind, f7SizeOf(x.data)]), [['buyAndAdd', 11n]]);
    f.store.close();
    // The largest lane exhausts, the next passes at its full size: the buy goes out and the exhausted duty is named.
    f = f7Rig({ budgetBurn: 11n, budgetLiquidity: 7n }, kind => kind === 'buyAndBurn' ? f7Sizing('PriceMovedTooFar') : 'pass');
    plan = await f.plan();
    assert.deepEqual(plan.actions.map(x => [x.kind, f7SizeOf(x.data)]), [['buyAndAdd', 7n]]);
    assert.deepEqual(plan.errors.map(e => e.target), [f7Target('buyAndBurn')]);
    assert.equal(p8SendStall(plan.actions.length, [{ status: 'submitted' }], false, plan.errors.length), 'plan-error');
    f.store.close();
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

// ---------------------------------------------------------------- T8: the smaller keeper items

import { decodeFunctionData as decodeCall, encodeErrorResult, parseAbi } from 'viem';
import { ExecutionRevert } from '../src/core/rpc/errors.ts';
import { UNMARKABLE_POOL_ALERT, BOND_PROBE_BLOCKS } from '../src/modules/p9/planner.ts';
import type { Launch } from '../src/modules/p9/read.ts';
import { p9Action } from '../src/modules/p9/receipts.ts';
import { ar5Held, ar5Revert } from '../src/modules/p9/ar5.ts';
import { revertText } from '../src/modules/p9/simulation.ts';
import { WRAPPED_ERROR_SELECTOR } from '../src/modules/p9/abi.ts';
import { settleSkipRuns } from '../src/modules/p9/module.ts';
import { settleQuoteRoute } from '../src/modules/p9/monitor-runner.ts';
import { recordSkipRun } from '../src/core/sender/index.ts';
import { raiseAlert } from '../src/core/alerts/index.ts';

const TOKEN8 = a(0x701), ESCROW8 = a(0x702), QUOTE8 = a(0x703), WALLET8 = a(99), OTHER = a(0x777);
const LAUNCH8: Launch = { token: TOKEN8, hook: a(0x704), escrow: ESCROW8, locker: a(0x705), quote: QUOTE8, poolId: H32, positionId: 1n, tickStart: 0, tickBond: 1, tokenIsToken0: true };
const SEL = { factory: '0xc45a0155', token0: '0x0dfe1681', token1: '0xd21220a7', coins: '0xc6610657' } as const;
const word = (x: Address) => encodeAbiParameters([{ type: 'address' }], [x]);
/**
 * Holders with code: a v2/v3-shaped pool of the token (token0), a Curve-shaped one (coins(1)), a pair of two other
 * tokens, and a smart wallet that answers factory() and nothing else. None can be marked.
 */
const PAIR = a(0x811), CURVE = a(0x812), FOREIGN_PAIR = a(0x813), SMART_WALLET = a(0x814);
function unmarkableRig() {
    const store = Store.open(':memory:'), ps = new P9Store(store), state = { excluded: new Set<string>(), pending: 10n ** 9n };
    ps.savePage(a(9), 0n, 1n, [LAUNCH8], 10n, H32);
    const answers: Record<string, Record<string, Address>> = {
        [PAIR]: { [SEL.factory]: a(0x999), [SEL.token0]: TOKEN8, [SEL.token1]: QUOTE8 },
        [CURVE]: { [SEL.factory]: a(0x998), [SEL.coins + '1']: TOKEN8, [SEL.coins + '0']: QUOTE8 },
        [FOREIGN_PAIR]: { [SEL.factory]: a(0x999), [SEL.token0]: OTHER, [SEL.token1]: QUOTE8 },
        [SMART_WALLET]: { [SEL.factory]: a(0x4337) },
    };
    const reader = new P9Reader({ async request<T>(method: string, params?: unknown[]) {
        const p = params as [Record<string, string> | string, string];
        if (method === 'eth_getCode') return '0x6080' as T;
        if (method === 'eth_call') {
            const { to, data } = p[0] as Record<string, string>;
            if (to === TOKEN8) throw new ExecutionRevert('synthetic', 3, 'FactoryNotListed(0x...)', '0x');
            const sel = String(data).slice(0, 10), arg = sel === SEL.coins ? String(BigInt('0x' + String(data).slice(10))) : '';
            const out = answers[to!]?.[sel + arg];
            if (out) return word(out) as T;
            throw new ExecutionRevert('synthetic', 3, 'execution reverted', '0x');
        }
        throw Error(`unexpected ${method}`);
    } }, a(9));
    reader.call = async <T>(...[, , name, args]: Parameters<P9Reader['call']>) => (name === 'isExcluded' ? state.excluded.has(String(args[0]).toLowerCase()) : state.pending) as T;
    const planner = new P9Planner(reader, ps, { executor: a(10), router: a(11), creatorRegistry: a(12), desk: a(13), lineControl: a(14), quoteRegistry: a(15) }, [WALLET8],
        { floorRaw: { [QUOTE8]: 1000n }, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage: 2 }, { async simulate() { throw Error('not used'); } });
    const alert = (holder: Address) => store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `${UNMARKABLE_POOL_ALERT}:${TOKEN8}:${holder}`)?.state;
    return { store, planner, state, alert };
}

test('round 8 T8: factory() alone is not a pool: a smart wallet and a pair of other tokens are paid; a pair or Curve pool of the token is unmarkable and alerted', async () => {
    const f = unmarkableRig();
    const out = await f.planner.dividends(LAUNCH8, WALLET8, 100n, [PAIR, CURVE, FOREIGN_PAIR, SMART_WALLET]);
    assert.deepEqual(out.map(x => x.targets[0]), [`${TOKEN8}:dividend:${FOREIGN_PAIR}`, `${TOKEN8}:dividend:${SMART_WALLET}`]);
    assert.deepEqual([f.alert(PAIR), f.alert(CURVE), f.alert(FOREIGN_PAIR), f.alert(SMART_WALLET)], ['firing', 'firing', undefined, undefined]);
    f.store.close();
});

test('round 8 T8: p9:unmarkable-pool resolves once the pool is marked by anyone (excluded) or its pending drops below the floor (planner and holder runtime)', async () => {
    const f = unmarkableRig();
    await f.planner.dividends(LAUNCH8, WALLET8, 100n, [PAIR, CURVE]);
    assert.deepEqual([f.alert(PAIR), f.alert(CURVE)], ['firing', 'firing']);
    // Someone else marked PAIR: excluded, never gated again.
    f.state.excluded.add(PAIR);
    await f.planner.dividends(LAUNCH8, WALLET8, 101n, [PAIR, CURVE]);
    assert.deepEqual([f.alert(PAIR), f.alert(CURVE)], ['resolved', 'firing']);
    // CURVE's pending falls under the floor (1,000 raw).
    f.state.pending = 999n;
    await f.planner.dividends(LAUNCH8, WALLET8, 102n, [CURVE]);
    assert.equal(f.alert(CURVE), 'resolved');
    f.store.close();
    // The holder service's P9 loop settles on the same two branches.
    const holder = readFileSync(join(root, 'src', 'modules', 'holders', 'runtime.ts'), 'utf8');
    assert.equal(holder.match(/p\.settleUnmarkable\(l\.token, holder\);/g)?.length, 2);
    assert.match(holder, /'isExcluded', \[holder\], block\)\) \{\s*this\.db\.clear\(target, Number\(block\)\);\s*\/\/[^\n]*\n\s*p\.settleUnmarkable/);
});

const ERROR_STRING = parseAbiItem('error Error(string)'), WRAPPED = parseAbiItem('error WrappedError(address target, bytes4 selector, bytes reason, bytes details)');
const errorString = (message: string) => encodeErrorResult({ abi: [ERROR_STRING], errorName: 'Error', args: [message] });
const wrap = (reason: Hex, details: Hex = '0x') => encodeErrorResult({ abi: [WRAPPED], errorName: 'WrappedError', args: [a(0x3600), '0xa9059cbb', reason, details] });

test('round 8 T8 (T16): Arc USDC\'s Error("Blocked address") inside v4\'s WrappedError (0x90bfb865), once or nested, long details or not, is AR-5; a wrapped non-blocklist revert is not', () => {
    assert.equal(wrap(errorString('x')).slice(0, 10), WRAPPED_ERROR_SELECTOR);
    const blocked = errorString('Blocked address');
    for (const [data, what] of [[wrap(blocked), 'one wrap'], [wrap(wrap(blocked)), 'two wraps'], [wrap(blocked, ('0x' + 'ab'.repeat(400)) as Hex), 'long details (the JSON is cut)']] as const) {
        const text = revertText({ code: 3, message: 'execution reverted', data });
        assert.ok(text.length <= 512, what);
        assert.doesNotThrow(() => JSON.parse(text), `${what}: still JSON`);
        assert.deepEqual(ar5Revert(text), { message: 'Blocked address' }, what);
    }
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted', data: wrap(errorString('insufficient balance')) })), undefined);
    assert.equal(ar5Revert(revertText({ code: 3, message: 'execution reverted', data: wrap('0x12345678') })), undefined);
});

test('round 8 T8 (T16): the planner holds a target whose simulation reverted with a wrapped blocklist revert (noteAr5)', async () => {
    const store = Store.open(':memory:'), reader = new P9Reader({ async request<T>(): Promise<T> { throw Error('no raw RPC'); } });
    const planner = p9Planner(store, reader);
    planner.external = (async <T>() => false as T) as P9Planner['external'];
    const action = p9Action('claimDividendsFor', ESCROW8, [a(0x801)], `${TOKEN8}:dividend:${a(0x801)}`, { holder: a(0x801), caller: KEEPER });
    const revert = revertText({ code: 3, message: 'execution reverted', data: wrap(errorString('Blocked address')) });
    assert.equal(await planner.noteAr5(LAUNCH8, action, revert, 500n), true);
    assert.equal(ar5Held(store, action.targets[0]!, 501n), true);
    assert.equal(store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `p9:ar-5:${action.targets[0]}`)?.state, 'firing');
    store.close();
});

test('round 8 T8: the bond read is simulated read-only from the monitor with the refresh duty off: not proved raises p9:bond-refresh-failed (source monitor), proved resolves it; USD quotes and bonded launches are skipped', async () => {
    const store = Store.open(':memory:'), reader = new P9Reader({ async request<T>(): Promise<T> { throw Error('no raw RPC'); } });
    const planner = p9Planner(store, reader), s = { usd: false, bonded: new Set<string>(), proved: false, simulated: 0, bondedReads: 0 };
    assert.equal(planner.policy.bondRefresh, undefined, 'the duty is off');
    reader.call = (async <T>(...[, , name, args]: Parameters<P9Reader['call']>) => {
        if (name === 'isUsd') return s.usd as T;
        if (name === 'kind') return 0 as T;
        if (name === 'bonded') { s.bondedReads++; return s.bonded.has(String(args[0] ?? '')) as T; }
        if (name === 'pricePools') return [[{ pool: a(0x5001), poolId: H32 }], 0] as T;
        throw Error(`unexpected ${name}`);
    }) as P9Reader['call'];
    planner.verifiedWith = async (action) => { s.simulated++; assert.equal(decodeCall({ abi: parseAbi(['function refreshBondPrice(address)']), data: action.data }).functionName, 'refreshBondPrice'); return { proved: s.proved, revert: undefined }; };
    const key = `p9:bond-refresh-failed:${QUOTE8}`, alert = () => store.db.get<{ state: string; severity: string; payload: string }>('SELECT state,severity,payload FROM alerts WHERE key=?', key);
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 1000n), 'failed');
    assert.deepEqual([alert()?.state, alert()?.severity, JSON.parse(alert()!.payload).source], ['firing', 'critical', 'monitor']);
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 1000n + BOND_PROBE_BLOCKS - 1n), 'skipped', 'at most every BOND_PROBE_BLOCKS');
    s.proved = true;
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 1000n + BOND_PROBE_BLOCKS), 'proved');
    assert.equal(alert()?.state, 'resolved');
    assert.equal(s.simulated, 2, 'simulated, never sent: no lane is involved');
    s.usd = true;
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 2000n), 'skipped', 'a USD quote has no bond read');
    s.usd = false;
    planner.reader.call = (async <T>(...[, , name]: Parameters<P9Reader['call']>) => { if (name === 'isUsd') return false as T; if (name === 'bonded') { s.bondedReads++; return true as T; } throw Error(name); }) as P9Reader['call'];
    const before = s.bondedReads;
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 3000n), 'skipped', 'every launch bonded');
    assert.equal(await planner.probeBondRefresh(QUOTE8, [LAUNCH8], 4000n), 'skipped');
    assert.equal(s.bondedReads - before, 1, 'a bonded launch is read once');
    store.close();
    const runner = readFileSync(join(root, 'src', 'modules', 'p9', 'monitor-runner.ts'), 'utf8');
    assert.match(runner, /for \(const quote of quotes\) await run\(`bond:\$\{quote\}`, \(\) => p\.probeBondRefresh\(quote, launches\.filter\(l => l\.quote\.toLowerCase\(\) === quote\), block\)\);/);
});

test('round 8 T8: a revoked quote\'s route alerts resolve (critical p9:quote-unpriced included, and their condition timers); another quote\'s, and the same quote\'s non-route alerts, stand', () => {
    const store = Store.open(':memory:'), A = a(0xa1), B = a(0xb1);
    const keys = [`p9:quote-unpriced:${A}`, `p9:price-liquidity:${A}:0x${'11'.repeat(32)}`, `p9:twap-guard-missing:${A}`, `condition:p9:route-thin:${A}`,
        `p9:quote-unpriced:${B}`, `p9:addon-feed-stale:${A}`, `p9:router-pending:${A}:burn`];
    for (const k of keys) raiseAlert(store, nullLogger, k, 'critical', {}, 1);
    const resolved = settleQuoteRoute(store, A, 2);
    assert.deepEqual(resolved.sort(), keys.slice(0, 4).sort());
    for (const k of keys.slice(4)) assert.equal(store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', k)?.state, 'firing', k);
    store.close();
    const runner = readFileSync(join(root, 'src', 'modules', 'p9', 'monitor-runner.ts'), 'utf8');
    assert.match(runner, /'revoked', \[quote\], block\)\) \{ settleQuoteRoute\(m\.store, quote, now\); return; \}/);
});

test('round 8 T8: a P9 skip run ends without a proved send when a completed plan no longer has its work (and nothing is in flight); a crank group held by its schedule keeps it', () => {
    const store = Store.open(':memory:'), ps = new P9Store(store), T = TOKEN8.toLowerCase(), H1 = a(0x801);
    const run = (target: string) => { for (let i = 0; i < 5; i++) recordSkipRun(store, nullLogger, { key: `skip-run:p9:${target}`, module: 'p9', target, threshold: 5, reason: 2 }, 1 + i); };
    for (const t of [`${T}:crankBuy`, `${T}:crankLiquidity`, `${T}:dividend:${H1}`, `${T}:dividend:${a(0x802)}`, `${a(0x999)}:crankBuy`]) run(t);
    const firing = (t: string) => store.db.get<{ state: string }>('SELECT state FROM alerts WHERE key=?', `skip-run:p9:${t}`)?.state;
    assert.equal(firing(`${T}:crankBuy`), 'firing');
    ps.schedule(TOKEN8, 1, 600n, 'BUCKET', 500n); // the liquidity group waits for its bucket
    const cleared = settleSkipRuns(ps, T, { actions: [], refused: [{ target: `${T}:dividend:${a(0x802)}` }], held: [] }, 500n, () => false, 10);
    assert.deepEqual(cleared, [`${T}:crankBuy`, `${T}:dividend:${H1}`], 'gone: crankBuy (due, not planned), the first dividend (not planned)');
    assert.deepEqual([firing(`${T}:crankBuy`), firing(`${T}:crankLiquidity`), firing(`${T}:dividend:${a(0x802)}`), firing(`${a(0x999)}:crankBuy`)], ['resolved', 'firing', 'firing', 'firing'],
        'held by its schedule, refused this pass (still due), another launch: kept');
    assert.deepEqual(settleSkipRuns(ps, T, { actions: [], refused: [], held: [] }, 500n, t => t === `${T}:dividend:${a(0x802)}`, 11), [], 'in flight: kept');
    store.close();
    const crank = readFileSync(join(root, 'src', 'processes', 'crank.ts'), 'utf8');
    assert.match(crank, /settleSkipRuns\(p9\.module\.planner\.store, launch\.token, plan, plan\.block, inFlight\);/);
});

test('round 8 T8: an add-on skip run ends when the feed is sampled inside its spacing (by anyone), without a proved poke of ours', async () => {
    let pushing = true;
    const f = addonRig(b => pushing && b === 502n ? BASE + PUSH : BASE);
    for (let i = 0; i < 3; i++) await f.duty.tick(502n, 1030n, { lane: f.lane }, 1_000 + i);
    const key = `p9:addon-poke-skip-run:${WETH}`;
    assert.equal(f.alert(key)?.state, 'firing');
    pushing = false;
    // Another keeper's poke landed: the feed's next due time is in the future at this head.
    await f.duty.tick(503n, 1029n, { lane: f.lane }, 5_000);
    assert.equal(f.alert(key)?.state, 'resolved');
    assert.equal(f.store.db.get('SELECT 1 FROM keeper_runtime WHERE key=?', key), undefined);
    f.store.close();
});

test('round 8 T8: the three startup refusals are in the keeper\'s own docs (HANDOFF), with the code that raises them', () => {
    const handoff = readFileSync(join(root, 'HANDOFF.md'), 'utf8'), config = readFileSync(join(root, 'src', 'core', 'config', 'index.ts'), 'utf8');
    for (const [doc, code] of [
        [/`KEEPER_RPC_DEADLINE_MS` is not at least `KEEPER_RPC_TIMEOUT_MS` \(`:431`/, /KEEPER_RPC_DEADLINE_MS \(\$\{deadlineMs\}\) must be at least KEEPER_RPC_TIMEOUT_MS/],
        [/`KEEPER_LEASE_TTL_MS` is not at least 2 × `KEEPER_RPC_DEADLINE_MS` \(`:484-485`/, /must be at least 2 × KEEPER_RPC_DEADLINE_MS/],
        [/`KEEPER_KEYSTORES` needs `KEEPER_RPC_SEND_URLS`: keystores with an\s+empty send list are refused, nothing could broadcast \(`:482`\)/, /KEEPER_KEYSTORES is set but KEEPER_RPC_SEND_URLS is empty/],
    ] as const) { assert.match(handoff, doc); assert.match(config, code); }
});
