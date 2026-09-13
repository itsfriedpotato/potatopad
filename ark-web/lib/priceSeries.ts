import {
  BLOCK_SECONDS,
  SWAP_TOPIC,
  priceSwaps,
  type RawSwapLog,
} from "@/lib/candles";

/// A price line for one Arc pool, replayed from that pool's own Swap logs.
///
/// WHY THIS EXISTS. app/token/[address] shipped a hardcoded empty box reading
/// "no price history to chart", and it was right when it was written: nothing
/// indexes Arc, so the only price the page could read was slot0 once. That is
/// no longer the only option. Every Uniswap v3 Swap carries the sqrtPriceX96
/// the pool held IMMEDIATELY AFTER that trade, so replaying a pool's logs gives
/// a series of prices that genuinely printed rather than a curve drawn through
/// snapshots. The replay is exact, not approximate: the last Swap's third data
/// word equals that pool's live slot0 to the digit, which is also the cheapest
/// way to check this file is wired up right - the last point drawn must equal
/// the price the header prints from slot0.
///
/// NONE OF THE MATHS LIVES HERE. Decoding and pricing come from lib/candles.ts,
/// which app/api/candles/route.ts already uses, so a chart on this page and a
/// candle on the arc-token page cannot drift into disagreeing about what a
/// token cost. This file owns exactly three things the candle route does not
/// need: a fixed window rather than a caller-supplied one, a page walk that
/// treats a refused page as a HOLE rather than as the end of history, and the
/// bookkeeping that lets the chart draw that hole instead of a straight line
/// across it.
///
/// WHAT IT DELIBERATELY DOES NOT DO. It does not estimate a block for a
/// timestamp, and it does not read cadence, because the window is expressed in
/// BLOCKS. `head - WINDOW_BLOCKS` needs eth_blockNumber and nothing else, so
/// the whole estimate-and-pad subsystem the candle route carries is absent here
/// rather than reimplemented. It also does not walk all of history: at ~170,000
/// blocks a day an unbounded walk grows about 19 requests per day of pool age,
/// so the window is bounded and the UI LABELS it. A bare "Price" over a partial
/// line reads as the token's whole life.

/// The endpoint precedence is the candle route's, NOT lib/rpc.ts's.
///
/// lib/rpc.ts falls back to rpc.arc-scan.org, which is correct for the handful
/// of eth_calls a page render makes. This is a twenty-request log walk running
/// while the board polls in another tab, and arc-scan answers 429 under exactly
/// that. eth_getLogs is also not affected by the eth_call metering that
/// lib/rpc.ts's trace_call fallback exists for, so none of that machinery buys
/// anything here.
/// 🔴 THE DEFAULT WAS A DEAD HOST. arc-mainnet-rpc.baracat.meme answered 502 to
/// every request on 2026-09-12, so a deployment that had not set ARC_RPC_URL
/// fell back to something guaranteed to fail. A last-resort default has to be
/// the endpoint most likely to answer, not the one that happened to be written
/// down first.
const RPC_URL =
  process.env.ARC_RPC_URL ||
  process.env.NEXT_PUBLIC_ARC_RPC_URL ||
  "https://rpc.arc-scan.org";

/// Arc caps eth_getLogs at 10,000 blocks on the REQUEST and refuses the whole
/// query rather than truncating it, so this stays under with room for an
/// off-by-one. About 76 minutes of chain.
export const PAGE_BLOCKS = 9_000n;

/// The window, in blocks. Arc mines about 170,000 blocks a day at the measured
/// 0.506s, and the candle route measured segment cadence deviating from the
/// global mean by at most 0.075% across 47 days, so this is 23.9 hours with an
/// error of minutes. That is why the heading can honestly say "Last 24 hours"
/// off a block count.
///
/// Blocks rather than seconds on purpose. A time-expressed window would have to
/// be converted to a block range, which needs a cadence anchor read and a pad
/// for the conversion error; a block-expressed one needs eth_blockNumber. The
/// axis is still exact either way, because every point is placed at its own
/// log's `blockTimestamp` and never at anything derived from this constant.
export const WINDOW_BLOCKS = 170_000n;

/// What the heading says. Derived from the constant above at the measured
/// cadence so the two cannot drift apart silently.
export const WINDOW_HOURS = Math.round((Number(WINDOW_BLOCKS) * BLOCK_SECONDS) / 3_600);

/// The ranges a reader may ask for, and the reason the list stops where it does.
///
/// EVERY ENTRY COSTS eth_getLogs REQUESTS, and the arithmetic is not close. A
/// page is {PAGE_BLOCKS} blocks because Arc refuses a wider one, Arc mines about
/// 170,000 blocks a day, and {CONCURRENCY} is 3 because the endpoints rate-limit
/// hard and JSON-RPC batching is refused outright ("batch disabled for this
/// project"). So a window costs about 19 requests per day of it, walked three at
/// a time:
///
///   6h    5 pages     2 rounds
///   1d   19 pages     7 rounds
///   7d  133 pages    45 rounds
///  30d  567 pages   189 rounds
///   1y 6900 pages  2300 rounds
///
/// 30d AND 1y ARE NOT HERE, and it is not a matter of patience. The page cache
/// holds {PAGE_CACHE_MAX} = 2,000 pages across every token the process has
/// served, so a year of one pool does not fit in it even alone: the walk would
/// evict its own earlier pages before finishing, cache nothing, and pay the full
/// 6,900 requests again on the next reload. 30d fits about three tokens before
/// it starts thrashing, at half a minute of server render each.
///
/// The honest fix for those two is a STORED series - an indexer that writes
/// candles once and reads them back in one query - not a wider walk. Adding them
/// here as "the same endpoint with a bigger from/to" would ship a button that
/// times out, or quietly serves a chart with most of its window hatched as
/// unread, which is the failure this component was built to stop telling.
///
/// A coarser resolution does NOT help and is the obvious wrong idea: the cap is
/// on BLOCKS SCANNED, not on rows returned, so an hourly chart of a year reads
/// exactly as many logs as a minute one.
export const RANGES = [
  {key: "6h", label: "6h", windowLabel: "Last 6 hours", blocks: 42_500n},
  {key: "1d", label: "1d", windowLabel: `Last ${WINDOW_HOURS} hours`, blocks: WINDOW_BLOCKS},
  {key: "7d", label: "7d", windowLabel: "Last 7 days", blocks: WINDOW_BLOCKS * 7n},
] as const;

export type RangeKey = (typeof RANGES)[number]["key"];

/// The default is 1d, and an unknown key falls back to it rather than throwing.
/// `?range=` is in the URL, so its value is whatever a visitor typed.
export function rangeFor(key: string | undefined): (typeof RANGES)[number] {
  return RANGES.find((r) => r.key === key) ?? RANGES[1];
}

/// Parallel eth_getLogs calls. Three is the candle route's number and its
/// measurement: twelve pool-filtered pages at this concurrency completed in
/// 401ms, and higher spends a rate-limited endpoint's goodwill on tenths of a
/// second nobody is waiting for, since this renders inside a Suspense boundary
/// that has already painted.
const CONCURRENCY = 3;

/// Blocks behind head before a page is immutable and cacheable forever.
const REORG_MARGIN = 32n;

/// TTL for the one page that still contains head. A page render is not a chart
/// tick, so this is slower than the candle route's three seconds.
const OPEN_TTL_MS = 15_000;

const PAGE_CACHE_MAX = 2_000;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 12_000;

/// How many times a refused range is halved before it is recorded as a hole.
///
/// Deliberately shallow. The other Arc cap is 20,000 RESULTS on the response,
/// also refused whole, and halving the range is the only fix for it. But a
/// pool-filtered page measured 25 to 78 logs, so 20,000 is unreachable for a
/// single pool and this path is a nicety rather than the load-bearing one.
/// Halving without a depth limit would turn one transient outage into dozens of
/// requests, which is the failure this bound exists to prevent.
const MAX_SPLIT_DEPTH = 2;

const hex = (n: bigint) => "0x" + n.toString(16);

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/// One observation: a price the pool printed, and exactly when.
///
/// `p` is QUOTE BASE UNITS per whole token scaled by 1e18. On every launch on
/// this pad but one that is USDC's 6dp view, which is the scale
/// `formatTokenPrice` reads and the same one the page header prints.
///
/// 🔴 THERE IS NO USDC TERM IN THE EXPRESSION THAT PRODUCES IT, and that is why
/// this type needed no change when a launch quoted in 18-decimal ARGUS started
/// charting. `usdcPerTokenX18` is `(sqrtP/2^96)^2 * 10^tokenDecimals`, inverted
/// or not depending on which side the token sorted onto, and a Uniswap ratio is
/// raw-per-raw whichever assets the pool holds. So the number here is right for
/// any pair and carries no notion of what it is denominated in. What it is
/// denominated in is the CALLER's to know: see the `denom` prop on
/// components/PriceSeriesChart.tsx, which is the only thing separating an ARGUS
/// line from a dollar one and cannot be inferred from these values.
///
/// It is a string because these values pass 2^53 at ordinary prices and because
/// a bigint cannot cross a server/client boundary.
export type PricePoint = {t: number; p: string};

/// A block range the walk asked for and did not get.
export type Gap = {fromBlock: number; toBlock: number};

export type PriceSeries = {
  /// Ascending by (block, logIndex), which is execution order. Several swaps in
  /// one block share a timestamp exactly on Arc, so time alone does not order
  /// them.
  points: PricePoint[];
  /// Indices in `points` AFTER which the line must be broken, because an unread
  /// block range sits between that point and the next one. See computeBreaks
  /// for why this is expressed against points rather than against time.
  breakAfter: number[];
  /// Block ranges that were refused. Empty on a clean walk.
  gaps: Gap[];
  /// Pages the walk asked for, and how many came back short. A walk where these
  /// are equal read nothing at all, which is a different statement from a pool
  /// that did not trade, and the chart renders the two differently.
  pagesTotal: number;
  pagesFailed: number;
  fromBlock: number;
  toBlock: number;
  /// Swaps dropped because their log arrived with no `blockTimestamp`. Both
  /// known Arc endpoints supply it on every log, so this is zero in practice.
  /// Dropping rather than inferring is the point: a point placed at a time
  /// derived from block height would make the axis approximate, and the caption
  /// says it is exact.
  swapsWithoutTime: number;
  rpcCalls: number;
};

// ---------------------------------------------------------------------------
// Pure logic. Everything below the network, and everything worth a test.
// ---------------------------------------------------------------------------

/// Merge and order block ranges, folding overlaps and touching neighbours.
///
/// Halving produces adjacent failures, and two abutting holes drawn as two
/// holes would put a hairline of "read" between ranges neither of which was.
export function mergeGaps(gaps: Gap[]): Gap[] {
  if (gaps.length === 0) return [];
  const sorted = [...gaps].sort((a, b) => a.fromBlock - b.fromBlock);
  const out: Gap[] = [{...sorted[0]}];
  for (const g of sorted.slice(1)) {
    const last = out[out.length - 1];
    if (g.fromBlock <= last.toBlock + 1) {
      if (g.toBlock > last.toBlock) last.toBlock = g.toBlock;
    } else {
      out.push({...g});
    }
  }
  return out;
}

/// Where the line must be broken, as indices into an ordered point list.
///
/// EXPRESSED AGAINST POINTS RATHER THAN AGAINST TIME, and that is the whole
/// idea. The x axis is time, but an unread block range has no timestamps in it
/// by definition - nobody read them - so placing the hole on the axis would
/// mean inferring times from block height, which is the inference this file
/// avoids everywhere else. Between the last point before a hole and the first
/// point after it there is exactly one segment, and that segment IS the hole's
/// extent on the axis. So the break is recorded as "after point i" and the
/// chart shades the interval between point i and point i+1.
///
/// A hole before the first point or after the last one produces no break: there
/// is no segment there to break. It still shortens coverage, which the caller
/// reports separately through `gaps`, because "the oldest three hours are
/// missing" is a true and different statement from "the line has a hole in it".
export function computeBreaks(points: {block: number}[], gaps: Gap[]): number[] {
  if (gaps.length === 0 || points.length < 2) return [];
  const merged = mergeGaps(gaps);
  const breaks: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const lo = points[i].block;
    const hi = points[i + 1].block;
    // Strictly between the two blocks. A hole that merely touches the block a
    // point was read from cannot have hidden anything between the pair, because
    // that block's logs are in hand.
    if (merged.some((g) => g.toBlock > lo && g.fromBlock < hi)) breaks.push(i);
  }
  return breaks;
}

/// The page indices covering a block range on the FIXED grid.
///
/// Fixed, so two requests whose windows overlap hit the same cache entries. An
/// unaligned range would key a new entry on every reload and the cache would
/// never hit.
export function pagesFor(fromBlock: bigint, toBlock: bigint): bigint[] {
  const first = fromBlock / PAGE_BLOCKS;
  const last = toBlock / PAGE_BLOCKS;
  const out: bigint[] = [];
  for (let p = first; p <= last; p++) out.push(p);
  return out;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

type Stats = {rpcCalls: number};

async function rpcOnce<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const text = await res.text();
  // Arc's endpoints answer with an HTML error page often enough that a bare
  // JSON.parse would report the outage as a syntax error at some character
  // offset. A body starting with "<" is a failure, never data.
  if (!res.ok || text.trimStart().startsWith("<")) {
    throw new Error(`${method}: HTTP ${res.status}`);
  }
  const json = JSON.parse(text) as {result?: T; error?: {message?: string}};
  if (json.error) throw new Error(`${method}: ${json.error.message ?? "rpc error"}`);
  if (json.result === undefined) throw new Error(`${method}: no result`);
  return json.result;
}

async function rpc<T>(stats: Stats, method: string, params: unknown[]): Promise<T> {
  let last: unknown;
  for (let i = 0; i < RPC_TRIES; i++) {
    stats.rpcCalls++;
    try {
      return await rpcOnce<T>(method, params);
    } catch (err) {
      last = err;
      // Every call here is a read, so replaying one can only cost a request.
      if (i < RPC_TRIES - 1) await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
  }
  throw last instanceof Error ? last : new Error(`${method}: failed`);
}

type PageEntry = {logs: RawSwapLog[]; sealed: boolean; atMs: number};
const pageCache = new Map<string, PageEntry>();

function cacheGet(key: string): PageEntry | null {
  const e = pageCache.get(key);
  if (!e) return null;
  if (!e.sealed && Date.now() - e.atMs > OPEN_TTL_MS) return null;
  // Refresh insertion order so eviction is least-recently-used rather than
  // oldest-fetched: a chart re-reads the same pages on every reload.
  pageCache.delete(key);
  pageCache.set(key, e);
  return e;
}

function cacheSet(key: string, entry: PageEntry): void {
  pageCache.set(key, entry);
  while (pageCache.size > PAGE_CACHE_MAX) {
    const oldest = pageCache.keys().next().value;
    if (oldest === undefined) break;
    pageCache.delete(oldest);
  }
}

type RangeResult = {logs: RawSwapLog[]; gaps: Gap[]};

/// One eth_getLogs, halved on refusal, and a hole rather than a throw at the
/// bottom.
///
/// A FAILED RANGE IS A GAP, NOT AN END. Returning here instead of throwing is
/// what lets the walk carry on past a refused page and draw the parts it did
/// read, which matters most on exactly the pool that is busy enough to be worth
/// charting.
async function readRange(
  stats: Stats,
  pool: string,
  poolId: string | null,
  lo: bigint,
  hi: bigint,
  depth: number
): Promise<RangeResult> {
  try {
    const logs = await rpc<RawSwapLog[]>(stats, "eth_getLogs", [
      {
        fromBlock: hex(lo),
        toBlock: hex(hi),
        // ONE pool, never a chain-wide topic sweep. The standing rule elsewhere
        // in this repo is the opposite and is right for pricing every pool at
        // once; app/api/candles/route.ts measured the difference for a
        // single-token walk at roughly 24x the payload, and it is the same walk
        // here.
        // 🔴 A v4 POOL IS NOT A CONTRACT. Its swaps are the singleton
        // PoolManager's logs filtered by the pool id in topic 1; filtering by
        // address there returns every swap on Arc. The body is v3's five words
        // plus a sixth (`fee`), and the amounts arrive sign-extended, so
        // truncating to five gives the existing decoder something it reads
        // correctly - one decoder, not two that could disagree about a sign.
        address: poolId ? V4_POOL_MANAGER : pool,
        topics: poolId ? [V4_SWAP_TOPIC, poolId] : [SWAP_TOPIC],
      },
    ]);
    // v4 bodies carry a sixth word (`fee`) the v3 decoder does not expect.
    if (poolId) {
      for (const l of logs) {
        const hex = (l.data ?? "").startsWith("0x") ? (l.data as string).slice(2) : (l.data ?? "");
        l.data = "0x" + hex.slice(0, 5 * 64);
      }
    }
    return {logs: Array.isArray(logs) ? logs : [], gaps: []};
  } catch {
    if (depth >= MAX_SPLIT_DEPTH || hi - lo < 500n) {
      return {logs: [], gaps: [{fromBlock: Number(lo), toBlock: Number(hi)}]};
    }
    const mid = lo + (hi - lo) / 2n;
    const [a, b] = await Promise.all([
      readRange(stats, pool, poolId, lo, mid, depth + 1),
      readRange(stats, pool, poolId, mid + 1n, hi, depth + 1),
    ]);
    return {logs: [...a.logs, ...b.logs], gaps: [...a.gaps, ...b.gaps]};
  }
}

const V4_SWAP_TOPIC = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const V4_POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";

async function fetchPage(
  stats: Stats,
  pool: string,
  poolId: string | null,
  page: bigint,
  head: bigint
): Promise<RangeResult> {
  // 🔴 THE VENUE, NOT THE EMITTER. `pool` is the address the logs are addressed
  // to, and on the v4 line that is the SINGLETON PoolManager - the same string
  // for every hooked launch on Arc. Keying on it alone gave one cache entry per
  // page that every v4 token in the process then read, so the first hooked token
  // charted after a restart filled the cache and every one charted after it was
  // drawn from THAT token's swaps. The open head page still refetched, so the
  // newest point was right and the whole history before it belonged to somebody
  // else: a line that opens at another pool's price, plateaus, and falls off a
  // cliff to the real one at the right edge.
  //
  // The pool id is the only thing that tells v4 pools apart. Same rule as
  // `venueKey` in lib/lastTrade.ts, against the same failure, and the same key
  // app/api/candles/route.ts already uses ("The venue is in the key, or two
  // pools would share a cached page"). Written out here rather than imported
  // because that module reaches lib/board.ts and lib/padStats.ts, and this file
  // deliberately depends on lib/candles alone.
  const key = `${poolId ?? pool}:${page}`.toLowerCase();
  const cached = cacheGet(key);
  if (cached) return {logs: cached.logs, gaps: []};

  const lo = page * PAGE_BLOCKS;
  const hiGrid = lo + PAGE_BLOCKS - 1n;
  // Arc answers "block range extends beyond current head block" and refuses the
  // whole request, so the top is clamped. `sealed` is then decided on the
  // UNCLAMPED grid end, which is the one line in here that must not be
  // simplified: sealing on the clamped value would freeze a half-read head page
  // in the cache forever and silently truncate every later chart of this pool.
  const hi = hiGrid > head ? head : hiGrid;
  if (hi < lo) return {logs: [], gaps: []};

  const res = await readRange(stats, pool, poolId, lo, hi, 0);
  // A partially refused page is never cached. Caching it would make one
  // transient failure permanent for as long as the process lives.
  if (res.gaps.length === 0) {
    cacheSet(key, {logs: res.logs, sealed: hiGrid + REORG_MARGIN <= head, atMs: Date.now()});
  }
  return res;
}

/// The whole series for one pool, over the fixed window.
///
/// `usdcIsToken0` is the argument this function most needs the caller to get
/// right, and it is why it is named for USDC rather than for the token. The
/// pool price is token1 per token0 in RAW units, so which side USDC sits on
/// decides whether it is inverted, and getting it backwards does not throw - it
/// reports 1/p. Roughly one Arc token in five sorts below 0x3600 and flips. The
/// caller reads it from the pool's own token0() rather than deriving it, and
/// the free check on the result is that the last point must equal the price the
/// page header prints from slot0.
///
/// 🔴 ON AN ALT-QUOTED LAUNCH IT MEANS "THE QUOTE SIDE" AND ONLY THE NAME IS
/// WRONG. The argument is which side of the pair is NOT the launched token, and
/// on BABYARGUS that side is ARGUS rather than USDC. It is not renamed because
/// `usdcIsToken0` is the name lib/candles.ts, app/api/candles/route.ts and the
/// indexer all use for the same boolean, and a rename in one of four places is
/// how a caller ends up passing the token's own flag to a parameter that wants
/// its complement - which is the failure this paragraph is warning about.
///
/// Never throws. The page it feeds renders a card, and a card that cannot say
/// "we could not read this" is worse than one that shows a hole.
export async function buildPriceSeries(opts: {
  pool: string;
  /// Non-null for the v4 line, whose pool is a row in a singleton rather than a
  /// contract. See the filter in `readRange`.
  poolId?: string | null;
  usdcIsToken0: boolean;
  decimals: number;
  /// How far back to walk. Defaults to {WINDOW_BLOCKS}, the 24 hours this
  /// function served when the window was fixed. See {RANGES} for what a caller
  /// may pass and why the list is short.
  windowBlocks?: bigint;
}): Promise<PriceSeries> {
  const stats: Stats = {rpcCalls: 0};
  const pool = opts.pool.toLowerCase();
  const poolId = opts.poolId ?? null;

  const empty = (): PriceSeries => ({
    points: [],
    breakAfter: [],
    gaps: [],
    pagesTotal: 0,
    pagesFailed: 0,
    fromBlock: 0,
    toBlock: 0,
    swapsWithoutTime: 0,
    rpcCalls: stats.rpcCalls,
  });

  let head: bigint;
  try {
    head = BigInt(await rpc<string>(stats, "eth_blockNumber", []));
  } catch {
    return empty();
  }

  const window = opts.windowBlocks ?? WINDOW_BLOCKS;
  const fromBlock = head > window ? head - window : 0n;
  const pages = pagesFor(fromBlock, head);

  const results: RangeResult[] = new Array(pages.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++;
      if (i >= pages.length) return;
      try {
        results[i] = await fetchPage(stats, pool, poolId, pages[i], head);
      } catch {
        // readRange already converts a refusal into a gap, so reaching here
        // means something outside the request itself failed. Same treatment:
        // a hole, not an end.
        const lo = pages[i] * PAGE_BLOCKS;
        const hiGrid = lo + PAGE_BLOCKS - 1n;
        results[i] = {
          logs: [],
          gaps: [{fromBlock: Number(lo), toBlock: Number(hiGrid > head ? head : hiGrid)}],
        };
      }
    }
  };
  await Promise.all(Array.from({length: Math.min(CONCURRENCY, pages.length)}, worker));

  const logs: RawSwapLog[] = [];
  const gaps: Gap[] = [];
  let pagesFailed = 0;
  for (const r of results) {
    if (!r) continue;
    for (const l of r.logs) logs.push(l);
    if (r.gaps.length > 0) {
      pagesFailed++;
      for (const g of r.gaps) gaps.push(g);
    }
  }

  // Split before pricing rather than letting priceSwaps drop them, so the count
  // of timestamp-less logs is exact instead of folded into `skipped` alongside
  // malformed payloads and zero prices. The distinction is the axis: everything
  // priced below carries its own measured `blockTimestamp`, so the axis is not
  // approximate and the chart does not say it is.
  const timed = logs.filter(
    (l) => typeof l.blockTimestamp === "string" && l.blockTimestamp.length > 2
  );
  const swapsWithoutTime = logs.length - timed.length;

  const priced = priceSwaps(timed, {
    usdcIsToken0: opts.usdcIsToken0,
    decimals: opts.decimals,
    // Unreachable: every log here already carries a timestamp. Returning null
    // rather than an estimate keeps that true if it ever is reached.
    timeForBlock: () => null,
  });

  const ordered = [...priced.points].sort((a, b) =>
    a.block !== b.block ? a.block - b.block : a.logIndex - b.logIndex
  );

  return {
    points: ordered.map((p) => ({t: Math.floor(p.tMs / 1000), p: p.priceX18.toString()})),
    breakAfter: computeBreaks(ordered, gaps),
    gaps: mergeGaps(gaps),
    pagesTotal: pages.length,
    pagesFailed,
    fromBlock: Number(fromBlock),
    toBlock: Number(head),
    swapsWithoutTime,
    rpcCalls: stats.rpcCalls,
  };
}
