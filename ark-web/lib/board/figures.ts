/**
 * THE BOARD'S FOUR MISSING COLUMNS, OUT OF THE FILLS INDEX, IN ONE PASS.
 *
 * 24h change, 24h volume, a traders count and a sparkline are four questions
 * about the same thing: who traded what, when, and at what price. `argus_fills`
 * already holds exactly that per swap across every launch, so all four come out
 * of one read of it and none of them costs an `eth_getLogs`. That matters more
 * here than it reads: Arc mines about 171,000 blocks a day against a 10,000
 * block log cap, so the same four columns computed from the chain would be
 * seventeen requests per token per day and are simply not buildable.
 *
 * 🔴 POSTGREST CAPS EVERY RESPONSE AT 1,000 ROWS AND SAYS SO ONLY IN A HEADER.
 * `limit=5000` returns 1,000. `Range: 0-4999` returns 1,000. The table holds
 * 5,688 rows today, so the obvious "select the whole board in one query" reads
 * the first 1,000 and looks perfect: it returns 200, it parses, it folds, and
 * every volume and traders count it produces is short by whatever fell off the
 * end. This file therefore pages, and {MAX_PAGES} exists so that running out of
 * pages is an ERROR rather than a quietly smaller number. See {readPages}.
 *
 * 🔴 THE FIGURES ARE ONLY AS CURRENT AS THE KEEPER, AND THE KEEPER STOPS. It
 * finished a clean run and then stopped for three hours while this was being
 * written, which is the ordinary state of every keeper on this project. So
 * {keeperHealth} is folded PER TOKEN and carried on every row, the 24h window is
 * anchored on the WALL CLOCK rather than on the index's own frontier, and a
 * stale index therefore under-reports volume and dashes the change instead of
 * presenting an old day as today's. A figure that cannot say "as of" does not
 * leave this file.
 *
 * WHAT IT IS NOT. It is not a holder count. Most supply on these launches
 * arrives by launch allocation and transfer rather than by swap, so folding
 * swap rows into a balance runs negative: one token here has 105 sells against
 * 61 buys. A fills index cannot answer "who holds this" and this file never
 * claims to. {TokenFigures.traders} is distinct wallets that have EVER traded,
 * which is a real number and a different one, and the label is `traders`.
 */
import {cache} from "react";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";

import {change24hPct, spark24h, type SeriesPoint} from "@/lib/change24h";
import {
  chooseFillDriver,
  fillDriverNote,
  fillStore,
  keeperHealth,
  type DriverName,
  type Fill,
  type KeeperHealth,
  type KeeperHeartbeat,
  type TokenCheckpoint,
} from "@/lib/portfolio/fills";

/// The columns a figure needs, and no others.
///
/// DERIVED FROM {Fill} RATHER THAN REDECLARED, so a rename in the store breaks
/// this file at compile time instead of at runtime with a column of undefineds.
/// The projection is narrow because it crosses the wire 5,688 times: the store's
/// own `readFills` selects `*`, which drags a transaction hash and a 78-digit
/// quantity along for figures that use neither.
export type FigureFill = Pick<
  Fill,
  "token" | "address" | "kind" | "usdc6" | "priceUsdc6X18" | "tsSec"
>;

/// One token's four figures, plus how much they can be trusted.
///
/// EVERY FIELD IS JSON, no bigint and no Map, because `components/TokenIndex.tsx`
/// is a client component and this crosses that boundary whole. USDC is a 6dp
/// decimal string for the same reason `BoardEntry.marketCapUsdc6` is.
export type TokenFigures = {
  /// Lowercase, matching the key it is stored under.
  token: string;
  /// 🔴 THREE STATES, AND THE WHOLE POINT OF THE TYPE. `unindexed` means the
  /// keeper has no checkpoint for this launch, so every figure below is null and
  /// the row must say "not indexed". `current` and `stale` both carry real
  /// figures; `stale` means the window they describe is partly unwalked, so the
  /// volume is a FLOOR and the change has probably already refused to speak.
  /// A token with no trades is `current` with zeros, which is a different
  /// sentence from all three and must render as one.
  state: "unindexed" | "current" | "stale";
  /// Sum of both legs over the last 24 hours, 6dp USDC as a decimal string.
  /// Both legs, so a $100 buy and a $100 sell is $200 of volume, which is what
  /// every venue on the chain means by the word.
  volume24hUsdc6: string | null;
  /// Fills in the window. Not trades by distinct people, and not orders.
  trades24h: number | null;
  /// 🔴 DISTINCT WALLETS THAT HAVE EVER TRADED IT, NEVER HOLDERS. See the header.
  /// It counts transaction SUBMITTERS, because a swap log names a router and not
  /// a trader, so an aggregator or a smart-contract wallet lands here as one
  /// wallet rather than as the several people behind it. It is a floor whenever
  /// the checkpoints report `unattributed` swaps, which are ones the keeper saw
  /// and could not attribute at all.
  traders: number | null;
  /// The same count restricted to the window. Free from the same fold, and the
  /// more useful of the two on a busy day.
  traders24h: number | null;
  /// From {change24hPct} and {spark24h}, unchanged, fed this token's fills as a
  /// price series, and then PAIRED: null together or non-null together, always.
  /// 🔴 The two do NOT agree on their own off a fills series, which is what
  /// {pairedMove} is for and why a launch younger than a day shows neither.
  change24hPct: number | null;
  spark24h: number[] | null;
  /// 0 to 1 against the busiest row on this board, log scaled. See {heatOf}.
  volumeHeat: number | null;
  tradersHeat: number | null;
  /// The block this token's rows are good through, and how long since the run
  /// that wrote them finished. Null only when `unindexed`.
  asOfBlock: number | null;
  ageMs: number | null;
};

/// The board's figures, or the reason there are none.
///
/// 🔴 `ok: false` IS A THIRD THING AND NOT AN EMPTY BOARD. A store that cannot
/// be reached answering "no fills" would render every launch as untraded, which
/// a reader cannot tell from a launch that genuinely is. Same contract as
/// `readFills`, which throws rather than returning `[]`.
export type BoardFigures =
  | {
      ok: false;
      driver: DriverName;
      note: string | null;
      /// Safe to show. Never carries a Postgres message: those name tables,
      /// columns and constraints.
      reason: string;
    }
  | {
      ok: true;
      driver: DriverName;
      /// The one line about durability, from {fillDriverNote}. A board reading
      /// figures out of a JSON file beside a dev server is not a board reading
      /// them out of Postgres, and only one of those survives a deploy.
      note: string | null;
      /// The verdict over every token asked about, which is the LOWEST of them:
      /// the board is only as current as its most neglected launch. Use it for
      /// the page's own "as of" line; use `TokenFigures.state` for a row's.
      health: KeeperHealth;
      /// ISO 8601 of the keeper's last finished run, for that line. Null means
      /// no run has ever finished.
      asOf: string | null;
      /// Swaps the keeper saw and dropped, summed over the tokens asked about.
      /// `unattributed` above zero makes every `traders` count a floor;
      /// `protocolMoves` are tax swap-backs and fee cranks, excluded by
      /// construction, which is why volume here is trading and not machinery.
      unattributed: number;
      protocolMoves: number;
      byToken: Record<string, TokenFigures>;
      /// What the read cost. Reported rather than logged because a board that
      /// silently grew to forty pages is a board about to time out.
      rowsScanned: number;
      requests: number;
      ms: number;
    };

/// Everything one pass reads, before any of it means anything.
///
/// SPLIT OUT SO THE FOLD IS PURE. {foldFigures} is where every judgement lives
/// and it touches no network and no clock, so the three states, the staleness
/// boundary and the heat ramp are all assertable from a literal.
export type IndexRead = {
  rows: readonly FigureFill[];
  checkpoints: readonly TokenCheckpoint[];
  heartbeat: KeeperHeartbeat | null;
  driver: DriverName;
  note: string | null;
  rowsScanned: number;
  requests: number;
  ms: number;
};

const DAY_SEC = 86_400;

/// 🔴 POSTGREST'S OWN CEILING, MEASURED RATHER THAN ASSUMED, AND NOT A CHOICE.
/// Asking for more returns this many anyway and reports the truncation only in
/// `Content-Range`, so a reader that trusts the array length silently loses
/// every row past it.
const PAGE = 1_000;

/// The point at which paging is a bug rather than a big table.
///
/// 64,000 rows is more than eleven times the current index. Reaching it means
/// the keyset stopped advancing, which is a loop that would otherwise run until
/// the request times out, so it THROWS. A short read must never reach the fold:
/// a truncated scan produces a smaller volume and a lower traders count and
/// looks exactly like a quiet day.
const MAX_PAGES = 64;

/// Above this many tokens the `in.()` filter is dropped and the whole index is
/// scanned instead.
///
/// A filtered URL is about 44 bytes per address, so 120 is a little over 5KB,
/// which is comfortable against the 8KB request line that proxies commonly
/// refuse. Past it an unfiltered scan costs at most a few more pages and the
/// fold ignores the tokens nobody asked about, whereas a rejected URL costs the
/// whole board.
const MAX_FILTER_TOKENS = 120;

/// Where the file driver keeps its document.
///
/// 🔴 DUPLICATES ONE LINE OF `FileFillStore`, which resolves the same path in its
/// constructor and does not expose it on the `FillStore` interface. The
/// interface has no board-wide read at all, which is the real gap: this file
/// wants every wallet's rows for a set of tokens and the store only offers one
/// wallet's. If that method ever lands, delete both readers below and call it.
const FILL_FILE = "fills.json";

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

/// Only ever an address, and lowercase.
///
/// The token list arrives from the board, which builds it from launch records,
/// so this should never reject. It runs anyway because these values are
/// interpolated into a URL: a shape check is the cheapest possible answer to
/// that, and it costs one regex per launch.
/// EXPORTED SO THE MEMO KEY CAN BE PINNED, not because anything else wants it.
/// `readIndex` is memoised on this function's output joined with commas, and a
/// second caller that normalises even slightly differently misses the memo and
/// silently pays another full paged scan. lib/board/crown.test.ts asserts that
/// two spellings of one board produce one key.
export function addressesOf(tokens: readonly string[]): string[] {
  const out = new Set<string>();
  for (const t of tokens) {
    const a = (t ?? "").trim().toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(a)) out.add(a);
  }
  return [...out].sort();
}

type FillRowJson = {
  fill_key: string;
  token: string;
  address: string;
  kind: Fill["kind"];
  usdc6: string;
  price_usdc6_x18: string;
  ts_sec: number | null;
};

/// The Supabase read, paged on the primary key.
///
/// KEYSET AND NOT OFFSET, because the keeper writes while a page is being
/// served. Under `offset` a row inserted before the cursor shifts every later
/// page by one and a row is skipped outright, which is undetectable in the
/// result. `fill_key` is the primary key, so `fill_key > last` resumes at a
/// point that cannot move.
///
/// The cost of that is that the pages are SEQUENTIAL. Six round trips at about
/// 110ms each is the measured 660ms for the whole index, which is why the
/// caller memoises rather than why this parallelises.
async function readPagesSupabase(
  url: string,
  key: string,
  tokens: readonly string[],
): Promise<{rows: FigureFill[]; requests: number}> {
  const filter =
    tokens.length > 0 && tokens.length <= MAX_FILTER_TOKENS
      ? `&token=in.(${tokens.map((t) => `"${t}"`).join(",")})`
      : "";
  const rows: FigureFill[] = [];
  let after = "";
  let requests = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const cursor = after ? `&fill_key=gt.${after}` : "";
    const path =
      `argus_fills?select=fill_key,token,address,kind,usdc6,price_usdc6_x18,ts_sec` +
      `&order=fill_key.asc&limit=${PAGE}${filter}${cursor}`;

    let res: Response;
    try {
      res = await fetch(`${url}/rest/v1/${path}`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });
    } catch (e) {
      throw new Error(`fills index unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      // The body carries Postgres' own message and never leaves this line: it
      // names tables, columns and constraints. Same rule as `SupabaseFillStore`.
      await res.text().catch(() => "");
      throw new Error(`fills index refused the read (${res.status})`);
    }
    const body = (await res.json().catch(() => null)) as FillRowJson[] | null;
    if (!Array.isArray(body)) throw new Error("fills index returned a non-array");
    requests++;

    for (const r of body) rows.push(fillFrom(r));
    if (body.length < PAGE) return {rows, requests};

    const last = body[body.length - 1]?.fill_key;
    // A full page with no usable cursor would loop on the same rows forever.
    // Louder than a hang, and it cannot be mistaken for the end of the table.
    if (!last) throw new Error("fills index returned a full page with no cursor");
    after = encodeURIComponent(last);
  }
  throw new Error(`fills index did not end within ${MAX_PAGES} pages`);
}

function fillFrom(r: FillRowJson): FigureFill {
  return {
    token: r.token,
    address: r.address,
    kind: r.kind,
    usdc6: r.usdc6,
    priceUsdc6X18: r.price_usdc6_x18,
    tsSec: r.ts_sec,
  };
}

/// The file driver's read. One document, filtered in memory.
///
/// A MISSING FILE IS NO ROWS AND ANYTHING ELSE THROWS, matching `FileFillStore`
/// exactly. A permission error read as an empty index would render every launch
/// untraded.
function readPagesFile(dir: string, tokens: readonly string[]): {rows: FigureFill[]; requests: number} {
  const path = resolve(join(dir, FILL_FILE));
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return {rows: [], requests: 0};
    throw e;
  }
  let parsed: {fills?: Record<string, Fill>};
  try {
    parsed = JSON.parse(raw) as {fills?: Record<string, Fill>};
  } catch {
    throw new Error("the local fills file is not readable JSON");
  }
  const want = tokens.length > 0 ? new Set(tokens) : null;
  const rows: FigureFill[] = [];
  for (const f of Object.values(parsed.fills ?? {})) {
    if (want && !want.has(f.token)) continue;
    rows.push({
      token: f.token,
      address: f.address,
      kind: f.kind,
      usdc6: f.usdc6,
      priceUsdc6X18: f.priceUsdc6X18,
      tsSec: f.tsSec,
    });
  }
  return {rows, requests: 1};
}

/// One pass over the index, memoised for the render that asked for it.
///
/// `cache()` KEYS ON A STRING RATHER THAN ON THE ARRAY, because React memoises
/// on argument identity and two callers building the same token list from the
/// same board would each get their own six round trips. The same reason
/// `readBoard` is wrapped, and the same scope: one request, not a TTL.
const readIndex = cache(async (tokenCsv: string): Promise<IndexRead> => {
  const t0 = Date.now();
  const tokens = tokenCsv ? tokenCsv.split(",") : [];
  const choice = chooseFillDriver(process.env);
  const note = fillDriverNote(choice);

  const store = fillStore();
  // Checkpoints and the heartbeat go through the store, which already reads
  // both on either driver. Only the board-wide fill read is hand-rolled, and
  // only because the interface has no method for it.
  const [checkpoints, heartbeat] = await Promise.all([store.readCheckpoints(), store.readHeartbeat()]);

  const {rows, requests} =
    choice.driver === "supabase"
      ? await readPagesSupabase(choice.url, choice.key, tokens)
      : readPagesFile(choice.dir, tokens);

  return {
    rows,
    checkpoints,
    heartbeat,
    driver: choice.driver,
    note,
    rowsScanned: rows.length,
    requests,
    ms: Date.now() - t0,
  };
});

/// The same paged read, for a SECOND fold over the same rows.
///
/// 🔴 IT EXISTS SO THE SECOND FOLD IS FREE, AND IT MUST NORMALISE THE TOKEN LIST
/// ITSELF TO BE. `readIndex` is memoised by `cache()` on its string argument, so
/// a caller that builds that string even slightly differently - unsorted, mixed
/// case, a duplicate left in - misses the memo and pays six more round trips on
/// every home page render, with nothing on screen saying so. `addressesOf` is
/// module private and is the only spelling that hits; exporting the raw
/// `readIndex` would hand every caller the chance to get it wrong. So callers
/// hand over the board's addresses in any order and this makes the key.
///
/// lib/board/crown.ts is the first caller: first crossings of $30,000 come out
/// of the same `argus_fills` rows the four columns above are already paged for,
/// so the crown costs one extra fold and zero requests. Check that claim with
/// `IndexRead.requests`, which a second call inside one render reports as the
/// first call's number rather than adding to it.
export async function readBoardIndex(tokens: readonly string[]): Promise<IndexRead> {
  return readIndex(addressesOf(tokens).join(","));
}

/* ------------------------------------------------------------------ *
 * The fold
 * ------------------------------------------------------------------ */

/// A 6dp amount out of the store, or zero.
///
/// Same rule as the store's own parse: anything that is not a run of digits is
/// zero rather than `NaN`, so a hand-edited row drops out of a total instead of
/// poisoning it.
function usdc6Of(v: string | null | undefined): bigint {
  if (typeof v !== "string" || !/^\d+$/.test(v.trim())) return 0n;
  return BigInt(v.trim());
}

/// A magnitude on a log ramp, for the render layer to paint with.
///
/// LOG AND NOT LINEAR, because the spread is four orders of magnitude: 24h
/// volume across this board runs from $9.61 to $40,338, and a linear ramp puts
/// twenty of twenty-two rows within a rounding error of zero and encodes
/// nothing. Log1p keeps the smallest row at about 0.22 and the largest at 1.
///
/// The float lives here and only here. Every amount is summed as an integer and
/// only becomes a Number for this, after a divide to whole dollars so that a
/// board totalling more than nine billion dollars still fits.
function heatOf(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  const h = Math.log1p(value) / Math.log1p(max);
  return h < 0 ? 0 : h > 1 ? 1 : h;
}

/// A 6dp total as the whole dollars the ramp is scaled in.
///
/// 🔴 ANY VOLUME AT ALL IS AT LEAST ONE. Integer division sends fifty cents to
/// zero, and a row with fifty cents of trading would then paint identically to a
/// row with none, which is the same "two different things render alike" this
/// file exists to prevent, in the one encoding that carries no text beside it.
/// The ramp cannot resolve below a dollar, which is exactly why
/// `formatCompactUsd` prints "<$1" rather than "$0.50", so everything under a
/// dollar shares the floor and nothing under a dollar shares zero.
function rampDollars(usdc6: bigint): number {
  if (usdc6 <= 0n) return 0;
  const whole = Number(usdc6 / 1_000_000n);
  return whole > 0 ? whole : 1;
}

/// The move and its shape, and neither without the other.
///
/// 🔴 `spark24h` PROMISES THIS AND CANNOT KEEP IT ON A FILLS SERIES. Its own
/// docstring says it "returns null under exactly the same conditions as the
/// change above, so a row can never show a line without a figure", and on the
/// index series it was written for that holds, because a series sampled every
/// 1.4 hours always has a point near the 24 hour boundary. Fills are
/// event-driven and do not. Two real cases:
///
///   A launch younger than a day has plenty of recent fills, so `spark24h`
///   draws them, while `change24hPct` finds nothing within three hours of 24
///   hours ago and returns null. Measured live on ARCADIA: 25 trades, a
///   13 point line, and a dash beside it.
///
///   The other direction, from the same gap: a baseline up to three hours OLDER
///   than the window satisfies the change and is then filtered out of the spark,
///   which leaves a figure with no line.
///
/// So the pairing is enforced HERE rather than left to the render layer, because
/// a column headed 24h that draws a shape it will not put a number on is the
/// contradiction this codebase refuses. The cost is a young launch losing its
/// line until it has a full day behind it, which is visible and self-correcting.
/// The fix belongs in the tolerances in lib/change24h.ts, which is not this file.
/// 🔴 THE STALENESS GATE MOVED FROM THE TOKEN TO THE INDEX, AND THAT IS THE
/// WHOLE OF THE CHANGE.
///
/// `change24hPct` and `spark24h` used to refuse whenever the newest point was
/// over three hours old, and `figures.test.ts` defended that with a genuinely
/// good argument: "four hours past the last trade, which on a running keeper
/// means the token is quiet and on a stopped one means nobody looked. The two
/// are the same shape in the data, which is why this refuses rather than
/// guessing."
///
/// THAT IS TRUE OF THE FILLS ALONE AND FALSE OF WHAT THIS FUNCTION CAN SEE. The
/// fold already computes `keeperHealth` one line above the call - it has the
/// heartbeat and the checkpoint - so the two cases are NOT the same shape here.
/// A stopped keeper is `state: "stale"` or `"never-ran"`; a quiet token under a
/// running one is `"current"` with an old last fill. Refusing on the token's own
/// silence threw away the distinction the fold was already holding.
///
/// WHAT IT COST, measured on the live board: the 24h column read "—" on 23 of 25
/// tokens while Volume and Traders beside it were populated. Not because the
/// data was missing - $ARCASH had 567 traders and $17.4K of 24h volume - but
/// because nothing had traded in the last three hours, which for most tokens on
/// this pad is most of the time. It would have read that way with a perfectly
/// healthy keeper, forever.
///
/// So: the INDEX must be current, and then a quiet token's last trade is taken
/// as its current price, which is what it is. A price nobody traded is a price
/// that did not move.
function pairedMove(
  series: SeriesPoint[],
  nowSec: number,
  /// From {keeperHealth}. Anything but "current" means the index cannot speak
  /// for now, and neither figure is offered - which is the same refusal as
  /// before, moved to the thing that actually knows.
  keeper: "never-ran" | "stale" | "current",
): {pct: number | null; spark: number[] | null} {
  if (keeper !== "current") return {pct: null, spark: null};
  // "events", because `series` here is FILLS and not the sampled index
  // `change24hPct` defaults for. See the rule's own docstring: the default
  // demands a point within three hours of exactly a day ago, which an
  // event-driven series has no reason to contain, and it was returning null for
  // all but two of the board's twenty-five tokens.
  const pct = change24hPct(series, nowSec, "events");
  const spark = spark24h(series, nowSec, 24, "events");
  if (pct === null || spark === null) return {pct: null, spark: null};
  return {pct, spark};
}

type Acc = {
  traders: Set<string>;
  traders24h: Set<string>;
  trades24h: number;
  volume24h: bigint;
  series: SeriesPoint[];
};

/// Everything the four columns mean, over rows somebody else fetched.
///
/// PURE, AND TAKES `nowMs` RATHER THAN READING THE CLOCK, for the reason
/// {change24hPct} does: the staleness boundary and the 24h window are the two
/// things most worth asserting and neither is assertable against `Date.now`.
///
/// 🔴 THE WINDOW IS ANCHORED ON THE WALL CLOCK, NOT ON THE INDEX'S FRONTIER, and
/// that is the difference between a stale board and a lying one. Anchoring on
/// the keeper's last run would make a keeper that stopped six days ago render a
/// confident six-day-old day as today. Anchored here, a stopped keeper walks its
/// own rows out of the window: volume falls, the change refuses outright, and
/// `state` says why.
export function foldFigures(
  read: IndexRead,
  tokens: readonly string[],
  nowMs: number,
): BoardFigures {
  const want = addressesOf(tokens);
  const wanted = new Set(want);
  const nowSec = Math.floor(nowMs / 1_000);
  const since = nowSec - DAY_SEC;

  const cpByToken = new Map<string, TokenCheckpoint>();
  for (const cp of read.checkpoints) {
    const t = cp.token.toLowerCase();
    if (wanted.has(t)) cpByToken.set(t, cp);
  }

  const acc = new Map<string, Acc>();
  for (const t of wanted) {
    acc.set(t, {
      traders: new Set(),
      traders24h: new Set(),
      trades24h: 0,
      volume24h: 0n,
      series: [],
    });
  }

  for (const r of read.rows) {
    const a = acc.get(r.token.toLowerCase());
    if (!a) continue;
    const who = r.address.toLowerCase();
    // A wallet that traded is a trader whether or not the block carried a
    // timestamp, so this is counted before the window test rather than inside
    // it. Both known Arc endpoints do send one, so `tsSec` is null only when a
    // row was written against one that did not.
    a.traders.add(who);
    if (r.tsSec === null) continue;
    a.series.push({t: r.tsSec, p: r.priceUsdc6X18});
    if (r.tsSec < since) continue;
    a.trades24h++;
    a.volume24h += usdc6Of(r.usdc6);
    a.traders24h.add(who);
  }

  const board: Record<string, TokenFigures> = {};
  let maxVolDollars = 0;
  let maxTraders = 0;

  for (const t of want) {
    const cp = cpByToken.get(t);
    if (!cp) {
      // 🔴 NO CHECKPOINT IS NOT ZERO TRADES. The keeper has never walked this
      // launch, so there is no window to have been quiet in and every figure
      // below has to be absent rather than zero.
      board[t] = {
        token: t,
        state: "unindexed",
        volume24hUsdc6: null,
        trades24h: null,
        traders: null,
        traders24h: null,
        change24hPct: null,
        spark24h: null,
        volumeHeat: null,
        tradersHeat: null,
        asOfBlock: null,
        ageMs: null,
      };
      continue;
    }

    // Per token, against its OWN checkpoint. `keeperHealth` folds to the lowest
    // checkpoint of the ones it is asked about, so asked about one it answers
    // for one, and a single neglected launch cannot stale the whole board.
    //
    // `never-ran` reaching here means the rows exist but no run has ever
    // finished, which is not "unindexed" and is certainly not current. It reads
    // as stale, and the board-level `health` carries the precise story.
    const h = keeperHealth(read.heartbeat, [cp], nowMs);
    const a = acc.get(t)!;

    // 🔴 SORTED BY TIME, AND NOT OPTIONAL. Rows arrive ordered by `fill_key`,
    // which begins with a wallet address and so is effectively random in time.
    // `change24hPct` takes the LAST element as the newest price, so an unsorted
    // series hands it an arbitrary fill as "now" and it returns a confident
    // percentage between two unrelated moments.
    a.series.sort((x, y) => x.t - y.t);

    const volDollars = rampDollars(a.volume24h);
    if (volDollars > maxVolDollars) maxVolDollars = volDollars;
    if (a.traders.size > maxTraders) maxTraders = a.traders.size;

    // Both unchanged, fed this token's own fills, and then PAIRED. See {pairedMove}.
    const move = pairedMove(a.series, nowSec, h.state);

    board[t] = {
      token: t,
      state: h.state === "current" ? "current" : "stale",
      volume24hUsdc6: a.volume24h.toString(),
      trades24h: a.trades24h,
      traders: a.traders.size,
      traders24h: a.traders24h.size,
      change24hPct: move.pct,
      spark24h: move.spark,
      // Filled below: a ramp is relative to the board and the board is not
      // complete until every row is folded.
      volumeHeat: 0,
      tradersHeat: 0,
      asOfBlock: cp.throughBlock,
      ageMs: h.ageMs,
    };
  }

  for (const t of want) {
    const f = board[t];
    if (f.state === "unindexed") continue;
    f.volumeHeat = heatOf(rampDollars(usdc6Of(f.volume24hUsdc6)), maxVolDollars);
    f.tradersHeat = heatOf(f.traders ?? 0, maxTraders);
  }

  let unattributed = 0;
  let protocolMoves = 0;
  for (const cp of cpByToken.values()) {
    unattributed += cp.unattributed;
    protocolMoves += cp.protocolMoves;
  }

  return {
    ok: true,
    driver: read.driver,
    note: read.note,
    health: keeperHealth(read.heartbeat, [...cpByToken.values()], nowMs),
    asOf: read.heartbeat?.lastRunFinishedAt ?? null,
    unattributed,
    protocolMoves,
    byToken: board,
    rowsScanned: read.rowsScanned,
    requests: read.requests,
    ms: read.ms,
  };
}

/* ------------------------------------------------------------------ *
 * The entry point
 * ------------------------------------------------------------------ */

/// The board's four columns for the launches it is about to render.
///
/// ONE READ FOR THE WHOLE BOARD, not one per token: the token list narrows a
/// single paged scan, so twenty-two launches and two hundred cost the same
/// number of round trips for the same number of rows.
///
/// Never throws. A store that cannot be read comes back as `ok: false` with a
/// reason safe to put on a page, because a board that renders without its
/// volume column is a board and a board that throws is a 500.
export async function boardFigures(
  tokens: readonly string[],
  nowMs: number = Date.now(),
): Promise<BoardFigures> {
  const want = addressesOf(tokens);
  try {
    const read = await readIndex(want.join(","));
    return foldFigures(read, want, nowMs);
  } catch (e) {
    const choice = chooseFillDriver(process.env);
    return {
      ok: false,
      driver: choice.driver,
      note: fillDriverNote(choice),
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}
