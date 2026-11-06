import { encodeFunctionData, encodeAbiParameters, parseAbiParameters, toEventSelector } from 'viem';
import type { Hex } from 'viem';
import type { Launch } from '../../core/registry/index.ts';
import type { Action } from '../../core/sender/index.ts';
import type { TargetRow } from '../../core/planner/index.ts';
import { AGGREGATE3, MULTICALL3 } from '../../core/rpc/multicall.ts';
import { arg } from './discover.ts';
export const P6P7_EVENTS = {
    collect: toEventSelector('FeesCollected(address,uint256,uint256)'),
    distribute: toEventSelector('Distributed(uint256,uint256,uint256,uint256)'),
    claim: toEventSelector('Claimed(address,address,uint256)'),
} as const;
export function action(row: TargetRow, launch: Launch): Action {
    if (row.module !== 'p6p7' || row.token.toLowerCase() !== launch.token.toLowerCase())
        throw new Error('target registry mismatch');
    const target = String(row.id);
    const kind = row.kind as keyof typeof P6P7_EVENTS;
    if (!(kind in P6P7_EVENTS))
        throw new Error('unknown p6p7 action');
    const to = kind === 'collect' ? launch.locker : launch.splitter;
    const data: Hex = kind === 'collect' ? '0xe5225381' : kind === 'distribute' ? '0xe4fc6b6d' : arg('0x1e83409a', launch.creator);
    return { module: 'p6p7', kind, to, data, targets: [target], proof: [{ target, address: to, topic0: P6P7_EVENTS[kind], nonzeroDataWords: kind === 'collect' ? 2 : kind === 'distribute' ? 4 : 1, ...(kind === 'claim' ? { topics: [encodeAbiParameters(parseAbiParameters('address'), [launch.creator])] } : {}) }] };
}
export const BUNDLE_CAPS = { collect: 25, claim: 100, distribute: 20 } as const;
export function bundle(rows: {
    row: TargetRow;
    launch: Launch;
}[]): Action {
    if (rows.length === 0)
        throw new Error('empty bundle');
    const kind = rows[0]!.row.kind as keyof typeof BUNDLE_CAPS;
    if (!(kind in BUNDLE_CAPS) || rows.length > BUNDLE_CAPS[kind] || rows.some(r => r.row.kind !== kind))
        throw new Error('mixed or over-cap bundle');
    if (kind === 'distribute' && rows.length > 1 && rows.some(r => r.row.value_usd > 25))
        throw new Error('large distribute must be sent alone');
    const calls = rows.map(r => action(r.row, r.launch));
    if (new Set(calls.map(c => c.to)).size !== calls.length)
        throw new Error('duplicate target in bundle');
    if (calls.length === 1)
        return calls[0]!;
    return { module: 'p6p7', kind: 'bundle-' + kind, to: MULTICALL3, data: encodeFunctionData({ abi: AGGREGATE3, functionName: 'aggregate3', args: [calls.map(c => ({ target: c.to, allowFailure: true, callData: c.data }))] }), targets: calls.flatMap(c => c.targets), proof: calls.flatMap(c => c.proof) };
}
