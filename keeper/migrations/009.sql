-- Historical crawler state is not a verified launch registry or sender journal.
CREATE TABLE legacy_imports (
 kind TEXT PRIMARY KEY, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
 records INTEGER NOT NULL, imported_at INTEGER NOT NULL, payload TEXT NOT NULL
) STRICT;
