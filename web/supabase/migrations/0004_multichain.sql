-- Multi-chain support: chain-key the two tables whose primary key is a TOKEN
-- address.
--
-- Token addresses are only unique WITHIN a chain. The same address can exist on
-- both Robinhood (4663) and Arc (5042002) -- and with CREATE2 launches off a
-- deterministic salt that is not merely theoretical -- so `token_address` alone
-- is no longer a valid primary key. Without this, the second chain's row would
-- collide with the first's and silently overwrite a creator's description or a
-- token's reward eligibility.
--
-- Deliberately NOT migrated: profiles, posts, votes, post_edits, reward_rounds,
-- reward_winners, admin_actions, feedback_nonces, holdings_snapshots. Those are
-- keyed by WALLET address or by content id. A wallet is the same identity on
-- every chain, so adding a chain column there would fragment one person's
-- profile and voting history across chains for no benefit.
--
-- Existing rows backfill to 4663 via the column default, so nothing is lost and
-- every current lookup keeps resolving.

-- ------------------------------------------------------- token_descriptions
alter table token_descriptions
  add column if not exists chain_id integer not null default 4663;

do $$
begin
  -- Swap the primary key from (token_address) to (chain_id, token_address).
  -- Guarded so re-running the migration is a no-op.
  if exists (
    select 1 from pg_constraint
    where conname = 'token_descriptions_pkey'
      and conrelid = 'token_descriptions'::regclass
      and array_length(conkey, 1) = 1
  ) then
    alter table token_descriptions drop constraint token_descriptions_pkey;
    alter table token_descriptions
      add constraint token_descriptions_pkey primary key (chain_id, token_address);
  end if;
end $$;

-- The creator-profile lookup is per chain now ("coins this wallet planted on
-- Arc"), so the index leads with chain_id.
drop index if exists token_descriptions_creator_idx;
create index if not exists token_descriptions_chain_creator_idx
  on token_descriptions (chain_id, creator_address);

-- --------------------------------------------------------- qualifying_tokens
alter table qualifying_tokens
  add column if not exists chain_id integer not null default 4663;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'qualifying_tokens_pkey'
      and conrelid = 'qualifying_tokens'::regclass
      and array_length(conkey, 1) = 1
  ) then
    alter table qualifying_tokens drop constraint qualifying_tokens_pkey;
    alter table qualifying_tokens
      add constraint qualifying_tokens_pkey primary key (chain_id, address);
  end if;
end $$;

-- The eligibility cron filters "which tokens on chain X qualify".
create index if not exists qualifying_tokens_chain_qualifies_idx
  on qualifying_tokens (chain_id, qualifies);
