import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import type { P9Module } from './module.ts';
import { P9Monitor, PRICE_WARN_RATIO, routeCheckBlocks, routeThinUsd, warnRatioPpm } from './monitor.ts';
import { P9MonitorRunner } from './monitor-runner.ts';
import { parseTwapGuard } from './monitor-twap-guard.ts';
import { parseAddonMonitor } from './monitor-addon.ts';
import { StandardLiquidityMonitor } from './monitor-liquidity.ts';
import type { CandidateSource, LiquidityBinding } from './monitor-liquidity.ts';
import { ROUTE_CHECK_BLOCKS, ROUTE_THIN_USD, V4_POOL_MANAGER_FIRST_BLOCK } from './monitor-route.ts';
import type { RouteCandidateSource } from './monitor-route.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';

/** Separate from transaction params: monitoring never enables signing. Explicit
 * reader implementations and bounded factory tiers are operator deployment inputs.
 */
export function createP9MonitorRuntime(module: P9Module, input: unknown, log: Logger = nullLogger) {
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
        'maxTxAgeMs', 'maxPassAgeMs', 'identityPollMs', 'identityHeadLookbackBlocks', 'readers', 'priceFactories', 'twapGuard', 'warnRatio', 'routeThinUsd', 'routeCheckBlocks', 'addon']);
    // Run B11 item 1: `warnRatio` (default PRICE_WARN_RATIO) is a JSON number above 1; anything else is refused whole.
    const warnRatio = p.warnRatio === undefined ? PRICE_WARN_RATIO : p.warnRatio;
    if (typeof warnRatio !== 'number') throw Error('warnRatio must be a number above 1');
    warnRatioPpm(warnRatio);
    // Run B11 item 3: `routeThinUsd` (default ROUTE_THIN_USD) is a whole number of dollars.
    const thinUsd = p.routeThinUsd === undefined ? ROUTE_THIN_USD : p.routeThinUsd;
    if (typeof thinUsd !== 'number') throw Error('routeThinUsd must be a whole number of dollars, at least 1');
    routeThinUsd(thinUsd);
    // Run B11 item 4: `routeCheckBlocks` (default ROUTE_CHECK_BLOCKS) is a whole number of blocks.
    const checkBlocks = p.routeCheckBlocks === undefined ? ROUTE_CHECK_BLOCKS : p.routeCheckBlocks;
    if (typeof checkBlocks !== 'number') throw Error('routeCheckBlocks must be a whole number of blocks from 1 to 1000000');
    routeCheckBlocks(checkBlocks);
    // AF-29: a monitor file that pins a quote's second venue must set the band (no default). Run B14 item 1: without a
    // pin the key may be absent; the guard then chooses its own venue per one-pool quote (`autoMinUsd`, default 30000).
    const twapGuard = parseTwapGuard(p.twapGuard);
    // Run B18 item 3: the M1 divergence check's pools and band.
    const addon = parseAddonMonitor(p.addon);
    const readers: Record<string, LiquidityBinding> = {};
    for (const [key, value] of Object.entries(object(p.readers))) {
        const a = address(key), binding = object(value, ['mode', 'manager', 'recorder', 'feed']);
        if (readers[a]) throw Error('duplicate reader binding');
        const extra = Object.keys(binding).filter(k => k !== 'mode');
        if (binding.mode === 'v3' && extra.length === 0) readers[a] = { mode: 'v3' };
        else if (binding.mode === 'v4' && extra.join() === 'manager') readers[a] = { mode: 'v4', manager: address(binding.manager) };
        // Run B18 item 3: the add-on's readers: the recorded reader names its recorder, the Safe price reader its feed.
        else if (binding.mode === 'recorded' && extra.join() === 'recorder') readers[a] = { mode: 'recorded', recorder: address(binding.recorder) };
        else if (binding.mode === 'safe' && extra.join() === 'feed') readers[a] = { mode: 'safe', feed: address(binding.feed) };
        else throw Error('unsupported liquidity reader binding');
    }
    if (!Array.isArray(p.priceFactories)) throw Error('explicit priceFactories required');
    // Run B11 item 2: a v3 or Aerodrome CL factory with its tiers, or (`kind: "v4"`) a Uniswap v4 PoolManager whose
    // hookless QUOTE/USD pools are read from its Initialize logs (no tiers: a v4 pool is any fee and tick spacing).
    // Run B12 item 1 (B11 found #4): a v4 entry's `v4FromBlock` (a decimal string, like `deploymentBlock`) is where its
    // `v4-pools` stream starts; the default is the PoolManager's first block on Arc (V4_POOL_MANAGER_FIRST_BLOCK), so
    // the hookless pools that predate Portal 9 are backfilled. Only a v4 entry may name it.
    type Factory = { kind: 'v3' | 'cl'; factory: Address; tiers: number[] } | { kind: 'v4'; manager: Address; fromBlock: bigint };
    const factories: Factory[] = p.priceFactories.map((value): Factory => {
        const f = object(value, ['factory', 'kind', 'tiers', 'manager', 'v4FromBlock']);
        if (f.kind === 'v4') {
            if (f.factory !== undefined || f.tiers !== undefined) throw Error('a v4 price venue names its manager only (no factory or tiers)');
            if (f.v4FromBlock !== undefined && (typeof f.v4FromBlock !== 'string' || !/^(0|[1-9][0-9]*)$/.test(f.v4FromBlock))) throw Error('v4FromBlock must be a decimal block number string');
            return { kind: 'v4', manager: address(f.manager), fromBlock: f.v4FromBlock === undefined ? V4_POOL_MANAGER_FIRST_BLOCK : BigInt(f.v4FromBlock) };
        }
        if (f.kind !== 'v3' && f.kind !== 'cl') throw Error('unsupported price factory schema');
        if (f.manager !== undefined) throw Error('only a v4 price venue names a manager');
        if (f.v4FromBlock !== undefined) throw Error('only a v4 price venue names v4FromBlock');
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
    const venueAddress = (f: Factory) => f.kind === 'v4' ? f.manager : f.factory;
    if (new Set(factories.map(venueAddress)).size !== factories.length) throw Error('duplicate price factory');
    const v4Managers = factories.flatMap(f => f.kind === 'v4' ? [f.manager] : []);
    const v4FromBlock = Object.fromEntries(factories.flatMap(f => f.kind === 'v4' ? [[f.manager, f.fromBlock]] : []));
    const planner = module.planner;
    /**
     * Run B11 item 2 (A11 (b), (c)): for the quote, every configured factory's QUOTE/USD pool at every configured tier,
     * for every USD quote the registry admitted, whatever venue the registered route pools are on; and every recorded
     * hookless v4 pool of a configured manager that trades the quote against a USD quote. Each is verified in
     * StandardLiquidityMonitor.alternatives before any comparison.
     */
    const candidates: CandidateSource = async (quote, usd, block) => {
        const result: RouteCandidateSource[] = [], q = quote.toLowerCase() as Address;
        for (const f of factories) {
            if (f.kind === 'v4') {
                for (const pool of monitor.v4PoolsOf(f.manager)) {
                    const sides = [pool.currency0.toLowerCase(), pool.currency1.toLowerCase()];
                    if (sides.includes(q) && sides.some(s => s !== q && usd.some(u => u.toLowerCase() === s)))
                        result.push({ kind: 'v4', manager: f.manager, ...pool });
                }
                continue;
            }
            for (const u of usd) {
                const [t0, t1] = BigInt(q) < BigInt(u) ? [q, u] : [u, q];
                for (const tier of f.tiers) {
                    const pool = await planner.external<Address>(f.factory,
                        f.kind === 'v3' ? 'function getPool(address,address,uint24) view returns (address)' : 'function getPool(address,address,int24) view returns (address)',
                        'getPool', [t0, t1, tier], block);
                    if (!isAddress(pool)) throw Error('invalid candidate pool address');
                    if (pool.toLowerCase() === zeroAddress) continue;
                    result.push({ kind: f.kind, pool: pool.toLowerCase() as Address, factory: f.factory, tier });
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
        identityPollMs: number(p.identityPollMs), identityHeadLookbackBlocks: integer(p.identityHeadLookbackBlocks), liquidity, twapGuard, warnRatio, v4Managers, v4FromBlock, routeThinUsd: thinUsd, routeCheckBlocks: checkBlocks,
        addon, addonRoutes: addon?.enabled !== false && Object.values(readers).some(b => b.mode === 'recorded' || b.mode === 'safe'),
    }, log);
    return { monitor, runner: new P9MonitorRunner(monitor), identityPollMs: monitor.policy.identityPollMs };
}
