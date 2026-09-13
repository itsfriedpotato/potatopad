/**
 * WHERE A FILL GOES, WHAT IT IS SHAPED LIKE, AND HOW A PAGE KNOWS THE LEDGER IS
 * CURRENT.
 *
 * A cost basis needs a wallet's FILLS, and nothing on this pad records one. Arc
 * makes about 2 blocks a second and `eth_getLogs` is capped at 10,000 blocks, so
 * a single day of one token's history is 17 requests and a WALLET's history is
 * that times every launch it ever touched. On-demand PnL at request time is not
 * slow here, it is impossible. So these rows are written out of band by
 * tools/pnl-keeper and a page only ever reads them.
 *
 * ONE INTERFACE, TWO DRIVERS, CHOSEN AT RUNTIME, exactly as lib/profile/store.ts
 * does it and for the same reason: the whole write path has to be drivable on a
 * laptop with no credentials, and it has to become Postgres the day the
 * credentials land without the keeper changing. The SQL is in ./fills.sql and
 * the column names there ARE the wire format, because the Supabase driver
 * reaches PostgREST over plain `fetch` with no client library.
 *
 * 🔴 THE DRIVER IN USE IS REPORTED, AND THAT IS NOT A DEBUG AID. Fills written
 * into a JSON file beside a dev server and fills written into Postgres are both
 * "indexed", and only one of them survives a deploy. A PnL page that inherited
 * the profile panel's habit of printing the driver is a page that cannot tell
 * somebody their trade history is permanent when it is a file in a temp
 * directory.
 *
 * 🔴 THE HEARTBEAT IS PART OF THE DATA, NOT AN EXTRA. The fee keeper on this
 * project runs dry silently and the tier keeper has never run at all, and in
 * both cases the surface above them kept rendering as though it had. So the
 * store carries a run record and per-token checkpoints, {keeperHealth} folds
 * them into three states rather than a boolean, and a page says "PnL as of
 * <time>" instead of implying live data. Never-ran, wedged and current are
 * different sentences and only one of them is about the indexer being fine.
 */
import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";

import type {AccountSource} from "@/lib/trades";
import type {BasisFill, FillKind} from "@/lib/portfolio/basis";

/// Where a row came from, carried so a reader can tell a decoded pool trade
/// from a bare token movement.
///
/// 🔴 `transfer` IS NOT WRITTEN BY ANYTHING TODAY, and that is a scope
/// statement rather than an oversight. The keeper indexes SWAPS, so a wallet
/// that received tokens by airdrop or from another wallet has no acquisition
/// row and its first sale lands in `Basis.unbasedQty` - which is precisely the
/// "this ledger is short" signal that exists to be visible. See
/// {TokenCheckpoint.sources}, which records what was actually indexed so a page
/// states the limit rather than implying a complete history.
export type FillSource = "swap-v3" | "swap-v4" | "transfer";

/// One row of one wallet's ledger in one token.
///
/// 🔴 THE BIG NUMBERS ARE DECIMAL STRINGS, NOT bigint, AND THAT IS THE STORAGE
/// FORMAT ARGUING. `JSON.stringify` THROWS on a bigint rather than degrading, so
/// a bigint field would make the file driver fail on its first write; PostgREST
/// speaks JSON too, and a raw 18dp quantity is far past `Number.MAX_SAFE_INTEGER`
/// so a numeric column would round it. Same convention and same reason as
/// `BoardEntry.marketCapUsdc6`. {basisFillsFrom} is the one place they become
/// integers again.
export type Fill = {
  /// The wallet this row belongs to, LOWERCASE. Everything joins on it, and a
  /// checksummed address compared against a lowercase one is false in a way
  /// that renders as an empty ledger.
  address: string;
  /// The launch, LOWERCASE. Same rule.
  token: string;
  block: number;
  /// Lowercase transaction hash. Half of the identity: see {fillKey}.
  txHash: string;
  /// Position within the block. The other half of the identity, and the only
  /// thing that orders two fills inside one block.
  logIndex: number;
  kind: FillKind;
  /// Token base units, MAGNITUDE, decimal string. Raw, matching
  /// `BalanceSweep.answered`, so a folded quantity can be compared with a live
  /// `balanceOf` with nothing in between to get wrong.
  qtyRaw: string;
  /// 🔴 DOLLARS. 6dp USDC, MAGNITUDE, decimal string. NEVER native 18dp and
  /// NEVER an 18dp quote leg. On Arc the gas token is USDC and the two views are
  /// one balance exactly 1e12 apart, so a native figure stored here is a basis a
  /// trillion times too large and nothing downstream would notice.
  ///
  /// ON A LAUNCH QUOTED IN SOMETHING OTHER THAN USDC THIS IS COMPOSED, NOT RAW,
  /// and the four `quote*` fields below are what makes that safe rather than a
  /// second version of the same trillion-fold error. The pool reports its quote
  /// leg in the quote's own base units - ARGUS wei on the seven ARGUS-quoted
  /// launches - and `composeQuoteLeg` turns that into dollars using the quote's
  /// price AT THIS ROW'S OWN BLOCK, never at head. For a USDC-quoted launch the
  /// composition is the identity and this field is bit-for-bit what it always
  /// was, which is what lets one code path serve both.
  usdc6: string;
  /// 🔴 WHAT THE POOL ACTUALLY REPORTED, in the quote asset's own base units,
  /// MAGNITUDE, decimal string. THE HONEST PRIMARY FACT OF THE ROW.
  ///
  /// `usdc6` above is a COMPOSITION of this and a rate, and a composition can
  /// only ever be as good as the rate that made it. This is the amount that was
  /// actually moved, which no later correction can change, so a re-priced index
  /// can be rebuilt from these without re-walking the chain. It is also the only
  /// way to audit a row: `quoteRaw x quotePriceUsdc6X18 / 10^quoteDecimals /
  /// 1e18` must equal `usdc6`.
  ///
  /// OPTIONAL BECAUSE A ROW CAN PREDATE THE COLUMN, the same reading and the
  /// same precedent as `KeeperHeartbeat.lastSnapshotDay`: every row written
  /// before this provenance existed is USDC-quoted, because that is all the
  /// keeper would index, and absent here means "written before the keeper
  /// recorded where its dollars came from" rather than "no quote".
  quoteRaw?: string | null;
  /// The quote asset, LOWERCASE. Arc USDC's 6dp view on almost every row.
  quoteAsset?: string | null;
  /// The quote's decimals, READ from the chain and never assumed. ARGUS is 18dp
  /// against USDC's 6dp view and the composition turns entirely on which.
  quoteDecimals?: number | null;
  /// USDC 6dp units per ONE WHOLE unit of the quote, scaled by 1e18, AS AT
  /// `quotePriceBlock`. `10^24` on a USDC row, which is one dollar.
  quotePriceUsdc6X18?: string | null;
  /// 🔴 THE BLOCK THAT RATE WAS OBSERVED AT, AND THE WHOLE CLAIM THIS ROW
  /// MAKES. A composed figure built from a rate 400 blocks earlier is
  /// historical and honest; one built from head's rate is the error
  /// lib/quotePricing.ts refuses in its own header, and a reader can only tell
  /// them apart if the row says which. It is never greater than `block`.
  quotePriceBlock?: number | null;
  /// What this row executed at, in the board's `priceUsdc6X18` convention.
  ///
  /// REDUNDANT WITH THE TWO LEGS AND KEPT ANYWAY, because it is the only field
  /// that can be checked by eye: a reader auditing one row multiplies the size
  /// by the price and expects the dollars. It is also what a receipt-priced
  /// arrival would have to record to be auditable at all, since its `usdc6` is
  /// an estimate rather than an amount anybody paid.
  priceUsdc6X18: string;
  source: FillSource;
  /// 🔴 HOW THE WALLET ON THIS ROW WAS DECIDED, AND THE LIMIT OF THE WHOLE
  /// LEDGER. A swap log names a ROUTER, never a trader, so the wallet here is
  /// the transaction's `from`: the EOA that SUBMITTED it. That is the trader for
  /// an ordinary person swapping through a router and it is NOT the trader for
  /// an aggregator, a relayer, a bundler or a smart-contract wallet, where this
  /// row writes one party's fill onto another party's basis. lib/trades.ts says
  /// the same thing about its own table; the difference is that a table labels
  /// a column while a ledger silently changes somebody's cost. Carried on every
  /// row so the limit is in the data rather than in a comment.
  accountSource: AccountSource;
  /// The block's own timestamp when the endpoint sent one, which both known Arc
  /// endpoints do. Null rather than estimated from block cadence.
  tsSec: number | null;
};

/// The identity of a fill, and therefore what makes re-running the keeper safe.
///
/// 🔴 THE WALLET IS IN THE KEY AND MUST STAY THERE. A swap contributes one row,
/// but a token TRANSFER is one log that moves the balance of TWO wallets, so a
/// key of transaction plus log index alone would let the recipient's row
/// overwrite the sender's. The keeper is expected to be killed and restarted
/// mid-window, so every row it writes is written again, and this key is the only
/// thing standing between that and a doubled cost basis.
///
/// PURE AND EXPORTED so both drivers derive it identically. A store that
/// computed its own would be a second answer to the question of what a duplicate
/// is.
export function fillKey(f: Pick<Fill, "address" | "txHash" | "logIndex">): string {
  return `${f.address.toLowerCase()}:${f.txHash.toLowerCase()}:${f.logIndex}`;
}

/// Normalise a row on the way in. Every write goes through it, so a caller that
/// hands over a checksummed address cannot create a second ledger for one
/// wallet.
export function normaliseFill(f: Fill): Fill {
  return {
    ...f,
    address: f.address.toLowerCase(),
    token: f.token.toLowerCase(),
    txHash: f.txHash.toLowerCase(),
    // The quote joins against `BoardEntry.quoteAsset` and against the resolver
    // map, both of which key on a lowercase address. A checksummed quote here
    // would not throw, it would simply never match, and the row would read as
    // having no recorded quote at all.
    quoteAsset: f.quoteAsset == null ? f.quoteAsset : f.quoteAsset.toLowerCase(),
  };
}

/// Stored rows into the integers the fold takes.
///
/// The one conversion point between the storage format and the arithmetic, so
/// there is exactly one place a decimal string can be parsed wrong. A field that
/// is not a usable integer reads as zero rather than as `NaN`, and a zero
/// QUANTITY is dropped by the fold as a no-op row rather than poisoning the
/// position - which is the failure mode to prefer when a store has been edited
/// by hand.
export function basisFillsFrom(rows: readonly Fill[]): BasisFill[] {
  return rows.map((r) => ({
    kind: r.kind,
    qtyRaw: bigFrom(r.qtyRaw),
    usdc6: bigFrom(r.usdc6),
    block: r.block,
    logIndex: r.logIndex,
  }));
}

function bigFrom(v: string | null | undefined): bigint {
  if (typeof v !== "string" || !/^\d+$/.test(v.trim())) return 0n;
  return BigInt(v.trim());
}

/// How far one token has been indexed, and what was indexed about it.
///
/// PER TOKEN AND NOT ONE GLOBAL BLOCK, because the walk is per token: two
/// launches deployed months apart have nothing to say about each other's
/// progress, and a single global checkpoint would either re-walk the old ones
/// forever or declare the new ones complete before they were read.
export type TokenCheckpoint = {
  /// Lowercase token address.
  token: string;
  /// The FIRST block the walk covered, inclusive. Below this nothing was read,
  /// so a basis is only as old as this number and a page must not present it as
  /// "since launch" unless it matches the token's own deployment.
  fromBlock: number;
  /// The LAST block read AND WRITTEN, inclusive.
  ///
  /// 🔴 IT NEVER GOES PAST THE SEALED HEAD. A checkpoint written over blocks
  /// that can still be reorganised leaves a fill behind it that no later run
  /// will revisit, and a fill that never happened is a cost basis that is wrong
  /// forever. See `SEAL_BLOCKS` in tools/pnl-keeper.
  throughBlock: number;
  /// What kinds of movement were actually indexed over that span. `["swap-v3"]`
  /// or `["swap-v4"]` today. A page reading a basis for a token whose sources do
  /// not include `transfer` must say transfers are not indexed rather than
  /// implying a complete history.
  sources: FillSource[];
  /// Rows written for this token across every wallet.
  ///
  /// COUNTS ROWS THAT WERE NEW, not rows seen, so a re-walk of an already
  /// indexed window does not double it. Exact on the file driver; an upper
  /// bound on Supabase, where a PostgREST upsert cannot report which rows it
  /// inserted and which it replaced.
  fills: number;
  /// 🔴 SWAPS SEEN AND DROPPED BECAUSE THE SUBMITTER COULD NOT BE RESOLVED.
  /// A fill needs a wallet and there is no honest fallback - the log's own
  /// `sender` is a router - so the row is not written. Counted here rather than
  /// discarded, because the difference between "this wallet did not trade" and
  /// "we could not tell whose trade this was" is the whole discipline of this
  /// directory, and without this number a short ledger is indistinguishable from
  /// a complete one.
  unattributed: number;
  /// 🔴 SWAPS THAT WERE THE PROTOCOL MOVING ITS OWN MONEY, dropped for a
  /// different reason: a tax swap-back or a fee crank sent to the token itself.
  /// The submitter is whoever pressed the button, not somebody who chose to
  /// trade, and writing it as a fill would build a large phantom cost basis on
  /// a keeper's wallet out of tokens it never owned. lib/trades.ts measured
  /// 10.4% of live v4 rows landing here, so it is an ordinary case rather than
  /// an edge. `classifyVia` is what decides it.
  protocolMoves: number;
  /// ISO 8601 with a zone. A zone-less timestamp reads as a different instant on
  /// two machines, which is the trap `username_set_at` already carries.
  updatedAt: string;
};

/* ------------------------------------------------------------------ *
 * The daily cash snapshot
 * ------------------------------------------------------------------ */

/// One wallet's USDC on one day.
///
/// 🔴 THE ONE SERIES IN THIS DIRECTORY THAT CANNOT BE BACKFILLED, WHICH IS THE
/// ENTIRE REASON IT IS WRITTEN DAILY RATHER THAN DERIVED ON DEMAND. Everything
/// else here comes out of swap logs that are still on chain, so a walk can
/// reconstruct it whenever somebody asks. This cannot: on Arc the gas token IS
/// USDC, so a wallet's cash moves by transfers and by gas as well as by trading,
/// and the fills index only ever sees the USDC leg of a swap. `eth_getBalance`
/// answers for the current block. So a day that goes unsampled is gone, and
/// every day nobody runs the keeper is a hole no later run can fill.
///
/// 🔴 IT IS A SAMPLE, NOT A CLOSE. The keeper reads whenever it happens to run,
/// so a row says "this wallet held this much at this block", not "at end of
/// day". `block` and `tsSec` are stored so a reader can see an 03:00 sample
/// beside a 23:00 one instead of assuming a daily boundary, and anything
/// labelling this a close is making a claim the sampling does not support.
export type CashSnapshot = {
  /// Lowercase wallet.
  address: string;
  /// `YYYY-MM-DD`, UTC. See {utcDay}.
  day: string;
  /// The balance in 6dp USDC, as a decimal string.
  ///
  /// 🔴 CONVERTED FROM A NATIVE 18dp `eth_getBalance` WITH `toUsdc6`, never read
  /// off the ERC-20 view at 0x3600. The two are one balance exactly 1e12 apart,
  /// so getting it wrong here is a chart a trillion times too tall, and there is
  /// nothing downstream that could notice.
  usdc6: string;
  /// The block the balance was read at, so a row is auditable against the chain
  /// rather than only against the keeper.
  block: number;
  /// When it was read. Unix seconds.
  tsSec: number;
};

/// The UTC day an instant falls in, `YYYY-MM-DD`.
///
/// 🔴 UTC AND NEVER LOCAL. The day is half the primary key, so a keeper on a
/// laptop in one zone and a keeper on Railway in UTC would disagree about which
/// day a 23:30 sample belongs to: they would write two rows for one day's
/// sample, or silently overwrite each other's. It is the same trap
/// `username_set_at` carries one level down, and here it corrupts a series
/// rather than a cooldown.
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00.000Z`) / DAY_MS);

/// What a cash chart may honestly draw, out of the rows there are.
///
/// 🔴 THE LEFT EDGE IS AN OBSERVATION START, NOT A HOLDINGS START, AND THAT IS
/// WHY THIS FOLD EXISTS RATHER THAN A CHART READING ROWS DIRECTLY. An axis
/// derived from the rows begins at the first sample and thereby states that the
/// wallet held nothing before it. It did not: nobody was looking. TWO separate
/// things bound that edge and BOTH are artefacts of this indexer rather than
/// facts about anybody's money:
///
///   1. The day the keeper first sampled at all. Nothing before it exists for
///      any wallet, because the balance read answers only for the current block.
///   2. The day this wallet entered the FILLS index, because that index is what
///      the snapshot pass enumerates. A wallet that has never swapped has no
///      history at all, and one that first swapped last week has none from
///      before it - however long it has actually held.
///
/// So `observedFrom` comes out as its own field and a chart must render the
/// space to its left as unobserved and say why. This is the same rule as a
/// missing day inside the series - see `gaps` - one level up, and it is the
/// easier of the two to get wrong, because there is no null to trip over, only
/// an axis that quietly starts where the data does.
export type CashSeries = {
  /// Oldest first, one point per day successfully sampled.
  points: CashSnapshot[];
  /// The first day sampled for this wallet, or null when none ever was. Read
  /// the note above before drawing an axis from it.
  observedFrom: string | null;
  observedTo: string | null;
  /// 🔴 DAYS INSIDE THE SPAN WITH NO ROW. A failed read writes no row rather
  /// than a zero, so these are days nobody looked, and a line drawn straight
  /// across them asserts a balance that was never read. They must render as
  /// breaks. The days themselves rather than a count, so a chart can break in
  /// the right places.
  gaps: string[];
  /// NEVER SAMPLED IS ITS OWN STATE AND IT IS NOT AN EMPTY CHART. It means
  /// either this wallet has never appeared in the fills index or the keeper has
  /// never run a snapshot pass, and both are statements about the indexer.
  /// Drawing an empty axis for it says the wallet has always held nothing.
  state: "never-observed" | "observed";
};

/// Fold snapshot rows into what a chart may draw.
///
/// PURE AND EXPORTED, because every honest thing about this series is a value
/// rather than a shape: the left edge, the holes, and the difference between a
/// wallet with no history and a wallet with an empty one. A chart deriving those
/// from the rows gets all three wrong in the same direction, which is to imply
/// the wallet was empty.
///
/// DE-DUPLICATES BY DAY, keeping the last row seen. The store's key is
/// (address, day) so two rows for one day cannot survive a write; this is the
/// backstop for a hand-edited file, where two points on one day would draw a
/// vertical segment.
export function foldCashSeries(rows: readonly CashSnapshot[]): CashSeries {
  const byDay = new Map<string, CashSnapshot>();
  for (const r of rows) byDay.set(r.day, r);
  const points = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  if (points.length === 0) {
    return {points, observedFrom: null, observedTo: null, gaps: [], state: "never-observed"};
  }

  const observedFrom = points[0].day;
  const observedTo = points[points.length - 1].day;
  const have = new Set(points.map((p) => p.day));
  const gaps: string[] = [];
  for (let d = dayNumber(observedFrom) + 1; d < dayNumber(observedTo); d++) {
    const day = utcDay(d * DAY_MS);
    if (!have.has(day)) gaps.push(day);
  }
  return {points, observedFrom, observedTo, gaps, state: "observed"};
}

/// The keeper's own run record.
///
/// SEPARATE FROM THE CHECKPOINTS, because they answer different questions. The
/// checkpoints say how far the data goes; this says whether anything is still
/// moving it. A keeper that died last Tuesday leaves perfectly consistent
/// checkpoints.
export type KeeperHeartbeat = {
  /// 🔴 NULL MEANS IT HAS NEVER FINISHED A RUN, which is the failure this whole
  /// field exists for: the tier keeper on this project has never run, and the
  /// mode it feeds degraded into a plain token with nothing on screen saying so.
  /// Null is not "recently", it is "never".
  lastRunFinishedAt: string | null;
  lastRunStartedAt: string | null;
  /// Chain head as the last run saw it. Carried so a page can work out staleness
  /// from BLOCKS rather than trusting a wall clock: a keeper looping every
  /// minute against a chain it cannot read would keep its timestamp fresh
  /// forever while the checkpoints stood still. That is the potato.fm feed
  /// failure exactly.
  headBlock: number;
  /// Head minus the seal margin: the newest block the keeper is allowed to
  /// write through. Comparing a checkpoint to THIS rather than to `headBlock` is
  /// what keeps a healthy keeper from reading as permanently 32 blocks behind.
  safeHeadBlock: number;
  /// Tokens the last run walked, and how many of them ended in an error.
  tokens: number;
  errors: number;
  /// 🔴 THE LAST DAY A SNAPSHOT PASS COMPLETED, AND IT IS A SEPARATE FACT FROM
  /// `lastRunFinishedAt`. The two passes fail independently: a keeper walking
  /// logs happily while every balance read is refused leaves a fresh run
  /// timestamp over a cash series that stopped days ago. Null means no snapshot
  /// pass has ever finished, which is the state where a cash chart must not be
  /// drawn at all.
  ///
  /// OPTIONAL BECAUSE A ROW CAN PREDATE THE COLUMN. The snapshot columns were
  /// added to `argus_keeper_heartbeat` after the table shipped, so a heartbeat
  /// written by an earlier keeper, or read from a database where the migration
  /// has not run, genuinely has no value here rather than a null one. It reads
  /// as `undefined` and MEANS THE SAME THING AS NULL - never sampled - which is
  /// why it is safe for the two to collapse. Nothing else on this type is
  /// optional and nothing else should become optional for convenience.
  lastSnapshotDay?: string | null;
  /// Wallets sampled on that day, and how many reads were refused. The refusals
  /// ARE the gaps: those wallets have no row for the day, so this is what lets
  /// an operator tell a quiet day from a failing endpoint. Optional for the same
  /// migration reason as the day above; absent reads as zero.
  snapshotWallets?: number;
  snapshotFailures?: number;
  /// Which driver wrote this. See the header.
  driver: DriverName;
};

/// How far behind a checkpoint may sit before the ledger is called stale.
///
/// 20,000 blocks is a little over two pages of the 9,000-block grid, about 2.8
/// hours at Arc's measured cadence. A run that completes leaves every checkpoint
/// AT the safe head, so anything more than a couple of pages behind means the
/// keeper stopped part way or has not run since.
export const STALE_BLOCKS = 20_000;

/// And how long since a finished run before the same is true, for the case where
/// the chain read itself is failing and `headBlock` has stopped moving too.
export const STALE_MS = 30 * 60 * 1_000;

/// What a page should say about the ledger it is about to render.
///
/// THREE STATES AND NOT A BOOLEAN. "Never ran" sends somebody to start a
/// process, "stale" sends them to look at why one stopped, and "current" is the
/// only one where the number on screen means what it says. Collapsing them into
/// `ok: false` is how a pad ends up shipping a feature that has silently never
/// worked, twice.
export type KeeperHealth =
  | {state: "never-ran"; asOfBlock: null; behindBlocks: null; ageMs: null}
  | {state: "stale"; asOfBlock: number; behindBlocks: number; ageMs: number}
  | {state: "current"; asOfBlock: number; behindBlocks: number; ageMs: number};

/// Fold a heartbeat and the checkpoints into one verdict.
///
/// PURE AND EXPORTED, and it takes `nowMs` rather than reading the clock so the
/// staleness boundary is assertable. `asOfBlock` is the LOWEST checkpoint across
/// the tokens asked about, never the highest and never the mean: a ledger is
/// only as current as its most neglected token, and a maximum would report a
/// wallet's PnL as live off one token that happened to be walked last.
///
/// An empty checkpoint list with a finished run is still `never-ran` from the
/// caller's point of view: there is no block the data is good through, so there
/// is no honest "as of" to print.
export function keeperHealth(
  hb: KeeperHeartbeat | null,
  checkpoints: readonly TokenCheckpoint[],
  nowMs: number,
): KeeperHealth {
  if (!hb || hb.lastRunFinishedAt === null || checkpoints.length === 0) {
    return {state: "never-ran", asOfBlock: null, behindBlocks: null, ageMs: null};
  }
  let asOfBlock = Infinity;
  for (const c of checkpoints) asOfBlock = Math.min(asOfBlock, c.throughBlock);
  if (!Number.isFinite(asOfBlock)) {
    return {state: "never-ran", asOfBlock: null, behindBlocks: null, ageMs: null};
  }

  const finished = Date.parse(hb.lastRunFinishedAt);
  // An unparseable timestamp is not a fresh one. NaN fails every comparison, so
  // the age is forced to the far side of the threshold rather than being allowed
  // to read as zero milliseconds old.
  const ageMs = Number.isFinite(finished) ? Math.max(0, nowMs - finished) : STALE_MS + 1;
  const behindBlocks = Math.max(0, hb.safeHeadBlock - asOfBlock);
  const stale = behindBlocks > STALE_BLOCKS || ageMs > STALE_MS;
  return {state: stale ? "stale" : "current", asOfBlock, behindBlocks, ageMs};
}

/* ------------------------------------------------------------------ *
 * The store
 * ------------------------------------------------------------------ */

export type DriverName = "supabase" | "file";

/// The backend, and everything needed to reach it. Same shape and same `note`
/// habit as `DriverChoice` in lib/profile/edit.ts: a half-configured Supabase
/// falls back to a file, which works perfectly in dev and loses every fill on
/// the next deploy, and nothing would have said a word.
export type FillDriverChoice =
  | {driver: "supabase"; url: string; key: string; note: string | null}
  | {driver: "file"; dir: string; note: string | null};

/// Where the JSON backend writes when nothing says otherwise. Relative to the
/// process working directory, which for the keeper is this app.
export const DEFAULT_FILL_DIR = ".fills";

/// Pick a backend from an environment.
///
/// THE SAME TWO VARIABLES THE PROFILE STORE USES, deliberately: fills and
/// profiles are one Supabase project, and a second pair of names would let the
/// site run with profiles in Postgres and PnL in a file that a deploy erases.
/// Pure over a record so the choice is testable without setting anything on the
/// process.
export function chooseFillDriver(env: Record<string, string | undefined>): FillDriverChoice {
  const url = (env.SUPABASE_URL ?? "").trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  const dir = (env.FILL_STORE_DIR ?? "").trim() || DEFAULT_FILL_DIR;

  if (url && key) return {driver: "supabase", url: url.replace(/\/+$/, ""), key, note: null};
  if (url) {
    return {driver: "file", dir, note: "SUPABASE_URL is set but SUPABASE_SERVICE_ROLE_KEY is not."};
  }
  if (key) {
    return {driver: "file", dir, note: "SUPABASE_SERVICE_ROLE_KEY is set but SUPABASE_URL is not."};
  }
  return {driver: "file", dir, note: null};
}

/// The one line a PnL page prints about durability. Mirrors `driverNote`.
export function fillDriverNote(choice: FillDriverChoice): string {
  if (choice.note) return `${choice.note} Indexing to a local file instead.`;
  return choice.driver === "supabase"
    ? "Indexed to the fills database."
    : "Indexed to a local file. Not persisted across deploys.";
}

/// Everything the keeper writes and a page reads, and nothing else.
export interface FillStore {
  readonly driver: DriverName;
  /// A misconfiguration worth showing. See `FillDriverChoice`.
  readonly note: string | null;

  /// One wallet's rows, oldest first. `token` narrows to a single launch.
  ///
  /// AN EMPTY ARRAY MEANS NO ROWS, AND A STORE THAT COULD NOT BE REACHED THROWS.
  /// Same contract as `readProfile`, and here it matters more: answering "no
  /// fills" during an outage renders every position as unindexed, which a
  /// reader cannot tell from a wallet that has genuinely never traded.
  readFills(address: string, token?: string): Promise<Fill[]>;

  /// Upsert rows on {fillKey}. Returns how many were NEW, which is what makes a
  /// re-run visible in the keeper's own output: a second pass over a walked
  /// window must report zero.
  writeFills(rows: readonly Fill[]): Promise<number>;

  /// 🔴 WHETHER THIS STORE CAN RECORD WHERE A ROW'S DOLLARS CAME FROM, and
  /// therefore whether the keeper may index a launch quoted in anything but
  /// USDC.
  ///
  /// The four `quote*` fields on {Fill} are columns that have to be added to a
  /// table that already shipped, and fills.sql's header records what happens
  /// when that is assumed: `create table if not exists` skips the whole
  /// statement, the columns never appear, and the keeper dies mid-pass on
  /// `PGRST204`. It cost a live keeper on 2026-09-10.
  ///
  /// So the keeper ASKS, and when the answer is no it falls back to exactly the
  /// behaviour it had before - USDC-quoted launches only. That is a smaller
  /// index, which is visible and recoverable; the alternative is composed
  /// dollars written with no record of the rate that made them, which is
  /// invisible and permanent, because the checkpoint moves past those rows and
  /// nothing re-walks them once the columns land.
  quoteProvenance(): Promise<boolean>;

  readCheckpoint(token: string): Promise<TokenCheckpoint | null>;
  writeCheckpoint(cp: TokenCheckpoint): Promise<void>;
  /// Every token's checkpoint, for the health fold and for a page that wants to
  /// say how far back a basis reaches.
  readCheckpoints(): Promise<TokenCheckpoint[]>;

  /// Every wallet the fills index has ever seen, lowercase.
  ///
  /// THIS IS THE SNAPSHOT PASS'S UNIVERSE, and therefore the bound on the whole
  /// cash series - see {CashSeries}. A wallet absent here gets no history, and
  /// that is a fact about what this indexer looks at rather than about the
  /// wallet.
  knownWallets(): Promise<string[]>;

  /// One wallet's cash snapshots, oldest first. Hand them to {foldCashSeries}
  /// rather than charting them directly.
  readSnapshots(address: string): Promise<CashSnapshot[]>;
  /// Upsert on (address, day). Returns how many were NEW, so a second pass on
  /// one day reports zero.
  writeSnapshots(rows: readonly CashSnapshot[]): Promise<number>;
  /// Which wallets already have a row for this day.
  ///
  /// NOT AN OPTIMISATION. It is what makes a `--loop` pass idempotent and free:
  /// the snapshot is one row per wallet per day, so a keeper looping every five
  /// minutes must sample nobody twice, and re-reading a few thousand balances
  /// every five minutes is how an endpoint starts answering 429 to everything
  /// including the log walk.
  snapshottedOn(day: string): Promise<Set<string>>;

  readHeartbeat(): Promise<KeeperHeartbeat | null>;
  writeHeartbeat(hb: KeeperHeartbeat): Promise<void>;
}

/* ------------------------------------------------------------------ *
 * The file driver
 * ------------------------------------------------------------------ */

/// The whole store as one JSON document, keyed for idempotency.
///
/// `fills` IS A RECORD KEYED BY {fillKey} RATHER THAN AN ARRAY, and that single
/// choice is the whole of "safe to kill and restart": re-writing a row is an
/// assignment onto the same key. An array would need a scan per row to stay
/// idempotent, which at a backfill's row count is quadratic, so the shape that
/// is correct is also the only one that finishes.
type FileShape = {
  fills: Record<string, Fill>;
  checkpoints: Record<string, TokenCheckpoint>;
  /// Keyed `<address>:<day>`, which is the same idempotency argument as the
  /// fills: the keeper is restarted, double-run and caught mid-pass, and a
  /// second write for one wallet on one day must update rather than append. Two
  /// points on one day would draw a vertical segment through a chart.
  snapshots: Record<string, CashSnapshot>;
  heartbeat: KeeperHeartbeat | null;
};

/// The identity of a snapshot. PURE AND EXPORTED so both drivers derive it
/// identically, exactly as {fillKey} is.
export function snapshotKey(s: Pick<CashSnapshot, "address" | "day">): string {
  return `${s.address.toLowerCase()}:${s.day}`;
}

/**
 * The JSON backend.
 *
 * SYNCHRONOUS THROUGHOUT, and for the same reason `FileProfileStore` is: an
 * async function body runs to its first `await` without yielding, and there is
 * no `await` in any method here, so a read-modify-write is atomic against the
 * others in this process. The keeper is one process by design.
 *
 * WHAT IT IS NOT. Two processes pointed at one directory would clobber each
 * other, and a backfill rewrites the whole document on every window, which is
 * fine for one laptop and one token and is not a production indexer. Supabase is
 * the answer at either of those, which is what the other driver is for.
 */
class FileFillStore implements FillStore {
  readonly driver = "file" as const;
  readonly note: string | null;
  private readonly path: string;

  constructor(dir: string, note: string | null) {
    // Resolved once so a later `process.chdir` cannot move the store out from
    // under a running keeper.
    this.path = resolve(join(dir, "fills.json"));
    this.note = note;
  }

  /// Where the data is, for the operator who wants to look at it or delete it.
  get location(): string {
    return this.path;
  }

  private load(): FileShape {
    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch (e) {
      // No file yet is genuinely no rows. Anything else - a permission error, a
      // directory where a file should be - is the store being unreachable and
      // must throw rather than read as an empty ledger.
      if ((e as NodeJS.ErrnoException)?.code === "ENOENT") {
        return {fills: {}, checkpoints: {}, snapshots: {}, heartbeat: null};
      }
      throw e;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<FileShape>;
      return {
        fills: parsed.fills ?? {},
        snapshots: parsed.snapshots ?? {},
        checkpoints: parsed.checkpoints ?? {},
        heartbeat: parsed.heartbeat ?? null,
      };
    } catch (e) {
      // A truncated or hand-edited file. NOT empty: reading it as empty would
      // make the keeper re-walk from the floor and a page report every position
      // unindexed, both silently.
      throw new Error(`fill store at ${this.path} is not readable JSON: ${String(e)}`);
    }
  }

  private write(db: FileShape): void {
    mkdirSync(dirname(this.path), {recursive: true});
    // Write beside the target and rename over it, so a kill mid-write leaves the
    // previous store intact rather than half a file. The keeper is explicitly
    // expected to be killed.
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(db), "utf8");
    renameSync(tmp, this.path);
  }

  async readFills(address: string, token?: string): Promise<Fill[]> {
    const who = (address ?? "").toLowerCase();
    const what = token?.toLowerCase();
    const out: Fill[] = [];
    for (const f of Object.values(this.load().fills)) {
      if (f.address !== who) continue;
      if (what && f.token !== what) continue;
      out.push(f);
    }
    // Oldest first, matching `byOldestFirst`. The fold sorts anyway; this is so
    // that anything reading the rows directly - a trade history panel - gets
    // them in ledger order rather than in whatever order the keys landed.
    out.sort((a, b) => (a.block !== b.block ? a.block - b.block : a.logIndex - b.logIndex));
    return out;
  }

  async writeFills(rows: readonly Fill[]): Promise<number> {
    if (rows.length === 0) return 0;
    const db = this.load();
    let added = 0;
    for (const row of rows) {
      const f = normaliseFill(row);
      const key = fillKey(f);
      if (!(key in db.fills)) added++;
      db.fills[key] = f;
    }
    this.write(db);
    return added;
  }

  /// ALWAYS, because a JSON document has no schema to migrate. The whole point
  /// of the file driver is that the write path is drivable on a laptop with no
  /// credentials, so it must not be the thing that withholds a launch.
  async quoteProvenance(): Promise<boolean> {
    return true;
  }

  async readCheckpoint(token: string): Promise<TokenCheckpoint | null> {
    return this.load().checkpoints[(token ?? "").toLowerCase()] ?? null;
  }

  async writeCheckpoint(cp: TokenCheckpoint): Promise<void> {
    const db = this.load();
    db.checkpoints[cp.token.toLowerCase()] = {...cp, token: cp.token.toLowerCase()};
    this.write(db);
  }

  async readCheckpoints(): Promise<TokenCheckpoint[]> {
    return Object.values(this.load().checkpoints);
  }

  async knownWallets(): Promise<string[]> {
    const out = new Set<string>();
    for (const f of Object.values(this.load().fills)) out.add(f.address);
    return [...out];
  }

  async readSnapshots(address: string): Promise<CashSnapshot[]> {
    const who = (address ?? "").toLowerCase();
    const out: CashSnapshot[] = [];
    for (const s of Object.values(this.load().snapshots)) {
      if (s.address === who) out.push(s);
    }
    out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    return out;
  }

  async writeSnapshots(rows: readonly CashSnapshot[]): Promise<number> {
    if (rows.length === 0) return 0;
    const db = this.load();
    let added = 0;
    for (const row of rows) {
      const s = {...row, address: row.address.toLowerCase()};
      const key = snapshotKey(s);
      if (!(key in db.snapshots)) added++;
      db.snapshots[key] = s;
    }
    this.write(db);
    return added;
  }

  async snapshottedOn(day: string): Promise<Set<string>> {
    const out = new Set<string>();
    for (const s of Object.values(this.load().snapshots)) {
      if (s.day === day) out.add(s.address);
    }
    return out;
  }

  async readHeartbeat(): Promise<KeeperHeartbeat | null> {
    return this.load().heartbeat;
  }

  async writeHeartbeat(hb: KeeperHeartbeat): Promise<void> {
    const db = this.load();
    db.heartbeat = hb;
    this.write(db);
  }
}

/* ------------------------------------------------------------------ *
 * The Supabase driver
 * ------------------------------------------------------------------ */

const FILLS_TABLE = "argus_fills";
const CHECKPOINTS_TABLE = "argus_fill_checkpoints";
const HEARTBEAT_TABLE = "argus_keeper_heartbeat";
const SNAPSHOTS_TABLE = "argus_wallet_cash_daily";
/// A view, `select distinct address from argus_fills`. See fills.sql, where its
/// `security_invoker` setting is the load-bearing line.
const WALLETS_VIEW = "argus_fill_wallets";

/// Rows per PostgREST page when reading a whole collection.
///
/// PostgREST caps a response server-side anyway (1,000 by default on Supabase),
/// and a request that hits the cap comes back TRUNCATED rather than refused - so
/// a reader that does not page gets a silently short answer. That is the failure
/// this constant exists to prevent: a short wallet list means wallets that
/// quietly stop being sampled, and a gap in a series nobody can backfill.
const PAGE_ROWS = 1_000;

/// The single row of the heartbeat table. One row, one id, upserted forever.
const HEARTBEAT_ID = "pnl";

/// The rows as Postgres holds them. SNAKE CASE ON THE WIRE, camel in the app,
/// and the two shapes are mapped explicitly below rather than by a helper: a
/// clever renamer is one typo away from writing a column that does not exist,
/// which PostgREST accepts into a JSONB-less table as a 400 nobody reads.
type FillRowJson = {
  fill_key: string;
  address: string;
  token: string;
  block: number;
  tx_hash: string;
  log_index: number;
  kind: FillKind;
  qty_raw: string;
  usdc6: string;
  price_usdc6_x18: string;
  source: FillSource;
  account_source: AccountSource;
  ts_sec: number | null;
  /// The provenance columns. OPTIONAL IN THE TYPE because a database where the
  /// migration has not run does not return the keys at all, and the read path
  /// has to survive that rather than produce a row of undefineds. See
  /// `quoteProvenance`.
  quote_raw?: string | null;
  quote_asset?: string | null;
  quote_decimals?: number | null;
  quote_price_usdc6_x18?: string | null;
  quote_price_block?: number | null;
};

type CheckpointRowJson = {
  token: string;
  from_block: number;
  through_block: number;
  sources: FillSource[];
  fills: number;
  unattributed: number;
  protocol_moves: number;
  updated_at: string;
};

type SnapshotRowJson = {
  snapshot_key: string;
  address: string;
  day: string;
  usdc6: string;
  block: number;
  ts_sec: number;
};

type HeartbeatRowJson = {
  id: string;
  last_run_started_at: string | null;
  last_run_finished_at: string | null;
  head_block: number;
  safe_head_block: number;
  tokens: number;
  errors: number;
  last_snapshot_day: string | null;
  snapshot_wallets: number;
  snapshot_failures: number;
  driver: DriverName;
};

/**
 * Supabase over PostgREST, with no client library.
 *
 * NO `@supabase/supabase-js`, for the reason lib/profile/store.ts spells out:
 * the package is not a dependency, a literal dynamic import of an absent package
 * fails `tsc --noEmit` with TS2307, and PostgREST is a plain HTTP API that
 * `fetch` reaches with no package at all.
 *
 * The service role key bypasses row-level security by design and NEVER leaves
 * this process. `fills.sql` grants no policy, so the key is the only way in.
 */
class SupabaseFillStore implements FillStore {
  readonly driver = "supabase" as const;
  readonly note: string | null;
  private readonly url: string;
  private readonly key: string;

  constructor(url: string, key: string, note: string | null) {
    this.url = url;
    this.key = key;
    this.note = note;
  }

  private async call(path: string, init: RequestInit & {prefer?: string} = {}): Promise<Response> {
    const {prefer, ...rest} = init;
    let res: Response;
    try {
      res = await fetch(`${this.url}/rest/v1/${path}`, {
        ...rest,
        headers: {
          apikey: this.key,
          Authorization: `Bearer ${this.key}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(prefer ? {Prefer: prefer} : {}),
          ...(rest.headers ?? {}),
        },
        cache: "no-store",
      });
    } catch (e) {
      // Unreachable is a THROW, never an empty ledger. See `readFills`.
      throw new Error(`supabase unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      // The body carries Postgres' own message, useful in a keeper log and never
      // to be handed to a caller: it names tables, columns and constraints.
      const detail = await res.text().catch(() => "");
      throw new Error(`supabase ${res.status} on ${path}: ${detail.slice(0, 300)}`);
    }
    return res;
  }

  private async rows<T>(path: string): Promise<T[]> {
    const res = await this.call(path);
    const body = (await res.json().catch(() => null)) as T[] | null;
    if (!Array.isArray(body)) throw new Error(`supabase returned a non-array for ${path}`);
    return body;
  }

  async readFills(address: string, token?: string): Promise<Fill[]> {
    const a = encodeURIComponent((address ?? "").toLowerCase());
    const t = token ? `&token=eq.${encodeURIComponent(token.toLowerCase())}` : "";
    const rows = await this.rows<FillRowJson>(
      `${FILLS_TABLE}?address=eq.${a}${t}&select=*&order=block.asc,log_index.asc`,
    );
    return rows.map((r) => ({
      address: r.address,
      token: r.token,
      block: r.block,
      txHash: r.tx_hash,
      logIndex: r.log_index,
      kind: r.kind,
      qtyRaw: r.qty_raw,
      usdc6: r.usdc6,
      priceUsdc6X18: r.price_usdc6_x18,
      source: r.source,
      accountSource: r.account_source,
      tsSec: r.ts_sec,
      // `?? null` rather than passed through, so a database without the
      // migration and a row written before it read the same way: absent.
      quoteRaw: r.quote_raw ?? null,
      quoteAsset: r.quote_asset ?? null,
      quoteDecimals: r.quote_decimals ?? null,
      quotePriceUsdc6X18: r.quote_price_usdc6_x18 ?? null,
      quotePriceBlock: r.quote_price_block ?? null,
    }));
  }

  /// 🔴 PROBED ONCE AND MEMOISED, AND THE MEMO IS THE POINT. It is asked before
  /// every batch, and a round trip per batch on a backfill would be thousands of
  /// requests to learn one unchanging fact about a schema.
  ///
  /// A 4xx IS AN ANSWER AND A 5xx IS NOT. PostgREST replies to an unknown column
  /// in `select` with a 400, which is the migration not having run: a real,
  /// stable no. An endpoint that is down, refusing or rate limiting says nothing
  /// about the schema, and latching "no" on it would silently shrink the index
  /// for the life of the process. So anything that is not a clean yes or a clean
  /// 4xx THROWS, and the run fails loudly before it writes a row.
  ///
  /// 🔴 IT ASKS FOR ALL FIVE, NOT ONE. A half-applied migration - one alter run,
  /// the editor closed - answers 200 to a probe for `quote_asset` alone, and
  /// `writeFills` then sends five keys and takes a 400 on the WHOLE batch, which
  /// stops the ~194 USDC launches indexing too. Five names in one `select` cost
  /// the same single request and make the probe ask the question the write
  /// actually poses.
  private provenance: Promise<boolean> | null = null;

  async quoteProvenance(): Promise<boolean> {
    if (!this.provenance) {
      this.provenance = (async () => {
        const columns = "quote_raw,quote_asset,quote_decimals,quote_price_usdc6_x18,quote_price_block";
        let res: Response;
        try {
          res = await fetch(`${this.url}/rest/v1/${FILLS_TABLE}?select=${columns}&limit=1`, {
            headers: {
              apikey: this.key,
              Authorization: `Bearer ${this.key}`,
              Accept: "application/json",
            },
            cache: "no-store",
          });
        } catch (e) {
          throw new Error(
            `supabase unreachable while checking for the quote provenance columns: ` +
              `${e instanceof Error ? e.message : String(e)}`,
          );
        }
        if (res.ok) return true;
        if (res.status >= 400 && res.status < 500) return false;
        throw new Error(`supabase ${res.status} while checking for the quote provenance columns`);
      })();
    }
    return this.provenance;
  }

  async writeFills(rows: readonly Fill[]): Promise<number> {
    if (rows.length === 0) return 0;
    // 🔴 THE COLUMNS ARE OMITTED ENTIRELY WHEN THEY DO NOT EXIST, never sent as
    // nulls. PostgREST rejects the WHOLE batch with a 400 for one unknown key,
    // so a keeper that sent them into an unmigrated table would write nothing at
    // all - including for the ~194 USDC launches that need none of this.
    const withProvenance = await this.quoteProvenance();
    const body: FillRowJson[] = rows.map((row) => {
      const f = normaliseFill(row);
      return {
        fill_key: fillKey(f),
        address: f.address,
        token: f.token,
        block: f.block,
        tx_hash: f.txHash,
        log_index: f.logIndex,
        kind: f.kind,
        qty_raw: f.qtyRaw,
        usdc6: f.usdc6,
        price_usdc6_x18: f.priceUsdc6X18,
        source: f.source,
        account_source: f.accountSource,
        ts_sec: f.tsSec,
        ...(withProvenance
          ? {
              quote_raw: f.quoteRaw ?? null,
              quote_asset: f.quoteAsset ?? null,
              quote_decimals: f.quoteDecimals ?? null,
              quote_price_usdc6_x18: f.quotePriceUsdc6X18 ?? null,
              quote_price_block: f.quotePriceBlock ?? null,
            }
          : {}),
      };
    });
    // Upsert on `fill_key`, which is the primary key. `return=representation`
    // rather than `minimal` because the count of rows that were NEW is what the
    // keeper prints, and merge-duplicates gives no other way to learn it.
    //
    // 🔴 IT CANNOT DISTINGUISH INSERTED FROM UPDATED, so this reports the whole
    // batch. The file driver's number is exact; this one is an upper bound, and
    // the keeper's own re-run check must not be built on it alone.
    const res = await this.call(FILLS_TABLE, {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify(body),
    });
    void res;
    return body.length;
  }

  async readCheckpoint(token: string): Promise<TokenCheckpoint | null> {
    const t = encodeURIComponent((token ?? "").toLowerCase());
    const rows = await this.rows<CheckpointRowJson>(
      `${CHECKPOINTS_TABLE}?token=eq.${t}&select=*&limit=1`,
    );
    return rows[0] ? checkpointFrom(rows[0]) : null;
  }

  async writeCheckpoint(cp: TokenCheckpoint): Promise<void> {
    await this.call(CHECKPOINTS_TABLE, {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify([
        {
          token: cp.token.toLowerCase(),
          from_block: cp.fromBlock,
          through_block: cp.throughBlock,
          sources: cp.sources,
          fills: cp.fills,
          unattributed: cp.unattributed,
          protocol_moves: cp.protocolMoves,
          updated_at: cp.updatedAt,
        },
      ]),
    });
  }

  async readCheckpoints(): Promise<TokenCheckpoint[]> {
    const rows = await this.rows<CheckpointRowJson>(`${CHECKPOINTS_TABLE}?select=*`);
    return rows.map(checkpointFrom);
  }

  /// Every row of a collection, paged.
  ///
  /// 🔴 PAGED BECAUSE A TRUNCATED POSTGREST RESPONSE LOOKS EXACTLY LIKE A
  /// COMPLETE ONE. Supabase caps a response at 1,000 rows by default and returns
  /// the first 1,000 with a 200, so a single unpaged request for the wallet list
  /// silently stops sampling everybody past the cap - and a day nobody sampled
  /// is a day no later run can recover. A short page is the terminator, so a
  /// server cap LOWER than `PAGE_ROWS` still terminates correctly, just in more
  /// requests.
  private async allRows<T>(path: string, order: string): Promise<T[]> {
    const out: T[] = [];
    for (let offset = 0; ; offset += PAGE_ROWS) {
      const sep = path.includes("?") ? "&" : "?";
      const page = await this.rows<T>(
        `${path}${sep}order=${order}&limit=${PAGE_ROWS}&offset=${offset}`,
      );
      out.push(...page);
      if (page.length < PAGE_ROWS) return out;
    }
  }

  async knownWallets(): Promise<string[]> {
    // A VIEW rather than a `select=address` over every fill, because the fills
    // table is the largest thing here and the distinct wallet count is a small
    // fraction of it. Postgres does the DISTINCT.
    const rows = await this.allRows<{address: string}>(
      `${WALLETS_VIEW}?select=address`,
      "address.asc",
    );
    return rows.map((r) => r.address);
  }

  async readSnapshots(address: string): Promise<CashSnapshot[]> {
    const a = encodeURIComponent((address ?? "").toLowerCase());
    const rows = await this.allRows<SnapshotRowJson>(
      `${SNAPSHOTS_TABLE}?address=eq.${a}&select=*`,
      "day.asc",
    );
    return rows.map((r) => ({
      address: r.address,
      day: r.day,
      usdc6: r.usdc6,
      block: r.block,
      tsSec: r.ts_sec,
    }));
  }

  async writeSnapshots(rows: readonly CashSnapshot[]): Promise<number> {
    if (rows.length === 0) return 0;
    const body: SnapshotRowJson[] = rows.map((row) => {
      const s = {...row, address: row.address.toLowerCase()};
      return {
        snapshot_key: snapshotKey(s),
        address: s.address,
        day: s.day,
        usdc6: s.usdc6,
        block: s.block,
        ts_sec: s.tsSec,
      };
    });
    await this.call(SNAPSHOTS_TABLE, {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify(body),
    });
    // An upper bound, not a count of inserts: a PostgREST upsert cannot say
    // which rows it replaced. The same caveat `writeFills` carries.
    return body.length;
  }

  async snapshottedOn(day: string): Promise<Set<string>> {
    const d = encodeURIComponent(day);
    const rows = await this.allRows<{address: string}>(
      `${SNAPSHOTS_TABLE}?day=eq.${d}&select=address`,
      "address.asc",
    );
    return new Set(rows.map((r) => r.address));
  }

  async readHeartbeat(): Promise<KeeperHeartbeat | null> {
    const rows = await this.rows<HeartbeatRowJson>(
      `${HEARTBEAT_TABLE}?id=eq.${HEARTBEAT_ID}&select=*&limit=1`,
    );
    const r = rows[0];
    if (!r) return null;
    return {
      lastRunStartedAt: r.last_run_started_at,
      lastRunFinishedAt: r.last_run_finished_at,
      headBlock: r.head_block,
      safeHeadBlock: r.safe_head_block,
      tokens: r.tokens,
      errors: r.errors,
      // `?? null` and `?? 0`, because a database where the snapshot migration
      // has not run returns no such key at all. Undefined reaching a caller
      // means the same thing here, but normalising at the boundary keeps the
      // "did this run" test to one comparison rather than two.
      lastSnapshotDay: r.last_snapshot_day ?? null,
      snapshotWallets: r.snapshot_wallets ?? 0,
      snapshotFailures: r.snapshot_failures ?? 0,
      driver: r.driver,
    };
  }

  async writeHeartbeat(hb: KeeperHeartbeat): Promise<void> {
    await this.call(HEARTBEAT_TABLE, {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify([
        {
          id: HEARTBEAT_ID,
          last_run_started_at: hb.lastRunStartedAt,
          last_run_finished_at: hb.lastRunFinishedAt,
          head_block: hb.headBlock,
          safe_head_block: hb.safeHeadBlock,
          tokens: hb.tokens,
          errors: hb.errors,
          last_snapshot_day: hb.lastSnapshotDay,
          snapshot_wallets: hb.snapshotWallets,
          snapshot_failures: hb.snapshotFailures,
          driver: hb.driver,
        },
      ]),
    });
  }
}

function checkpointFrom(r: CheckpointRowJson): TokenCheckpoint {
  return {
    token: r.token,
    fromBlock: r.from_block,
    throughBlock: r.through_block,
    // A null array column reads as no sources rather than as every source: a
    // page must say "we do not know what was indexed" rather than assert a
    // complete history.
    sources: Array.isArray(r.sources) ? r.sources : [],
    fills: r.fills,
    unattributed: r.unattributed,
    protocolMoves: r.protocol_moves,
    updatedAt: r.updated_at,
  };
}

/* ------------------------------------------------------------------ *
 * The choice
 * ------------------------------------------------------------------ */

let cached: FillStore | null = null;

/// Build a store from an explicit choice. Exported for tests, which point the
/// file driver at a temporary directory rather than at the app's own.
export function fillStoreFor(choice: FillDriverChoice): FillStore {
  return choice.driver === "supabase"
    ? new SupabaseFillStore(choice.url, choice.key, choice.note)
    : new FileFillStore(choice.dir, choice.note);
}

/// The process's store, built once. Memoised because the environment does not
/// change under a running process and because the file driver resolves its path
/// in the constructor.
export function fillStore(): FillStore {
  if (!cached) cached = fillStoreFor(chooseFillDriver(process.env));
  return cached;
}
