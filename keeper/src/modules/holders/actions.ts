import { encodeAbiParameters, encodeFunctionData, parseAbiParameters, toEventSelector } from 'viem';
import type { Address } from 'viem';
import type { Action } from '../../core/sender/index.ts';
import { TRACKER } from './abi.ts';
export const holderTarget = (source: Address, holder: Address) => `holder:${source.toLowerCase()}:${holder.toLowerCase()}`;
const topic = (a: Address) => encodeAbiParameters(parseAbiParameters('address'), [a]);
export function payout(source: Address, holders: readonly Address[]): Action {
    if (!holders.length || holders.length > 40 || new Set(holders.map(h => h.toLowerCase())).size !== holders.length)
        throw Error('holder batch must contain1..40 unique addresses');
    return { module: 'holders', kind: 'holder-distribute', to: source, data: encodeFunctionData({ abi: TRACKER, functionName: 'distribute', args: [holders] }), targets: holders.map(h => holderTarget(source, h)),
        proof: holders.map(h => ({ target: holderTarget(source, h), address: source, topic0: toEventSelector('Paid(address,address,uint256)'), topics: [topic(h), topic(h)], nonzeroDataWords: 1 })) };
}
export function maintenance(source: Address, kind: 'syncDeposit' | 'flushBank'): Action {
    const target = `holder:${source.toLowerCase()}:${kind}`;
    return { module: 'holders', kind, to: source, data: encodeFunctionData({ abi: TRACKER, functionName: kind }), targets: [target],
        proof: [{ target, address: source, topic0: toEventSelector(kind === 'syncDeposit' ? 'Deposited(uint256,uint256)' : 'DepositHeldReleased(uint256,uint256)'), nonzeroDataWords: 2 }] };
}
