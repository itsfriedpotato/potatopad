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
 closed_at       INTEGER,            -- wall clock (ms) when the targets row was deleted; NULL while open
 gate_error      TEXT,               -- the price gate's current refusal (price-unavailable, pool-price-drawdown), or NULL
 gate_at         INTEGER             -- wall clock (ms) when gate_error last changed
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
-- The price gate (src/core/planner/index.ts PriceGate, src/modules/p6p7/runner.ts) holds a distribute target back with
-- last_error 'price-unavailable' or 'pool-price-drawdown'; a pass that clears the gate ends in another last_error
-- (at SEND=0, 'send-off'). Only a change of gate state is written. An open target the gate holds back is not work the
-- Global Keeper would have sent (cutover review round 2, M3).
CREATE TRIGGER target_history_gate AFTER UPDATE OF last_error ON targets BEGIN
 UPDATE target_history SET gate_error = CASE WHEN NEW.last_error IN ('price-unavailable', 'pool-price-drawdown') THEN NEW.last_error END,
   gate_at = CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
 WHERE target_id = NEW.id AND gate_error IS NOT (CASE WHEN NEW.last_error IN ('price-unavailable', 'pool-price-drawdown') THEN NEW.last_error END);
END;
CREATE TRIGGER target_history_delete AFTER DELETE ON targets BEGIN
 UPDATE target_history SET closed_at = CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
 WHERE target_id = OLD.id AND closed_at IS NULL;
END;

-- The crank's running intervals (review round 1, finding 2): the shadow comparison must know whether the Global
-- Keeper was actually planning at each moment of a window, not only that it was up at the window's end. One row per
-- interval of "running" crank heartbeats (every 30 s) from one process; a gap over 120 s (HEARTBEAT_MAX_MS) or a new
-- pid (a restart) starts a new interval. Boot heartbeats do not count. Pruned with the journal retention window (never the newest row).
CREATE TABLE crank_uptime (
 id      INTEGER PRIMARY KEY,
 pid     INTEGER NOT NULL,
 from_at INTEGER NOT NULL,
 to_at   INTEGER NOT NULL
) STRICT;
CREATE TRIGGER crank_uptime_insert AFTER INSERT ON heartbeats
WHEN NEW.process = 'keeper-crank' AND json_valid(NEW.info) AND json_extract(NEW.info, '$.phase') = 'running' BEGIN
 UPDATE crank_uptime SET to_at = max(to_at, NEW.at)
 WHERE id = (SELECT max(id) FROM crank_uptime) AND pid = NEW.pid AND NEW.at >= from_at AND NEW.at - to_at <= 120000;
 INSERT INTO crank_uptime (pid, from_at, to_at) SELECT NEW.pid, NEW.at, NEW.at WHERE NOT EXISTS (SELECT 1 FROM crank_uptime
  WHERE id = (SELECT max(id) FROM crank_uptime) AND pid = NEW.pid AND NEW.at >= from_at AND NEW.at - to_at <= 120000);
END;
CREATE TRIGGER crank_uptime_update AFTER UPDATE ON heartbeats
WHEN NEW.process = 'keeper-crank' AND json_valid(NEW.info) AND json_extract(NEW.info, '$.phase') = 'running' BEGIN
 UPDATE crank_uptime SET to_at = max(to_at, NEW.at)
 WHERE id = (SELECT max(id) FROM crank_uptime) AND pid = NEW.pid AND NEW.at >= from_at AND NEW.at - to_at <= 120000;
 INSERT INTO crank_uptime (pid, from_at, to_at) SELECT NEW.pid, NEW.at, NEW.at WHERE NOT EXISTS (SELECT 1 FROM crank_uptime
  WHERE id = (SELECT max(id) FROM crank_uptime) AND pid = NEW.pid AND NEW.at >= from_at AND NEW.at - to_at <= 120000);
END;
