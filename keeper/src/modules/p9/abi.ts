import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeErrorResult, parseAbiItem } from 'viem';
import { formatAbiItem } from 'viem/utils';
import type { Abi, AbiEvent, Hex } from 'viem';
type AbiError = Extract<Abi[number], { type: 'error' }>;
/** The contracts with a vendored, source-pinned JSON in abi/p9 (PINS.json / SOURCES.json describe these bytes). */
export const VENDORED = ['Portal', 'LaneExecutor', 'Escrow', 'Token', 'FeeRouter', 'TakeoverDesk', 'TaxHook', 'QuoteRegistry', 'CreatorRegistry', 'IdentityClaims', 'LineControl', 'VestingVault'] as const;
export const CONTRACTS = VENDORED;
export type Contract = typeof VENDORED[number];
/**
 * What the keeper speaks: the vendored JSON exactly as committed. Since the post-regeneration step (contracts at
 * 96fb5094) there are no hand-written deltas; scripts/vendor-p9.ts is the only way these change.
 */
export const abis = Object.fromEntries(VENDORED.map(n => [n, JSON.parse(readFileSync(fileURLToPath(new URL(`../../../abi/p9/ArgusV6${n}.json`, import.meta.url)), 'utf8'))])) as Record<Contract, Abi>;
export function event(contract: Contract, name: string): AbiEvent {
    const item = abis[contract].find(e => e.type === 'event' && e.name === name);
    if (!item || item.type !== 'event')
        throw Error(`unknown event ${contract}.${name}`);
    return item;
}
/** Every custom error of the line, once per signature, for naming a revert. */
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

/**
 * Round 8 T8 (T16): Uniswap v4 wraps a revert from a token transfer or a hook call as
 * `WrappedError(address target, bytes4 selector, bytes reason, bytes details)` (selector 0x90bfb865), so Arc USDC's
 * `Error("Blocked address")` inside a v4 settle arrives one (or more) levels deep. The innermost `reason` that is not
 * itself a WrappedError, or the data unchanged when it is not one. At most 4 levels.
 */
export const WRAPPED_ERROR_SELECTOR = '0x90bfb865';
const WRAPPED_ERROR = [parseAbiItem('error WrappedError(address target, bytes4 selector, bytes reason, bytes details)')];
export function unwrapRevert(data: unknown): unknown {
    let d = data;
    for (let i = 0; i < 4 && typeof d === 'string' && d.toLowerCase().startsWith(WRAPPED_ERROR_SELECTOR); i++) {
        try { d = (decodeErrorResult({ abi: WRAPPED_ERROR, data: d as Hex }).args as readonly unknown[])[2]; }
        catch { return d; }
    }
    return d;
}
