/** Keeper follow-up Part C: the pure parts of scripts/p8-protocol-fees.ts (read-only Portal 8 protocol-fee report). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, keccak256, parseAbiParameters, toHex } from 'viem';
import type { Address, Hex } from 'viem';
import { officialRpc, poolIdOf, poolIdPrefixOf, protocolFeeOfSlot0, slot0Slot } from '../scripts/p8-protocol-fees.ts';

test('only the official Arc RPC is accepted, never with a path, query or credentials (a keyed URL)', () => {
    assert.equal(officialRpc('https://rpc.mainnet.arc.io'), 'https://rpc.mainnet.arc.io');
    assert.equal(officialRpc('https://rpc.mainnet.arc.io/'), 'https://rpc.mainnet.arc.io');
    // AF-114 (R3): rpc.drpc.mainnet.arc.io is retired (M, 2026-10-16).
    for (const bad of ['https://rpc.drpc.mainnet.arc.io', 'https://arc.drpc.org', 'http://rpc.mainnet.arc.io', 'https://rpc.mainnet.arc.io/SECRETTOKEN', 'https://u:p@rpc.mainnet.arc.io', 'https://rpc.mainnet.arc.io/?key=1', 'https://x.quiknode.pro/abc/'])
        assert.throws(() => officialRpc(bad), (e: Error) => /not an official Arc RPC/.test(e.message) && !e.message.includes('SECRETTOKEN') && !e.message.includes('abc'));
});

test('slot0: protocolFee is bits 184..207, between the tick and the lpFee', () => {
    const sqrt = (1n << 159n) + 12345n, tick = BigInt.asUintN(24, -200n), protocolFee = BigInt(1000 | (125 << 12)), lpFee = 0x800000n;
    const word = toHex(sqrt | (tick << 160n) | (protocolFee << 184n) | (lpFee << 208n), { size: 32 });
    assert.equal(protocolFeeOfSlot0(word), 1000 | (125 << 12));
    assert.equal(protocolFeeOfSlot0(toHex(sqrt | (tick << 160n) | (lpFee << 208n), { size: 32 })), 0);
});

test('pool id, its Slot0 storage slot (mapping slot 6, as the P9 monitor reads it) and the PositionInfo prefix', () => {
    const key = { currency0: '0x3600000000000000000000000000000000000000' as Address, currency1: ('0x' + '42'.repeat(20)) as Address, fee: 0, tickSpacing: 60, hooks: ('0x' + '0c'.repeat(19) + 'cc') as Address };
    const id = poolIdOf(key);
    assert.equal(id, keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, 0, 60, key.hooks])));
    assert.equal(slot0Slot(id), keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [id, 6n])));
    const info = (BigInt(id) >> 56n << 56n) | (0x123456n << 32n) | 1n; // poolId(25 bytes) | tickUpper | tickLower | subscriber
    assert.equal(poolIdPrefixOf(info), id.slice(0, 52) as Hex);
    assert.equal(poolIdPrefixOf(0n), undefined, 'a burned position has no pool');
});
