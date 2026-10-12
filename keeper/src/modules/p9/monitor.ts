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
import { admitReorgRecovery, recoverWithLimit, reorgRecoveryRefused, settleReorgAlert } from './reorg.ts';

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
/** H22b: committed scan ends kept per stream; the walk for a canonical ancestor after a reorg. */
export const MONITOR_CHECKPOINTS = 32;
/** C9: Uniswap v4 `IProtocolFees.ProtocolFeeUpdated(PoolId indexed id, uint24 protocolFee)`, emitted by the PoolManager. */
export const PROTOCOL_FEE_UPDATED = parseAbiItem('event ProtocolFeeUpdated(bytes32 indexed id, uint24 protocolFee)');
export const PROTOCOL_FEE_STREAM = 'v4-protocol-fee';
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
interface IdentityEvidence { recipient: string; block: string; index: string }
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
        consume: (logs: MonitorLog[]) => Promise<() => void>, maxSpan = 1000n, startFloor = this.policy.deploymentBlock, now = Date.now()) {
        if (maxSpan < 1n || maxSpan > 10000n) throw Error('invalid monitor span');
        const group = monitorGroup(stream);
        let cursor = this.cursor(stream);
        if (cursor && to < BigInt(cursor.block)) throw Error('monitor head regressed');
        if (cursor && (await this.module.header(BigInt(cursor.block))).hash.toLowerCase() !== cursor.hash) {
            await this.recover(stream, cursor, now);
            cursor = this.cursor(stream);
        }
        const previous = cursor ? BigInt(cursor.block) + 1n : this.policy.deploymentBlock;
        const from = previous > startFloor ? previous : startFloor;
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
     * evidence, the claims' alerts are resolved and marked orphanedAt, identity:<key> falls back to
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
            admitReorgRecovery(this.store, 'monitor', group.name, { ...detail, to: to ? { ...to } : null, rescanFrom: to ? to.block + 1 : 'deployment floor', orphanedEvidence }, now);
            this.rollback(group, to, now);
        }));
    }
    private rollback(group: { name: string; streams: string[] }, to: Point | undefined, now: number) {
        const db = this.store.db, last = to?.block ?? -1;
        if (group.name === PROTOCOL_FEE_STREAM) {
            // C9: nothing is derived from this stream; its alerts are one-off announcements (an orphaned one stays
            // announced, a re-included one is announced again). Only the cursor rewinds, below.
        } else if (group.name === 'identity') {
            for (const e of db.all<{ key: string }>("SELECT key FROM p9_monitor_evidence WHERE grp='identity' AND block>?", last))
                db.run("UPDATE alerts SET state='resolved',payload=json_set(payload,'$.orphanedAt',?) WHERE key=?", now, `p9:identity:${e.key}`);
            db.run("DELETE FROM p9_monitor_evidence WHERE grp='identity' AND block>?", last);
            for (const state of db.all<{ key: string; value: string }>("SELECT key,value FROM p9_monitor_state WHERE key LIKE 'identity:0x%'")) {
                if (BigInt((JSON.parse(state.value) as IdentityEvidence).block) <= BigInt(last)) continue;
                const left = db.all<{ value: string }>("SELECT value FROM p9_monitor_evidence WHERE grp='identity' AND subject=?", state.key.slice('identity:'.length)).map(r => JSON.parse(r.value) as IdentityEvidence);
                const newest = left.reduce<IdentityEvidence | undefined>((best, x) => !best || newerClaim(x, best) ? x : best, undefined);
                if (newest) this.put(state.key, newest, now);
                else db.run('DELETE FROM p9_monitor_state WHERE key=?', state.key);
            }
            const poll = this.get<{ block: string }>('identity:lastPoll');
            if (poll && BigInt(poll.block) > BigInt(last)) {
                if (to) this.put('identity:lastPoll', { block: String(last) }, now);
                else db.run("DELETE FROM p9_monitor_state WHERE key='identity:lastPoll'");
            }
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
            return () => {
                for (const { log, args } of decoded) {
                    const id = `${log.transactionHash}:${log.logIndex}`, alertKey = `p9:identity:${id}`;
                    // Evidence, not the alert row, marks a claim seen: an orphaned claim's alert
                    // survives its rollback, and the claim re-included must be announced again.
                    if (this.store.db.get("SELECT 1 FROM p9_monitor_evidence WHERE grp='identity' AND key=?", id)) continue;
                    const key = keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256'), [args.provider, args.subject]));
                    const evidence: IdentityEvidence = { recipient: args.recipient.toLowerCase(), block: log.blockNumber!, index: log.logIndex };
                    const record = () => this.store.db.run('INSERT INTO p9_monitor_evidence(grp,key,block,subject,value) VALUES(?,?,?,?,?) ON CONFLICT(grp,key) DO UPDATE SET block=excluded.block,subject=excluded.subject,value=excluded.value',
                        'identity', id, num(BigInt(log.blockNumber!)), key, stringify(evidence));
                    // A claim announced before migration 014 has an alert but no evidence: record it, do not re-announce.
                    if (this.store.db.get("SELECT 1 FROM alerts WHERE key=? AND json_extract(payload,'$.orphanedAt') IS NULL", alertKey)) {
                        record();
                        const prior = this.get<IdentityEvidence>(`identity:${key}`);
                        if (!prior || newerClaim(evidence, prior)) this.put(`identity:${key}`, evidence, now);
                        continue;
                    }
                    const old = this.get<{ recipient: string; block: string; index: string }>(`identity:${key}`), threshold = this.policy.identityLargeRaw[args.quote.toLowerCase()];
                    const newer = old === undefined || BigInt(log.blockNumber!) > BigInt(old.block) || BigInt(log.blockNumber!) === BigInt(old.block) && BigInt(log.logIndex) > BigInt(old.index);
                    const unusual = newer && old !== undefined && old.recipient !== args.recipient.toLowerCase();
                    const large = threshold === undefined ? null : args.amount >= threshold;
                    // Every claim is promptly visible; unknown pricing never suppresses the monitor.
                    raiseAlert(this.store, this.log, alertKey, unusual || large !== false ? 'warn' : 'info',
                        { ...args, amount: args.amount.toString(), subject: args.subject.toString(), large, recipientChanged: unusual, block: log.blockNumber }, now);
                    record();
                    if (newer) this.put(`identity:${key}`, evidence, now);
                }
                this.put('identity:lastPoll', { block: to.toString() }, now);
            };
        };
        // Prioritize current claims while the independent historical cursor catches up.
        const floor = to >= this.policy.identityHeadLookbackBlocks ? to - this.policy.identityHeadLookbackBlocks + 1n : 0n;
        await this.scan('identity:head', this.policy.identityClaims, [toEventSelector(claimed)], to, consume, this.policy.identityHeadLookbackBlocks, floor > this.policy.deploymentBlock ? floor : this.policy.deploymentBlock, now);
        return this.scan('identity:history', this.policy.identityClaims, [toEventSelector(claimed)], to, consume, 1000n, this.policy.deploymentBlock, now);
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
     * C9 (M, 2026-10-12: disclose + monitor). Arc's Uniswap v4 PoolManager has had a protocol-fee controller since
     * block 24,430,314 that can set up to 0.1% per direction on any pool. Every `ProtocolFeeUpdated` for a pool the
     * keeper knows (a recorded or quarantined Portal 9 launch, or a Portal 8 launch in the P8 store) raises a
     * CRITICAL one-off alert `v4-protocol-fee:<poolId>`, including an update back to 0. The PoolManager is the one
     * the lane executor uses; Portal 8 shares it. Reorg-checked like every monitor stream (scan/recover).
     */
    async protocolFees(to: bigint, now = Date.now()) {
        const p = this.module.planner;
        const manager = await p.reader.call<Address>('LaneExecutor', p.addresses.executor, 'poolManager', [], to);
        return this.scan(PROTOCOL_FEE_STREAM, manager, [toEventSelector(PROTOCOL_FEE_UPDATED)], to, async logs => {
            const known = knownPools(this.store);
            const hits = logs.flatMap(l => {
                const { id, protocolFee } = decodeEventLog({ abi: [PROTOCOL_FEE_UPDATED], topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
                const pool = known.get(id.toLowerCase());
                return pool ? [{ l, id: id.toLowerCase(), protocolFee, pool }] : [];
            });
            return () => {
                for (const { l, id, protocolFee, pool } of hits)
                    raiseAlert(this.store, this.log, `v4-protocol-fee:${id}`, 'critical', { poolId: id, portal: pool.portal, token: pool.token, poolManager: manager.toLowerCase(),
                        protocolFee, ...splitProtocolFee(protocolFee), block: BigInt(l.blockNumber!).toString(), tx: l.transactionHash }, now, { event: true });
            };
        }, 1000n, this.policy.deploymentBlock, now);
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
