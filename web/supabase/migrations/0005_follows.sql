-- Wallet-to-wallet follows.
--
-- A connected wallet (follower) follows a creator (followee). Both are stored
-- lowercased 0x... addresses. Plain text columns with NO foreign key to profiles:
-- a followee is very often a wallet that has never posted or claimed a profile,
-- so an FK would make the first follow of a fresh creator fail. This mirrors the
-- FK-free address columns already used by holdings_snapshots / qualifying_tokens
-- in 0001. The API talks to this table only through the service_role key.

create table if not exists follows (
  follower_address text not null,                 -- lowercased 0x..., the wallet doing the following
  followee_address text not null,                 -- lowercased 0x..., the creator being followed
  created_at       timestamptz not null default now(),
  primary key (follower_address, followee_address),
  -- You cannot follow yourself. Addresses are normalized lowercase server-side
  -- before insert, so this raw text compare is exact (no 0xAbC vs 0xabc gap).
  check (follower_address <> followee_address)
);

-- Follower counts read by followee; "who someone follows" reads by follower.
create index if not exists follows_followee_idx on follows (followee_address);
create index if not exists follows_follower_idx on follows (follower_address);

-- No policies => anon/public get nothing; only the server's service_role (which
-- bypasses RLS) can read/write. Matches every table in 0001 / 0002.
alter table follows enable row level security;
