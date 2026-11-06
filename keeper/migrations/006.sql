-- Factory event observations are queued atomically with per-token scan anchors.
-- Keeping a candidate across restarts prevents a scanned-but-not-sent pool loss.
CREATE TABLE p9_pool_candidates (
 token TEXT NOT NULL,
 pool TEXT NOT NULL,
 factory TEXT NOT NULL,
 event_block INTEGER NOT NULL CHECK(event_block >= 0),
 PRIMARY KEY(token,pool)
) STRICT;
