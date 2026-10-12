/**
 * Keeper follow-up Part B: the vesting vault's events, the Portal's dev-lock errors and new launch selectors, written by
 * hand against contracts dfbe2b19 (abi-delta.ts). The selectors are checked against the values the contracts' own
 * docs give (V5.md §7: launch 0x5c093a86; the brief: launchWithPermit 0x4ec8cc7f), which pins every LaunchParams type.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeEventLog, encodeAbiParameters, encodeErrorResult, encodeEventTopics, keccak256, toEventSelector, toFunctionSelector, toHex } from 'viem';
import type { Abi, AbiEvent, AbiFunction, Address, Hex } from 'viem';
import { abis, vendored, event, revertName } from '../src/modules/p9/abi.ts';
import { DELTA_COMMIT } from '../src/modules/p9/abi-delta.ts';
import { revertText } from '../src/modules/p9/simulation.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const fn = (abi: Abi, name: string) => abi.find(i => i.type === 'function' && i.name === name) as AbiFunction;
const sig = (s: string) => keccak256(toHex(s));

test('Portal launch / launchWithPermit selectors are the dfbe2b19 ones (uint16[4] alloc + DevLock devLock)', () => {
    assert.equal(DELTA_COMMIT, 'dfbe2b195f029de429901126b3b3ee377afa46d5');
    assert.equal(toFunctionSelector(fn(abis.Portal, 'launch')), '0x5c093a86');
    assert.equal(toFunctionSelector(fn(abis.Portal, 'launchWithPermit')), '0x4ec8cc7f');
    assert.equal(toFunctionSelector(fn(vendored.Portal, 'launch')), '0x59a8d3e5', 'the vendored ABI is the pre-lane-removal one');
    // wire / Wired: slot 7 renamed lockVault -> vestingVault, same types, so the same selector and topic.
    assert.equal(toFunctionSelector(fn(abis.Portal, 'wire')), toFunctionSelector(fn(vendored.Portal, 'wire')));
    assert.equal(toEventSelector(event('Portal', 'Wired')), toEventSelector(vendored.Portal.find(i => i.type === 'event' && i.name === 'Wired') as AbiEvent));
    const w = (event('Portal', 'Wired').inputs[0] as unknown as { components: readonly { name: string }[] }).components.map(c => c.name);
    assert.equal(w[7], 'vestingVault');
});

test('the Portal dev-lock errors and the vault errors are named in a revert; unknown or malformed data is not', () => {
    const portalError = (errorName: string) => encodeErrorResult({ abi: abis.Portal, errorName });
    assert.equal(portalError('BadDevLock'), toFunctionSelector('BadDevLock()'));
    assert.equal(revertName(portalError('BadDevLock')), 'BadDevLock()');
    assert.equal(revertName(portalError('DevLockWithoutBuy')), 'DevLockWithoutBuy()');
    assert.equal(revertName(encodeErrorResult({ abi: abis.VestingVault, errorName: 'NothingToRelease', args: [7n] })), 'NothingToRelease(7)');
    assert.equal(revertName(encodeErrorResult({ abi: abis.TakeoverDesk, errorName: 'IdentityLaunchNotTakeoverEligible', args: [a(5)] })), `IdentityLaunchNotTakeoverEligible(${a(5)})`);
    assert.equal(revertName('0x08c379a0' + encodeAbiParameters([{ type: 'string' }], ['BUCKET']).slice(2)), 'Error(BUCKET)');
    assert.equal(revertName('0xdeadbeef'), undefined, 'a selector no line ABI has');
    assert.equal(revertName('0x12'), undefined);
    assert.equal(revertName(undefined), undefined);
    // The removed executor error is no longer known to the keeper.
    assert.equal(revertName(toFunctionSelector('InsufficientGasForVault()')), undefined);
});

test('the reverted:<token>:<group> payload carries the error name first, so the 512-char cap never cuts it', () => {
    const text = revertText({ code: 3, message: 'execution reverted: ' + 'x'.repeat(600), data: encodeErrorResult({ abi: abis.Portal, errorName: 'DevLockWithoutBuy' }) });
    assert.ok(text.length <= 512);
    assert.equal(text.startsWith('{"error":"DevLockWithoutBuy()"'), true);
    assert.equal(JSON.parse(revertText({ code: 3, message: 'm', data: '0xdeadbeef' })).error, undefined);
});

test('vault Locked / Released / SurplusSwept decode, with topic0s distinct from the removed executor Locked and Portal 8', () => {
    assert.equal(toEventSelector(event('VestingVault', 'Locked')), sig('Locked(uint256,address,address,address,uint256,uint64,uint32,uint16)'));
    assert.equal(toEventSelector(event('VestingVault', 'Released')), sig('Released(uint256,address,address,uint256,uint256)'));
    assert.equal(toEventSelector(event('VestingVault', 'SurplusSwept')), sig('SurplusSwept(address,address,uint256,uint256)'));
    const oldExecutor = toEventSelector(vendored.LaneExecutor.find(i => i.type === 'event' && i.name === 'Locked') as AbiEvent);
    assert.notEqual(toEventSelector(event('VestingVault', 'Locked')), oldExecutor);
    assert.notEqual(toEventSelector(event('VestingVault', 'Locked')), sig('Locked(address,address,uint256,uint256)'), 'Portal 8 ArgusV5LockVault');
    const cases: [string, Record<string, unknown>][] = [
        ['Locked', { id: 3n, token: a(1), beneficiary: a(2), depositor: a(3), amount: 500n, firstUnlock: 1_700_086_400n, interval: 86400, count: 7 }],
        ['Released', { id: 3n, token: a(1), beneficiary: a(2), amount: 71n, releasedTotal: 142n }],
        ['SurplusSwept', { token: a(1), to: a(9), amount: 5n, lockedTotal: 358n }],
    ];
    for (const [name, args] of cases) {
        const e = event('VestingVault', name), bare = e.inputs.filter(i => !i.indexed);
        const log = { topics: encodeEventTopics({ abi: [e], eventName: name, args }) as [Hex, ...Hex[]], data: encodeAbiParameters(bare, bare.map(i => args[i.name!])) };
        const d = decodeEventLog({ abi: abis.VestingVault, ...log, strict: true });
        assert.equal(d.eventName, name);
        assert.deepEqual(d.args, args);
    }
});

test('vault views the keeper may read decode (getLock record shape, releasable, lockedTotal)', () => {
    const getLock = fn(abis.VestingVault, 'getLock');
    assert.equal(toFunctionSelector(getLock), toFunctionSelector('getLock(uint256)'));
    const rec = (getLock.outputs[0] as unknown as { components: readonly { type: string }[] }).components.map(c => c.type).join();
    assert.equal(rec, 'address,uint64,uint32,address,uint64,uint16,uint128,uint128', 'three slots per lock, design §C.1');
    for (const n of ['release', 'releaseMany', 'releasable', 'lockedTotal', 'locksOf', 'sweepable'])
        assert.ok(fn(abis.VestingVault, n), n);
});

test('LineControl: the one kind correction (Delta D1) is in the keeper ABI', () => {
    assert.equal(toEventSelector(event('LineControl', 'DexFactoryKindCorrected')), sig('DexFactoryKindCorrected(address,uint8,uint8)'));
    assert.equal(toFunctionSelector(fn(abis.LineControl, 'dexFactoryCorrected')), toFunctionSelector('dexFactoryCorrected(address)'));
});
