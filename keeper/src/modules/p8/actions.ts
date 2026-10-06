import { decodeEventLog, encodeFunctionData, toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Action, SemanticVerifier } from '../../core/sender/index.ts';
import type { ProofRequirement } from '../../core/verify/index.ts';
import { ACTIONS } from './abi.ts';
import { poolKey } from './reader.ts';
import type { Launch } from './store.ts';
import { P8Store } from './store.ts';
export type Kind = 'claimTreasury' | 'claimDividendsFor' | 'buyAndBurn' | 'buyAndAdd' | 'buyAndLock';
interface Descriptor {
    token: Address;
    kind: Kind;
    amount: string;
    holder: Address | null;
}
const EVENTS = { claimTreasury: 'TreasuryClaimed', claimDividendsFor: 'DividendClaimed', buyAndBurn: 'Burned', buyAndAdd: 'LiquidityAdded', buyAndLock: 'BoughtAndLocked' } as const;
export function p8Action(l: Launch, kind: Kind, amount = 0n, holder: Address | null = null): Action {
    if (!(kind in EVENTS) || amount < 0n || (kind.startsWith('buy') && amount === 0n) || ((kind === 'claimDividendsFor') !== !!holder))
        throw Error('invalid P8 action');
    const key = poolKey(l.token, l.quote, l.hook);
    const to = kind === 'buyAndBurn' ? l.burn : kind === 'buyAndAdd' ? l.liquidity : kind === 'buyAndLock' ? l.lock : l.escrow;
    const args = kind === 'claimTreasury' ? [] : kind === 'claimDividendsFor' ? [holder] : kind === 'buyAndAdd' ? [l.escrow, l.locker, key, amount] : [l.escrow, key, amount];
    const target = `p8:${l.token}:${kind}${holder ? ':' + holder : ''}`;
    const event = ACTIONS.find(e => e.type === 'event' && e.name === EVENTS[kind]);
    if (!event || event.type !== 'event')
        throw Error('missing P8 event');
    return { module: 'p8', kind, to, data: encodeFunctionData({ abi: ACTIONS, functionName: kind, args: args as never }), targets: [target],
        proof: [{ target, address: to, topic0: toEventSelector(event), semantic: JSON.stringify({ token: l.token, kind, amount: String(amount), holder } satisfies Descriptor) }] };
}
export function p8Verifier(db: P8Store): SemanticVerifier {
    const descriptor = (proof: ProofRequirement): Descriptor => {
        if (!proof.semantic)
            throw Error('P8 semantic proof required');
        const d = JSON.parse(proof.semantic) as Descriptor;
        if (!d || typeof d.amount !== 'string' || !/^(0|[1-9][0-9]*)$/.test(d.amount))
            throw Error('invalid P8 descriptor');
        return d;
    };
    return {
        validate(action) {
            if (action.module !== 'p8' || action.proof.length !== 1 || (action.value ?? 0n) !== 0n)
                throw Error('invalid P8 transaction');
            const d = descriptor(action.proof[0]!), l = db.get(d.token);
            if (!l)
                throw Error('unregistered P8 launch');
            const expected = p8Action(l, d.kind, BigInt(d.amount), d.holder);
            for (const k of ['module', 'kind', 'to', 'data', 'targets', 'proof'] as const)
                if (JSON.stringify(action[k]) !== JSON.stringify(expected[k]))
                    throw Error('P8 calldata/proof binding mismatch');
        },
        verify(receipt, proof, kind) {
            const proved: string[] = [], unproved: string[] = [];
            if (receipt.status !== '0x1')
                return { verdict: 'reverted', proved: [], unproved: proof.map(p => p.target) };
            const used = new Set<number>();
            for (const requirement of proof) {
                let matched = false;
                try {
                    const d = descriptor(requirement), l = db.get(d.token);
                    if (!l || kind !== d.kind)
                        throw Error('P8 unknown receipt binding');
                    const expected = p8Action(l, d.kind, BigInt(d.amount), d.holder);
                    if (JSON.stringify(expected.proof[0]) !== JSON.stringify(requirement))
                        throw Error('P8 receipt proof mismatch');
                    for (let i = 0; i < receipt.logs.length; i++) {
                        const log = receipt.logs[i]!;
                        if (used.has(i) || log.address.toLowerCase() !== expected.to.toLowerCase())
                            continue;
                        try {
                            const event = decodeEventLog({ abi: ACTIONS, topics: log.topics as [
                                    Hex,
                                    ...Hex[]
                                ], data: log.data as Hex, strict: true });
                            if (event.eventName !== EVENTS[d.kind])
                                continue;
                            const a = event.args as unknown as Record<string, unknown>;
                            const tokenMatches = typeof a.token === 'string' && a.token.toLowerCase() === l.token;
                            const ok = d.kind === 'claimTreasury' ? BigInt(a.amountQuote as bigint) > 0n :
                                d.kind === 'claimDividendsFor' ? typeof a.holder === 'string' && a.holder.toLowerCase() === d.holder && BigInt(a.owedQuote as bigint) > 0n && BigInt(a.paidPayout as bigint) > 0n && a.paidInQuoteFallback === false :
                                    d.kind === 'buyAndAdd' ? tokenMatches && a.quoteDrawn === BigInt(d.amount) && BigInt(a.tokenBought as bigint) > 0n && BigInt(a.liquidityAdded as bigint) > 0n :
                                        tokenMatches && a.quoteSpent === BigInt(d.amount) && BigInt(a[d.kind === 'buyAndBurn' ? 'tokensBurned' : 'tokensLocked'] as bigint) > 0n;
                            if (ok) {
                                used.add(i);
                                matched = true;
                                break;
                            }
                        }
                        catch { /* malformed logs prove nothing */ }
                    }
                }
                catch { /* missing binding proves nothing */ }
                (matched ? proved : unproved).push(requirement.target);
            }
            return { verdict: unproved.length === 0 ? 'proved' : proved.length ? 'partial' : 'no-proof', proved, unproved };
        },
    };
}
