/// The pad-wide figures behind /stats, and the honest limits on each.
///
/// Three of them cost nothing worth naming: the Portal already hands
/// `lib/board.ts` every launch, so the launch count, the graduation count and
/// the market cap are a fold over rows the page has already awaited. Two more -
/// the liquidity and the burned total - are a `balanceOf` each, per pool and
/// per token, but they travel together through Multicall3 as ONE `eth_call`,
/// which is why adding the burn figure cost this page no round trip at all. The
/// other two - volume and swaps - both come out of ONE walk of the pools' Swap
/// logs, and that walk is the only thing here with a real cost. It is what this
/// file is shaped around.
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
/// when the walk fails the two figures it feeds go null TOGETHER rather than to
/// zero, because "we could not read it" and "nothing traded" are different
/// claims and must not render the same.
///
/// A LIFETIME FIGURE WAS TRIED AND REJECTED, on 2026-09-04, and the finding is
/// worth more than the attempt. A Uniswap v3 pool already accumulates lifetime
/// fees in `feeGrowthGlobal0X128`, fees are a fixed 1% of volume here, and
/// `feeGrowthGlobal * liquidity / 2^128 / 0.01` is therefore an all-time volume
/// in two eth_calls that never grows with the pad's age. Measured against the
/// log walk over the same 24 hours it agreed to eight significant figures:
/// $16,103.0818 from the accumulator, $16,103.0805 from the logs. It is exact,
/// and it is still unusable here, for two independent reasons.
///
/// One: it can only ever see the BUY leg. A v3 pool takes its fee from the
/// INPUT token, so `feeGrowthGlobal0` accrues only on swaps paying USDC in.
/// Over that same window the pool saw $16,103 bought and $14,059 sold, and the
/// $30,162 below is both. The accumulator cannot price the sell leg in dollars
/// at all: those fees arrive in the token, at prices that have since moved.
///
/// Two, and fatally: the formula divides by a liquidity that must have been
/// CONSTANT for the whole life of the pool, and it is not. The Portal's own
/// position is locked and immutable, but ANYONE may mint into a public Uniswap
/// pool, and two wallets that are not the Portal already have - measured on the
/// ARGUS pool at 33 hours old, which had seen three mints and one real burn,
/// with a second position opened and closed entirely within 849 blocks. Reading today's `liquidity()` against the locked
/// position's would have caught the position that is still open, and would have
/// passed cleanly at any block after the other one closed, while the
/// accumulator stayed permanently contaminated by it. Current state cannot see
/// a position that has been and gone. `liquidity()` is also only the IN-RANGE
/// liquidity, so it moves when a swap crosses a tick with no event at all.
/// Applied naively today the method overstates the buy leg by 2.15%, and
/// nothing about that error is bounded.
///
/// `slot0().feeProtocol` was checked and is 0, so protocol fees are not the
/// blocker; they would only add a third reason. All-time stays off this page
/// until something on-chain accumulates volume itself.
///
/// The cost does not grow with the number of TOKENS either. A page is fetched
/// with `address: [every pool that missed the cache]` and bucketed by
/// `log.address` on the way back, so sixty launches cost the same twenty
/// requests as one.
///
/// WHAT IS DELIBERATELY ABSENT: A TRADER COUNT. Nothing here counts people, and
/// the Swaps hint says so on the figure itself - the page used to carry this
/// paragraph in prose underneath and no longer does, so the hint is the only
/// place a reader meets it. A Uniswap Swap log names `sender` and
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
import {ARGUS_TOKEN, DEAD, formatCompactUsd} from "@/lib/arc";
import {fullyDilutedUsdc6, pricedUsdc6, readBoard, type BoardEntry} from "@/lib/board";
import {rpcUrl} from "@/lib/rpc";
import {publicClient, USDC} from "@/lib/swap";

/// The two figures the log walk produces, together or not at all.
///
/// ONE OBJECT RATHER THAN TWO SEPARATE RETURNS, which is the point of the type
/// and survived this type losing a third field. They
/// come from a single pass over the same swaps, so a page failure costs both
/// equally: a swap count short by one page of twenty is the same
/// wrong-but-plausible number this file already refuses for volume, and holding
/// them separately is how one of them would end up surviving alone.
export type WindowTotals = {
  /// Both sides of every swap, summed on the USDC leg, as a magnitude.
  volumeUsdc6: bigint;
  /// Swap EVENTS. Not traders, not transactions, not people. See the header.
  swapCount: number;
};

/// One launch's burn, for the Burned section on /stats.
export type BurnedRow = {
  address: string;
  symbol: string;
  /// Raw base units at the token's own decimals.
  raw: bigint;
  decimals: number;
  /// The token's own logo(), already resolved by the board read. It was being
  /// dropped here and the section drew a monogram for a token that has art.
  logo: string | null;
  valueUsdc6: bigint;
  /// Share of THIS token's own supply, as a string with one decimal, or null
  /// when the supply is unreadable. Per token rather than pad-wide, because a
  /// share of supply is only meaningful against one token's own supply.
  supplySharePct: string | null;
};

/// One completed UTC day of trading across every launch pool.
export type DailyBucket = {
  /// Midnight UTC that opens the day, in seconds. The label is derived from
  /// this at render rather than stored, so the page can format it in whatever
  /// the reader's locale wants without this file having an opinion.
  dayStartSec: number;
  volumeUsdc6: bigint;
  swapCount: number;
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
  /// `readBalances` for what this does and does not claim.
  liquidityUsdc6: bigint | null;
  /// What the tokens at the burn address are worth, summed across launches at
  /// each launch's own pool price, or null when the read failed.
  ///
  /// A DOLLAR TOTAL BECAUSE TOKEN COUNTS DO NOT ADD UP. Every figure on this
  /// page is a total across launches, and "6.2M ARGUS plus 3M of something
  /// else" is not 9.2M of anything - it is two units added together, which
  /// would look entirely reasonable sitting in a grid of numbers and would mean
  /// nothing at all. Dollars are the one unit the launches share, and this is
  /// the same unit, and the same pricing convention through `pricedUsdc6`, that
  /// the market cap above is already summed in.
  ///
  /// It inherits the market cap's own weakness, noted above: `readBoard` does
  /// not gate on pool depth, so one launch priced off a dust pool would
  /// dominate this sum as well. The percentage is largely immune, because that
  /// same price stands on both sides of the division and cancels.
  ///
  /// STILL INSIDE THE MARKET CAP. These tokens were sent to an address, not
  /// destroyed - see `DEAD` - so `totalSupply` never moved and the market cap
  /// beside this figure counts every one of them. It is not subtractable from
  /// it, and the page has to say so somewhere a reader will actually look
  /// rather than only here.
  burnedValueUsdc6: bigint | null;
  /// ARGUS's own burn, and only that. Empty when unreadable or when nothing has
  /// been burned.
  ///
  /// NOT THE SAME SCOPE as `burnedValueUsdc6` above, which is still the sum
  /// across every launch. Nothing renders that total today - the pad-wide
  /// Burned card was removed - and the two must not be added to or compared
  /// with each other by anything that does. See `readBalances` for why the
  /// section is scoped to one token.
  burnedByToken: BurnedRow[];
  /// Null when the walk could not be completed. Never a partial.
  window: WindowTotals | null;
  /// Completed UTC days, oldest first. Folded from the SAME swaps as the two
  /// windows below, so nothing here can disagree with them about a trade.
  /// Empty when the walk failed.
  daily: DailyBucket[];
  /// The same figures since PAD_GENESIS_BLOCK. Folded from the SAME swaps as
  /// `window` above, so the two can never disagree about a trade they both saw,
  /// and both go null together for the same reason.
  allTime: WindowTotals | null;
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

/// The block the pad began at, and the floor for every ALL-TIME figure.
///
/// MEASURED, not assumed: a binary search on `eth_getCode` for the first
/// Argus token, 0xeCe5...cb3c, puts its deployment at exactly this block. No
/// launch pool can predate the first launch, so nothing this page counts exists
/// below it.
///
/// A CONSTANT RATHER THAN A LOOKUP because the alternatives are worse. Deriving
/// it per render is ~25 `eth_getCode` calls per pool to re-learn a number that
/// cannot change, and walking back "until the logs stop" cannot tell a pool that
/// has not been created yet from one that simply had a quiet week.
///
/// THE COST GROWS WITH THE PAD'S AGE, and that is the honest limit on these two
/// figures. Arc mines ~170,000 blocks a day, so the all-time span lengthens by
/// about 19 pages a day: 61 pages at the time of writing, ~570 after a month.
/// The page cache carries most of it - a page below the reorg margin is SEALED
/// and never re-fetched - so the growth is paid once per process rather than per
/// render, and ALLTIME_MAX_PAGES below is the point at which this page stops
/// claiming an all-time figure instead of quietly walking a shorter one.
const PAD_GENESIS_BLOCK = 18_819_901n;

/// Roughly 100 days of Arc at the measured cadence. Past this the all-time
/// figures go null and say so, which is the same refusal the 24h window makes
/// when its own ceiling is hit - a shorter walk under an "all-time" label is
/// exactly the wrong-but-plausible number this file exists to avoid.
const ALLTIME_MAX_PAGES = 2_000;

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
/// What share of one token's own supply sits at the burn address.
///
/// COMPUTED IN DOLLARS, and it is the same ratio. A BoardEntry carries no raw
/// total supply, but its market cap IS price x full supply and the burned value
/// beside it is price x burned amount, priced through the identical conversion
/// (`pricedUsdc6`). The price cancels, so burned-value over market-cap is the
/// share of supply exactly, with no second read and no chance of the two sides
/// being priced under different conventions.
///
/// The denominator INCLUDES the burn, deliberately. These tokens went to an
/// address rather than through burn(), so totalSupply never moved and the market
/// cap still counts them - this is "of supply parked at 0xdEaD", never "of
/// supply destroyed", and nothing rendering it may imply the second.
export function supplySharePct(e: BoardEntry, valueUsdc6: bigint): string | null {
  const cap = fullyDilutedUsdc6(e);
  if (cap === 0n || valueUsdc6 === 0n) return null;
  return (Number((valueUsdc6 * 10_000n) / cap) / 100).toFixed(1);
}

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

/// The two window figures, from ONE pass over the swaps.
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
  for (const s of swaps) {
    const inWindow = s.tsSec !== null ? s.tsSec >= cutoffSec : BigInt(s.block) >= floorBlock;
    if (!inWindow) continue;
    volumeUsdc6 += s.usdc6 < 0n ? -s.usdc6 : s.usdc6;
    swapCount++;
  }
  return {volumeUsdc6, swapCount};
}

/// The same swaps, bucketed into UTC days.
///
/// COMPLETED DAYS ONLY, and that is the decision worth arguing. Today's bucket
/// is a few hours old whenever you load the page, so drawn beside yesterday it
/// is a short bar that looks like a collapse in trading rather than a day that
/// has not finished. Every version of this chart that includes it has to
/// explain it in a caption; dropping it needs no caption and cannot mislead.
/// The rolling-24h figures above already cover "what is happening now", and
/// they are a different measure on purpose - a rolling window and a calendar
/// day are not the same number and the page says which is which.
///
/// A DAY WITH NO TRADES IS A ZERO BAR, NOT A MISSING ONE. Bucketing only the
/// days that have swaps would silently close the gaps and draw a continuous
/// rise across a week the pad was quiet. So the range is filled from the first
/// day seen to the last completed one.
///
/// Pure, and folded from the same array as `foldWindow`, so a swap counted in
/// the 24h window is the same swap counted in its day.
///
/// Swaps with no timestamp are DROPPED rather than estimated into a day. Both
/// known Arc endpoints send `blockTimestamp`, so this is the path a proxy that
/// strips it would take, and a swap placed in the wrong bucket by a block-time
/// estimate is worse than one left out of a chart that is about shape.
export function foldDaily(swaps: WindowSwap[], nowSec: number, maxDays = 14): DailyBucket[] {
  const DAY = 86_400;
  const todayStart = Math.floor(nowSec / DAY) * DAY;

  const byDay = new Map<number, {volumeUsdc6: bigint; swapCount: number}>();
  let earliest: number | null = null;
  for (const s of swaps) {
    if (s.tsSec === null) continue;
    const day = Math.floor(s.tsSec / DAY) * DAY;
    // Today has not finished, so it is not a day this chart can draw.
    if (day >= todayStart) continue;
    if (earliest === null || day < earliest) earliest = day;
    const held = byDay.get(day) ?? {volumeUsdc6: 0n, swapCount: 0};
    held.volumeUsdc6 += s.usdc6 < 0n ? -s.usdc6 : s.usdc6;
    held.swapCount += 1;
    byDay.set(day, held);
  }
  if (earliest === null) return [];

  const lastComplete = todayStart - DAY;
  const from = Math.max(earliest, lastComplete - (maxDays - 1) * DAY);
  const out: DailyBucket[] = [];
  for (let d = from; d <= lastComplete; d += DAY) {
    const held = byDay.get(d) ?? {volumeUsdc6: 0n, swapCount: 0};
    out.push({dayStartSec: d, volumeUsdc6: held.volumeUsdc6, swapCount: held.swapCount});
  }
  return out;
}

/// USDC held by the launch pools, and what sits at the burn address, out of ONE
/// request.
///
/// TWO FIGURES IN ONE CALL, which is why the burn figure is not a new cost.
/// Both are `balanceOf`: liquidity asks USDC for each pool's balance, the burn
/// asks each token for `DEAD`'s. Sent as separate `readContract`s - which is
/// what liquidity used to be - that is one `eth_call` per pool plus one per
/// token. Through Multicall3 it is one `eth_call` carrying all of them, so at
/// today's single launch this page makes exactly as many reads as it did before
/// the burn figure existed, and at sixty launches it makes far fewer. viem
/// starts a new batch past 1,024 bytes of calldata, about 28 of these, so the
/// request count grows once per 28 balances rather than once per balance.
///
/// THE TWO ANSWERS FAIL SEPARATELY, which is what `allowFailure` is for here.
/// They share a request, not a claim: a token that will not answer `balanceOf`
/// says nothing about what its pool holds, and nulling a figure this read did
/// not touch would be inventing a failure. What they do share is the rule that
/// EITHER is null if ANY of its own entries failed - a sum quietly missing one
/// launch is the smaller-number-wearing-the-confidence-of-a-complete-one that
/// this whole file refuses.
///
/// "Liquidity" is meant in the only sense readable without an indexer: dollars
/// a seller could actually be paid out of. It is NOT "liquidity locked". A
/// pool's balance is every position in it, including any a third party added
/// and any fees not yet collected, while the Portal's locker holds only the
/// launch position - so calling the balance locked would claim something about
/// money that is free to leave.
///
/// A ZERO IS A REAL ANSWER on both sides. An Argus launch opens its position
/// single-sided: the pool starts holding the whole token supply and no dollars
/// at all, and fills with USDC only as people buy, while a token nobody has
/// traded has had no tax to burn. A brand new pad reading $0 twice is the truth
/// about it rather than a failed read, which is why each side goes null only
/// when the read itself failed.
///
/// `pools` and `tokens` ARE DIFFERENT LISTS, deliberately. Liquidity is summed
/// over the launches that have a pool to hold anything; the burn total is
/// summed over every row, because it is stated against the market cap and the
/// market cap is summed over every row too. A ratio whose halves came from two
/// different sets of launches would be a mixed claim that no label could state
/// honestly.
async function readBalances(
  pools: Address[],
  tokens: BoardEntry[]
): Promise<{liquidityUsdc6: bigint | null; burnedValueUsdc6: bigint | null; burnedByToken: BurnedRow[]}> {
  if (pools.length === 0 && tokens.length === 0) {
    return {liquidityUsdc6: 0n, burnedValueUsdc6: 0n, burnedByToken: []};
  }
  const pc = publicClient();
  let results;
  try {
    results = await pc.multicall({
      allowFailure: true,
      contracts: [
        ...pools.map((pool) => ({
          address: USDC,
          abi: erc20Abi,
          functionName: "balanceOf" as const,
          args: [pool] as const,
        })),
        ...tokens.map((e) => ({
          address: e.address,
          abi: erc20Abi,
          functionName: "balanceOf" as const,
          args: [DEAD] as const,
        })),
      ],
    });
  } catch {
    return {liquidityUsdc6: null, burnedValueUsdc6: null, burnedByToken: []};
  }

  let liquidityUsdc6: bigint | null = 0n;
  for (let i = 0; i < pools.length; i++) {
    const r = results[i];
    if (r.status !== "success") {
      liquidityUsdc6 = null;
      break;
    }
    liquidityUsdc6 += r.result;
  }

  // PER TOKEN AS WELL AS SUMMED. The loop was already pricing each launch's
  // burn separately and throwing the parts away; /stats now shows them, because
  // "$6.3K burned" across a pad says nothing about which token it came off.
  const burnedByToken: BurnedRow[] = [];
  let burnedValueUsdc6: bigint | null = 0n;
  for (let i = 0; i < tokens.length; i++) {
    const r = results[pools.length + i];
    if (r.status !== "success") {
      burnedValueUsdc6 = null;
      burnedByToken.length = 0;
      break;
    }
    burnedByToken.push({
      address: tokens[i].address,
      symbol: tokens[i].symbol,
      raw: r.result,
      decimals: tokens[i].decimals,
      logo: tokens[i].logo,
      valueUsdc6: pricedUsdc6(tokens[i], r.result),
      supplySharePct: supplySharePct(tokens[i], pricedUsdc6(tokens[i], r.result)),
    });
    // Raw base units in, 6dp USDC out, through the same conversion the row's
    // own market cap came out of. Priced per launch and summed afterwards,
    // never the other way round: the token counts are in different units and
    // only the dollars they price to can be added.
    burnedValueUsdc6 += pricedUsdc6(tokens[i], r.result);
  }

  // ARGUS ONLY, and this is a scope decision rather than a filter for tidiness.
  // A burn on somebody else's launch is a fact about THEIR token and their
  // creator's allocation; putting it on Argus's own stats page implies the pad
  // did it, or that it is a pad-wide programme. It is neither. Each token's own
  // burn is on its own page, where it belongs.
  //
  // Zero-burn dropped for the same reason as before: a row reading 0 is not a
  // fact about a token, it is the absence of one.
  return {
    liquidityUsdc6,
    burnedValueUsdc6,
    burnedByToken: burnedByToken.filter(
      (b) => b.raw > 0n && b.address.toLowerCase() === ARGUS_TOKEN.toLowerCase()
    ),
  };
}

/// Walk every launch pool's Swap logs, and hand back the swaps rather than a
/// total.
///
/// ONE WALK, TWO ANSWERS. The 24-hour pages are a strict subset of the all-time
/// pages, so walking to `PAD_GENESIS_BLOCK` once and folding the result twice
/// costs exactly what the all-time figure costs and makes the 24h figure free.
/// Fetching them separately would re-request the last day's pages for the second
/// answer, and `foldWindow` is pure and takes its own cutoff precisely so it can
/// be run more than once over one set of swaps.
///
/// Returns null on ANY page failure rather than partial totals. Figures missing
/// one page of sixty are not "approximately right", they are smaller numbers
/// rendered with exactly the confidence of correct ones, and nothing on screen
/// could tell a reader which of the two they are looking at.
async function readSwaps(
  entries: BoardEntry[]
): Promise<{swaps: WindowSwap[]; head: {block: bigint; tsSec: number}} | null> {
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
  if (wanted.length === 0) return {swaps: [], head: {block: 0n, tsSec: 0}};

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

  // THE FLOOR IS THE PAD'S GENESIS, not 24 hours back. See readSwaps' header:
  // the day's pages are inside this span, so the shorter figure costs nothing
  // extra once this walk has run.
  const floorBlock = PAD_GENESIS_BLOCK;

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
  if (topPage - lowPage + 1n > BigInt(ALLTIME_MAX_PAGES)) return null;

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

  return {swaps: collected, head};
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

  const [balances, walked] = await Promise.all([
    // Pools for the liquidity, every ROW for the burn, and the second of those
    // is the market cap's own list. See `readBalances`.
    readBalances(
      live.map((e) => e.pool),
      rows
    ),
    readSwaps(live),
  ]);

  // ONE WALK, FOLDED TWICE. `foldWindow` is pure and takes its own cutoff, so
  // the day and the whole history come out of the same array of swaps rather
  // than out of two requests for overlapping pages.
  //
  // A cutoff of 0 and a floor of 0 mean "keep everything", which is exactly
  // right here: the walk's own floor already IS the pad's genesis, so nothing
  // older than the pad can be in this array to let through.
  const window =
    walked === null
      ? null
      : foldWindow(
          walked.swaps,
          walked.head.tsSec - WINDOW_HOURS * 3_600,
          walked.head.block > WINDOW_BLOCKS ? walked.head.block - WINDOW_BLOCKS : 0n
        );
  const allTime = walked === null ? null : foldWindow(walked.swaps, 0, 0n);
  // Same array again. The walk already reaches the pad's genesis, so the daily
  // series costs nothing beyond the arithmetic.
  const daily =
    walked === null ? [] : foldDaily(walked.swaps, walked.head.tsSec || Math.floor(Date.now() / 1000));

  return {
    tokensLaunched: rows.length,
    graduated: rows.filter((e) => e.graduated).length,
    marketCapUsdc6: rows.reduce((a, e) => a + fullyDilutedUsdc6(e), 0n),
    liquidityUsdc6: balances.liquidityUsdc6,
    burnedValueUsdc6: balances.burnedValueUsdc6,
    burnedByToken: balances.burnedByToken,
    window,
    allTime,
    daily,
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

/// The burned total as a share of the market cap, to two places, or null.
///
/// THIS IS NOT A SHARE OF ANY TOKEN'S SUPPLY, and the difference is the whole
/// reason this is a separate function with a comment on it. A token page can
/// say "0.62% of supply" because it has one supply to divide by. This page has
/// as many supplies as there are launches, in as many units, and they do not
/// add up - so the only denominator available pad-wide is the one the numerator
/// is already denominated in, which is dollars. Burned VALUE over market cap.
///
/// At one launch the two happen to be the same number, because a single token's
/// value share and its supply share are the same ratio with the price cancelled
/// out. That coincidence ends at the second launch, when this becomes a
/// market-cap-weighted blend that is not any one token's burn percentage. The
/// label says "of the market cap above" for exactly that reason: it names the
/// denominator on the page rather than leaving a reader to assume the one they
/// are used to.
///
/// Null rather than 0.00 when there is nothing to divide - a zero market cap
/// would be a division by zero in bigint, which throws - and null when nothing
/// has been burned, because "0.00% of the market cap" is a sentence that
/// reports an absence as a measurement.
///
/// Scaled by 10,000 rather than 100 so the two places survive the division
/// before it leaves bigint, the same way the token page's own burn share does.
export function burnedSharePct(stats: PadStats): string | null {
  const burned = stats.burnedValueUsdc6;
  if (burned === null || burned === 0n || stats.marketCapUsdc6 === 0n) return null;
  return (Number((burned * 10_000n) / stats.marketCapUsdc6) / 100).toFixed(2);
}

/// Lives here rather than in the page for the same reason `decodePage` does: the
/// two rules that matter - a dash for unknown, and nothing rather than a grid of
/// zeros - are invisible to a typecheck and to a 200, so they have to be
/// assertable without a renderer.
export function padFigures(stats: PadStats): Figure[] {
  const usd = (v: bigint | null) => (v === null ? null : formatCompactUsd(v));
  const count = (v: number | null) => (v === null ? null : v.toLocaleString("en-US"));
  const w = stats.window;
  const a = stats.allTime;

  return [
    // LIQUIDITY IS GONE FROM THIS PAGE, deliberately. It was the pools' USDC
    // balance, which is not the thing its label made people expect: it counts
    // any position a third party minted and any uncollected fees, while the
    // locked launch position is only part of it. The hint said "Not the same as
    // locked", which is an admission that the figure answers a question nobody
    // came to this page with. Per-pool liquidity is still on each token page,
    // where it is about one pool and cannot be read as a pad-wide lock.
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
    // BURNED IS NOT A CARD ANY MORE. One pad-wide dollar total said nothing
    // about which token it came off, which is the first thing anyone asks. It
    // has its own section below the grid, with a row per launch. See
    // `burnedByToken` and app/stats.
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
      // NOT "see below": the paragraph that used to explain this was deleted
      // from the page, so the reason has to fit on the figure. On Arc the
      // address a pool sees is nearly always a router rather than a person,
      // which is why counting them would be counting contracts.
      hint: "Swap events, not people. On Arc the caller is usually a router.",
      empty: !w?.swapCount,
    },
    // THE ALL-TIME PAIR, and they sit last because they are the figures a
    // reader checks second. Both are folded from the same swaps as the two
    // windows above, so a trade counted in the day is counted here too and the
    // pair can never contradict each other.
    //
    // "Since the first launch" rather than "all time" in the hint, because
    // all-time is only true of the pad and a reader could take it for all-time
    // on the token, which predates nothing. The floor is PAD_GENESIS_BLOCK,
    // which is measured - see that constant.
    {
      label: "Volume, all time",
      known: usd(a ? a.volumeUsdc6 : null),
      hint: "Both sides of every swap, on the USDC leg, since the first launch.",
      empty: !a?.volumeUsdc6,
    },
    {
      label: "Swaps, all time",
      known: count(a ? a.swapCount : null),
      hint: "Every swap the launch pools have seen, on the same counting as above.",
      empty: !a?.swapCount,
    },
  ];
}

/// The Burned hint, in two forms.
///
/// With a share it states the denominator; without one - nothing burned yet, an
/// unreadable burn total, or no market cap to divide by - it still has to carry
/// the part that is not optional, which is that these tokens are counted in the
/// figure above rather than removed from it. A hint that dropped that sentence
/// on the empty pad would be teaching the wrong reading to the first person who

/// Every figure zero or unknown means the pad is warm but has nothing in it yet,
/// which is the same non-event as having no figures at all. The page shows a
/// sentence instead of a grid of zeros.
export const nothingToReport = (figures: Figure[]) => figures.every((f) => f.empty);
