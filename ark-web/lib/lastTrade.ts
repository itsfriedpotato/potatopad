/// When each launch was last BOUGHT, for the board's default ordering.
///
/// There is no per-pool "last trade" to read on chain. A Uniswap v3 pool stores
/// its current price and its liquidity and nothing at all about when either last
/// moved, so the only source is the pool's own Swap logs, exactly as in
/// lib/padStats.ts. This module is the second reader of those logs and it is
/// deliberately a SEPARATE, MUCH SHALLOWER walk rather than a widening of that
/// one, for two reasons that pull the same way.
///
/// WHY IT IS NOT padStats' WALK. That walk is a full 24 hours - a fixed twenty
/// `eth_getLogs` pages - because a VOLUME figure has to see every swap in its
/// window or it is a smaller number wearing the confidence of a correct one.
/// This question is the opposite shape: it wants ONE swap per pool, the newest,
/// and everything older than that is waste. Walking newest page first and
/// dropping a pool from the address list the moment it answers means a pad with
/// any activity at all pays a single page. Reusing the 24h walk would have put
/// twenty round trips on the site's main entry point to answer a question that
/// usually needs one.
///
/// WHY THE LOOKBACK IS SHORT AND SAID OUT LOUD. `MAX_PAGES` below caps the walk
/// at three pages, so the worst case - a pad where nothing has traded - is three
/// requests and not twenty. That ceiling is the whole latency budget of this
/// feature, and it buys honesty as well as speed: a token this walk did not find
/// has not "never traded", it has no buy inside the span we actually looked at,
/// and `LOOKBACK_LABEL` is that span so the UI can say it. It is a floor rather
/// than an estimate - see the constant - so the sentence is true rather than
/// nearly true. Widening the window is one number.
///
/// BUYS, NOT TRADES, because that is what was asked for and because the two are
/// cleanly separable here at no cost. A v3 Swap log carries both legs as SIGNED
/// amounts, one in and one out, so a positive USDC leg is dollars entering the
/// pool, which is somebody buying the token. `decodePage` already hands back
/// that signed figure; this only reads its sign. Nothing here counts people -
/// see padStats' header for why the `sender` on an Arc swap is a router rather
/// than a trader - and nothing here needs to: a timestamp is a fact about the
/// pool, not about who moved it.
import type {Address} from "viem";

import {BLOCK_SECONDS, SWAP_TOPIC} from "@/lib/candles";
import type {BoardEntry} from "@/lib/board";
import {decodePage} from "@/lib/padStats";
import {rpcUrl} from "@/lib/rpc";

/// The same 9,000-block grid as lib/padStats.ts and the candles and trades
/// routes: under the 10,000-block `eth_getLogs` cap every Arc endpoint enforces,
/// with room for an off-by-one. The ABSOLUTE grid matters as much as the size,
/// because it is what makes a page cacheable: a head-relative range would change
/// its own key every block and never hit.
const PAGE_BLOCKS = 9_000n;

/// How many pages back this will look before giving up on a pool.
///
/// THREE, and it is the only latency knob here. padStats can afford twenty
/// because /stats is a page someone chose to open; this runs on `/`. Each page
/// is one `eth_getLogs` behind three tries and a 12-second timeout, so twenty of
/// them is not a tail anyone waits through on the site's front door.
const MAX_PAGES = 3;

/// The span this walk can PROMISE to have covered, in blocks.
///
/// One page short of `MAX_PAGES * PAGE_BLOCKS`, and the missing page is not
/// rounding. The grid is absolute, so head sits at an arbitrary offset inside
/// the newest page: if head lands on that page's first block, the newest page
/// contributes one block and the guaranteed coverage is what the two whole pages
/// below it hold. Claiming the full three pages would be true most of the time
/// and false at the moment a page rolls over, and "no buy in the last N hours"
/// has to be true every time it is printed.
const LOOKBACK_BLOCKS = BigInt(MAX_PAGES - 1) * PAGE_BLOCKS;

/// The same span as a phrase, floored to a whole hour for the same reason the
/// blocks are floored to a whole page. 18,000 blocks at the measured 0.506s
/// cadence is 2.53 hours, so this says two.
export const LOOKBACK_LABEL = `${Math.floor(
  (Number(LOOKBACK_BLOCKS) * BLOCK_SECONDS) / 3_600
)}h`;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 12_000;

/// Blocks behind head before a page can never change again. Below this the page
/// is still being written, so it is re-read on a short TTL rather than kept.
const REORG_MARGIN = 32n;
const OPEN_TTL_MS = 10_000;

/// Pages kept, per pool. Each entry is one small record, so this is a few
/// kilobytes at any board size the pad can reach.
const PAGE_CACHE_MAX = 2_000;

const hex = (b: bigint) => "0x" + b.toString(16);

/// The newest buy this walk found in one pool, in one page.
///
/// BLOCK NUMBER IS THE SORT KEY, not the timestamp, and that is deliberate. The
/// block number is a total order that the chain itself defines and every log
/// carries; `blockTimestamp` is an optional field that both known Arc endpoints
/// send and a proxy could drop. Ordering on the thing that is always there and
/// labelling with the thing that is usually there means a missing timestamp
/// costs a nicer sentence and never a wrong order.
export type LastTrade = {
  /// Block of the newest buy seen.
  block: number;
  /// Its own timestamp when the endpoint sent one, else null.
  tsSec: number | null;
};

/// What one pool's Swap logs on one page reduced to, cached under `pool:page`.
/// `null` is a real answer and the common one: this pool traded nothing here.
type PageEntry = {buy: LastTrade | null; sealed: boolean; atMs: number};

const pageCache = new Map<string, PageEntry>();

function cacheGet(key: string): PageEntry | null {
  const e = pageCache.get(key);
  if (!e) return null;
  if (!e.sealed && Date.now() - e.atMs > OPEN_TTL_MS) return null;
  // Reinserted so eviction is least-recently-USED rather than oldest-fetched.
  // The bottom page of the lookback is read on every request too.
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

type RawLog = {
  address: string;
  data: string;
  blockNumber: string;
  blockTimestamp?: string;
};

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < RPC_TRIES; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
        cache: "no-store",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      const text = await res.text();
      // An Arc endpoint under load answers with an HTML error page, and
      // JSON.parse reports that as a syntax error at a character offset, which
      // is the least useful description of an outage available.
      if (!res.ok || text.trimStart().startsWith("<")) {
        throw new Error(`${method}: HTTP ${res.status}`);
      }
      const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
      if (j.error) throw new Error(`${method}: ${j.error.message ?? "rpc error"}`);
      if (j.result === undefined) throw new Error(`${method}: no result`);
      return j.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Arc RPC unavailable");
}

/// The newest TRADE per pool out of one decoded page, in either direction.
///
/// IT USED TO KEEP ONLY BUYS. `usdc6` is the pool's USDC leg as a signed amount,
/// positive when dollars entered the pool, and this dropped everything that was
/// not positive - so a token being actively sold read as "No buy in the last
/// 2h" while its price moved on the same page of logs the walk had already
/// fetched. The board is a recency signal, and a sell is activity.
///
/// The sign now decides nothing, which incidentally removes the sharpest edge in
/// this file: read with the orientation inverted the old filter did not error,
/// it silently kept sells and called them buys, and the board reordered under a
/// label that still looked right. Zero is still dropped, because a swap that
/// moved no dollars is not a trade anyone made.
///
/// Ties on block go to whichever swap `decodePage` listed later, which is log
/// order within the block, which is execution order. Two trades in one block are
/// the same second either way, so this only decides which timestamp is quoted.
export function newestTrades(
  decoded: Map<string, {block: number; tsSec: number | null; usdc6: bigint}[]>
): Map<string, LastTrade> {
  const out = new Map<string, LastTrade>();
  for (const [pool, swaps] of decoded) {
    for (const s of swaps) {
      if (s.usdc6 === 0n) continue;
      const held = out.get(pool);
      if (!held || s.block >= held.block) out.set(pool, {block: s.block, tsSec: s.tsSec});
    }
  }
  return out;
}

/// Order two board rows by how recently each was bought, newest first.
///
/// PURE AND EXPORTED because it is the half of this feature a chain read cannot
/// exercise: the comparator has to put a token nobody has bought LAST rather
/// than first, and a null block sorted naively does exactly the wrong thing -
/// read as a zero it lands at the back by luck, and subtracted against a number
/// it yields NaN and leaves the array in whatever order the engine's sort
/// happened to touch it in.
///
/// A null is "no buy inside the lookback", never "never traded": this walk did
/// not look further back, so it has no opinion about earlier. It sorts last
/// because a board ordered by recency has to end somewhere.
///
/// IT RETURNS 0 FOR TWO NULLS RATHER THAN SETTLING THEM, and that is the one
/// decision here worth stating. On a quiet pad most rows are null, so whatever
/// breaks that tie orders most of the board - and this function has nothing to
/// break it with except the address, which is a hex string and would read as
/// random. So it declines, and the caller chains its own tie-break onto the
/// back; components/BoardControls.tsx uses market cap, which is a fact a reader
/// can act on, and only then the address for stability.
export function byLastTrade(
  a: {lastTradeBlock: number | null},
  b: {lastTradeBlock: number | null}
): number {
  const x = a.lastTradeBlock;
  const y = b.lastTradeBlock;
  if (x === null && y === null) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
}

/// How long ago, as the board says it.
///
/// PURE, and it takes `nowSec` rather than reading the clock so that the string
/// is a function of the render and can be asserted. `nowSec` is the head block's
/// own timestamp, not the server's wall clock: the whole answer comes off the
/// chain, so the comparison should too.
///
/// Nothing here is finer than a minute. The value is a block timestamp and the
/// page it lands on is a snapshot, so "43 seconds ago" would be spuriously
/// precise about a number that is already stale by the time it is read.
export function formatAge(tsSec: number, nowSec: number): string {
  const secs = Math.max(0, nowSec - tsSec);
  if (secs < 60) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/// The board's last-buy reading, or the fact that there is not one.
export type LastTrades = {
  /// Keyed by POOL, lowercased. A pool absent from the map had no buy inside
  /// the lookback; it is not a claim that the token has never traded.
  byPool: Map<string, LastTrade>;
  /// The head block's timestamp, so ages are measured against the chain rather
  /// than against whatever the render server thinks the time is.
  nowSec: number;
  /// The head block itself, which is only ever used to ESTIMATE an age for a
  /// buy whose log arrived without a timestamp. Both known Arc endpoints send
  /// `blockTimestamp`, so this is the path a proxy in front of one would take.
  nowBlock: number;
  /// The span actually promised, for the label. Carried rather than imported at
  /// the call site so the sentence and the walk cannot drift apart.
  lookbackLabel: string;
};

/// Walk backwards from head until every pool has a buy or the lookback runs out.
///
/// Returns null on ANY failure rather than a partial map, and the caller must
/// not quietly fall back to a different order without saying so. A map missing
/// one page is not "approximately the recency order": it silently demotes every
/// token whose only buy was on the page that failed, which looks exactly like a
/// token nobody is trading.
///
/// SEQUENTIAL, not the three-way fan-out padStats uses, and that is the point.
/// Each page narrows the address list to the pools still unanswered, so page two
/// is only fetched for what page one missed and is usually not fetched at all.
/// Running them in parallel would fetch every page every time and lose exactly
/// the saving this shape exists for.
export async function readLastTrades(entries: BoardEntry[]): Promise<LastTrades | null> {
  /// Orientation from the Portal's own launch record, matching lib/padStats.ts
  /// line for line. `tokenIsToken0` false means USDC is token0. Inferring it by
  /// sorting the two addresses agrees today and stops agreeing the day the quote
  /// asset moves, and the failure is silent: the token leg would be read as the
  /// dollar leg and every buy would classify as a sell.
  const orientation = new Map<string, boolean>();
  const address = new Map<string, Address>();
  for (const e of entries) {
    // A launch whose pool came back as the zero address is not a pool. Asking an
    // endpoint for logs at 0x0 gets the whole request refused rather than an
    // empty answer, which would null this reading for every other token too -
    // the same filter lib/padStats.ts applies before its own walk.
    if (/^0x0{40}$/i.test(e.pool)) continue;
    const pool = e.pool.toLowerCase();
    orientation.set(pool, !e.tokenIsToken0);
    address.set(pool, e.pool);
  }

  let head: {block: bigint; tsSec: number};
  try {
    const blk = await rpc<{number: string; timestamp: string}>("eth_getBlockByNumber", [
      "latest",
      false,
    ]);
    head = {block: BigInt(blk.number), tsSec: Number(BigInt(blk.timestamp))};
  } catch {
    return null;
  }

  const byPool = new Map<string, LastTrade>();
  // No pools to ask is not a failure. An empty board is an empty answer, and the
  // head read above is what makes even that carry a real `nowSec`.
  let pending = [...orientation.keys()];

  const topPage = head.block / PAGE_BLOCKS;
  for (let i = 0; i < MAX_PAGES && pending.length > 0; i++) {
    const page = topPage - BigInt(i);
    if (page < 0n) break;
    const lo = page * PAGE_BLOCKS;
    const hiGrid = lo + PAGE_BLOCKS - 1n;
    // The grid's top edge sits in the future on the newest page and Arc refuses
    // the whole request rather than answering with what exists, so the range is
    // clamped to head while `sealed` is decided on the UNCLAMPED edge. Sealing
    // on the clamped one would freeze a half-read page and silently truncate
    // every later walk over the same blocks.
    const hi = hiGrid > head.block ? head.block : hiGrid;

    const missing = pending.filter((p) => !cacheGet(`${p}:${page}`));
    if (missing.length > 0) {
      let logs: RawLog[];
      try {
        logs = await rpc<RawLog[]>("eth_getLogs", [
          {
            fromBlock: hex(lo),
            toBlock: hex(hi),
            // Every pool still unanswered in ONE request, so the cost is set by
            // how far back this has to look and not by how many tokens exist.
            address: missing.map((p) => address.get(p) ?? p),
            topics: [SWAP_TOPIC],
          },
        ]);
      } catch {
        return null;
      }
      const found = newestTrades(decodePage(logs, (pool) => orientation.get(pool)));
      const sealed = hiGrid + REORG_MARGIN <= head.block;
      // EVERY pool asked about gets an entry, including the ones with no logs.
      // Caching only the pools that traded would re-fetch a quiet pool's page on
      // every request, and a quiet pool is the case this walk spends the most on.
      for (const p of missing) {
        cacheSet(`${p}:${page}`, {buy: found.get(p) ?? null, sealed, atMs: Date.now()});
      }
    }

    const stillPending: string[] = [];
    for (const p of pending) {
      const entry = cacheGet(`${p}:${page}`);
      if (entry?.buy) byPool.set(p, entry.buy);
      else stillPending.push(p);
    }
    pending = stillPending;
  }

  return {
    byPool,
    nowSec: head.tsSec,
    nowBlock: Number(head.block),
    lookbackLabel: LOOKBACK_LABEL,
  };
}

/// The sentence the board prints for one token, in all three of its cases.
///
/// PURE, and the reason it is a function rather than a ternary at the call site
/// is the middle case. "No trade in the last 2h" is the only honest thing to say
/// about a pool this walk did not find, and every shorter phrasing available -
/// "no trades", "never traded", a dash - claims something about the pool's whole
/// history that a two-hour lookback has no standing to claim. Written inline it
/// would be one edit away from becoming one of them; written here it is one
/// thing, said once, with the window it is true of carried in from the walk that
/// actually did the looking.
///
/// The third case, "about", is the log that arrived without its own timestamp.
/// The age is then the block distance at Arc's measured mean cadence, which is
/// an estimate and drifts with block time, so it says so. Both known Arc
/// endpoints send `blockTimestamp`, so this is the path a proxy in front of one
/// would take rather than the ordinary one.
export function lastTradeLabel(
  trade: LastTrade | null | undefined,
  at: {nowSec: number; nowBlock: number; lookbackLabel: string}
): string {
  if (!trade) return `No trade in the last ${at.lookbackLabel}`;
  if (trade.tsSec !== null) return `Last trade ${formatAge(trade.tsSec, at.nowSec)}`;
  const estSec = at.nowSec - Math.round((at.nowBlock - trade.block) * BLOCK_SECONDS);
  return `Last trade about ${formatAge(estSec, at.nowSec)}`;
}
