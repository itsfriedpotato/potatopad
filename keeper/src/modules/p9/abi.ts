import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeErrorResult } from 'viem';
import { formatAbiItem } from 'viem/utils';
import type { Abi, AbiEvent, Hex } from 'viem';
type AbiError = Extract<Abi[number], { type: 'error' }>;
import { DELTAS, NEW_CONTRACTS, applyDelta } from './abi-delta.ts';
/** The contracts with a vendored, source-pinned JSON in abi/p9. */
export const VENDORED = ['Portal', 'LaneExecutor', 'Escrow', 'Token', 'FeeRouter', 'TakeoverDesk', 'TaxHook', 'QuoteRegistry', 'CreatorRegistry', 'IdentityClaims', 'LineControl'] as const;
export const CONTRACTS = [...VENDORED, ...Object.keys(NEW_CONTRACTS) as (keyof typeof NEW_CONTRACTS)[]] as const;
export type Contract = typeof VENDORED[number] | keyof typeof NEW_CONTRACTS;
/** The vendored JSON exactly as committed (PINS.json / SOURCES.json describe these bytes). */
export const vendored = Object.fromEntries(VENDORED.map(n => [n, JSON.parse(readFileSync(fileURLToPath(new URL(`../../../abi/p9/ArgusV6${n}.json`, import.meta.url)), 'utf8'))])) as Record<typeof VENDORED[number], Abi>;
/** What the keeper speaks: the vendored ABI plus the hand-written deltas to the current contracts (abi-delta.ts). */
export const abis = { ...Object.fromEntries(VENDORED.map(n => [n, applyDelta(vendored[n], DELTAS[n])])), ...NEW_CONTRACTS } as Record<Contract, Abi>;
export function event(contract: Contract, name: string): AbiEvent {
    const item = abis[contract].find(e => e.type === 'event' && e.name === name);
    if (!item || item.type !== 'event')
        throw Error(`unknown event ${contract}.${name}`);
    return item;
}
/** Every custom error of the line (deltas included), once per signature, for naming a revert. */
const ERRORS: AbiError[] = [...new Map(Object.values(abis).flat().filter((i): i is AbiError => i.type === 'error').map(e => [formatAbiItem(e), e])).values()];
/**
 * Keeper follow-up Part B: the name and arguments of a Portal 9 revert (e.g. `BadDevLock()`, `DevLockWithoutBuy()`,
 * a vault `NothingToRelease(7)`), or of `Error(string)` / `Panic(uint256)`. Undefined for data no line ABI explains.
 */
export function revertName(data: unknown): string | undefined {
    if (typeof data !== 'string' || !/^0x[0-9a-fA-F]{8}([0-9a-fA-F]{64})*$/.test(data))
        return undefined;
    try {
        const d = decodeErrorResult({ abi: ERRORS, data: data as Hex });
        return `${d.errorName}(${((d.args ?? []) as readonly unknown[]).map(a => String(a)).join(',')})`;
    }
    catch {
        return undefined;
    }
}
