import { decodeEventLog, decodeFunctionData, encodeFunctionData, parseAbiItem, toEventSelector } from 'viem';
import type { Address, Hex, Abi } from 'viem';
import type { Action as SendAction, SemanticVerifier } from '../../core/sender/index.ts';
import type { ProofRequirement, ReceiptLike, VerifyResult } from '../../core/verify/index.ts';
import { ACTION_EVENTS, proveAction } from './events.ts';
import type { Action } from './events.ts';
import { abis, event } from './abi.ts';
import type { Log } from './read.ts';
export interface Descriptor {
    version: 1;
    action: Action;
    match: Record<string, string | number | boolean>;
    /** Calldata binding: CreatorClaimed itself does not contain the epoch. */
    epoch?: string;
}
const numeric = new Set(['leg', 'appId']);
function parse(proof: ProofRequirement): Descriptor {
    if (!proof.semantic)
        throw Error('missing P9 semantic proof');
    const d = JSON.parse(proof.semantic) as Descriptor;
    if (d.version !== 1 || !Object.hasOwn(ACTION_EVENTS, d.action) || !d.match || typeof d.match !== 'object')
        throw Error('invalid P9 proof');
    return d;
}
function decodeMatch(d: Descriptor): Record<string, unknown> { return Object.fromEntries(Object.entries(d.match).map(([k, v]) => [k, numeric.has(k) && typeof v === 'string' ? BigInt(v) : v])); }
export function p9Action(kind: Action, to: Address, args: readonly unknown[], target: string, match: Record<string, string | bigint | number | boolean>): SendAction {
    const alias = kind === 'claimCreatorEpoch' ? 'claimCreator' : kind;
    const abi: Abi = kind === 'claimCreator' ? [parseAbiItem('function claimCreator() returns (uint256)')] : kind === 'claimCreatorEpoch' ? [parseAbiItem('function claimCreator(uint256) returns (uint256)')] : abis[ACTION_EVENTS[kind].contract];
    const descriptor: Descriptor = { version: 1, action: kind, match: Object.fromEntries(Object.entries(match).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v])) };
    if(kind==='claimCreatorLeg'||kind==='claimCreatorEpoch')descriptor.epoch=String(args[0]);
    return { module: 'p9', kind, to, data: encodeFunctionData({ abi, functionName: alias, args }), targets: [target], proof: [{ target, address: to, topic0: toEventSelector(event(ACTION_EVENTS[kind].contract, ACTION_EVENTS[kind].events[0])), semantic: JSON.stringify(descriptor) }] };
}
/**
 * Review round 1 (step 3b, R1): the same action proven for another caller. A claim's proof names the wallet that
 * sends it (the planning wallet); multi-lane dispatch rebinds it to the lane that sends it. Calldata is unchanged.
 */
export function bindCaller(action: SendAction, wallet: string): SendAction {
    let changed = false;
    const proof = action.proof.map(p => {
        if (p.semantic === undefined) return p;
        const d = JSON.parse(p.semantic) as Descriptor;
        if (d.match?.caller === undefined || String(d.match.caller).toLowerCase() === wallet.toLowerCase()) return p;
        changed = true;
        return { ...p, semantic: JSON.stringify({ ...d, match: { ...d.match, caller: wallet.toLowerCase() } }) };
    });
    return changed ? { ...action, proof } : action;
}
/** Review round 1 (R2, design 8): actions that move the same pool, budget or contract balance go out one at a time. */
export const P9_GROUPS: Readonly<Record<string, readonly string[]>> = {
    launch: ['crankBuy', 'crankLiquidity', 'pushTreasury'],
    router: ['redeem', 'distribute', 'withdraw', 'sweepNativeDust'],
    desk: ['expire', 'withdrawRouterFees'],
};
export function p9Group(action: SendAction): string | undefined {
    for (const [g, kinds] of Object.entries(P9_GROUPS))
        if (kinds.includes(action.kind))
            return g === 'launch' ? `launch:${action.targets[0]!.split(':')[0]!.toLowerCase()}` : g;
    return undefined;
}
export interface OutcomeDetail {
    target: string;
    status: string;
    group?: number;
    reason?: number;
}
/** Only actual Cranked completes work. Skips are durable explanations for a future pass. */
export function verifyP9(receipt: ReceiptLike, proof: ProofRequirement[], kind: string): VerifyResult {
    const targets = [...new Set(proof.map(p => p.target))];
    if (proof.length === 0)
        return { verdict: 'no-proof', proved: [], unproved: [] };
    if (receipt.status !== '0x1')
        return { verdict: 'reverted', proved: [], unproved: targets };
    // Day-one D1 item 6: a non-reverting eth_call fallback receipt (no endpoint serves eth_simulateV1) has no
    // logs to prove against. Spec §8.4 permits accepting it as proof; the crank raises a CRITICAL alert that the
    // fallback is active. Only the P9 simulator ever sets this flag — chain receipts cannot reach this branch.
    if (receipt.fallback === true)
        return { verdict: 'proved', proved: [...targets], unproved: [], details: targets.map(t => ({ target: t, status: 'eth_call-fallback' })) };
    const proved: string[] = [], details: OutcomeDetail[] = [];
    const used = new Set<number>();
    for (const p of proof) {
        let descriptor: Descriptor;
        try {
            descriptor = parse(p);
        }
        catch {
            details.push({ target: p.target, status: 'invalid-proof' });
            continue;
        }
        if (descriptor.action !== kind) {
            details.push({ target: p.target, status: 'wrong-kind' });
            continue;
        }
        const match = decodeMatch(descriptor);
        const logs = receipt.logs.map((l, i) => ({ l, i })).filter(x => !used.has(x.i) && x.l.data !== undefined);
        if (descriptor.action === 'refreshBondPrice' && match.constituents !== undefined) {
            // AF-20: a basket refresh is proved by the receipt's events together, one per constituent, not by one log.
            const status = proveAction({ action: descriptor.action, emitter: p.address, match }, '0x1', logs.map(({ l }) => ({ address: l.address, topics: l.topics as Hex[], data: l.data as Hex })));
            details.push({ target: p.target, status });
            if (status === 'proved')
                proved.push(p.target);
            continue;
        }
        let completed = false;
        for (const { l, i } of logs) {
            const log: Log = { address: l.address, topics: l.topics as Hex[], data: l.data as Hex };
            const status = proveAction({ action: descriptor.action, emitter: p.address, match }, '0x1', [log]);
            if (status === 'no-proof')
                continue;
            used.add(i);
            if (['crankBuy', 'crankLiquidity'].includes(kind)) {
                try {
                    const decoded = decodeEventLog({ abi: [event('LaneExecutor', 'CrankSkipped')], topics: log.topics as [
                            Hex,
                            ...Hex[]
                        ], data: log.data, strict: true });
                    const a = decoded.args as unknown as {
                        group: number;
                        reason: number;
                    };
                    details.push({ target: p.target, status: 'skipped', group: Number(a.group), reason: Number(a.reason) });
                    break;
                }
                catch { /* A Cranked event is the other legitimate group result. */ }
            }
            completed = status === 'proved';
            details.push({ target: p.target, status });
            break;
        }
        if (completed)
            proved.push(p.target);
        else if (!details.some(d => d.target === p.target))
            details.push({ target: p.target, status: 'no-proof' });
    }
    const unproved = targets.filter(t => !proved.includes(t));
    return { verdict: unproved.length === 0 ? 'proved' : proved.length ? 'partial' : 'no-proof', proved, unproved, details };
}
export const p9Verifier: SemanticVerifier = {
    validate(action, wallet) {
        if ((action.value ?? 0n) !== 0n)
            throw Error('P9 native value forbidden');
        if (action.module !== 'p9' || action.targets.length !== 1 || action.proof.length !== 1 || action.targets[0] !== action.proof[0]!.target)
            throw Error('P9 sends are single-action, single-target');
        const p = action.proof[0]!, d = parse(p);
        if (d.action !== action.kind || p.address.toLowerCase() !== action.to.toLowerCase() || d.action === 'crank')
            throw Error('P9 kind/emitter mismatch or combined crank');
        const decoded = decodeFunctionData({ abi: abis[ACTION_EVENTS[d.action].contract], data: action.data });
        const expected = d.action === 'claimCreatorEpoch' ? 'claimCreator' : d.action;
        if (decoded.functionName !== expected)
            throw Error('P9 calldata/proof mismatch');
        const a = decoded.args ?? [], m = decodeMatch(d);
        if(d.action==='claimCreator'&&a.length!==0)throw Error('P9 creator overload mismatch');
        if(d.action==='claimCreatorEpoch'&&a.length!==1)throw Error('P9 creator overload mismatch');
        if((d.action==='claimCreatorLeg'||d.action==='claimCreatorEpoch') && String(a[0])!==d.epoch)
            throw Error('P9 creator epoch mismatch');
        const argKey: Partial<Record<Action, string>> = { crankBuy: 'token', crankLiquidity: 'token', claimDividendsFor: 'holder', redeem: 'quote', distribute: 'token', expire: 'appId', markPool: 'pool', refreshBondPrice: 'quote' };
        const key = argKey[d.action];
        if (key && String(a[0]).toLowerCase() !== String(m[key]).toLowerCase())
            throw Error('P9 target argument mismatch');
        if (d.action === 'claimCreatorLeg' && a[1] !== m.leg)
            throw Error('P9 creator leg mismatch');
        if (d.action === 'withdraw' && (a[0] !== m.leg || String(a[1]).toLowerCase() !== String(m.token).toLowerCase()))
            throw Error('P9 router leg mismatch');
        if (d.action.startsWith('claim') && String(m.caller).toLowerCase() !== wallet.toLowerCase())
            throw Error('P9 caller proof mismatch');
        // proveAction checks mandatory identity fields even when no logs are supplied.
        proveAction({ action: d.action, emitter: p.address, match: m }, '0x1', []);
    },
    verify: verifyP9,
};
