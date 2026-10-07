import type { Store } from '../store/index.ts';
import { raiseAlert } from '../alerts/index.ts';
import { nullLogger } from '../log/index.ts';
import { IN_FLIGHT, Journal, journalSeq, registerSeqConsumer, seqMark, setSeqMark } from '../journal/index.ts';
import { isQuarantined, notQuarantined } from '../registry/quarantine.ts';
export type PlanningLane = 'normal' | 'big' | 'tail';
export interface TargetInput {
    module: string;
    kind: string;
    token: string;
    calldata: string;
    /** USD may be zero when unpriced; nonzero raw evidence keeps dust actionable. */
    valueUsd: number;
    hasValue: boolean;
    floorEligible: boolean;
}
export interface TargetRow {
    id: number;
    module: string;
    kind: string;
    token: string;
    calldata: string;
    value_usd: number;
    next_eligible_at: number;
    attempts: number;
    created_at: number;
    updated_at: number;
    last_error: string | null;
}
export interface PlannerOptions {
    floorUsd: number;
    bigUsd: number;
    bigPerHour: number;
    tailN: number;
    normalGapMs: number;
}
/** F-1 (step 3b): the p6p7 reconcile's journal high-water consumer, and its per-pass query (O(rows changed since)). */
export const RECONCILE_CONSUMER = 'p6p7-planner';
export const RECONCILE_SQL = "SELECT DISTINCT action_id,chain_id FROM tx_journal WHERE seq>? AND seq<=? AND module='p6p7' AND state<>'pending'";
export const PLANNER_DEFAULTS: PlannerOptions = { floorUsd: .01, bigUsd: 5000, bigPerHour: 30, tailN: 3000, normalGapMs: 600000 };
export class Planner {
    readonly store: Store;
    readonly options: PlannerOptions;
    constructor(store: Store, options: Partial<PlannerOptions> = {}) {
        this.store = store;
        this.options = { ...PLANNER_DEFAULTS, ...options };
        const o = this.options;
        if (!(o.floorUsd > 0 && o.bigUsd >= o.floorUsd && Number.isInteger(o.bigPerHour) && o.bigPerHour > 0 && Number.isInteger(o.tailN) && o.tailN > 0 && o.normalGapMs >= 0))
            throw new Error('invalid planner options');
    }
    /** Called for each observed target, never after an entire census has ended. */
    enqueue(input: TargetInput, now = Date.now()): TargetRow | undefined {
        if (!Number.isFinite(input.valueUsd) || input.valueUsd < 0)
            throw new Error('invalid target valuation');
        // Raw nonzero evidence is the escape from an unknown-price $0 blind spot.
        const actionable = input.hasValue && (input.valueUsd >= this.options.floorUsd || (input.valueUsd === 0 && input.floorEligible));
        const key = [input.module, input.kind, input.token.toLowerCase()];
        // H22a: a quarantined launch gets no new target, and its existing rows are kept as they are.
        if (isQuarantined(this.store.db, input.module, input.token))
            return undefined;
        if (!actionable) {
            this.store.db.run(`DELETE FROM targets WHERE module=? AND kind=? AND token=? AND next_eligible_at<>9007199254740991 AND NOT EXISTS (SELECT 1 FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND CAST(t.value AS TEXT)=CAST(targets.id AS TEXT))`, ...key);
            return undefined;
        }
        this.store.tx(db => {
            const existing = db.get<{
                id: number;
            }>('SELECT id FROM targets WHERE module=? AND kind=? AND token=?', ...key);
            const maximum = db.get<{
                n: number;
            }>('SELECT COALESCE(MAX(id),0) AS n FROM targets')!.n;
            const sequence = this.store.getCursor('planner', 'topic', 'target-id') ?? 0;
            const id = existing?.id ?? Math.max(maximum, sequence) + 1;
            const eligibleAt = Math.max(now, this.store.getCursor('planner', 'topic', 'cooldown:' + key.join(':')) ?? 0);
            if (!Number.isSafeInteger(id))
                throw new Error('target sequence exhausted');
            this.store.setCursor('planner', 'topic', 'target-id', Math.max(sequence, id), now);
            db.run(`INSERT INTO targets(id,module,kind,token,calldata,value_usd,next_eligible_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
             ON CONFLICT(module,kind,token) DO UPDATE SET calldata=excluded.calldata,value_usd=excluded.value_usd,updated_at=excluded.updated_at`, id, ...key, input.calldata, input.valueUsd, eligibleAt, now, now);
        });
        return this.store.db.get<TargetRow>('SELECT * FROM targets WHERE module=? AND kind=? AND token=?', ...key)!;
    }
    due(lane: PlanningLane = 'normal', now = Date.now(), limit = 100): TargetRow[] {
        if (!Number.isInteger(limit) || limit < 1)
            throw new Error('invalid queue limit');
        const big = "kind='distribute' AND value_usd>=?";
        const filter = lane === 'big' ? ` AND (${big})` : lane === 'normal' ? ` AND NOT (${big})` : '';
        const order = lane === 'tail' ? 'created_at ASC,id ASC' : 'value_usd DESC,created_at ASC,id ASC';
        return this.store.db.all<TargetRow>(`SELECT * FROM targets WHERE next_eligible_at<=? AND NOT EXISTS (SELECT 1 FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND CAST(t.value AS TEXT)=CAST(targets.id AS TEXT)) AND ${notQuarantined('targets.module', 'targets.token')}${filter} ORDER BY ${order} LIMIT ?`, now, ...(lane === 'tail' ? [] : [this.options.bigUsd]), Math.min(limit, lane === 'tail' ? this.options.tailN : limit));
    }
    /** Atomic reservation across worker lanes. Caller releases on pre-submit failure.
     * Pending journal targets remain excluded even after their cooldown expires. */
    reserve(row: TargetRow, now = Date.now()): boolean {
        // H22a: a launch quarantined between due() and here is not reserved.
        return this.store.db.run(`UPDATE targets SET next_eligible_at=? WHERE id=? AND next_eligible_at<=? AND NOT EXISTS (SELECT 1 FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND CAST(t.value AS TEXT)=CAST(targets.id AS TEXT)) AND ${notQuarantined('targets.module', 'targets.token')}`, Number.MAX_SAFE_INTEGER, row.id, now).changes === 1;
    }
    /** Only call during single-owner startup, before dispatching any workers. */
    recoverReservations(now = Date.now()): void {
        this.store.db.run(`UPDATE targets SET next_eligible_at=? WHERE next_eligible_at=? AND NOT EXISTS (SELECT 1 FROM tx_journal j,json_each(j.targets) t WHERE ${IN_FLIGHT('j')} AND CAST(t.value AS TEXT)=CAST(targets.id AS TEXT))`, now, Number.MAX_SAFE_INTEGER);
    }
    markSubmitted(row: TargetRow, now = Date.now()): void {
        const gap = row.kind === 'distribute' && row.value_usd >= this.options.bigUsd ? Math.ceil(3600000 / this.options.bigPerHour) : this.options.normalGapMs;
        this.store.tx(() => {
            this.store.setCursor('planner', 'topic', 'cooldown:' + [row.module, row.kind, row.token.toLowerCase()].join(':'), now + gap, now);
            this.store.db.run('UPDATE targets SET next_eligible_at=?,attempts=attempts+1,updated_at=? WHERE id=?', now + gap, now, row.id);
        });
    }
    requeue(id: number, next = Date.now(), error: string | null = null) { this.store.db.run('UPDATE targets SET next_eligible_at=?,last_error=?,updated_at=? WHERE id=?', next, error, Date.now(), id); }
    complete(id: number) { this.store.db.run('DELETE FROM targets WHERE id=?', id); }
    /** Durable per-action reconciliation; successful outer receipts never suffice.
     * Replacements share actionId, so unresolved siblings keep the target blocked. */
    reconcileJournal(now = Date.now()): void {
        // F-1 (step 3b): only actions with a journal row changed since the last pass (seq high-water), not every
        // settled action every second. An action skipped below (still pending, or unsettled) changes again later.
        registerSeqConsumer(this.store, RECONCILE_CONSUMER);
        const from = seqMark(this.store, RECONCILE_CONSUMER), top = journalSeq(this.store.db);
        if (top <= from)
            return;
        const actions = this.store.db.all<{
            action_id: string;
            chain_id: number;
        }>(RECONCILE_SQL, from, top);
        for (const { action_id, chain_id } of actions) {
            const journal = new Journal(this.store, chain_id);
            const rows = journal.byAction(action_id), latest = rows.at(-1)!;
            if ((this.store.getCursor('planner', 'topic', 'journal:' + action_id) ?? 0) >= latest.id)
                continue;
            const outcome = journal.actionOutcome(action_id);
            if (outcome.state === 'pending' || !outcome.row)
                continue;
            // Review round 2 (M-1): a provisional inclusion is still in flight; the target is completed (and its id
            // freed for re-creation) only once the inclusion has settled. The cursor waits with it.
            if (outcome.state === 'included' && outcome.row.settled === 0)
                continue;
            const record = outcome.row, targets = JSON.parse(record.targets) as string[];
            const proof = JSON.parse(record.verify ?? '{"proved":[],"unproved":[]}') as {
                proved: string[];
            };
            const proved = new Set(outcome.state === 'included' && record.verdict !== 'reverted' ? proof.proved : []);
            this.store.tx(() => {
                for (const target of targets) {
                    const id = Number(target);
                    if (!Number.isSafeInteger(id) || id <= 0)
                        throw new Error('invalid journal target id');
                    if (proved.has(target))
                        this.complete(id);
                    else {
                        const queued = this.store.db.get<TargetRow>('SELECT * FROM targets WHERE id=?', id);
                        const next = outcome.state === 'included' && queued?.kind === 'distribute' && queued.value_usd >= this.options.bigUsd ? Math.max(now, queued.next_eligible_at) : now;
                        this.requeue(id, next, 'journal:' + outcome.state);
                    }
                }
                this.store.setCursor('planner', 'topic', 'journal:' + action_id, latest.id, now);
            });
        }
        setSeqMark(this.store, RECONCILE_CONSUMER, top, now);
    }
    alertOldest(now = Date.now()): void {
        const r = this.store.db.get<TargetRow>('SELECT * FROM targets WHERE value_usd>100 AND created_at<? ORDER BY created_at LIMIT 1', now - 3600000);
        if (r)
            raiseAlert(this.store, nullLogger, 'oldest-target', 'warn', { target: r.id, waitingMs: now - r.created_at, valueUsd: r.value_usd }, now);
    }
}
/** Per-pool only. A refused pool cannot hold the entire queue or quote hostage. */
export class PriceGate {
    readonly store: Store;
    constructor(store: Store) { this.store = store; }
    observe(token: string, price: number, at = Date.now()): void {
        if (!(price > 0 && Number.isFinite(price)))
            return;
        this.store.db.run(`INSERT INTO prices(asset,source,price,at) VALUES(?,'p6p7-read',?,?)
          ON CONFLICT(asset,source) DO UPDATE SET price=excluded.price,at=excluded.at`, token.toLowerCase(), price, at);
    }
    check(row: TargetRow, price: number | undefined, now = Date.now(), bigUsd = 5000): {
        allow: boolean;
        reason: string;
    } {
        if (row.kind !== 'distribute')
            return { allow: true, reason: 'not-swap' };
        const pausedUntil=this.store.getCursor('p6p7','topic','price-pause:'+row.token)??0;
        if(now<pausedUntil)return {allow:false,reason:'pool-price-drawdown'};
        const ref = this.store.db.get<{
            price: number;
        }>('SELECT price FROM prices WHERE asset=? AND source=\'p6p7-read\'', row.token);
        if (!ref || price === undefined || !Number.isFinite(price) || price <= 0)
            return { allow: false, reason: 'price-unavailable' };
        const big = row.value_usd >= bigUsd, threshold = big ? .15 : .03, pause = big ? 600000 : 900000;
        if (price < ref.price * (1 - threshold)) {
            this.store.setCursor('p6p7','topic','price-pause:'+row.token,now+pause,now);
            this.store.db.run('UPDATE targets SET next_eligible_at=?,last_error=? WHERE id=?', now + pause, 'pool-price-drawdown', row.id);
            return { allow: false, reason: 'pool-price-drawdown' };
        }
        return { allow: true, reason: 'within-bound' };
    }
}
