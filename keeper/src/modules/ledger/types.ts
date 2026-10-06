import type { Address, Hex } from 'viem';
import type { ReadRpc } from '../../core/rpc/multicall.ts';
import type { LogFilter } from '../../core/rpc/pool.ts';
export interface LedgerRpc extends ReadRpc {
    getLogs(filter: LogFilter): Promise<unknown[]>;
    snapshot?(): {
        state: string;
        caps: {
            logsMaxTopics: number;
            logsMaxRange: number;
        };
    }[];
}
export interface LedgerLog {
    address: Address;
    topics: Hex[];
    data: Hex;
    blockNumber: Hex;
    blockHash: Hex;
    transactionHash: Hex;
    logIndex: Hex;
    removed?: boolean;
}
export interface Binding {
    emitter: Address;
    kind: 'splitter' | 'tracker' | 'p8' | 'escrow' | 'v3-processor' | 'v3-locker' | 'p9';
    token: Address;
    quote: Address;
    parent: Address | null;
    detail: string;
    checked_block: number;
    updated_at: number;
}
export interface Posting {
    asset: Address;
    raw: string;
    category: string;
    source: Address;
    tx: Hex;
    index: number;
    block: number;
    decimals?: number;
    note?: string;
}
