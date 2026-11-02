import { highWaterRpc, windowedReadRpc } from './rpc.ts';
import { BatchingRpc } from '../../core/rpc/batcher.ts';
import type { Logger } from '../../core/log/index.ts';
import type { RpcPool } from '../../core/rpc/pool.ts';
import { P9FactoryFollower } from './factories.ts';
import type { FactoryConfig, FactoryScanPacing } from './factories.ts';
import { isAddress, zeroAddress } from 'viem';
import type { Address } from 'viem';
import type { Store } from '../../core/store/index.ts';
import { P9Reader } from './read.ts';
import type { ReadRpc } from './read.ts';
import { P9Store } from './persistence.ts';
import { P9Planner } from './planner.ts';
import { P9Module } from './module.ts';
import { AddonDuty, createAddonVerifier, parseAddonConfig } from './addon.ts';
import { P9Simulator, createP9Verifier, markSimulateFallback } from './simulation.ts';
import { nullLogger } from '../../core/log/index.ts';
import { SKIP_RUN_ALERT_DEFAULT, SKIP_RUN_ALERT_MAX, SKIP_RUN_ALERT_MIN } from '../../core/sender/index.ts';

/** Explicit operator deployment bindings. Undefined configuration means disabled. */
export function createP9Runtime(input: {
    rpc: ReadRpc & Partial<Pick<RpcPool, 'getLogs'>>;
    store: Store;
    params: unknown;
    wallets: readonly Address[];
    maxGas: bigint;
    /** O-4 (step 3b): Multicall3 address for per-pass read batching; null or absent disables it. */
    multicall?: Address | null;
    /** Run B16 item 2(d): the factory scan's pacing (`factoryScanPacing`); absent: 1,000-block windows, no spacing. */
    factoryPacing?: () => FactoryScanPacing;
    log?: Logger;
}) {
    const p = input.params;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('P9 params required');
    const params = p as Record<string, unknown>;
    const addressKeys = ['portal', 'executor', 'router', 'creatorRegistry', 'desk', 'lineControl', 'quoteRegistry'] as const;
    const allowed = new Set<string>([...addressKeys, 'deploymentBlock', 'floorRaw', 'creatorEpochPage', 'dexFactories', 'bondRefresh', 'crankSkipRunAlert', 'addon']);
    for (const key of Object.keys(params)) if (!allowed.has(key)) throw Error(`unknown P9 param: ${key}`);
    const address = (key: string): Address => {
        const value = params[key];
        if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress)
            throw Error(`invalid P9 ${key}`);
        return value.toLowerCase() as Address;
    };
    const integer = (value: unknown, key: string): bigint => {
        if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) throw Error(`P9 ${key} must be decimal string`);
        return BigInt(value);
    };
    const deploymentBlock = integer(params.deploymentBlock, 'deploymentBlock');
    const raw = params.floorRaw;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length === 0)
        throw Error('P9 floorRaw requires explicit quote and constituent floors');
    const floorRaw: Record<string, bigint> = {};
    for (const [quote, value] of Object.entries(raw)) {
        if (!isAddress(quote) || quote.toLowerCase() === zeroAddress || floorRaw[quote.toLowerCase()] !== undefined)
            throw Error('invalid/duplicate P9 floor address');
        floorRaw[quote.toLowerCase()] = integer(value, 'floorRaw');
    }
    // Run B18 item 1: the add-on's feeding duty, off without this block. Its one wallet is one of this keeper's.
    const addon = parseAddonConfig(params.addon);
    if (addon && !input.wallets.some(w => w.toLowerCase() === addon.keeper)) throw Error('P9 addon.keeper is not one of the keeper wallets (operations.json wallets)');
    const windowed = windowedReadRpc(input.rpc);
    const rpc = highWaterRpc(input.multicall ? new BatchingRpc(windowed, input.multicall, input.log) : windowed);
    const reader = new P9Reader(rpc, address('portal'));
    const store = new P9Store(input.store);
    const addresses = {
        executor: address('executor'), router: address('router'), creatorRegistry: address('creatorRegistry'),
        desk: address('desk'), lineControl: address('lineControl'), quoteRegistry: address('quoteRegistry'),
    };
    // Run B13 item 9: the run of consecutive on-chain skips of one crank target before `skip-run:p9:<target>` fires.
    const crankSkipRunAlert = params.crankSkipRunAlert ?? SKIP_RUN_ALERT_DEFAULT;
    if (!Number.isInteger(crankSkipRunAlert) || Number(crankSkipRunAlert) < SKIP_RUN_ALERT_MIN || Number(crankSkipRunAlert) > SKIP_RUN_ALERT_MAX)
        throw Error(`P9 crankSkipRunAlert must be a whole number from ${SKIP_RUN_ALERT_MIN} to ${SKIP_RUN_ALERT_MAX}`);
    const creatorEpochPage = params.creatorEpochPage ?? 2;
    if (typeof creatorEpochPage !== 'number') throw Error('P9 creatorEpochPage must be an integer');
    // Day-one D1 item 1: bond-refresh insurance duty. DEFAULTS OFF — absent, or enabled: false, means the
    // policy field stays undefined and the duty never emits. Turning it on is config only (enabled: true).
    let bondRefresh: { cadenceBlocks: bigint } | undefined;
    const br = params.bondRefresh;
    if (br !== undefined) {
        if (!br || typeof br !== 'object' || Array.isArray(br)) throw Error('P9 bondRefresh must be a mapping');
        const b = br as Record<string, unknown>;
        if (Object.keys(b).some(k => !['enabled', 'cadenceBlocks'].includes(k))) throw Error('unknown P9 bondRefresh key');
        if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw Error('P9 bondRefresh.enabled must be a boolean');
        if (b.enabled === true) {
            const cadenceBlocks = b.cadenceBlocks === undefined ? 100n : integer(b.cadenceBlocks, 'bondRefresh.cadenceBlocks');
            if (cadenceBlocks < 1n || cadenceBlocks >= 120n) throw Error('P9 bondRefresh.cadenceBlocks must be a schedule under 120 blocks (1..119)');
            bondRefresh = { cadenceBlocks };
        }
    }
    // DR-K-13: every eth_call fallback use, in planning or in a lane's final-gas preflight, raises the critical alert.
    const onFallback = (action: { kind: string }) => markSimulateFallback(input.store, input.log ?? nullLogger, action.kind);
    const planner = new P9Planner(reader, store, addresses, input.wallets, {
        floorRaw, rateBlocks: 10n, bucketWindow: 1200n, creatorEpochPage, bondRefresh,
    }, new P9Simulator(rpc, input.maxGas, onFallback));
    const module = new P9Module(planner);
    if (addon) module.addon = new AddonDuty(planner, addon, input.store, input.log ?? nullLogger);
    const bindings = params.dexFactories ?? [];
    if (!Array.isArray(bindings)) throw Error('P9 dexFactories must be an array');
    const factories: FactoryConfig[] = bindings.map(binding => {
        if (!binding || typeof binding !== 'object' || Array.isArray(binding) ||
            Object.keys(binding).some(key => !['address', 'kind', 'fromBlock'].includes(key))) throw Error('invalid factory params');
        if (typeof binding.address !== 'string' || !isAddress(binding.address) || binding.address.toLowerCase() === zeroAddress)
            throw Error('invalid factory address');
        if (!['v2', 'v3', 'cl', 'algebra'].includes(binding.kind)) throw Error('unsupported factory event schema');
        return { address: binding.address.toLowerCase() as Address, kind: binding.kind as FactoryConfig['kind'],
            fromBlock: integer(binding.fromBlock, 'factory fromBlock') };
    });
    return { module, store, reader, deploymentBlock, verifier: createP9Verifier(rpc, onFallback),
        factories: new P9FactoryFollower(module, factories, { deploymentBlock, ...(input.factoryPacing ? { pacing: input.factoryPacing } : {}) }), crankSkipRunAlert: Number(crankSkipRunAlert),
        ...(addon ? { addon, addonDuty: module.addon!, addonVerifier: createAddonVerifier(rpc, onFallback) } : {}) };
}
