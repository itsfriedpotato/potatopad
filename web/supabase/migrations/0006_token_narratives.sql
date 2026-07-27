-- Operator-curated token narratives.
--
-- A one-line "narrative" (short description) an allowlisted admin (the treasury
-- wallet) attaches to any token, shown on the Trending Now cards. The token
-- address is a lowercased 0x... string and is the primary key: one narrative per
-- token, upserted on save. Plain text column with NO foreign key to any token
-- table — tokens live on-chain, not in Postgres — mirroring the FK-free address
-- columns in 0001 / 0005. The API talks to this table only through the
-- service_role key.

create table if not exists token_narratives (
  token_address text primary key,                 -- lowercased 0x..., the token described
  narrative     text not null,                    -- the one-line narrative shown on cards
  updated_by    text,                             -- lowercased 0x... admin wallet that last wrote it
  updated_at    timestamptz not null default now()
);

-- No secondary index needed: token_address is the primary key, so its lookup is
-- already backed by the PK index (unlike 0005, whose composite PK left the
-- single-column reads unindexed).

-- No policies => anon/public get nothing; only the server's service_role (which
-- bypasses RLS) can read/write. Matches every table in 0001 / 0002 / 0005.
alter table token_narratives enable row level security;
