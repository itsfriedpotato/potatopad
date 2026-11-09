// Portal 9 round 9 F7 (docs/portal9/audit/round9/FIX_F7.md): a Portal 8 buy duty whose every size reverts with a sizing
// error (PriceMovedTooFar, FillBelowReference) is a named plan error, so the cutover preflight cannot say "stoppable"
// while that buy is still due. Before, the halving loop ended with no action and no error: T5's fork run, mode (d).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult } from 'viem';
import type { Address, Hex } from 'viem';
import { Store } from '../src/core/store/index.ts';
import type { Log } from '../src/core/rpc/pool.ts';
import { P8Runtime } from '../src/modules/p8/runtime.ts';
import { ACTIONS, FIELDS } from '../src/modules/p8/abi.ts';
import type { Field } from '../src/modules/p8/abi.ts';
import type { Kind } from '../src/modules/p8/actions.ts';
import type { Launch } from '../src/modules/p8/store.ts';
import { p8SendStall, recordP8Pass } from '../src/modules/p8/operations.ts';
import { main as cutoverMain } from '../scripts/cutover-compare.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address, H = ('0x' + '11'.repeat(32)) as Hex;
const l: Launch = { token: a(1), creator: a(2), hook: a(3), escrow: a(4), locker: a(5), positionId: '1', tickStart: 0, tickBond: 200, tokenIsToken0: true, quote: a(6), payout: a(6), quoteDecimals: 6, poolId: H, burn: a(7), liquidity: a(8), lock: a(9) };
const WALLET = a(99), BUYS = ['buyAndBurn', 'buyAndAdd', 'buyAndLock'] as const;
const target = (kind: Kind) => `p8:${l.token}:${kind}`;
const sizing = (name: 'PriceMovedTooFar' | 'FillBelowReference') => Object.assign(Error('execution reverted'), {
    data: name === 'PriceMovedTooFar' ? encodeErrorResult({ abi: ACTIONS, errorName: name, args: [0, 201] }) : encodeErrorResult({ abi: ACTIONS, errorName: name, args: [1n, 2n] }) });
const sizeOf = (data: Hex) => decodeFunctionData({ abi: ACTIONS, data }).args!.at(-1);

/**
 * The P8 runtime on one launch (floor 1 raw), its fields from `fields` (0 when absent), and every buy simulation
 * answered by `answer(kind, amount)`: 'pass' (the call did work) or the error it throws. claimTreasury always does work.
 * `tried` keeps each buy size simulated, per kind. `plan()` is the crank's call (crank.ts:296).
 */
function rig(fields: Partial<Record<Field, bigint>>, answer: (kind: Kind, amount: bigint, store: Store) => 'pass' | Error, path = ':memory:') {
    const store = Store.open(path), tried: Partial<Record<Kind, bigint[]>> = {};
    const rpc = { async request<T>(_method?: string, params?: unknown[]): Promise<T> {
        const d = decodeFunctionData({ abi: ACTIONS, data: (params![0] as { data: Hex }).data }), kind = d.functionName as Kind;
        if (kind !== 'claimTreasury') {
            const amount = d.args!.at(-1) as bigint;
            (tried[kind] ??= []).push(amount);
            const verdict = answer(kind, amount, store);
            if (verdict !== 'pass') throw verdict;
        }
        return encodeFunctionResult({ abi: ACTIONS, functionName: kind, result: 1n }) as T;
    }, async getLogs(): Promise<Log[]> { return []; } };
    const runtime = new P8Runtime(store, rpc, { portal: a(20), fromBlock: 10, thresholds: { [l.quote]: '10' }, failover: { enabled: true, teamDecision: 'offline test decision', floors: { [l.quote]: '1' } } });
    runtime.db.save(l, 10);
    runtime.db.commit('launches', 10, H);
    runtime.reader.call = async () => 1n as never; // launchCount: the one launch
    runtime.reader.fields = async () => Object.fromEntries(FIELDS.map(f => [f, fields[f] ?? 0n])) as never;
    return { store, tried, plan: () => runtime.plan(l, WALLET, 10, 'CRANK', true, 'crank') };
}
type Plan = Awaited<ReturnType<P8Runtime['plan']>>;
/** crank.ts:297-313 after the plan: the lane accepts the first action, then the tick's stall and its pass record. */
function crankTick(store: Store, plan: Plan, now: number) {
    const results = plan.actions.length ? [{ status: 'submitted' }] : [];
    const stall = p8SendStall(plan.actions.length, results, false, plan.errors.length);
    return recordP8Pass(store, { live: true, known: [l.token], planned: l.token, ...(stall ? { stall } : {}), ...(plan.errors.length ? { planErrors: plan.errors } : {}) }, now);
}
/** `cutover-compare.ts preflight` on the store at `path`, in process: its exit code and its report. */
async function preflight(path: string, now: number) {
    let out = '', err = '';
    const code = await cutoverMain(['preflight'], { KEEPER_DB_PATH: path }, { out: s => { out += s; }, err: s => { err += s; } }, { chain: undefined as never, now });
    assert.equal(err, '');
    return { code, report: JSON.parse(out) as { oldKeeperStoppable: boolean; reasons: string[] } };
}
/** One of our own P8 sends of `kind` in flight (pending), as the journal holds it. */
const pendingRow = (store: Store, kind: Kind) => store.db.run(`INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, targets, state, created_at, updated_at, module, kind, action_id,
    to_addr, calldata, gas, gas_price, out, send_status) VALUES (5042, ?, 0, ?, '0x', ?, 'pending', 0, 0, 'p8', ?, ?, ?, '0x', 1, '1', 1, 'accepted')`,
    WALLET, H, JSON.stringify([target(kind)]), kind, `f7-${kind}`, l.burn);

test('round 9 F7 (T5 mode d): the three executors revert PriceMovedTooFar at every size: a SizingExhausted plan error per due lane, and the preflight on that store exits 2 naming it', async () => {
    const d = mkdtempSync(join(tmpdir(), 'r9-f7-')), t0 = 3_000_000, due = { owedTreasury: 11n, budgetBurn: 11n, budgetLiquidity: 11n, budgetLock: 11n };
    try {
        const path = join(d, 'keeper.sqlite'), f = rig(due, () => sizing('PriceMovedTooFar'), path);
        const plan = await f.plan();
        assert.deepEqual(plan.actions.map(x => x.kind), ['claimTreasury'], 'the claim is planned, no buy');
        assert.deepEqual(f.tried, { buyAndBurn: [11n, 5n, 2n, 1n], buyAndAdd: [11n, 5n, 2n, 1n], buyAndLock: [11n, 5n, 2n, 1n] }, 'each lane halves to the floor, then the next lane is tried');
        assert.deepEqual(plan.errors.map(e => e.target), BUYS.map(target));
        for (const [i, kind] of BUYS.entries())
            assert.equal(plan.errors[i]!.error, `SizingExhausted: ${kind} on ${l.token} reverted PriceMovedTooFar at every size from 11 down to 1 (4 sizes, floor 1)`);
        recordP8Pass(f.store, { live: true, known: [l.token], planned: false }, t0); // the live window opens
        assert.equal(crankTick(f.store, plan, t0 + 1000).stall, 'plan-error', 'a plan-error stall although the claim went out');
        f.store.close();
        const v = await preflight(path, t0 + 2000);
        assert.equal(v.code, 2);
        assert.equal(v.report.oldKeeperStoppable, false);
        assert.match(v.report.reasons.join(' | '), /\(plan errors\); first: p8:0x0+1:buyAndBurn: SizingExhausted: buyAndBurn on 0x0+1 reverted PriceMovedTooFar at every size from 11 down to 1 \(4 sizes, floor 1\)/);
        // The control is the keeper before the fix: the same tick without those errors counts the launch as planned, and the
        // preflight says stoppable (exit 0) with all three buys still due, as T5's fork run found.
        const before = join(d, 'before.sqlite'), g = Store.open(before);
        recordP8Pass(g, { live: true, known: [l.token], planned: false }, t0);
        assert.equal(crankTick(g, { ...plan, errors: [] }, t0 + 1000).stall, null);
        g.close();
        assert.equal((await preflight(before, t0 + 2000)).code, 0);
    } finally { rmSync(d, { recursive: true, force: true }); }
});

test('round 9 F7: the 13-size cap ends the halving above the floor and is SizingExhausted too, naming the last size tried; mixed sizing errors are both named', async () => {
    let f = rig({ budgetBurn: 1n << 20n }, () => sizing('FillBelowReference'));
    let plan = await f.plan();
    assert.equal(plan.actions.length, 0);
    assert.deepEqual([f.tried.buyAndBurn!.length, f.tried.buyAndBurn!.at(-1)], [13, 256n]);
    assert.deepEqual(plan.errors, [{ target: target('buyAndBurn'), error: `SizingExhausted: buyAndBurn on ${l.token} reverted FillBelowReference at every size from 1048576 down to 256 (13 sizes, floor 1)` }]);
    f.store.close();
    f = rig({ budgetBurn: 11n }, (_kind, amount) => sizing(amount === 11n || amount === 2n ? 'PriceMovedTooFar' : 'FillBelowReference'));
    plan = await f.plan();
    assert.deepEqual(plan.errors.map(e => e.error), [`SizingExhausted: buyAndBurn on ${l.token} reverted PriceMovedTooFar or FillBelowReference at every size from 11 down to 1 (4 sizes, floor 1)`]);
    f.store.close();
});

test('round 9 F7: a sizing revert at full size that passes below it is no plan error, and the passing size is planned as before', async () => {
    // Passes at 5 and below: 11 reverts, 5 passes, the safer half 2 passes too and is the one planned (unchanged).
    let f = rig({ budgetBurn: 11n, budgetLiquidity: 11n }, (_kind, amount) => amount > 5n ? sizing('PriceMovedTooFar') : 'pass');
    let plan = await f.plan();
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(f.tried, { buyAndBurn: [11n, 5n, 2n] }, 'one lane acts; the next is not tried');
    assert.deepEqual(plan.actions.map(x => [x.kind, sizeOf(x.data)]), [['buyAndBurn', 2n]]);
    f.store.close();
    // Passes at 5 only: the safer half's own sizing revert keeps 5, and is no plan error either.
    f = rig({ budgetBurn: 11n }, (_kind, amount) => amount === 5n ? 'pass' : sizing('FillBelowReference'));
    plan = await f.plan();
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(f.tried.buyAndBurn, [11n, 5n, 2n]);
    assert.deepEqual(plan.actions.map(x => [x.kind, sizeOf(x.data)]), [['buyAndBurn', 5n]]);
    f.store.close();
});

test('round 9 F7: a pending target ends the halving with no plan error, at the first size or after sizing reverts', async () => {
    // In flight before the plan: buyAndBurn is not simulated; the other two lanes exhaust and are named.
    let f = rig({ budgetBurn: 11n, budgetLiquidity: 11n, budgetLock: 11n }, () => sizing('PriceMovedTooFar'));
    pendingRow(f.store, 'buyAndBurn');
    let plan = await f.plan();
    assert.equal(f.tried.buyAndBurn, undefined);
    assert.deepEqual(plan.errors.map(e => e.target), [target('buyAndAdd'), target('buyAndLock')]);
    f.store.close();
    // In flight after the first sizing revert (a send of it journaled meanwhile): the halving stops there, unnamed.
    f = rig({ budgetBurn: 11n }, (kind, _amount, store) => { pendingRow(store, kind); return sizing('PriceMovedTooFar'); });
    plan = await f.plan();
    assert.deepEqual(f.tried.buyAndBurn, [11n]);
    assert.deepEqual(plan.errors, []);
    f.store.close();
});

test('round 9 F7: a sizing revert then another fault is one plan error, the fault; a later lane that passes still acts, and an exhausted lane beside a send is a plan-error stall', async () => {
    let f = rig({ budgetBurn: 11n, budgetLiquidity: 11n }, (kind, amount) => kind !== 'buyAndBurn' ? 'pass' : amount === 11n ? sizing('PriceMovedTooFar') : Error('boom'));
    let plan = await f.plan();
    assert.deepEqual(f.tried, { buyAndBurn: [11n, 5n], buyAndAdd: [11n] });
    assert.deepEqual(plan.errors, [{ target: target('buyAndBurn'), error: 'Error: boom' }]);
    assert.deepEqual(plan.actions.map(x => [x.kind, sizeOf(x.data)]), [['buyAndAdd', 11n]]);
    f.store.close();
    // The largest lane exhausts, the next passes at its full size: the buy goes out and the exhausted duty is named.
    f = rig({ budgetBurn: 11n, budgetLiquidity: 7n }, kind => kind === 'buyAndBurn' ? sizing('PriceMovedTooFar') : 'pass');
    plan = await f.plan();
    assert.deepEqual(plan.actions.map(x => [x.kind, sizeOf(x.data)]), [['buyAndAdd', 7n]]);
    assert.deepEqual(plan.errors.map(e => e.target), [target('buyAndBurn')]);
    assert.equal(p8SendStall(plan.actions.length, [{ status: 'submitted' }], false, plan.errors.length), 'plan-error');
    f.store.close();
});
