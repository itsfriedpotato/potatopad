-- Keeper audit-final run B16 (2026-10-30), item 2(c) (Andrew round 7, AF-334): the factory scan keeps one cursor per
-- dexFactories entry (p9_anchors `factory:<factory>`, and `factory-backfill:<factory>` for the one-time read below the
-- Portal 9 deployment block) and records every pool the factory creates, whatever its tokens, so a launch found later
-- already has its markPool candidates (they are the rows naming it). p9_pool_candidates (006) keeps the rows the old
-- per-launch scan wrote; both are read as candidates.
CREATE TABLE p9_factory_pools (
 pool TEXT PRIMARY KEY,
 factory TEXT NOT NULL,
 token0 TEXT NOT NULL,
 token1 TEXT NOT NULL,
 event_block INTEGER NOT NULL CHECK(event_block >= 0)
) STRICT;
CREATE INDEX p9_factory_pools_token0 ON p9_factory_pools(token0);
CREATE INDEX p9_factory_pools_token1 ON p9_factory_pools(token1);
CREATE INDEX p9_factory_pools_factory ON p9_factory_pools(factory, event_block);
