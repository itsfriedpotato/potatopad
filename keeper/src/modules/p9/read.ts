/** Portal 9 only: never decode launches(address) with the Portal 6/7 ABI. */
import { encodeFunctionData, decodeFunctionResult, decodeEventLog, toEventSelector, isAddress, zeroAddress } from 'viem';
import type { Address, Hex } from 'viem';
import { abis, event } from './abi.ts';
import type { Contract } from './abi.ts';
export interface ReadRpc {
    request<T = unknown>(method: string, params?: unknown[]): Promise<T>;
    /** Run B12 item 1: the largest `eth_getLogs` block range some endpoint takes now (KEEPER_RPC_CAPS and refusals included); absent when unknown. */
    logsRange?(): number;
}
export interface Launch {
    token: Address;
    hook: Address;
    escrow: Address;
    locker: Address;
    quote: Address;
    poolId: Hex;
    positionId: bigint;
    tickStart: number;
    tickBond: number;
    tokenIsToken0: boolean;
}
/** A decoded `Launched`: both roles, kept side by side (see P9Reader.decodeLaunch). */
export type LaunchedArgs = Record<string, unknown> & {
    token: Address;
    creator: Address;
    launcher: Address;
    quote: Address;
};
export interface Log {
    address: string;
    topics: Hex[];
    data: Hex;
    removed?: boolean;
    blockNumber?: Hex;
}
function addr(v: string): Address {
    if (!isAddress(v) || v === zeroAddress) {
        throw Error('invalid contract/token address');
    }
    return v.toLowerCase() as Address;
}
export class P9Reader {
    readonly rpc: ReadRpc;
    readonly portal: Address | undefined;
    #portalHasCode = false;
    constructor(rpc: ReadRpc, portal?: Address) {
        this.rpc = rpc;
        this.portal = portal === undefined ? undefined : addr(portal);
    }
    async call<T>(contract: Contract, to: Address, name: string, args: readonly unknown[], block: bigint): Promise<T> {
        if (block < 0n)
            throw Error('negative block');
        const data = encodeFunctionData({ abi: abis[contract], functionName: name, args });
        const result = await this.rpc.request<Hex>('eth_call', [{ to: addr(to), data }, `0x${block.toString(16)}`]);
        return decodeFunctionResult({ abi: abis[contract], functionName: name, data: result }) as T;
    }
    /** Explicit no-deployment status is not an RPC failure or live acceptance. Bounded pages at one block. */
    async discover(block: bigint, start = 0n, limit = 100) {
        if (start < 0n || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
            throw Error('invalid discovery page');
        if (!this.portal)
            return { status: 'not-configured' as const, total: 0n, next: 0n, launches: [] as Launch[], block };
        // O-9 (step 3b): a deployed portal does not lose its code: checked until it is seen once, not on every pass.
        if (!this.#portalHasCode) {
            const code = await this.rpc.request<Hex>('eth_getCode', [this.portal, `0x${block.toString(16)}`]);
            if (code === '0x')
                throw Error('configured Portal 9 address has no code');
            this.#portalHasCode = true;
        }
        const total = await this.call<bigint>('Portal', this.portal, 'launchCount', [], block);
        if (start > total)
            throw Error('launch count regressed; rebuild registry from canonical block');
        const end = start + BigInt(limit) < total ? start + BigInt(limit) : total;
        const launches: Launch[] = [];
        for (let i = start; i < end; i++) {
            const token = addr(await this.call<Address>('Portal', this.portal, 'tokenAt', [i], block));
            const record = await this.call<Omit<Launch, 'token'>>('Portal', this.portal, 'launches', [token], block);
            addr(record.hook);
            addr(record.escrow);
            addr(record.locker);
            launches.push({ token, ...record });
        }
        poolMap(launches);
        return { status: 'configured' as const, total, next: end, launches, block };
    }
    /**
     * AF-121 (contracts 45f3f996): `Launched` ends with an unindexed `launcher` (20 data words). Two roles (J11, AF-120):
     * `creator` is the creator of record (ownership, payouts, the CreatorRegistry; a contract launcher's WALLET launch
     * names `payout.wallet`); `launcher` is the address key (the caller, or the permit signer: predictToken,
     * predictEscrow, predictLocker and the salts), the one who launched. The old 19-word log does not decode.
     */
    decodeLaunch(log: Log): LaunchedArgs {
        if (!this.portal || log.address.toLowerCase() !== this.portal || log.removed)
            throw Error('noncanonical/foreign launch log');
        const args = decodeEventLog({ abi: [event('Portal', 'Launched')], data: log.data, topics: log.topics as [
                Hex,
                ...Hex[]
            ], strict: true }).args as unknown as LaunchedArgs;
        if (!isAddress(args.creator) || !isAddress(args.launcher) || args.launcher === zeroAddress)
            throw Error('launch log without creator/launcher');
        return args;
    }
    async launchLogs(from: bigint, to: bigint) {
        if (from < 0n || to < from)
            throw Error('invalid log range');
        if (!this.portal)
            return [];
        const logs = await this.rpc.request<Log[]>('eth_getLogs', [{ address: this.portal, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [toEventSelector(event('Portal', 'Launched'))] }]);
        return logs.map(l => this.decodeLaunch(l));
    }
    async state(executor: Address, launch: Launch, block: bigint) {
        // Lane removal (2026-10-10): there is no LOCK lane; the BUY group's budget is laneBudget(BURN) alone, and
        // bucketState is the 4-tuple (levelBuy, levelLiq, bucketBlock, cap). laneBudget(4) reverts on the new escrow.
        const [launchState, bucketState, bucketLevelsNow, burn, liquidity, minCrankRaw] = await Promise.all([
            this.call<readonly [
                bigint,
                number,
                number,
                number
            ]>('LaneExecutor', executor, 'launchState', [launch.token], block),
            this.call<readonly [
                number,
                number,
                number,
                bigint
            ]>('LaneExecutor', executor, 'bucketState', [launch.token], block),
            this.call<readonly [
                bigint,
                bigint,
                bigint,
                bigint
            ]>('LaneExecutor', executor, 'bucketLevelsNow', [launch.token], block),
            ...[1, 3].map(l => this.call<bigint>('Escrow', launch.escrow, 'laneBudget', [l], block)),
            this.call<bigint>('Escrow', launch.escrow, 'minCrankRaw', [], block),
        ]);
        return { block, launchState, bucketState, bucketLevelsNow, budgets: { burn, liquidity }, minCrankRaw };
    }
}
export function poolMap(launches: readonly Launch[]): Map<string, Address> {
    const result = new Map<string, Address>();
    const tokens = new Set<string>();
    for (const l of launches) {
        const p = l.poolId.toLowerCase(), t = l.token.toLowerCase();
        if (result.has(p) || tokens.has(t))
            throw Error('duplicate pool/token in launch census');
        result.set(p, l.token);
        tokens.add(t);
    }
    return result;
}
/** Reject spoofed FeeBooked logs: poolId AND emitting hook must match the census. */
export function dirtyToken(log: Log, launches: readonly Launch[]): Address | undefined {
    if (log.removed)
        return undefined;
    try {
        const decoded = decodeEventLog({ abi: [event('TaxHook', 'FeeBooked')], data: log.data, topics: log.topics as [
                Hex,
                ...Hex[]
            ], strict: true });
        const args = decoded.args as unknown as {
            poolId: Hex;
        };
        return launches.find(l => l.poolId.toLowerCase() === args.poolId.toLowerCase() && l.hook.toLowerCase() === log.address.toLowerCase())?.token;
    }
    catch {
        return undefined;
    }
}
