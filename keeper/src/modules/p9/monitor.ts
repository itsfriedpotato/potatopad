import { decodeEventLog, encodeAbiParameters, keccak256, isAddress, zeroAddress, parseAbiItem, parseAbiParameters, toEventSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { P9Module } from './module.ts';
import type { Launch, Log } from './read.ts';
import { event } from './abi.ts';
import { bucketQuote, sqrtAtTick } from './monitor-math.ts';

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
    alternatives(quote: Address, registered: readonly PricePool[], block: bigint): Promise<readonly { id: string; liquidity: bigint; comparableTo: string }[]>;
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
}
const stringify = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'bigint' ? x.toString() : x);
const num = (n: bigint) => { const x = Number(n); if (!Number.isSafeInteger(x) || x < 0) throw Error('unsafe monitor number'); return x; };
export const poolIdentity = (p: PricePool) => `${p.reader.toLowerCase()}:${p.pool.toLowerCase()}:${p.poolId.toLowerCase()}`;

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
    }
    get<T>(key: string): T | undefined {
        const row = this.store.db.get<{ value: string }>('SELECT value FROM p9_monitor_state WHERE key=?', key);
        return row ? JSON.parse(row.value) as T : undefined;
    }
    put(key: string, value: unknown, at: number) {
        this.store.db.run('INSERT INTO p9_monitor_state(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,at=excluded.at', key, stringify(value), at);
    }
    /** Unknown preserves an existing condition/alert; it can never imply recovery. */
    condition(key: string, active: boolean | null, delayMs: number, now: number, payload: Record<string, unknown> = {}) {
        if (active === null) return;
        if (!active) {
            this.store.db.run('DELETE FROM p9_monitor_conditions WHERE key=?', key);
            this.store.db.run("UPDATE alerts SET state='resolved' WHERE key=?", key);
            return;
        }
        this.store.db.run('INSERT INTO p9_monitor_conditions(key,since) VALUES(?,?) ON CONFLICT DO NOTHING', key, now);
        const since = this.store.db.get<{ since: number }>('SELECT since FROM p9_monitor_conditions WHERE key=?', key)!.since;
        if (now - since >= delayMs) raiseAlert(this.store, this.log, key, 'warn', { ...payload, since }, now);
    }
    async scan(stream: string, address: Address, topics: (Hex | Hex[] | null)[], to: bigint,
        consume: (logs: MonitorLog[]) => Promise<() => void>, maxSpan = 1000n, startFloor = this.policy.deploymentBlock) {
        if (maxSpan < 1n || maxSpan > 10000n) throw Error('invalid monitor span');
        const cursor = this.store.db.get<{ block: number; hash: string }>('SELECT block,hash FROM p9_monitor_cursors WHERE stream=?', stream);
        if (cursor && (to < BigInt(cursor.block) || (await this.module.header(BigInt(cursor.block))).hash.toLowerCase() !== cursor.hash))
            throw Error('monitor reorg requires reconciliation');
        const previous = cursor ? BigInt(cursor.block) + 1n : this.policy.deploymentBlock;
        const from = previous > startFloor ? previous : startFloor;
        if (from > to) return false;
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
        });
        return true;
    }
    async identity(to: bigint, now = Date.now()) {
        const claimed = event('IdentityClaims', 'Claimed');
        const consume = async (logs: MonitorLog[]) => {
            const decoded = logs.map(l => ({ log: l, args: decodeEventLog({ abi: [claimed], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args as unknown as {
                provider: Hex; subject: bigint; recipient: Address; token: Address; quote: Address; amount: bigint;
            } }));
            return () => {
                for (const { log, args } of decoded) {
                    const alertKey = `p9:identity:${log.transactionHash}:${log.logIndex}`;
                    if (this.store.db.get('SELECT key FROM alerts WHERE key=?', alertKey)) continue;
                    const key = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [args.provider, args.subject]));
                    const old = this.get<{ recipient: string; block: string; index: string }>(`identity:${key}`), threshold = this.policy.identityLargeRaw[args.quote.toLowerCase()];
                    const newer = old === undefined || BigInt(log.blockNumber!) > BigInt(old.block) || BigInt(log.blockNumber!) === BigInt(old.block) && BigInt(log.logIndex) > BigInt(old.index);
                    const unusual = newer && old !== undefined && old.recipient !== args.recipient.toLowerCase();
                    const large = threshold === undefined ? null : args.amount >= threshold;
                    // Every claim is promptly visible; unknown pricing never suppresses the monitor.
                    raiseAlert(this.store, this.log, alertKey, unusual || large !== false ? 'warn' : 'info',
                        { ...args, amount: args.amount.toString(), subject: args.subject.toString(), large, recipientChanged: unusual, block: log.blockNumber }, now);
                    if (newer) this.put(`identity:${key}`, { recipient: args.recipient.toLowerCase(), block: log.blockNumber, index: log.logIndex }, now);
                }
                this.put('identity:lastPoll', { block: to.toString() }, now);
            };
        };
        // Prioritize current claims while the independent historical cursor catches up.
        const floor = to >= this.policy.identityHeadLookbackBlocks ? to - this.policy.identityHeadLookbackBlocks + 1n : 0n;
        await this.scan('identity:head', this.policy.identityClaims, [toEventSelector(claimed)], to, consume, this.policy.identityHeadLookbackBlocks, floor > this.policy.deploymentBlock ? floor : this.policy.deploymentBlock);
        return this.scan('identity:history', this.policy.identityClaims, [toEventSelector(claimed)], to, consume);
    }
    activity(token: Address, actor: Address, kind: string, seconds: number) {
        this.store.db.run('INSERT INTO p9_monitor_activity(token,actor,kind,at) VALUES(?,?,?,?) ON CONFLICT(token,actor,kind) DO UPDATE SET at=max(at,excluded.at)', token.toLowerCase(), actor.toLowerCase(), kind, seconds);
    }
    /** Swap and Transfer must share a receipt and the swap must be the canonical launch pool. */
    async buys(l: Launch, to: bigint) {
        const transfer = event('Token', 'Transfer'), p = this.module.planner;
        const manager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'poolManager', [], to);
        return this.scan(`buys:${l.token}`, l.token, [toEventSelector(transfer)], to, async logs => {
            const updates: { actor: Address; at: number; kind: 'buy' | 'uncertain-buy' }[] = [];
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
                        updates.push({ actor: a.to, at: timestamp, kind: attributable && a.from.toLowerCase() === manager.toLowerCase() ? 'buy' : 'uncertain-buy' });
                }
            }
            return () => { for (const update of updates) this.activity(l.token, update.actor, update.kind, update.at); };
        });
    }
    caughtUp(stream: string, block: bigint) {
        const cursor = this.store.db.get<{ block: number }>('SELECT block FROM p9_monitor_cursors WHERE stream=?', stream);
        return cursor !== undefined && BigInt(cursor.block) >= block;
    }
    async cto(l: Launch, block: bigint) {
        const p = this.module.planner, at = num(BigInt((await this.module.header(block)).timestamp));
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
        this.condition(`p9:cto-inactive:${l.token.toLowerCase()}`, at - latest < 3 * 86400 ? false : buyHistoryComplete && (lastUncertainBuy === 0 || at - lastUncertainBuy >= 3 * 86400) ? true : null, 0, at * 1000, { token: l.token, lastActive: latest, contested });
        return snapshot;
    }
    async solvency(l: Launch, block: bigint, now = Date.now()) {
        const p = this.module.planner, prior = this.get<{ at: number }>(`solvency:${l.token}`);
        if (prior && now - prior.at < 86400000) return;
        const names = ['owedTreasury', 'creatorAccrued', 'creatorDrawn', 'poolForfeitOwed', 'dividendSurplusOwed', 'claims6909'] as const;
        const v = await Promise.all(names.map(name => p.reader.call<bigint>('Escrow', l.escrow, name, [], block)));
        const budgets = await Promise.all([1, 3, 4].map(lane => p.reader.call<bigint>('Escrow', l.escrow, 'laneBudget', [lane], block)));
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
        const buy = state.budgets.burn! + state.budgets.lock!;
        this.condition(`p9:buy-backlog:${l.token}`, buy > threshold, 0, now, { budgetRaw: buy.toString(), capEquivalentRaw: threshold.toString() });
        for (const group of [0, 1]) this.condition(`p9:bucket-empty:${l.token}:${group}`, levels[group] === 0n && levels[group + 2]! > 0n, 1800000, now);
        // There is deliberately no ROOM-skip alarm: same-block LIQUIDITY ROOM is normal.
        this.put(`lanes:${l.token}`, { block, buy, liquidity: state.budgets.liquidity, levels, depth, threshold }, now);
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
    async prices(quote: Address, block: bigint, now = Date.now()) {
        const [pools] = await this.module.planner.reader.call<readonly [PricePool[], number]>('QuoteRegistry', this.module.planner.addresses.quoteRegistry, 'pricePools', [quote], block);
        if (pools.length === 0) throw Error('non-USD quote has no registered price pool');
        const measurements = new Map<string, bigint>();
        const conditions: { key: string; active: boolean; payload: Record<string, unknown> }[] = [];
        for (const pool of pools) {
            const id = poolIdentity(pool), measured = await this.policy.liquidity.measure(pool, block);
            if (measured < 0n || measurements.has(id)) throw Error('invalid/duplicate liquidity measurement');
            measurements.set(id, measured);
            conditions.push({ key: `p9:price-liquidity:${quote}:${id}`, active: measured < pool.minLiquidity,
                payload: { measured: measured.toString(), minimum: pool.minLiquidity.toString() } });
        }
        const deeper = new Map<string, { liquidity: bigint; registered: bigint; active: boolean }>();
        for (const alt of await this.policy.liquidity.alternatives(quote, pools, block)) {
            const registered = measurements.get(alt.comparableTo);
            if (registered === undefined || alt.liquidity < 0n) throw Error('unverified/incomparable deeper pool');
            const key = `p9:deeper-pool:${quote}:${alt.id}`;
            // One candidate can be comparable to several references. Any inferior
            // registered reference warrants the alarm; iteration order cannot clear it.
            const old = deeper.get(key);
            const active=alt.liquidity>registered;
            // Different references may use different windows: keep a positive
            // comparison as its own witness rather than mixing liquidity values.
            if (!old || (!old.active && active)) deeper.set(key, { liquidity: alt.liquidity, registered, active });
        }
        for (const [key, value] of deeper) conditions.push({ key, active: value.active,
            payload: { liquidity: value.liquidity.toString(), registered: value.registered.toString() } });
        this.store.tx(() => {
            const keys = conditions.map(c => c.key), old = this.get<{ keys?: string[] }>(`prices:${quote}`);
            for (const key of old?.keys ?? []) if (!keys.includes(key)) this.condition(key, false, 0, now);
            for (const c of conditions) this.condition(c.key, c.active, 0, now, c.payload);
            this.put(`prices:${quote}`, { block, measured: Object.fromEntries(measurements), keys }, now);
        });
    }

    freshness(lastTx: number | null, lastFinishedPass: number | null, now = Date.now()) {
        this.condition('p9:keeper-tx-stale', lastTx === null || now - lastTx > this.policy.maxTxAgeMs, 0, now, { lastTx });
        this.condition('p9:keeper-pass-stale', lastFinishedPass === null || now - lastFinishedPass > this.policy.maxPassAgeMs, 0, now, { lastFinishedPass });
    }
}
