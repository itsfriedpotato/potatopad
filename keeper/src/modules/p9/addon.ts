import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeErrorResult, decodeEventLog, decodeFunctionData, encodeFunctionData, isAddress, toEventSelector, zeroAddress } from 'viem';
import type { Abi, AbiEvent, Address, Hex } from 'viem';
import type { Action as SendAction, SemanticVerifier } from '../../core/sender/index.ts';
import { clearSkipRun, recordSkipRun } from '../../core/sender/index.ts';
import type { ProofRequirement, ReceiptLike, VerifyResult } from '../../core/verify/index.ts';
import { GasRefusal } from '../../core/gas/index.ts';
import { ExecutionRevert } from '../../core/rpc/errors.ts';
import { alertText } from '../../core/alerts/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { Store } from '../../core/store/index.ts';
import { dispatchP9Plan } from './dispatch.ts';
import type { DispatchLane } from './dispatch.ts';
import { isTransportFailure } from './planner.ts';
import type { P9Planner } from './planner.ts';
import type { ReadRpc } from './read.ts';
import { P9Simulator } from './simulation.ts';
import type { FallbackHook } from './simulation.ts';
import { slot0Slot } from './monitor.ts';

/**
 * Run B18 (M's decision 2026-11-01, contracts runs D2, D2b, D3 at `da459cd1`): the v4 quote add-on, the keeper's side.
 * Item 1, the feeding duty: every configured feed of `ArgusV6V4PriceRecorder` is poked with `pokeChecked(asset, tick,
 * maxDevTicks)` once per its `minSpacing`, the tick read off-chain at the latest block. The add-on is enabled only after
 * deploy day (after 12.11b), and until the Safe's `recorder.setKeeper` this keeper's wallet cannot poke.
 *
 * Its own send module, `addon` (send.json `modules.addon`, off by default; a missing key is not a switch-on), so feeding
 * can be turned on and off apart from the cranks. It goes through the same sender (lanes, the journal, the gates,
 * failover, the final-gas preflight). Unlike a P9 send it is signed at estimate × margin, not at KEEPER_MAX_GAS: a poke has
 * no capped subcall with a `gasleft` guard.
 */
export const ADDON_CONTRACTS = ['ArgusV6V4PriceRecorder', 'ArgusV6V4RecordedTwapReader', 'ArgusV6SafePriceFeed', 'ArgusV6SafePriceReader'] as const;
export type AddonContract = typeof ADDON_CONTRACTS[number];
/** The ABIs exactly as built at the commit in abi/addon/SOURCE.json. */
export const addonAbis = Object.fromEntries(ADDON_CONTRACTS.map(n => [n, JSON.parse(readFileSync(fileURLToPath(new URL(`../../../abi/addon/${n}.json`, import.meta.url)), 'utf8'))])) as Record<AddonContract, Abi>;
const RECORDER = addonAbis.ArgusV6V4PriceRecorder;
const SAMPLED = RECORDER.find(e => e.type === 'event' && e.name === 'Sampled') as AbiEvent;
const ADDON_ERRORS = [...new Map(Object.values(addonAbis).flat().filter(i => i.type === 'error').map(e => [`${e.name}(${e.inputs.map(i => i.type).join(',')})`, e])).values()];

export interface AddonRevert { name: string; args: readonly unknown[] }
/** The add-on's custom error in revert data, or undefined for data its ABIs do not explain. */
export function addonRevert(data: unknown): AddonRevert | undefined {
    if (typeof data !== 'string' || !/^0x[0-9a-fA-F]{8}([0-9a-fA-F]{64})*$/.test(data)) return undefined;
    try {
        const d = decodeErrorResult({ abi: ADDON_ERRORS, data: data as Hex });
        return { name: d.errorName, args: (d.args ?? []) as readonly unknown[] };
    } catch { return undefined; }
}
/** The add-on error of a thrown read (an `ExecutionRevert`), undefined when it was something else. */
export function addonRevertOf(error: unknown): AddonRevert | undefined {
    return error instanceof ExecutionRevert || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'ExecutionRevert')
        ? addonRevert((error as ExecutionRevert).data) : undefined;
}
const describeRevert = (r: AddonRevert) => `${r.name}(${r.args.map(String).join(',')})`;

const ADDON_EVENTS = [...new Map(Object.values(addonAbis).flat().filter(i => i.type === 'event').map(e => [toEventSelector(e as AbiEvent), e as AbiEvent])).values()];
export interface AddonEvent { name: string; args: Readonly<Record<string, unknown>> }
/** An add-on event in a log (`Sampled`, round 8's `GapRecorded` and `NamedHookPinned`, ...), undefined for a log its ABIs do not explain. */
export function addonEvent(log: { topics: readonly string[]; data?: string }): AddonEvent | undefined {
    if (log.topics.length === 0 || log.data === undefined) return undefined;
    try {
        const d = decodeEventLog({ abi: ADDON_EVENTS, topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true });
        return { name: d.eventName, args: (d.args ?? {}) as Readonly<Record<string, unknown>> };
    } catch { return undefined; }
}
/**
 * Round 8 C1: the recorder's `GapRecorded` for this asset in a poke's receipt. That sample came more than maxAge after the one
 * before it, so the feed's reads refuse `GapInWindow` until a full window after `gapEnd`.
 */
export function pokeGap(receipt: Pick<ReceiptLike, 'logs'>, recorder: string, asset: string): { lastSample: number; gapEnd: number } | undefined {
    for (const l of receipt.logs) {
        if (l.address.toLowerCase() !== recorder.toLowerCase()) continue;
        const e = addonEvent(l);
        if (e?.name === 'GapRecorded' && String(e.args.asset).toLowerCase() === asset.toLowerCase()) return { lastSample: Number(e.args.lastSample), gapEnd: Number(e.args.gapEnd) };
    }
    return undefined;
}

/**
 * `maxDevTicks` default: 20 ticks, about 0.2 %, as the design's example (HANDOFF "Run B18" has the measurement: 60.7 hours of
 * seven real pools). A tick moved past it refuses the poke, and the next tick retries, so too low costs a retry: at 20 the
 * worst pool measured would refuse about 0.16 % of pokes, none in a row. Too high lets a sandwich around the keeper's
 * transaction write a moved tick: at 20 one such sample moves a 600 s mean of 20 samples by at most about 0.01 %, every
 * sample by at most 0.2 %.
 */
export const ADDON_MAX_DEV_TICKS = 20;
/**
 * The contract's bound is uint24; a deviation wider than this is no check at all: 5,000 ticks is about +65 % / -39 %, as wide as
 * the bands the tooling's ceilings allow (hi / lo at most 4).
 */
export const ADDON_MAX_DEV_TICKS_MAX = 5_000;
/**
 * Consecutive refused or skipped pokes of one feed before `p9:addon-poke-skip-run:<asset>`. A refused poke retries a second
 * later, so this is about ten seconds of a moving pool, a third of a slot: crankSkipRunAlert's 5 would fire on one busy
 * few seconds. Same bounds as crankSkipRunAlert.
 */
export const ADDON_SKIP_RUN_ALERT = 10;
export const ADDON_SKIP_RUN_MIN = 2, ADDON_SKIP_RUN_MAX = 1_000;
/**
 * Round 8 T6: the reference tick a poke is checked against is the median of the pool's tick over the last `refBlocks`
 * blocks (the head included), not the tick at the head. The keeper's next sample time is public (last sample +
 * `minSpacing`), so with the head's tick a push one block before the read was written as the sample and held for a
 * whole spacing: 20 such pushes owned a 600 s window. The median of 9 blocks moves only when the push is held for 5 of
 * them (about 2.5 s on Arc, exposed to arbitrage all the while). The poke passes the median as `tickReadOffChain`, so
 * the contract's own check (`|live - median| <= maxDevTicks`, at inclusion) refuses a push that lands after the read
 * too, and the keeper defers (sends nothing, retries next tick, counts toward the skip run) while the head's tick is
 * already outside that bound. No contract change: the recorder still stores its live tick; only what the keeper
 * vouches for changed. 1 is the old behaviour (the head's tick). Odd, so the median is one block's tick.
 */
export const ADDON_REF_BLOCKS = 9;
export const ADDON_REF_BLOCKS_MAX = 63;
/** The median of the ticks (odd count: the middle one; even: the lower middle). */
export function medianTick(ticks: readonly number[]): number {
    if (!ticks.length) throw Error('medianTick: no ticks');
    const s = [...ticks].sort((x, y) => x - y);
    return s[Math.floor((s.length - 1) / 2)]!;
}
export const addonPokeTarget = (asset: Address) => `addon:poke:${asset.toLowerCase()}`;
export const ADDON_POKE_SKIP_RUN_ALERT = 'p9:addon-poke-skip-run';
export const addonSkipRunKey = (target: string) => `${ADDON_POKE_SKIP_RUN_ALERT}:${target.split(':').pop()!}`;
/** The lane's `skipRuns` entry: an included poke that stored nothing counts toward the same run as a refused one. */
export const addonSkipRuns = (threshold: number) => ({ addon: { key: addonSkipRunKey, threshold } });

export interface AddonConfig {
    recorder: Address;
    /** The one wallet that pokes; it must be a keeper wallet here and `recorder.isKeeper` on chain. */
    keeper: Address;
    feeds: 'all' | readonly Address[];
    /** With `feeds: all`, the recorder's deployment block: its `FeedAdded` logs are read from here. */
    fromBlock: bigint | null;
    maxDevTicks: number;
    pokeSkipRunAlert: number;
    /** Round 8 T6: the blocks whose median tick is the poke's reference (1 to 63, odd; default 9). */
    refBlocks: number;
}
const refuseAddress = (value: unknown, what: string): Address => {
    if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress) throw Error(`P9 addon.${what} must be an address`);
    return value.toLowerCase() as Address;
};
/** The `addon` block of p9.yaml's params; absent is off. Every refusal names its key. */
export function parseAddonConfig(input: unknown): AddonConfig | undefined {
    if (input === undefined) return undefined;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('P9 addon must be a mapping');
    const a = input as Record<string, unknown>;
    const unknown = Object.keys(a).find(k => !['recorder', 'keeper', 'feeds', 'fromBlock', 'maxDevTicks', 'pokeSkipRunAlert', 'refBlocks'].includes(k));
    if (unknown) throw Error(`unknown P9 addon key: ${unknown}`);
    const recorder = refuseAddress(a.recorder, 'recorder'), keeper = refuseAddress(a.keeper, 'keeper');
    let feeds: AddonConfig['feeds'];
    if (a.feeds === 'all') feeds = 'all';
    else if (Array.isArray(a.feeds) && a.feeds.length > 0) {
        feeds = a.feeds.map(f => refuseAddress(f, 'feeds[]'));
        if (new Set(feeds).size !== feeds.length) throw Error('P9 addon.feeds names an asset twice');
    }
    else throw Error('P9 addon.feeds must be "all" or a non-empty list of assets');
    if (a.fromBlock !== undefined && (typeof a.fromBlock !== 'string' || !/^(0|[1-9][0-9]*)$/.test(a.fromBlock))) throw Error('P9 addon.fromBlock must be a decimal block number string');
    if (feeds === 'all' && a.fromBlock === undefined) throw Error('P9 addon.feeds "all" needs addon.fromBlock (the recorder\'s deployment block: the recorder has no list, so its FeedAdded logs are read from there)');
    const maxDevTicks = a.maxDevTicks ?? ADDON_MAX_DEV_TICKS;
    if (!Number.isSafeInteger(maxDevTicks) || Number(maxDevTicks) < 0 || Number(maxDevTicks) > ADDON_MAX_DEV_TICKS_MAX) throw Error(`P9 addon.maxDevTicks must be a whole number from 0 to ${ADDON_MAX_DEV_TICKS_MAX}`);
    const pokeSkipRunAlert = a.pokeSkipRunAlert ?? ADDON_SKIP_RUN_ALERT;
    if (!Number.isSafeInteger(pokeSkipRunAlert) || Number(pokeSkipRunAlert) < ADDON_SKIP_RUN_MIN || Number(pokeSkipRunAlert) > ADDON_SKIP_RUN_MAX) throw Error(`P9 addon.pokeSkipRunAlert must be a whole number from ${ADDON_SKIP_RUN_MIN} to ${ADDON_SKIP_RUN_MAX}`);
    const refBlocks = a.refBlocks ?? ADDON_REF_BLOCKS;
    if (!Number.isSafeInteger(refBlocks) || Number(refBlocks) < 1 || Number(refBlocks) > ADDON_REF_BLOCKS_MAX || Number(refBlocks) % 2 !== 1) throw Error(`P9 addon.refBlocks must be an odd whole number from 1 to ${ADDON_REF_BLOCKS_MAX}`);
    return { recorder, keeper, feeds, fromBlock: typeof a.fromBlock === 'string' ? BigInt(a.fromBlock) : null, maxDevTicks: Number(maxDevTicks), pokeSkipRunAlert: Number(pokeSkipRunAlert), refBlocks: Number(refBlocks) };
}

// ---------------------------------------------------------------- the send

interface PokeProof { version: 1; action: 'pokeChecked'; asset: string }
export function pokeAction(recorder: Address, asset: Address, tick: number, maxDevTicks: number): SendAction {
    const target = addonPokeTarget(asset), proof: PokeProof = { version: 1, action: 'pokeChecked', asset: asset.toLowerCase() };
    return { module: 'addon', kind: 'pokeChecked', to: recorder, data: encodeFunctionData({ abi: RECORDER, functionName: 'pokeChecked', args: [asset, tick, maxDevTicks] }), targets: [target],
        proof: [{ target, address: recorder, topic0: toEventSelector(SAMPLED), semantic: JSON.stringify(proof) }] };
}
/** Why a poke left no sample: `details[].reason` of an included one, and of a refused one in the skip-run row. */
export const POKE_SKIP = { INSIDE_SPACING: 0, REVERTED: 1, REFUSED_BEFORE_SIGNING: 2 } as const;
/**
 * A `Sampled` log of this asset from the recorder proves a stored sample. An included poke that stored nothing is an
 * explained skip, not a silent no-op or an execution alert: `pokeChecked` returned false (another block's poke won the
 * slot), or it reverted between the simulation and inclusion (`TickMoved`; a receipt carries no revert data). It counts
 * toward `p9:addon-poke-skip-run:<asset>`, and the duty retries.
 */
export function verifyPoke(receipt: ReceiptLike, proof: ProofRequirement[], kind: string): VerifyResult {
    const targets = [...new Set(proof.map(p => p.target))];
    if (proof.length === 0) return { verdict: 'no-proof', proved: [], unproved: [] };
    if (receipt.status !== '0x1') return { verdict: 'reverted', proved: [], unproved: targets, details: targets.map(target => ({ target, status: 'skipped', reason: POKE_SKIP.REVERTED })) };
    if (receipt.fallback === true) return { verdict: 'proved', proved: targets, unproved: [], details: targets.map(target => ({ target, status: 'eth_call-fallback' })) };
    const proved: string[] = [];
    for (const p of proof) {
        const d = JSON.parse(p.semantic ?? '{}') as Partial<PokeProof>;
        if (d.action !== 'pokeChecked' || d.action !== kind) continue;
        for (const l of receipt.logs) {
            if (l.address.toLowerCase() !== p.address.toLowerCase() || l.data === undefined) continue;
            try {
                const args = decodeEventLog({ abi: [SAMPLED], topics: l.topics as [Hex, ...Hex[]], data: l.data as Hex, strict: true }).args as unknown as { asset: string };
                if (args.asset.toLowerCase() === d.asset) { proved.push(p.target); break; }
            } catch { /* another event */ }
        }
    }
    const unproved = targets.filter(t => !proved.includes(t));
    return { verdict: unproved.length === 0 ? 'proved' : 'no-proof', proved, unproved, details: unproved.map(target => ({ target, status: 'skipped', reason: POKE_SKIP.INSIDE_SPACING })) };
}
export const pokeVerifier: SemanticVerifier = {
    validate(action) {
        if ((action.value ?? 0n) !== 0n) throw Error('addon: native value forbidden');
        if (action.module !== 'addon' || action.kind !== 'pokeChecked' || action.targets.length !== 1 || action.proof.length !== 1 || action.targets[0] !== action.proof[0]!.target) throw Error('addon sends are single-target pokeChecked');
        const p = action.proof[0]!, d = JSON.parse(p.semantic ?? '{}') as Partial<PokeProof>;
        if (d.version !== 1 || d.action !== 'pokeChecked' || p.address.toLowerCase() !== action.to.toLowerCase()) throw Error('addon: proof does not match the send');
        const call = decodeFunctionData({ abi: RECORDER, data: action.data });
        if (call.functionName !== 'pokeChecked' || String(call.args?.[0]).toLowerCase() !== d.asset || action.targets[0] !== addonPokeTarget(d.asset as Address)) throw Error('addon: calldata does not match the proof');
    },
    verify: verifyPoke,
};
/** The production plugin: the poke proved at the final signed gas, at the head, with the refusal named. */
export function createAddonVerifier(rpc: ReadRpc & { highWater?(): bigint }, onFallback?: FallbackHook): SemanticVerifier {
    return {
        ...pokeVerifier,
        async preflight(action, wallet, gas) {
            const head = BigInt(await rpc.request<string>('eth_blockNumber', [])), high = rpc.highWater?.() ?? 0n;
            const receipt = await new P9Simulator(rpc, gas, onFallback).simulate(action, wallet as Address, head > high ? head : high);
            if (verifyPoke(receipt, action.proof, action.kind).verdict === 'proved') return;
            let named: AddonRevert | undefined;
            try { named = addonRevert((JSON.parse(receipt.revert ?? '{}') as { data?: unknown }).data); } catch { /* unnamed */ }
            throw new GasRefusal('simulated-revert', `pokeChecked would store nothing: ${named ? describeRevert(named) : receipt.status === '0x1' ? 'inside minSpacing' : receipt.revert ?? 'reverted'}`);
        },
    };
}

// ---------------------------------------------------------------- the reads

export const FEED_SIG = 'function feed(address) view returns ((bytes32 poolId,uint32 minSpacing,uint32 maxAge,uint32 minSamples,uint16 index,uint16 card,int24 lastTick,bool nativeCounter,uint128 minLiquidity,uint128 bandLo,uint128 bandHi))';
export const OBSERVATION_SIG = 'function observation(address,uint256) view returns ((uint32 ts,int56 tickCum,uint32 n,uint128 liq,uint256 secPerLiqCum))';
export interface RecorderFeed { poolId: Hex; minSpacing: number; maxAge: number; minSamples: number; index: number; card: number; lastTick: number; nativeCounter: boolean; minLiquidity: bigint; bandLo: bigint; bandHi: bigint }
export interface RecorderObservation { ts: number; tickCum: bigint; n: number; liq: bigint; secPerLiqCum: bigint }
const NO_POOL = /^0x0{64}$/;
export const feedExists = (f: RecorderFeed) => !NO_POOL.test(f.poolId);
export const readFeed = (p: P9Planner, recorder: Address, asset: Address, block: bigint) => p.external<RecorderFeed>(recorder, FEED_SIG, 'feed', [asset], block);
export const readObservation = (p: P9Planner, recorder: Address, asset: Address, slot: number, block: bigint) => p.external<RecorderObservation>(recorder, OBSERVATION_SIG, 'observation', [asset, BigInt(slot)], block);
export const readIsKeeper = (p: P9Planner, recorder: Address, keeper: Address, block: bigint) => p.external<boolean>(recorder, 'function isKeeper(address) view returns (bool)', 'isKeeper', [keeper], block);
const FEED_ADDED = RECORDER.find(e => e.type === 'event' && e.name === 'FeedAdded') as AbiEvent;
/** The official host's rule, and the widest window asked of any host: the add-on's scan stays within it everywhere. */
export const ADDON_SCAN_SPAN = 2_000n;
const ADDON_SCAN_WINDOWS_PER_TICK = 8, ADDON_SCAN_EVERY_MS = 60_000;
/** An overlap at the head, so a log from a block replaced right after it was read is seen again. */
const ADDON_SCAN_OVERLAP = 120n;
/** How often the feeds are re-read when nothing is due: a Safe `setFeedParams` or `addFeed` is seen within this. */
export const ADDON_IDLE_READ_MS = 15_000;
/** The crank's own wait for an underfunded lane (`defer`). */
export const ADDON_UNDERFUNDED_RETRY_MS = 30_000;

export interface AddonFeedState { asset: Address; known: boolean; poolId?: Hex; minSpacing?: number; maxAge?: number; lastSample?: number; samples?: number; dueAt?: number; due?: boolean; lastPokeAt?: number; lastRefusal?: string | null }

/**
 * The duty. `tick` is called every second by the crank's `p9-addon` loop and by the rehearsal. It reads little while
 * nothing is due: the next read is scheduled for the first feed's due time, at most `ADDON_IDLE_READ_MS` away.
 *
 * NEVER EARLIER. A poke goes out only once the head block's timestamp has reached the last sample's plus `minSpacing`: a
 * later block's timestamp cannot be smaller, so the send stores. A send before that would be a paid `false`.
 *
 * Refusal. Set by the caller: with `lane` undefined (KEEPER_SEND, send.json `modules.addon`, p9.yaml mode and send, or no
 * key for `keeper` here) the duty reads and reports only. `recorder.isKeeper(keeper)` false refuses every send.
 */
export class AddonDuty {
    readonly planner: P9Planner;
    readonly config: AddonConfig;
    readonly store: Store;
    readonly log: Logger;
    #nextReadAt = 0;
    #hold = false;
    #manager: Address | undefined;
    #scanAt = 0;
    /** Round 8 T6: ticks already read below the head, by `poolId:block` (a past block's tick does not change). */
    #ticks = new Map<string, number>();
    /** Set by the crank: `addon.keeper` has no key on this host while sending is on, so nothing could be poked. */
    keyMissing: () => boolean = () => false;
    constructor(planner: P9Planner, config: AddonConfig, store: Store, log: Logger = nullLogger) {
        this.planner = planner; this.config = config; this.store = store; this.log = log;
    }
    /** True while a read is not due yet: the loop's tick does nothing, not even the head read. */
    waiting(now = Date.now()) { return now < this.#nextReadAt; }
    /** True while a poke is due and its lane must not be taken by other work this pass. A refused poke releases it. */
    holdsLane(wallet: string) { return this.#hold && wallet.toLowerCase() === this.config.keeper; }
    /** The feed assets: the configured list, or everything `FeedAdded` named (a removed feed is dropped at its read). */
    assets(): Address[] {
        return this.config.feeds === 'all' ? getRuntime<{ assets: Address[] }>(this.store, 'p9:addon-feeds')?.assets ?? [] : [...this.config.feeds];
    }
    /**
     * A refused poke's reason by name. The gas planner's simulation runs first and keeps no revert data ("simulation
     * reverted"), so a refusal without a name is asked once more, by a plain call at the same block (a refusal only).
     */
    async whyRefused(action: SendAction, block: bigint): Promise<string | null> {
        try {
            await this.planner.reader.rpc.request('eth_call', [{ from: this.config.keeper, to: action.to, data: action.data }, `0x${block.toString(16)}`]);
            return null;
        } catch (error) {
            if (isTransportFailure(error)) return null;
            const named = addonRevertOf(error);
            return named ? describeRevert(named) : null;
        }
    }
    /** The pool's tick at one block, from the PoolManager's Slot0 (sqrtPriceX96 160 | tick 24 | protocolFee 24 | lpFee 24). */
    async tickAt(poolId: Hex, block: bigint): Promise<number> {
        const key = `${poolId}:${block}`, hit = this.#ticks.get(key);
        if (hit !== undefined) return hit;
        const word = await this.planner.external<Hex>(this.#manager!, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [slot0Slot(poolId)], block);
        return Number(BigInt.asIntN(24, BigInt(word) >> 160n));
    }
    /**
     * Round 8 T6: the head's tick and the reference, the median over the `refBlocks` blocks ending at the head. Past
     * blocks are cached (the head is not: it is the one block a reorg can still replace).
     */
    async reference(poolId: Hex, block: bigint): Promise<{ live: number; ref: number; ticks: number[] }> {
        const ticks: number[] = [];
        for (let i = 0; i < this.config.refBlocks; i++) {
            const b = block - BigInt(i);
            if (b < 0n) break;
            const t = await this.tickAt(poolId, b);
            if (i > 0) this.#ticks.set(`${poolId}:${b}`, t);
            ticks.push(t);
        }
        if (this.#ticks.size > 4 * ADDON_REF_BLOCKS_MAX * 64) this.#ticks.clear();
        return { live: ticks[0]!, ref: medianTick(ticks), ticks };
    }
    /** `feeds: all`: the recorder keeps no list, so the assets come from its `FeedAdded` logs, one address, at most 2,000 blocks a request. */
    async scanFeeds(block: bigint, now = Date.now()): Promise<void> {
        if (this.config.feeds !== 'all' || now < this.#scanAt) return;
        const prior = getRuntime<{ assets: Address[]; cursor: string }>(this.store, 'p9:addon-feeds');
        const assets = new Set(prior?.assets ?? []), topic = toEventSelector(FEED_ADDED), origin = this.config.fromBlock!;
        let from = prior ? BigInt(prior.cursor) + 1n - ADDON_SCAN_OVERLAP : origin;
        if (from < origin) from = origin;
        let windows = 0;
        while (from <= block && windows < ADDON_SCAN_WINDOWS_PER_TICK) {
            const to = from + ADDON_SCAN_SPAN - 1n < block ? from + ADDON_SCAN_SPAN - 1n : block;
            const logs = await this.planner.reader.rpc.request<{ topics: Hex[] }[]>('eth_getLogs', [{ address: this.config.recorder, topics: [topic], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }]);
            for (const l of logs) assets.add(`0x${l.topics[1]!.slice(26).toLowerCase()}` as Address);
            setRuntime(this.store, 'p9:addon-feeds', { assets: [...assets], cursor: to.toString() }, now);
            from = to + 1n; windows++;
        }
        // Behind: straight back next tick; at the head: once a minute.
        this.#scanAt = from <= block ? 0 : now + ADDON_SCAN_EVERY_MS;
    }
    async tick(block: bigint, timestamp: bigint, input: { lane?: DispatchLane | undefined; /** The keeper lane may send but holds a nonce now: a due poke keeps its claim on the lane. */ busy?: boolean | undefined; isPending?(target: string): boolean; skip?(action: SendAction): boolean }, now = Date.now()) {
        const p = this.planner, { recorder, keeper } = this.config;
        await this.scanFeeds(block, now);
        const keeperOk = await readIsKeeper(p, recorder, keeper, block);
        const headTs = Number(timestamp), feeds: { asset: Address; feed: RecorderFeed; last: RecorderObservation; dueAt: number }[] = [], state: AddonFeedState[] = [];
        for (const asset of this.assets()) {
            const prior = getRuntime<AddonFeedState>(this.store, `p9:addon:${asset}`);
            try {
                const feed = await readFeed(p, recorder, asset, block);
                if (!feedExists(feed)) { state.push({ asset, known: false, lastPokeAt: prior?.lastPokeAt ?? 0, lastRefusal: null }); continue; }
                const last = await readObservation(p, recorder, asset, Number(feed.index), block), dueAt = Number(last.ts) + Number(feed.minSpacing);
                feeds.push({ asset, feed, last, dueAt });
                state.push({ asset, known: true, poolId: feed.poolId, minSpacing: Number(feed.minSpacing), maxAge: Number(feed.maxAge), lastSample: Number(last.ts), samples: Number(last.n), dueAt, due: headTs >= dueAt, lastPokeAt: prior?.lastPokeAt ?? 0, lastRefusal: prior?.lastRefusal ?? null });
            } catch (error) {
                if (isTransportFailure(error)) throw error;
                this.log.warn('addon: feed read failed', { asset, error: alertText(error) });
            }
        }
        const due = feeds.filter(f => headTs >= f.dueAt).sort((x, y) => x.dueAt - y.dueAt || (x.asset < y.asset ? -1 : 1));
        // Round 8 T8: a feed that is not due was sampled inside its spacing (by this keeper or another): its skip run, if
        // any, is over without a proved send of ours.
        for (const f of feeds) if (headTs < f.dueAt) clearSkipRun(this.store, addonSkipRunKey(addonPokeTarget(f.asset)), now);
        let submitted: string[] = [], refused: { target: string; reason: string; detail?: string }[] = [], busy = false, underfunded = false;
        const deferred: { target: string; reason: string; detail: string }[] = [];
        const lane = input.lane;
        if (lane && keeperOk && due.length > 0) {
            this.#hold = true;
            this.#manager ??= (await p.external<Address>(recorder, 'function poolManager() view returns (address)', 'poolManager', [], block)).toLowerCase() as Address;
            const actions: SendAction[] = [];
            for (const f of due) {
                // Round 8 T6: the poke vouches for the median of the last refBlocks blocks, and is deferred while the head's
                // tick is further from it than maxDevTicks (the contract would refuse it with TickMoved anyway).
                const { live, ref } = await this.reference(f.feed.poolId, block), dev = Math.abs(live - ref);
                if (dev > this.config.maxDevTicks) {
                    const target = addonPokeTarget(f.asset), detail = `deferred: the head's tick ${live} is ${dev} ticks from the ${this.config.refBlocks}-block median ${ref} (maxDevTicks ${this.config.maxDevTicks}): a short push or a fast move`;
                    deferred.push({ target, reason: 'reference-deviation', detail });
                    const row = state.find(s => s.asset === f.asset)!;
                    row.lastRefusal = detail;
                    recordSkipRun(this.store, this.log, { key: addonSkipRunKey(target), module: 'addon', target, threshold: this.config.pokeSkipRunAlert, reason: POKE_SKIP.REFUSED_BEFORE_SIGNING, detail }, now);
                    continue;
                }
                actions.push(pokeAction(recorder, f.asset, ref, this.config.maxDevTicks));
            }
            const details = new Map<string, string>();
            const out = await dispatchP9Plan({ actions, lanes: [{ wallet: lane.wallet, submit: async (a) => {
                const r = await lane.submit(a) as { status: string; reason?: string; detail?: string };
                if (r.detail) details.set(a.targets[0]!, r.detail);
                return r;
            } }], isPending: input.isPending ?? (() => false), ...(input.skip ? { skip: input.skip } : {}) });
            underfunded = out.underfunded.length > 0;
            submitted = out.submitted.map(s => s.target);
            refused = out.refused.map(r => ({ ...r, ...(details.has(r.target) ? { detail: details.get(r.target)! } : {}) }));
            busy = out.unsent.length > refused.length;
            for (const r of refused) {
                const row = state.find(s => addonPokeTarget(s.asset) === r.target)!;
                if (r.reason === 'simulated-revert' && !/\w+\(.*\)$/.test(r.detail ?? '')) {
                    const named = await this.whyRefused(actions.find(a => a.targets[0] === r.target)!, block);
                    if (named) r.detail = `pokeChecked would store nothing: ${named}`;
                }
                row.lastRefusal = r.detail ?? r.reason;
                // A refusal of the poke itself (the contract's: moved past maxDevTicks, the PoolManager unlocked, inside
                // minSpacing) signs nothing and retries next block; only a run alerts. A gas ceiling or an RPC failure has its
                // own alerts and says nothing about the feed.
                if (r.reason === 'simulated-revert')
                    recordSkipRun(this.store, this.log, { key: addonSkipRunKey(r.target), module: 'addon', target: r.target, threshold: this.config.pokeSkipRunAlert, reason: POKE_SKIP.REFUSED_BEFORE_SIGNING, detail: row.lastRefusal }, now);
                else this.log.warn('addon: poke not sent', { target: r.target, reason: r.reason, detail: r.detail });
            }
            for (const t of submitted) { const row = state.find(s => addonPokeTarget(s.asset) === t)!; row.lastPokeAt = now; row.lastRefusal = null; }
            if (refused.length || deferred.length) this.#hold = false;
            if (underfunded) this.#hold = false;
        } else this.#hold = Boolean(input.busy) && keeperOk && due.length > 0;
        for (const row of state) setRuntime(this.store, `p9:addon:${row.asset}`, { ...row, keeperOk, sending: Boolean(lane), block: block.toString(), at: now }, now);
        // Work left (a poke sent, refused or waiting for the lane): back next tick. Otherwise the first feed's due time.
        const nextDue = feeds.length ? Math.min(...feeds.map(f => f.dueAt)) : Infinity;
        const idle = Math.min(ADDON_IDLE_READ_MS, Math.max(0, (nextDue - headTs) * 1000));
        // An underfunded wallet has its own alerts and will not change in a second: not every second's gas plan on top.
        this.#nextReadAt = underfunded ? now + ADDON_UNDERFUNDED_RETRY_MS : submitted.length || refused.length || deferred.length || busy || (lane && keeperOk && due.length) ? 0 : now + idle;
        return { keeperOk, due: due.map(f => f.asset), submitted, refused, deferred, feeds: state };
    }
}
