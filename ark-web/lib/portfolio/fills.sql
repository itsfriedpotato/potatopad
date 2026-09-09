/*
 * THE THREE TABLES THE FILL STORE'S SUPABASE DRIVER TALKS TO.
 *
 * Run this once in the Supabase SQL editor, in the SAME project as
 * lib/profile/schema.sql: the driver picks itself off SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY, the same pair the profile store uses, so fills and
 * profiles are one database by construction. lib/portfolio/fills.ts reaches
 * these over PostgREST with no client library, so the column names below ARE the
 * wire format: a rename here is a rename in FillRowJson on the same day.
 *
 * ROW LEVEL SECURITY IS ON AND NO POLICY IS GRANTED, exactly as the profile
 * tables have it. The only writer is the keeper, which holds the service role
 * key and bypasses RLS; leaving RLS off instead would expose every wallet's
 * complete trade history to the anon key that ships in every browser. Reads go
 * through the server, never through the browser's key.
 *
 * 🔴 THE QUANTITIES ARE `text`, NOT `numeric` OR `bigint`, AND THAT IS
 * DELIBERATE. A raw 18dp token amount passes 2^53 at 0.01 of a token, so any
 * path that touches it as a JSON number rounds it, and PostgREST returns
 * `numeric` as a JSON number. Text crosses the wire exactly and `BigInt()` takes
 * it back. Same convention and same reason as `BoardEntry.marketCapUsdc6`.
 */

create table if not exists argus_fills (
  /* 🔴 THE IDEMPOTENCY KEY, AND THE WHOLE OF "SAFE TO KILL AND RESTART".
     `<address>:<txHash>:<logIndex>`, lowercase, built by `fillKey` in
     lib/portfolio/fills.ts. The keeper re-walks any window it was killed inside,
     so every row it writes is written again, and an upsert on this key is what
     stands between that and a doubled cost basis.

     THE ADDRESS IS IN THE KEY AND MUST STAY THERE. A swap contributes one row,
     but a token transfer is ONE log that moves TWO wallets' balances, so a key
     of transaction plus log index alone would let the recipient's row overwrite
     the sender's. */
  fill_key        text primary key,

  /* Lowercase 0x wallet. The driver lowercases on every read and write, so a
     checksummed address and a lowercase one are one ledger. */
  address         text not null,
  /* Lowercase 0x token. Same rule. */
  token           text not null,

  block           bigint not null,
  tx_hash         text   not null,
  log_index       integer not null,

  /* 'buy' | 'sell' | 'transfer-in' | 'transfer-out'. Not an enum type: adding a
     kind to a Postgres enum needs a migration, and the union in basis.ts is the
     authority. A check constraint keeps a typo out without freezing the set. */
  kind            text not null
                  check (kind in ('buy', 'sell', 'transfer-in', 'transfer-out')),

  /* Token base units, magnitude, as a decimal string. See the header. */
  qty_raw         text not null,
  /* The quote leg in 6dp USDC, magnitude, as a decimal string.

     NEVER NATIVE 18dp. On Arc the gas token IS USDC and the native 18dp balance
     and the 6dp ERC-20 view are one balance exactly 1e12 apart. A native figure
     written here is a cost basis a trillion times too large, and nothing
     downstream would notice. */
  usdc6           text not null,
  /* What the row executed at, in the board's priceUsdc6X18 convention.
     Redundant with the two legs and kept anyway: it is the only field a reader
     auditing one row by eye can check, and for a receipt-priced arrival it is
     the only record of where the estimate came from. */
  price_usdc6_x18 text not null,

  /* 'swap-v3' | 'swap-v4' | 'transfer'. What produced the row. Nothing writes
     'transfer' today, and argus_fill_checkpoints.sources is where a page learns
     that so it can say transfers are not indexed. */
  source          text not null check (source in ('swap-v3', 'swap-v4', 'transfer')),

  /* 🔴 HOW THE WALLET WAS DECIDED, AND THE LIMIT OF THE WHOLE LEDGER.
     'tx-sender' means the address is the EOA that SUBMITTED the transaction,
     because a swap log names a router and never a trader. That is the trader for
     an ordinary person and it is NOT the trader for an aggregator, a relayer or
     a smart-contract wallet, where this row puts one party's fill on another
     party's basis. Stored per row so the limit lives in the data. */
  account_source  text not null check (account_source in ('tx-sender', 'unknown')),

  /* The block's own timestamp when the endpoint sent one. Null rather than
     estimated from block cadence. */
  ts_sec          bigint,

  created_at      timestamptz not null default now()
);

/* The read path is "one wallet's ledger, oldest first", and without this it is a
   sequential scan of every fill on the pad. The token column is in the index so
   the narrowed read - one wallet in one launch - is served by it too. */
create index if not exists argus_fills_address_block
  on argus_fills (address, token, block, log_index);

/* For a per-token sweep: how many rows a launch has, and re-reading a window
   after a reorg. */
create index if not exists argus_fills_token_block
  on argus_fills (token, block);

create table if not exists argus_fill_checkpoints (
  /* Lowercase token address. PER TOKEN AND NOT ONE GLOBAL BLOCK: two launches
     deployed months apart say nothing about each other's progress, and a single
     global checkpoint would either re-walk the old ones forever or declare the
     new ones complete before they were read. */
  token         text primary key,

  /* The FIRST block covered, inclusive. A basis is only as old as this, and a
     page must not say "since launch" unless it matches the token's own
     deployment block. */
  from_block    bigint not null,
  /* The LAST block read AND WRITTEN, inclusive.

     🔴 IT NEVER GOES PAST THE SEALED HEAD. A checkpoint written over blocks that
     can still be reorganised leaves a fill behind it that no later run
     revisits, and a fill for a trade that never happened is a cost basis that is
     wrong forever. The keeper stops at head minus SEAL_BLOCKS. */
  through_block bigint not null,

  /* What was actually indexed over that span: text[] of the same values
     argus_fills.source allows. '{swap-v3}' or '{swap-v4}' today. A page reading
     a basis whose sources do not include 'transfer' must say transfers are not
     indexed rather than implying a complete history. */
  sources       text[] not null default '{}',

  fills          integer not null default 0,
  /* 🔴 SWAPS SEEN AND DROPPED BECAUSE THE SUBMITTER COULD NOT BE RESOLVED.
     A fill needs a wallet and there is no honest fallback, so the row is not
     written. Counted here rather than discarded: without this number a short
     ledger is indistinguishable from a complete one. */
  unattributed   integer not null default 0,
  /* 🔴 SWAPS THAT WERE THE PROTOCOL MOVING ITS OWN MONEY: a tax swap-back or a
     fee crank sent to the token itself. The submitter is whoever pressed the
     button, not somebody who chose to trade, so writing it as a fill would build
     a large phantom cost basis on a keeper's wallet out of tokens it never
     owned. lib/trades.ts measured 10.4% of live v4 rows landing here. */
  protocol_moves integer not null default 0,

  /* timestamptz, NOT timestamp. A zone-less string parses as local time and the
     same row then reads as a different instant on two machines - the trap
     argus_profiles.username_set_at already carries. */
  updated_at    timestamptz not null default now()
);

/* ONE ROW, FOREVER, at id 'pnl'. A table rather than a settings row so it can be
   read with the same driver as everything else, and a primary key rather than an
   append log because nothing wants the history of a heartbeat - it wants the
   last one.

   🔴 THIS TABLE IS THE ANSWER TO A KNOWN, PAINFUL PROBLEM ON THIS PROJECT. The
   fee keeper runs dry silently and the tier keeper has never run at all, and in
   both cases the surface above them kept rendering as though it had. A page
   folds this and the checkpoints through `keeperHealth` and says "PnL as of
   <time>", or says the indexer has never run, rather than implying live data. */
create table if not exists argus_keeper_heartbeat (
  id                   text primary key,

  last_run_started_at  timestamptz,
  /* NULL MEANS IT HAS NEVER FINISHED A RUN. Not "recently": never. */
  last_run_finished_at timestamptz,

  /* Chain head as the last run saw it, and the newest block the keeper was
     allowed to write through. Both, because staleness must be computable in
     BLOCKS: a keeper looping every minute against a chain it cannot read keeps
     its timestamp fresh forever while the checkpoints stand still. */
  head_block           bigint not null default 0,
  safe_head_block      bigint not null default 0,

  tokens               integer not null default 0,
  errors               integer not null default 0,

  /* Which driver wrote it. A heartbeat claiming a Supabase run while the page
     reads a file, or the reverse, is the misconfiguration this column catches. */
  driver               text not null default 'file' check (driver in ('supabase', 'file'))
);

alter table argus_fills             enable row level security;
alter table argus_fill_checkpoints  enable row level security;
alter table argus_keeper_heartbeat  enable row level security;
