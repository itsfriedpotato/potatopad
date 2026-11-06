-- H22a (M's ruling, 2026-10-06): when a reorg replaces or removes a P6/P7 launch, the keeper
-- does not delete that launch's state. It quarantines that one launch (no new targets, no sends,
-- no observations), raises a critical alert, and keeps cranking every other launch.
-- The registry position the canonical chain no longer agrees with is MOVED here from
-- registry_positions, so enumeration can continue; nothing about the launch is deleted.
-- A token is quarantined while any of its rows has cleared_at NULL.
CREATE TABLE registry_quarantine (
 id             INTEGER PRIMARY KEY,
 module         TEXT    NOT NULL,
 portal         TEXT    NOT NULL,
 idx            INTEGER NOT NULL CHECK (idx >= 0),
 token          TEXT    NOT NULL,
 cause          TEXT    NOT NULL CHECK (cause IN ('replaced', 'removed', 'moved')),
 replaced_by    TEXT,
 block          INTEGER NOT NULL,
 detail         TEXT    NOT NULL,
 quarantined_at INTEGER NOT NULL,
 cleared_at     INTEGER,
 cleared_by     INTEGER,
 CHECK ((cleared_at IS NULL) = (cleared_by IS NULL)),
 FOREIGN KEY (module, token) REFERENCES launches(module, token)
) STRICT;
CREATE INDEX registry_quarantine_active ON registry_quarantine(module, token) WHERE cleared_at IS NULL;
-- The operator clears a quarantine with a durable REQUEST (scripts/registry-quarantine.ts, keyless,
-- no RPC). The census applies it on its next tail pass only if the launch is live at `idx` again;
-- otherwise it is refused with what was observed. A refused request is never retried.
CREATE TABLE registry_quarantine_clears (
 id           INTEGER PRIMARY KEY,
 module       TEXT    NOT NULL,
 token        TEXT    NOT NULL CHECK (token = lower(token) AND length(token) = 42),
 portal       TEXT    NOT NULL,
 idx          INTEGER NOT NULL CHECK (idx >= 0),
 reason       TEXT    NOT NULL CHECK (length(reason) >= 8),
 operator     TEXT    NOT NULL CHECK (length(operator) >= 1),
 state        TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'applied', 'refused')),
 requested_at INTEGER NOT NULL,
 resolved_at  INTEGER,
 detail       TEXT,
 CHECK ((state = 'pending') = (resolved_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX registry_quarantine_one_clear ON registry_quarantine_clears(module, token) WHERE state = 'pending';
