-- Portal 9 canonical discovery, holder scan checkpoints and per-group scheduling.
CREATE TABLE p9_launches (
 portal TEXT NOT NULL,
 launch_index INTEGER NOT NULL CHECK(launch_index >= 0),
 token TEXT NOT NULL UNIQUE,
 pool_id TEXT NOT NULL UNIQUE,
 record TEXT NOT NULL,
 block INTEGER NOT NULL,
 PRIMARY KEY(portal, launch_index)
) STRICT;
CREATE TABLE p9_scans (
 token TEXT PRIMARY KEY,
 block INTEGER NOT NULL CHECK(block >= 0),
 block_hash TEXT NOT NULL
) STRICT;
CREATE TABLE p9_groups (
 token TEXT NOT NULL,
 group_id INTEGER NOT NULL CHECK(group_id IN (0,1)),
 next_block INTEGER NOT NULL CHECK(next_block >= 0),
 reason TEXT NOT NULL,
 PRIMARY KEY(token, group_id)
) STRICT;
CREATE TABLE p9_anchors (name TEXT PRIMARY KEY,block INTEGER NOT NULL,block_hash TEXT NOT NULL) STRICT;
CREATE TABLE p9_epoch_cursors (token TEXT PRIMARY KEY,next_epoch TEXT NOT NULL) STRICT;
-- Signed native value survives rebroadcast/replacement/restart (zero for P9 calls).
ALTER TABLE tx_journal ADD COLUMN value TEXT NOT NULL DEFAULT '0' CHECK(length(value)>0 AND value NOT GLOB '*[^0-9]*');
