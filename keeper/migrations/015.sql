-- H22c (M's ruling, 2026-10-06c): H22a's quarantine extends to Portal 9. When the canonical chain
-- replaces or removes a persisted P9 launch, the keeper quarantines THAT launch (no discovery-driven
-- work, targets, monitor-derived actions or sends for it), raises a critical alert, and keeps P9
-- discovery and every other P9 launch running. Nothing about the launch is deleted: its holders,
-- holder scan, group schedule, epoch cursor, monitor state and journal rows stay, and its
-- p9_launches row (the registry position the canonical chain no longer agrees with) is MOVED here
-- verbatim in `record`, so the position can hold the canonical launch.
-- A token is quarantined while any of its rows has cleared_at NULL. Clear requests share
-- registry_quarantine_clears (013) with module = 'p9'.
CREATE TABLE p9_quarantine (
 id             INTEGER PRIMARY KEY,
 portal         TEXT    NOT NULL,
 idx            INTEGER NOT NULL CHECK (idx >= 0),
 token          TEXT    NOT NULL CHECK (token = lower(token) AND length(token) = 42),
 cause          TEXT    NOT NULL CHECK (cause IN ('replaced', 'removed', 'moved')),
 replaced_by    TEXT,
 block          INTEGER NOT NULL CHECK (block >= 0),
 block_hash     TEXT    NOT NULL,
 record         TEXT    NOT NULL,
 detail         TEXT    NOT NULL,
 quarantined_at INTEGER NOT NULL,
 cleared_at     INTEGER,
 cleared_by     INTEGER,
 CHECK ((cleared_at IS NULL) = (cleared_by IS NULL))
) STRICT;
CREATE INDEX p9_quarantine_active ON p9_quarantine(token) WHERE cleared_at IS NULL;
