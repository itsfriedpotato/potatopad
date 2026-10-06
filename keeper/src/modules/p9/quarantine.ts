/**
 * H22c (M's ruling, 2026-10-06c): H22a's quarantine extends to Portal 9. When the canonical chain
 * replaces or removes a persisted P9 launch, quarantine THAT launch: no discovery-driven work,
 * targets, monitor-derived actions or sends for it. Nothing is deleted: its p9_launches row moves
 * verbatim into `p9_quarantine` (migrations/015.sql) so the position can hold the canonical launch,
 * and its holders, scan, schedule, epoch cursor, monitor state and journal rows stay. A critical
 * alert names the portal, index, token and the old and new record hashes. P9 discovery and every
 * other P9 launch keep running.
 *
 * Clearing reuses H22a's durable request (`registry_quarantine_clears`, module 'p9', filed by
 * `scripts/registry-quarantine.ts --module p9`). `P9Module.applyQuarantineClears` applies it only
 * when a canonical read at or above the discovery high-water shows the same launch record at the
 * requested index, and the keeper has recorded it there.
 */
import { keccak256, stringToBytes } from 'viem';
import type { Db, Store } from '../../core/store/index.ts';
import { raiseAlert } from '../../core/alerts/index.ts';
import { nullLogger } from '../../core/log/index.ts';
import { isQuarantined, P9_MODULE, quarantineAlertKey } from '../../core/registry/quarantine.ts';
import type { ClearRow, QuarantineCause } from '../../core/registry/quarantine.ts';
import { canonicalJson } from './persistence.ts';
import type { Launch } from './read.ts';

/** keccak-256 of a launch record's canonical JSON (the identity reconciliation compares). */
export const p9RecordHash = (record: unknown) => keccak256(stringToBytes(canonicalJson(record)));
export const isP9Quarantined = (db: Db, token: string) => isQuarantined(db, P9_MODULE, token);

export interface P9QuarantineRow {
    id: number; portal: string; idx: number; token: string; cause: QuarantineCause; replaced_by: string | null;
    block: number; block_hash: string; record: string; detail: string; quarantined_at: number;
    cleared_at: number | null; cleared_by: number | null;
}

/** Inside the caller's transaction: move the p9_launches row (portal, idx) into quarantine and raise
 * the critical alert. `fresh` is the canonical launch now at that index (undefined when removed). */
export function quarantineP9Position(db: Db, store: Store, q: {
    portal: string; idx: number; block: number; blockHash: string; cause: QuarantineCause; fresh?: Launch; extra?: Record<string, unknown>;
}, now: number): void {
    const portal = q.portal.toLowerCase();
    const row = db.get<{ token: string; record: string }>('SELECT token, record FROM p9_launches WHERE portal=? AND launch_index=?', portal, q.idx);
    if (!row)
        throw Error(`no recorded P9 launch at index ${q.idx}`);
    const replacedBy = q.fresh?.token.toLowerCase() ?? null;
    const detail = { portal, index: q.idx, token: row.token, cause: q.cause, replacedBy, block: q.block, blockHash: q.blockHash.toLowerCase(),
        oldRecordHash: p9RecordHash(JSON.parse(row.record)), newRecordHash: q.fresh ? p9RecordHash(q.fresh) : null, ...q.extra };
    db.run('DELETE FROM p9_launches WHERE portal=? AND launch_index=? AND token=?', portal, q.idx, row.token);
    db.run(`INSERT INTO p9_quarantine (portal, idx, token, cause, replaced_by, block, block_hash, record, detail, quarantined_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, portal, q.idx, row.token, q.cause, replacedBy, q.block, q.blockHash.toLowerCase(), row.record, JSON.stringify(detail), now);
    raiseAlert(store, nullLogger, quarantineAlertKey(P9_MODULE, row.token), 'critical',
        { ...detail, note: 'P9 launch quarantined: no discovery-driven work, targets, monitor-derived actions or sends for it; P9 discovery and every other launch continue. Clear with scripts/registry-quarantine.ts --module p9 once it is live at its index again.' }, now);
}

/** The newest active quarantine row of a token (its record is what "live again" must match). */
export function activeP9Quarantine(db: Db, token: string): P9QuarantineRow | undefined {
    return db.get<P9QuarantineRow>('SELECT * FROM p9_quarantine WHERE token=? AND cleared_at IS NULL ORDER BY id DESC LIMIT 1', token.toLowerCase());
}

/**
 * A canonical read at `block` showed `fresh` at the request's index. Atomically: if it is the
 * quarantined launch and the keeper has recorded it at that index, clear every active quarantine
 * row of the token, resolve its alert and mark the request applied. Otherwise refuse it with what
 * was observed. A refused request is never retried.
 */
export function applyP9Clear(store: Store, req: ClearRow, fresh: Launch | undefined, block: number, now = Date.now()): 'applied' | 'refused' {
    return store.tx(db => {
        if (!db.get("SELECT 1 FROM registry_quarantine_clears WHERE id = ? AND state = 'pending'", req.id))
            return 'refused';
        const refuse = (detail: Record<string, unknown>) => {
            db.run("UPDATE registry_quarantine_clears SET state = 'refused', resolved_at = ?, detail = ? WHERE id = ?", now, JSON.stringify({ ...detail, block }), req.id);
            return 'refused' as const;
        };
        // E-3/E-4 (step 3a): every ACTIVE row must be satisfied, and the OLDEST row's record is what an
        // acknowledgment is measured against: a later reorg's row cannot stand in for the original record.
        const rows = db.all<P9QuarantineRow>('SELECT * FROM p9_quarantine WHERE token=? AND cleared_at IS NULL ORDER BY id', req.token);
        const q = rows[0];
        if (!q)
            return refuse({ why: 'launch is no longer quarantined' });
        if (!fresh)
            return refuse({ why: 'launch is still not live at that index', observed: null, observedRecordHash: null });
        const sameRecord = rows.every(r => canonicalJson(fresh) === canonicalJson(JSON.parse(r.record)));
        const sameToken = fresh.token.toLowerCase() === req.token;
        // Q1 (M's ruling, 2026-10-06d): the same token with a changed record clears by token only when the
        // operator acknowledged the change, and only for the exact new record they were shown.
        const acked = sameToken && !sameRecord && req.ack_record_hash !== null && p9RecordHash(fresh) === req.ack_record_hash;
        if (sameToken && !sameRecord && !acked)
            return refuse({ why: req.ack_record_hash === null
                    ? 'the same token is live at that index but its record changed; file a new request with --ack-record-change'
                    : 'the record at that index is not the one acknowledged; file a new request with --ack-record-change',
                oldRecord: JSON.parse(q.record), newRecord: JSON.parse(canonicalJson(fresh)), oldRecordHash: p9RecordHash(JSON.parse(q.record)), newRecordHash: p9RecordHash(fresh),
                ...(req.ack_record_hash !== null ? { acknowledgedRecordHash: req.ack_record_hash } : {}) });
        if (!sameRecord && !acked)
            return refuse({ why: 'launch is still not live at that index', observed: fresh.token.toLowerCase(), observedRecordHash: p9RecordHash(fresh) });
        const at = db.get<{ token: string; record: string }>('SELECT token, record FROM p9_launches WHERE portal=? AND launch_index=?', req.portal, req.idx);
        if (!at)
            return refuse({ why: 'that index is not recorded yet; file a new request after the next discovery pass' });
        if (at.token !== req.token || canonicalJson(JSON.parse(at.record)) !== canonicalJson(fresh))
            return refuse({ why: 'that index is still recorded for another launch; file a new request after the next discovery pass', recorded: at.token });
        db.run('UPDATE p9_quarantine SET cleared_at = ?, cleared_by = ? WHERE token = ? AND cleared_at IS NULL', now, req.id, req.token);
        db.run("UPDATE alerts SET state = 'resolved' WHERE key = ? AND state = 'firing'", quarantineAlertKey(P9_MODULE, req.token));
        db.run("UPDATE registry_quarantine_clears SET state = 'applied', resolved_at = ?, detail = ? WHERE id = ?", now,
            JSON.stringify({ live: true, index: req.idx, block, ...(acked ? { recordChangeAcknowledged: { oldRecordHash: p9RecordHash(JSON.parse(q.record)), newRecordHash: req.ack_record_hash } } : {}) }), req.id);
        return 'applied';
    });
}
