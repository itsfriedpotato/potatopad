/** A proof is an action-specific decoded event, not merely an unrelated matching topic. */
import { decodeEventLog } from 'viem';
import type { Hex } from 'viem';
import { event } from './abi.ts';
import type { Contract } from './abi.ts';
import type { Log } from './read.ts';
type Rule = {
    contract: Contract;
    events: readonly string[];
    groups?: readonly number[];
    silent?: string;
};
export const ACTION_EVENTS = {
    crank: { contract: 'LaneExecutor', events: ['Cranked', 'CrankSkipped'], groups: [0, 1] },
    crankBuy: { contract: 'LaneExecutor', events: ['Cranked', 'CrankSkipped'], groups: [0] },
    crankLiquidity: { contract: 'LaneExecutor', events: ['Cranked', 'CrankSkipped'], groups: [1] },
    pushTreasury: { contract: 'Escrow', events: ['TreasuryPushed', 'DividendSurplusPushed'] },
    claimDividendsFor: { contract: 'Escrow', events: ['DividendClaimed'] },
    claimCreator: { contract: 'Escrow', events: ['CreatorClaimed'] },
    claimCreatorEpoch: { contract: 'Escrow', events: ['CreatorClaimed'] },
    claimCreatorLeg: { contract: 'Escrow', events: ['CreatorClaimed'] },
    redeem: { contract: 'FeeRouter', events: ['Redeemed'] },
    distribute: { contract: 'FeeRouter', events: ['Distributed', 'BasketUnwrapped', 'BasketUnwrapFailed'] },
    withdraw: { contract: 'FeeRouter', events: ['Withdrawn'] },
    sweepNativeDust: { contract: 'FeeRouter', events: ['NativeDustSwept'], silent: 'native balance % NATIVE_DUST_UNIT == 0' },
    expire: { contract: 'TakeoverDesk', events: ['Expired'] },
    withdrawRouterFees: { contract: 'TakeoverDesk', events: ['RouterFeesWithdrawn'], silent: 'routerFeesOwed == 0' },
    markPool: { contract: 'Token', events: ['PoolMarked'], silent: 'isExcluded(pool)' },
    refreshBond: { contract: 'TaxHook', events: ['BondLevelUpdated'], silent: 'bonded/USD/not due' },
    refreshBondPrice: { contract: 'QuoteRegistry', events: ['BondPriceUpdated'], silent: 'simulation returns (0,false)' },
} as const satisfies Record<string, Rule>;
export type Action = keyof typeof ACTION_EVENTS;
export interface ProofInput {
    action: Action;
    emitter: string; /** Required expected decoded values, e.g. token/group/holder/leg/payee/appId. */
    match: Record<string, unknown>;
}
/** No silent receipt is called proved. Skip known-empty work before dispatch; race-to-empty remains unproved. */
export function proveAction(input: ProofInput, status: string, logs: readonly Log[]): 'proved' | 'deferred' | 'no-proof' | 'reverted' {
    if (status !== '0x1')
        return 'reverted';
    const required: Partial<Record<Action, readonly string[]>> = {
        crank: ['token'],
        crankBuy: ['token'],
        crankLiquidity: ['token'],
        claimDividendsFor: ['holder', 'caller'],
        claimCreator: ['token', 'payee', 'caller', 'leg'],
        claimCreatorEpoch: ['token', 'payee', 'caller', 'leg'],
        claimCreatorLeg: ['token', 'payee', 'caller', 'leg'],
        redeem: ['quote'],
        distribute: ['token'],
        withdraw: ['leg', 'token'],
        expire: ['appId'],
        markPool: ['pool'],
        refreshBondPrice: ['quote'],
    };
    if ((required[input.action] ?? []).some(k => input.match[k] === undefined))
        throw Error('missing action proof identity');
    if (input.action === 'refreshBondPrice' && input.match.constituents !== undefined)
        return proveBasketRefresh(input, logs);
    const rule: Rule = ACTION_EVENTS[input.action];
    const matches: {
        name: string;
        args: Record<string, unknown>;
    }[] = [];
    for (const l of logs) {
        if (l.removed || l.address.toLowerCase() !== input.emitter.toLowerCase())
            continue;
        for (const name of rule.events) {
            try {
                const d = decodeEventLog({
                    abi: [event(rule.contract, name)],
                    topics: l.topics as [Hex, ...Hex[]],
                    data: l.data,
                    strict: true,
                });
                const args = d.args as unknown as Record<string, unknown>;
                if (name === 'BasketUnwrapped' || name === 'BasketUnwrapFailed')
                    args.token = args.basket;
                if (!Object.entries(input.match).every(([k, v]) => equal(args[k], v)))
                    continue;
                if (name === 'CreatorClaimed' && (args.selfActive !== false || args.byCreatorOfRecord !== false))
                    continue;
                matches.push({ name, args });
            }
            catch { /* different topic or malformed log */ }
        }
    }
    if (rule.groups)
        return rule.groups.every(g => matches.some(m => Number(m.args.group) === g)) ? 'proved' : 'no-proof';
    // Review round 2 (step 3b, R2-1): the pinned contracts emit these proving events with a ZERO amount when nothing
    // was owed (work already done, or emptied by someone else between our read and our send). A zero-amount event
    // proves nothing: the final-gas preflight refuses it, and an included one is not 'proved' (silent-noop alert).
    const paid = (m: { name: string; args: Record<string, unknown> }) => {
        const amt = (k: string) => (typeof m.args[k] === 'bigint' ? m.args[k] as bigint : 0n);
        switch (m.name) {
            case 'DividendClaimed': case 'CreatorClaimed': case 'Withdrawn': case 'Redeemed': case 'Distributed': case 'BasketUnwrapped': case 'DividendSurplusPushed':
                return amt('amount') > 0n;
            case 'TreasuryPushed':
                return amt('amount') + amt('poolForfeit') > 0n;
            default:
                return true;
        }
    };
    if (!matches.some(paid))
        return 'no-proof';
    if (matches.some(m => m.name === 'BasketUnwrapFailed'))
        return 'deferred';
    // Native sends deliberately do not revert; the booleans, not the presence of a log, prove payment.
    if (matches.some(m => m.name === 'NativeDustSwept' && (m.args.buybackPaid !== true || m.args.teamPaid !== true)))
        return 'deferred';
    return 'proved';
}
/**
 * AF-20 (R2 J5 M-1): `refreshBondPrice(basket)` emits no event naming the basket. It refreshes each non-USD constituent
 * in turn and emits one `BondPriceUpdated(constituent, …)` per constituent, stopping at the first that fails (the ones
 * before it keep their new price). So a basket refresh is proved only by an event for EVERY non-USD constituent the
 * planner read (`match.constituents`, comma-separated); a partial run is 'no-proof'.
 */
export function basketConstituents(match: Record<string, unknown>): string[] {
    const list = typeof match.constituents === 'string' ? match.constituents.split(',').map(c => c.trim().toLowerCase()).filter(Boolean) : [];
    if (list.length === 0 || list.some(c => !/^0x[0-9a-f]{40}$/.test(c)))
        throw Error('basket bond refresh proof needs its non-USD constituents');
    return [...new Set(list)];
}
function proveBasketRefresh(input: ProofInput, logs: readonly Log[]): 'proved' | 'no-proof' {
    const want = basketConstituents(input.match);
    const seen = new Set<string>();
    for (const l of logs) {
        if (l.removed || l.address.toLowerCase() !== input.emitter.toLowerCase())
            continue;
        try {
            const d = decodeEventLog({ abi: [event('QuoteRegistry', 'BondPriceUpdated')], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true });
            seen.add(String((d.args as unknown as { quote: string }).quote).toLowerCase());
        }
        catch { /* different topic or malformed log */ }
    }
    return want.every(c => seen.has(c)) ? 'proved' : 'no-proof';
}
function equal(a: unknown, b: unknown): boolean {
    return typeof a === 'string' && typeof b === 'string'
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;
}
