import type { RpcPool, LogFilter } from '../../core/rpc/pool.ts';
import type { ReadRpc } from './read.ts';

/** Preserve the pool's adaptive windowing for request-based P9 readers. */
export function windowedReadRpc(pool: ReadRpc & Partial<Pick<RpcPool, 'getLogs'>>): ReadRpc {
    if (!pool.getLogs) return pool;
    return { async request<T>(method: string, params: unknown[] = []): Promise<T> {
        if (method !== 'eth_getLogs') return pool.request<T>(method, params);
        const f = params[0] as Record<string, unknown> | undefined;
        if (params.length !== 1 || !f || typeof f !== 'object' || Array.isArray(f) ||
            Object.keys(f).some(k => !['address', 'topics', 'fromBlock', 'toBlock'].includes(k)))
            throw Error('invalid P9 log filter');
        const block = (value: unknown): number => {
            if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value)) throw Error('P9 logs require explicit block range');
            const n = Number(BigInt(value));
            if (!Number.isSafeInteger(n)) throw Error('P9 log block exceeds safe range');
            return n;
        };
        const address = f.address;
        if (address !== undefined && !(typeof address === 'string' && /^0x[0-9a-f]{40}$/i.test(address)) &&
            !(Array.isArray(address) && address.length > 0 && address.every(a => typeof a === 'string' && /^0x[0-9a-f]{40}$/i.test(a))))
            throw Error('invalid P9 log address');
        const topic = (t: unknown) => typeof t === 'string' && /^0x[0-9a-f]{64}$/i.test(t);
        if (f.topics !== undefined && (!Array.isArray(f.topics) || f.topics.length > 4 ||
            !f.topics.every(t => t === null || topic(t) || Array.isArray(t) && t.every(topic))))
            throw Error('invalid P9 log topics');
        return await pool.getLogs!({ fromBlock: block(f.fromBlock), toBlock: block(f.toBlock),
            ...(address !== undefined ? { address: address as NonNullable<LogFilter['address']> } : {}),
            ...(f.topics !== undefined ? { topics: f.topics as NonNullable<LogFilter['topics']> } : {}),
        }) as T;
    } };
}
