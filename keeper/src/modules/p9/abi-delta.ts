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

/** `LaunchParams` at DELTA_COMMIT: `uint16[4] alloc` (lane removal) and `DevLock devLock` after `minTokensOut` (vault V0). */
const payoutComponents = [p('mode', 'uint8'), p('wallet', 'address'), p('split', 'tuple[]', { components: [p('wallet', 'address'), p('bps', 'uint16')] } as never), p('provider', 'bytes32'), p('subject', 'uint256')];
const launchParams = p('p', 'tuple', { components: [
    p('name', 'string'), p('symbol', 'string'), p('tokenSalt', 'bytes32'), p('hookSalt', 'bytes32'), p('partsSalt', 'bytes32'),
    p('buyTaxBps', 'uint16'), p('sellTaxBps', 'uint16'), ALLOC4, p('quote', 'address'), p('payout', 'tuple', { components: payoutComponents } as never),
    p('snipeList', 'address[]'), p('openingBuyQuote', 'uint256'), p('openingBuyRecipient', 'address'), p('minTokensOut', 'uint256'),
    p('devLock', 'tuple', { components: [p('lockBps', 'uint16'), p('firstUnlockAfter', 'uint32'), p('interval', 'uint32'), p('count', 'uint16')] } as never),
    p('maxSeedQuote', 'uint256'), p('expectedTermsHash', 'bytes32'), p('deadline', 'uint256'), p('maxLaunchFee', 'uint256'),
] } as never);
/** `PortalWiring` slot 7 is `vestingVault` (was `lockVault`; same type, so the same selector and topic). */
const wiring = (indexed?: boolean) => p('w', 'tuple', { ...(indexed === undefined ? {} : { indexed }), components: ['tokenFactory', 'partsFactory', 'hookFactory', 'laneExecutor', 'creatorRegistry', 'takeoverDesk', 'identityClaims', 'vestingVault', 'basketFactory', 'zap'].map(n => p(n, 'address')) } as never);

/** Portal: lane removal (`Launched`, `previewTerms` carry `uint16[4]`) and the vault (the dev lock in `LaunchParams`). */
const portal = {
    remove: [],
    put: [
        { type: 'function', name: 'launch', inputs: [launchParams], outputs: [p('', 'address')], stateMutability: 'nonpayable' },
        { type: 'function', name: 'launchWithPermit', inputs: [launchParams, p('d', 'tuple', { components: [p('signer', 'address'), p('nonce', 'uint256'), p('signature', 'bytes')] } as never)], outputs: [p('', 'address')], stateMutability: 'nonpayable' },
        { type: 'function', name: 'wire', inputs: [wiring()], outputs: [], stateMutability: 'nonpayable' },
        { type: 'event', name: 'Wired', anonymous: false, inputs: [wiring(false)] },
        { type: 'error', name: 'BadDevLock', inputs: [] },
        { type: 'error', name: 'DevLockWithoutBuy', inputs: [] },
        { type: 'error', name: 'DuplicateWiredAddress', inputs: [p('addr', 'address')] },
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

/** LineControl, Delta D1 (I8d): one Safe correction of an approved DEX factory's kind. */
const lineControl = {
    remove: [],
    put: [
        { type: 'function', name: 'correctDexFactoryKind', inputs: [p('factory', 'address'), p('newKind', 'uint8')], outputs: [], stateMutability: 'nonpayable' },
        { type: 'function', name: 'dexFactoryCorrected', inputs: [p('factory', 'address')], outputs: [p('', 'bool')], stateMutability: 'view' },
        { type: 'event', name: 'DexFactoryKindCorrected', anonymous: false, inputs: [p('factory', 'address', { indexed: true }), p('oldKind', 'uint8', { indexed: false }), p('newKind', 'uint8', { indexed: false })] },
        { type: 'error', name: 'DexFactoryNotAdded', inputs: [p('factory', 'address')] },
        { type: 'error', name: 'DexFactoryAlreadyCorrected', inputs: [p('factory', 'address')] },
        { type: 'error', name: 'DexFactoryKindUnchanged', inputs: [p('factory', 'address'), p('kind', 'uint8')] },
    ],
} as const;

/** TakeoverDesk: an identity launch cannot be taken over. */
const takeoverDesk = { remove: [], put: [{ type: 'error', name: 'IdentityLaunchNotTakeoverEligible', inputs: [p('token', 'address')] }] } as const;

const lockRecord = [p('token', 'address'), p('firstUnlock', 'uint64'), p('interval', 'uint32'), p('beneficiary', 'address'), p('lockedAt', 'uint64'), p('count', 'uint16'), p('amount', 'uint128'), p('released', 'uint128')];
const view = (name: string, inputs: AbiParameter[], outputs: AbiParameter[]) => ({ type: 'function', name, inputs, outputs, stateMutability: 'view' });
const err = (name: string, ...inputs: AbiParameter[]) => ({ type: 'error', name, inputs });
/**
 * ArgusV6VestingVault (IArgusV6VestingVault.sol at DELTA_COMMIT, design §C). New: no vendored JSON. Its `Locked`
 * deliberately has a topic0 different from Portal 8's lock vault and from the removed executor `Locked`.
 * The two inherited errors (OpenZeppelin ReentrancyGuardTransient, SafeERC20) are as at OZ v5.
 */
const vestingVault: Abi = [
    { type: 'constructor', inputs: [p('sweeper_', 'address')], stateMutability: 'nonpayable' },
    { type: 'event', name: 'Locked', anonymous: false, inputs: [p('id', 'uint256', { indexed: true }), p('token', 'address', { indexed: true }), p('beneficiary', 'address', { indexed: true }),
        p('depositor', 'address', { indexed: false }), p('amount', 'uint256', { indexed: false }), p('firstUnlock', 'uint64', { indexed: false }), p('interval', 'uint32', { indexed: false }), p('count', 'uint16', { indexed: false })] },
    { type: 'event', name: 'Released', anonymous: false, inputs: [p('id', 'uint256', { indexed: true }), p('token', 'address', { indexed: true }), p('beneficiary', 'address', { indexed: true }),
        p('amount', 'uint256', { indexed: false }), p('releasedTotal', 'uint256', { indexed: false })] },
    { type: 'event', name: 'SurplusSwept', anonymous: false, inputs: [p('token', 'address', { indexed: true }), p('to', 'address', { indexed: true }), p('amount', 'uint256', { indexed: false }), p('lockedTotal', 'uint256', { indexed: false })] },
    { type: 'function', name: 'lock', inputs: [p('token', 'address'), p('amount', 'uint256'), p('beneficiary', 'address'), p('firstUnlockAfter', 'uint32'), p('interval', 'uint32'), p('count', 'uint16')], outputs: [p('id', 'uint256')], stateMutability: 'nonpayable' },
    { type: 'function', name: 'release', inputs: [p('id', 'uint256')], outputs: [p('amount', 'uint256')], stateMutability: 'nonpayable' },
    { type: 'function', name: 'releaseMany', inputs: [p('ids', 'uint256[]')], outputs: [p('total', 'uint256')], stateMutability: 'nonpayable' },
    { type: 'function', name: 'sweep', inputs: [p('token', 'address'), p('to', 'address'), p('amount', 'uint256')], outputs: [], stateMutability: 'nonpayable' },
    { type: 'function', name: 'checkSchedule', inputs: [p('firstUnlockAfter', 'uint256'), p('interval', 'uint256'), p('count', 'uint256')], outputs: [], stateMutability: 'pure' },
    view('sweeper', [], [p('', 'address')]),
    view('lockCount', [], [p('', 'uint256')]),
    view('getLock', [p('id', 'uint256')], [p('', 'tuple', { components: lockRecord } as never)]),
    view('releasable', [p('id', 'uint256')], [p('', 'uint256')]),
    view('vestedAt', [p('id', 'uint256'), p('t', 'uint256')], [p('', 'uint256')]),
    view('lockedTotal', [p('token', 'address')], [p('', 'uint256')]),
    view('locksOf', [p('beneficiary', 'address'), p('offset', 'uint256'), p('limit', 'uint256')], [p('ids', 'uint256[]'), p('records', 'tuple[]', { components: lockRecord } as never), p('total', 'uint256')]),
    view('lockCountOf', [p('beneficiary', 'address')], [p('', 'uint256')]),
    view('sweepable', [p('token', 'address')], [p('', 'uint256')]),
    view('exclusionStatus', [p('token', 'address')], [p('excluded', 'bool'), p('known', 'bool')]),
    ...['MIN_FIRST_UNLOCK', 'MIN_END', 'MAX_END', 'MIN_INTERVAL', 'MAX_INTERVAL', 'MAX_COUNT'].map(n => view(n, [], [p('', 'uint256')])),
    err('ZeroAddress'), err('ZeroAmount'), err('BeneficiaryIsVault'), err('CountOutOfRange', p('count', 'uint256')), err('IntervalOutOfRange', p('interval', 'uint256')),
    err('FirstUnlockTooSoon', p('firstUnlockAfter', 'uint256'), p('min', 'uint256')), err('EndTooSoon', p('end', 'uint256'), p('min', 'uint256')), err('EndTooFar', p('end', 'uint256'), p('max', 'uint256')),
    err('NothingReceived'), err('AmountBelowCount', p('received', 'uint256'), p('count', 'uint256')), err('AmountTooLarge', p('received', 'uint256')),
    err('NothingToRelease', p('id', 'uint256')), err('BalanceBelowLocked', p('balance', 'uint256'), p('lockedTotal', 'uint256')), err('NotSweeper', p('caller', 'address')),
    err('ExceedsSweepable', p('requested', 'uint256'), p('available', 'uint256')), err('ReentrancyGuardReentrantCall'), err('SafeERC20FailedOperation', p('token', 'address')),
] as unknown as Abi;

export interface Delta { remove: readonly string[]; put: Abi }
export const DELTAS: Readonly<Record<string, Delta>> = {
    LaneExecutor: laneExecutor as unknown as Delta,
    Escrow: escrow as unknown as Delta,
    Portal: portal as unknown as Delta,
    LineControl: lineControl as unknown as Delta,
    TakeoverDesk: takeoverDesk as unknown as Delta,
};
/** Contracts that exist only at DELTA_COMMIT (no vendored JSON). */
export const NEW_CONTRACTS = { VestingVault: vestingVault } as const satisfies Record<string, Abi>;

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
