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
  /// The quote leg in 6dp USDC, MAGNITUDE, decimal string. NEVER native 18dp.
  /// On Arc the gas token is USDC and the two views are one balance exactly
  /// 1e12 apart, so a native figure stored here is a basis a trillion times too
  /// large and nothing downstream would notice.
  usdc6: string;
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

  readCheckpoint(token: string): Promise<TokenCheckpoint | null>;
  writeCheckpoint(cp: TokenCheckpoint): Promise<void>;
  /// Every token's checkpoint, for the health fold and for a page that wants to
  /// say how far back a basis reaches.
  readCheckpoints(): Promise<TokenCheckpoint[]>;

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
  heartbeat: KeeperHeartbeat | null;
};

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
        return {fills: {}, checkpoints: {}, heartbeat: null};
      }
      throw e;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<FileShape>;
      return {
        fills: parsed.fills ?? {},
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

type HeartbeatRowJson = {
  id: string;
  last_run_started_at: string | null;
  last_run_finished_at: string | null;
  head_block: number;
  safe_head_block: number;
  tokens: number;
  errors: number;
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
    }));
  }

  async writeFills(rows: readonly Fill[]): Promise<number> {
    if (rows.length === 0) return 0;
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
