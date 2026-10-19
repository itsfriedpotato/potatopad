/**
 * Keeper follow-up Part B: the vesting vault's events, the Portal's dev-lock errors and new launch selectors. First
 * written by hand against contracts dfbe2b19; since the post-regeneration step they are the vendored ABIs (contracts at
 * 96fb5094). The selectors stay pinned to the values the contracts' own docs give (V5.md §7: launch 0x5c093a86; the
 * brief: launchWithPermit 0x4ec8cc7f), which pins every LaunchParams type.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeEventLog, encodeAbiParameters, encodeErrorResult, encodeEventTopics, keccak256, toEventSelector, toFunctionSelector, toHex } from 'viem';
import type { Abi, AbiFunction, Address, Hex } from 'viem';
import { abis, event, revertName } from '../src/modules/p9/abi.ts';
import { revertText } from '../src/modules/p9/simulation.ts';

const a = (n: number) => ('0x' + n.toString(16).padStart(40, '0')) as Address;
const fn = (abi: Abi, name: string) => abi.find(i => i.type === 'function' && i.name === name) as AbiFunction;
const sig = (s: string) => keccak256(toHex(s));

test('Portal launch / launchWithPermit selectors are the lane-removal + vault ones (uint16[4] alloc + DevLock devLock)', () => {
    assert.equal(toFunctionSelector(fn(abis.Portal, 'launch')), '0x5c093a86');
    assert.equal(toFunctionSelector(fn(abis.Portal, 'launchWithPermit')), '0x4ec8cc7f');
    // wire / Wired: slot 7 renamed lockVault -> vestingVault, same types, so the same selector and topic.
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
    const oldExecutor = sig('Locked(address,uint256,uint256,address)'); // the removed LaneExecutor Locked (contracts 3dab81ac)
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

test('Portal Launched (AF-121, contracts 45f3f996): the dev-lock-era fields plus a trailing unindexed launcher round-trip', () => {
    const e = event('Portal', 'Launched');
    assert.equal(toEventSelector(e), '0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73');
    assert.equal(toEventSelector(e), sig('Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)'));
    assert.deepEqual(e.inputs.filter(i => i.indexed).map(i => i.name), ['token', 'creator', 'quote']);
    assert.deepEqual(e.inputs.at(-1), { name: 'launcher', type: 'address', indexed: false, internalType: 'address' });
    const args = { token: a(1), creator: a(2), quote: a(3), poolId: ('0x' + '11'.repeat(32)) as Hex, hook: a(4), escrow: a(5), locker: a(6), positionId: 9n, payoutMode: 0,
        payoutHash: ('0x' + '22'.repeat(32)) as Hex, identityKey: ('0x' + '00'.repeat(32)) as Hex, buyTax: 100, sellTax: 200, alloc: [1000, 3000, 3000, 3000] as const, treasuryBps: 3000,
        tickStart: -60, tickBond: 60, quotePriceUsd: 10n ** 18n, launchFee: 5n, launcher: a(7) };
    const bare = e.inputs.filter(i => !i.indexed);
    const data = encodeAbiParameters(bare, bare.map(i => (args as Record<string, unknown>)[i.name!]));
    assert.equal((data.length - 2) / 64, 20);
    const d = decodeEventLog({ abi: abis.Portal, topics: encodeEventTopics({ abi: [e], eventName: 'Launched', args }) as [Hex, ...Hex[]], data, strict: true });
    assert.deepEqual(d.args, args);
});

test('ContractLauncherWithoutWallet (AF-101) is named in a revert; BundleCrossedTheBond (AF-100) is gone from every line ABI', () => {
    const data = encodeErrorResult({ abi: abis.Portal, errorName: 'ContractLauncherWithoutWallet' });
    assert.equal(data, toFunctionSelector('ContractLauncherWithoutWallet()'));
    assert.equal(revertName(data), 'ContractLauncherWithoutWallet()');
    assert.equal(revertName(toFunctionSelector('BundleCrossedTheBond()')), undefined);
    for (const abi of Object.values(abis)) assert.ok(!abi.some(i => i.type === 'error' && i.name === 'BundleCrossedTheBond'));
});
