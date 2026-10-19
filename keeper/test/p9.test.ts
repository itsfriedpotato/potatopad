import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { toFunctionSelector, toEventSelector, encodeFunctionResult, decodeFunctionData, encodeEventTopics, encodeAbiParameters, parseAbiParameters } from 'viem';
import { formatAbiItem } from 'viem/utils';
import type { Hex, Address, AbiEvent } from 'viem';
import { abis, VENDORED, event } from '../src/modules/p9/abi.ts';
import { P9Reader, poolMap, dirtyToken } from '../src/modules/p9/read.ts';
import type { Launch, Log } from '../src/modules/p9/read.ts';
import { ACTION_EVENTS, proveAction } from '../src/modules/p9/events.ts';
import type { Action } from '../src/modules/p9/events.ts';
import { estimateAction } from '../src/modules/p9/gas.ts';
import { GasPlanner } from '../src/core/gas/index.ts';
const A = ('0x' + '11'.repeat(20)) as Address, B = ('0x' + '22'.repeat(20)) as Address, C = ('0x' + '33'.repeat(20)) as Address;
const P = ('0x' + '44'.repeat(32)) as Hex;
const launch: Launch = { token: A, hook: B, escrow: C, locker: B, quote: C, poolId: P, positionId: 1n, tickStart: -100, tickBond: 100, tokenIsToken0: true };
const load = (f: string) => readFileSync(fileURLToPath(new URL(`../abi/p9/${f}`, import.meta.url)), 'utf8');
console.log('GK12 population: 12 real production ABIs / 486 function-event pins from source-verified 45f3f996 artifacts (run A5c build); live P9 deployment population unavailable (not deployed per handoff). Tests below are synthetic mechanisms, not live acceptance.');
test('all vendored ABI bytes and 486 selectors/topics remain source-pinned (the post-regeneration vendoring, no deltas)', () => {
    const sources = JSON.parse(load('SOURCES.json')), pins = JSON.parse(load('PINS.json'));
    let n = 0;
    assert.equal(sources.commit, '45f3f996070da561dccc3e6bba324cb7a66d2c42');
    // Every vendored file is a contract the keeper speaks, and the vesting vault is one of them (no hand-written ABI left).
    assert.ok(VENDORED.includes('VestingVault'));
    assert.deepEqual(Object.keys(sources.files).sort(), VENDORED.map(c => `ArgusV6${c}.json`).sort());
    assert.deepEqual(Object.keys(pins).sort(), VENDORED.map(c => `ArgusV6${c}`).sort());
    for (const c of VENDORED) {
        const name = `ArgusV6${c}`;
        assert.equal(createHash('sha256').update(load(`${name}.json`)).digest('hex'), sources.files[`${name}.json`].sha256);
        const actual: Record<string, string> = {};
        for (const item of abis[c])
            if (item.type === 'function' || item.type === 'event') {
                actual[formatAbiItem(item)] = item.type === 'function' ? toFunctionSelector(item) : toEventSelector(item);
                n++;
            }
        assert.deepEqual(actual, pins[name]);
    }
    assert.equal(n, 486);
    assert.equal(toFunctionSelector('launchCount()'), '0x27cca59f');
    // AF-121: Launched ends with `address launcher` (uint16[4] alloc since the lane removal); the deploy-scripts report §12.
    assert.equal(toEventSelector(event('Portal', 'Launched')), '0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73');
});
test('discovery preserves Portal9 struct, pagination and one snapshot; failed reads never become zero', async () => {
    const seen: unknown[][] = [];
    const rpc = { async request<T>(m: string, p: unknown[] = []): Promise<T> {
            seen.push(p);
            if (m === 'eth_getCode')
                return '0x1234' as T;
            const call = p[0] as {
                data: Hex;
            };
            const d = decodeFunctionData({ abi: abis.Portal, data: call.data });
            const result = d.functionName === 'launchCount' ? 2n : d.functionName === 'tokenAt' ? A : launch;
            return encodeFunctionResult({ abi: abis.Portal, functionName: d.functionName, result }) as T;
        } };
    const reader = new P9Reader(rpc, B), page = await reader.discover(123n, 0n, 1);
    assert.equal(page.total, 2n);
    assert.equal(page.next, 1n);
    assert.deepEqual(page.launches, [launch]);
    assert.ok(seen.every(p => p[1] === '0x7b'));
    await assert.rejects(reader.discover(123n, 3n), /regressed/);
    await assert.rejects(new P9Reader({ async request() { throw Error('offline'); } }, B).discover(1n), /offline/);
    assert.equal((await new P9Reader(rpc).discover(1n)).status, 'not-configured');
    await assert.rejects(new P9Reader({ async request<T>() { return '0x' as T; } }, B).discover(1n), /no code/);
    assert.throws(() => poolMap([launch, launch]), /duplicate/);
});
test('literal ABI launch vector (20 data words, AF-121) decodes signed ticks, creator and launcher apart, and rejects foreign/removed/old-shape logs', () => {
    const reader = new P9Reader({ async request<T>() { throw Error('unused'); } }, B);
    const L = ('0x' + '55'.repeat(20)) as Address; // a contract launcher whose WALLET launch names A... as creator of record
    const topics = [toEventSelector(event('Portal', 'Launched')), ('0x' + A.slice(2).padStart(64, '0')), ('0x' + C.slice(2).padStart(64, '0')), ('0x' + C.slice(2).padStart(64, '0'))] as Hex[];
    const old = 'bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256';
    const values = [P, B, C, B, 1n, 0, P, P, 100, 200, [1000, 3000, 3000, 3000], 3000, -100, 100, 100000000n, 10n] as const;
    const data = encodeAbiParameters(parseAbiParameters(`${old},address`), [...values, L]);
    assert.equal((data.length - 2) / 64, 20, '20 data words');
    const log = { address: B, topics, data };
    const d = reader.decodeLaunch(log);
    assert.equal(d.token, A);
    assert.equal(d.creator, C, 'creator of record: the second indexed topic');
    assert.equal(d.launcher, L, 'launcher: the last data word');
    assert.equal(d.tickStart, -100);
    assert.equal(d.positionId, 1n);
    assert.equal(d.launchFee, 10n, 'the first 19 words keep their offsets');
    assert.throws(() => reader.decodeLaunch({ ...log, address: C }));
    assert.throws(() => reader.decodeLaunch({ ...log, removed: true }));
    // The pre-AF-121 shape (19 words, topic0 0xbeab4017…) is refused, by topic0 and by data size.
    assert.throws(() => reader.decodeLaunch({ ...log, data: encodeAbiParameters(parseAbiParameters(old), values) }));
    assert.throws(() => reader.decodeLaunch({ ...log, topics: ['0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c', ...topics.slice(1)] as Hex[] }));
    assert.throws(() => reader.decodeLaunch({ ...log, data: encodeAbiParameters(parseAbiParameters(`${old},address`), [...values, ('0x' + '00'.repeat(20)) as Address]) }), /launcher/);
});
function makeLog(e: AbiEvent, args: Record<string, unknown>, address = B): Log {
    return { address, topics: encodeEventTopics({ abi: [e], eventName: e.name, args }) as Hex[], data: encodeAbiParameters(e.inputs.filter(i => !i.indexed), e.inputs.filter(i => !i.indexed).map(i => args[i.name!])) };
}
test('crank proof requires both groups and exact token/emitter, accepts skips, malformed logs fail', () => {
    const mk = (group: number) => makeLog(event('LaneExecutor', 'CrankSkipped'), { token: A, group, reason: 0 });
    const input = { action: 'crank' as const, emitter: B, match: { token: A } };
    assert.equal(proveAction(input, '0x1', [mk(0)]), 'no-proof');
    assert.equal(proveAction(input, '0x1', [mk(0), mk(1)]), 'proved');
    assert.equal(proveAction(input, '0x1', [mk(0), { ...mk(1), address: C }]), 'no-proof');
    assert.equal(proveAction(input, '0x0', [mk(0), mk(1)]), 'reverted');
    assert.equal(proveAction(input, '0x1', [{ ...mk(0), data: '0x' }, mk(1)]), 'no-proof');
});
test('creator keeper must never count as activity; silent no-op has no proof', () => {
    const args = { token: A, leg: 1n, payee: C, caller: B, amount: 100n, selfActive: false, byCreatorOfRecord: false };
    const input = { action: 'claimCreatorLeg' as const, emitter: B, match: { token: A, leg: 1n, payee: C, caller: B } };
    assert.equal(proveAction(input, '0x1', [makeLog(event('Escrow', 'CreatorClaimed'), args)]), 'proved');
    assert.equal(proveAction(input, '0x1', [makeLog(event('Escrow', 'CreatorClaimed'), { ...args, selfActive: true })]), 'no-proof');
    assert.equal(proveAction({ action: 'markPool', emitter: A, match: { pool: B } }, '0x1', []), 'no-proof');
});
const actionArgs: Record<Action, readonly unknown[]> = { crank: [A], crankBuy: [A], crankLiquidity: [A], pushTreasury: [], claimDividendsFor: [A], claimCreator: [], claimCreatorEpoch: [1n], claimCreatorLeg: [1n, 0n], redeem: [A], distribute: [A], withdraw: [0, A], sweepNativeDust: [], expire: [1n], withdrawRouterFees: [], markPool: [A], refreshBond: [], refreshBondPrice: [A] };
test('all 17 real action kinds map to ABI events and per-action GK2 gas simulation; revert/ceilings refuse', async () => {
    const calls: string[] = [];
    const rpc = { async request<T>(m: string, p: unknown[] = []): Promise<T> { calls.push(m); return (m === 'eth_call' ? '0x' : m === 'eth_createAccessList' ? { accessList: [], gasUsed: '0x186a0' } : m === 'eth_gasPrice' ? '0x1' : '0xffffffffff') as T; } };
    const planner = new GasPlanner(rpc, { maxGas: 1000000n, maxGasPriceWei: 10n, marginPct: 120, headroomPct: 110 });
    assert.equal(Object.keys(ACTION_EVENTS).length, 17);
    for (const action of Object.keys(actionArgs) as Action[]) {
        for (const e of ACTION_EVENTS[action].events)
            assert.ok(event(ACTION_EVENTS[action].contract, e));
        const p = await estimateAction(planner, action, B, C, actionArgs[action]);
        assert.equal(p.simulatedGas, 100000n);
        assert.equal(p.gas, 150000n);
        assert.equal(p.maxCost, 150000n);
    }
    assert.equal(calls.filter(m => m === 'eth_createAccessList').length, 17);
    await assert.rejects(estimateAction(new GasPlanner(rpc, { ...planner.limits, maxGas: 119999n }), 'crank', B, C, [A]), /ceiling/);
    const revert = { async request<T>(m: string): Promise<T> { return (m === 'eth_call' ? '0x' : { error: 'execution reverted' }) as T; } };
    await assert.rejects(estimateAction(new GasPlanner(revert, planner.limits), 'crank', B, C, [A]), /reverted/);
});
test('state only reads drawable lanes 1/3 (lane removal: no lane 4) at the pinned block', async () => {
    const lanes: number[] = [];
    const blocks: unknown[] = [];
    const rpc = { async request<T>(m: string, p: unknown[] = []): Promise<T> {
            assert.equal(m, 'eth_call');
            blocks.push(p[1]);
            const call = p[0] as {
                data: Hex;
                to: Address;
            };
            const abi = call.to === C ? abis.Escrow : abis.LaneExecutor;
            const d = decodeFunctionData({ abi, data: call.data });
            let result: unknown;
            if (d.functionName === 'laneBudget') {
                lanes.push(Number(d.args![0]));
                result = 30n;
            }
            else if (d.functionName === 'minCrankRaw')
                result = 10n;
            else if (d.functionName === 'launchState')
                result = [100n, 1, 2, 3];
            else if (d.functionName === 'bucketState')
                result = [1, 2, 3, 4n];
            else
                result = [1n, 2n, 3n, 4n];
            return encodeFunctionResult({ abi, functionName: d.functionName, result }) as T;
        } };
    const s = await new P9Reader(rpc).state(B, launch, 99n);
    assert.deepEqual(lanes, [1, 3]);
    assert.ok(blocks.every(b => b === '0x63'));
    assert.equal(s.minCrankRaw, 10n);
    assert.deepEqual(s.budgets, { burn: 30n, liquidity: 30n });
    assert.deepEqual(s.bucketState, [1, 2, 3, 4n]);
});
test('proof cannot omit token identity to accept unrelated executor receipt', () => {
    assert.throws(() => proveAction({ action: 'crank', emitter: B, match: {} }, '0x1', []), /identity/);
});
test('basket unwrap outcome is keyed to basket; FeeBooked requires matching hook and poolId', () => {
    for (const [name, want] of [['BasketUnwrapped', 'proved'], ['BasketUnwrapFailed', 'deferred']] as const) {
        const l = makeLog(event('FeeRouter', name), { basket: A, amount: 1n });
        assert.equal(proveAction({ action: 'distribute', emitter: B, match: { token: A } }, '0x1', [l]), want);
    }
    const fee = event('TaxHook', 'FeeBooked');
    const args = Object.fromEntries(fee.inputs.map(i => [i.name, i.type === 'bytes32' ? P : i.type === 'bool' ? true : 1n]));
    const l = makeLog(fee, args);
    assert.equal(dirtyToken(l, [launch]), A);
    assert.equal(dirtyToken({ ...l, address: C }, [launch]), undefined);
    assert.equal(dirtyToken({ ...l, removed: true }, [launch]), undefined);
});
test('native dust zero is silent; zero/one/two failed destinations remain deferred', () => {
    const input = { action: 'sweepNativeDust' as const, emitter: B, match: {} };
    assert.match(ACTION_EVENTS.sweepNativeDust.silent, /NATIVE_DUST_UNIT/);
    assert.equal(proveAction(input, '0x1', []), 'no-proof');
    for (const [buybackPaid, teamPaid] of [[true, true], [false, true], [true, false], [false, false]]) {
        const l = makeLog(event('FeeRouter', 'NativeDustSwept'), { dust: 10n, toBuyback: 8n, buybackPaid, toTeam: 2n, teamPaid });
        assert.equal(proveAction(input, '0x1', [l]), buybackPaid && teamPaid ? 'proved' : 'deferred');
    }
});
