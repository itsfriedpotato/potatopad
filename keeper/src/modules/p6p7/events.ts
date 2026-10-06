import { decodeEventLog, parseAbiItem, toEventSelector } from 'viem';
import type { Hex, AbiEvent } from 'viem';
import type { Log } from '../../core/rpc/pool.ts';
import type { FollowModule, Watch } from '../../core/follower/index.ts';
import type { LaunchRegistry } from '../../core/registry/index.ts';
import { POOL_MANAGER } from '../../core/pricer/index.ts';
/** Source opened: PoolManager Swap, splitter6/7, RewardTracker6 and HookedLocker. */
export const WATCH_EVENTS = {
    swap: parseAbiItem('event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)'),
    distributed: parseAbiItem('event Distributed(uint256 quoteUsdc6,uint256 tokenAmount18,uint256 carriedQuote6,uint256 carriedToken18)'),
    paid: parseAbiItem('event Paid(address indexed to,address indexed currency,uint256 amount)'),
    claimed: parseAbiItem('event Claimed(address indexed to,address indexed currency,uint256 amount)'),
    accrued: parseAbiItem('event Accrued(address indexed to,address indexed currency,uint256 amount)'),
    share: parseAbiItem('event ShareUpdated(address indexed user,uint256 oldShare,uint256 newShare)'),
    deposited: parseAbiItem('event Deposited(uint256 amount,uint256 accPerShareX128)'),
    held: parseAbiItem('event DepositHeld(uint256 amount,uint256 totalHeld)'),
    released: parseAbiItem('event DepositHeldReleased(uint256 amount,uint256 totalShares)'),
    collected: parseAbiItem('event FeesCollected(address indexed caller,uint256 amount0,uint256 amount1)'),
};
const topic = (e: AbiEvent) => toEventSelector(e).toLowerCase();
export function p6p7Follower(registry: LaunchRegistry, gap: () => void): FollowModule {
    let pools = new Map<string, string>(), emitters = new Map<string, {
        token: string;
        topics: Set<string>;
    }>();
    return { name: 'p6p7', gap, watches(): Watch[] {
            const launches = registry.list();
            if (!launches.length)
                throw Error('empty P6P7 registry cannot complete event pass');
            pools = new Map();
            emitters = new Map();
            for (const l of launches) {
                pools.set(l.poolId.toLowerCase(), l.token);
                const bind = (address: string, events: AbiEvent[]) => { if (BigInt(address) !== 0n)
                    emitters.set(address.toLowerCase(), { token: l.token, topics: new Set(events.map(topic)) }); };
                bind(l.splitter, [WATCH_EVENTS.distributed, WATCH_EVENTS.paid, WATCH_EVENTS.claimed, WATCH_EVENTS.accrued]);
                bind(l.tracker, [WATCH_EVENTS.paid, WATCH_EVENTS.share, WATCH_EVENTS.deposited, WATCH_EVENTS.held, WATCH_EVENTS.released]);
                bind(l.locker, [WATCH_EVENTS.collected]);
            }
            return [{ address: POOL_MANAGER, topics: [topic(WATCH_EVENTS.swap)] },
                ...Object.entries(WATCH_EVENTS).filter(([key]) => key !== 'swap').map(([, e]) => ({ topics: [topic(e)] }))];
        }, tokens(log: Log): string[] {
            const sig = log.topics[0]?.toLowerCase();
            if (sig === topic(WATCH_EVENTS.swap)) {
                if (log.address.toLowerCase() !== POOL_MANAGER)
                    return [];
                const { args } = decodeEventLog({ abi: [WATCH_EVENTS.swap], topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true });
                const token = pools.get(args.id.toLowerCase());
                return token ? [token] : [];
            }
            const emitter = emitters.get(log.address.toLowerCase());
            if (!emitter || !sig || !emitter.topics.has(sig))
                return [];
            const e = Object.values(WATCH_EVENTS).find(e => topic(e) === sig)!;
            decodeEventLog({ abi: [e], topics: log.topics as [
                    Hex,
                    ...Hex[]
                ], data: log.data as Hex, strict: true });
            return [emitter.token];
        } };
}
