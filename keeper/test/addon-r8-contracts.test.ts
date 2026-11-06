// Round 8 (the add-on's C1, C2 and C4): the keeper names the new contract errors and events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Hex } from 'viem';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics } from 'viem';
import type { Abi, AbiEvent } from 'viem';
import { addonAbis, addonEvent, addonRevert, pokeGap } from '../src/modules/p9/addon.ts';
import { WHY, gapReadsAgainAt } from '../src/modules/p9/monitor-addon.ts';

const R8_RECORDER = '0x8ed6313e29635b58ac91a4cd46574e80edd6668c';
const R8_ASSET = '0x128cc466b61f542da60c70e3aa11c10e19b84edb';
const r8Log = (name: string, args: Record<string, unknown>) => {
    const ev = addonAbis.ArgusV6V4PriceRecorder.find(e => e.type === 'event' && e.name === name) as AbiEvent;
    const indexed = Object.fromEntries(ev.inputs.filter(i => i.indexed).map(i => [i.name!, args[i.name!]]));
    const rest = ev.inputs.filter(i => !i.indexed);
    return { address: R8_RECORDER, topics: encodeEventTopics({ abi: [ev], eventName: name, args: indexed } as never) as string[],
        data: encodeAbiParameters(rest, rest.map(i => args[i.name!])) };
};

test('round 8 C1, C2, C4: the new errors decode by name from the re-vendored ABIs, and each has its alert text', () => {
    const rec = addonAbis.ArgusV6V4PriceRecorder as Abi, feed = addonAbis.ArgusV6SafePriceFeed as Abi;
    const hash = ('0x' + '11'.repeat(32)) as Hex, other = ('0x' + '22'.repeat(32)) as Hex;
    assert.deepEqual(addonRevert(encodeErrorResult({ abi: rec, errorName: 'GapInWindow', args: [1_000, 400] })), { name: 'GapInWindow', args: [1_000, 400] });
    assert.equal(addonRevert(encodeErrorResult({ abi: rec, errorName: 'HookCodeChanged', args: [R8_ASSET, hash, other] }))?.name, 'HookCodeChanged');
    assert.equal(addonRevert(encodeErrorResult({ abi: feed, errorName: 'OneChangePerBlock', args: [1n, 2n] }))?.name, 'OneChangePerBlock');
    for (const name of ['HookGatesSwaps', 'HookHasNoCode', 'NamedHookDynamicFee'])
        assert.equal(addonRevert(encodeErrorResult({ abi: rec, errorName: name, args: [R8_ASSET] }))?.name, name);
    for (const name of ['GapInWindow', 'HookCodeChanged', 'OneChangePerBlock']) assert.ok(WHY[name], name);
    assert.match(WHY.GapInWindow!, /one full window after the keeper's first new sample/);
});

test('round 8 C1: a GapInWindow refusal says when the quote reads again: the gap\'s end plus the window', () => {
    assert.equal(gapReadsAgainAt(['1800000000', '1799999700'], 600), 1_800_000_600);
    assert.equal(gapReadsAgainAt(['0', '0'], 600), null);
    assert.equal(gapReadsAgainAt([], 600), null);
});

test('round 8 C1, C4: GapRecorded and NamedHookPinned decode; a poke\'s receipt names its gap', () => {
    const gap = r8Log('GapRecorded', { asset: R8_ASSET, lastSample: 1_000, gapEnd: 1_200 });
    assert.deepEqual(addonEvent(gap), { name: 'GapRecorded', args: { asset: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB', lastSample: 1_000, gapEnd: 1_200 } });
    const pin = r8Log('NamedHookPinned', { hook: R8_ASSET, codehash: '0x' + 'ab'.repeat(32) });
    assert.equal(addonEvent(pin)?.name, 'NamedHookPinned');
    assert.deepEqual(pokeGap({ logs: [pin, gap] }, R8_RECORDER, R8_ASSET), { lastSample: 1_000, gapEnd: 1_200 });
    assert.equal(pokeGap({ logs: [gap] }, R8_RECORDER, '0x' + '33'.repeat(20)), undefined, 'another asset');
    assert.equal(pokeGap({ logs: [{ ...gap, address: '0x' + '44'.repeat(20) }] }, R8_RECORDER, R8_ASSET), undefined, 'another contract');
    assert.equal(addonEvent({ topics: ['0x' + '00'.repeat(32)], data: '0x' }), undefined);
});
