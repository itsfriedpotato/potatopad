import { encodeFunctionData, parseAbiItem } from 'viem';
import type { Address } from 'viem';
import { GasPlanner } from '../../core/gas/index.ts';
import { ACTION_EVENTS } from './events.ts';
import type { Action } from './events.ts';
import { abis } from './abi.ts';
const overloads = { claimCreator: 'function claimCreator() returns (uint256)', claimCreatorEpoch: 'function claimCreator(uint256) returns (uint256)' };
/** Single action only. GK12 synthetic integration cannot justify batching or vault gas limits. */
export async function estimateAction(planner: GasPlanner, action: Action, from: Address, to: Address, args: readonly unknown[] = []) {
    const overload = overloads[action as keyof typeof overloads];
    const abi = overload ? [parseAbiItem(overload)] : abis[ACTION_EVENTS[action].contract];
    const functionName = action === 'claimCreatorEpoch' ? 'claimCreator' : action;
    const data = encodeFunctionData({ abi, functionName, args });
    return { action, data, ...await planner.plan({ from, to, data }) };
}
