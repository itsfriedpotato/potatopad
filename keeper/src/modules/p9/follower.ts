import { decodeEventLog, toEventSelector } from 'viem';
import type { Hex, Address, AbiEvent } from 'viem';
import type { FollowModule, Watch } from '../../core/follower/index.ts';
import type { Log } from '../../core/rpc/pool.ts';
import type { P9Module } from './module.ts';
import { event, abis } from './abi.ts';
/** The final pinned ABI has Applied/Claimed, not historical ClaimSubmitted. */
export function p9Follower(module: P9Module, identity: Address, gap: () => void): FollowModule {
    const fee = event('TaxHook', 'FeeBooked');
    const singleton = [
        { address: identity, events: ['Claimed'].map(n => event('IdentityClaims', n)) },
        { address: module.planner.addresses.desk, events: ['Applied', 'Approved', 'Cancelled', 'Rejected'].map(n => event('TakeoverDesk', n)) },
        { address: module.planner.addresses.creatorRegistry, events: abis.CreatorRegistry.filter((e): e is AbiEvent => e.type === 'event' && e.inputs.some(i => i.name === 'token' && i.type === 'address')) },
    ];
    const indexed = new Map<string, {
        token: Address;
        hook: Address;
    }>();
    const tokens = new Set<string>();
    const topic = (e: AbiEvent) => toEventSelector(e).toLowerCase();
    return { name: 'p9', gap, watches(): Watch[] {
            const launches = module.planner.store.launches();
            if (!launches.length)
                throw Error('empty P9 registry cannot complete event pass');
            indexed.clear();
            tokens.clear();
            for (const l of launches) {
                indexed.set(l.poolId.toLowerCase(), { token: l.token, hook: l.hook });
                tokens.add(l.token.toLowerCase());
            }
            return [{ topics: [topic(fee)] }, ...singleton.flatMap(s => s.events.map(e => ({ address: s.address, topics: [topic(e)] })))];
        }, tokens(log: Log) {
            const sig = log.topics[0]?.toLowerCase();
            if (sig === topic(fee)) {
                const args = decodeEventLog({ abi: [fee], topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true }).args as unknown as {
                    poolId: Hex;
                };
                const l = indexed.get(args.poolId.toLowerCase());
                return l && l.hook.toLowerCase() === log.address.toLowerCase() ? [l.token] : [];
            }
            const s = singleton.find(s => s.address.toLowerCase() === log.address.toLowerCase());
            const e = s?.events.find(e => topic(e) === sig);
            if (!e)
                return [];
            const args = decodeEventLog({ abi: [e], topics: log.topics as [
                    Hex,
                    ...Hex[]
                ], data: log.data as Hex, strict: true }).args as unknown as {
                token: Address;
            };
            return tokens.has(args.token.toLowerCase()) ? [args.token] : [];
        } };
}
