import { IN_FLIGHT } from '../../core/journal/index.ts';
import { decodeFunctionResult, toFunctionSelector } from 'viem';
import type { Address, Hex } from 'viem';
import type { Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import type { Logger } from '../../core/log/index.ts';
import type { Action } from '../../core/sender/index.ts';
import { setRuntime, getRuntime } from '../../core/api/observations.ts';
import { FIELDS, ACTIONS } from './abi.ts';
import type { Field } from './abi.ts';
import { p8Config, failoverAllowed } from './config.ts';
import { P8Store } from './store.ts';
import type { Launch } from './store.ts';
import { P8Reader } from './reader.ts';
import type { P8Rpc } from './reader.ts';
import { p8Action, p8Verifier } from './actions.ts';
import type { Kind } from './actions.ts';
const HOUR = 3600000, DAY = 24 * HOUR;
const SIZING = new Map([[toFunctionSelector('PriceMovedTooFar(int24,int24)'), 'PriceMovedTooFar'], [toFunctionSelector('FillBelowReference(uint256,uint256)'), 'FillBelowReference']]);
/**
 * Run B16 item 5(c): how far (in blocks, either side) the registry's launch cursor, which the crank's discovery keeps
 * at the crank's head every second, may be from the block a P8 plan is made at: about a minute of Arc blocks. The
 * crank plans at its own cursor (0 apart); the holder process plans at its own head. Beyond it the registry is stale
 * (the crank's discovery is not running) and nothing is planned.
 */
export const P8_REGISTRY_HEAD_LAG_BLOCKS = 120;
export class P8Runtime {
    readonly config;
    readonly db: P8Store;
    readonly reader: P8Reader;
    readonly verifier;
    readonly log: Logger;
    constructor(store: Store, rpc: P8Rpc, input: unknown, log: Logger = nullLogger) {
        this.config = p8Config(input);
        this.db = new P8Store(store, this.config.portal);
        this.reader = new P8Reader(rpc, this.db, this.config);
        this.verifier = p8Verifier(this.db);
        this.log = log;
    }
    condition(key: string, active: boolean, payload: Record<string, unknown>, now: number) {
        if (active)
            raiseAlert(this.db.store, this.log, key, 'warn', payload, now);
        else
            this.db.store.db.run("UPDATE alerts SET state='resolved' WHERE key=?", key);
    }
    async discover(block: number, span = 1000, now = Date.now()) {
        let result;
        try { result = await this.reader.discover(block, span); }
        catch (e) {
            // RA-K-5: a configured portal with no code is a wrong p8.yaml, not a transient error: the C9 watch reads this.
            if (e instanceof Error && e.message === 'P8 portal has no code') setRuntime(this.db.store, 'p8:portal-no-code', { portal: this.config.portal, block, at: now }, now);
            throw e;
        }
        this.db.store.db.run("DELETE FROM keeper_runtime WHERE key='p8:portal-no-code'");
        setRuntime(this.db.store, 'p8:registry', { ...result, block, at: now }, now);
        const key = 'p8:registry-gap-since';
        if (BigInt(result.seen) !== BigInt(result.expected)) {
            const since = getRuntime<number>(this.db.store, key) ?? now;
            setRuntime(this.db.store, key, since, now);
            this.condition('p8:registry-gap', now - since >= 300000, result, now);
        }
        else {
            this.db.store.db.run('DELETE FROM keeper_runtime WHERE key=?', key);
            this.condition('p8:registry-gap', false, {}, now);
        }
        return result;
    }
    snapshot(now = Date.now()) {
        const launches = this.db.launches(), rawByQuote: Record<string, Record<string, string>> = {};
        let fresh = 0;
        for (const l of launches) {
            const rows = this.db.store.db.all<{
                field: Field;
                raw: string;
                observed_at: number;
            }>('SELECT field,raw,observed_at FROM p8_values WHERE token=?', l.token);
            if (rows.length !== FIELDS.length || rows.some(r => now - r.observed_at > 2 * HOUR))
                continue;
            fresh++;
            const totals = rawByQuote[l.quote] ?? {};
            for (const row of rows)
                totals[row.field] = String(BigInt(totals[row.field] ?? '0') + BigInt(row.raw));
            rawByQuote[l.quote] = totals;
        }
        const registry = getRuntime<{
            seen: number;
            expected: string;
            complete: boolean;
        }>(this.db.store, 'p8:registry');
        return { known: launches.length, fresh, registry: registry ?? null, rawByQuote: fresh === launches.length && fresh > 0 ? rawByQuote : null };
    }
    async monitor(block: number, now = Date.now(), limit = Number.MAX_SAFE_INTEGER) {
        const launches = this.db.launches();
        if (!launches.length)
            throw Error('zero P8 launches is not monitored coverage');
        if (!Number.isSafeInteger(limit) || limit < 1) throw Error("invalid P8 monitor limit");
        const offset = Number(getRuntime(this.db.store, "p8:monitor-offset") ?? 0) % launches.length;
        const selected = Array.from({ length: Math.min(limit, launches.length) }, (_, i) => launches[(offset + i) % launches.length]!);
        // Reserve the bounded slice before any RPC: a broken launch cannot starve its neighbours.
        setRuntime(this.db.store, "p8:monitor-offset", (offset + selected.length) % launches.length, now);
        let observed = 0, skipped = 0;
        const errors: {
            token: string;
            error: string;
        }[] = [];
        for (const l of selected) {
            const last = this.db.store.db.get<{
                at: number | null;
            }>('SELECT max(observed_at) at FROM p8_values WHERE token=?', l.token)!.at;
            if (last !== null && now - last < HOUR) {
                skipped++;
                continue;
            }
            try {
                const header = await this.reader.header(block), values = await this.reader.fields(l, block);
                if ((await this.reader.header(block)).hash !== header.hash)
                    throw Error('P8 observation pin changed');
                this.db.store.tx(db => {
                    for (const field of FIELDS) {
                        const old = db.get<{
                            raw: string;
                            block: number;
                            observed_at: number;
                            last_decrease_at: number;
                        }>('SELECT * FROM p8_values WHERE token=? AND field=?', l.token, field);
                        if (old && (old.block > block || old.observed_at > now))
                            continue;
                        const raw = values[field];
                        const since = !old || raw === 0n || BigInt(old.raw) === 0n || raw < BigInt(old.raw) || now - old.observed_at > 2 * HOUR ? now : old.last_decrease_at;
                        db.run('INSERT INTO p8_values VALUES(?,?,?,?,?,?) ON CONFLICT(token,field) DO UPDATE SET raw=excluded.raw,block=excluded.block,observed_at=excluded.observed_at,last_decrease_at=excluded.last_decrease_at', l.token, field, String(raw), block, now, since);
                        const threshold = this.config.thresholds[l.quote], payload = { token: l.token, escrow: l.escrow, field, quote: l.quote, decimals: l.quoteDecimals, raw: String(raw), block };
                        this.condition(`p8:threshold-missing:${l.quote}`, threshold === undefined, { quote: l.quote }, now);
                        if (threshold !== undefined)
                            this.condition(`p8:threshold:${l.token}:${field}`, raw > threshold, payload, now);
                        this.condition(`p8:stagnant:${l.token}:${field}`, raw > 0n && now - since >= DAY, payload, now);
                    }
                    this.condition(`p8:read:${l.token}`, false, {}, now);
                });
                observed++;
            }
            catch (error) {
                errors.push({ token: l.token, error: String(error) });
                this.condition(`p8:read:${l.token}`, true, { error: String(error) }, now);
            }
        }
        const result = { known: launches.length, observed, skipped, errors, block, at: now };
        setRuntime(this.db.store, 'p8:monitor', result, now);
        return result;
    }
    async plan(l: Launch, wallet: Address, block: number, mode = 'MONITOR', send = false, scope: 'all' | 'crank' | 'holders' = 'all') {
        const actions: Action[] = [], errors: {
            target: string;
            error: string;
        }[] = [];
        if (!failoverAllowed(this.config, mode, send))
            return { actions, errors, disabled: true };
        const known = this.db.get(l.token);
        if (!known || JSON.stringify(known) !== JSON.stringify(l))
            throw Error('P8 failover launch not registered');
        const expected = await this.reader.call<bigint>(this.config.portal, 'launchCount', [], block);
        // Run B16 item 5(c) (Andrew round 7): the registry's launch cursor is written by the CRANK's discovery at the
        // crank's head; the holder process plans at its own head, which is never exactly the crank's, so the old
        // equality made holder push mode throw on every tick. Completeness is the count at the planning block; the
        // cursor only has to be fresh: within P8_REGISTRY_HEAD_LAG_BLOCKS of it, either side.
        const cursor = this.db.cursor('launches')?.block;
        if (BigInt(this.db.launches().length) !== expected || cursor === undefined || Math.abs(cursor - block) > P8_REGISTRY_HEAD_LAG_BLOCKS)
            throw Error(`P8 failover registry incomplete (${this.db.launches().length} recorded, launchCount ${expected} at block ${block}; registry cursor ${cursor ?? 'none'}, at most ${P8_REGISTRY_HEAD_LAG_BLOCKS} blocks from it)`);
        const floor = this.config.failover.floors[l.quote];
        if (floor === undefined)
            throw Error('P8 failover quote floor missing');
        const values = await this.reader.fields(l, block), pending = (a: Action) => !!this.db.store.db.get(`SELECT j.id FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND t.value=? LIMIT 1`, a.targets[0]!);
        const simulate = async (action: Action) => {
            this.verifier.validate(action, wallet);
            const result = await this.reader.rpc.request<Hex>('eth_call', [{ from: wallet, to: action.to, data: action.data }, '0x' + block.toString(16)]);
            if (decodeFunctionResult({ abi: ACTIONS, functionName: action.kind as Kind, data: result }) === 0n)
                throw Error('P8 simulation did no work');
        };
        if (scope !== 'holders' && values.owedTreasury >= floor) {
            const action = p8Action(l, 'claimTreasury');
            if (!pending(action))
                try {
                    await simulate(action);
                    actions.push(action);
                }
                catch (error) {
                    errors.push({ target: action.targets[0]!, error: String(error) });
                }
        }
        const lanes: [
            Kind,
            Field
        ][] = [['buyAndBurn', 'budgetBurn'], ['buyAndAdd', 'budgetLiquidity'], ['buyAndLock', 'budgetLock']];
        lanes.sort((a, b) => values[a[1]] === values[b[1]] ? 0 : values[a[1]] > values[b[1]] ? -1 : 1);
        for (const [kind, field] of scope === 'holders' ? [] : lanes) {
            if (values[field] < floor)
                continue;
            let amount = values[field];
            let chosen: Action | undefined;
            // Round 9 F7: the halving ended on a pending target or a non-sizing error (already in `errors`); the last size
            // tried, its count and the sizing errors seen, for the error when every size reverted on its size.
            let stopped = false, last = 0n, sizes = 0;
            const names = new Set<string>();
            for (let step = 0; step <= 12 && amount >= floor; step++) {
                const action = p8Action(l, kind, amount);
                if (pending(action)) {
                    stopped = true;
                    break;
                }
                try {
                    await simulate(action);
                    chosen = action;
                    break;
                }
                catch (error) {
                    const data = (error as {
                        data?: string;
                    }).data;
                    if (!data || !SIZING.has(data.slice(0, 10) as Hex)) {
                        errors.push({ target: action.targets[0]!, error: String(error) });
                        stopped = true;
                        break;
                    }
                    names.add(SIZING.get(data.slice(0, 10) as Hex)!);
                    last = amount;
                    sizes++;
                    amount /= 2n;
                }
            }
            // Round 9 F7: every size tried reverted with a sizing error (down past the floor, or 13 sizes): the duty is
            // due and nothing was planned for it. Named, so the tick is a plan-error stall; the next lane may still act.
            if (!chosen && !stopped && sizes > 0)
                errors.push({ target: p8Action(l, kind, values[field]).targets[0]!,
                    error: `SizingExhausted: ${kind} on ${l.token} reverted ${[...names].join(' or ')} at every size from ${values[field]} down to ${last} (${sizes} sizes, floor ${floor})` });
            if (chosen) {
                if (amount < values[field] && amount / 2n >= floor) {
                    const safer = p8Action(l, kind, amount / 2n);
                    try {
                        await simulate(safer);
                        chosen = safer;
                    }
                    catch { /* retain passing size */ }
                }
                actions.push(chosen);
                break;
            }
        }
        let count = 0;
        const holders = scope === 'crank' ? [] : this.db.holders(l.token);
        const key = 'p8:holder-plan-offset:' + l.token;
        const offset = holders.length ? Number(getRuntime(this.db.store, key) ?? 0) % holders.length : 0;
        const selected = Array.from({ length: Math.min(100, holders.length) }, (_, i) => holders[(offset + i) % holders.length]!);
        // Reserve before RPC; zero balances and failed reads also consume the bounded budget.
        if (holders.length) setRuntime(this.db.store, key, (offset + selected.length) % holders.length);
        for (const holder of selected) {
            if (count >= 25)
                break;
            const action = p8Action(l, 'claimDividendsFor', 0n, holder);
            if (pending(action))
                continue;
            try {
                if (await this.reader.call<bigint>(l.token, 'pendingOf', [holder], block) < floor)
                    continue;
                await simulate(action);
                actions.push(action);
                count++;
            }
            catch (error) {
                errors.push({ target: action.targets[0]!, error: String(error) });
            }
        }
        return { actions, errors, disabled: false };
    }
}
