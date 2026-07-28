-- Sticky "ever-crossed-the-bond-tick" set for curve tokens.
--
-- A curve token "migrates" the instant its pool price crosses the bond tick, but
-- the on-chain `bonded` latch (PotatoCurvePad.bond) only sticks if someone calls
-- it WHILE price is still above that tick. A token that crosses for a moment and
-- retraces before the keeper latches it can never be latched again (bond() reverts
-- forever), yet it HAS migrated. This table is the durable, off-chain memory of
-- that fact: once a token is written here it is Migrated permanently and is never
-- unmarked, which is what makes the UI badge sticky-forever and retroactive.
--
-- token_address is a lowercased 0x... string and the primary key (one row per
-- token, idempotent INSERT ... ON CONFLICT DO NOTHING). Plain text column with NO
-- foreign key to any token table — tokens live on-chain, not in Postgres —
-- mirroring the FK-free address columns in 0001 / 0005 / 0006. The API talks to
-- this table only through the service_role key.

create table if not exists migrated_tokens (
  token_address text primary key,                 -- lowercased 0x..., the crossed token
  crossed_at    timestamptz not null default now(), -- when we first recorded the crossing
  source        text                              -- how it was detected: bonded | bondable | maxtick | bonded-event | override | manual
);

-- No secondary index needed: token_address is the primary key, so its lookup is
-- already backed by the PK index (same reasoning as 0006).

-- No policies => anon/public get nothing; only the server's service_role (which
-- bypasses RLS) can read/write. Matches every table in 0001 / 0002 / 0005 / 0006.
alter table migrated_tokens enable row level security;
