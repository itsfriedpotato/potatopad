/*
 * THE TWO TABLES THE SUPABASE DRIVER TALKS TO.
 *
 * Run this once in the Supabase SQL editor, then set SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY. lib/profile/store.ts reaches them over PostgREST
 * with no client library, so the column names below ARE the wire format: a
 * rename here is a rename in ProfileRow on the same day.
 *
 * ROW LEVEL SECURITY IS ON AND NO POLICY IS GRANTED. That is deliberate. The
 * only writer is the server route, which holds the service role key and
 * bypasses RLS; leaving RLS off instead would expose both tables to the anon
 * key that ships in every browser. There is nothing here a reader needs
 * directly, because the profile API is the read path.
 */

create table if not exists argus_profiles (
  /* Lowercase 0x address. The driver lowercases on every read and write, so a
     checksummed address and a lowercase one are one profile. */
  address         text primary key,

  /* The claimed name, canonical form: lowercase, trimmed, at least one hyphen.
     Unique so two wallets cannot hold one name. Null when nothing is claimed
     and the derived name still stands, and null is not unique-constrained in
     Postgres, so any number of profiles may have no name at all. */
  username        text unique,
  /* When the username last CHANGED, for the 24 hour cooldown.
     timestamptz, NOT timestamp: cooldownRemainingMs parses a zone-less string
     as local time, so the same row would yield a different cooldown on two
     machines. */
  username_set_at timestamptz,

  bio             text,
  /* ipfs://<cid> only. Never a gateway URL. */
  avatar_url      text,

  /* Written ONLY by app/api/auth/x/callback, after X itself confirmed the
     account in an OAuth 2 exchange. Lowercase, no leading @. Null and false
     until a wallet connects X; the signed edit path carries these columns
     through untouched and can never set them. See lib/profile/x.ts. */
  x_handle        text,
  x_verified      boolean not null default false,
  x_followers     integer,

  is_private      boolean not null default false,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

/* Case-insensitive uniqueness as well as exact. The route normalises before it
   writes, so this is a backstop against a future writer that forgets. */
create unique index if not exists argus_profiles_username_lower
  on argus_profiles (lower(username));

/* ONE X ACCOUNT, ONE PROFILE. The callback reads the holder and refuses before
   it writes, and that is a read followed by a write: two callbacks racing for
   one handle both pass it. This index is what actually decides, and Postgres
   raises a duplicate key rather than letting the second write land.

   Nulls are not unique-constrained in Postgres, so every profile that has not
   connected X is unaffected however many of them there are. Adding this to a
   table that ALREADY has two rows sharing a handle fails until one is cleared,
   which is the correct failure: the constraint is telling the truth about the
   data. The file driver in ./store.ts has no index and no equivalent, so on a
   laptop the read-then-write check is the whole of the enforcement. */
create unique index if not exists argus_profiles_x_handle_lower
  on argus_profiles (lower(x_handle));

create table if not exists argus_profile_nonces (
  nonce      text primary key,
  /* The wallet the nonce was issued to, lowercase. A nonce is not a bearer
     token: checkNonce refuses one presented by any other address. */
  address    text not null,
  /* Single use. The burn is a conditional update filtered on used = false, so
     Postgres decides which of two racing requests wins. */
  used       boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists argus_profile_nonces_created_at
  on argus_profile_nonces (created_at);

alter table argus_profiles        enable row level security;
alter table argus_profile_nonces  enable row level security;
