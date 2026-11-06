-- Hand-off fixes (2026-10-07), finding H-2: an append-only audit line for every operator action that
-- changes keeper state directly (today: clearing a p9-reorg-loop alert after review). Request-style
-- commands (lane-resume, registry-quarantine) already keep their own rows with operator and reason.
CREATE TABLE operator_audit (
 id       INTEGER PRIMARY KEY,
 at       INTEGER NOT NULL,
 action   TEXT    NOT NULL CHECK (length(action) >= 1),
 subject  TEXT    NOT NULL CHECK (length(subject) >= 1),
 operator TEXT    NOT NULL CHECK (length(operator) >= 1),
 reason   TEXT    NOT NULL CHECK (length(reason) >= 8),
 detail   TEXT    NOT NULL DEFAULT '{}'
) STRICT;
CREATE TRIGGER operator_audit_no_update BEFORE UPDATE ON operator_audit BEGIN SELECT RAISE(ABORT, 'operator_audit is append-only'); END;
CREATE TRIGGER operator_audit_no_delete BEFORE DELETE ON operator_audit BEGIN SELECT RAISE(ABORT, 'operator_audit is append-only'); END;
