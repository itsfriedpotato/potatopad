-- Raw event evidence is canonical only after the crawler's hash checks.
CREATE TABLE ledger_heads (
 stream TEXT PRIMARY KEY, block INTEGER NOT NULL, hash TEXT NOT NULL,
 seed_block INTEGER NOT NULL, seed_hash TEXT NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE ledger_logs (
 stream TEXT NOT NULL, tx TEXT NOT NULL, idx INTEGER NOT NULL,
 block INTEGER NOT NULL, hash TEXT NOT NULL, emitter TEXT NOT NULL,
 topic TEXT NOT NULL, payload TEXT NOT NULL,
 PRIMARY KEY(stream,tx,idx)
) STRICT;
CREATE INDEX ledger_logs_block ON ledger_logs(stream,block);
CREATE TABLE ledger_bindings (
 emitter TEXT PRIMARY KEY, kind TEXT NOT NULL, token TEXT NOT NULL,
 quote TEXT NOT NULL, parent TEXT, detail TEXT NOT NULL,
 checked_block INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE ledger_candidates (
 emitter TEXT PRIMARY KEY, next_at INTEGER NOT NULL, error TEXT,
 attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
