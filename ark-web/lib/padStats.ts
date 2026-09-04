/// The pad-wide figures behind /stats, and the honest limits on each.
///
/// Four of them cost nothing worth naming: the Portal already hands
/// `lib/board.ts` every launch, so the launch count, the graduation count and
/// the market cap are a fold over rows the page has already awaited, and the
/// liquidity is one `balanceOf` per pool. The other three - volume, swaps and
/// how many tokens traded - all come out of ONE walk of the pools' Swap logs,
/// and that walk is the only thing here with a real cost. It is what this file
/// is shaped around.
///
/// WHY THE WALK IS A 24-HOUR WINDOW AND NOT ALL TIME. Arc has no indexer, so
/// the only source for what has traded is the pools' own Swap logs, and
/// eth_getLogs is capped at a 10,000-block range on every endpoint that serves
/// it - measured 2026-09-03, rpc.arc-scan.org and the Infura endpoint both
/// answer `-32614 eth_getLogs is limited to a 10,000 range`. Arc mines about
/// 170,000 blocks a day. So an ALL-TIME sum costs one request per 9,000 blocks
/// of pad history and grows by ~19 requests for every further day the pad
/// exists: eight pages on the day this was written, roughly 130 a week later,
/// unbounded after that. That is an offline job, not something to do while a
/// page loads. The obvious dodge - persist a running total and only ever scan
/// forward - has a failure mode already observed on this chain, where a
/// rate-limited scan pins its own checkpoint and the figure silently freezes
/// while still looking live.
///
/// A 24-hour window costs a FIXED twenty pages however old the pad gets, so it
/// is the window that can still be defended in a year. It is labelled for
/// exactly what it is: it is NOT quietly presented as a lifetime figure, and
/// when the walk fails the three figures it feeds go null TOGETHER rather than
/// to zero, because "we could not read it" and "nothing traded" are different
/// claims and must not render the same.
///
/// The cost does not grow with the number of TOKENS either. A page is fetched
/// with `address: [every pool that missed the cache]` and bucketed by
/// `log.address` on the way back, so sixty launches cost the same twenty
/// requests as one.
///
/// WHAT IS DELIBERATELY ABSENT: A TRADER COUNT. Nothing here counts people, and
/// the page says so in its own words. A Uniswap Swap log names `sender` and
/// `recipient`, and on Arc neither is a person: measured over this window on
/// 2026-09-03, 436 swaps carried exactly FOUR distinct senders, and three of
/// them were the Portal, SwapRouter02 and the UniversalRouter. Routers sit
/// between the trader and the pool - they also skim about 1% on top of the pool
/// fee here, so they are genuinely in the path - and the pool only ever sees its
/// immediate caller. The real payer is the transaction's `from`, which is one
/// eth_getTransactionByHash per swap; those 436 swaps were 436 distinct
/// transactions, and JSON-RPC batching is refused by the configured endpoint
/// (`-32600 batch disabled for this project`), so it is 436 sequential calls for
/// one token over one day and grows with every launch. `swapCount` below is the
/// figure that CAN be defended: it counts events, which is exactly what it says,
/// and it is never to be relabelled as traders.
import {cache} from "react";
import {parseAbi, type Address} from "viem";

import {BLOCK_SECONDS, SWAP_TOPIC, decodeSwap} from "@/lib/candles";
import {formatCompactUsd} from "@/lib/arc";
import {fullyDilutedUsdc6, readBoard, type BoardEntry} from "@/lib/board";
import {rpcUrl} from "@/lib/rpc";
import {publicClient, USDC} from "@/lib/swap";

/// The three figures the log walk produces, together or not at all.
///
/// ONE OBJECT RATHER THAN THREE FIELDS, and that is the point of the type. They
/// come from a single pass over the same swaps, so a page failure costs all
/// three equally: a swap count short by one page of twenty is the same
/// wrong-but-plausible number this file already refuses for volume, and holding
/// them separately is how one of them would end up surviving alone.
export type WindowTotals = {
  /// Both sides of every swap, summed on the USDC leg, as a magnitude.
  volumeUsdc6: bigint;
  /// Swap EVENTS. Not traders, not transactions, not people. See the header.
  swapCount: number;
  /// Launches with at least one swap in the window.
  tokensTraded: number;
};

export type PadStats = {
  tokensLaunched: number;
  /// Launches carrying the Portal's latched bond flag. A COUNT, not a rate: at
  /// one launch that has graduated this reads 1 of 1, and the page must not let
  /// that be read as a 100% graduation rate.
  graduated: number;
  /// Fully diluted, summed with `fullyDilutedUsdc6` so this total and the figure
  /// on each board card cannot disagree about what a market cap means. Note that
  /// `readBoard` does not gate on pool depth the way the arc-tokens indexer
  /// does, so one token priced off a dust pool would dominate this sum. Moot at
  /// one launch, and worth knowing before there are sixty.
  marketCapUsdc6: bigint;
  /// USDC sitting in the launch pools, or null when the read failed. See
  /// `readLiquidity` for what this does and does not claim.
  liquidityUsdc6: bigint | null;
  /// Null when the walk could not be completed. Never a partial.
  window: WindowTotals | null;
  /// Hours the window covers, so a label states the window rather than
  /// hardcoding a number that could drift away from the constant below.
  windowHours: number;
};

/// Deliberately the same 9,000-block grid as app/api/candles/route.ts and
/// app/api/trades/route.ts: under the 10,000 cap with room for an off-by-one,
/// and a page here has the same boundaries as a page there.
const PAGE_BLOCKS = 9_000n;

/// The window. 24 hours at Arc's measured 0.506s per block is 170,752 blocks.
const WINDOW_HOURS = 24;
const WINDOW_BLOCKS = BigInt(Math.ceil((WINDOW_HOURS * 3_600) / BLOCK_SECONDS));

/// Ceiling on the pages one walk will read.
///
/// DERIVED, not picked, because it is now load-bearing for three figures rather
/// than one. The grid is absolute, so both the floor's page and head's page are
/// partial and the span is ceil(WINDOW_BLOCKS / PAGE_BLOCKS) + 1 pages: 20 at
/// the constants above, which is what a measured walk actually read. The slack
/// below means an edit to WINDOW_HOURS moves the ceiling with it instead of
/// silently truncating the window, and the guard in `readWindow` is then a
/// belt-and-braces assertion rather than a limit anything reaches.
const MAX_PAGES = Number(WINDOW_BLOCKS / PAGE_BLOCKS) + 4;

/// Three parallel eth_getLogs, the same number and the same reason as the
/// candles route: rpc.arc-scan.org returns most of a fan-out bad at concurrency
/// eight, and the tenths of a second above three are not tenths anyone waits on.
const PAGE_CONCURRENCY = 3;

/// Blocks behind head before a page is immutable and cacheable forever. The page
/// containing head is still being written, so it is re-read on a short TTL.
const REORG_MARGIN = 32n;
const OPEN_TTL_MS = 10_000;

/// Pages kept. Each holds a handful of {block, ts, usdc} triples, so twenty
/// pages per pool per day of coverage is small in memory either way.
const PAGE_CACHE_MAX = 2_000;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 12_000;

const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const hex = (b: bigint) => "0x" + b.toString(16);

type RawLog = {
  address: string;
  data: string;
  blockNumber: string;
  blockTimestamp?: string;
};

/// One swap reduced to the only four things the totals need. Decoding at fetch
/// time rather than at fold time is what keeps a cached page small: the raw log
/// is some 600 bytes of hex, this is three numbers and an address.
export type WindowSwap = {pool: string; block: number; tsSec: number | null; usdc6: bigint};

type PageEntry = {swaps: WindowSwap[]; sealed: boolean; atMs: number};

const pageCache = new Map<string, PageEntry>();

function cacheGet(key: string): PageEntry | null {
  const e = pageCache.get(key);
  if (!e) return null;
  if (!e.sealed && Date.now() - e.atMs > OPEN_TTL_MS) return null;
  // Reinsert so eviction is least-recently-used. The oldest page in the window
  // is read on every request too, so fetch order is the wrong thing to evict on.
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

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < RPC_TRIES; attempt++) {
    try {
      // `rpcUrl()` is the keyed server endpoint here. This module is imported
      // only by a server component, so the browser branch of it never applies.
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
        cache: "no-store",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      const text = await res.text();
      // An Arc endpoint under load answers with an HTML error page, and
      // JSON.parse on that reports the outage as a syntax error at a character
      // offset, which is the least useful description of it available.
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

/// Decode one page of raw logs into swaps, tagged with the pool that emitted
/// each one.
///
/// PURE, and split out from the fetch for one reason: this is where a volume
/// figure goes silently wrong, so it has to be testable without a network.
///
/// `usdcIsToken0` decides which of the two signed words is the dollar side.
/// Reading the wrong one does not error, it sums token units as though they were
/// dollars. `decodeSwap` reads both as int256 because they ARE signed - one side
/// in, one side out - and an unsigned read turns the negative side into a number
/// around 1.16e77 that would dominate any total it landed in.
///
/// A log from an address the caller did not ask about is DROPPED rather than
/// counted at some default orientation. topic0 is unauthenticated: any contract
/// on Arc can emit the Swap topic carrying any payload, so the address filter on
/// the request is the only thing making these pad figures and not chain figures,
/// and this is that filter restated over the answer.
///
/// Two same-signed non-zero amounts cannot happen on a real v3 swap and can only
/// mean the decode is wrong, in which case the row is nonsense rather than
/// small. Dropped, matching app/api/trades/route.ts.
export function decodePage(
  logs: RawLog[],
  usdcIsToken0: (pool: string) => boolean | undefined
): Map<string, WindowSwap[]> {
  const out = new Map<string, WindowSwap[]>();
  for (const lg of logs) {
    const pool = (lg.address ?? "").toLowerCase();
    const side = usdcIsToken0(pool);
    if (side === undefined) continue;
    const d = decodeSwap(lg.data ?? "");
    if (!d) continue;
    if ((d.amount0 > 0n && d.amount1 > 0n) || (d.amount0 < 0n && d.amount1 < 0n)) continue;
    const usdc6 = side ? d.amount0 : d.amount1;
    // A swap with no dollar side contributes nothing to a sum, and counting it
    // as an event would count a pool's own internal move as a trade.
    if (usdc6 === 0n) continue;
    const swap: WindowSwap = {
      pool,
      block: Number(BigInt(lg.blockNumber)),
      tsSec: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
      usdc6,
    };
    const list = out.get(pool);
    if (list) list.push(swap);
    else out.set(pool, [swap]);
  }
  return out;
}

/// The three window figures, from ONE pass over the swaps.
///
/// Also pure, also so it can be asserted without a network. Volume counts both
/// sides of the book and each swap once, which is what every venue means by the
/// word: a sell moves as many dollars as the buy that matches it. `swapCount` is
/// events, and is never to be relabelled as traders - see the file header for
/// the measurement behind that.
///
/// The window edge is the log's OWN timestamp when the endpoint sends one, which
/// both known Arc endpoints do, so "24 hours" is exact rather than a
/// block-cadence estimate. `floorBlock` is the fallback for an endpoint or proxy
/// that omits `blockTimestamp`, and it IS an estimate: it is where 24 hours ago
/// lands at the measured mean cadence, not where it actually is.
export function foldWindow(
  swaps: WindowSwap[],
  cutoffSec: number,
  floorBlock: bigint
): WindowTotals {
  let volumeUsdc6 = 0n;
  let swapCount = 0;
  const pools = new Set<string>();
  for (const s of swaps) {
    const inWindow = s.tsSec !== null ? s.tsSec >= cutoffSec : BigInt(s.block) >= floorBlock;
    if (!inWindow) continue;
    volumeUsdc6 += s.usdc6 < 0n ? -s.usdc6 : s.usdc6;
    swapCount++;
    pools.add(s.pool);
  }
  return {volumeUsdc6, swapCount, tokensTraded: pools.size};
}

/// USDC held by the launch pools.
///
/// This is "liquidity" in the only sense readable without an indexer: dollars a
/// seller could actually be paid out of. It is NOT "liquidity locked". A pool's
/// balance is every position in it, including any a third party added and any
/// fees not yet collected, while the Portal's locker holds only the launch
/// position - so calling the balance locked would claim something about money
/// that is free to leave.
///
/// A ZERO HERE IS A REAL ANSWER. An Argus launch opens its position single-sided:
/// the pool starts holding the whole token supply and no dollars at all, and
/// fills with USDC only as people buy. A brand new pad reading $0 is the truth
/// about it rather than a failed read, which is why this returns null only when
/// the read itself failed.
async function readLiquidity(pools: Address[]): Promise<bigint | null> {
  if (pools.length === 0) return 0n;
  const pc = publicClient();
  try {
    const balances = await Promise.all(
      pools.map((pool) =>
        pc.readContract({address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [pool]})
      )
    );
    return balances.reduce((a, b) => a + b, 0n);
  } catch {
    return null;
  }
}

/// Walk every launch pool's Swap logs over the last WINDOW_HOURS.
///
/// Returns null on ANY page failure rather than partial totals. Figures missing
/// one page of twenty are not "approximately right", they are smaller numbers
/// rendered with exactly the confidence of correct ones, and nothing on screen
/// could tell a reader which of the two they are looking at.
async function readWindow(entries: BoardEntry[]): Promise<WindowTotals | null> {
  /// Orientation comes from the Portal's own launch record rather than from
  /// sorting the addresses ourselves. Both answers agree today - USDC's 0x3600
  /// view sorts below ARGUS, and the launch says tokenIsToken0 false - but one
  /// is the pad's stored fact about the pool and the other is our inference
  /// about it, and only the first stays right if the quote asset ever moves.
  const orientation = new Map<string, boolean>();
  const address = new Map<string, Address>();
  for (const e of entries) {
    const pool = e.pool.toLowerCase();
    orientation.set(pool, !e.tokenIsToken0);
    address.set(pool, e.pool);
  }
  const wanted = [...orientation.keys()];
  if (wanted.length === 0) return {volumeUsdc6: 0n, swapCount: 0, tokensTraded: 0};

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

  const floorBlock = head.block > WINDOW_BLOCKS ? head.block - WINDOW_BLOCKS : 0n;
  const cutoffSec = head.tsSec - WINDOW_HOURS * 3_600;

  // The window's pages, on the absolute grid rather than relative to head, so
  // the span is one more than the window divides into.
  const topPage = head.block / PAGE_BLOCKS;
  const lowPage = floorBlock / PAGE_BLOCKS;
  // Past the ceiling this GIVES UP rather than reading a shorter window, and
  // that is the whole point of the branch. Raising the floor instead would walk
  // less than a day while `foldWindow` still filtered on the full cutoff, so
  // every figure would be real, smaller than the truth, and under a label saying
  // "24h" - the one wrong-but-plausible answer this file refuses everywhere
  // else. MAX_PAGES is derived from the window, so this cannot fire at the
  // constants above; it is here so that a bug in that derivation fails loudly.
  if (topPage - lowPage + 1n > BigInt(MAX_PAGES)) return null;

  const pages: bigint[] = [];
  for (let p = topPage; p >= lowPage; p--) pages.push(p);

  const collected: WindowSwap[] = [];
  let failed = false;
  let next = 0;

  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= pages.length || failed) return;
      const page = pages[i];
      const lo = page * PAGE_BLOCKS;
      const hiGrid = lo + PAGE_BLOCKS - 1n;
      // The grid's top edge sits in the future for the newest page, and Arc
      // refuses the whole request rather than returning what exists, so the
      // range is clamped to head while `sealed` is decided on the UNCLAMPED
      // edge. Sealing on the clamped one would freeze a half-read page forever
      // and silently truncate every later walk over the same blocks.
      const hi = hiGrid > head.block ? head.block : hiGrid;

      const missing = wanted.filter((p) => !cacheGet(`${p}:${page}`));
      if (missing.length > 0) {
        let logs: RawLog[];
        try {
          logs = await rpc<RawLog[]>("eth_getLogs", [
            {
              fromBlock: hex(lo),
              toBlock: hex(hi),
              // Every missing pool in ONE request. This is what keeps the cost
              // proportional to the window rather than to the launch count.
              address: missing.map((p) => address.get(p) ?? p),
              topics: [SWAP_TOPIC],
            },
          ]);
        } catch {
          failed = true;
          return;
        }
        const decoded = decodePage(logs, (pool) => orientation.get(pool));
        const sealed = hiGrid + REORG_MARGIN <= head.block;
        // Every pool asked for gets an entry, INCLUDING the ones with no logs.
        // Caching only the pools that traded would re-fetch a quiet pool's page
        // on every request, and most pools are quiet most of the time.
        for (const p of missing) {
          cacheSet(`${p}:${page}`, {swaps: decoded.get(p) ?? [], sealed, atMs: Date.now()});
        }
      }

      for (const p of wanted) {
        const entry = cacheGet(`${p}:${page}`);
        if (entry) collected.push(...entry.swaps);
      }
    }
  }

  await Promise.all(
    Array.from({length: Math.min(PAGE_CONCURRENCY, pages.length)}, () => worker())
  );
  if (failed) return null;

  return foldWindow(collected, cutoffSec, floorBlock);
}

/// Everything /stats renders, or null when the board itself is unreadable.
///
/// React-cached, so a page that also reads the board pays for the Portal once.
export const readPadStats = cache(async (): Promise<PadStats | null> => {
  const board = await readBoard();
  if (board === null) return null;

  // A PARTIAL BOARD IS NOT A PARTIAL STATISTIC. The board may render a short
  // list because a list can say it is short; every figure on this page is a
  // TOTAL, and a total that quietly omits one Portal is a smaller number wearing
  // the confidence of a correct one - the single thing this file refuses
  // everywhere else. It is not enough to null the three figures folded from the
  // launch rows either: liquidity is summed over the pools that came back, and
  // the whole log walk is addressed to those same pools, so a missing Portal
  // shortens all seven. So the page declines as a whole, and it says which of
  // the two failures it was.
  if (board.unreadable.length > 0) return null;
  const rows = board.entries;

  // A launch whose pool came back as the zero address is not a pool, and asking
  // an endpoint for logs at 0x0 gets the whole page refused rather than an empty
  // answer, which would take every window figure down with it.
  const live = rows.filter((e) => !/^0x0{40}$/i.test(e.pool));

  const [liquidityUsdc6, window] = await Promise.all([
    readLiquidity(live.map((e) => e.pool)),
    readWindow(live),
  ]);

  return {
    tokensLaunched: rows.length,
    graduated: rows.filter((e) => e.graduated).length,
    marketCapUsdc6: rows.reduce((a, e) => a + fullyDilutedUsdc6(e), 0n),
    liquidityUsdc6,
    window,
    windowHours: WINDOW_HOURS,
  };
});

/* -------------------------------------------------------------------------- */
/* How each figure is stated                                                   */
/* -------------------------------------------------------------------------- */

/// One figure. `known` is the rendered text and is null when it could not be
/// read; `empty` is a separate question about the VALUE, because a figure that
/// is zero and a figure that is unknown both count as nothing to report, but
/// only one of the two may be printed as a number.
///
/// `hint` is not decoration. It is the line that keeps a page of figures from
/// being read as more than it is: a strip could imply its provenance from being
/// four numbers in a row, and a page cannot, so each figure states what it
/// actually counted.
export type Figure = {label: string; known: string | null; hint: string; empty: boolean};

/// Lives here rather than in the page for the same reason `decodePage` does: the
/// two rules that matter - a dash for unknown, and nothing rather than a grid of
/// zeros - are invisible to a typecheck and to a 200, so they have to be
/// assertable without a renderer.
export function padFigures(stats: PadStats): Figure[] {
  const usd = (v: bigint | null) => (v === null ? null : formatCompactUsd(v));
  const count = (v: number | null) => (v === null ? null : v.toLocaleString("en-US"));
  const w = stats.window;

  return [
    {
      // "Liquidity", not "liquidity locked". This is the pools' USDC balance,
      // which includes any position a third party added and any fees not yet
      // collected, while the Portal's locker holds only the launch position.
      label: "Liquidity",
      known: usd(stats.liquidityUsdc6),
      hint: "USDC the launch pools hold. Not the same as locked.",
      empty: !stats.liquidityUsdc6,
    },
    {
      label: "Coins launched",
      known: count(stats.tokensLaunched),
      hint: "Read off the Portal, not a list.",
      empty: stats.tokensLaunched === 0,
    },
    {
      // A COUNT. The hint says so, because "1 of 1" is a graduation RATE of 100%
      // to anyone who reads it as a ratio, and this figure is not that claim.
      label: "Graduated",
      known: count(stats.graduated),
      hint: `Of ${stats.tokensLaunched.toLocaleString("en-US")} launched, carrying the Portal's bond flag.`,
      empty: stats.graduated === 0,
    },
    {
      label: "Market cap",
      known: usd(stats.marketCapUsdc6),
      hint: "Every launch, priced at full supply.",
      empty: !stats.marketCapUsdc6,
    },
    {
      // The window is in the LABEL rather than in a footnote, because a bare
      // "Volume" beside four current figures reads as all-time. It cannot be
      // all-time: that sum costs one request per 9,000 blocks of pad history and
      // grows every day the pad exists, so it is an offline job.
      label: `Volume, ${stats.windowHours}h`,
      known: usd(w ? w.volumeUsdc6 : null),
      hint: "Both sides of every swap, on the USDC leg.",
      empty: !w?.volumeUsdc6,
    },
    {
      // SWAPS. Never traders. The hint points at the note that explains why the
      // two are not the same thing on this chain.
      label: `Swaps, ${stats.windowHours}h`,
      known: count(w ? w.swapCount : null),
      hint: "Swap events, not people. See below.",
      empty: !w?.swapCount,
    },
    {
      label: `Coins traded, ${stats.windowHours}h`,
      known: count(w ? w.tokensTraded : null),
      hint: "Launches with at least one swap.",
      empty: !w?.tokensTraded,
    },
  ];
}

/// Every figure zero or unknown means the pad is warm but has nothing in it yet,
/// which is the same non-event as having no figures at all. The page shows a
/// sentence instead of a grid of zeros.
export const nothingToReport = (figures: Figure[]) => figures.every((f) => f.empty);
