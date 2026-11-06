-- Keeper audit step 3a (2026-10-06), phase 1 and 2 fixes.
--
-- A-2 (broadcast truth): `send_attempts` counts broadcasts STARTED, written before the raw leaves the
-- process. `broadcasts` counts broadcasts whose replies were recorded. A row may be written off as
-- 'dropped' (never reached a node) only when its first-ever attempt was refused everywhere; a crash
-- between the send and the record leaves send_attempts > broadcasts, and that row is never dropped.
-- Every row written before this migration may have been sent: it counts as attempted.
ALTER TABLE tx_journal ADD COLUMN send_attempts INTEGER NOT NULL DEFAULT 0 CHECK (send_attempts >= 0);
UPDATE tx_journal SET send_attempts = max(broadcasts, 1);

-- A-1 / H1 (provisional inclusion): an included row is SETTLED once its receipt is confirmed at the
-- configured depth (Arc: at once, it finalises each block as it is served). Until then planners
-- treat its targets as in flight, so an orphaned inclusion cannot be re-planned on another lane
-- while its own raw may still land. Rows written before this migration are settled.
ALTER TABLE tx_journal ADD COLUMN settled INTEGER NOT NULL DEFAULT 1 CHECK (settled IN (0, 1));

-- A-1 / H1 operator path: a 'fill-gap' request re-opens (or, with no journal row there, fills
-- with a 0-value cancel) the wallet nonce named by a firing `nonce-gap` alert. `ack_nonce` is
-- that nonce. 'resume' is H17's request, unchanged.
ALTER TABLE lane_resume_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'resume' CHECK (kind IN ('resume', 'fill-gap'));

-- G-1 / G-2 / G-9 (alert lifecycle). `kind`: an 'event' is announced once and then resolves
-- itself; a 'condition' is re-sent at 15 min, 1 h, 4 h, then daily while it fires, and announced
-- at once when it re-fires or escalates. `sends` counts deliveries in the current firing episode;
-- `sent_severity` is the severity last delivered; `fails` counts per-row delivery refusals (a
-- poison row is parked after 5 and raises its own critical alert).
ALTER TABLE alerts ADD COLUMN kind TEXT NOT NULL DEFAULT 'condition' CHECK (kind IN ('event', 'condition'));
ALTER TABLE alerts ADD COLUMN sends INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alerts ADD COLUMN sent_severity TEXT;
ALTER TABLE alerts ADD COLUMN fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alerts ADD COLUMN parked_at INTEGER;
ALTER TABLE alerts ADD COLUMN resolved_at INTEGER;
UPDATE alerts SET sends = 1, sent_severity = severity WHERE sent_at IS NOT NULL;
-- One-off event rows from before this migration (src/core/alerts/index.ts EVENT_PREFIXES): already
-- announced ones are resolved, so they are never re-sent; unsent ones stay firing and are announced once.
UPDATE alerts SET kind = 'event' WHERE key LIKE 'p9:identity:%' OR key LIKE 'silent-noop:%' OR key LIKE 'reverted:%'
  OR key LIKE 'holders:%' OR key LIKE 'oldest-target%' OR key LIKE 'p9-receipt:%';
UPDATE alerts SET state = 'resolved', resolved_at = sent_at WHERE kind = 'event' AND state = 'firing' AND sent_at IS NOT NULL;
CREATE INDEX alerts_firing ON alerts (state) WHERE state = 'firing';
