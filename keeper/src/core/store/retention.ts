/**
 * Audit F-1 / F-2 (b), F-8 (step 3b): journal retention. Settled history older than the window is pruned in
 * batches, so the database stops growing once it is older than the window (disk flat; freed pages are reused,
 * no in-place VACUUM). With KEEPER_ARCHIVE_DIR set, every pruned row is first appended to a JSONL archive.
 *
 * F-8's constraints, each enforced here:
 *  - a WHOLE action only (every row of the action_id), and only when every row is terminal (no pending row, no
 *    included-but-unsettled row) and its newest change is older than the window (≥ 7 days on a live chain);
 *  - only once every live journal consumer has passed it (every high-water mark ≥ the action's newest seq), and never
 *    a row a consumer holds for a retry (`journal-hold:<consumer>`); a consumer whose mark has not moved for a whole
 *    window is reported (`journal-consumer-stale:<name>`) and no longer waited for;
 *  - never the newest row of any wallet (nonce continuity) and never the global max id (SQLite reuses
 *    max(rowid)+1 for a new row: deleting the top row would let a new row take an id a consumer already saw);
 *  - the wallet's nonce floor is raised past every pruned nonce first, in the same transaction;
 *  - side rows go in the same transaction: gas costs (`gas-cost:<hash>`), P9 receipt marks (`p9:receipt:<id>`),
 *    holder receipts, and the p6p7 planner's per-action cursors;
 *  - at most `batchActions` actions per transaction, so a write lock is never held long.
 * Resolved alerts older than ALERT_RETENTION_MS are pruned too (G-1's 30 days), and closed `target_history` rows
 * and `crank_uptime` intervals (migration 020, the cutover shadow record) older than the same window as the journal.
 */
import { appendFileSync, fsyncSync, mkdirSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "./index.ts";
import { raiseAlert, resolveAlert } from "../alerts/index.ts";
import { nullLogger } from "../log/index.ts";

export const RETENTION_BATCH_ACTIONS = 500;
export const ALERT_RETENTION_MS = 30 * 86_400_000;

export interface RetentionOptions {
  windowMs: number;
  /** Append every pruned journal row here first (one JSONL file per UTC day). Unset: no archive. */
  archiveDir?: string;
  batchActions?: number;
  /** Batches per call (each its own transaction). */
  maxBatches?: number;
  now?: number;
}

export interface RetentionResult {
  actions: number;
  rows: number;
  archived: number;
  alerts: number;
  /** Closed target_history rows pruned (cutover shadow record, migration 020). */
  targetHistory: number;
}

export function pruneJournal(store: Store, o: RetentionOptions): RetentionResult {
  const now = o.now ?? Date.now();
  const cutoff = now - o.windowMs;
  const batch = o.batchActions ?? RETENTION_BATCH_ACTIONS;
  const out: RetentionResult = { actions: 0, rows: 0, archived: 0, alerts: 0, targetHistory: 0 };
  for (let b = 0; b < (o.maxBatches ?? 20); b++) {
    const db = store.db;
    // Every consumer's high-water mark; with none recorded, nothing reads the journal by seq. Review round 1 (R4): a
    // consumer whose mark has not moved for a whole window is disabled or stuck; it no longer holds retention back
    // (that was silent, unbounded growth) and a warn alert names it.
    const consumers = db.all<{ name: string; value: number; updated_at: number }>("SELECT name, value, updated_at FROM cursors WHERE module = 'journal' AND kind = 'topic'");
    const top = db.get<{ n: number }>("SELECT n FROM journal_seq WHERE id = 1")?.n ?? 0;
    const stale = (c: { value: number; updated_at: number }) => c.updated_at < cutoff && c.value < top; // behind, and not moving
    const live = consumers.filter((c) => !stale(c));
    if (b === 0)
      for (const c of consumers) {
        if (stale(c))
          raiseAlert(store, nullLogger, `journal-consumer-stale:${c.name}`, "warn", { consumer: c.name, mark: c.value, since: c.updated_at,
            note: "this journal consumer's mark has not moved for a whole retention window (disabled or stuck); retention no longer waits for it" }, now);
        else resolveAlert(store, `journal-consumer-stale:${c.name}`, now);
      }
    const passed = live.length ? Math.min(...live.map((c) => c.value)) : top;
    // Rows a consumer must revisit (it failed on them) are kept.
    const held = JSON.stringify(db.all<{ value: string }>("SELECT value FROM keeper_runtime WHERE key LIKE 'journal-hold:%'").flatMap((r) => JSON.parse(r.value) as number[]));
    const ids = db.all<{ action_id: string }>(
      `SELECT action_id FROM tx_journal GROUP BY action_id
       HAVING max(updated_at) < ? AND max(seq) <= ? AND sum(id IN (SELECT value FROM json_each(?))) = 0
         AND sum(state = 'pending' OR (state = 'included' AND settled = 0)) = 0
         AND sum(id IN (SELECT max(id) FROM tx_journal GROUP BY chain_id, wallet)) = 0
         AND max(id) < (SELECT max(id) FROM tx_journal)
       ORDER BY min(id) LIMIT ?`, cutoff, passed, held, batch).map((r) => r.action_id);
    if (ids.length === 0) break;
    const list = JSON.stringify(ids);
    const rows = db.all<Record<string, unknown> & { id: number; chain_id: number; wallet: string; nonce: number; hash: string; module: string; action_id: string }>(
      "SELECT * FROM tx_journal WHERE action_id IN (SELECT value FROM json_each(?)) ORDER BY id", list);
    if (o.archiveDir) out.archived += archive(o.archiveDir, rows, now);
    store.tx((tx) => {
      // The floor first: a pruned nonce stays acknowledged as consumed.
      const floors = new Map<string, { chain: number; wallet: string; nonce: number }>();
      for (const r of rows) {
        const k = `${r.chain_id}:${r.wallet}`, f = floors.get(k);
        if (!f || r.nonce + 1 > f.nonce) floors.set(k, { chain: r.chain_id, wallet: r.wallet, nonce: r.nonce + 1 });
      }
      for (const f of floors.values())
        tx.run(`INSERT INTO wallet_nonce_floor (chain_id, wallet, nonce, set_at, reason) VALUES (?, ?, ?, ?, 'retention')
          ON CONFLICT (chain_id, wallet) DO UPDATE SET nonce = max(wallet_nonce_floor.nonce, excluded.nonce), set_at = excluded.set_at,
            reason = CASE WHEN excluded.nonce > wallet_nonce_floor.nonce THEN excluded.reason ELSE wallet_nonce_floor.reason END`, f.chain, f.wallet, f.nonce, now);
      const rowIds = JSON.stringify(rows.map((r) => r.id)), hashes = JSON.stringify(rows.map((r) => `gas-cost:${r.hash}`));
      tx.run("DELETE FROM keeper_runtime WHERE key IN (SELECT value FROM json_each(?))", hashes);
      tx.run("DELETE FROM keeper_runtime WHERE key IN (SELECT 'p9:receipt:' || value FROM json_each(?))", rowIds);
      tx.run("DELETE FROM holder_receipts WHERE journal_id IN (SELECT value FROM json_each(?))", rowIds);
      tx.run("DELETE FROM cursors WHERE module = 'planner' AND kind = 'topic' AND name IN (SELECT 'journal:' || value FROM json_each(?))", list);
      out.rows += tx.run("DELETE FROM tx_journal WHERE id IN (SELECT value FROM json_each(?))", rowIds).changes;
    });
    out.actions += ids.length;
    if (ids.length < batch) break;
  }
  out.alerts = store.db.run("DELETE FROM alerts WHERE state = 'resolved' AND coalesce(resolved_at, last_at) < ?", now - ALERT_RETENTION_MS).changes;
  out.targetHistory = store.db.run("DELETE FROM target_history WHERE closed_at IS NOT NULL AND closed_at < ?", cutoff).changes;
  store.db.run("DELETE FROM crank_uptime WHERE to_at < ? AND id < (SELECT max(id) FROM crank_uptime)", cutoff);
  return out;
}

function archive(dir: string, rows: Record<string, unknown>[], now: number): number {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `journal-${new Date(now).toISOString().slice(0, 10)}.jsonl`);
  appendFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
  const fd = openSync(file, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  return rows.length;
}
