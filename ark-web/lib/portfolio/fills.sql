/*
 * THE FOUR TABLES AND ONE VIEW THE FILL STORE'S SUPABASE DRIVER TALKS TO.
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
 *
 * 🔴 `create table if not exists` IS NOT IDEMPOTENT FOR SCHEMA CHANGES, AND
 * ADDING A COLUMN TO A DEFINITION BELOW DOES NOTHING ON ITS OWN.
 *
 * If the table already exists the WHOLE statement is skipped, new column and
 * all. The file still reads as correct, still runs without error, and the
 * keeper then dies on `PGRST204: Could not find the '<column>' column`.
 *
 * WHAT MAKES THIS WORTH A RULE RATHER THAN A PATCH is where it hides. It is
 * invisible on a fresh database, which is exactly where a migration gets
 * tested, and it only bites installs that already have data, which is every
 * real one. It cost a live keeper on 2026-09-10, on `last_snapshot_day`.
 *
 * SO: every column added to an EXISTING table needs its own
 * `alter table ... add column if not exists` in the MIGRATIONS block at the
 * bottom, BESIDE the definition above and never instead of it. The definition
 * serves a fresh install, the alter serves an upgrade, and both must land. Keep
 * the two spellings of a column identical - they are one column written twice,
 * and a type that drifts between them is the next version of this bug.
 *
 * The same applies to a VIEW whose column list changes: `create or replace
 * view` refuses to alter the shape of an existing view and needs a `drop view`
 * first. `argus_fill_wallets` is one column and stable, so it does not need one
 * today.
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
  /* 🔴 DOLLARS. 6dp USDC, magnitude, as a decimal string.

     NEVER NATIVE 18dp. On Arc the gas token IS USDC and the native 18dp balance
     and the 6dp ERC-20 view are one balance exactly 1e12 apart. A native figure
     written here is a cost basis a trillion times too large, and nothing
     downstream would notice.

     AND NEVER AN 18dp QUOTE LEG, which is the same error arriving from the other
     side. Portal #6 records a quote per launch and seven of its launches trade
     against 18dp ARGUS, so their pools report a quote leg in ARGUS wei. This
     column holds the COMPOSED dollar value of that leg, priced at the row's own
     block, and the five quote_* columns below are the record of how. On a
     USDC-quoted launch the composition is the identity and this column is
     exactly what it always was. */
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

  /* 🔴 WHERE THIS ROW'S DOLLARS CAME FROM. Five columns, all nullable, and the
     nullability is a statement rather than a convenience: every row written
     before these existed is USDC-quoted, because that is all the keeper would
     index, and null here means "written before the keeper recorded its
     provenance" rather than "no quote". They are NOT backfilled for that reason.

     quote_raw is the amount the pool actually reported, in the quote asset's own
     base units - the honest primary fact of the row. usdc6 above is a
     COMPOSITION of it and a rate, and a composition is only ever as good as the
     rate that made it, so this is what a re-priced index could be rebuilt from
     without re-walking the chain. It is also what makes one row auditable:

       usdc6 = quote_raw * quote_price_usdc6_x18 / 10^quote_decimals / 10^18

     quote_price_block is the load-bearing one. A composed figure built from a
     rate observed 400 blocks earlier is historical and honest; one built from
     head's rate is "converting history at today's rate", which this repository
     has refused three times and which is not a small error here - ARGUS was
     measured at $0.00047 on block 20,258,435 and $0.00194 on block 20,683,668, a
     factor of 4.1 across the span the alt-quoted launches live in. A reader can
     only tell the two apart if the row says which block the rate is from. It is
     never greater than `block`.

     text for the amounts and the price, for the 2^53 reason in the header:
     PostgREST returns numeric as a JSON number and would round them. */
  quote_raw             text,
  quote_asset           text,
  quote_decimals        smallint,
  quote_price_usdc6_x18 text,
  quote_price_block     bigint,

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

/* Every wallet the fills index has seen. The snapshot pass's universe, and
   therefore the bound on the whole cash series: a wallet absent here gets no
   history at all.

   🔴 `security_invoker = true` IS THE LOAD-BEARING LINE AND IT MUST NOT BE
   DROPPED. A Postgres view runs with its OWNER's rights by default, which means
   it reads straight through the row level security on argus_fills. Supabase
   grants select on public objects to the anon role that ships in every browser,
   so a view without this setting is a public listing of every wallet that has
   ever traded on the pad - handing out exactly what RLS on the table underneath
   was turned on to withhold. With it, the view is subject to the caller's own
   RLS, so anon gets nothing and only the service role key can read it.

   MEASURED, NOT ASSUMED. On Postgres 16.13, with an `anon` role granted select
   on public objects the way Supabase grants it: through this view anon reads 0
   rows, and through an otherwise identical view WITHOUT the setting it reads
   the wallet addresses outright. The service role reads everything either way,
   so the setting costs the keeper nothing and is the only thing standing
   between a browser key and the list.

   Requires Postgres 15 or newer, which every current Supabase project is on. If
   this errors, do NOT create the view without the setting: page
   `argus_fills?select=address` from the driver instead and dedupe there. */
create or replace view argus_fill_wallets
  with (security_invoker = true)
  as select distinct address from argus_fills;

/* ONE WALLET'S USDC ON ONE DAY.

   🔴 THE ONE SERIES HERE THAT CANNOT BE BACKFILLED, WHICH IS WHY IT IS WRITTEN
   DAILY RATHER THAN DERIVED. Everything else in this file comes out of swap logs
   that are still on chain, so a walk can reconstruct it whenever somebody asks.
   This cannot: on Arc the gas token IS USDC, so a wallet's cash moves by
   transfers and by gas as well as by trading, the fills index only ever sees the
   USDC leg of a swap, and eth_getBalance answers for the current block. A day
   that goes unsampled is gone. Every day the keeper does not run is a permanent
   hole in somebody's chart.

   🔴 A FAILED READ WRITES NO ROW. Never a zero. Absent means "we did not look";
   zero means "they held nothing". A chart that draws a cliff to the floor
   because an RPC hiccuped is worse than one with a visible break, and it is the
   same discipline as BalanceSweep.nativeUsdc6 being null rather than 0.

   IT IS A SAMPLE, NOT A CLOSE. The keeper reads whenever it happens to run, so
   `block` and `ts_sec` are stored: a reader can then see an 03:00 sample beside
   a 23:00 one instead of assuming a daily boundary. */
create table if not exists argus_wallet_cash_daily (
  /* `<address>:<day>`, lowercase, built by `snapshotKey`. The keeper is
     restarted, double-run and caught mid-pass, so a second write for one wallet
     on one day must UPDATE rather than append: two rows for a day would draw a
     vertical segment through the chart. */
  snapshot_key text primary key,

  /* Lowercase 0x wallet. */
  address      text not null,
  /* `YYYY-MM-DD`, UTC.

     🔴 UTC AND NEVER LOCAL. The day is half the key, so a keeper on a laptop in
     one zone and a keeper on Railway in UTC would disagree about which day a
     23:30 sample belongs to and would either write two rows for it or silently
     overwrite each other. `date` rather than text so Postgres enforces the shape
     and orders it correctly; PostgREST returns it as `YYYY-MM-DD`, which is what
     CashSnapshot.day expects. */
  day          date not null,

  /* The balance in 6dp USDC, as a decimal string.

     🔴 CONVERTED FROM A NATIVE 18dp eth_getBalance WITH toUsdc6, and never read
     off the ERC-20 view at 0x3600. The two are ONE balance exactly 1e12 apart,
     so the scale error here is a chart a trillion times too tall and nothing
     downstream could notice. `text` for the reason in the header. */
  usdc6        text not null,

  /* The block the balance was read at, so a row is auditable against the chain
     rather than only against the keeper. */
  block        bigint not null,
  ts_sec       bigint not null,

  created_at   timestamptz not null default now()
);

/* The read path is "one wallet's series, oldest first". */
create index if not exists argus_wallet_cash_daily_address_day
  on argus_wallet_cash_daily (address, day);

/* And the keeper's own question: who already has a row for today. Without this
   the daily skip check is a sequential scan that grows with every day stored. */
create index if not exists argus_wallet_cash_daily_day
  on argus_wallet_cash_daily (day);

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

  /* 🔴 THE LAST DAY A SNAPSHOT PASS COMPLETED, A SEPARATE FACT FROM
     last_run_finished_at. The two passes fail independently: a keeper walking
     logs happily while every balance read is refused leaves a fresh run
     timestamp sitting over a cash series that stopped days ago. Null means no
     snapshot pass has ever finished, which is the state where a cash chart must
     not be drawn at all. */
  last_snapshot_day    date,
  /* Wallets sampled on that day, and reads that were refused. The refusals ARE
     the gaps - those wallets have no row for the day - so this is what lets an
     operator tell a quiet day from a failing endpoint. */
  snapshot_wallets     integer not null default 0,
  snapshot_failures    integer not null default 0,

  /* Which driver wrote it. A heartbeat claiming a Supabase run while the page
     reads a file, or the reverse, is the misconfiguration this column catches. */
  driver               text not null default 'file' check (driver in ('supabase', 'file'))
);

/* ==========================================================================
   MIGRATIONS

   🔴 EVERY COLUMN ADDED TO A TABLE THAT ALREADY SHIPPED GOES HERE, and the
   reason is at the top of this file: `create table if not exists` skips the
   whole statement on an existing table, so a column added only to a definition
   above reaches a fresh install and never reaches a real one.

   These run AFTER the creates on purpose. `add column if not exists` needs the
   table to exist, so on a fresh database the create above makes it and each
   alter here is a no-op. On an upgrade the create is the no-op and these do the
   work. Both paths land the same schema, which is the whole point.

   Every one of these is a no-op when the column is already there, so this file
   stays safe to re-run in full. Append, never edit: an alter that has already
   run somewhere cannot be taken back by changing it here.

   VERIFIED BOTH WAYS on Postgres 16.13, because a migration that is only ever
   tested on an empty database is how this bug shipped in the first place:
     - fresh install, empty database: creates build the tables, every alter
       below is a skip, exit 0;
     - upgrade from the schema that shipped before these columns, WITH ROWS IN
       IT: every `create table` reports "already exists, skipping" - which is
       the defect, visible - and these alters are what actually add the columns.
       The existing rows survive and read as never-sampled;
     - a third consecutive run changes nothing and exits 0.
   ========================================================================== */

/* 2026-09-09. Added when the keeper learned to tell a tax swap-back from a
   trade. `not null default 0` fills existing checkpoints with 0, which reads as
   "none counted" - true of rows written before the counting existed. */
alter table argus_fill_checkpoints
  add column if not exists protocol_moves integer not null default 0;

/* 2026-09-10. The snapshot half of the heartbeat.

   THIS IS THE ONE THAT BIT. `argus_keeper_heartbeat` already existed from the
   first install, so the create above was skipped and these three columns never
   appeared; the keeper died on PGRST204 mid-pass.

   `last_snapshot_day` is deliberately NULLABLE, and existing rows getting NULL
   is correct rather than merely convenient: null means no snapshot pass has
   ever finished, which is exactly true of a heartbeat written before this
   feature existed. The two counters default to 0 under the same reading. */
alter table argus_keeper_heartbeat
  add column if not exists last_snapshot_day date;
alter table argus_keeper_heartbeat
  add column if not exists snapshot_wallets integer not null default 0;
alter table argus_keeper_heartbeat
  add column if not exists snapshot_failures integer not null default 0;

/* 2026-09-13. Where a row's dollars came from, added when the keeper stopped
   refusing launches quoted in anything but USDC.

   🔴 UNTIL THESE FIVE EXIST THE KEEPER INDEXES USDC-QUOTED LAUNCHES ONLY, which
   is exactly what it did before, and it says so in its own run banner. It probes
   for `quote_asset` once per run rather than assuming - see `quoteProvenance` in
   lib/portfolio/fills.ts - because the alternative on an unmigrated table is a
   400 on the WHOLE batch for one unknown key, which would stop the ~194 USDC
   launches indexing too.

   ALL NULLABLE, AND EXISTING ROWS ARE NOT BACKFILLED. Every row written before
   this is USDC-quoted by construction, and null reads as "written before the
   keeper recorded its provenance" - which is true of them - rather than as a
   claim about the quote. Backfilling them with USDC would be inventing a record
   of a decision nothing made.

   No index on these. Nothing queries by quote: the read paths are by wallet and
   by token, and both are already served. */
alter table argus_fills add column if not exists quote_raw             text;
alter table argus_fills add column if not exists quote_asset           text;
alter table argus_fills add column if not exists quote_decimals        smallint;
alter table argus_fills add column if not exists quote_price_usdc6_x18 text;
alter table argus_fills add column if not exists quote_price_block     bigint;

/* ==========================================================================
   ROW LEVEL SECURITY

   Last, so a table created above is covered in the same run. Enabling RLS twice
   is a no-op, so this is safe to re-run like everything else here.
   ========================================================================== */

alter table argus_fills                enable row level security;
alter table argus_fill_checkpoints     enable row level security;
alter table argus_wallet_cash_daily    enable row level security;
alter table argus_keeper_heartbeat     enable row level security;

/* argus_fill_wallets is a VIEW and takes no RLS of its own. Its
   `security_invoker = true` is what subjects it to argus_fills' policy, which is
   to say to no policy at all outside the service role. See the note above it. */
