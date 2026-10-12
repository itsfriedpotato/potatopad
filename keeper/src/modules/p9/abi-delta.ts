/**
 * Keeper follow-up (2026-10-12): hand-written ABI deltas from the vendored `abi/p9` (contracts at 3dab81ac) to the
 * contracts at `DELTA_COMMIT` (portal9/vesting-vault: lane removal + the vesting vault). Written against the Solidity
 * source at that commit, NOT compiled. The vendored JSON, PINS.json and SOURCES.json stay untouched until the
 * regeneration window re-vendors them (`scripts/vendor-p9.ts`); after that every item here is either already in the
 * JSON (and this file is deleted) or the regeneration found a difference (and this file was wrong). HANDOFF.md
 * "Keeper follow-up" lists the exact post-regeneration step.
 *
 * Shapes: `remove` drops an item by `type:name`; `put` replaces the vendored item of the same type and name, or adds it.
 */
import type { Abi, AbiParameter } from 'viem';

export const DELTA_COMMIT = 'dfbe2b195f029de429901126b3b3ee377afa46d5';

const p = (name: string, type: string, extra: Partial<AbiParameter> & { indexed?: boolean } = {}) => ({ name, type, ...extra }) as AbiParameter;
const ALLOC4 = p('alloc', 'uint16[4]');

/** LaneExecutor, lane removal (LANE_REMOVAL.md §1): BUY = burn only; `bucketState` is a 4-tuple. */
const laneExecutor = {
    remove: ['function:retryLock', 'function:lockVault', 'function:LOCK_VAULT_GAS', 'event:Locked', 'event:LockDeferred', 'error:InsufficientGasForVault'],
    put: [
        { type: 'constructor', inputs: [p('poolManager_', 'address'), p('positionManager_', 'address'), p('deployer_', 'address')], stateMutability: 'nonpayable' },
        { type: 'function', name: 'bucketState', inputs: [p('token', 'address')], outputs: [p('levelBuy', 'uint32'), p('levelLiq', 'uint32'), p('bucketBlock', 'uint32'), p('cap', 'uint64')], stateMutability: 'view' },
    ],
} as const;

const bindingComponents = [p('token', 'address'), p('quote', 'address'), p('router', 'address'), p('laneExecutor', 'address'), p('creatorRegistry', 'address'), p('identityClaims', 'address'), p('treasuryBps', 'uint16'), ALLOC4, p('minCrankRaw', 'uint256')];

/** Escrow, lane removal: `alloc` is `uint16[4]` everywhere it appears. */
const escrow = {
    remove: [],
    put: [
        { type: 'function', name: 'alloc', inputs: [], outputs: [p('', 'uint16[4]')], stateMutability: 'view' },
        { type: 'function', name: 'bind', inputs: [p('b', 'tuple', { components: bindingComponents } as never)], outputs: [], stateMutability: 'nonpayable' },
        { type: 'event', name: 'Bound', anonymous: false, inputs: bindingComponents.map((c, i) => ({ ...c, indexed: i < 2 })) },
    ],
} as const;

/** Portal, lane removal: `Launched` and `previewTerms` carry `uint16[4]`. */
const portal = {
    remove: [],
    put: [
        {
            type: 'event', name: 'Launched', anonymous: false, inputs: [
                p('token', 'address', { indexed: true }), p('creator', 'address', { indexed: true }), p('quote', 'address', { indexed: true }),
                p('poolId', 'bytes32', { indexed: false }), p('hook', 'address', { indexed: false }), p('escrow', 'address', { indexed: false }),
                p('locker', 'address', { indexed: false }), p('positionId', 'uint256', { indexed: false }), p('payoutMode', 'uint8', { indexed: false }),
                p('payoutHash', 'bytes32', { indexed: false }), p('identityKey', 'bytes32', { indexed: false }), p('buyTax', 'uint16', { indexed: false }),
                p('sellTax', 'uint16', { indexed: false }), p('alloc', 'uint16[4]', { indexed: false }), p('treasuryBps', 'uint16', { indexed: false }),
                p('tickStart', 'int24', { indexed: false }), p('tickBond', 'int24', { indexed: false }), p('quotePriceUsd', 'uint256', { indexed: false }),
                p('launchFee', 'uint256', { indexed: false }),
            ],
        },
        {
            type: 'function', name: 'previewTerms', stateMutability: 'view',
            inputs: [p('quote', 'address'), p('buyTaxBps', 'uint16'), p('sellTaxBps', 'uint16'), ALLOC4],
            outputs: [p('hash', 'bytes32'), p('seedAmountNow', 'uint256'), p('treasuryBps', 'uint16'), p('launchFee', 'uint256'), p('priceUsed', 'uint256')],
        },
    ],
} as const;

export interface Delta { remove: readonly string[]; put: Abi }
export const DELTAS: Readonly<Record<string, Delta>> = {
    LaneExecutor: laneExecutor as unknown as Delta,
    Escrow: escrow as unknown as Delta,
    Portal: portal as unknown as Delta,
};
/** Contracts that exist only at DELTA_COMMIT (no vendored JSON). */
export const NEW_CONTRACTS: Readonly<Record<string, Abi>> = {};

const key = (i: Abi[number]) => `${i.type}:${'name' in i ? i.name ?? '' : ''}`;
export function applyDelta(vendored: Abi, delta: Delta | undefined): Abi {
    if (!delta)
        return vendored;
    const put = new Map(delta.put.map(i => [key(i), i]));
    for (const r of delta.remove)
        if (!vendored.some(i => key(i) === r))
            throw Error(`ABI delta removes ${r}, which the vendored ABI does not have`);
    const out = vendored.filter(i => !delta.remove.includes(key(i))).map(i => put.get(key(i)) ?? i);
    for (const [k, i] of put)
        if (!vendored.some(v => key(v) === k))
            out.push(i);
    return out;
}
