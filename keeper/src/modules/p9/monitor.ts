import { decodeEventLog, encodeAbiParameters, keccak256, isAddress, zeroAddress, parseAbiItem, parseAbiParameters, toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import { alertPayloadJson, alertText, raiseAlert, resolveAlert } from '../../core/alerts/index.ts';
import type { Severity } from '../../core/alerts/index.ts';
import { getRuntime, setRuntime } from '../../core/api/observations.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { P9Module } from './module.ts';
import type { Launch, Log } from './read.ts';
import { event } from './abi.ts';
import { bucketQuote, sqrtAtTick } from './monitor-math.ts';
import { TWAP_AUTO_MIN_USD, autoVenueOf, chooseGuardVenue, deviationBps, spotUsd } from './monitor-twap-guard.ts';
import type { AutoGuardChoice, AutoGuardState, TwapGuard, TwapVenue } from './monitor-twap-guard.ts';
import { addonPass, routeMode } from './monitor-addon.ts';
import type { AddonMonitorPolicy } from './monitor-addon.ts';
import { admitReorgRecovery, recoverWithLimit, reorgRecoveryRefused, settleReorgAlert } from './reorg.ts';
import { INITIALIZE, QUOTES_STREAM, ROUTE_AGREEMENT_FLOOR_BPS, ROUTE_CHECK_BLOCKS, ROUTE_POOLS_TARGET, ROUTE_THIN_USD, SCAN_CHUNKS_PER_PASS, V4_POOLS, V4_POOL_MANAGER_FIRST_BLOCK, dollarsE18, v4BackfillSpan, v4PoolsStream, wholeUsd } from './monitor-route.ts';
import type { AdmittedQuote, RouteCandidate, RouteCandidateSet, RouteContext, UnapprovedCandidate, V4PoolRecord } from './monitor-route.ts';

// Opened source: pinned v4-core IPoolManager.sol Swap declaration and StateLibrary slot6.
export const SWAP = parseAbiItem('event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)');
export interface MonitorLog extends Log { transactionHash: Hex; logIndex: Hex }
export interface PricePool {
    reader: Address; currentPriceOnly: boolean; kind: Hex; pool: Address; poolId: Hex;
    quoteIsToken0: boolean; usdDecimals: number; twapWindow: number; minLiquidity: bigint;
}
/** Registered price-reader kinds are open. An adapter must use the matching venue's
 * measured harmonic-window/current liquidity and verified alternative pool identity. */
export interface LiquidityMonitor {
    measure(pool: PricePool, block: bigint): Promise<bigint>;
    /** Run B11 item 3: the pool in dollars (1e18): TVL for a v3/CL pool, in-range notional for a v4 pool, at the route's primary price. */
    dollars(pool: PricePool, quote: Address, ctx: RouteContext, block: bigint): Promise<bigint>;
    /** The pool's spot price of the quote (1e18 dollars per whole quote): the primary price when the registry cannot price. */
    spot(pool: PricePool, quoteDecimals: number, block: bigint): Promise<bigint>;
    /** Run B11 items 2 and 3: verified QUOTE/USD candidates on every configured venue, bound to their venue kind's reader, in dollars and priced against the primary. */
    alternatives(quote: Address, registered: readonly PricePool[], ctx: RouteContext, block: bigint): Promise<readonly RouteCandidate[]>;
    /**
     * Run B15 item 1: the same candidates and, beside them, the verified pools on configured venues the registry has
     * not approved (never candidates; `p9:deeper-pool-unapproved` only). Optional: an adapter without it has none.
     */
    routeCandidates?(quote: Address, registered: readonly PricePool[], ctx: RouteContext, block: bigint): Promise<RouteCandidateSet>;
    /** Run B18 item 3: refuses an add-on route pool whose reader the monitor file does not bind to its venue. */
    assertBound?(pool: PricePool): void;
}
export interface MonitorPolicy {
    identityClaims: Address;
    deploymentBlock: bigint;
    identityLargeRaw: Readonly<Record<string, bigint>>;
    routerPendingRaw: Readonly<Record<string, bigint>>;
    maxTxAgeMs: number;
    maxPassAgeMs: number;
    /** Poll contract: caller schedules identity scan at this interval, at most30s. */
    identityPollMs: number;
    identityHeadLookbackBlocks: bigint;
    liquidity: LiquidityMonitor;
    /**
     * AF-29: TWAP-versus-spot guard (monitor-file `twapGuard`): the band, the manual pins and (run B14 item 1) the
     * automatic choice's dollar bar `autoMinUsd`; absent means no band, no pin and the default bar.
     */
    twapGuard?: TwapGuard | undefined;
    /**
     * Run B11 item 1 (A11 (a)): `p9:price-liquidity-warn` is active while a route pool's measured liquidity is under
     * `warnRatio` × its `minLiquidity` (monitor-file `warnRatio`, default PRICE_WARN_RATIO, refused unless above 1), so
     * a draining pool is seen before it reaches the floor the registry refuses to price below.
     */
    warnRatio?: number | undefined;
    /** Run B11 item 2 (A11 (e)): the Uniswap v4 PoolManagers whose hookless pools are enumerated (`priceFactories` entries of kind `v4`). */
    v4Managers?: readonly Address[] | undefined;
    /**
     * Run B12 item 1 (B11 found #4): where each manager's `v4-pools` stream starts (monitor-file `v4FromBlock` on the
     * v4 entry, by manager address, lower case); a manager not named starts at V4_POOL_MANAGER_FIRST_BLOCK. The stream
     * is read from there, not from `deploymentBlock`: every v4 pool on Arc today was initialized before Portal 9.
     */
    v4FromBlock?: Readonly<Record<string, bigint>> | undefined;
    /** Run B11 item 3: the dollar bar a candidate passes for `p9:route-thin` (monitor-file `routeThinUsd`, whole dollars, default ROUTE_THIN_USD). */
    routeThinUsd?: number | undefined;
    /** Run B11 item 4: a quote's route check runs at most every this many blocks (monitor-file `routeCheckBlocks`, default ROUTE_CHECK_BLOCKS). */
    routeCheckBlocks?: number | undefined;
    /** Run B18 item 3: the monitor file's `addon` block: an M1 asset's own v4 pool and the divergence band. */
    addon?: AddonMonitorPolicy | undefined;
    /** Run B18 item 3: the monitor file binds an add-on reader, so add-on routes are looked for even with no feed to poke. */
    addonRoutes?: boolean | undefined;
}
/** Run B11 item 4: `routeCheckBlocks` is a positive whole number of blocks, at most 1,000,000. */
export const routeCheckBlocks = (blocks: number) => {
    if (typeof blocks !== 'number' || !Number.isSafeInteger(blocks) || blocks < 1 || blocks > 1_000_000) throw Error('routeCheckBlocks must be a whole number of blocks from 1 to 1000000');
    return blocks;
};
/** Run B11 item 1: the default `warnRatio`. */
export const PRICE_WARN_RATIO = 1.5;
/** Run B11 item 3: `routeThinUsd` is a whole-dollar number, at least 1. */
export const routeThinUsd = (usd: number) => {
    if (typeof usd !== 'number' || !Number.isSafeInteger(usd) || usd < 1) throw Error('routeThinUsd must be a whole number of dollars, at least 1');
    return usd;
};
/** `warnRatio` as parts per million, for the BigInt comparison against `minLiquidity`. */
export const warnRatioPpm = (ratio: number) => {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 1 || ratio > 100) throw Error('warnRatio must be a number above 1 (and at most 100)');
    return BigInt(Math.round(ratio * 1_000_000));
};
/** Run B18 item 3: why an M1 route chooses no second venue. */
export const M1_NO_GUARD = 'an M1 (SAFE_SET_PRICE) route has no market price to compare: p9:addon-m1-divergence compares the Safe\'s price with the asset\'s own v4 spot (monitor file addon.m1Pools)';
const stringify = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'bigint' ? x.toString() : x);
const num = (n: bigint) => { const x = Number(n); if (!Number.isSafeInteger(x) || x < 0) throw Error('unsafe monitor number'); return x; };
export const poolIdentity = (p: PricePool) => `${p.reader.toLowerCase()}:${p.pool.toLowerCase()}:${p.poolId.toLowerCase()}`;
/** H22b: committed scan ends kept per stream; the walk for a canonical ancestor after a reorg. */
export const MONITOR_CHECKPOINTS = 32;
/** C9: Uniswap v4 `IProtocolFees.ProtocolFeeUpdated(PoolId indexed id, uint24 protocolFee)`, emitted by the PoolManager. */
export const PROTOCOL_FEE_UPDATED = parseAbiItem('event ProtocolFeeUpdated(bytes32 indexed id, uint24 protocolFee)');
/** C9 / D-1: v4 `IProtocolFees.ProtocolFeeControllerUpdated(address indexed protocolFeeController)`; any emission is critical. */
export const PROTOCOL_FEE_CONTROLLER_UPDATED = parseAbiItem('event ProtocolFeeControllerUpdated(address indexed protocolFeeController)');
export const PROTOCOL_FEE_STREAM = 'v4-protocol-fee';
/** R2-K-1: evidence groups of the C9 stream. A pool whose current fee was read once it became known; an update seen
 * on a pool not known yet, kept until discovery records the pool. */
export const FEE_CHECKED = 'v4-fee-checked', FEE_UNKNOWN = 'v4-fee-unknown';
/** R2-K-1: newly known pools whose slot0 is read per pass (one `extsload(bytes32[])` per 100). */
export const FEE_READS_PER_PASS = 1000;
/**
 * RA-K-3: kept updates on unknown pools (every non-Argus v4 pool on Arc) are pruned. By age: older than this many
 * blocks behind the scanned head (about 7 days at Arc's ~0.5 s blocks), once no pool source is still catching up (the
 * Portal 8 census complete, or no Portal 8 source); a pool known by then would already have been recorded. Hard cap:
 * at most this many are kept, the newest first. A pruned update's pool, should it ever become known, still has its
 * current fee read from slot0 (R2-K-1), so only a fee set and reset before the pool was known can be missed.
 */
export const FEE_UNKNOWN_MAX_AGE_BLOCKS = 1_209_600n, FEE_UNKNOWN_CAP = 10_000;
/** R2-K-3: how the Portal 8 pool set is sourced; written by the crank at startup (`c9:p8-source`). */
export interface C9P8Source { source: 'p8-module' | 'p8-read-only-discovery' | 'none'; mode: string | null; portal: string | null; reason?: string }
/** The pool's Slot0 word in PoolManager storage: `_pools[id]` at mapping slot 6, Slot0 first (v4 StateLibrary). */
export function slot0Slot(poolId: Hex): Hex {
    return keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [poolId, 6n]));
}
/** Slot0: sqrtPriceX96 160 | tick 24 | protocolFee 24 | lpFee 24. */
export function protocolFeeOfSlot0(word: Hex): number {
    return Number((BigInt(word) >> 184n) & 0xffffffn);
}
/** v4 packs two directions in the uint24: low 12 bits zeroForOne, high 12 bits oneForZero, in pips (1,000 = 0.1%). */
export function splitProtocolFee(fee: number) {
    return { zeroForOnePips: fee & 0xfff, oneForZeroPips: fee >> 12 };
}
/** Every v4 pool id the keeper knows: recorded and quarantined Portal 9 launches, and Portal 8 launches (P8 store). */
export function knownPools(store: Store): Map<string, { portal: 'p9' | 'p8'; token: string }> {
    const out = new Map<string, { portal: 'p9' | 'p8'; token: string }>();
    const add = (portal: 'p9' | 'p8', rows: { record: string }[]) => {
        for (const r of rows) {
            const rec = JSON.parse(r.record) as { poolId?: string; token?: string };
            if (typeof rec.poolId === 'string' && /^0x[0-9a-fA-F]{64}$/.test(rec.poolId)) out.set(rec.poolId.toLowerCase(), { portal, token: String(rec.token ?? '').toLowerCase() });
        }
    };
    add('p8', store.db.all<{ record: string }>('SELECT record FROM p8_launches'));
    add('p9', store.db.all<{ record: string }>('SELECT record FROM p9_quarantine'));
    add('p9', store.db.all<{ record: string }>('SELECT record FROM p9_launches'));
    return out;
}
/** Streams that share derived state roll back together: both identity streams feed one claim set. */
export const monitorGroup = (stream: string) => stream.startsWith('identity:')
    ? { name: 'identity', streams: ['identity:head', 'identity:history'] }
    : { name: stream, streams: [stream] };
interface Point { block: number; hash: string }
interface IdentityEvidence { recipient: string; block: string; index: string; /** AF-34: block time (s) */ ts?: number; /** AF-34: first claim to this recipient */ fresh?: boolean }
/**
 * AF-34 (d) (CONFIRMED M 2026-10-16): an identity drain looks exactly like a burst of first claims to fresh recipients
 * (RV1 D3). A claim to a recipient no earlier claim paid is a warning; this many distinct identities claiming to fresh
 * recipients within IDENTITY_BURST_WINDOW_S of block time ("several in one hour from several identities") is critical.
 */
export const IDENTITY_BURST_IDENTITIES = 3, IDENTITY_BURST_WINDOW_S = 3_600;
const IDENTITY_BURST_NOTE = 'several identities claimed to fresh recipients within one hour: this is what an identity drain looks like (RV1 D3); check the signing services';
/**
 * AF-86 (AF-34 (d), run B4): the burst a fresh claim at block time `ts` belongs to, if any. The history backfill runs
 * after the head scan, so a later claim may already be recorded: the window looks both ways. The fresh evidence in
 * [ts - W, ts + W], sorted by block time, is swept with a W-second window starting at each claim; of the windows that
 * contain ts, the one with the most distinct identities (the earliest on a tie) is the burst if it reaches
 * IDENTITY_BURST_IDENTITIES. `firstTs` is its first claim's block time, the dedicated alert's key.
 */
export function identityBurst(rows: readonly { subject: string; key: string; ts: number }[], ts: number):
    { firstTs: number; identities: number; claims: string[] } | null {
    const sorted = [...rows].sort((x, y) => x.ts - y.ts || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    let best: { firstTs: number; identities: number; claims: string[] } | null = null;
    for (const start of sorted) {
        if (start.ts > ts) break;
        if (start.ts + IDENTITY_BURST_WINDOW_S < ts) continue;
        const inWindow = sorted.filter(r => r.ts >= start.ts && r.ts <= start.ts + IDENTITY_BURST_WINDOW_S);
        const identities = new Set(inWindow.map(r => r.subject)).size;
        if (identities >= IDENTITY_BURST_IDENTITIES && (!best || identities > best.identities))
            best = { firstTs: start.ts, identities, claims: inWindow.map(r => r.key) };
    }
    return best;
}
/** A claim alert's severity without a burst: fresh recipient, changed recipient or a large (or unpriced) amount warn. */
const claimSeverity = (p: { freshRecipient?: unknown; recipientChanged?: unknown; large?: unknown }): Severity =>
    p.freshRecipient || p.recipientChanged || p.large !== false ? 'warn' : 'info';
/** A verified route candidate as payloads, `prices:<quote>` and the automatic TWAP guard record it (dollars whole, prices 1e18). */
const describeCandidate = <C extends RouteCandidate | UnapprovedCandidate>(c: C) => ({ id: c.id, kind: c.kind, venue: c.venue, reader: c.reader as C['reader'], tier: c.tier, usd: wholeUsd(c.usd), measure: c.measure,
    priceUsd: c.price.toString(), priceSource: c.priceSource, deviationBps: c.deviationBps.toString(), usdToken: c.usdToken, quoteIsToken0: c.quoteIsToken0,
    ...(c.pool ? { pool: c.pool } : { poolId: c.poolId, tickSpacing: c.tickSpacing }) });
/** The venue part of an automatic choice, for alerts and `/status`. */
const venueOfChoice = (c: AutoGuardChoice) => ({ kind: c.kind, venue: c.venue, ...(c.pool ? { pool: c.pool } : { poolId: c.poolId }), usd: c.usd, measure: c.measure });
/** Run B14 item 1: the one event alert raised when a quote's automatic guard venue changes. */
export const TWAP_GUARD_VENUE_ALERT = 'p9:twap-guard-venue';
/** Run B15 item 1: a pool on a configured but unapproved venue holds more dollars than the route's weakest pool (informational, warn). */
export const DEEPER_POOL_UNAPPROVED_ALERT = 'p9:deeper-pool-unapproved';
/** Run B16 item 1: an approved venue's pool skipped by a route check (it could not be verified or valued), warn. */
export const ROUTE_CANDIDATE_SKIPPED_ALERT = 'p9:route-candidate-skipped';
/** Run B16 item 4: the registry cannot price a quote (`priceUsd` not ok), critical. */
export const QUOTE_UNPRICED_ALERT = 'p9:quote-unpriced';
/** Run B15 item 2: why a drained primary pool is critical, in its payload (`bondRefresh`). */
export const BOND_PRIMARY_REASON = 'fails while this pool is below its floor: QuoteRegistry._refreshBond reads pricePools[0] only, so refreshBondPrice returns (0,false), the shared bond price ages, the hook\'s bond check cannot refresh or latch, and every basket bond using this quote fails with it (_basketBond stops at the first constituent that fails)';
const newerClaim = (x: IdentityEvidence, y: IdentityEvidence) => BigInt(x.block) > BigInt(y.block) || BigInt(x.block) === BigInt(y.block) && BigInt(x.index) > BigInt(y.index);

export class P9Monitor {
    readonly module: P9Module;
    readonly policy: MonitorPolicy;
    readonly store: Store;
    readonly log: Logger;
    constructor(module: P9Module, policy: MonitorPolicy, log = nullLogger) {
        this.module = module; this.policy = policy; this.store = module.planner.store.store; this.log = log;
        if (!isAddress(policy.identityClaims) || policy.identityClaims.toLowerCase() === zeroAddress || policy.identityHeadLookbackBlocks < 1n || policy.identityHeadLookbackBlocks > 10000n) throw Error('identity address/lookback required');
        if (policy.deploymentBlock < 0n || !Number.isSafeInteger(policy.identityPollMs) || policy.identityPollMs < 1 || policy.identityPollMs > 30000)
            throw Error('identity polling must be 1..30000ms');
        for (const age of [policy.maxTxAgeMs, policy.maxPassAgeMs]) if (!Number.isSafeInteger(age) || age <= 0) throw Error('explicit keeper age thresholds required');
        for (const value of [...Object.values(policy.identityLargeRaw), ...Object.values(policy.routerPendingRaw)]) if (value <= 0n) throw Error('positive explicit raw thresholds required');
        warnRatioPpm(policy.warnRatio ?? PRICE_WARN_RATIO);
        routeThinUsd(policy.routeThinUsd ?? ROUTE_THIN_USD);
        routeCheckBlocks(policy.routeCheckBlocks ?? ROUTE_CHECK_BLOCKS);
        this.seedLegacyEvidence();
    }
    /**
     * H22b: state written before migration 014 has no per-block evidence, so a rollback could not
     * tell it from orphaned state. Seed it once: each activity aggregate not already covered by
     * evidence gets a `legacy:` row at block 0 (its block is unknown; it is kept as canonical), and
     * each identity-claim alert without evidence gets a row at its recorded block.
     */
    seedLegacyEvidence(now = Date.now()) {
        if (this.get('evidence:seeded')) return;
        const insert = 'INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO NOTHING';
        this.store.tx(db => {
            for (const r of db.all<{ token: string; actor: string; kind: string; at: number }>('SELECT token,actor,kind,at FROM p9_monitor_activity')) {
                const grp = `buys:${r.token}`;
                if (!db.get("SELECT 1 FROM p9_monitor_evidence WHERE grp=? AND subject=? AND json_extract(value,'$.kind')=? AND json_extract(value,'$.at')>=?", grp, r.actor, r.kind, r.at))
                    db.run(insert, grp, `legacy:${r.kind}:${r.actor}`, 0, r.actor, stringify({ kind: r.kind, at: r.at }));
            }
            for (const a of db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'p9:identity:0x%'")) {
                const id = a.key.slice('p9:identity:'.length), p = JSON.parse(a.payload) as { provider?: Hex; subject?: string; recipient?: string; block?: string; orphanedAt?: number };
                if (p.orphanedAt !== undefined || !p.provider || p.subject === undefined || !p.recipient || !p.block) continue;
                // A malformed legacy payload is skipped, never a startup failure.
                try {
                    const subject = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [p.provider, BigInt(p.subject)]));
                    db.run(insert, 'identity', id, num(BigInt(p.block)), subject, stringify({ recipient: p.recipient.toLowerCase(), block: p.block, index: id.split(':')[1] }));
                } catch { /* left without evidence, as before migration 014 */ }
            }
            this.put('evidence:seeded', { at: now }, now);
        });
    }
    get<T>(key: string): T | undefined {
        const row = this.store.db.get<{ value: string }>('SELECT value FROM p9_monitor_state WHERE key=?', key);
        return row ? JSON.parse(row.value) as T : undefined;
    }
    put(key: string, value: unknown, at: number) {
        this.store.db.run('INSERT INTO p9_monitor_state(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', key, stringify(value), at);
    }
    /** Unknown preserves an existing condition/alert; it can never imply recovery. */
    condition(key: string, active: boolean | null, delayMs: number, now: number, payload: Record<string, unknown> = {}, severity: Severity = 'warn') {
        if (active === null) return;
        if (!active) {
            this.store.db.run('DELETE FROM p9_monitor_conditions WHERE key=?', key);
            this.store.db.run("UPDATE alerts SET state='resolved' WHERE key=?", key);
            return;
        }
        this.store.db.run('INSERT INTO p9_monitor_conditions(key,since) VALUES(?,?) ON CONFLICT DO NOTHING', key, now);
        const since = this.store.db.get<{ since: number }>('SELECT since FROM p9_monitor_conditions WHERE key=?', key)!.since;
        if (now - since >= delayMs) raiseAlert(this.store, this.log, key, severity, { ...payload, since }, now);
    }
    /**
     * One chunk of `stream`: the blocks after its cursor (or from `origin`, the deployment floor unless the stream says
     * otherwise: run B12 item 1, a `v4-pools` stream starts at its `v4FromBlock`), never below `startFloor`, at most
     * `maxSpan` blocks, up to `to`. Returns false when there is nothing to read.
     */
    async scan(stream: string, address: Address, topics: (Hex | Hex[] | null)[], to: bigint,
        consume: (logs: MonitorLog[]) => Promise<() => void>, maxSpan = 1000n, startFloor?: bigint, now = Date.now(), origin = this.policy.deploymentBlock) {
        if (maxSpan < 1n || maxSpan > 10000n) throw Error('invalid monitor span');
        if (origin < 0n) throw Error('invalid monitor origin');
        const floor = startFloor ?? origin, group = monitorGroup(stream);
        let cursor = this.cursor(stream);
        if (cursor && to < BigInt(cursor.block)) throw Error('monitor head regressed');
        if (cursor && (await this.module.header(BigInt(cursor.block))).hash.toLowerCase() !== cursor.hash) {
            await this.recover(stream, cursor, now);
            cursor = this.cursor(stream);
        }
        const previous = cursor ? BigInt(cursor.block) + 1n : origin;
        const from = previous > floor ? previous : floor;
        if (from > to) {
            settleReorgAlert(this.store, 'monitor', group.name, now);
            return false;
        }
        const end = from + maxSpan - 1n < to ? from + maxSpan - 1n : to, header = await this.module.header(end);
        const logs = await this.module.planner.reader.rpc.request<MonitorLog[]>('eth_getLogs', [{ address, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${end.toString(16)}`, topics }]);
        if (!Array.isArray(logs)) throw Error('partial monitor logs');
        const seen = new Set<string>();
        for (const l of logs) {
            if (l.address.toLowerCase() !== address.toLowerCase() || l.removed || !l.blockNumber || BigInt(l.blockNumber) < from || BigInt(l.blockNumber) > end || !/^0x[0-9a-f]{64}$/i.test(l.transactionHash) || !/^0x[0-9a-f]+$/i.test(l.logIndex)) throw Error('noncanonical monitor log');
            const id = `${l.transactionHash}:${l.logIndex}`;
            if (seen.has(id)) throw Error('duplicate monitor log');
            seen.add(id);
        }
        logs.sort((a,b) => Number(BigInt(a.blockNumber!) - BigInt(b.blockNumber!)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
        const commit = await consume(logs);
        if ((await this.module.header(end)).hash.toLowerCase() !== header.hash.toLowerCase()) throw Error('monitor block changed');
        this.store.tx(db => {
            commit();
            db.run('INSERT INTO p9_monitor_cursors(stream,block,hash) VALUES(?,?,?) ON CONFLICT(stream) DO UPDATE SET block=excluded.block,hash=excluded.hash', stream, num(end), header.hash.toLowerCase());
            db.run('INSERT INTO p9_monitor_checkpoints(stream,block,hash) VALUES(?,?,?) ON CONFLICT(stream,block) DO UPDATE SET hash=excluded.hash', stream, num(end), header.hash.toLowerCase());
            db.run('DELETE FROM p9_monitor_checkpoints WHERE stream=? AND block NOT IN (SELECT block FROM p9_monitor_checkpoints WHERE stream=? ORDER BY block DESC LIMIT ?)', stream, stream, MONITOR_CHECKPOINTS);
        });
        settleReorgAlert(this.store, 'monitor', group.name, now);
        return true;
    }
    cursor(stream: string): Point | undefined {
        return this.store.db.get<Point>('SELECT block,hash FROM p9_monitor_cursors WHERE stream=?', stream);
    }
    /**
     * H22b: `stream`'s cursor hash left the canonical chain. Walk its checkpoints newest-first to the
     * newest one still canonical (none: back to the deployment floor), then in ONE transaction,
     * after admitReorgRecovery and only if the cursor is unchanged: rewind every stream of the
     * group there and roll back what was derived from the orphaned range (identity: claim
     * evidence, the claims' alerts are resolved and marked orphanedAt, a p9:identity-burst alert naming them is
     * recomputed from the surviving claims (AF-86, run B5), identity:<key> falls back to
     * the newest surviving claim, lastPoll; buys: evidence, the activity aggregate falls back to the
     * newest surviving buy, the cto:<token> snapshot is dropped). A refused (rate-limited) recovery
     * deletes nothing and raises the critical p9-reorg-loop alert.
     */
    async recover(stream: string, orphaned: Point, now = Date.now()) {
        const group = monitorGroup(stream), detail = { stream, from: { ...orphaned } };
        // Refused anyway: skip the header walk, just record the refusal.
        if (reorgRecoveryRefused(this.store, 'monitor', group.name, now))
            recoverWithLimit(this.store, () => this.store.tx(() => admitReorgRecovery(this.store, 'monitor', group.name, detail, now)));
        let to: Point | undefined;
        for (const point of this.store.db.all<Point>('SELECT block,hash FROM p9_monitor_checkpoints WHERE stream=? AND block<? ORDER BY block DESC', stream, orphaned.block))
            if ((await this.module.header(BigInt(point.block))).hash.toLowerCase() === point.hash) { to = point; break; }
        recoverWithLimit(this.store, () => this.store.tx(db => {
            const current = this.cursor(stream);
            if (!current || current.block !== orphaned.block || current.hash !== orphaned.hash) throw Error('monitor cursor changed during recovery');
            const orphanedEvidence = db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=? AND block>?', group.name, to?.block ?? -1)!.n;
            // Run B12 item 1: a v4-pools stream with no canonical checkpoint left rescans from its own origin (`v4FromBlock`).
            const origin = group.name.startsWith(`${V4_POOLS}:`) ? num(this.v4Origin(group.name.slice(V4_POOLS.length + 1) as Address)) : 'deployment floor';
            admitReorgRecovery(this.store, 'monitor', group.name, { ...detail, to: to ? { ...to } : null, rescanFrom: to ? to.block + 1 : origin, orphanedEvidence }, now);
            this.rollback(group, to, now);
        }));
    }
    private rollback(group: { name: string; streams: string[] }, to: Point | undefined, now: number) {
        const db = this.store.db, last = to?.block ?? -1;
        if (group.name === PROTOCOL_FEE_STREAM) {
            // C9: its alerts are one-off announcements (an orphaned one stays announced, a re-included one is announced
            // again). The only derived state is the kept updates on pools not known yet (R2-K-1): those of the orphaned
            // range go; the rescan keeps them again. Slot0 reads of newly known pools are state, not stream: kept.
            db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND block>?', FEE_UNKNOWN, last);
        } else if (group.name === 'identity') {
            const orphaned = new Set(db.all<{ key: string }>("SELECT key FROM p9_monitor_evidence WHERE grp='identity' AND block>?", last).map(e => e.key));
            // Run B8 item 5 (B5 #2): resolved_at is set with the state, as for the burst alert.
            for (const key of orphaned)
                db.run("UPDATE alerts SET state='resolved',resolved_at=coalesce(resolved_at,?),payload=json_set(payload,'$.orphanedAt',?) WHERE key=?", now, now, `p9:identity:${key}`);
            db.run("DELETE FROM p9_monitor_evidence WHERE grp='identity' AND block>?", last);
            /** A burst's claims after the rollback: the survivors, their identities, whether they are still a burst, the earliest. */
            const survivors = (claims: readonly string[]) => {
                const left = claims.filter(c => !orphaned.has(c));
                const rows = left.flatMap(c => db.all<{ subject: string; key: string; ts: number }>("SELECT subject,key,json_extract(value,'$.ts') ts FROM p9_monitor_evidence WHERE grp='identity' AND key=?", c));
                return { left, gone: claims.filter(c => orphaned.has(c)), identities: new Set(rows.map(r => r.subject)).size,
                    burst: rows.some(r => identityBurst(rows, r.ts) !== null), firstTs: rows.length ? Math.min(...rows.map(r => r.ts)) : undefined };
            };
            // AF-86 (run B5): a burst alert naming an orphaned claim is recomputed from the claims that survive. Still a
            // burst: its claims and identities are those survivors'. No longer one: resolved and marked orphanedAt, as
            // the claims' alerts are. Either way the orphaned claims move to orphanedClaims; a rescan raises it again.
            // Run B8 item 5 (B5 #1): a burst that holds takes its earliest survivor's time as firstTs. Run B9 item 2 (AF-162):
            // its key too (`p9:identity-burst:<firstTs>`), unless another alert already holds that key; the claims'
            // alerts follow the rename (payload.burst.alert).
            const renamed = new Map<string, string>();
            for (const alert of db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'p9:identity-burst:%'")) {
                const payload = JSON.parse(alert.payload) as { claims?: string[]; orphanedClaims?: string[]; firstTs?: number };
                const claims = payload.claims ?? [];
                if (!claims.some(c => orphaned.has(c))) continue;
                const r = survivors(claims);
                const next = { ...payload, claims: r.left, identities: r.identities, orphanedClaims: [...(payload.orphanedClaims ?? []), ...r.gone],
                    ...(r.burst ? { firstTs: r.firstTs } : { orphanedAt: now }) };
                if (r.burst) {
                    const key = `p9:identity-burst:${r.firstTs}`;
                    const rekey = key !== alert.key && !db.get('SELECT 1 FROM alerts WHERE key=?', key);
                    db.run('UPDATE alerts SET key=?,payload=? WHERE key=?', rekey ? key : alert.key, alertPayloadJson(next), alert.key);
                    if (rekey) renamed.set(alert.key, key);
                } else db.run("UPDATE alerts SET state='resolved',resolved_at=coalesce(resolved_at,?),payload=? WHERE key=?", now, alertPayloadJson(next), alert.key);
            }
            // Run B8 item 5 (B5 #1): a surviving claim's own alert carries its burst too (payload.burst); it is recomputed
            // the same way, and marked burst.orphanedAt when the survivors are no longer a burst. The claim's alert stays.
            // Run B9 item 2 (AF-162): its burst and severity are recomputed from the fresh claims that still stand around
            // it, as when it was raised (its recorded burst can predate claims the backfill added since): critical while it
            // is in a burst, otherwise the claim's own severity (warn or info, as raised without a burst).
            for (const alert of db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'p9:identity:0x%' AND json_extract(payload,'$.burst') IS NOT NULL")) {
                const claim = alert.key.slice('p9:identity:'.length);
                if (orphaned.has(claim)) continue;
                const payload = JSON.parse(alert.payload) as { burst: { claims?: string[]; orphanedClaims?: string[]; firstTs?: number; identities?: number; alert?: string };
                    freshRecipient?: boolean; recipientChanged?: boolean; large?: boolean | null };
                const claims = payload.burst.claims ?? [];
                const alertKey = payload.burst.alert !== undefined ? renamed.get(payload.burst.alert) : undefined;
                if (!claims.some(c => orphaned.has(c))) {
                    if (alertKey) db.run('UPDATE alerts SET payload=? WHERE key=?', alertPayloadJson({ ...payload, burst: { ...payload.burst, alert: alertKey } }), alert.key);
                    continue;
                }
                const r = survivors(claims), ts = db.get<{ ts: number | null }>("SELECT json_extract(value,'$.ts') ts FROM p9_monitor_evidence WHERE grp='identity' AND key=?", claim)?.ts;
                const held = typeof ts === 'number' ? identityBurst(db.all<{ subject: string; key: string; ts: number }>(
                    "SELECT subject,key,json_extract(value,'$.ts') ts FROM p9_monitor_evidence WHERE grp='identity' AND json_extract(value,'$.fresh')=1 AND json_extract(value,'$.ts') BETWEEN ? AND ?",
                    ts - IDENTITY_BURST_WINDOW_S, ts + IDENTITY_BURST_WINDOW_S), ts) : null;
                const orphanedClaims = [...(payload.burst.orphanedClaims ?? []), ...r.gone];
                const burst = held
                    ? { ...payload.burst, claims: held.claims, identities: held.identities, firstTs: held.firstTs, orphanedClaims, ...(alertKey ? { alert: alertKey } : {}) }
                    : { ...payload.burst, claims: r.left, identities: r.identities, orphanedClaims, ...(alertKey ? { alert: alertKey } : {}), orphanedAt: now };
                db.run('UPDATE alerts SET severity=?,payload=? WHERE key=?', held ? 'critical' : claimSeverity(payload), alertPayloadJson({ ...payload, burst }), alert.key);
            }
            for (const state of db.all<{ key: string; value: string }>("SELECT key,value FROM p9_monitor_state WHERE key LIKE 'identity:0x%'")) {
                if (BigInt((JSON.parse(state.value) as IdentityEvidence).block) <= BigInt(last)) continue;
                const left = db.all<{ value: string }>("SELECT value FROM p9_monitor_evidence WHERE grp='identity' AND subject=?", state.key.slice('identity:'.length)).map(r => JSON.parse(r.value) as IdentityEvidence);
                const newest = left.reduce<IdentityEvidence | undefined>((best, x) => !best || newerClaim(x, best) ? x : best, undefined);
                if (newest) this.put(state.key, { recipient: newest.recipient, block: newest.block, index: newest.index }, now);
                else db.run('DELETE FROM p9_monitor_state WHERE key=?', state.key);
            }
            const poll = this.get<{ block: string }>('identity:lastPoll');
            if (poll && BigInt(poll.block) > BigInt(last)) {
                if (to) this.put('identity:lastPoll', { block: String(last) }, now);
                else db.run("DELETE FROM p9_monitor_state WHERE key='identity:lastPoll'");
            }
        } else if (group.name === QUOTES_STREAM) {
            // Run B11 item 2: the admitted-quote set is derived only from the stream; the rescan records the survivors again.
            db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND block>?', QUOTES_STREAM, last);
        } else if (group.name.startsWith(`${V4_POOLS}:`)) {
            db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND subject=? AND block>?', V4_POOLS, group.name.slice(V4_POOLS.length + 1), last);
        } else {
            const token = group.name.slice('buys:'.length).toLowerCase();
            const gone = new Map<string, { actor: string; kind: string; at: number }>();
            for (const e of db.all<{ subject: string; value: string }>('SELECT subject,value FROM p9_monitor_evidence WHERE grp=? AND block>?', group.name, last)) {
                const v = JSON.parse(e.value) as { kind: string; at: number }, id = `${e.subject}:${v.kind}`;
                if ((gone.get(id)?.at ?? -1) < v.at) gone.set(id, { actor: e.subject, kind: v.kind, at: v.at });
            }
            db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND block>?', group.name, last);
            for (const g of gone.values()) {
                const row = db.get<{ at: number }>('SELECT at FROM p9_monitor_activity WHERE token=? AND actor=? AND kind=?', token, g.actor, g.kind);
                if (!row || row.at > g.at) continue; // the aggregate came from a surviving buy
                const kept = db.get<{ at: number | null }>("SELECT max(json_extract(value,'$.at')) at FROM p9_monitor_evidence WHERE grp=? AND subject=? AND json_extract(value,'$.kind')=?", group.name, g.actor, g.kind)!.at;
                if (kept === null) db.run('DELETE FROM p9_monitor_activity WHERE token=? AND actor=? AND kind=?', token, g.actor, g.kind);
                else db.run('UPDATE p9_monitor_activity SET at=? WHERE token=? AND actor=? AND kind=?', kept, token, g.actor, g.kind);
            }
            db.run('DELETE FROM p9_monitor_state WHERE key=?', `cto:${token}`);
        }
        for (const s of group.streams) {
            if (to) {
                db.run('UPDATE p9_monitor_cursors SET block=?,hash=? WHERE stream=? AND block>?', to.block, to.hash, s, to.block);
                db.run('DELETE FROM p9_monitor_checkpoints WHERE stream=? AND block>?', s, to.block);
            } else {
                db.run('DELETE FROM p9_monitor_cursors WHERE stream=?', s);
                db.run('DELETE FROM p9_monitor_checkpoints WHERE stream=?', s);
            }
        }
    }
    async identity(to: bigint, now = Date.now()) {
        const claimed = event('IdentityClaims', 'Claimed');
        const consume = async (logs: MonitorLog[]) => {
            const decoded = logs.map(l => ({ log: l, args: decodeEventLog({ abi: [claimed], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args as unknown as {
                provider: Hex; subject: bigint; recipient: Address; token: Address; quote: Address; amount: bigint;
            } }));
            // AF-34: block times for the one-hour burst window (block time, so a history backfill is judged as it happened).
            const times = new Map<string, number>();
            for (const b of new Set(logs.map(l => l.blockNumber!))) times.set(b, num(BigInt((await this.module.header(BigInt(b))).timestamp)));
            return () => {
                for (const { log, args } of decoded) {
                    const id = `${log.transactionHash}:${log.logIndex}`, alertKey = `p9:identity:${id}`;
                    // Evidence, not the alert row, marks a claim seen: an orphaned claim's alert
                    // survives its rollback, and the claim re-included must be announced again.
                    if (this.store.db.get("SELECT 1 FROM p9_monitor_evidence WHERE grp='identity' AND key=?", id)) continue;
                    const key = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [args.provider, args.subject]));
                    const recipient = args.recipient.toLowerCase(), ts = times.get(log.blockNumber!)!;
                    // AF-34 (d): fresh = no claim the keeper has seen (any identity) paid this recipient before.
                    const fresh = !this.store.db.get("SELECT 1 FROM p9_monitor_evidence WHERE grp='identity' AND json_extract(value,'$.recipient')=?", recipient);
                    const evidence: IdentityEvidence = { recipient, block: log.blockNumber!, index: log.logIndex, ts, fresh };
                    const record = () => this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,subject=excluded.subject,value=excluded.value',
                        'identity', id, num(BigInt(log.blockNumber!)), key, stringify(evidence));
                    // A claim announced before migration 014 has an alert but no evidence: record it, do not re-announce.
                    if (this.store.db.get("SELECT 1 FROM alerts WHERE key=? AND json_extract(payload,'$.orphanedAt') IS NULL", alertKey)) {
                        record();
                        const prior = this.get<IdentityEvidence>(`identity:${key}`);
                        if (!prior || newerClaim(evidence, prior)) this.put(`identity:${key}`, { recipient: evidence.recipient, block: evidence.block, index: evidence.index }, now);
                        continue;
                    }
                    const old = this.get<{ recipient: string; block: string; index: string }>(`identity:${key}`), threshold = this.policy.identityLargeRaw[args.quote.toLowerCase()];
                    const newer = old === undefined || BigInt(log.blockNumber!) > BigInt(old.block) || BigInt(log.blockNumber!) === BigInt(old.block) && BigInt(log.logIndex) > BigInt(old.index);
                    const unusual = newer && old !== undefined && old.recipient !== args.recipient.toLowerCase();
                    const large = threshold === undefined ? null : args.amount >= threshold;
                    record();
                    // AF-34 (d): several identities claiming to fresh recipients within an hour (block time) is critical.
                    // AF-86: the window looks both ways (the backfill can record a claim after a later one).
                    const burst = fresh ? identityBurst(this.store.db.all<{ subject: string; key: string; ts: number }>(
                        "SELECT subject,key,json_extract(value,'$.ts') ts FROM p9_monitor_evidence WHERE grp='identity' AND json_extract(value,'$.fresh')=1 AND json_extract(value,'$.ts') BETWEEN ? AND ?",
                        ts - IDENTITY_BURST_WINDOW_S, ts + IDENTITY_BURST_WINDOW_S), ts) : null;
                    const burstKey = burst ? this.burstAlert(burst, now) : null;
                    // Every claim is promptly visible (through the webhook, AF-34 (b)); unknown pricing never suppresses the monitor.
                    raiseAlert(this.store, this.log, alertKey, burst ? 'critical' : claimSeverity({ freshRecipient: fresh, recipientChanged: unusual, large }),
                        { ...args, amount: args.amount.toString(), subject: args.subject.toString(), large, recipientChanged: unusual, freshRecipient: fresh, block: log.blockNumber,
                          ...(burst ? { burst: { identities: burst.identities, claims: burst.claims, firstTs: burst.firstTs, windowSeconds: IDENTITY_BURST_WINDOW_S, alert: burstKey,
                              note: IDENTITY_BURST_NOTE } } : {}) }, now);
                    if (newer) this.put(`identity:${key}`, { recipient: evidence.recipient, block: evidence.block, index: evidence.index }, now);
                }
                this.put('identity:lastPoll', { block: to.toString() }, now);
            };
        };
        // Prioritize current claims while the independent historical cursor catches up.
        const floor = to >= this.policy.identityHeadLookbackBlocks ? to - this.policy.identityHeadLookbackBlocks + 1n : 0n;
        await this.scan('identity:head', this.policy.identityClaims, [toEventSelector(claimed)], to, consume, this.policy.identityHeadLookbackBlocks, floor > this.policy.deploymentBlock ? floor : this.policy.deploymentBlock, now);
        return this.scan('identity:history', this.policy.identityClaims, [toEventSelector(claimed)], to, consume, 1000n, this.policy.deploymentBlock, now);
    }
    /**
     * AF-86 (AF-34 (d)): one critical `p9:identity-burst:<firstTs>` per burst, beside the per-claim alerts. A burst whose
     * claims overlap an earlier burst alert's is the same burst (the window slid, or a claim joined it): that alert is
     * raised again with the claims merged, not a second one. An event: announced, then resolved at delivery; a claim
     * joining the burst announces it again (coalesced at the dedup window).
     */
    burstAlert(burst: { firstTs: number; identities: number; claims: string[] }, now: number): string {
        const prior = this.store.db.all<{ key: string; payload: string }>("SELECT key,payload FROM alerts WHERE key LIKE 'p9:identity-burst:%' ORDER BY first_at")
            .map(r => ({ key: r.key, claims: (JSON.parse(r.payload) as { claims?: string[] }).claims ?? [] }))
            .find(r => r.claims.some(c => burst.claims.includes(c)));
        const claims = [...new Set([...(prior?.claims ?? []), ...burst.claims])];
        const key = prior?.key ?? `p9:identity-burst:${burst.firstTs}`;
        if (prior && burst.claims.every(c => prior.claims.includes(c))) return key;
        const subjects = new Set(claims.flatMap(c => this.store.db.get<{ subject: string }>("SELECT subject FROM p9_monitor_evidence WHERE grp='identity' AND key=?", c)?.subject ?? []));
        raiseAlert(this.store, this.log, key, 'critical', { identities: Math.max(subjects.size, burst.identities), claims, firstTs: Number(key.slice('p9:identity-burst:'.length)),
            windowSeconds: IDENTITY_BURST_WINDOW_S, note: IDENTITY_BURST_NOTE }, now, { event: true });
        return key;
    }
    /** `evidence` records the block behind the aggregate so an H22b rollback can undo it. */
    activity(token: Address, actor: Address, kind: string, seconds: number, evidence?: { grp: string; key: string; block: bigint }) {
        this.store.db.run('INSERT INTO p9_monitor_activity(token,actor,kind,at) VALUES(?,?,?,?) ON CONFLICT(token,actor,kind) DO UPDATE SET at=max(at,excluded.at)', token.toLowerCase(), actor.toLowerCase(), kind, seconds);
        if (evidence) this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,subject=excluded.subject,value=excluded.value',
            evidence.grp, evidence.key, num(evidence.block), actor.toLowerCase(), stringify({ kind, at: seconds }));
    }
    /** Swap and Transfer must share a receipt and the swap must be the canonical launch pool. */
    async buys(l: Launch, to: bigint) {
        const transfer = event('Token', 'Transfer'), p = this.module.planner;
        const manager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'poolManager', [], to);
        return this.scan(`buys:${l.token}`, l.token, [toEventSelector(transfer)], to, async logs => {
            const updates: { actor: Address; at: number; kind: 'buy' | 'uncertain-buy'; hash: string; block: bigint }[] = [];
            const txs = new Map<string, MonitorLog[]>();
            for (const log of logs) txs.set(log.transactionHash, [...txs.get(log.transactionHash) ?? [], log]);
            for (const [hash, txLogs] of txs) {
                const receipt = await p.reader.rpc.request<{ transactionHash: string; status: string; blockNumber: Hex; logs: Log[] } | null>('eth_getTransactionReceipt', [hash]);
                if (!receipt || receipt.transactionHash.toLowerCase() !== hash.toLowerCase() || receipt.status !== '0x1' || receipt.blockNumber !== txLogs[0]!.blockNumber) throw Error('buy receipt unavailable/mismatch');
                const swaps = receipt.logs.flatMap(log => {
                    if (log.address.toLowerCase() !== manager.toLowerCase()) return [];
                    try { return [decodeEventLog({ abi: [SWAP], topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true }).args]; }
                    catch { return []; }
                });
                const canonical = swaps.filter(a => a.id.toLowerCase() === l.poolId.toLowerCase() && (l.tokenIsToken0 ? a.amount0 > 0n : a.amount1 > 0n));
                if (!canonical.length) continue;
                const transfers = receipt.logs.flatMap(log => {
                    if (log.address.toLowerCase() !== l.token.toLowerCase()) return [];
                    try { return [decodeEventLog({ abi: [transfer], topics: log.topics as [Hex, ...Hex[]], data: log.data, strict: true }).args as unknown as { from: Address; to: Address; value: bigint }]; }
                    catch { return []; }
                });
                const output = canonical.reduce((n,a) => n + (l.tokenIsToken0 ? a.amount0 : a.amount1), 0n);
                const direct = transfers.filter(a => a.from.toLowerCase() === manager.toLowerCase());
                // A positive Swap elsewhere in a multicall cannot attribute an
                // arbitrary push to a payee. Only unambiguous direct manager
                // output with matching aggregate amount proves a payee buy.
                const attributable = swaps.length === canonical.length && direct.reduce((n,a) => n + a.value, 0n) === output;
                const block = BigInt(receipt.blockNumber), timestamp = num(BigInt((await this.module.header(block)).timestamp));
                const payees = await p.reader.call<Address[]>('CreatorRegistry', p.addresses.creatorRegistry, 'payeesOf', [l.token], block);
                for (const a of transfers) {
                    if (a.value > 0n && payees.some(payee => payee.toLowerCase() === a.to.toLowerCase()))
                        updates.push({ actor: a.to, at: timestamp, kind: attributable && a.from.toLowerCase() === manager.toLowerCase() ? 'buy' : 'uncertain-buy', hash, block });
                }
            }
            return () => { for (const u of updates) this.activity(l.token, u.actor, u.kind, u.at, { grp: `buys:${l.token}`, key: `${u.hash.toLowerCase()}:${u.kind}:${u.actor.toLowerCase()}`, block: u.block }); };
        });
    }
    caughtUp(stream: string, block: bigint) {
        const cursor = this.store.db.get<{ block: number }>('SELECT block FROM p9_monitor_cursors WHERE stream=?', stream);
        return cursor !== undefined && BigInt(cursor.block) >= block;
    }
    async cto(l: Launch, block: bigint) {
        const p = this.module.planner, at = num(BigInt((await this.module.header(block)).timestamp));
        // `creator` is the creator of record (J11 / AF-121: ownership and takeover), never the launcher.
        const [payees, creator, identityKey, active, contested, ids] = await Promise.all([
            p.reader.call<Address[]>('CreatorRegistry', p.addresses.creatorRegistry, 'payeesOf', [l.token], block),
            p.reader.call<Address>('CreatorRegistry', p.addresses.creatorRegistry, 'creatorOfRecord', [l.token], block),
            p.reader.call<Hex>('CreatorRegistry', p.addresses.creatorRegistry, 'identityKeyOf', [l.token], block),
            p.reader.call<bigint>('CreatorRegistry', p.addresses.creatorRegistry, 'lastActive', [l.token], block),
            p.reader.call<boolean>('TakeoverDesk', p.addresses.desk, 'isContested', [l.token], block),
            p.reader.call<bigint[]>('TakeoverDesk', p.addresses.desk, 'pendingOf', [l.token], block),
        ]);
        // lastActive is the canonical source for PayeeActive/self/creator/identity claims;
        // third-party keeper pushes do not advance it. Buy evidence is separately filtered.
        const buys = this.store.db.all<{ actor: string; at: number }>('SELECT actor,at FROM p9_monitor_activity WHERE token=? AND kind=?', l.token.toLowerCase(), 'buy');
        const uncertain = this.store.db.all<{ actor: string; at: number }>('SELECT actor,at FROM p9_monitor_activity WHERE token=? AND kind=?', l.token.toLowerCase(), 'uncertain-buy');
        const lastUncertainBuy = Math.max(0, ...uncertain.filter(b => payees.some(a => a.toLowerCase() === b.actor)).map(b => b.at));
        const latest = Math.max(num(active), ...buys.filter(b => payees.some(a => a.toLowerCase() === b.actor)).map(b => b.at));
        const applications = [];
        for (const id of ids) {
            const app = await p.reader.call<{ token: Address; appliedAt: bigint; status: number; snap: { minAge: bigint; lapse: bigint; inactivityWindow: bigint } }>('TakeoverDesk', p.addresses.desk, 'applicationOf', [id], block);
            if (app.token.toLowerCase() !== l.token.toLowerCase()) throw Error('CTO application token mismatch');
            applications.push({ id, ...app, noticeUntil: app.appliedAt + app.snap.minAge,
                lapseAt: app.appliedAt + app.snap.lapse, noticeElapsed: BigInt(at) >= app.appliedAt + app.snap.minAge,
                lapsed: BigInt(at) >= app.appliedAt + app.snap.lapse });
        }
        if (latest > at || lastUncertainBuy > at) throw Error('activity timestamp exceeds observation block');
        const buyHistoryComplete = this.caughtUp(`buys:${l.token}`, block);
        const snapshot = { block, payees, creator, identityKey, lastActive: active, lastEffectiveActivity: latest, lastUncertainBuy, buyHistoryComplete, contested, applications };
        this.put(`cto:${l.token.toLowerCase()}`, snapshot, at * 1000);
        // Recent activity proves "active" on its own only when it is the on-chain lastActive or the
        // buy history it came from is complete; otherwise the condition is unknown (kept as is).
        this.condition(`p9:cto-inactive:${l.token.toLowerCase()}`, at - latest < 3 * 86400 ? (buyHistoryComplete || latest === num(active) ? false : null) : buyHistoryComplete && (lastUncertainBuy === 0 || at - lastUncertainBuy >= 3 * 86400) ? true : null, 0, at * 1000, { token: l.token, lastActive: latest, contested });
        return snapshot;
    }
    async solvency(l: Launch, block: bigint, now = Date.now()) {
        const p = this.module.planner, prior = this.get<{ at: number }>(`solvency:${l.token}`);
        if (prior && now - prior.at < 86400000) return;
        const names = ['owedTreasury', 'creatorAccrued', 'creatorDrawn', 'poolForfeitOwed', 'dividendSurplusOwed', 'claims6909'] as const;
        const v = await Promise.all(names.map(name => p.reader.call<bigint>('Escrow', l.escrow, name, [], block)));
        const budgets = await Promise.all([1, 3].map(lane => p.reader.call<bigint>('Escrow', l.escrow, 'laneBudget', [lane], block)));
        const raw = await p.reader.call<bigint>('Token', l.token, 'rawLiability', [], block);
        const erc20 = await p.external<bigint>(l.quote, 'function balanceOf(address) view returns (uint256)', 'balanceOf', [l.escrow], block);
        if (v[1]! < v[2]!) throw Error('creator drawn exceeds accrued');
        const owed = v[0]! + v[1]! - v[2]! + v[3]! + v[4]! + raw + budgets.reduce((a, b) => a + b, 0n), held = erc20 + v[5]!;
        this.condition(`p9:insolvent:${l.token}`, held < owed, 0, now, { token: l.token, held: held.toString(), owed: owed.toString(), block: block.toString() });
        this.put(`solvency:${l.token}`, { at: now, block, held, owed }, now);
        return { held, owed };
    }
    async lanes(l: Launch, block: bigint, now = Date.now()) {
        const p = this.module.planner, state = await p.reader.state(p.addresses.executor, l, block), levels = state.bucketLevelsNow!;
        const manager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'poolManager', [], block);
        const positionManager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'positionManager', [], block);
        const slot = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [l.poolId, 6n]));
        const word = await p.external<Hex>(manager, 'function extsload(bytes32) view returns (bytes32)', 'extsload', [slot], block);
        const sqrt = BigInt(word) & ((1n << 160n) - 1n);
        if (sqrt === 0n) throw Error('uninitialized launch pool');
        const up = l.tokenIsToken0 ? sqrt : (1n << 192n) / sqrt;
        const eff = await p.reader.call<number>('TaxHook', l.hook, 'effectiveRefTick', [], block);
        const effUp = l.tokenIsToken0 ? sqrtAtTick(eff) : (1n << 192n) / sqrtAtTick(Math.min(eff + 1, 887272));
        const anchor = BigInt(state.launchState![1]) === block ? BigInt(state.launchState![0]) : (up < effUp ? up : effUp);
        const reference = anchor < up ? anchor : up;
        const liquidity = await p.external<bigint>(positionManager, 'function getPositionLiquidity(uint256) view returns (uint128)', 'getPositionLiquidity', [l.positionId], block);
        const depth = liquidity * reference / (1n << 96n);
        // Group caps can both be zero below minCrankRaw and each share rounds
        // down. The backlog threshold is the full immutable theta/2 CAP.
        let cap = state.bucketState![3];
        if (cap === 0n) {
            const [buyTax, sellTax] = await p.reader.call<readonly [number, number]>('TaxHook', l.hook, 'totalFeeBps', [], block);
            const theta = await p.reader.call<bigint>('LaneExecutor', p.addresses.executor, 'theta', [buyTax, sellTax], block);
            cap = theta * 1000000n / 2n;
        }
        const threshold = bucketQuote(depth, cap);
        const buy = state.budgets.burn!; // lane removal: BUY = burn only
        this.condition(`p9:buy-backlog:${l.token}`, buy > threshold, 0, now, { budgetRaw: buy.toString(), capEquivalentRaw: threshold.toString() });
        for (const group of [0, 1]) this.condition(`p9:bucket-empty:${l.token}:${group}`, levels[group] === 0n && levels[group + 2]! > 0n, 1800000, now);
        // There is deliberately no ROOM-skip alarm: same-block LIQUIDITY ROOM is normal.
        this.put(`lanes:${l.token}`, { block, buy, liquidity: state.budgets.liquidity, levels, depth, threshold }, now);
    }
    /**
     * C9 (M, 2026-10-12: disclose + monitor; DISCLOSURES D-1). Arc's Uniswap v4 PoolManager has had a protocol-fee
     * controller since block 24,430,314 that can set up to 0.1% per direction on any pool. The PoolManager is the one
     * the lane executor uses; Portal 8 shares it. Reorg-checked like every monitor stream (scan/recover).
     * - Every `ProtocolFeeUpdated` for a pool the keeper knows (a recorded or quarantined Portal 9 launch, or a Portal 8
     *   launch in the P8 store) raises a CRITICAL one-off alert `v4-protocol-fee:<poolId>`, including an update to 0.
     * - R2-K-1: an update on a pool not known yet is kept (`v4-fee-unknown`) and announced once discovery records the
     *   pool; and every pool, when it first becomes known, has its current protocol fee read from slot0 (extsload, the
     *   contracts' own source of truth) and announced if non-zero. Discovery order can no longer lose a fee.
     * - R2-K-2: every `ProtocolFeeControllerUpdated` raises the CRITICAL `v4-protocol-fee-controller` (D-1).
     * - R2-K-3: the watched pool sets and their counts are written to `c9:watch` (/status `c9`); a Portal 8 pool set
     *   with no source is the critical `c9:p8-unwatched`, an incomplete Portal 8 census for 1 h the warn
     *   `c9:p8-census-incomplete`.
     */
    async protocolFees(to: bigint, now = Date.now()) {
        const p = this.module.planner;
        const manager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'poolManager', [], to);
        const feeTopic = toEventSelector(PROTOCOL_FEE_UPDATED), controllerTopic = toEventSelector(PROTOCOL_FEE_CONTROLLER_UPDATED);
        const scanned = await this.scan(PROTOCOL_FEE_STREAM, manager, [[feeTopic, controllerTopic]], to, async logs => {
            const known = knownPools(this.store);
            const controllers: { l: MonitorLog; controller: string }[] = [], hits: { l: MonitorLog; id: string; protocolFee: number; pool: { portal: 'p9' | 'p8'; token: string } }[] = [];
            const unknown: { l: MonitorLog; id: string; protocolFee: number }[] = [];
            for (const l of logs) {
                const d = decodeEventLog({ abi: [PROTOCOL_FEE_UPDATED, PROTOCOL_FEE_CONTROLLER_UPDATED], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true });
                if (d.eventName === 'ProtocolFeeControllerUpdated') { controllers.push({ l, controller: d.args.protocolFeeController.toLowerCase() }); continue; }
                const id = d.args.id.toLowerCase(), pool = known.get(id);
                if (pool) hits.push({ l, id, protocolFee: d.args.protocolFee, pool });
                else unknown.push({ l, id, protocolFee: d.args.protocolFee });
            }
            return () => {
                for (const { l, controller } of controllers)
                    raiseAlert(this.store, this.log, 'v4-protocol-fee-controller', 'critical', { poolManager: manager.toLowerCase(), protocolFeeController: controller,
                        block: BigInt(l.blockNumber!).toString(), tx: l.transactionHash,
                        note: 'the Uniswap v4 protocol-fee controller of the PoolManager changed: it can set up to 0.1% per direction on every pool, Argus pools included (DISCLOSURES D-1)' }, now, { event: true });
                for (const { l, id, protocolFee, pool } of hits)
                    this.announceFee(id, pool, manager, protocolFee, { block: BigInt(l.blockNumber!).toString(), tx: l.transactionHash, source: 'event' }, now);
                for (const { l, id, protocolFee } of unknown)
                    this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO NOTHING',
                        FEE_UNKNOWN, `${l.transactionHash.toLowerCase()}:${l.logIndex}`, num(BigInt(l.blockNumber!)), id, stringify({ protocolFee, block: BigInt(l.blockNumber!).toString(), tx: l.transactionHash }));
            };
        }, 1000n, this.policy.deploymentBlock, now);
        await this.feeCatchUp(manager, to, now);
        return scanned;
    }
    private announceFee(id: string, pool: { portal: 'p9' | 'p8'; token: string }, manager: Address, protocolFee: number, at: Record<string, unknown>, now: number) {
        raiseAlert(this.store, this.log, `v4-protocol-fee:${id}`, 'critical', { poolId: id, portal: pool.portal, token: pool.token, poolManager: manager.toLowerCase(),
            protocolFee, ...splitProtocolFee(protocolFee), ...at }, now, { event: true });
    }
    /** R2-K-1 / R2-K-3: announce kept updates whose pool is now known; read the fee of pools not read yet; state coverage. */
    private async feeCatchUp(manager: Address, to: bigint, now: number) {
        const known = knownPools(this.store);
        const kept = this.store.db.all<{ key: string; subject: string; value: string }>('SELECT key,subject,value FROM p9_monitor_evidence WHERE grp=? ORDER BY block,key', FEE_UNKNOWN);
        this.store.tx(db => {
            for (const k of kept) {
                const pool = known.get(k.subject);
                if (!pool) continue;
                const v = JSON.parse(k.value) as { protocolFee: number; block: string; tx: string };
                this.announceFee(k.subject, pool, manager, v.protocolFee, { block: v.block, tx: v.tx, source: 'event before the pool was recorded' }, now);
                db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND key=?', FEE_UNKNOWN, k.key);
            }
        });
        this.pruneUnknown(to, now);
        const checked = new Set(this.store.db.all<{ key: string }>('SELECT key FROM p9_monitor_evidence WHERE grp=?', FEE_CHECKED).map(r => r.key));
        const unread = [...known].filter(([id]) => !checked.has(id)).slice(0, FEE_READS_PER_PASS);
        for (let i = 0; i < unread.length; i += 100) {
            const chunk = unread.slice(i, i + 100);
            const words = await this.module.planner.external<readonly Hex[]>(manager, 'function extsload(bytes32[] slots) view returns (bytes32[])', 'extsload', [chunk.map(([id]) => slot0Slot(id as Hex))], to);
            if (words.length !== chunk.length) throw Error('partial slot0 read');
            this.store.tx(db => chunk.forEach(([id, pool], j) => {
                const protocolFee = protocolFeeOfSlot0(words[j]!);
                if (protocolFee !== 0) this.announceFee(id, pool, manager, protocolFee, { block: to.toString(), source: 'slot0 read when the pool became known' }, now);
                db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,value=excluded.value',
                    FEE_CHECKED, id, num(to), id, stringify({ protocolFee }));
            }));
        }
        this.c9Coverage(known, to, now);
    }
    /** RA-K-3: prune kept updates on unknown pools by age (once no source is catching up) and to a hard cap; counted. */
    pruneUnknown(to: bigint, now = Date.now()) {
        const p8 = getRuntime<C9P8Source>(this.store, 'c9:p8-source');
        const census = getRuntime<{ complete: boolean }>(this.store, 'p8:registry');
        const settled = p8?.source === 'none' || census?.complete === true;
        const pruned = getRuntime<{ age: number; cap: number }>(this.store, 'c9:fee-unknown-pruned') ?? { age: 0, cap: 0 };
        let age = 0, cap = 0;
        this.store.tx(db => {
            if (settled && to > FEE_UNKNOWN_MAX_AGE_BLOCKS)
                age = db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND block<?', FEE_UNKNOWN, num(to - FEE_UNKNOWN_MAX_AGE_BLOCKS)).changes;
            cap = db.run('DELETE FROM p9_monitor_evidence WHERE grp=? AND key IN (SELECT key FROM p9_monitor_evidence WHERE grp=? ORDER BY block DESC, key DESC LIMIT -1 OFFSET ?)',
                FEE_UNKNOWN, FEE_UNKNOWN, FEE_UNKNOWN_CAP).changes;
        });
        if (age + cap > 0) {
            setRuntime(this.store, 'c9:fee-unknown-pruned', { age: pruned.age + age, cap: pruned.cap + cap }, now);
            this.log.info('c9: kept updates on unknown pools pruned', { age, cap, block: to.toString() });
        }
    }
    /** R2-K-3: which pool sets are watched, and how many pools; a missing Portal 8 source is never silent. */
    c9Coverage(known = knownPools(this.store), block: bigint | null = null, now = Date.now()) {
        const p8 = getRuntime<C9P8Source>(this.store, 'c9:p8-source') ?? { source: 'none', mode: null, portal: null, reason: 'not stated by the crank' };
        const census = getRuntime<{ seen: number; expected: string; complete: boolean; scanned?: boolean }>(this.store, 'p8:registry') ?? null;
        const pools = { p9: 0, p8: 0 };
        for (const v of known.values()) pools[v.portal]++;
        const checked = this.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_CHECKED)!.n;
        const pending = this.store.db.get<{ n: number }>('SELECT count(*) n FROM p9_monitor_evidence WHERE grp=?', FEE_UNKNOWN)!.n;
        const watch = { at: now, block: block === null ? null : block.toString(), watching: true,
            p9: { set: 'recorded and quarantined Portal 9 launches', pools: pools.p9 },
            p8: { ...p8, pools: pools.p8, census: census ? { seen: census.seen, expected: census.expected, complete: census.complete } : null },
            feeRead: { pools: checked, pending: Math.max(0, known.size - checked) }, updatesOnUnknownPools: pending,
            unknownPoolUpdatesPruned: { ...(getRuntime<{ age: number; cap: number }>(this.store, 'c9:fee-unknown-pruned') ?? { age: 0, cap: 0 }),
                maxAgeBlocks: Number(FEE_UNKNOWN_MAX_AGE_BLOCKS), maxKept: FEE_UNKNOWN_CAP },
            controllerAlert: true };
        setRuntime(this.store, 'c9:watch', watch, now);
        // RA-K-5: params that parse but find no Portal 8 contract, or no launch once the census has scanned to the head
        // (a wrong portal, a fromBlock past every launch), leave D-1's Portal 8 claim as unwatched as no source at all.
        const noCode = getRuntime<{ portal: string; block: number }>(this.store, 'p8:portal-no-code');
        const unwatched = p8.source === 'none' ? p8.reason ?? 'no Portal 8 source'
            : noCode ? `p8.yaml params.portal ${noCode.portal} has no code at block ${noCode.block}: not a Portal 8 contract`
            : census && census.seen === 0 && (census.complete || census.scanned === true) ? `the Portal 8 census scanned to the head and found no launch (launchCount ${census.expected}): check p8.yaml params.portal and params.fromBlock`
            : null;
        if (unwatched !== null) raiseAlert(this.store, this.log, 'c9:p8-unwatched', 'critical', { reason: unwatched, source: p8.source, portal: p8.portal,
            note: 'DISCLOSURES D-1 says Argus monitors protocol fees on Portal 8 pools: give the keeper a p8.yaml with the right params.portal and params.fromBlock (any mode, OFF included) so it can discover them' }, now);
        else resolveAlert(this.store, 'c9:p8-unwatched', now);
        this.condition('c9:p8-census-incomplete', unwatched !== null ? false : !(census?.complete ?? false), 3600000, now, { p8: watch.p8 });
        return watch;
    }
    async router(assets: readonly Address[], block: bigint, now = Date.now()) {
        const p = this.module.planner;
        for (const asset of new Set(assets.map(a => a.toLowerCase() as Address))) for (const leg of [0, 1]) {
            const raw = await p.reader.call<bigint>('FeeRouter', p.addresses.router, 'pending', [leg, asset], block);
            const threshold = this.policy.routerPendingRaw[asset];
            this.condition(`p9:router-threshold-missing:${asset}`, threshold === undefined, 0, now, { asset });
            this.put(`router:${asset}:${leg}`, { block, raw, threshold: threshold ?? null }, now);
            this.condition(`p9:router-pending:${asset}:${leg}`, threshold === undefined ? null : raw > threshold, 0, now, { raw: raw.toString(), threshold: threshold?.toString() ?? null });
        }
    }
    /**
     * The quote's route: its registered price pools, each measured (harmonic TWAP liquidity, or current L for a v4
     * pool) against its floor (`p9:price-liquidity`: run B12 item 2, B11 found #1: critical when no other route pool of
     * the quote is still above its own floor, since the registry then refuses to price the quote and every launch on it
     * stops; warn while another route pool still prices it) and the warning ratio (`p9:price-liquidity-warn`, item 1), and in
     * dollars (item 3: TVL for v3/CL, in-range notional for v4) against every verified candidate on every configured
     * venue (item 2). `p9:deeper-pool:<quote>:<pool>` holds for a candidate better in dollars than the weakest
     * registered pool; `p9:route-thin:<quote>` holds while the route has fewer than ROUTE_POOLS_TARGET pools and a
     * candidate passes the dollar bar (`routeThinUsd`) and agrees with the route's primary within the quote's
     * `maxDeviationBps` (band 0: the twapGuard band's warnBps, else ROUTE_AGREEMENT_FLOOR_BPS). Both ask the Safe to open
     * the runbook's "add or replace a price pool" procedure (contracts run A12); the keeper never sends for it.
     */
    async prices(quote: Address, block: bigint, now = Date.now()) {
        const p = this.module.planner, reg = p.addresses.quoteRegistry, q = quote.toLowerCase() as Address;
        const [pools, maxDeviationBps] = await p.reader.call<readonly [PricePool[], number]>('QuoteRegistry', reg, 'pricePools', [q], block);
        if (pools.length === 0) throw Error('non-USD quote has no registered price pool');
        const measurements = new Map<string, bigint>();
        const conditions: { key: string; active: boolean; payload: Record<string, unknown>; severity?: Severity }[] = [];
        const warnRatio = this.policy.warnRatio ?? PRICE_WARN_RATIO, warnPpm = warnRatioPpm(warnRatio);
        // Run B18 item 3: an M1 (SAFE_SET_PRICE) pool is a statement about the Safe's feed, not a market: no liquidity, no
        // floor, no dollars, no candidate; only its expiry applies (p9:addon-m1-expiring). A recorded (M3) pool's liquidity
        // is the recorder's: its floor alerts read the lower of the window's harmonic mean and the latest sample.
        for (const pool of pools) this.policy.liquidity.assertBound?.(pool);
        const market = pools.filter(pool => routeMode(pool) !== 'safe');
        for (const pool of market) {
            const id = poolIdentity(pool), measured = await this.policy.liquidity.measure(pool, block);
            if (measured < 0n || measurements.has(id)) throw Error('invalid/duplicate liquidity measurement');
            measurements.set(id, measured);
        }
        // Run B12 item 2 (B11 found #1): the floor alert's severity. The registry prices the quote from its route pools
        // above their floors; with none left it refuses to price and every launch on the quote stops, so a pool below
        // its floor is critical when no other route pool is still above its own floor, and warn while one still prices.
        // Run B15 item 2 (AF-253): the PRIMARY pool (`pricePools[0]`) below its floor is critical even while another pool
        // prices: the registry's `_refreshBond` reads the primary only, so `refreshBondPrice` and every bond read of the
        // quote fail (the shared bond price ages; the hook's bond check cannot latch), and so does every basket bond that
        // uses the quote (`_basketBond` stops at the first constituent that fails).
        const aboveFloor = pools.filter(pool => routeMode(pool) === 'safe' || measurements.get(poolIdentity(pool))! >= pool.minLiquidity).length;
        const primaryDrained = routeMode(pools[0]!) !== 'safe' && measurements.get(poolIdentity(pools[0]!))! < pools[0]!.minLiquidity;
        const baskets = primaryDrained ? await this.basketsUsing(q, block) : null;
        for (const [i, pool] of pools.entries()) {
            if (routeMode(pool) === 'safe') continue;
            const id = poolIdentity(pool), measured = measurements.get(id)!;
            const alone = aboveFloor === 0, primary = i === 0;
            const bond = primary ? { primary: true, bondRefresh: BOND_PRIMARY_REASON, baskets: baskets?.baskets ?? null, ...(baskets?.error ? { basketsUnknown: baskets.error } : {}) } : { primary: false };
            conditions.push({ key: `p9:price-liquidity:${q}:${id}`, active: measured < pool.minLiquidity, severity: alone || primary ? 'critical' : 'warn',
                payload: { measured: measured.toString(), minimum: pool.minLiquidity.toString(), routePools: pools.length, otherPoolsAboveFloor: aboveFloor, ...bond,
                    note: alone ? 'no route pool of this quote is above its floor: the registry refuses to price the quote and every launch on it stops pricing; open the runbook\'s "add or replace a price pool" procedure now (the Safe decides; the keeper never sends for it)'
                        : primary ? 'this is the route\'s PRIMARY pool (pricePools[0]) and it is below its floor: another route pool still prices the quote, but its bond refresh fails (the registry reads the primary only), so the quote\'s launches cannot refresh or latch their bond, nor can any basket that uses the quote (payload baskets); re-order or replace the route now (contracts runbook §6.5, the primary-pool rule; the Safe decides; the keeper never sends for it)'
                        : 'this route pool is below the floor the registry prices from; another route pool still prices the quote: open the runbook\'s "add or replace a price pool" procedure (the Safe decides; the keeper never sends for it)' } });
            // Run B11 item 1 (A11 (a)): the warning before the floor, beside the floor alert (both hold below the floor).
            conditions.push({ key: `p9:price-liquidity-warn:${q}:${id}`, active: measured * 1_000_000n < pool.minLiquidity * warnPpm,
                payload: { measured: measured.toString(), minimum: pool.minLiquidity.toString(), warnRatio, warnBelow: (pool.minLiquidity * warnPpm / 1_000_000n).toString(),
                    note: 'this route pool\'s liquidity is nearing the floor the registry refuses to price below: open the runbook\'s "add or replace a price pool" procedure (the Safe decides; the keeper never sends for it)' } });
        }
        // Run B11 item 3: the route's primary price (the registry TWAP launches price from; the primary pool's spot when
        // the registry cannot price, so a drained route is still measured), decimals, the agreement band, the USD set.
        const quoteDecimals = Number(await p.reader.call<number>('QuoteRegistry', reg, 'decimals', [q], block));
        const [twap, , ok] = await p.reader.call<readonly [bigint, bigint, boolean]>('QuoteRegistry', reg, 'priceUsd', [q], block);
        // Run B16 item 4 (Andrew round 7): the registry cannot price the quote (priceUsd not ok: every route pool under its
        // floor, or two TWAPs outside the quote's band, or a stale or failed read): every launch on the quote stops pricing.
        // Critical whatever the cause; the primary pool's spot (the route check's fallback) is context only, never a
        // reason to stay quiet.
        const priced = ok && twap > 0n;
        let spot: bigint | null = null, spotError: string | null = null;
        if (!priced) {
            if (market.length) try { spot = await this.policy.liquidity.spot(market[0]!, quoteDecimals, block); } catch (error) { spotError = alertText(error); }
            else spotError = 'an M1 route has no pool: see p9:addon-m1-expiring';
        }
        conditions.push({ key: `${QUOTE_UNPRICED_ALERT}:${q}`, active: !priced, severity: 'critical',
            payload: { quote: q, ok, priceUsd: twap.toString(), routePools: pools.length, maxDeviationBps: Number(maxDeviationBps), otherPoolsAboveFloor: aboveFloor,
                spotUsd: spot?.toString() ?? null, ...(spotError ? { spotError } : {}),
                note: 'the registry refuses to price this quote (priceUsd ok=false): every launch on it stops pricing (cranks, bonds, the hook\'s checks that read the price). The cause is in the route: pools under their floor (p9:price-liquidity), or the route\'s TWAPs disagreeing beyond maxDeviationBps. spotUsd is the primary pool\'s spot, for context only. Open the runbook\'s "add or replace a price pool" procedure now (the Safe decides; the keeper never sends for it)' } });
        // Run B16 item 1: the floor, primary and pricing alerts are committed here, before anything that lists or values
        // the candidates, so a failing candidate (or any later read) can never suppress them; the full commit below
        // writes the rest of the route check's keys and resolves the ones that left it.
        const early = conditions.length;
        this.store.tx(() => { for (const c of conditions) this.condition(c.key, c.active, 0, now, c.payload, c.severity ?? 'warn'); });
        // Run B18 item 3: an M1 route has nothing left to compare: no pool to value, no candidate, no second venue to choose.
        if (market.length === 0) {
            this.store.tx(() => {
                const keys = conditions.map(c => c.key), old = this.get<{ keys?: string[] }>(`prices:${q}`);
                for (const key of old?.keys ?? []) if (!keys.includes(key)) this.condition(key, false, 0, now);
                this.put(`prices:${q}`, { block, mode: 'safe', measured: {}, usd: {}, quoteUsd: twap, keys, candidates: [], unapproved: [] }, now);
                this.selectGuard(q, pools.length, [], 0n, block, now, M1_NO_GUARD);
            });
            return;
        }
        if (!priced && spot === null) throw Error(`the registry cannot price the quote and its primary pool has no spot price: ${spotError}`);
        const quoteUsd = priced ? twap : spot!;
        const band = Number(maxDeviationBps) > 0 ? Number(maxDeviationBps) : this.policy.twapGuard?.band?.warnBps ?? ROUTE_AGREEMENT_FLOOR_BPS;
        const ctx: RouteContext = { usd: this.usdQuotes(), quoteUsd, quoteDecimals, agreementBps: BigInt(band), twapWindow: pools.find(x => !x.currentPriceOnly && x.twapWindow > 0)?.twapWindow ?? 0 };
        const dollars = new Map<string, bigint>();
        for (const pool of market) dollars.set(poolIdentity(pool), await this.policy.liquidity.dollars(pool, q, ctx, block));
        const weakest = [...dollars.values()].reduce((m, x) => x < m ? x : m);
        // Run B11 item 2 (A11 (b), (c), (e)): candidates on every configured venue, bound to their venue kind's reader; no
        // registered pool of the same kind is needed. Any registered pool a candidate beats in dollars warrants the alarm.
        // Run B15 item 1: and the verified pools on configured venues the registry has not approved, which are never candidates.
        const found: RouteCandidateSet = this.policy.liquidity.routeCandidates ? await this.policy.liquidity.routeCandidates(q, pools, ctx, block)
            : { approved: [...await this.policy.liquidity.alternatives(q, pools, ctx, block)], unapproved: [], skipped: [] };
        const candidates = found.approved, unapproved = found.unapproved, failed = found.failed ?? [], empty = found.empty ?? [];
        // Run B16b item 1: an uninitialised or empty pool on an approved venue (an unused fee tier) is not a warning: it is
        // logged once at info level (when it first appears in this quote's route check state) and keeps no alert key; the
        // first route check that finds it non-empty evaluates it as a normal candidate.
        const wasEmpty = new Set((this.get<{ empty?: { id: string }[] }>(`prices:${q}`)?.empty ?? []).map(e => e.id));
        for (const e of empty) if (!wasEmpty.has(e.id)) this.log.info('p9: route candidate empty, skipped', { quote: q, pool: e.id, venue: e.venue, kind: e.kind, tier: e.tier, reason: e.reason });
        // Run B16 item 1: an approved venue's pool that could not be verified or valued (an RPC error, a revert, bad data)
        // is skipped and named (warn), never an aborted route check. Run B16b item 1: an empty one is not (above).
        for (const f of failed) conditions.push({ key: `${ROUTE_CANDIDATE_SKIPPED_ALERT}:${q}:${f.id}`, active: true,
            payload: { pool: f.id, venue: f.venue, kind: f.kind, tier: f.tier, reason: f.error,
                note: 'a pool on an approved price venue could not be verified or valued (an RPC error, a revert, or data that does not match its factory or key; an empty pool is not this alert) and was skipped this route check; the route\'s own floor alerts are unaffected. Look at the reason: the pool is not compared with the route until it verifies' } });
        const seen = new Set<string>();
        for (const alt of [...candidates, ...unapproved]) {
            if (alt.usd < 0n || alt.deviationBps < 0n) throw Error('unverified route candidate');
            if (seen.has(alt.id)) throw Error('duplicate route candidate');
            seen.add(alt.id);
        }
        const describe = describeCandidate;
        for (const alt of candidates) conditions.push({ key: `p9:deeper-pool:${q}:${alt.id}`, active: alt.usd > weakest,
            payload: { ...describe(alt), registeredUsd: wholeUsd(weakest), note: 'an unregistered pool holds more dollars than a registered route pool: open the runbook\'s "add or replace a price pool" procedure (the Safe decides; the keeper never sends for it)' } });
        // Run B15 item 1 (AF-255, AF-290): the same comparison for a pool on a configured venue the registry has not
        // approved: informational, so M sees when approving the venue (runbook §6.7) is worth doing. Never a route,
        // guard or deeper-pool candidate until `priceVenues` approves the venue; then it is one at the next route check
        // and this key resolves (it leaves the route check's keys).
        for (const alt of unapproved) conditions.push({ key: `${DEEPER_POOL_UNAPPROVED_ALERT}:${q}:${alt.id}`, active: alt.usd > weakest,
            payload: { ...describe(alt), approved: false, registeredUsd: wholeUsd(weakest),
                note: `a pool on the configured venue ${alt.venue}, which the registry has not approved as a price venue (priceVenues false), holds more dollars than a registered route pool. It is not a route, guard or deeper-pool candidate until the Safe approves the venue (runbook §6.7: setPriceVenue); after that it is one at the next route check. Informational: the Safe decides; the keeper never sends for it` } });
        // Run B11 item 3: the route is thin and a candidate would qualify.
        const bar = dollarsE18(routeThinUsd(this.policy.routeThinUsd ?? ROUTE_THIN_USD));
        const qualifying = candidates.filter(c => c.usd >= bar && c.deviationBps <= ctx.agreementBps);
        conditions.push({ key: `p9:route-thin:${q}`, active: pools.length < ROUTE_POOLS_TARGET && qualifying.length > 0,
            payload: { routePools: pools.length, target: ROUTE_POOLS_TARGET, routeThinUsd: wholeUsd(bar), agreementBps: band, quoteUsd: quoteUsd.toString(), candidates: qualifying.map(describe),
                note: 'this quote prices from fewer than three pools and a qualifying pool exists (over the dollar bar, in price agreement with the route): open the runbook\'s "add or replace a price pool" procedure (the Safe decides; the keeper never sends for it)' } });
        this.store.tx(() => {
            const keys = conditions.map(c => c.key), old = this.get<{ keys?: string[] }>(`prices:${q}`);
            for (const key of old?.keys ?? []) if (!keys.includes(key)) this.condition(key, false, 0, now);
            for (const c of conditions.slice(early)) this.condition(c.key, c.active, 0, now, c.payload, c.severity ?? 'warn');
            this.put(`prices:${q}`, { block, measured: Object.fromEntries(measurements), usd: Object.fromEntries([...dollars].map(([k, v]) => [k, wholeUsd(v)])), quoteUsd, agreementBps: band, keys,
                candidates: candidates.map(describe), unapproved: unapproved.map(describe), unapprovedSkipped: found.skipped, failed, empty }, now);
            // Run B14 item 1: the one-pool quote's second venue is chosen from these same candidates, in the same transaction.
            this.selectGuard(q, pools.length, candidates, ctx.agreementBps, block, now);
        });
    }
    /**
     * Run B15 item 2: the admitted baskets (the `quotes` stream, kind 1) whose composition includes `quote`, for the
     * drained-primary payload. A failed composition read names the error instead (the floor alert is raised regardless).
     */
    async basketsUsing(quote: Address, block: bigint): Promise<{ baskets: Address[] | null; error?: string }> {
        const p = this.module.planner, q = quote.toLowerCase(), out: Address[] = [];
        try {
            for (const b of this.admittedQuotes().filter(x => x.kind === 1)) {
                const [parts] = await p.reader.call<readonly [readonly Address[], readonly bigint[]]>('QuoteRegistry', p.addresses.quoteRegistry, 'basketParts', [b.quote], block);
                if (parts.some(c => c.toLowerCase() === q)) out.push(b.quote);
            }
            return { baskets: out };
        } catch (error) { return { baskets: null, error: alertText(error) }; }
    }
    /** Run B14 item 1: the quote's persisted automatic-guard record (`twap-auto:<quote>`), as of its last route check. */
    autoGuard(quote: Address): AutoGuardState | undefined { return this.get<AutoGuardState>(`twap-auto:${quote.toLowerCase()}`); }
    /** Run B14 item 1: the v4 PoolManagers whose hookless-pool backfill (`v4-pools:<manager>`) has not reached `block`: their candidates are only partly known. */
    v4BackfillBehind(block: bigint): { manager: Address; cursor: number | null }[] {
        return (this.policy.v4Managers ?? []).flatMap(m => this.caughtUp(v4PoolsStream(m), block) ? [] : [{ manager: m.toLowerCase() as Address, cursor: this.cursor(v4PoolsStream(m))?.block ?? null }]);
    }
    /**
     * Run B14 item 1 (M, 2026-10-26: every quote gets the same protection with no per-token setup): the automatic
     * choice of a one-pool quote's second venue, from the route check's verified candidates (every configured venue
     * and tier, the hookless v4 pools of the backfill, each checked against the registry's `priceVenues`, bound to a
     * reader, verified against its factory and valued in dollars at the route's primary), by `chooseGuardVenue`: at
     * least `twapGuard.autoMinUsd` dollars, in agreement with the route's primary within the agreement band (the guard
     * band's `warnBps`; the 100 bps floor with no band), v3/CL with a usable oracle before v3/CL at spot before v4,
     * the deepest within the class, kept while eligible, replaced only by a better class or a pool at least twice as
     * deep. A route of two or more pools needs no guard (the registry cross-checks them): the choice is dropped; a
     * pinned quote (`twapGuard.venues`) makes none. Persisted per quote; every change is the event alert
     * `p9:twap-guard-venue:<quote>` (warn: chosen, switched, dropped, pinned). When nothing qualifies the reason is
     * kept for `p9:twap-guard-missing`, and a v4 backfill still behind is named rather than read as "none".
     */
    selectGuard(quote: Address, routePools: number, candidates: readonly RouteCandidate[], agreementBps: bigint, block: bigint, now: number, noGuard?: string): AutoGuardState {
        const q = quote.toLowerCase() as Address, prior = this.autoGuard(q), current = prior?.choice ?? null;
        const minUsd = dollarsE18(this.policy.twapGuard?.autoMinUsd ?? TWAP_AUTO_MIN_USD), behind = this.v4BackfillBehind(block);
        const base = { block: block.toString(), at: now, candidates: candidates.length };
        let next: AutoGuardState, change: 'chosen' | 'switched' | 'dropped' | 'pinned' | null = null, why = '';
        if (this.policy.twapGuard?.venues[q]) {
            next = { ...base, choice: null, reason: 'pinned: twapGuard.venues names this quote\'s second venue (a manual pin wins over the automatic choice)', eligible: 0 };
            if (current) { change = 'pinned'; why = next.reason; }
        } else if (noGuard) {
            next = { ...base, choice: null, reason: noGuard, eligible: 0 };
            if (current) { change = 'dropped'; why = next.reason; }
        } else if (routePools !== 1) {
            next = { ...base, choice: null, reason: `the route has ${routePools} price pools: the registry cross-checks them within its deviation band, so no second venue is needed`, eligible: 0 };
            if (current) { change = 'dropped'; why = next.reason; }
        } else {
            const d = chooseGuardVenue(current, candidates, minUsd, agreementBps);
            const notCaughtUp = behind.length ? `the v4 backfill is not caught up (${behind.map(b => `manager ${b.manager} at block ${b.cursor ?? 'none'} of ${block.toString()}`).join(', ')}): the hookless v4 pools are only partly known yet` : '';
            if (d.candidate) {
                const c = d.candidate, keptChoice = d.change === 'kept' ? current! : null;
                const choice: AutoGuardChoice = { ...describeCandidate(c), v4Only: d.v4Only, why: keptChoice ? keptChoice.why : d.why,
                    chosenAt: keptChoice ? keptChoice.chosenAt : now, chosenBlock: keptChoice ? keptChoice.chosenBlock : block.toString() };
                next = { ...base, choice, reason: d.why, eligible: d.eligible };
                if (d.change !== 'kept') { change = d.change; why = d.why; }
            } else {
                next = { ...base, choice: null, reason: notCaughtUp ? `${notCaughtUp}; ${d.why}` : d.why, eligible: d.eligible };
                if (current) { change = 'dropped'; why = next.reason; }
            }
        }
        this.put(`twap-auto:${q}`, next, now);
        if (change) raiseAlert(this.store, this.log, `${TWAP_GUARD_VENUE_ALERT}:${q}`, 'warn', { quote: q, change, from: current ? venueOfChoice(current) : null, to: next.choice ? venueOfChoice(next.choice) : null,
            why, v4Only: next.choice?.v4Only ?? false, block: block.toString(), autoMinUsd: wholeUsd(minUsd), agreementBps: agreementBps.toString(),
            note: change === 'dropped' && !next.choice && routePools === 1 ? 'the quote is unguarded until a candidate qualifies again (p9:twap-guard-missing holds meanwhile)'
                : next.choice?.v4Only ? 'a v4 pool is the guard venue because no v3/CL pool qualified: its depth is in-range notional over ±2 % and can overstate a narrow position (AF-193)'
                : 'the TWAP guard now compares the registry TWAP against this venue; nothing is sent for it' }, now, { event: true });
        return next;
    }
    /** `scan` one chunk at a time until the stream is caught up or `chunks` chunks were read this pass (a bounded backfill). */
    private async catchUp(chunks: number, scan: () => Promise<boolean>) {
        let read = 0;
        for (let i = 0; i < chunks; i++) { if (!await scan()) break; read++; }
        return read;
    }
    /**
     * Run B11 item 2 (and 4): the registry's `QuoteAdmitted` logs from `deploymentBlock`, one cursored stream. They are
     * the admitted quotes (every one is route-monitored, launched or not: item 4) and the USD set the candidates are
     * searched against. Reorg-checked like every monitor stream (scan/recover; the rollback drops the orphaned rows).
     */
    async quotes(to: bigint, now = Date.now()) {
        const admitted = event('QuoteRegistry', 'QuoteAdmitted'), registry = this.module.planner.addresses.quoteRegistry;
        return this.catchUp(SCAN_CHUNKS_PER_PASS, () => this.scan(QUOTES_STREAM, registry, [toEventSelector(admitted)], to, async logs => {
            const rows = logs.map(l => ({ l, args: decodeEventLog({ abi: [admitted], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args as unknown as { quote: Address; kind: number; isUsd: boolean; decimals: number } }));
            return () => {
                for (const { l, args } of rows) {
                    const quote = args.quote.toLowerCase(), record: AdmittedQuote = { quote: quote as Address, kind: Number(args.kind), isUsd: args.isUsd, decimals: Number(args.decimals), block: BigInt(l.blockNumber!).toString() };
                    this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,subject=excluded.subject,value=excluded.value',
                        QUOTES_STREAM, quote, num(BigInt(l.blockNumber!)), quote, stringify(record));
                }
            };
        }, 1000n, this.policy.deploymentBlock, now));
    }
    /** The admitted quotes the stream has recorded so far (a quote admitted twice keeps its latest record). */
    admittedQuotes(): AdmittedQuote[] {
        return this.store.db.all<{ value: string }>('SELECT value FROM p9_monitor_evidence WHERE grp=? ORDER BY block,key', QUOTES_STREAM).map(r => JSON.parse(r.value) as AdmittedQuote);
    }
    /** The USD quotes (`isUsd`) among them: the other side every route candidate must trade the quote against. */
    usdQuotes(): Address[] { return this.admittedQuotes().filter(q => q.isUsd).map(q => q.quote); }
    /** Run B12 item 1: where a manager's `v4-pools` stream starts (`v4FromBlock`, default the PoolManager's first block on Arc). */
    v4Origin(manager: Address): bigint {
        const from = this.policy.v4FromBlock?.[manager.toLowerCase()] ?? V4_POOL_MANAGER_FIRST_BLOCK;
        if (from < 0n) throw Error('invalid v4FromBlock');
        return from;
    }
    /**
     * Run B12 item 1: the state of a manager's backfill, for `/status` (`keeper_runtime` key `p9:v4-pools:<manager>`):
     * the origin, the cursor, the head it was read against, the blocks still to read, whether it is caught up, this
     * pass's chunk span and chunks read, and (while behind) the passes left at this span and budget.
     */
    v4Backfill(manager: Address, to: bigint, span: bigint, read: number, now: number) {
        const m = manager.toLowerCase() as Address, cursor = this.cursor(v4PoolsStream(m)), origin = this.v4Origin(m);
        const next = cursor ? BigInt(cursor.block) + 1n : origin, remaining = to >= next ? to - next + 1n : 0n;
        const perPass = span * BigInt(SCAN_CHUNKS_PER_PASS);
        const state = { manager: m, fromBlock: origin.toString(), cursor: cursor?.block ?? null, head: to.toString(), remainingBlocks: remaining.toString(),
            caughtUp: remaining === 0n, chunkSpan: num(span), chunksPerPass: SCAN_CHUNKS_PER_PASS, chunksRead: read,
            passesLeft: remaining === 0n ? 0 : num((remaining + perPass - 1n) / perPass), pools: this.v4PoolsOf(m).length, at: now };
        setRuntime(this.store, `p9:${v4PoolsStream(m)}`, state, now);
        return state;
    }
    /**
     * Run B11 item 2 (A11 (e)): the hookless pools a Uniswap v4 PoolManager initialized, from its `Initialize` logs, one
     * cursored stream per manager (`v4-pools:<manager>`): each pass reads only the blocks after the cursor, after a
     * one-time backfill of at most SCAN_CHUNKS_PER_PASS chunks per pass. Run B12 item 1 (B11 found #4): the backfill
     * starts at the manager's `v4FromBlock` (default V4_POOL_MANAGER_FIRST_BLOCK), not at `deploymentBlock`, so the
     * pools that predate Portal 9 are seen; its chunk span is the monitor's 1,000 blocks unless the pool's effective
     * `eth_getLogs` range allows more (`v4BackfillSpan`, at most 10,000), so the per-pass budget rises only when
     * KEEPER_RPC_CAPS allows; the cursor is persisted per chunk (`p9_monitor_cursors`), so a restart resumes where the
     * last pass stopped. Every request still goes through the pool's windowing. A pool with a hook is never recorded:
     * it cannot be a price route. Returns the chunks read; the backfill state is recorded for `/status`.
     */
    async v4Pools(manager: Address, to: bigint, now = Date.now()) {
        const m = manager.toLowerCase() as Address, origin = this.v4Origin(m), span = v4BackfillSpan(this.module.planner.reader.rpc.logsRange?.());
        const read = await this.catchUp(SCAN_CHUNKS_PER_PASS, () => this.scan(v4PoolsStream(m), m, [toEventSelector(INITIALIZE)], to, async logs => {
            const pools: { l: MonitorLog; record: V4PoolRecord }[] = [];
            for (const l of logs) {
                const d = decodeEventLog({ abi: [INITIALIZE], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
                if (d.hooks.toLowerCase() !== zeroAddress) continue;
                pools.push({ l, record: { poolId: d.id.toLowerCase() as Hex, currency0: d.currency0.toLowerCase() as Address, currency1: d.currency1.toLowerCase() as Address,
                    fee: Number(d.fee), tickSpacing: Number(d.tickSpacing), block: BigInt(l.blockNumber!).toString() } });
            }
            return () => {
                for (const { l, record } of pools)
                    this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,subject=excluded.subject,value=excluded.value',
                        V4_POOLS, record.poolId, num(BigInt(l.blockNumber!)), m, stringify(record));
            };
        }, span, origin, now, origin));
        this.v4Backfill(m, to, span, read, now);
        return read;
    }
    /** The recorded hookless pools of a manager. */
    v4PoolsOf(manager: Address): V4PoolRecord[] {
        return this.store.db.all<{ value: string }>('SELECT value FROM p9_monitor_evidence WHERE grp=? AND subject=? ORDER BY block,key', V4_POOLS, manager.toLowerCase()).map(r => JSON.parse(r.value) as V4PoolRecord);
    }

    /**
     * AF-29 (PRICE-1 guard): the registry's TWAP price of `quote` (what launches price from) against its spot price on
     * its second venue. `p9:twap-deviation:<quote>` is a warning above band.warnBps and critical above
     * band.criticalBps (the same alert escalates). Run B14 item 1: the venue is the manual pin (`twapGuard.venues`,
     * wins, compared whatever the route) or else the automatic choice of a one-pool quote (`selectGuard`, made at each
     * route check); a one-pool quote with neither raises the warn `p9:twap-guard-missing:<quote>` with the reason
     * (no candidate above the bar, none agreeing, the v4 backfill behind, no route check yet, or "no band": the band
     * is a deploy-day measurement, AF-29, so an automatic choice is made and shown but not compared until it is set).
     * A route of two or more pools is cross-checked by the registry: no guard, and an automatic choice is dropped. The
     * state of every quote's guard is `/status` `twapGuard[]` (`keeper_runtime` `p9:twap-guard:<quote>`).
     */
    async twapGuard(quote: Address, block: bigint, now = Date.now()) {
        const p = this.module.planner, q = quote.toLowerCase() as Address, pinned = this.policy.twapGuard?.venues[q], band = this.policy.twapGuard?.band;
        const key = `p9:twap-deviation:${q}`, missing = `p9:twap-guard-missing:${q}`;
        const [pools, maxDeviationBps] = await p.reader.call<readonly [PricePool[], number]>('QuoteRegistry', p.addresses.quoteRegistry, 'pricePools', [q], block);
        const singlePool = pools.length === 1;
        // Run B18 item 3: the guard on the add-on's kinds (HANDOFF "Run B18"). An M1 route is a statement, not a market: the
        // guard's comparison is p9:addon-m1-divergence, on the asset's own pool, at every monitor pass.
        if (!pinned && pools.length > 0 && pools.every(x => routeMode(x) === 'safe')) {
            if (this.autoGuard(q)?.choice) this.selectGuard(q, pools.length, [], 0n, block, now, M1_NO_GUARD);
            this.condition(missing, false, 0, now);
            this.condition(key, false, 0, now);
            setRuntime(this.store, `p9:twap-guard:${q}`, { quote: q, block: block.toString(), routePools: pools.length, maxDeviationBps: Number(maxDeviationBps), needsGuard: false, source: null, venue: null, choice: null, autoReason: M1_NO_GUARD, autoCheckedBlock: block.toString(), band: band ?? null, missing: null, deviationBps: null, at: now }, now);
            return;
        }
        // A route that grew to two or more pools since its last route check drops the automatic choice now, not at the next check.
        if (!pinned && !singlePool && this.autoGuard(q)?.choice) this.selectGuard(q, pools.length, [], 0n, block, now);
        const auto = this.autoGuard(q), choice = pinned ? null : auto?.choice ?? null;
        const venue: TwapVenue | undefined = pinned ?? (singlePool && choice ? autoVenueOf(q, choice) : undefined);
        const source = pinned ? 'manual' : venue ? 'auto' : null;
        const status = (extra: Record<string, unknown>) => setRuntime(this.store, `p9:twap-guard:${q}`, { quote: q, block: block.toString(), routePools: pools.length, maxDeviationBps: Number(maxDeviationBps),
            needsGuard: !pinned && singlePool, source, venue: venue ? (venue.kind === 'v3' ? { kind: 'v3', pool: venue.pool } : { kind: 'v4', manager: venue.manager, poolId: venue.poolId }) : null,
            choice, autoReason: pinned ? null : auto?.reason ?? null, autoCheckedBlock: pinned ? null : auto?.block ?? null, band: band ?? null, missing: null, deviationBps: null, ...extra, at: now }, now);
        if (!pinned && !singlePool) {
            this.condition(missing, false, 0, now);
            this.condition(key, false, 0, now);
            status({});
            return;
        }
        const unguarded = (reason: string, extra: Record<string, unknown> = {}) => {
            this.condition(missing, true, 0, now, { quote: q, reason, routePools: pools.length, ...extra,
                note: 'this quote prices from one TWAP pool with no on-chain cross-check (PRICE-1): a manipulated TWAP would not be seen until a second venue is compared. The guard picks its venue from the route monitor\'s candidates (run B14); twapGuard.venues pins one by hand' });
            this.condition(key, false, 0, now);
            status({ missing: reason });
        };
        // Run B18 item 3: a one-pool recorded quote with no second venue is not "missing": the Safe's band is on chain and a
        // plain TWAP quote has nothing like it, and a launch's own hooked pool is often the only pool, so this would be a
        // standing warning. A second venue is still compared whenever one qualifies. /status says which.
        if (!venue && singlePool && routeMode(pools[0]!) === 'recorded') {
            this.condition(missing, false, 0, now);
            this.condition(key, false, 0, now);
            status({ missing: null, bandBounded: true, autoReason: `${auto?.reason ?? 'no route check of this quote yet'}; the recorded reader's Safe band bounds the price` });
            return;
        }
        if (!venue) return unguarded(auto ? auto.reason : 'no route check of this quote yet (the venue is chosen at its first route check)', { candidates: auto?.candidates ?? null, eligible: auto?.eligible ?? null, autoMinUsd: this.policy.twapGuard?.autoMinUsd ?? TWAP_AUTO_MIN_USD });
        if (!band) return unguarded('no band: twapGuard.band is a deploy-day measurement with no default (AF-29); the chosen venue is shown in /status but not compared until band.warnBps and band.criticalBps are set', { choice: choice ? venueOfChoice(choice) : null });
        this.condition(missing, false, 0, now);
        const [twap, , ok] = await p.reader.call<readonly [bigint, bigint, boolean]>('QuoteRegistry', p.addresses.quoteRegistry, 'priceUsd', [q], block);
        if (!ok || twap <= 0n) throw Error('twapGuard: the registry TWAP price read failed');
        const spot = await spotUsd(p, q, venue, block);
        const deviation = deviationBps(twap, spot.price);
        const payload = { quote: q, twapUsd: twap.toString(), spotUsd: spot.price.toString(), deviationBps: deviation.toString(), warnBps: band.warnBps, criticalBps: band.criticalBps, source,
            venue: venue.kind === 'v3' ? { kind: 'v3', pool: venue.pool } : { kind: 'v4', manager: venue.manager, poolId: venue.poolId }, ...(choice ? { chosen: { usd: choice.usd, measure: choice.measure, kind: choice.kind, v4Only: choice.v4Only, why: choice.why, chosenAt: choice.chosenAt } } : {}),
            note: 'the TWAP launches price from differs from the second venue\'s spot price: a manipulated TWAP sets start caps and bond levels for every launch on this quote. The pauser can pause() new launches.' };
        this.condition(key, deviation > BigInt(band.warnBps), 0, now, payload, deviation > BigInt(band.criticalBps) ? 'critical' : 'warn');
        this.put(`twap:${q}`, { block, twapUsd: twap, spotUsd: spot.price, deviationBps: deviation, source }, now);
        status({ deviationBps: deviation.toString(), twapUsd: twap.toString(), spotUsd: spot.price.toString() });
    }

    /** Run B18 item 2: the v4 quote add-on's alerts (`monitor-addon.ts`). Nothing to do with no add-on block and no add-on route. */
    addon(block: bigint, now = Date.now()) { return addonPass(this, block, now); }

    freshness(lastTx: number | null, lastFinishedPass: number | null, now = Date.now()) {
        this.condition('p9:keeper-tx-stale', lastTx === null || now - lastTx > this.policy.maxTxAgeMs, 0, now, { lastTx });
        this.condition('p9:keeper-pass-stale', lastFinishedPass === null || now - lastFinishedPass > this.policy.maxPassAgeMs, 0, now, { lastFinishedPass });
    }
}
