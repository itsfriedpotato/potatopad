/// TradingView Charting Library datafeed for Arc.
///
/// Bridges `GET /api/candles` to the library's `IBasicDataFeed` contract. The
/// shape is taken from the not.trade terminal's datafeed
/// (not-trade-indexer/ton-terminal/lib/tradingview-datafeed.ts), which solved
/// this contract once already against a real indexer with a trade WebSocket
/// behind it. What is carried over is the SHAPE and the failure modes its
/// comments record. What is not carried over is everything that needs a data
/// source Arc does not have, and each of those omissions is named at the bottom
/// of this comment rather than left as a silent gap.
///
/// THE API CONTRACT. This file was written before the route existed and
/// proposed {candles: [{time, open, high, low, close, volume}]}. The route that
/// shipped serves something else, and THE ROUTE IS NOW THE CONTRACT:
///
///   GET /api/candles?token=<0x…>&resolution=<TV string>&from=<sec>&to=<sec>
///   -> 200 {"bars": [{t, o, h, l, c, v, vt, n}, …],
///           noData, capped, coveredFrom, …}
///
///   So the SHORT names and the `bars` envelope are the live path, and the long
///   {candles: [{time, open, …}]} spelling below is the compatibility guard,
///   not the other way round. That inversion matters: someone tidying up what
///   looks like a redundant short-name reader on the strength of an out-of-date
///   header would blank every chart on the site, silently, because readCandle
///   drops a row it cannot parse rather than throwing.
///
///   resolution is the TradingView resolution string passed through VERBATIM:
///   "1", "5", "15", "60", "240", "1D". Minutes are bare integers, 60 means one
///   hour, 240 means four. There is deliberately no translation layer: a second
///   vocabulary between TradingView and our own route earns nothing and gives
///   the two names a place to drift apart. RES_TO_API below is the identity map
///   kept as the seam in case that ever stops being true.
///
///   from and to are UNIX SECONDS in both directions, because seconds is what
///   TradingView hands the datafeed in PeriodParams and converting at the
///   boundary only creates somewhere to get it backwards.
///
///   `time` on the way BACK is UNIX MILLISECONDS, which is what TradingView's
///   own Bar.time is and what lib/candles.ts emits. Seconds are also read
///   correctly, by magnitude, so a route that ships the other unit produces a
///   right chart rather than one in the year 55000. That is a guard, not a
///   second contract. Same for the envelope: {bars: []} is what the route
///   sends, while {candles: []} and a bare array are also accepted.
///
///   Field names are read as either the short {t, o, h, l, c, v} the route
///   actually sends, or the long {time, open, high, low, close, volume} this
///   file originally proposed. Both are live in the repo and neither is wrong;
///   the reader takes either so the two cannot drift into a blank chart.
///
/// WHAT THE REFERENCE HAS THAT THIS DELIBERATELY DOES NOT:
///   - getMarks and all per-trade mark plumbing. Nothing here knows about
///     individual trades, only buckets.
///   - The USD/TON and price/market-cap denomination toggles, and the rolling
///     state they force to be dropped on a flip. Arc has one denomination.
///   - Both CoinGecko WebSocket paths, the tx-hash cross-source dedup, and the
///     WebSocket heartbeat and dead-connection watchdog. There is no socket
///     here at all: subscribeBars polls, see the comment on POLL_FLOOR_MS.
///   - Seconds resolutions and the sub-minute deep preload. Arc blocks are
///     ~0.506s, so sub-minute buckets are meaningful in principle, but the
///     candle route serves minute buckets and almost no Arc token trades often
///     enough for a 1s chart to be anything but empty.
///   - The ghost-candle outlier guard. The reference needed it because a
///     mis-decoded indexer trade could print a 1e15x wick. Arc candles come
///     from sqrtPriceX96 replay, which is exact, so a clamp here would be
///     inventing a defence against a failure this pipeline does not have, and
///     would silently discard a real move if it ever fired.

/// One candle, in the units TradingView renders.
///
/// `time` is UTC MILLISECONDS, which is the library's requirement for Bar.time
/// and is NOT what the API sends or what PeriodParams uses. The conversion
/// happens once, in readCandles, and nowhere else.
export type ArcBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/* ------------------------------------------------------------------------- *
 * Library types, declared locally on purpose.
 *
 * public/charting_library/charting_library.d.ts ships with the vendored build
 * and carries the real ones, and the reference project pulls them in with a
 * triple-slash reference. That cannot be done here: the library is gitignored,
 * so on a fresh checkout the path does not exist, the reference fails to
 * resolve, and `next build` stops on a type error before it ever reaches the
 * missing script at runtime. A build that fails because an ARTIFACT is absent
 * is a worse failure than a chart that says where to get it.
 *
 * These are structural stand-ins for the parts of the contract this file
 * actually touches. The datafeed object is handed to the widget as `unknown`,
 * so nothing requires them to be nominally the library's types.
 *
 * For the same reason there is no `declare global { interface Window }`
 * augmentation anywhere in this feature. That d.ts declares the TradingView
 * namespace globally when it is present, so a global augmentation would
 * conflict on a machine that has the library and be fine on one that does not,
 * which is the worst possible way for a type error to behave.
 * ------------------------------------------------------------------------- */

type DatafeedConfiguration = {
  supported_resolutions: string[];
  supports_marks: boolean;
  supports_timescale_marks: boolean;
  supports_time: boolean;
};

/// The window TradingView is asking for. `from` and `to` are UNIX SECONDS.
/// `countBack` is a MINIMUM number of bars, not a maximum, see getBars.
type PeriodParams = {
  from: number;
  to: number;
  countBack: number;
  firstDataRequest: boolean;
};

type LibrarySymbolInfo = {
  name: string;
  ticker: string;
  description: string;
  type: string;
  session: string;
  timezone: string;
  exchange: string;
  listed_exchange: string;
  format: string;
  pricescale: number;
  minmov: number;
  has_intraday: boolean;
  has_empty_bars: boolean;
  supported_resolutions: string[];
  volume_precision: number;
  data_status: string;
};

type OnReadyCallback = (config: DatafeedConfiguration) => void;
type ResolveCallback = (info: LibrarySymbolInfo) => void;
type SearchSymbolsCallback = (items: unknown[]) => void;
type HistoryCallback = (bars: ArcBar[], meta: {noData: boolean}) => void;
type ErrorCallback = (reason: string) => void;
type SubscribeBarsCallback = (bar: ArcBar) => void;

export type ArcDatafeed = {
  onReady(callback: OnReadyCallback): void;
  getServerTime(callback: (unixSeconds: number) => void): void;
  searchSymbols(
    userInput: string,
    exchange: string,
    symbolType: string,
    onResult: SearchSymbolsCallback,
  ): void;
  resolveSymbol(
    symbolName: string,
    onResolve: ResolveCallback,
    onError: ErrorCallback,
  ): void;
  getBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    periodParams: PeriodParams,
    onResult: HistoryCallback,
    onError: ErrorCallback,
  ): Promise<void>;
  subscribeBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    onTick: SubscribeBarsCallback,
    listenerGuid: string,
    onResetCacheNeeded: () => void,
  ): void;
  unsubscribeBars(listenerGuid: string): void;
};

/* ------------------------------------------------------------------------- *
 * Resolutions
 * ------------------------------------------------------------------------- */

/// TradingView resolution string to the `resolution` query parameter. Identity
/// by contract, kept as a named map because it is the one place a change would
/// go if the route ever wanted its own vocabulary. Its KEYS are also the source
/// of truth for which resolutions this datafeed will answer at all: anything
/// TradingView asks for that is not a key here is refused in getBars rather
/// than quietly served as something else.
export const RES_TO_API: Record<string, string> = {
  "1": "1",
  "5": "5",
  "15": "15",
  "60": "60",
  "240": "240",
  "1D": "1D",
};

/// Bucket width in milliseconds per resolution. Used to align bar timestamps
/// onto bucket boundaries, to size the live-poll window, and to set the poll
/// cadence. Must stay in step with RES_TO_API.
export const RES_TO_MS: Record<string, number> = {
  "1": 60_000,
  "5": 300_000,
  "15": 900_000,
  "60": 3_600_000,
  "240": 14_400_000,
  "1D": 86_400_000,
};

export const SUPPORTED_RESOLUTIONS: string[] = ["1", "5", "15", "60", "240", "1D"];

/// 15 minutes on open. Most Arc tokens trade a handful of times a week, so a
/// 1m default would open on a screen of gaps. 15m is also what GeckoTerminal
/// opens on, which is the habit most people arrive with.
export const DEFAULT_RESOLUTION = "15";

/// How far back the probe in AdvancedChart looks when deciding whether this
/// token has anything to chart. Seven days, matching the window the indexer
/// replays into `priceSeries`, so "the advanced chart is empty" and "the
/// fallback chart is empty" are answers about the same stretch of time.
///
/// ASKING for seven days is not the same as SEEING seven days, and the
/// difference used to be a bug. /api/candles caps one request at
/// MAX_PAGES_PER_REQUEST, and measured against the live route on 2026-08-30 a
/// seven-day ask came back `capped: true` with `coveredFrom` only 30.4 hours
/// back. A probe that read that as "this token has not traded" was wrong for
/// every token whose last trade was between 30.4 hours and 7 days old: 49 of
/// the 276 indexed tokens carrying a price series, 18%. NCA
/// 0x9303b944 returned 0 bars for the 7-day ask and 5 bars one hop further
/// back. So the probe WALKS, see probeCandles.
export const PROBE_WINDOW_SEC = 7 * 24 * 60 * 60;

/// Hops the probe will spend walking back through capped, empty chunks.
///
/// Three, because each hop is a live chain read of roughly 30 hours and the
/// measured cost of one was 0.6s warm and 6.8s cold, so three plus the first
/// request covers about five days without letting a quiet token hold the card
/// for a minute. The fallback chart is already on screen while this runs, so
/// the cost of stopping early is a chart that could have been advanced and is
/// instead the honest seven-day replay.
export const PROBE_MAX_HOPS = 3;

/// Wall-clock ceiling on the whole walk, independent of the hop count, because
/// hops are chain reads and their latency is not ours to promise.
///
/// MUST STAY ABOVE the probe's per-hop `timeoutMs` in AdvancedChart, and by
/// enough for more than one hop, or the budget silently becomes the real limit
/// and the hop count is decoration. It was 14s against a 8s per-hop timeout,
/// which was coherent; the per-hop timeout then had to rise to 15s because the
/// route was measured at 8.2 to 12.0s cold and 8s was calling a slow feed a
/// dead one. At 14s a single slow hop could no longer finish, so this moved
/// with it. Two full cold hops, and the fallback chart is on screen throughout.
export const PROBE_BUDGET_MS = 32_000;

/// What the probe concluded, as three different sentences rather than one
/// boolean. "The route did not answer" and "this token has not traded" are
/// facts about different things and the card prints different copy for each.
export type ProbeResult =
  | {kind: "candles"; candles: ArcBar[]}
  | {kind: "empty"}
  | {kind: "unreachable"; reason: string};

/// Does this token have enough candles to be worth mounting 26MB of library on?
///
/// Walks a capped route the same way getBars does, on `coveredFrom` rather than
/// on the `from` that was asked for, because coveredFrom is an exact block
/// timestamp of what was really read.
///
/// The failure handling is asymmetric ON PURPOSE. If the FIRST request fails the
/// route is unreachable and the card should say so. If a LATER hop fails, the
/// route demonstrably works and we merely could not finish looking, so that is
/// reported as `empty` and the card shows the ordinary no-candles view. Calling
/// a mid-walk timeout "the candle feed did not answer" would be a new lie of
/// exactly the kind the phase union exists to prevent.
export async function probeCandles(args: {
  token: string;
  resolution: string;
  fromSec: number;
  toSec: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  /// Checked between hops so an unmount stops the walk rather than letting it
  /// keep reading the chain for a card nobody is looking at.
  isCancelled?: () => boolean;
}): Promise<ProbeResult> {
  const deadline = Date.now() + PROBE_BUDGET_MS;
  const acc: ArcBar[] = [];
  let cursorToSec = args.toSec;

  for (let hop = 0; ; hop++) {
    const attempt = await fetchCandles({
      token: args.token,
      resolution: args.resolution,
      fromSec: args.fromSec,
      toSec: cursorToSec,
      signal: args.signal,
      timeoutMs: args.timeoutMs,
    });
    if (args.isCancelled?.()) return {kind: "empty"};
    if (!attempt.ok) {
      return hop === 0 ? {kind: "unreachable", reason: attempt.reason} : {kind: "empty"};
    }
    // Older chunks arrive after newer ones, so they go on the front.
    if (attempt.candles.length > 0) acc.unshift(...attempt.candles);
    // Two is the same floor <PriceSeriesChart> applies to its own points: one
    // observation drawn as a line asserts a stability nobody measured.
    if (acc.length >= 2) return {kind: "candles", candles: acc};
    // Genesis. Nothing older exists anywhere, so more hops cannot help.
    if (attempt.noData) break;
    const next = attempt.coveredFromSec;
    // The route read back past what was asked for, so the window really is
    // empty rather than merely truncated.
    if (next === null || next <= args.fromSec) break;
    // No forward progress: a covered edge at or newer than the cursor it was
    // given would loop here forever.
    if (next - 1 >= cursorToSec) break;
    if (hop >= PROBE_MAX_HOPS || Date.now() >= deadline) break;
    cursorToSec = next - 1;
  }
  return {kind: "empty"};
}

function bucketStart(tsMs: number, resMs: number): number {
  return Math.floor(tsMs / resMs) * resMs;
}

/// The close of a bar, remembered so a LATER bar can open where it left off.
export type StitchSeed = {time: number; close: number};

/// Open every bar at the previous bar's close, in place, ascending order.
///
/// WHY THIS IS NOT INVENTING A PRICE. A Uniswap pool price is a state variable:
/// it cannot move without a swap. So if nothing traded between two buckets, the
/// later bucket genuinely opened at the earlier one's close, and `open` taken
/// straight from the route is the price AFTER that bucket's first swap, which
/// is a different and later quantity. Measured on Buildog at 1m, this rewrites
/// 48 of 49 opens and turns 27 doji into bodies, and the bodies are the honest
/// reading: bucket 2026-08-30T18:32 held three swaps that took the price from
/// 7.630e-6 down to 5.413e-6, and the route's own `l` of 5.413e-6 against its
/// `o` of 7.630e-6 leaves the pre-swap 5.344e-6 unexplained.
///
/// It does NOT create a bar for an empty bucket. A bucket with no trades still
/// produces nothing, which is what `has_empty_bars: false` then renders as a
/// gap. Only the opening PRICE of a bar that does exist is affected.
///
/// NOTE, and it is a real disagreement worth naming rather than hiding:
/// lib/candles.ts documents the opposite policy on `buildCandles`, that open is
/// "NOT pinned to the previous candle's close". That file is the route's, not
/// this one's. The route is right not to stitch, because it serves one window
/// at a time and cannot see the bar before its own first one; this file can,
/// so it does. If the two are ever reconciled it should be here, in one place,
/// and not by having the route guess at a predecessor it never fetched.
///
/// `seed` is the close of the bar immediately BEFORE `bars[0]`, when the caller
/// knows it. It is ignored unless it is genuinely older than the first bar, so
/// a stale seed cannot rewrite a bar against itself.
export function stitchOpens(bars: ArcBar[], seed: StitchSeed | null): void {
  let prevClose: number | null =
    seed !== null && bars.length > 0 && seed.time < bars[0].time ? seed.close : null;
  for (const b of bars) {
    if (prevClose !== null) {
      b.open = prevClose;
      if (b.open > b.high) b.high = b.open;
      if (b.open < b.low) b.low = b.open;
    }
    prevClose = b.close;
  }
}

/// The newest bar handed to TradingView, and the open it was given.
///
/// `open` is carried as well as `close` because a live poll RE-SENDS the newest
/// bucket, and that re-send has to reproduce the open the bar was painted with
/// rather than recompute one. Recomputing is what made the rightmost candle
/// change shape with no trade behind it.
export type PaintedLast = {time: number; open: number; close: number};

/// Re-open a live poll's bars against what TradingView has already been shown.
///
/// Three cases, and the first is the one a plain "open at the previous close"
/// rule gets wrong. Bars must be ascending and bucket-aligned.
///
///   b.time === last.time   the SAME bucket, re-sent by the poll. It keeps the
///                          open it was painted with. Recomputing it here is
///                          what redrew a candle no trade had changed.
///   b.time  >  last.time   a NEW bucket. It opens at the newest close we have
///                          actually shown, which stays right even when the
///                          previous bucket has aged out of the poll's 30-minute
///                          window and is not in this array at all. A seed fixed
///                          at "the second-newest bar" got that case wrong by
///                          one bar, and on a chain this sparse that case is
///                          ordinary rather than rare.
///   b.time  <  last.time   older than what is painted. Left alone; the caller
///                          drops it against its own floor.
///
/// Returns the updated marker. No bar is created, only opens are rewritten, and
/// high/low are widened to stay consistent with the new open.
export function repaintAgainstLast(bars: ArcBar[], last: PaintedLast | null): PaintedLast | null {
  let cur = last;
  for (const b of bars) {
    if (cur === null) {
      cur = {time: b.time, open: b.open, close: b.close};
      continue;
    }
    if (b.time === cur.time) {
      b.open = cur.open;
      if (b.open > b.high) b.high = b.open;
      if (b.open < b.low) b.low = b.open;
      cur = {time: b.time, open: b.open, close: b.close};
    } else if (b.time > cur.time) {
      b.open = cur.close;
      if (b.open > b.high) b.high = b.open;
      if (b.open < b.low) b.low = b.open;
      cur = {time: b.time, open: b.open, close: b.close};
    }
  }
  return cur;
}

/* ------------------------------------------------------------------------- *
 * Reading /api/candles
 * ------------------------------------------------------------------------- */

/// Either candles, or the reason there are none.
///
/// Non-throwing on purpose, and the distinction is load-bearing rather than
/// stylistic. "The route answered and this token has not traded" and "the route
/// did not answer" are different sentences to put in front of a user, and a
/// thrown error flattens them into the same catch block. getBars turns `ok:
/// false` into onError so TradingView shows its own error state; the probe in
/// AdvancedChart turns it into a line saying the candle feed is unreachable,
/// which is not the same page as a token with no trades.
export type CandleFetch =
  | {
      ok: true;
      candles: ArcBar[];
      /// The route's own terminator, forwarded rather than re-derived. It means
      /// the block walk reached the pool's first block, so there is genuinely no
      /// older history anywhere. Deliberately distinct from an empty answer: a
      /// quiet thirty hours says nothing about whether the pool traded before
      /// them, and conflating the two is what makes a finite chart look broken.
      noData: boolean;
      /// The route stopped at its per-request page budget before reaching the
      /// `from` that was asked for. Older trades exist and were simply not read.
      /// This is NOT noData and the two must never be collapsed.
      capped: boolean;
      /// The oldest timestamp the route ACTUALLY read, unix seconds, as an exact
      /// block timestamp rather than the estimate that chose the window. This,
      /// not the `from` that was asked for, is the real left edge of an answer,
      /// and it is what the walk in getBars advances its cursor to.
      coveredFromSec: number | null;
    }
  | {ok: false; reason: string};

/// Guard against reading an HTML error page as data. An Arc RPC that answers
/// with a body starting in "<" is a failure and never data, and the same is
/// true of a Next route: /api/candles not existing yet answers 404 with an HTML
/// document, and JSON.parse on it throws something unreadable about "<".
function looksLikeHtml(body: string): boolean {
  return body.trimStart().startsWith("<");
}

/// Pull the candle array out of whichever envelope arrived.
///
/// The contract is {candles: []}. The other two are accepted so that a route
/// that ships a bare array or {bars: []} produces a working chart instead of a
/// silent empty one, not because the route gets to choose.
function unwrapEnvelope(json: unknown): unknown[] | null {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    if (Array.isArray(o.candles)) return o.candles;
    if (Array.isArray(o.bars)) return o.bars;
  }
  return null;
}

/// Read a field under either its long or its short name.
///
/// Both are accepted because both are in the repo already and neither is wrong.
/// The brief specified {time, open, high, low, close, volume}; the candle
/// builder in lib/candles.ts, written alongside this file, uses the short
/// {t, o, h, l, c, v} internally. The route sits between them and had not been
/// written when this reader was, so it reads either and the two cannot drift
/// into a blank chart while the naming is settled. This is a guard, not an
/// invitation to serve a third spelling.
function field(r: Record<string, unknown>, long: string, short: string): number {
  const v = r[long] !== undefined ? r[long] : r[short];
  return Number(v);
}

/// Normalise one API row into an ArcBar, or null if it is not usable.
///
/// A row is dropped rather than repaired when any of open/high/low/close is
/// missing, non-finite, or not positive. A zero price is not a price a Uniswap
/// pool can print, so a zero here is a decoding fault upstream, and carrying it
/// through would put a candle on the floor of the axis and squash every real
/// one flat.
function readCandle(row: unknown): ArcBar | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const t = field(r, "time", "t");
  if (!Number.isFinite(t) || t <= 0) return null;
  // Milliseconds or seconds, resolved by magnitude rather than by trust. The
  // threshold is 1e12: as milliseconds that is 2001-09-09, and as seconds it is
  // the year 33658, so no timestamp any real pool can produce is ambiguous.
  // lib/candles.ts emits milliseconds deliberately, matching TradingView's
  // Bar.time. The from/to on the way OUT are seconds, matching TradingView's
  // PeriodParams. That asymmetry is inside TradingView's own contract, not
  // something invented here, and this line is where it stops mattering.
  const timeMs = t < 1e12 ? t * 1000 : t;
  const open = field(r, "open", "o");
  const high = field(r, "high", "h");
  const low = field(r, "low", "l");
  const close = field(r, "close", "c");
  if (![open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) return null;
  const volume = field(r, "volume", "v");
  return {
    time: timeMs,
    open,
    high,
    low,
    close,
    volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
  };
}

/// Fetch one window of candles.
///
/// `timeoutMs` is enforced here rather than left to the browser's default,
/// which is measured in minutes. A route that hangs is the case the caller most
/// needs to tell apart from a route that answers empty, and it can only do that
/// if the hang ends.
export async function fetchCandles(args: {
  token: string;
  resolution: string;
  fromSec: number;
  toSec: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<CandleFetch> {
  const api = RES_TO_API[args.resolution];
  if (!api) return {ok: false, reason: `unsupported resolution ${args.resolution}`};

  const params = new URLSearchParams({
    token: args.token,
    resolution: api,
    from: String(Math.floor(args.fromSec)),
    to: String(Math.floor(args.toSec)),
  });

  const timeoutMs = args.timeoutMs ?? 12_000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  if (args.signal) {
    if (args.signal.aborted) ctrl.abort();
    else args.signal.addEventListener("abort", onOuterAbort);
  }

  try {
    const res = await fetch(`/api/candles?${params.toString()}`, {
      signal: ctrl.signal,
      headers: {accept: "application/json"},
    });
    const body = await res.text();
    if (!res.ok) {
      // The route names its failures: "token is not in the Arc token index",
      // "Arc RPC unavailable", and so on. Reading that sentence out beats
      // reporting a bare status code, which tells the reader nothing they can
      // act on. Falling back to the code covers a failure that did not come
      // from the route at all, such as a proxy in between.
      let named: string | null = null;
      if (!looksLikeHtml(body)) {
        try {
          const j = JSON.parse(body) as {error?: unknown};
          if (typeof j.error === "string" && j.error.length > 0) named = j.error;
        } catch {
          /* not JSON, fall through to the status code */
        }
      }
      return {
        ok: false,
        reason: named ?? `the candle route answered HTTP ${res.status}`,
      };
    }
    if (looksLikeHtml(body)) {
      return {ok: false, reason: "the candle route answered with HTML rather than JSON"};
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return {ok: false, reason: "the candle route answered with something that is not JSON"};
    }
    const rows = unwrapEnvelope(json);
    if (rows === null) {
      return {ok: false, reason: "the candle route answered JSON with no candles array in it"};
    }
    const candles: ArcBar[] = [];
    for (const row of rows) {
      const c = readCandle(row);
      if (c) candles.push(c);
    }
    candles.sort((a, b) => a.time - b.time);
    const meta =
      typeof json === "object" && json !== null && !Array.isArray(json)
        ? (json as Record<string, unknown>)
        : {};
    const covered = Number(meta.coveredFrom);
    return {
      ok: true,
      candles,
      noData: meta.noData === true,
      capped: meta.capped === true,
      coveredFromSec: Number.isFinite(covered) && covered > 0 ? covered : null,
    };
  } catch (err) {
    // An abort is either our timeout or the caller unmounting. Both read as
    // "no answer", which is what the caller needs to distinguish from "no
    // trades", so neither is dressed up as an empty result.
    if (err instanceof DOMException && err.name === "AbortError") {
      return {ok: false, reason: `the candle route did not answer within ${Math.round(timeoutMs / 1000)}s`};
    }
    return {ok: false, reason: err instanceof Error ? err.message : String(err)};
  } finally {
    clearTimeout(timer);
    if (args.signal) args.signal.removeEventListener("abort", onOuterAbort);
  }
}

/* ------------------------------------------------------------------------- *
 * Price scale
 * ------------------------------------------------------------------------- */

/// Ceiling on the number of decimal places the price axis will carry.
///
/// A chosen limit, not a measured library one. Twelve places renders a
/// 0.000000001234 price with four significant figures, which is the range Arc
/// tokens actually sit in. It is stated as a ceiling rather than raised to the
/// maximum because an axis label wider than the axis is its own kind of broken,
/// and a token priced below 1e-12 would round flat here rather than render
/// wrong. Nothing in today's index is near that.
const MAX_PRICE_DIGITS = 12;

/// TradingView's `pricescale` for a set of candles: 10^(decimal places).
///
/// This has to be right at CONSTRUCTION, because resolveSymbol is cached per
/// symbol for the life of the widget and there is no clean public API to
/// re-resolve. That is the whole reason AdvancedChart probes the route before
/// it builds the widget rather than after.
///
/// The honest limit: the scale is derived from the PROBE WINDOW only. A token
/// that later trades several orders of magnitude below anything in that window
/// keeps the scale chosen at mount, and its newest candles round flat until the
/// chart is remounted. Widening the scale pre-emptively is not free either,
/// since it costs axis width on every ordinary token, so the trade is taken
/// deliberately in favour of the common case.
export function pricescaleFor(candles: ArcBar[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const c of candles) {
    if (c.low > 0 && c.low < min) min = c.low;
  }
  // No usable candle. 1e8 is the reference project's default and is right for
  // anything above about a hundredth of a cent.
  if (!Number.isFinite(min)) return 1e8;
  // Four places past the first significant digit, so the axis shows roughly
  // four significant figures rather than one.
  const digits = Math.ceil(-Math.log10(min)) + 4;
  const clamped = Math.min(MAX_PRICE_DIGITS, Math.max(2, digits));
  return 10 ** clamped;
}

/* ------------------------------------------------------------------------- *
 * The datafeed
 * ------------------------------------------------------------------------- */

/// Slowest the live poll will ever run, and the floor under the per-resolution
/// cadence below.
///
/// There is no WebSocket on Arc and nothing to subscribe to, so "live" here is
/// a poll. 15 seconds matches the posture app/api/live-prices/route.ts already
/// takes on this chain: Arc mines every ~0.506s, so 15s is about 30 blocks, and
/// a chart that is half a minute behind on a token that trades twice a day is
/// not behind at all. Polling harder would put per-viewer load on a route that
/// has to read the chain, for a token that almost certainly did not trade.
const POLL_FLOOR_MS = 15_000;
const POLL_CEILING_MS = 60_000;

/// How many consecutive EMPTY capped chunks getBars will walk back through
/// before giving up on one TradingView request. See the walk in getBars for why
/// it has to walk at all.
///
/// Each hop is a real chain read of about 30 hours, so eight covers roughly ten
/// days of silence. The budget exists because the alternative is an unbounded
/// walk to the pool's first block on a token that never traded, paid by whoever
/// happened to open the page. Hitting it is logged rather than hidden, because
/// the result is then a chart that stops earlier than the token's real history.
const MAX_EMPTY_CHUNK_HOPS = 4;

/// Wall-clock ceiling on one getBars, counted across every hop of the walk.
///
/// The hop count alone is not a bound on TIME, and time is what actually
/// matters: a cold /api/candles has been measured at 8 to 12 seconds, so four
/// hops can be the better part of a minute. TradingView gives up long before
/// that and marks the SYMBOL as failed, which is unrecoverable and costs every
/// bar already drawn. Answering with a short history beats answering late.
const WALK_BUDGET_MS = 20_000;

type LiveSub = {
  killed: boolean;
  timer: ReturnType<typeof setInterval> | null;
  detachVisibility: (() => void) | null;
  /// Newest bar timestamp already handed to TradingView, whether by getBars or
  /// by a previous tick. TradingView rejects a bar older than the one it last
  /// painted, so this is the floor the poll compares against rather than a
  /// convenience.
  floorMs: number;
  lastEmitted: ArcBar | null;
};

/// Build the datafeed object the widget constructor takes.
///
/// `pricescale` is passed in rather than computed here because it depends on
/// data the caller has already fetched, see pricescaleFor.
export function createArcDatafeed(opts: {
  /// Token contract address. Sent as `token` on every request.
  token: string;
  /// Display symbol, e.g. "ARK". Used only for the chart header.
  symbol: string;
  /// From pricescaleFor, on the probe candles.
  pricescale: number;
  /// Called at the start of the first getBars, and again when bars actually
  /// arrive. AdvancedChart's render watchdog uses the pair to tell "TradingView
  /// is fetching, slowly" apart from "TradingView never called the datafeed",
  /// which are the two halves of the same blank chart.
  onBarsRequested?: () => void;
  onBarsArrived?: (count: number) => void;
  /// The first history request failed, so there is no chart and there never
  /// will be one for this mount.
  ///
  /// This exists because TradingView's own handling of that case is a dead end:
  /// onError puts the widget into "Symbol Error" with an empty plot, and it
  /// fires onChartReady anyway, which disarms AdvancedChart's render watchdog.
  /// Without this callback the visitor is left looking at a permanently blank
  /// TradingView frame that no timeout will ever clear, when a working fallback
  /// chart and a sentence saying what happened were available the whole time.
  onHistoryFailed?: (reason: string) => void;
}): ArcDatafeed {
  const subs = new Map<string, LiveSub>();

  /// Newest bar time painted per resolution, so a live tick can never hand
  /// TradingView a bar older than the history it just drew.
  const paintedFloor = new Map<string, number>();

  /// Close of the SECOND-newest bar painted per resolution. The live poll seeds
  /// its open-continuity chain from this, so the bucket that getBars and the
  /// poll both touch is opened at the same price by both. Without it the poll
  /// re-sent the newest bucket with the route's raw open and TradingView
  /// redrew a candle that no trade had changed: measured on Buildog, the
  /// rightmost bar went from a 1.046% body to a doji within seconds of first
  /// paint, because subscribeBars fires one poll immediately.
  const paintedLast = new Map<string, PaintedLast>();

  return {
    onReady(callback: OnReadyCallback): void {
      const config: DatafeedConfiguration = {
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        // No marks: nothing here knows about individual trades.
        supports_marks: false,
        supports_timescale_marks: false,
        supports_time: true,
      };
      // Deferred by one tick. The library documents these callbacks as
      // asynchronous, and calling onReady synchronously from inside the
      // constructor is the documented way to end up with onChartReady never
      // firing at all.
      setTimeout(() => callback(config), 0);
    },

    /// REQUIRED because `supports_time: true` is set above, and the library
    /// gives no warning when it is missing.
    ///
    /// This method is the whole reason an earlier version of this file rendered
    /// a chart with a correct header, a correct toolbar, a correct symbol and
    /// NOTHING IN THE PLOT. The datafeed was delivering bars perfectly well:
    /// getBars was returning 80 aligned candles with sane prices, TradingView
    /// was counting them (its `countBack` decremented by exactly the number
    /// handed over on each call), and onChartReady fired. But the time scale
    /// had no points at all, exportData threw "time scale points range is
    /// null", and the legend read O∅ H∅ L∅ C∅ with an error marker. With
    /// supports_time on, the library waits on server time to anchor its time
    /// scale, and an absent getServerTime is not an error it reports: it is a
    /// promise that never settles, so the bars arrive and have nowhere to land.
    ///
    /// The lesson worth keeping: a blank TradingView chart is not evidence that
    /// the data pipeline is broken. Verify what the LIBRARY holds
    /// (activeChart().exportData()) before touching what the datafeed sends.
    ///
    /// Seconds, not milliseconds. This is one of the two places in this file
    /// where the library wants seconds, PeriodParams being the other, and Bar
    /// .time wanting milliseconds is what makes mixing them so easy.
    ///
    /// The browser clock is the right source here despite being the wrong clock
    /// in principle. Its only job is to tell the library where "now" is so the
    /// rightmost bar can be placed; it never touches a bar's own timestamp,
    /// which comes from the chain by way of the route. Asking the server for
    /// this would put a network round trip in front of first paint, which is
    /// the same cost resolveSymbol above deliberately refuses to pay.
    getServerTime(callback: (unixSeconds: number) => void): void {
      setTimeout(() => callback(Math.floor(Date.now() / 1000)), 0);
    },

    searchSymbols(
      _userInput: string,
      _exchange: string,
      _symbolType: string,
      onResult: SearchSymbolsCallback,
    ): void {
      // Symbol search is disabled in the widget (header_symbol_search is in
      // disabled_features), but the method has to exist: the library calls it
      // through the datafeed interface regardless of whether any UI can reach
      // it. There is one symbol per chart here, so there is nothing to search.
      onResult([]);
    },

    resolveSymbol(
      symbolName: string,
      onResolve: ResolveCallback,
      _onError: ErrorCallback,
    ): void {
      // Built synchronously and deliberately. TradingView gates the first
      // getBars, and therefore first paint, on onResolve firing, so any network
      // round trip taken here is added directly to time-to-first-candle. The
      // reference file records this as a primary cause of its slow cold mount.
      // Nothing that controls rendering, pricescale, session, resolutions,
      // depends on anything we would have to fetch.
      const info: LibrarySymbolInfo = {
        name: `${opts.symbol}/USDC`,
        ticker: `${opts.symbol}/USDC`,
        description: opts.symbol,
        type: "crypto",
        // Arc does not close.
        session: "24x7",
        timezone: "Etc/UTC",
        // Rendered after the bullet in the chart header, so it says where the
        // candles came from.
        exchange: "Arc",
        listed_exchange: "Arc",
        format: "price",
        pricescale: opts.pricescale,
        minmov: 1,
        has_intraday: true,
        // The single most useful thing carried over from the reference for a
        // chain this quiet. false means TradingView does NOT paper over the
        // buckets we left out, and paired with the intraday_inactivity_gaps
        // feature in AdvancedChart it draws an honest gap on the time axis
        // where nothing traded. With it true, a token that trades twice a week
        // renders as a flat line between the two, which reads as "the price
        // held steady" when what happened is that nothing happened.
        has_empty_bars: false,
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        volume_precision: 2,
        data_status: "streaming",
      };
      setTimeout(() => onResolve(info), 0);
    },

    async getBars(
      symbolInfo: LibrarySymbolInfo,
      resolution: string,
      periodParams: PeriodParams,
      onResult: HistoryCallback,
      onError: ErrorCallback,
    ): Promise<void> {
      const resMs = RES_TO_MS[resolution];
      if (!resMs || !RES_TO_API[resolution]) {
        onError(`Unsupported resolution ${resolution}`);
        return;
      }

      if (periodParams.firstDataRequest) opts.onBarsRequested?.();

      // WALKING A CAPPED ROUTE.
      //
      // /api/candles reads the chain live and stops at MAX_PAGES_PER_REQUEST,
      // which is 24 pages of 9,000 blocks: about 216,000 blocks, or roughly 30
      // hours at Arc's ~0.506s. It reports that honestly as `capped: true` with
      // a `coveredFrom` saying how far it actually got. So ANY window wider than
      // ~30 hours comes back short, correctly, forever. A seven-day request
      // needs about six of those chunks.
      //
      // When the chunk contains bars this needs no help: TradingView paginates
      // by re-asking with `to` set to the oldest bar it received, so it walks
      // back on its own as the user scrolls. What it CANNOT do is walk past a
      // chunk that came back EMPTY, because then there is no oldest bar and its
      // cursor does not move. Handing that back as noData would draw a chart
      // that dead-ends at the left edge and reads as "the token did not exist
      // before this", when in truth we simply did not read that far. Handing it
      // back as noData:false would spin: the next request would be identical to
      // this one, forever.
      //
      // So an empty capped chunk is walked HERE, using `coveredFrom` as the
      // cursor rather than the `from` we asked for, because coveredFrom is an
      // exact block timestamp of what was really read while `from` is only what
      // we wanted.
      // AND WALKED ON A CLOCK, not just a hop count. Each hop is a live chain
      // read that has been measured at 8 to 12 seconds when the route is cold,
      // so a hop budget alone permits a single getBars to sit there for over a
      // minute. TradingView does not wait that long, and what it does instead is
      // the failure this whole block is now shaped around: see the onError
      // comment below.
      const walkDeadline = Date.now() + WALK_BUDGET_MS;
      let cursorToSec = periodParams.to;
      let got: Extract<CandleFetch, {ok: true}> | null = null;
      let hops = 0;
      for (;;) {
        const attempt = await fetchCandles({
          token: opts.token,
          resolution,
          // Straight through. TradingView hands seconds and the route takes
          // seconds, so there is no conversion to get backwards.
          fromSec: periodParams.from,
          toSec: cursorToSec,
        });
        if (!attempt.ok) {
          // ONE onError HERE COSTS THE WHOLE CHART, which is why this is not
          // simply "report the failure honestly" any more.
          //
          // TradingView treats an onError from getBars as fatal TO THE SYMBOL,
          // not to the request. It stops rendering, drops the bars it already
          // holds, and shows "Symbol Error" with an empty plot and an O∅ H∅ L∅
          // C∅ legend. That is what it did here: the first request delivered 80
          // perfectly good candles, the SECOND one, reaching further back, hit
          // the 12s fetch timeout on a cold route, this branch reported it, and
          // a working chart was replaced by a blank one. The 80 bars were never
          // the problem and were thrown away regardless.
          //
          // So onError is now reserved for the only case where it is both true
          // and harmless: the FIRST request, with nothing collected, where there
          // is no chart to lose and the component's own fallback is the better
          // answer anyway. A failure while paginating backwards is a failure to
          // extend history, not a failure of the symbol, and it is reported by
          // simply stopping: keep what is painted, stop asking for more.
          if (periodParams.firstDataRequest && (got === null || got.candles.length === 0)) {
            onError(attempt.reason);
            // And tell the component, because onError alone strands the visitor
            // on a blank "Symbol Error" frame. See onHistoryFailed.
            opts.onHistoryFailed?.(attempt.reason);
            return;
          }
          console.warn(
            `[chart] /api/candles failed while extending history for ${resolution} ` +
              `(${attempt.reason}). Keeping the bars already drawn and stopping ` +
              `pagination rather than failing the whole symbol.`,
          );
          break;
        }
        got = attempt;
        // Bars found: hand them over and let TradingView drive from here.
        if (attempt.candles.length > 0) break;
        // Genesis: the walk reached the pool's first block, so there is nothing
        // older anywhere and stopping is the truth rather than a budget.
        if (attempt.noData) break;
        const next = attempt.coveredFromSec;
        // No usable cursor, or the route already read back past what was asked
        // for, which means the requested window really is empty.
        if (next === null || next <= periodParams.from) break;
        // No forward progress. Guards against a route that reports a covered
        // edge at or newer than the cursor it was given, which would otherwise
        // be an infinite loop here instead of in TradingView.
        if (next - 1 >= cursorToSec) break;
        // Out of time. Another hop is another live chain read, and overrunning
        // TradingView's patience costs the whole symbol rather than just this
        // request, so the walk stops while it can still answer.
        if (Date.now() >= walkDeadline) {
          console.warn(
            `[chart] /api/candles walk hit its ${WALK_BUDGET_MS}ms budget on ` +
              `${resolution} after ${hops} hop(s). Answering with what is read so far.`,
          );
          break;
        }
        if (hops >= MAX_EMPTY_CHUNK_HOPS) {
          console.warn(
            `[chart] /api/candles was capped and empty for ${MAX_EMPTY_CHUNK_HOPS} ` +
              `consecutive chunks on ${resolution}. Reporting no data at ` +
              `${new Date(cursorToSec * 1000).toISOString()}, which may be short of ` +
              `the pool's real history.`,
          );
          break;
        }
        hops += 1;
        cursorToSec = next - 1;
      }

      const toMs = periodParams.to * 1000;
      const shaped: ArcBar[] = [];
      // Pagination bookkeeping. When TradingView scrolls back it re-asks with a
      // `to` cursor at the current left edge and expects OLDER bars. If a route
      // ignores that cursor and keeps answering with the most recent window,
      // every bar gets dropped by the guard below, TradingView sees zero new
      // bars with noData false, and asks again forever. Counting what arrived
      // against what survived is how that is detected and stopped.
      let rawCount = 0;
      let droppedNewerThanCursor = 0;

      // `got` is null only when the very first fetch of a PAGINATION request
      // failed, which the walk above deliberately does not treat as fatal. There
      // is nothing to add to the chart, and saying so ends the backward walk
      // without disturbing the bars TradingView has already drawn.
      for (const c of got?.candles ?? []) {
        rawCount += 1;
        if (!periodParams.firstDataRequest && c.time > toMs) {
          droppedNewerThanCursor += 1;
          continue;
        }
        // Bucket alignment. TradingView requires every bar's time to land
        // exactly on a resolution boundary; a misaligned timestamp is the most
        // common cause of axis gaps that look like missing data. The route
        // should already floor, so this is normally a no-op.
        shaped.push({...c, time: bucketStart(c.time, resMs)});
      }

      shaped.sort((a, b) => a.time - b.time);

      const final: ArcBar[] = [];
      for (const b of shaped) {
        // Dedup by bucket. Defensive: two candles in one bucket would render as
        // an overlap glitch rather than an error.
        if (final.length > 0 && b.time === final[final.length - 1].time) continue;
        final.push(b);
      }

      // Price continuity across a gap, via the shared helper so that this and
      // the live poll below cannot drift apart. See stitchOpens for why the
      // previous close is the real opening price rather than an invented one.
      //
      // Seeded with null deliberately: the first bar of a response has no
      // predecessor in hand, and reaching for the one TradingView already holds
      // would need left-edge state per resolution that nothing here keeps. The
      // cost is one bar per response, at the page boundary, whose open is the
      // route's raw first-swap price. That artifact is known and left alone
      // rather than papered over with machinery.
      stitchOpens(final, null);

      if (final.length > 0) {
        const newest = final[final.length - 1].time;
        const prev = paintedFloor.get(resolution) ?? 0;
        if (newest > prev) {
          paintedFloor.set(resolution, newest);
          // Only advance the live poll's marker when this response really is
          // the newest history drawn. A backward pagination page must never
          // hand the poll a marker from days ago.
          const b = final[final.length - 1];
          paintedLast.set(resolution, {time: b.time, open: b.open, close: b.close});
        }
      }

      // `countBack` is a MINIMUM, not a cap. The library's own contract calls it
      // "the exact amount of bars to load, should be considered a higher
      // priority than from", and answering with fewer than it asked for while
      // reporting noData false makes it immediately re-request the shortfall.
      // The reference project traced its visible "chart paints, then fills in
      // older history two seconds later" stutter to slicing here. So the whole
      // set ships.
      //
      // noData is the terminator for TradingView's backward-pagination loop,
      // and there are two independent reasons to set it:
      //
      //   1. The route says so. Its walk reached the pool's first block, so
      //      there is nothing older on chain to fetch.
      //   2. We have nothing to hand back. This one is not about history, it is
      //      about the cursor: TradingView paginates by re-asking with `to` set
      //      to the OLDEST bar it received, so a zero-bar answer leaves the
      //      cursor exactly where it was and the next request is byte-identical
      //      to this one, forever. The reference file records this happening in
      //      production, hundreds of identical requests deep, delaying
      //      onChartReady past its watchdog. An empty answer therefore has to
      //      terminate whether or not the route thinks older data exists.
      //
      // `droppedNewerThanCursor` is not a third reason, it is the diagnosis for
      // a specific shape of (2): a route that ignores the cursor and keeps
      // answering with the newest window. It is counted so that case is
      // recognisable in a log rather than silently identical to a quiet pool.
      const cursorIgnored =
        !periodParams.firstDataRequest &&
        rawCount > 0 &&
        droppedNewerThanCursor === rawCount;
      if (cursorIgnored) {
        console.warn(
          `[chart] /api/candles returned ${rawCount} bars, all newer than the ` +
            `requested cursor. Stopping pagination for ${resolution}.`,
        );
      }
      onResult(final, {noData: (got?.noData ?? true) || final.length === 0});
      if (periodParams.firstDataRequest) opts.onBarsArrived?.(final.length);
    },

    subscribeBars(
      _symbolInfo: LibrarySymbolInfo,
      resolution: string,
      onTick: SubscribeBarsCallback,
      listenerGuid: string,
      _onResetCacheNeeded: () => void,
    ): void {
      if (typeof window === "undefined") return;
      const resMs = RES_TO_MS[resolution];
      if (!resMs) return;

      const sub: LiveSub = {
        killed: false,
        timer: null,
        detachVisibility: null,
        floorMs: paintedFloor.get(resolution) ?? 0,
        lastEmitted: null,
      };
      subs.set(listenerGuid, sub);

      // Ask for the current bucket and the one before it. Anything older is
      // history TradingView already has, and asking for more would make every
      // poll a re-download of the visible window.
      const windowSec = Math.max(2 * (resMs / 1000), 120);

      let inFlight = false;
      const poll = async (): Promise<void> => {
        if (sub.killed || inFlight) return;
        // A background tab does not need candles. Skipping rather than
        // clearing the interval keeps the resume path to a single line.
        if (typeof document !== "undefined" && document.hidden) return;
        inFlight = true;
        try {
          const nowSec = Math.floor(Date.now() / 1000);
          const got = await fetchCandles({
            token: opts.token,
            resolution,
            fromSec: nowSec - windowSec,
            toSec: nowSec,
            timeoutMs: 10_000,
          });
          // A failed poll is silent. The chart already has history painted and
          // the next poll is fifteen seconds away, so tearing down the widget
          // or shouting at the user over one dropped request would be worse
          // than being briefly stale. The failure that matters, the route not
          // answering at all, is caught by the probe before the widget is ever
          // built.
          if (!got.ok || sub.killed) return;

          // Align, dedup and stitch BEFORE emitting, with exactly the rules
          // getBars uses, because these two paths hand TradingView the same
          // bucket and a bar that changes shape depending on which one sent it
          // is a redraw with no trade behind it.
          //
          // repaintAgainstLast, not stitchOpens: this array is a 30-minute
          // window, not a whole history, so the bar before its first bar is
          // usually NOT in it. Only the marker knows what was actually painted.
          const ticks: ArcBar[] = got.candles
            .map((c) => ({...c, time: bucketStart(c.time, resMs)}))
            .sort((a, b) => a.time - b.time)
            .filter((b, i, a) => i === 0 || b.time !== a[i - 1].time);
          const updated = repaintAgainstLast(ticks, paintedLast.get(resolution) ?? null);
          if (updated) paintedLast.set(resolution, updated);

          for (const bar of ticks) {
            // Never hand back a bar older than what is already painted:
            // TradingView rejects it and logs, and on some versions drops the
            // whole series.
            if (bar.time < sub.floorMs) continue;
            const prev = sub.lastEmitted;
            if (
              prev &&
              bar.time === prev.time &&
              bar.open === prev.open &&
              bar.high === prev.high &&
              bar.low === prev.low &&
              bar.close === prev.close &&
              bar.volume === prev.volume
            ) {
              // Nothing changed in this bucket. The common case by far.
              continue;
            }
            sub.lastEmitted = bar;
            sub.floorMs = bar.time;
            try {
              onTick(bar);
            } catch {
              // The library throwing out of onTick must not kill the poller.
            }
          }
        } finally {
          inFlight = false;
        }
      };

      // Cadence: never faster than POLL_FLOOR_MS, and on a coarse resolution no
      // faster than a quarter of the bucket, since a 1D candle cannot
      // meaningfully change four times a minute.
      const cadence = Math.max(
        POLL_FLOOR_MS,
        Math.min(POLL_CEILING_MS, Math.floor(resMs / 4)),
      );
      sub.timer = setInterval(() => void poll(), cadence);

      // Coming back to the tab should not mean waiting out the rest of the
      // interval on a chart that stopped updating while it was hidden.
      const onVisibility = (): void => {
        if (!sub.killed && typeof document !== "undefined" && !document.hidden) {
          void poll();
        }
      };
      document.addEventListener("visibilitychange", onVisibility);
      sub.detachVisibility = () =>
        document.removeEventListener("visibilitychange", onVisibility);

      // One immediate poll so the right edge is current the moment the chart
      // paints rather than one cadence later.
      void poll();
    },

    unsubscribeBars(listenerGuid: string): void {
      const sub = subs.get(listenerGuid);
      if (!sub) return;
      // Order matters. `killed` first, because an in-flight fetch resolving
      // after the interval is cleared would otherwise still call onTick on a
      // handle the library has already released.
      sub.killed = true;
      if (sub.timer) {
        clearInterval(sub.timer);
        sub.timer = null;
      }
      if (sub.detachVisibility) {
        sub.detachVisibility();
        sub.detachVisibility = null;
      }
      subs.delete(listenerGuid);
    },
  };
}
