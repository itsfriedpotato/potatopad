-- GK7 sources and queue are separate from the crank's numeric target IDs.
CREATE TABLE holder_sources (
 source TEXT PRIMARY KEY,token TEXT NOT NULL,payout TEXT NOT NULL,portal TEXT NOT NULL,
 from_block INTEGER NOT NULL,scanned_block INTEGER,block_hash TEXT,
 updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE holder_jobs (
 target TEXT PRIMARY KEY,source TEXT NOT NULL,holder TEXT,kind TEXT NOT NULL,
 action TEXT NOT NULL,observed_block INTEGER NOT NULL,value_usd REAL NOT NULL,
 next_at INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX holder_jobs_due ON holder_jobs(next_at,source,kind);
CREATE TABLE holder_receipts (journal_id INTEGER PRIMARY KEY,processed_at INTEGER NOT NULL) STRICT;
CREATE TABLE holder_observations (
 source TEXT NOT NULL,holder TEXT NOT NULL,amount TEXT NOT NULL,block INTEGER NOT NULL,
 PRIMARY KEY(source,holder)
) STRICT;
