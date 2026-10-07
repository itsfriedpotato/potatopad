-- Cutover runbook (2026-10-07): a durable history of P6/P7 (and any other) planner targets, so a KEEPER_SEND=0
-- shadow run can be compared with the old keeper's on-chain sends after the fact (scripts/cutover-compare.ts).
-- At SEND=0 a target row lives only while its work is outstanding: once the old keeper serves it, the next read
-- finds nothing to do and the planner deletes the row. Without this table "what did the Global Keeper plan in
-- that window" cannot be answered later.
--
-- Maintained by triggers only: no planner, sender, journal or lease code changes, and nothing reads this table
-- on the keeper's own paths. One row per target id (ids come from the planner's monotone 'target-id' sequence and
-- are never reused). Pruned with the journal retention window (closed rows only), src/core/store/retention.ts.
CREATE TABLE target_history (
 target_id       INTEGER PRIMARY KEY,
 module          TEXT    NOT NULL,
 kind            TEXT    NOT NULL,
 token           TEXT    NOT NULL,
 opened_at       INTEGER NOT NULL,   -- targets.created_at (planner clock, ms)
 last_seen_at    INTEGER NOT NULL,   -- targets.updated_at at the latest enqueue (a read that still found work)
 first_value_usd REAL    NOT NULL,
 max_value_usd   REAL    NOT NULL,
 closed_at       INTEGER             -- wall clock (ms) when the targets row was deleted; NULL while open
) STRICT;
CREATE INDEX target_history_key ON target_history (module, kind, token, opened_at);
CREATE INDEX target_history_closed ON target_history (closed_at) WHERE closed_at IS NOT NULL;

-- Rows already queued when this migration runs (an upgrade in the middle of a shadow run).
INSERT INTO target_history (target_id, module, kind, token, opened_at, last_seen_at, first_value_usd, max_value_usd, closed_at)
SELECT id, module, kind, token, created_at, updated_at, value_usd, value_usd, NULL FROM targets;

CREATE TRIGGER target_history_insert AFTER INSERT ON targets BEGIN
 INSERT INTO target_history (target_id, module, kind, token, opened_at, last_seen_at, first_value_usd, max_value_usd, closed_at)
 VALUES (NEW.id, NEW.module, NEW.kind, NEW.token, NEW.created_at, NEW.updated_at, NEW.value_usd, NEW.value_usd, NULL)
 ON CONFLICT (target_id) DO UPDATE SET module = excluded.module, kind = excluded.kind, token = excluded.token,
   opened_at = excluded.opened_at, last_seen_at = excluded.last_seen_at, first_value_usd = excluded.first_value_usd,
   max_value_usd = excluded.max_value_usd, closed_at = NULL;
END;
-- Only the planner's enqueue sets value_usd (requeue and reservation touch other columns), so this fires once per
-- read that still found work.
CREATE TRIGGER target_history_seen AFTER UPDATE OF value_usd ON targets BEGIN
 UPDATE target_history SET last_seen_at = max(last_seen_at, NEW.updated_at), max_value_usd = max(max_value_usd, NEW.value_usd)
 WHERE target_id = NEW.id;
END;
CREATE TRIGGER target_history_delete AFTER DELETE ON targets BEGIN
 UPDATE target_history SET closed_at = CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
 WHERE target_id = OLD.id AND closed_at IS NULL;
END;
