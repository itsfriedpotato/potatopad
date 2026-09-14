# pnl-keeper

Walks every Argus launch's swap logs and writes one row per wallet per fill, so a
profile page can show PnL by reading rows instead of reading the chain.

## Why it is a process

Arc produces about 2 blocks a second and every Arc endpoint caps `eth_getLogs` at
10,000 blocks, refusing a wider request outright rather than truncating it. One
day of one token's history is ~171,000 blocks, about 19 requests. A wallet's
history is that times every launch it has touched.

So PnL cannot be computed inside a page render, and a basis computed over only the
window a render could afford is not an approximation. It is a false statement: the
recent window holds the sells and misses the buys, so it prints a loss nobody took.
This writes the whole ledger out of band and a page reads it.

## Run it

```
npx tsx tools/pnl-keeper/index.ts                       # every launch, resume from checkpoints
npx tsx tools/pnl-keeper/index.ts --loop 300            # forever, a pass every 5 minutes
npx tsx tools/pnl-keeper/index.ts --token 0xABC --windows 2 --dry-run --verbose
```

| flag | |
| --- | --- |
| `--token <addr[,addr]>` | only these launches. Default: every launch on the board |
| `--from <block>` | start here instead of the checkpoint or the token's deployment. REFUSED when it sits past an existing checkpoint, since that would leave unread blocks inside a span the checkpoint claims to have walked. Use `--reset` |
| `--to <block>` | stop here instead of the sealed head. For a short probe |
| `--windows <n>` | at most n windows of 9,000 blocks per token, this run |
| `--delay <ms>` | pace between requests. Default 60 |
| `--reset` | ignore the stored checkpoint and re-walk from the floor |
| `--dry-run` | decode and print, write nothing |
| `--loop <seconds>` | run forever, sleeping between passes |
| `--verbose` | print every window |
| `--no-snapshots` | skip the daily cash sample. A day skipped is a day lost forever |
| `--snapshots-only` | sample cash and walk no logs |

| environment | |
| --- | --- |
| `ARC_RPC_URL` | the endpoint. Defaults to `https://rpc.arc-scan.org`, and see the warning below before pointing it anywhere else |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | both set: fills go to Postgres. Run `lib/portfolio/fills.sql` first |
| `FILL_STORE_DIR` | otherwise the JSON file lives here. Default `.fills` |

## Which launches it indexes

Every launch whose quote leg it can turn into dollars honestly, which today is
all of them. Portal #6 records a quote per launch and seven of its launches trade
against 18dp ARGUS rather than Arc USDC's 6dp view.

🔴 **It used to index USDC-quoted launches only, and that refusal was correct
when it was written.** `argus_fills.usdc6` is a 6dp DOLLAR column. An ARGUS leg
written into it as though it were dollars is a cost basis roughly a trillion
times too large that upserts cleanly onto `fillKey` with no error anywhere.
Measured on a real fill: 33,902.465 ARGUS is **$73.51**, and the raw leg stored as
dollars would have read **$33,902,465,484,945,172**.

What makes it safe now is `quoteSeries.ts`. The quote leg is **composed** into
dollars rather than reinterpreted as them, through a rate for the quote asset
read **at the fill's own block** from that quote's own pool logs. ARGUS is itself
a USDC-quoted launch on this pad, so its swaps already carry the dollar price they
executed at and the keeper is already a log walker: no archive node, no historical
`eth_call`, and no second price derivation that could disagree with how ARGUS's
own rows in the same table are priced.

**Never at head.** ARGUS was $0.00047 at block 20,258,435 and $0.00194 at block
20,683,668, a factor of 4.1 across the span these launches live in. A head-priced
backfill would have put every early fill four times too high with nothing
downstream able to notice, which is the "history at today's rate" error
`lib/quotePricing.ts` refuses in its own header.

Every row carries `quote_raw`, `quote_asset`, `quote_decimals`,
`quote_price_usdc6_x18` and `quote_price_block`, so `usdc6` is auditable against
the amount that actually moved and against the block its rate came from. On a
USDC-quoted launch the composition is the identity, the four figures a row held
before are bit-for-bit unchanged, and the provenance is simply true.

Three things are still refused:

| | |
| --- | --- |
| a row with **no** quote asset | absent is never read as USDC. That default is the original hazard arriving by another door |
| a non-USDC quote when the **store** has no provenance columns | run the MIGRATIONS block of `lib/portfolio/fills.sql`. Until then it indexes USDC only, as before, and says so in its run banner |
| a fill with **no quote price at or before its own block** | the pass stops for that token and writes nothing from the window. Not a fallback rate, because the only ones available are head's and zero |

The last one is unreachable on the pad as it stands: the ARGUS pool's first swap
is at block 18,819,901 and the earliest ARGUS-quoted launch was deployed at
20,258,488, so every alt row has 1.44M blocks of quote history behind it.

**Cost.** One extra `eth_getLogs` per window, for the first alt-quoted launch of
a run only: the seven share one ARGUS series, cached for the life of the process,
and a `--loop` pass extends it by one page. USDC launches cost nothing extra at
all, because USDC composes as the identity and needs no series.

With no credentials it writes `.fills/fills.json` and works completely. The store
reports which driver it used on every run, because a ledger in a file beside a dev
server and a ledger in Postgres are both "indexed" and only one survives a deploy.

## 🔴 Do not point this at Infura

Measured 2026-09-09, the same three windows of $ARCASH on two endpoints:

| endpoint | windows | requests |
| --- | --- | --- |
| `rpc.arc-scan.org` | 97 (all of ARCASH) | 286 |
| `arc-mainnet.infura.io` | 3 | 444 |

Roughly fifty times the requests for the same work, and it is not latency or a
quota. **Infura refuses JSON-RPC batches on Arc**: a batch comes back as an
array of per-entry errors rather than as results. This walker batches
`eth_getTransactionByHash` 25 at a time, so on an endpoint that refuses batches
every transaction in a window becomes its own round trip.

The app's own `.env.local` carries the Infura URL, so a keeper started with
`set -a && . ./.env.local` inherits it and quietly costs fifty times what the
figures below say. Set `ARC_RPC_URL=https://rpc.arc-scan.org` for the keeper
specifically, whatever the app is configured with.

## What a backfill costs

Measured on `rpc.arc-scan.org`, 2026-09-09, head 19,996,000.

Fixed, once per run: 1 `eth_blockNumber`, about 9 multicall round trips for the
uncapped board read, and about 23 `eth_getCode` for each token the checkpoint does
not already cover (a bisection for the token's deployment block, so a walk does not
start 1.2M blocks early at the oldest Portal).

Per 9,000-block window: 1 `eth_getLogs`, plus one `eth_getTransactionByHash` per
distinct transaction, batched 25 at a time where the endpoint allows batches.

- A quiet window is 1 request.
- A busy one on a launching token is about 7: measured 323 fills over two windows
  of $ARCASH for 39 requests including the fixed cost.

Measured runs, 2026-09-09:

| what | blocks | windows | requests | wall clock |
| --- | --- | --- | --- | --- |
| $ARCASH, 2 windows from deployment | 18,000 | 2 | 39 | 24s |
| 24 launches, 4 recent windows each | 36,000 | 96 | 118 | 43s |
| **$ARCASH, full backfill from deployment** | **871,529** | **97** | **286** | **2m 51s** |

That last one is the whole history of one of the pad's busiest launches: 2,645
fills across 566 wallets, plus 214 protocol moves dropped. About 1.7 requests a
second, which is the `--delay 60` pacing rather than a limit of the endpoint.

**The whole pad is an EXTRAPOLATION from that, not a measurement.** Bounded above:
24 launches, none able to predate the oldest Portal at block 18,817,867, so at most
131 windows each; the busiest token cost 2.9 requests per window once transaction
lookups are counted. That is under 7,000 requests and about an hour. It will be
well under both, because most launches are newer and far quieter - the 4-window
sweep above found trades in only 6 of the 24. Measure it before quoting it.

The backfill is paid once. After that a `--loop 300` pass reads one window per
token and costs about 30 requests a pass.

`--delay` is not a performance knob. Arc's endpoints answer 429 under sustained
load, and this repository has already shipped one feed that went stale in twenty
minutes because a scan checkpoint pinned itself against a wall of them. A backfill
is the most sustained load anything here produces, so it paces itself rather than
discovering the limit.

## What is safe about it

**Killable.** Fills are written before the checkpoint advances, so a kill between
the two re-walks one window and rewrites rows that upsert onto
`address:txHash:logIndex`. A kill mid-write leaves the previous store intact: the
file driver writes to a temporary path and renames over the target. A re-run over
an indexed window reports `new=0`, which is worth checking after any change here.

**Sealed.** Nothing is written within 32 blocks of head, the same reorg margin
`lib/priceSeries.ts` and `lib/trades.ts` seal their caches on. A checkpoint over
blocks that can still be reorganised would leave a fill behind it that no later run
revisits, and a fill for a trade that never happened is a cost basis that is wrong
forever.

**Stops rather than skips.** A refused window ends that token's walk for the pass.
The checkpoint is a contiguous claim - every block up to it has been read - so
carrying on past a failure would advance it over blocks nobody looked at.

## The daily cash snapshot

Every run also samples each known wallet's USDC once per UTC day into
`argus_wallet_cash_daily`. It is on by default, and that default is a correctness
choice rather than a convenience.

**This is the only irreversible thing the keeper does.** Every other series here
comes out of swap logs that are still on chain, so a walk reconstructs it whenever
somebody asks. This one cannot: on Arc the gas token IS USDC, so a wallet's cash
moves by transfers and by gas as well as by trading, the fills index only ever sees
the USDC leg of a swap, and `eth_getBalance` answers for the current block. A day
nobody sampled is gone. That is why the sample runs even when the log walk errored,
and why `--no-snapshots` carries a warning.

**It is a sample, not a close.** The keeper reads whenever it runs, so `block` and
`ts_sec` are stored and a reader can see an 03:00 sample beside a 23:00 one. Nothing
should label it a daily close.

**A failed read writes no row.** Never a zero. Absent means nobody looked; zero
means they held nothing. `foldCashSeries` returns those days in `gaps` so a chart
breaks the line rather than drawing a cliff to the floor, and the heartbeat carries
`snapshot_failures` so an operator can tell a quiet day from a failing endpoint.

🔴 **The wallet set is the bound, and a chart must say so.** The pass samples the
wallets the FILLS index has seen. Two consequences, both artefacts of this indexer
rather than facts about anybody's money:

- A wallet that has never swapped has **no history at all**, however long it has
  held. `foldCashSeries` returns `state: "never-observed"` for it, which is not the
  same as an empty chart: an empty axis says the wallet has always held nothing.
- Every wallet's history starts the day it first **appeared**, not the day it first
  held anything. `observedFrom` is carried out of the fold as its own field for
  exactly this reason, because a chart deriving its axis from the rows silently
  states that the wallet was empty before the first sample.

That is the same rule as a gap, one level up, and it is the easier of the two to
get wrong because there is no null to trip over, only an axis that starts where the
data does.

**Cost.** One `eth_getBalance` per wallet, batched 25 at a time, and wallets already
sampled today are skipped, so a `--loop` pass is free after the first of the day.
Measured 2026-09-10: 136 wallets in 8 requests, under 3 seconds. The 566 wallets of
a full $ARCASH backfill would be about 25.

**Verified 2026-09-10.** 136 wallets sampled, 0 failures. A second pass the same day
reported `sampled=0 already=136`. The scale checked against the chain directly:
`eth_getBalance` returned `3189041168887335843911` native 18dp and the stored row
reads `3189041168` in 6dp, which is the `toUsdc6` 1e12 exactly. A wallet the index
has never seen folded to `never-observed`, not to an empty series.

## What it does not index, and how that stays visible

**Transfers.** Only swaps are indexed. A wallet that received tokens by airdrop, by
a launch allocation, or from another wallet has no acquisition row, so its first
sale lands in `Basis.unbasedQty` and `basisComplete` goes false. That is the
designed signal: the ledger says it is short rather than reporting the whole
proceeds as profit. `TokenCheckpoint.sources` records what was actually walked so a
page can say transfers are not indexed instead of implying a complete history.

Adding the transfer walk is a follow-up with one trap written down here first: a
pool to user `Transfer` and the `Swap` log are the same economic event, and
excluding transfers whose counterparty is the pool is **not** sufficient, because a
routed swap is pool to router to user and the user's inbound leg names the router.
Getting it right means following the transfer chain inside the transaction.

**Who traded.** A swap log names a router, never a trader, so the wallet on a row
is the transaction's `from`: the EOA that submitted it. That is the trader for an
ordinary person swapping through a router and it is not the trader for an
aggregator, a relayer, a bundler or a smart-contract wallet, where the row puts one
party's fill on another party's basis. Every row carries `accountSource` so the
limit lives in the data. A transaction that will not resolve is counted in
`TokenCheckpoint.unattributed` and no row is written, because the only fallback
available is a router and a fill on a router's ledger is not a smaller error than a
missing one.

**Protocol moves.** A swap sent to the token itself is a tax swap-back or a fee
crank. The submitter is whoever pressed the button, not somebody who chose to
trade, so the row is dropped and counted in `TokenCheckpoint.protocolMoves`. Over
$ARCASH's whole history that was 214 of 2,859 swaps, 7.5%. Writing them would build
a large phantom cost basis on a keeper's wallet out of tokens it never owned.

## Health

Every run writes `argus_keeper_heartbeat` and every token gets a checkpoint.
`keeperHealth(heartbeat, checkpoints, now)` in `lib/portfolio/fills.ts` folds them
into three states and a page must print one of them rather than implying live data:

- **never-ran** - no run has finished, or none wrote a checkpoint. The tier keeper
  behind Give-to-the-Poor is in exactly this state in production and the feature
  above it renders as though it works.
- **stale** - the lowest checkpoint is more than 20,000 blocks behind the recorded
  safe head, or the last finish is over 30 minutes old. Staleness is measured in
  blocks as well as time because a keeper looping against a chain it cannot read
  keeps its timestamp fresh forever while the checkpoints stand still.
- **current** - `asOfBlock` is the LOWEST checkpoint across the tokens asked about,
  never the highest: a ledger is only as current as its most neglected token.

`lastRunFinishedAt` is set even when some tokens errored, and the error count sits
beside it. A run that walked nine of ten launches did run.

`keeperHealth` answers about the FILLS only. The cash series has its own half of the
heartbeat - `last_snapshot_day`, `snapshot_wallets`, `snapshot_failures` - because
the two passes fail independently: a keeper walking logs happily while every balance
read is refused leaves a fresh run timestamp sitting over a cash series that stopped
days ago. A cash chart must consult `last_snapshot_day` itself, and must not be
drawn at all when it is null.

## Verified

2026-09-09 against `rpc.arc-scan.org`, both venues.

$ARCASH is the token to probe against and not $ARGUS: it is the one of the four
launches `lib/trades.ts` was verified on that sorts BELOW the quote asset, so it is
the only one where an inverted `tokenIsToken0` changes the answer. Read wrong it
does not throw, it labels every buy a sell and prices the row 1e12 out.

Two windows from its deployment produced 323 fills, buys riding up the curve at
falling size, and this wallet folds by hand:

```
0xb6e739616b962d71e237ecfa448981ea1200ad4a  realised $33.93
  19125118 #17 buy    9,511,123 for $33.66
  19125538  #5 sell   9,225,789 for $61.66   released 33.66*9225789/9511123 = 32.65, booked 29.01
  19126914 #18 buy    2,341,468 for $59.40
  19127022  #6 sell   2,271,224 for $57.15   released 52.23, booked 4.92
```

A second pass over the same range reported `new=0` and left the checkpoint's fill
count at 323 rather than 646. A `--from` past that checkpoint was refused with the
number of blocks it would have left unread.

## Running it on Railway

🔴 **IT IS A SECOND SERVICE OFF THE SAME IMAGE AS THE WEB APP, NOT A CRON.** The
web `railway.json` and `railway.keeper.json` build the identical Dockerfile and
differ only in `startCommand`. That is deliberate: a keeper built from its own
Dockerfile drifts from the app whose `lib/` it imports, and the first symptom is
a decoder that disagrees with the site about what a trade was.

Create the service in the Railway project that already holds the web app, point
it at `ark-web/`, and set its config file to `railway.keeper.json`. Then give it
these variables. They are the same values the web service has; nothing here is
keeper-specific:

```
ARC_RPC_URL                 https://rpc.arc-scan.org
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
```

🔴 **`ARC_RPC_URL` MUST NOT BE THE INFURA URL.** Infura REFUSES JSON-RPC batches
on Arc: measured at 444 requests for three windows against 286 for ninety-seven
on `rpc.arc-scan.org`. The keeper is batch-heavy by design and on Infura it does
not fail, it just costs roughly fifteen times the requests and falls behind.

**No healthcheck and no port.** It serves no HTTP. `restartPolicyType: ALWAYS`
rather than `ON_FAILURE`, because a keeper that exits cleanly for any reason
still needs to come back: a stopped keeper is not a visible outage, it is a board
whose 24h column quietly empties three hours later.

### Why it has to run at all

`lib/board/figures.ts` gates the 24h change and the sparkline on
`keeperHealth(...) === "current"`. That is not decoration. A stale index and a
quiet token look identical in the fills, so the fold refuses rather than serving
old numbers as live - which means **a stopped keeper does not degrade the board
gracefully, it blanks the whole 24h column**, correctly, about three hours after
the last pass. Volume and Traders keep rendering, which is what makes it look
like a broken column rather than a stopped process.

`--loop 300` is a pass every five minutes. The first run after a long gap is the
expensive one; after that each pass reads one window per token.
