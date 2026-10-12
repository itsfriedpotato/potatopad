/**
 * Keeper follow-up Part C (C9, M 2026-10-12): READ-ONLY. The current Uniswap v4 protocol fee of every Portal 8 pool,
 * read from Arc's official RPCs with eth_call only (Multicall3 aggregate3 of view calls and PoolManager.extsload).
 *
 *   node scripts/p8-protocol-fees.ts [--out FILE]
 *
 * Portal 8 keeps no token array (only `launches(token)` and `launchCount()`), so its pool ids are derived from the
 * v4 PositionManager: every position's pool (`positionInfo` → `poolKeys`), kept only when
 * `Portal8.launches(currency).hook == key.hooks`. The derivation is complete when the distinct Portal 8 tokens found
 * are at least `launchCount()` read before the walk (a launch during the walk only adds). Each phase reads at the head
 * it records (Arc nodes keep little history, so one old pinned block is not served for minutes of reads).
 * protocolFee = slot0 bits 184..207 (v4 Slot0: sqrtPriceX96 160 | tick 24 | protocolFee 24 | lpFee 24).
 * Only the two official endpoints are used (spec §0.21 item 2c); a URL is never printed, only its host.
 */
import { writeFileSync } from 'node:fs';
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, parseAbiParameters } from 'viem';
import type { Address, Hex } from 'viem';
import { AGGREGATE3, MULTICALL3 } from '../src/core/rpc/multicall.ts';
import { splitProtocolFee } from '../src/modules/p9/monitor.ts';
import { helpRequested } from './help.ts';

export const HELP = `Usage:
  node scripts/p8-protocol-fees.ts [--out FILE]
  node scripts/p8-protocol-fees.ts --help

Read-only. Reads the Uniswap v4 protocol fee of every Portal 8 pool on Arc (official RPCs, eth_call only) and prints
one JSON report: the pools with a nonzero fee (both directions, in pips; 1,000 = 0.1%) and the count at zero.`;

export const OFFICIAL_RPCS = ['https://rpc.mainnet.arc.io', 'https://rpc.drpc.mainnet.arc.io'] as const;
export const PORTAL8: Address = '0xeed7559b8a6abf64427dc41cb5cc6400109c5d93';
export const POOL_MANAGER: Address = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
export const POSITION_MANAGER: Address = '0x6049c9a0e26405c0985f9e3685c87d0ae917f82b';
const ABI = parseAbi([
    'function launchCount() view returns (uint256)',
    'function launches(address) view returns (address hook,address escrow,address locker,uint256 positionId,int24 tickStart,int24 tickBond,bool tokenIsToken0)',
    'function nextTokenId() view returns (uint256)',
    'function positionInfo(uint256 tokenId) view returns (uint256)',
    'function poolKeys(bytes25 poolId) view returns (address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)',
    'function extsload(bytes32 slot) view returns (bytes32)',
    'function protocolFeeController() view returns (address)',
]);
type Key = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** Only the official endpoints, https, no credentials, path, query or fragment. */
export function officialRpc(url: string): string {
    const u = new URL(url);
    if (!(OFFICIAL_RPCS as readonly string[]).includes(`${u.protocol}//${u.host}`) || u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash)
        throw Error(`not an official Arc RPC: ${u.host}`);
    return `${u.protocol}//${u.host}`;
}
/** v4 PoolId = keccak256(abi.encode(PoolKey)). */
export function poolIdOf(k: Key): Hex {
    return keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
}
/** The pool's Slot0 word in PoolManager storage: `_pools[id]` at mapping slot 6, Slot0 first. */
export function slot0Slot(poolId: Hex): Hex {
    return keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [poolId, 6n]));
}
export function protocolFeeOfSlot0(word: Hex): number {
    return Number((BigInt(word) >> 184n) & 0xffffffn);
}
/** PositionInfo packs the pool id's first 25 bytes in its top 200 bits; 0 is a burned / unminted position. */
export function poolIdPrefixOf(info: bigint): Hex | undefined {
    return info === 0n ? undefined : `0x${(info >> 56n).toString(16).padStart(50, '0')}` as Hex;
}

export class Rpc {
    #i = 0;
    readonly hosts: string[] = [];
    readonly urls: string[];
    calls = 0;
    constructor(urls: readonly string[]) { this.urls = urls.map(officialRpc); }
    async request<T>(method: string, params: unknown[]): Promise<T> {
        let last: unknown;
        for (let attempt = 0; attempt < 8; attempt++) {
            const url = this.urls[this.#i % this.urls.length]!;
            try {
                this.calls++;
                const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
                if (!r.ok) throw Error(`HTTP ${r.status} from ${new URL(url).host}`);
                const j = await r.json() as { result?: T; error?: { message?: string } };
                if (j.error) throw Error(`RPC error from ${new URL(url).host}: ${String(j.error.message).slice(0, 120)}`);
                if (!this.hosts.includes(new URL(url).host)) this.hosts.push(new URL(url).host);
                return j.result as T;
            } catch (e) {
                last = e;
                this.#i++;
                await new Promise(res => setTimeout(res, 300 * 2 ** Math.min(attempt, 5)));
            }
        }
        throw last;
    }
    async head(): Promise<bigint> { return BigInt(await this.request<string>('eth_blockNumber', [])); }
    async view<T>(to: Address, functionName: string, args: readonly unknown[] = []): Promise<T> {
        const data = encodeFunctionData({ abi: ABI, functionName: functionName as never, args: args as never });
        return decodeFunctionResult({ abi: ABI, functionName: functionName as never, data: await this.request<Hex>('eth_call', [{ to, data }, 'latest']) }) as T;
    }
    /** aggregate3 with allowFailure; a failed subcall comes back as undefined, never as a zero. */
    async many<T>(calls: { to: Address; functionName: string; args: readonly unknown[] }[]): Promise<(T | undefined)[]> {
        const data = encodeFunctionData({ abi: AGGREGATE3, functionName: 'aggregate3', args: [calls.map(c => ({ target: c.to, allowFailure: true, callData: encodeFunctionData({ abi: ABI, functionName: c.functionName as never, args: c.args as never }) }))] });
        const raw = await this.request<Hex>('eth_call', [{ to: MULTICALL3, data, gas: '0x1c9c380' }, 'latest']);
        const rows = decodeFunctionResult({ abi: AGGREGATE3, functionName: 'aggregate3', data: raw });
        if (rows.length !== calls.length) throw Error(`partial aggregate3 ${rows.length}/${calls.length}`);
        return rows.map((r, i) => r.success && r.returnData !== '0x' ? decodeFunctionResult({ abi: ABI, functionName: calls[i]!.functionName as never, data: r.returnData }) as T : undefined);
    }
}
export async function chunked<I, O>(items: I[], size: number, parallel: number, fn: (chunk: I[]) => Promise<O[]>): Promise<O[]> {
    const chunks: I[][] = [];
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
    const out: O[][] = new Array(chunks.length);
    let next = 0;
    await Promise.all(Array.from({ length: parallel }, async () => { for (let c = next++; c < chunks.length; c = next++) out[c] = await fn(chunks[c]!); }));
    return out.flat();
}

export async function run(rpc: Rpc) {
    const at = new Date().toISOString();
    const startBlock = await rpc.head();
    const launchCount = await rpc.view<bigint>(PORTAL8, 'launchCount');
    const nextTokenId = await rpc.view<bigint>(POSITION_MANAGER, 'nextTokenId');
    const controller = await rpc.view<Address>(POOL_MANAGER, 'protocolFeeController');
    const ids = Array.from({ length: Number(nextTokenId) - 1 }, (_, i) => BigInt(i + 1));
    const infos = await chunked(ids, 400, 4, c => rpc.many<bigint>(c.map(id => ({ to: POSITION_MANAGER, functionName: 'positionInfo', args: [id] }))));
    const failedPositions = infos.filter(x => x === undefined).length;
    const prefixes = [...new Set(infos.flatMap(i => { const p = i === undefined ? undefined : poolIdPrefixOf(i); return p ? [p] : []; }))];
    const keys = await chunked(prefixes, 400, 4, c => rpc.many<readonly [Address, Address, number, number, Address]>(c.map(p => ({ to: POSITION_MANAGER, functionName: 'poolKeys', args: [p] }))));
    const hooked = keys.flatMap(k => k && k[4] !== '0x0000000000000000000000000000000000000000' ? [{ currency0: k[0], currency1: k[1], fee: k[2], tickSpacing: k[3], hooks: k[4] } as Key] : []);
    const owners = await chunked(hooked.flatMap(k => [k.currency0, k.currency1].map(c => ({ k, c }))), 400, 4, async c => {
        const r = await rpc.many<readonly [Address, ...unknown[]]>(c.map(x => ({ to: PORTAL8, functionName: 'launches', args: [x.c] })));
        return r.map((rec, i) => ({ ...c[i]!, hook: rec?.[0] }));
    });
    const pools = new Map<string, { token: Address; poolId: Hex }>();
    for (const o of owners)
        if (o.hook && o.hook.toLowerCase() === o.k.hooks.toLowerCase()) {
            const poolId = poolIdOf(o.k);
            pools.set(o.c.toLowerCase(), { token: o.c.toLowerCase() as Address, poolId });
        }
    const derivedBlock = await rpc.head();
    const list = [...pools.values()];
    const words = await chunked(list, 400, 4, c => rpc.many<Hex>(c.map(p => ({ to: POOL_MANAGER, functionName: 'extsload', args: [slot0Slot(p.poolId)] }))));
    const feeBlock = await rpc.head();
    const readings = list.map((p, i) => ({ ...p, slot0: words[i] }));
    const unread = readings.filter(r => r.slot0 === undefined).length;
    const nonzero = readings.flatMap(r => {
        if (r.slot0 === undefined) return [];
        const fee = protocolFeeOfSlot0(r.slot0);
        return fee === 0 ? [] : [{ token: r.token, poolId: r.poolId, protocolFee: fee, ...splitProtocolFee(fee) }];
    }).sort((a, b) => b.protocolFee - a.protocolFee || a.token.localeCompare(b.token));
    return {
        at, rpcHosts: rpc.hosts, rpcCalls: rpc.calls, method: 'eth_call only (Multicall3 aggregate3; PoolManager.extsload)',
        portal8: PORTAL8, poolManager: POOL_MANAGER, positionManager: POSITION_MANAGER, protocolFeeController: controller.toLowerCase(),
        startBlock: startBlock.toString(), launchCount: launchCount.toString(), positionsScanned: ids.length, failedPositionReads: failedPositions,
        hookedPools: hooked.length, portal8Pools: pools.size, complete: BigInt(pools.size) >= launchCount && failedPositions === 0,
        derivedBlock: derivedBlock.toString(), feeBlock: feeBlock.toString(), unreadSlot0: unread,
        zeroFeePools: readings.length - unread - nonzero.length, nonzeroFeePools: nonzero.length, nonzero,
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    if (!helpRequested(process.argv, HELP)) {
        const i = process.argv.indexOf('--out');
        const report = await run(new Rpc(OFFICIAL_RPCS));
        const text = JSON.stringify(report, null, 2) + '\n';
        if (i > 0) writeFileSync(process.argv[i + 1]!, text, { flag: 'wx' });
        process.stdout.write(text);
    }
}
