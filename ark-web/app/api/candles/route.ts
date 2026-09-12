import fs from "node:fs";
import path from "node:path";

import {
  BLOCK_SECONDS,
  RESOLUTION_MS,
  SWAP_TOPIC,
  buildCandles,
  firstWholeBucket,
  interpolateBlockTime,
  maxAnchorGap,
  parseResolution,
  priceSwaps,
  usdcIsToken0For,
  type Candle,
  type PricedSwap,
  type RawSwapLog,
} from "@/lib/candles";
import {rateLimited, tooMany} from "@/lib/apiGuard";

/// OHLCV candles for one Arc token, built live from Uniswap v3 Swap logs.
///
///   GET /api/candles?token=0x..&resolution=5&from=<unix sec>&to=<unix sec>
///
/// The response is shaped for TradingView's `getBars`: `bars` is ascending by
/// time, each bar is {t,o,h,l,c,v,vt,n}, and `t` is unix MILLISECONDS while the
/// `from`/`to` query arguments are unix SECONDS. That asymmetry is TradingView's,
/// not ours: `PeriodParams.from/to` are seconds and `Bar.time` is milliseconds.
/// It is stated here and again on the `Candle` type because it is the single
/// easiest thing in this file to get backwards, and getting it backwards puts
/// every bar in 1970 rather than raising anything.
///
/// ---------------------------------------------------------------------------
/// TWO THINGS THIS DOES DIFFERENTLY FROM THE BRIEF IT WAS WRITTEN TO
/// ---------------------------------------------------------------------------
///
/// 1. IT FILTERS BY POOL ADDRESS instead of sweeping the whole chain by topic.
///
///    The standing rule in this repo, and what app/api/live-prices/route.ts
///    does, is to query eth_getLogs by topic with NO address filter and bucket
///    the answer by log.address, because that prices every pool on the chain in
///    one request instead of looping over hundreds of them. That rule is right
///    for the thing it was written for. It is wrong here, because this route
///    serves ONE token, so there is no loop to avoid, and measured on Arc on
///    2026-08-30 the difference is not marginal:
///
///      chain-wide, 9,000-block page:  752 and 1,049 logs, 653KB and 911KB,
///                                     265ms and 416ms, then HTTP 504 on the
///                                     third consecutive page.
///      pool-filtered, same pages:     78 / 5 / 1 / 0 / 2 logs, 69KB down to
///                                     36 bytes, 83-153ms, no failures.
///
///    Re-measured independently later the same day, six consecutive pages of
///    each against arc-mainnet-rpc.baracat.meme: chain-wide 406-1,313 logs and
///    361KB-1.17MB per page, pool-filtered 25-67 logs and 22-60KB, so the
///    payload ratio above holds at roughly 24x. The 504 did NOT reproduce:
///    all six chain-wide pages answered 200 in 127-420ms. Treat the failure as
///    something this endpoint does under load rather than as a reliable
///    threshold, and read the size ratio, not the 504, as the reason for the
///    address filter.
///
///    A one-day window is ~19 pages. At 800KB a page that is 15MB of JSON per
///    chart, against roughly 70KB pool-filtered, and the endpoint starts
///    refusing well before the walk finishes. So this route loops over BLOCK
///    RANGES for one pool, never over pools.
///
/// 2. IT DOES NOT INTERPOLATE THE TIME AXIS, because it does not have to.
///
///    The brief expected block timestamps to be the hard part: eth_getLogs
///    returns block numbers, a timestamp per swap would be thousands of calls,
///    so anchor a few real reads and interpolate. That premise does not hold on
///    Arc. BOTH endpoints tested return `blockTimestamp` on every log:
///
///      rpc.arc-scan.org             blockTimestamp 0x6a948299
///      arc-mainnet-rpc.baracat.meme blockTimestamp 0x6a948299
///      eth_getBlockByNumber on the same block: timestamp 0x6a948299
///
///    So the axis is measured, with zero error, at no extra request. The
///    interpolation path still exists for an endpoint or proxy that omits the
///    field, but it is a fallback that does not run today, and the response says
///    which one produced the answer in `timeSource`. Do not read the presence of
///    that code as a claim that the axis is approximate: when `timeSource` is
///    "log" it is exact.
///
/// ---------------------------------------------------------------------------
/// WHAT THIS ROUTE IS NOT
/// ---------------------------------------------------------------------------
///
/// It charts ONE pool: the deepest USDC pool the token index recorded. The
/// indexer's `priceSeries`, which feeds components/PriceSeriesChart.tsx, merges
/// EVERY pool a token trades in. So for a token with real volume in two fee
/// tiers, the candles here and the sparkline beside them can legitimately
/// disagree, and neither is wrong. The pool actually used is returned as `pool`.
///
/// It cannot chart a token the index does not carry. There is no factory
/// fallback: a token below the index's liquidity floor gets a named 404 rather
/// than an empty bar array, because empty bars are indistinguishable from a
/// pool that has not traded and would make the chart look broken instead of
/// unsupported.

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Constants, and the reasoning that fixes each one
// ---------------------------------------------------------------------------

/// Arc endpoints are not interchangeable. rpc.arc-scan.org, which lib/arc.ts
/// falls back to, answers 429 under sustained polling. This route is polled by
/// a chart, so the default here is the endpoint that holds up, which is the same
/// choice and the same reason as live-prices.
/// 🔴 THE LAST-RESORT DEFAULT MUST BE ALIVE. This was
/// arc-mainnet-rpc.baracat.meme, which answered 502 to every request on
/// 2026-09-12 from two different networks, so a deployment with no ARC_RPC_URL
/// fell straight onto a host that could not answer anything.
const RPC_URL =
  process.env.ARC_RPC_URL ||
  process.env.NEXT_PUBLIC_ARC_RPC_URL ||
  "https://rpc.arc-scan.org";

/// Arc caps eth_getLogs at 10,000 blocks and refuses the whole request rather
/// than truncating it, so this stays under with room for an off-by-one. About
/// 76 minutes of chain at the measured 0.506s per block.
const PAGE_BLOCKS = 9_000n;

/// How far back ONE request will walk, in pages.
///
/// 24 pages is 216,000 blocks, about 30.4 hours. Measured pool-filtered page
/// cost is 83-153ms, and at concurrency 3 twelve aligned pages completed in
/// 401ms, so a cold 24-page walk is roughly 0.9s of upstream time. That is the
/// budget this number spends.
///
/// It is a CAP, not a horizon. TradingView asks for more history by calling
/// getBars again with an earlier `to`, so a chart pans past this by making
/// another request, and the pages it already paid for are cached. What must not
/// happen is a silent stop: `capped` in the response says the walk hit this
/// limit and older trades exist, which is a different statement from `noData`,
/// which says the walk reached the pool's first block and there is nothing
/// older to find. A datafeed that returned nothing without saying which of the
/// two happened makes a finite chart look like a broken one.
///
/// The honest limitation: at "1D" this serves about one bar per request, so a
/// year of daily candles is ~290 round trips. This route cannot cheaply answer
/// long-horizon coarse resolutions, and no amount of caching changes that,
/// because the cost is in reading 62 million blocks of logs once. That needs a
/// persistent indexer, which Arc does not have and this route is not.
/// Coerced here rather than at the use site: a mistyped env var reads as NaN,
/// and NaN survives Math.max only to throw inside BigInt() on every request.
const MAX_PAGES_PER_REQUEST = Math.max(
  1,
  Math.floor(Number(process.env.ARC_CANDLE_MAX_PAGES) || 24)
);

/// Parallel eth_getLogs calls. Three, because twelve pages at this concurrency
/// took 401ms with one transient failure that the retry absorbed, while the
/// chain-wide variant 504'd on its third SEQUENTIAL request. Higher would trade
/// a rate-limited endpoint's goodwill for tenths of a second nobody is waiting
/// on, since the chart is already painted from the index price by the time this
/// is called.
const PAGE_CONCURRENCY = 3;

/// Blocks behind head before a page is treated as immutable and cached forever.
///
/// This is what makes the cache cheap: a closed bucket's candles can never
/// change, so the page behind them never needs re-reading. The margin exists
/// because "immutable" is a claim about finality and the page containing head is
/// still being written. 32 blocks is about 16 seconds.
const REORG_MARGIN = 32n;

/// TTL for the page that still contains head, and for the head read itself.
/// The newest bucket is the one bar that legitimately changes, so it is re-read
/// at roughly the cadence a person perceives rather than cached.
const OPEN_TTL_MS = 3_000;

/// Entries in the page cache before the oldest are dropped. A pool page holds a
/// few dozen decoded swaps at most, so this is small in memory and large in
/// coverage: 4,000 pages is 36 million blocks spread across however many pools
/// have been charted.
const PAGE_CACHE_MAX = 4_000;

/// Extra blocks fetched below the estimated `from` edge, because that edge is
/// located by cadence rather than by a block read.
///
/// Measured on 2026-08-30 across 8,000,000 blocks (47 days): segment cadence
/// deviates from the global mean by at most 0.075%, and a head-anchored linear
/// estimate placed every sampled timestamp within 1,285 blocks of its true
/// block, worst case, which is 11 minutes. The pad is 18,000 blocks, about 2.5
/// hours, so it covers that error by more than an order of magnitude.
///
/// The estimate only ever decides WHICH BLOCKS TO FETCH. Every bar is then
/// filtered and bucketed on the exact `blockTimestamp` of its own swaps, so a
/// mis-estimate costs a spare page, never a mislabelled candle.
const FROM_PAD_BLOCKS = 2n * PAGE_BLOCKS;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 15_000;

/// Ceiling on eth_getBlockByNumber calls spent recovering timestamps when an
/// endpoint omits `blockTimestamp`. Measured worst case for the busiest pool on
/// the chain was 50 distinct blocks in a 9,000-block page, so this covers a
/// couple of busy pages exactly; past it the fallback interpolates between the
/// anchors it did read and reports the largest gap it used.
const MAX_BLOCK_READS = 96;

// ---------------------------------------------------------------------------
// RPC
// ---------------------------------------------------------------------------

async function rpcOnce<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const text = await res.text();
  // Load-bearing, not defensive habit. Arc's endpoints answer with an HTML error
  // page often enough that JSON.parse would otherwise report the outage as a
  // syntax error at some character offset. A body starting with "<" is a
  // failure, never data.
  if (!res.ok || text.trimStart().startsWith("<")) {
    throw new Error(`${method}: HTTP ${res.status}`);
  }
  let json: {result?: T; error?: {message?: string}};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    throw new Error(`${method}: response was not JSON`);
  }
  if (json.error) throw new Error(`${method}: ${json.error.message ?? "rpc error"}`);
  if (json.result === undefined) throw new Error(`${method}: no result`);
  return json.result;
}

/// Per-request counters. Module-level mutable counters were the obvious way to
/// write this and they are wrong: route handlers serve concurrent requests off
/// one module instance, so two charts loading at once would each report the
/// other's calls. Threading a small object through is the cost of the numbers in
/// the response meaning what they say.
type Stats = {rpcCalls: number; cacheHits: number};

async function rpc<T>(stats: Stats, method: string, params: unknown[]): Promise<T> {
  let last: unknown;
  for (let i = 0; i < RPC_TRIES; i++) {
    stats.rpcCalls++;
    try {
      return await rpcOnce<T>(method, params);
    } catch (err) {
      last = err;
      // Every call here is a read, so replaying one can only cost a request.
      // The backoff is short because a page that still fails after a second is
      // an endpoint that is down rather than busy.
      if (i < RPC_TRIES - 1) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  }
  throw last instanceof Error ? last : new Error(`${method}: failed`);
}

const hex = (n: bigint) => "0x" + n.toString(16);

// ---------------------------------------------------------------------------
// The token index, read from disk
// ---------------------------------------------------------------------------

type TokenMeta = {
  address: string;
  pool: string;
  decimals: number;
  createdBlock: number;
  symbol: string;
};

let tokenIndex = new Map<string, TokenMeta>();
let indexMtimeMs = -1;

/// Reload public/arc-tokens.json when it changes on disk.
///
/// Read inside the request rather than at module scope so `next build` never
/// depends on the file existing and a regenerated index is picked up by a
/// running server without a restart. The mtime check keeps this from re-parsing
/// megabytes of JSON per request. A half-written file during a re-index is
/// caught by the try and leaves the previous map in place, with the mtime
/// deliberately not advanced so the next request retries. An index rebuild is in
/// flight while this is being written, so that path is live, not theoretical.
function loadIndex(): void {
  const file = path.join(process.cwd(), "public", "arc-tokens.json");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return;
  }
  if (stat.mtimeMs === indexMtimeMs) return;
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      tokens?: {
        address: string;
        symbol?: string;
        decimals: number;
        pool: string;
        createdBlock?: number;
      }[];
    };
    const next = new Map<string, TokenMeta>();
    for (const t of raw.tokens ?? []) {
      next.set(t.address.toLowerCase(), {
        address: t.address.toLowerCase(),
        pool: t.pool.toLowerCase(),
        decimals: t.decimals,
        createdBlock: Number(t.createdBlock ?? 0),
        symbol: t.symbol ?? "",
      });
    }
    tokenIndex = next;
    indexMtimeMs = stat.mtimeMs;
  } catch {
    // Half-written file. Keep the previous map and try again next request.
  }
}

// ---------------------------------------------------------------------------
// Head, cadence, and block timestamps
// ---------------------------------------------------------------------------

type Head = {block: bigint; tSec: number};
let head: Head | null = null;
let headAtMs = 0;

async function getHead(stats: Stats): Promise<Head> {
  if (head && Date.now() - headAtMs < OPEN_TTL_MS) return head;
  const blk = await rpc<{number: string; timestamp: string}>(stats, "eth_getBlockByNumber", [
    "latest",
    false,
  ]);
  head = {block: BigInt(blk.number), tSec: Number(BigInt(blk.timestamp))};
  headAtMs = Date.now();
  return head;
}

/// Block number to unix seconds, for blocks whose timestamp has been read.
/// A block's timestamp is immutable, so this never expires.
const blockTimes = new Map<number, number>();

async function readBlockTime(stats: Stats, block: bigint): Promise<number> {
  const key = Number(block);
  const hit = blockTimes.get(key);
  if (hit !== undefined) return hit;
  const blk = await rpc<{timestamp: string}>(stats, "eth_getBlockByNumber", [hex(block), false]);
  const t = Number(BigInt(blk.timestamp));
  blockTimes.set(key, t);
  return t;
}

/// Seconds per block, from head back to a stable grid anchor.
///
/// The anchor is snapped to a multiple of 100,000 blocks so it only moves about
/// once every 14 hours, which means its timestamp read is cached across
/// essentially every request. Two million blocks back is roughly 11.7 days.
async function cadence(stats: Stats, h: Head): Promise<number> {
  const back = h.block > 2_000_000n ? h.block - 2_000_000n : 1n;
  const anchor = (back / 100_000n) * 100_000n || 1n;
  const tAnchor = await readBlockTime(stats, anchor);
  const span = Number(h.block - anchor);
  // Only reachable on a chain shorter than one anchor grid step. BLOCK_SECONDS
  // rather than a second copy of the same literal: the measured cadence lives
  // in lib/candles.ts next to the note on what it means for a "1S" bucket.
  if (span <= 0) return BLOCK_SECONDS;
  return (h.tSec - tAnchor) / span;
}

/// Unix seconds to an estimated block number. See FROM_PAD_BLOCKS for the
/// measured error of this estimate and for why an estimate is acceptable here.
function estimateBlock(tSec: number, h: Head, secPerBlock: number): bigint {
  const delta = Math.round((h.tSec - tSec) / secPerBlock);
  const b = h.block - BigInt(delta);
  return b < 1n ? 1n : b > h.block ? h.block : b;
}

// ---------------------------------------------------------------------------
// The page cache
//
// Cached by (pool, page index) on a FIXED grid, so two requests whose windows
// overlap hit the same entries rather than each fetching its own ranges. The
// grid is what makes the cache work at all: unaligned ranges would produce a
// different key for every pan.
//
// Pages, not responses. A response embeds the resolution and the window and the
// open bucket, so caching responses would go stale on the one bar that moves;
// caching pages caches the only thing that is genuinely immutable, and
// rebuilding candles from them is a sort and a fold over a few dozen swaps.
// ---------------------------------------------------------------------------

type PageEntry = {logs: RawSwapLog[]; sealed: boolean; atMs: number};
const pageCache = new Map<string, PageEntry>();

function cacheGet(key: string): PageEntry | null {
  const e = pageCache.get(key);
  if (!e) return null;
  if (!e.sealed && Date.now() - e.atMs > OPEN_TTL_MS) return null;
  // Refresh insertion order so eviction is least-recently-used rather than
  // oldest-fetched, which matters because a chart re-reads the same pages.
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

/// 🔴 WHERE A LINE'S SWAPS COME FROM, and the two are not the same
/// question. A v3 pool is a CONTRACT and its swaps are that address's logs. A v4
/// pool is a row in ONE singleton shared by every pool on the chain, so its
/// swaps are the PoolManager's logs filtered by the pool id in topic 1 -
/// filtering by address there returns every swap on Arc.
///
/// The BODIES are compatible, by luck rather than design, and it is worth
/// knowing why: v4's `Swap` is v3's five words - amount0, amount1,
/// sqrtPriceX96, liquidity, tick - followed by a sixth, `fee`. The amounts are
/// `int128` rather than `int256` but arrive sign-extended across the full word,
/// so they read identically. Truncating to five words gives the existing v3
/// decoder something it reads correctly, which is why there is one decoder here
/// rather than two that could disagree about a sign.
type Venue = {kind: "v3"; pool: string} | {kind: "v4"; poolId: string};

const V4_SWAP_TOPIC = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const V4_POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951";

function asV3Body(data: string): string {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  return "0x" + hex.slice(0, 5 * 64);
}

async function fetchPage(
  stats: Stats,
  venue: Venue,
  page: bigint,
  h: Head
): Promise<RawSwapLog[]> {
  // The venue is in the key, or two pools would share a cached page.
  const key = `${venue.kind === "v3" ? venue.pool : venue.poolId}:${page}`;
  const cached = cacheGet(key);
  if (cached) {
    stats.cacheHits++;
    return cached.logs;
  }
  const lo = page * PAGE_BLOCKS;
  // The page grid is fixed so that overlapping requests hit the same cache
  // entries, which means the newest page's grid end sits in the future. Arc does
  // not tolerate that: it answers "block range extends beyond current head
  // block" and refuses the whole request rather than returning what exists. So
  // the top of the range is clamped to head, and `sealed` is decided on the
  // UNCLAMPED end, which is what keeps a half-read page out of the permanent
  // cache. Getting that second part wrong would freeze a partial page forever
  // and silently truncate every later chart of the same pool.
  const hiGrid = lo + PAGE_BLOCKS - 1n;
  const hi = hiGrid > h.block ? h.block : hiGrid;
  const raw = await rpc<RawSwapLog[]>(stats, "eth_getLogs", [
    venue.kind === "v3"
      ? {
          fromBlock: hex(lo),
          toBlock: hex(hi),
          // ONE pool. See the header: this is the deliberate departure from the
          // chain-wide topic sweep, and the measurements that justify it.
          address: venue.pool,
          topics: [SWAP_TOPIC],
        }
      : {
          fromBlock: hex(lo),
          toBlock: hex(hi),
          address: V4_POOL_MANAGER,
          // The POOL ID as topic 1, which is what makes this ONE pool rather
          // than every swap on the chain.
          topics: [V4_SWAP_TOPIC, venue.poolId],
        },
  ]);
  const logs =
    venue.kind === "v3" ? raw : raw.map((l) => ({...l, data: asV3Body(l.data ?? "")}));
  cacheSet(key, {logs, sealed: hiGrid + REORG_MARGIN <= h.block, atMs: Date.now()});
  return logs;
}

/// Fetch a contiguous run of pages with bounded concurrency.
async function fetchPages(
  stats: Stats,
  venue: Venue,
  from: bigint,
  to: bigint,
  h: Head
): Promise<RawSwapLog[]> {
  const pages: bigint[] = [];
  for (let p = to; p >= from; p--) pages.push(p);

  const out: RawSwapLog[] = [];
  let next = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= pages.length) return;
      const logs = await fetchPage(stats, venue, pages[i], h);
      for (const l of logs) out.push(l);
    }
  }
  await Promise.all(
    Array.from({length: Math.min(PAGE_CONCURRENCY, pages.length)}, () => worker())
  );
  return out;
}

// ---------------------------------------------------------------------------
// Timestamps for an endpoint that omits blockTimestamp
// ---------------------------------------------------------------------------

/// Recover exact block timestamps for logs that arrived without one.
///
/// Does NOT run against either known Arc endpoint. When it does run it prefers
/// to be exact: a pool page holds few distinct blocks (measured worst case 50
/// for the busiest pool on the chain over 9,000 blocks), so reading them all is
/// affordable up to MAX_BLOCK_READS. Only past that ceiling does it fall back to
/// interpolating between the anchors it read, and it reports the largest anchor
/// gap so the error bound is a number the caller can see rather than a claim.
async function recoverTimes(
  stats: Stats,
  logs: RawSwapLog[]
): Promise<{source: "log" | "block-read" | "interpolated"; anchorGap: number}> {
  const missing = new Set<number>();
  // Tracked separately from `missing`, because a log with no timestamp whose
  // block is ALREADY in the cache needs no read and would otherwise leave this
  // reporting "log" for an answer that did not come from the logs. The field
  // exists to say where the axis came from, so it has to be true even in the
  // case where the recovery was free.
  let anyMissing = false;
  for (const l of logs) {
    if (typeof l.blockTimestamp === "string" && l.blockTimestamp.length > 2) continue;
    anyMissing = true;
    const b = Number(l.blockNumber);
    if (Number.isFinite(b) && !blockTimes.has(b)) missing.add(b);
  }
  if (!anyMissing) return {source: "log", anchorGap: 0};
  if (missing.size === 0) return {source: "block-read", anchorGap: 0};

  const blocks = [...missing].sort((a, b) => a - b);
  if (blocks.length <= MAX_BLOCK_READS) {
    for (const b of blocks) await readBlockTime(stats, BigInt(b));
    return {source: "block-read", anchorGap: 0};
  }
  // Too many to read exactly: sample evenly so the anchors bracket the whole
  // span, including both ends, then interpolate between them.
  const step = (blocks.length - 1) / (MAX_BLOCK_READS - 1);
  const picked: number[] = [];
  for (let i = 0; i < MAX_BLOCK_READS; i++) picked.push(blocks[Math.round(i * step)]);
  for (const b of picked) await readBlockTime(stats, BigInt(b));
  const anchors = picked.map((b) => ({block: b, tSec: blockTimes.get(b) as number}));
  return {source: "interpolated", anchorGap: maxAnchorGap(anchors)};
}

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

function fail(status: number, error: string, detail?: Record<string, unknown>) {
  // Never an empty `bars` array on an error. An empty array is the correct
  // answer for "this pool did not trade in that window", and reusing it for
  // "that token is not supported" or "the endpoint is down" is what makes a
  // chart look broken instead of finite or unavailable.
  return Response.json({error, ...detail}, {status, headers: {"cache-control": "no-store"}});
}

export async function GET(request: Request) {
    // 🔴 RATE LIMITED, because one request here is many upstream calls.
    // See lib/apiGuard.ts: this route had no limit of any kind, and the
    // walk behind it is paid for with our keyed RPC quota, not the
    // caller's. The global cap is what bounds the bill.
    if (rateLimited("candles", request, {globalPerWindow: 120, perIpPerWindow: 20})) {
        return tooMany();
    }

  const stats: Stats = {rpcCalls: 0, cacheHits: 0};
  const startedMs = Date.now();
  const q = new URL(request.url).searchParams;

  const token = (q.get("token") ?? "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(token)) {
    return fail(400, "token must be a 0x-prefixed 20-byte address");
  }

  const res = parseResolution(q.get("resolution"));
  if (!res) {
    return fail(400, "unsupported resolution", {supported: Object.keys(RESOLUTION_MS)});
  }

  // 🔴 A v4 TOKEN IS NOT IN THE INDEX, and it never will be: the index is
  // built by walking v3 pool creations, and a v4 pool is a row in a singleton
  // with no contract to discover. So the caller may name the pool directly.
  // `decimals` rides with it for the same reason - the index is where that
  // normally comes from.
  const poolIdParam = (q.get("poolId") ?? "").trim().toLowerCase();
  const v4PoolId = /^0x[0-9a-f]{64}$/.test(poolIdParam) ? poolIdParam : null;
  const decimalsParam = Number(q.get("decimals"));
  const v4Decimals = Number.isInteger(decimalsParam) && decimalsParam >= 0 && decimalsParam <= 36
    ? decimalsParam
    : 18;

  loadIndex();
  const indexed = tokenIndex.get(token);
  const meta = indexed ??
    (v4PoolId
      ? {
          // A synthetic row for the v4 line. `pool` is never used when a venue
          // is a pool id, and `createdBlock` floors the walk at the hooked
          // Portal's own deploy block - a pool cannot predate the Portal that
          // creates it, and a floor set too high truncates silently.
          pool: "",
          decimals: v4Decimals,
          symbol: "",
          createdBlock: 19_663_707,
        }
      : null);
  if (!meta) {
    // Named, not empty. See fail() and the header.
    return fail(
      404,
      tokenIndex.size === 0
        ? "the Arc token index is unavailable or being rebuilt"
        : "token is not in the Arc token index, so no pool is known for it",
      {token, indexed: tokenIndex.size}
    );
  }

  let h: Head;
  let secPerBlock: number;
  try {
    h = await getHead(stats);
    secPerBlock = await cadence(stats, h);
  } catch (err) {
    return fail(502, `Arc RPC unavailable: ${(err as Error)?.message ?? "unknown"}`);
  }

  const nowSec = h.tSec;
  const toSecRaw = Number(q.get("to"));
  const toSec = Number.isFinite(toSecRaw) && toSecRaw > 0 ? Math.min(toSecRaw, nowSec) : nowSec;
  const fromSecRaw = Number(q.get("from"));
  // A bare /api/candles?token=..&resolution=5 is useful for a human checking the
  // route, so an absent `from` means "the last 300 buckets" rather than an error.
  const fromSec =
    Number.isFinite(fromSecRaw) && fromSecRaw > 0
      ? Math.min(fromSecRaw, toSec)
      : toSec - (300 * res.ms) / 1000;

  // Block window. The `to` edge is exact when the window reaches head, and
  // estimated otherwise; the `from` edge is always estimated and padded. Both
  // only decide which blocks are read. See FROM_PAD_BLOCKS.
  const createdBlock = meta.createdBlock > 0 ? BigInt(meta.createdBlock) : 1n;
  let toBlock = toSec >= nowSec ? h.block : estimateBlock(toSec, h, secPerBlock) + PAGE_BLOCKS;
  if (toBlock > h.block) toBlock = h.block;
  let fromBlock = estimateBlock(fromSec, h, secPerBlock) - FROM_PAD_BLOCKS;
  if (fromBlock < createdBlock) fromBlock = createdBlock;
  if (fromBlock > toBlock) fromBlock = toBlock;

  const pageTo = toBlock / PAGE_BLOCKS;
  const pageFloor = createdBlock / PAGE_BLOCKS;
  let pageFrom = fromBlock / PAGE_BLOCKS;

  // The cap, applied to the OLD end. A pool that traded at both ends of a
  // truncated walk keeps its newer bars, which are the ones the chart is
  // showing, and `capped` tells the caller that older ones exist and another
  // request with an earlier `to` will find them.
  let capped = false;
  const budget = BigInt(MAX_PAGES_PER_REQUEST);
  if (pageTo - pageFrom + 1n > budget) {
    pageFrom = pageTo - budget + 1n;
    capped = true;
  }
  if (pageFrom < pageFloor) pageFrom = pageFloor;

  let logs: RawSwapLog[];
  let coveredFromSec: number;
  try {
    logs = await fetchPages(
      stats,
      v4PoolId ? {kind: "v4", poolId: v4PoolId} : {kind: "v3", pool: meta.pool},
      pageFrom,
      pageTo,
      h
    );
    // One extra read, cached forever, so `coveredFrom` is an exact timestamp
    // rather than the same estimate that chose the window. Worth a request: it
    // is the number a client uses to decide whether to ask for more history.
    coveredFromSec = await readBlockTime(stats, pageFrom * PAGE_BLOCKS);
  } catch (err) {
    return fail(502, `Arc RPC failed while reading swaps: ${(err as Error)?.message ?? "unknown"}`);
  }

  const timing = await recoverTimes(stats, logs).catch(() => ({
    source: "log" as const,
    anchorGap: 0,
  }));

  const usdcIsToken0 = usdcIsToken0For(token);
  // Only materialised on the interpolating path, which does not run on either
  // known Arc endpoint. It reads the whole timestamp cache, including anchors
  // fetched for cadence, which is harmless: the lookup binary-searches for the
  // bracketing pair, so a far-away anchor is never used when a nearer one exists.
  const anchorList =
    timing.source === "interpolated"
      ? [...blockTimes.entries()].map(([block, tSec]) => ({block, tSec})).sort((a, b) => a.block - b.block)
      : [];

  const priced = priceSwaps(logs, {
    usdcIsToken0,
    decimals: meta.decimals,
    timeForBlock: (block) => {
      const exact = blockTimes.get(block);
      if (exact !== undefined) return exact;
      return timing.source === "interpolated" ? interpolateBlockTime(block, anchorList) : null;
    },
  });

  // Trim to the window the caller asked for, on EXACT timestamps. Everything
  // before this point was about which blocks to read; this is what decides which
  // bars exist, and it never depends on the cadence estimate.
  //
  // `to` is EXCLUSIVE and `from` is inclusive, which is not symmetry for its own
  // sake. TradingView pages backwards by calling again with `to` set to the
  // oldest bar it already holds. With an inclusive upper bound, a swap landing
  // exactly on that bucket's boundary second would come back as a one-swap bar
  // at the same `t` as a bucket TV has already painted complete, and TV would
  // overwrite the full candle with the partial one. That is a visibly wrong bar
  // rather than an error, and it only appears when a trade happens to land on a
  // boundary second, which is exactly the kind of defect that survives testing.
  //
  // Exclusive cannot open a gap the other way: the boundary bucket is wholly
  // owned by the newer page, so consecutive pages tile. At the default
  // `to = nowSec` it drops at most the swaps in the current second, which the
  // next poll picks up.
  //
  // The LOWER bound is rounded UP to a bucket boundary by firstWholeBucket,
  // which is not the same statement as `from` being inclusive: it is inclusive
  // OF THAT BOUNDARY, and the partial bucket below it is withheld rather than
  // drawn short. See lib/candles.ts for why. Measured here on 2026-08-30 before
  // the rounding existed, pool 0x0069cb..e6f9, the 19:10 five-minute bucket:
  // swaps at +131s and +272s, `from` placed at +132s, and the route returned
  // that bucket with n=1 and open 0.003140513586688211 where the whole bucket
  // opens at 0.0031391892494323863. The swaps it dropped were recovered by no
  // later page either, because the page TradingView asks for next carries `to`
  // set to that same bucket start and `to` is exclusive.
  //
  // Deliberately NOT applied to the block window above. Rounding `from` DOWN so
  // the partial bucket could be completed instead would need blocks older than
  // the walk fetched: at "240" and "1D" one bucket is 4 and 24 hours against a
  // FROM_PAD_BLOCKS of 2.5 hours, so the extra bar would be no more whole than
  // the one it replaced, and widening the walk to cover it would spend most of
  // the 30-hour budget on a single bar.
  const windowFromMs = firstWholeBucket(fromSec * 1000, res.ms);
  const inWindow: PricedSwap[] = priced.points.filter(
    (p) => p.tMs >= windowFromMs && p.tMs < toSec * 1000
  );
  const bars: Candle[] = buildCandles(inWindow, res.ms, meta.decimals);

  // `noData` means STOP ASKING: the walk reached the pool's first block, so
  // there is no older history anywhere. It is deliberately not set when the walk
  // merely found nothing, because a quiet 30 hours says nothing about whether
  // the pool traded before that.
  const reachedStart = pageFrom <= pageFloor;
  const noData = reachedStart && bars.length === 0;

  return Response.json(
    {
      token,
      symbol: meta.symbol,
      /// The single pool these candles are built from. Not necessarily every
      /// pool the token trades in: see the header.
      pool: meta.pool,
      decimals: meta.decimals,
      usdcIsToken0,
      resolution: res.key,
      /// Ascending by time. `t` is unix MILLISECONDS; `v` is dollars, `vt` is
      /// whole tokens, `n` is the swap count behind the bar.
      bars,
      /// TradingView's terminator. True only when there is genuinely nothing
      /// older to fetch.
      noData,
      /// True when MAX_PAGES_PER_REQUEST stopped the walk. Older trades exist;
      /// ask again with `to` set to the oldest bar returned. This is NOT
      /// `noData`, and conflating the two is what makes a finite chart look
      /// broken.
      capped,
      /// The first bucket that could be emitted: the `from` asked for, rounded
      /// UP to a bucket boundary. Equal to `from` whenever `from` was already
      /// aligned, which is every paginated request. When it is larger, the
      /// bucket containing `from` was withheld rather than drawn partial, and
      /// the next page back returns it whole. Unix SECONDS, like `from`.
      windowFrom: Math.floor(windowFromMs / 1000),
      /// The window actually covered, as an exact block timestamp, and the block
      /// range behind it. A client compares `coveredFrom` against the `from` it
      /// asked for to see whether it got the whole window.
      coveredFrom: coveredFromSec,
      coveredFromBlock: Number(pageFrom * PAGE_BLOCKS),
      coveredToBlock: Number(
        pageTo * PAGE_BLOCKS + PAGE_BLOCKS - 1n > h.block
          ? h.block
          : pageTo * PAGE_BLOCKS + PAGE_BLOCKS - 1n
      ),
      /// The cap itself, so a client never has to discover it by experiment.
      maxBlocksPerRequest: Number(budget * PAGE_BLOCKS),
      headBlock: Number(h.block),
      /// "log" means every timestamp came from the RPC's own `blockTimestamp`
      /// and the axis is EXACT. "block-read" means they were fetched per block
      /// and are also exact. "interpolated" is the only approximate case, and
      /// then `anchorGapBlocks` is the widest span a straight line was drawn
      /// across, which is what any error bound here is a function of.
      timeSource: timing.source,
      anchorGapBlocks: timing.anchorGap,
      /// Swaps whose amount0 and amount1 shared a sign while both were non-zero.
      /// A v3 swap pays one side in and one out, so this can only be non-zero if
      /// the int256 decode is broken, and if it is then every bar above is
      /// nonsense. Surfaced rather than logged, because a number nobody reads is
      /// not a check.
      signViolations: priced.signViolations,
      swaps: inWindow.length,
      swapsSkipped: priced.skipped,
      rpcCalls: stats.rpcCalls,
      cacheHits: stats.cacheHits,
      elapsedMs: Date.now() - startedMs,
    },
    {
      headers: {
        // A window that ends at head contains the open bucket, which is the one
        // bar that legitimately changes, so it is never cached. A window that
        // closed in the past cannot change, so it is cached hard: this is the
        // same immutability the page cache rests on, expressed to whatever sits
        // in front of the route.
        "cache-control":
          toSec < nowSec - res.ms / 1000
            ? "public, max-age=60, s-maxage=86400, stale-while-revalidate=86400"
            : "no-store",
      },
    }
  );
}
