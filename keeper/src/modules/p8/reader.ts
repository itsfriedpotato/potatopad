import { decodeEventLog, decodeFunctionResult, encodeFunctionData, encodeAbiParameters, parseAbiParameters, keccak256, toEventSelector, zeroAddress, isAddress } from 'viem';
import type { Address, Hex } from 'viem';
import type { RpcPool, Log } from '../../core/rpc/pool.ts';
import { MulticallReader } from '../../core/rpc/multicall.ts';
import { READ, FIELDS } from './abi.ts';
import type { Field } from './abi.ts';
import { P8Store } from './store.ts';
import type { Launch } from './store.ts';
import type { P8Config } from './config.ts';
export type P8Rpc = Pick<RpcPool, 'request' | 'getLogs'>;
const address = (x: unknown): Address => {
    if (typeof x !== 'string' || !isAddress(x) || x.toLowerCase() === zeroAddress)
        throw Error('invalid P8 address');
    return x.toLowerCase() as Address;
};
export function poolKey(token: Address, quote: Address, hook: Address) {
    const tokenIs0 = BigInt(token) < BigInt(quote);
    return { currency0: tokenIs0 ? token : quote, currency1: tokenIs0 ? quote : token, fee: 0x800000, tickSpacing: 200, hooks: hook };
}
export class P8Reader {
    readonly rpc: P8Rpc;
    readonly db: P8Store;
    readonly config: P8Config;
    constructor(rpc: P8Rpc, db: P8Store, config: P8Config) { this.rpc = rpc; this.db = db; this.config = config; }
    async call<T>(to: Address, name: string, args: readonly unknown[], block: number): Promise<T> {
        const data = encodeFunctionData({ abi: READ, functionName: name as never, args: args as never });
        const result = await this.rpc.request<Hex>('eth_call', [{ to, data }, '0x' + block.toString(16)]);
        return decodeFunctionResult({ abi: READ, functionName: name as never, data: result }) as T;
    }
    async header(block: number) {
        if (!Number.isSafeInteger(block) || block < 0)
            throw Error('invalid P8 block');
        const h = await this.rpc.request<{
            hash: Hex;
            timestamp: Hex;
        } | null>('eth_getBlockByNumber', ['0x' + block.toString(16), false]);
        if (!h || !/^0x[0-9a-f]{64}$/i.test(h.hash) || !/^0x[0-9a-f]+$/i.test(h.timestamp))
            throw Error('missing P8 header');
        return { ...h, hash: h.hash.toLowerCase() as Hex };
    }
    async launch(token: Address, creator: Address, block: number): Promise<Launch> {
        const [hook, escrow, locker, positionId, tickStart, tickBond, tokenIsToken0] = await this.call<readonly [
            Address,
            Address,
            Address,
            bigint,
            number,
            number,
            boolean
        ]>(this.config.portal, 'launches', [token], block);
        for (const a of [token, creator, hook, escrow, locker])
            address(a);
        const [tokenHook, tokenLocker, escrowToken, quote, payout, burn, liquidity, lock, manager] = await Promise.all([
            this.call<Address>(token, 'hook', [], block), this.call<Address>(token, 'locker', [], block), this.call<Address>(escrow, 'token', [], block),
            this.call<Address>(escrow, 'quoteAsset', [], block), this.call<Address>(escrow, 'payoutAsset', [], block),
            this.call<Address>(this.config.portal, 'burnExecutor', [], block), this.call<Address>(this.config.portal, 'liquidityExecutor', [], block),
            this.call<Address>(this.config.portal, 'lockExecutor', [], block), this.call<Address>(this.config.portal, 'poolManager', [], block),
        ]);
        if (address(tokenHook) !== address(hook) || address(tokenLocker) !== address(locker) || address(escrowToken) !== address(token))
            throw Error('P8 launch binding mismatch');
        const key = poolKey(address(token), address(quote), address(hook));
        if (tokenIsToken0 !== (BigInt(token) < BigInt(quote)))
            throw Error('P8 currency order mismatch');
        const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
        const actual = await this.call<Hex>(hook, 'poolId', [], block);
        if (actual.toLowerCase() !== id)
            throw Error('P8 poolId mismatch');
        for (const [name, executor] of [['burnExecutor', burn], ['liquidityExecutor', liquidity], ['lockExecutor', lock]] as const) {
            if (address(await this.call<Address>(escrow, name, [], block)) !== address(executor) || address(await this.call<Address>(executor, 'poolManager', [], block)) !== address(manager))
                throw Error('P8 executor binding mismatch');
        }
        const decimals = await this.call<number>(address(quote), 'decimals', [], block);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
            throw Error('P8 quote decimals invalid');
        return { token: address(token), creator: address(creator), hook: address(hook), escrow: address(escrow), locker: address(locker), positionId: String(positionId), tickStart, tickBond, tokenIsToken0,
            quote: address(quote), payout: address(payout), quoteDecimals: decimals, poolId: id, burn: address(burn), liquidity: address(liquidity), lock: address(lock) };
    }
    async page(key: string, address: Address, topic: Hex, to: number, span: number, consume: (logs: Log[]) => Promise<() => void>) {
        if (!Number.isSafeInteger(span) || span < 1 || span > 10000)
            throw Error('invalid P8 scan span');
        const old = this.db.cursor(key);
        if (old && (to < old.block || (await this.header(old.block)).hash !== old.hash))
            throw Error('P8 reorg requires reconciliation');
        const from = old ? old.block + 1 : this.config.fromBlock;
        if (from > to)
            return false;
        const end = Math.min(to, from + span - 1), header = await this.header(end);
        const logs = await this.rpc.getLogs({ address, topics: [topic], fromBlock: from, toBlock: end });
        const seen = new Set<string>();
        for (const l of logs) {
            const n = Number(BigInt(l.blockNumber)), id = l.transactionHash.toLowerCase() + ':' + l.logIndex;
            if (!/^0x[0-9a-f]{64}$/i.test(l.blockHash) || !/^0x[0-9a-f]{64}$/i.test(l.transactionHash) || !/^0x[0-9a-f]+$/i.test(l.logIndex) || l.removed || l.address.toLowerCase() !== address.toLowerCase() || n < from || n > end || !Number.isSafeInteger(n) || seen.has(id))
                throw Error('P8 noncanonical/duplicate log');
            seen.add(id);
        }
        for (const block of new Set(logs.map(l => Number(BigInt(l.blockNumber))))) {
            const pin = block === end ? header : await this.header(block);
            if (logs.some(l => Number(BigInt(l.blockNumber)) === block && l.blockHash.toLowerCase() !== pin.hash))
                throw Error('P8 log block hash is noncanonical');
        }
        const commit = await consume(logs);
        if ((await this.header(end)).hash !== header.hash)
            throw Error('P8 scan pin changed');
        this.db.store.tx(() => {
            const current = this.db.cursor(key);
            if (current?.block !== old?.block || current?.hash !== old?.hash)
                throw Error('P8 cursor raced');
            commit();
            this.db.commit(key, end, header.hash);
        });
        return true;
    }
    async discover(block: number, span = 1000) {
        const bindingPin = await this.header(block);
        const code = await this.rpc.request<Hex>('eth_getCode', [this.config.portal, '0x' + block.toString(16)]);
        if (code === '0x')
            throw Error('P8 portal has no code');
        await this.page('launches', this.config.portal, toEventSelector('Launched(address,address,address,address,address,uint256,int24,int24)'), block, span, async (logs) => {
            const fresh: {
                launch: Launch;
                block: number;
            }[] = [];
            for (const log of logs) {
                const a = decodeEventLog({ abi: READ, eventName: 'Launched', topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true }).args;
                const l = await this.launch(address(a.token), address(a.creator), block);
                for (const name of ['hook', 'escrow', 'locker', 'positionId', 'tickStart', 'tickBond'] as const)
                    if (String(l[name]).toLowerCase() !== String(a[name]).toLowerCase())
                        throw Error('P8 event/record mismatch');
                if (fresh.some(x => x.launch.token === l.token) || this.db.get(l.token))
                    throw Error('duplicate P8 launch event');
                fresh.push({ launch: l, block: Number(BigInt(log.blockNumber)) });
            }
            if ((await this.header(block)).hash !== bindingPin.hash) throw Error('P8 binding pin changed');
            return () => { for (const x of fresh)
                this.db.save(x.launch, x.block); };
        });
        const expected = await this.call<bigint>(this.config.portal, 'launchCount', [], block), seen = this.db.launches().length;
        const scanned = this.db.cursor('launches')?.block === block;
        // RA-K-5: `scanned` (the launch log scan reached the head) lets the C9 watch tell "no launch found" from "not yet".
        return { seen, expected: expected.toString(), complete: BigInt(seen) === expected && scanned, scanned };
    }
    async followHolders(l: Launch, block: number, span = 1000) {
        return this.page('holders:' + l.token, l.token, toEventSelector('Transfer(address,address,uint256)'), block, span, async (logs) => {
            const holders = new Set<Address>();
            for (const log of logs) {
                const a = decodeEventLog({ abi: READ, eventName: 'Transfer', topics: log.topics as [
                        Hex,
                        ...Hex[]
                    ], data: log.data as Hex, strict: true }).args;
                for (const h of [a.from, a.to])
                    if (h.toLowerCase() !== zeroAddress)
                        holders.add(address(h));
            }
            return () => { for (const h of holders)
                this.db.store.db.run('INSERT INTO holders(source,holder,share,changed_block,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source,holder) DO NOTHING', l.token, h, '0', block, Date.now()); };
        });
    }
    async fields(l: Launch, block: number): Promise<Record<Field, bigint>> {
        const reader = new MulticallReader(this.rpc, '0x0000000000000000000000000000000000000001');
        const rows = await reader.read(FIELDS.map(name => ({ target: name === 'rawLiability' ? l.token : l.escrow, data: encodeFunctionData({ abi: READ, functionName: name }) })), block);
        if (rows.length !== FIELDS.length || rows.some(r => !r.success))
            throw Error('partial P8 escrow fields');
        return Object.fromEntries(rows.map((r, i) => [FIELDS[i], decodeFunctionResult({ abi: READ, functionName: FIELDS[i]!, data: r.data })])) as Record<Field, bigint>;
    }
}
