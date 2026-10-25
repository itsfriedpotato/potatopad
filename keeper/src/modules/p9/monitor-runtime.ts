import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import type { P9Module } from './module.ts';
import { P9Monitor, PRICE_WARN_RATIO, poolIdentity, warnRatioPpm } from './monitor.ts';
import type { PricePool } from './monitor.ts';
import { P9MonitorRunner } from './monitor-runner.ts';
import { parseTwapGuard } from './monitor-twap-guard.ts';
import { StandardLiquidityMonitor } from './monitor-liquidity.ts';
import type { AlternativePool, LiquidityBinding } from './monitor-liquidity.ts';

/** Separate from transaction params: monitoring never enables signing. Explicit
 * reader implementations and bounded factory tiers are operator deployment inputs.
 */
export function createP9MonitorRuntime(module: P9Module, input: unknown) {
    const object = (value: unknown, allowed?: readonly string[]): Record<string, unknown> => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('monitor object required');
        const out = value as Record<string, unknown>;
        if (allowed && Object.keys(out).some(k => !allowed.includes(k))) throw Error('unknown monitor config key');
        return out;
    };
    const address = (value: unknown): Address => {
        if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress) throw Error('monitor address required');
        return value.toLowerCase() as Address;
    };
    const integer = (value: unknown): bigint => {
        if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) throw Error('monitor decimal string required');
        return BigInt(value);
    };
    const number = (value: unknown): number => {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw Error('monitor positive integer required');
        return value;
    };
    const rawMap = (value: unknown) => {
        const out: Record<string, bigint> = {};
        for (const [key, raw] of Object.entries(object(value))) {
            const a = address(key);
            if (out[a] !== undefined) throw Error('duplicate monitor threshold');
            out[a] = integer(raw);
            if (out[a] === 0n) throw Error('positive raw threshold required');
        }
        return out;
    };
    const p = object(input, ['identityClaims', 'deploymentBlock', 'identityLargeRaw', 'routerPendingRaw',
        'maxTxAgeMs', 'maxPassAgeMs', 'identityPollMs', 'identityHeadLookbackBlocks', 'readers', 'priceFactories', 'twapGuard', 'warnRatio']);
    // Run B11 item 1: `warnRatio` (default PRICE_WARN_RATIO) is a JSON number above 1; anything else is refused whole.
    const warnRatio = p.warnRatio === undefined ? PRICE_WARN_RATIO : p.warnRatio;
    if (typeof warnRatio !== 'number') throw Error('warnRatio must be a number above 1');
    warnRatioPpm(warnRatio);
    // AF-29: a monitor file that watches a quote's TWAP against a second venue must set the band (no default).
    const twapGuard = parseTwapGuard(p.twapGuard);
    const readers: Record<string, LiquidityBinding> = {};
    for (const [key, value] of Object.entries(object(p.readers))) {
        const a = address(key), binding = object(value, ['mode', 'manager']);
        if (readers[a]) throw Error('duplicate reader binding');
        if (binding.mode === 'v3' && binding.manager === undefined) readers[a] = { mode: 'v3' };
        else if (binding.mode === 'v4') readers[a] = { mode: 'v4', manager: address(binding.manager) };
        else throw Error('unsupported liquidity reader binding');
    }
    if (!Array.isArray(p.priceFactories)) throw Error('explicit priceFactories required');
    const factories = p.priceFactories.map(value => {
        const f = object(value, ['factory', 'kind', 'tiers']);
        if (f.kind !== 'v3' && f.kind !== 'cl') throw Error('unsupported price factory schema');
        if (!Array.isArray(f.tiers) || f.tiers.length === 0 || f.tiers.length > 100) throw Error('bounded price tiers required');
        const kind: 'v3' | 'cl' = f.kind;
        const tiers = f.tiers.map(value => {
            const tier = number(value);
            if (tier >= (kind === 'v3' ? 2 ** 24 : 2 ** 23)) throw Error('invalid price tier');
            return tier;
        });
        if (new Set(tiers).size !== tiers.length) throw Error('duplicate price tier');
        return { factory: address(f.factory), kind, tiers };
    });
    if (new Set(factories.map(f => f.factory)).size !== factories.length) throw Error('duplicate price factory');
    const planner = module.planner;
    const candidates = async (quote: Address, block: bigint): Promise<AlternativePool[]> => {
        const [pools] = await planner.reader.call<readonly [PricePool[], number]>('QuoteRegistry', planner.addresses.quoteRegistry, 'pricePools', [quote], block);
        const result: AlternativePool[] = [];
        for (const factory of factories) {
            const [approved, kind] = await planner.reader.call<readonly [boolean, string]>('QuoteRegistry', planner.addresses.quoteRegistry, 'priceVenues', [factory.factory], block);
            if (!approved) continue;
            for (const ref of pools) {
                if (ref.kind.toLowerCase() !== kind.toLowerCase() || readers[ref.reader.toLowerCase()]?.mode !== 'v3') continue;
                const t0 = await planner.external<Address>(ref.pool, 'function token0() view returns (address)', 'token0', [], block);
                const t1 = await planner.external<Address>(ref.pool, 'function token1() view returns (address)', 'token1', [], block);
                for (const tier of factory.tiers) {
                    const pool = await planner.external<Address>(factory.factory,
                        factory.kind === 'v3' ? 'function getPool(address,address,uint24) view returns (address)' : 'function getPool(address,address,int24) view returns (address)',
                        'getPool', [t0, t1, tier], block);
                    if (!isAddress(pool)) throw Error('invalid candidate pool address');
                    if (pool.toLowerCase() === zeroAddress || pools.some(p => p.pool.toLowerCase() === pool.toLowerCase())) continue;
                    result.push({ pool, factory: factory.factory, kind: factory.kind, comparableTo: poolIdentity(ref) });
                }
            }
        }
        return result;
    };
    const liquidity = new StandardLiquidityMonitor(planner, readers, candidates);
    const monitor = new P9Monitor(module, {
        identityClaims: address(p.identityClaims), deploymentBlock: integer(p.deploymentBlock),
        identityLargeRaw: rawMap(p.identityLargeRaw), routerPendingRaw: rawMap(p.routerPendingRaw),
        maxTxAgeMs: number(p.maxTxAgeMs), maxPassAgeMs: number(p.maxPassAgeMs),
        identityPollMs: number(p.identityPollMs), identityHeadLookbackBlocks: integer(p.identityHeadLookbackBlocks), liquidity, twapGuard, warnRatio,
    });
    return { monitor, runner: new P9MonitorRunner(monitor), identityPollMs: monitor.policy.identityPollMs };
}
