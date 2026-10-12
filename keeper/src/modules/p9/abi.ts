import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Abi, AbiEvent } from 'viem';
import { DELTAS, applyDelta } from './abi-delta.ts';
export const CONTRACTS = ['Portal', 'LaneExecutor', 'Escrow', 'Token', 'FeeRouter', 'TakeoverDesk', 'TaxHook', 'QuoteRegistry', 'CreatorRegistry', 'IdentityClaims', 'LineControl'] as const;
export type Contract = typeof CONTRACTS[number];
/** The vendored, source-pinned JSON exactly as committed (PINS.json / SOURCES.json describe these bytes). */
export const vendored = Object.fromEntries(CONTRACTS.map(n => [n, JSON.parse(readFileSync(fileURLToPath(new URL(`../../../abi/p9/ArgusV6${n}.json`, import.meta.url)), 'utf8'))])) as Record<Contract, Abi>;
/** What the keeper speaks: the vendored ABI plus the hand-written deltas to the current contracts (abi-delta.ts). */
export const abis = Object.fromEntries(CONTRACTS.map(n => [n, applyDelta(vendored[n], DELTAS[n])])) as Record<Contract, Abi>;
export function event(contract: Contract, name: string): AbiEvent {
    const item = abis[contract].find(e => e.type === 'event' && e.name === name);
    if (!item || item.type !== 'event')
        throw Error(`unknown event ${contract}.${name}`);
    return item;
}
