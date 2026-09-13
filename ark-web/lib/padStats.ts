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
///
/// 🔴 TWO UNISWAP VERSIONS, ONE SET OF TOTALS. Since 2026-09-07 the pad launches
/// into Uniswap v4 through a hooked Portal, while the two older Portals' tokens
/// keep trading in their v3 pools. Every figure here is a TOTAL, so it has to
/// span both or say that it does not - and the two lines share almost nothing at
/// the log level. A v3 pool is a contract, so its swaps are selected by ADDRESS;
/// a v4 pool is a row in one shared PoolManager, so its swaps are selected by
/// that singleton's address plus a POOL ID AS TOPIC 1, and they carry a
/// different event signature with different word widths. The walk below fetches
/// both per page and folds them into one array, which is what makes the day
/// buckets and the all-time pair cross-line by construction rather than by a
/// second code path that could drift.
///
/// The failure that made this necessary is written up in lib/padVenues.ts, and
/// it is worth repeating here because it is the shape of every bug this file
/// guards against: nothing errored. The hooked launch simply had no pool
/// ADDRESS, so it fell out of the filter, and the totals kept rendering under
/// labels that say "every launch". $1,755 across 32 swaps was missing from a
/// single 9,000-block page on the day this was written.
import {cache} from "react";
import {parseAbi, type Address} from "viem";

import {BLOCK_SECONDS, SWAP_TOPIC, decodeSwap} from "@/lib/candles";
import {ARGUS_TOKEN, DEAD, formatCompactUsd} from "@/lib/arc";
import {fullyDilutedUsdc6, pricedUsdc6, readAllLaunches, type BoardEntry} from "@/lib/board";
import {graduationFrom, venuesFrom, type Venue} from "@/lib/padVenues";
import {isUsdcQuote} from "@/lib/quoteListing";
import {rpcUrl} from "@/lib/rpc";
import {publicClient, USDC} from "@/lib/swap";
import {ARC_V4, V4_SWAP_TOPIC, decodeSwapLog, readSwapLegs} from "@/lib/v4";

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
  /// Every launch on every Portal, hooked line included.
  ///
  /// 🔴 IT IS THE PORTALS' OWN COUNT, NOT THE LENGTH OF THE ROW LIST, AND IT
  /// USED TO BE THE SECOND THING. `readBoard` caps at MAX_ROWS = 60 and drops a
  /// launch it cannot price, so this figure was `rows.length` and quietly meant
  /// "the newest sixty launches that happen to be quoted in USDC". Measured
  /// 2026-09-11: the Portals reported 55 launches and this printed 54, and at
  /// the pad's several-a-day it had about six launches left before the cap
  /// started taking real ones off the top of the number with nothing said.
  ///
  /// A COUNT NEEDS NO PRICE, which is the whole argument for reading it from a
  /// different place than the dollar figures below. `Board.reported` is the sum
  /// of every readable Portal's `tokenCount` - a chain fact, already read, that
  /// no cap and no quote can shrink. The priced totals stay over the rows,
  /// because a row is what carries a price, and they say what they left out.
  tokensLaunched: number;
  /// How many of `tokensLaunched` have no USD price here, and are therefore in
  /// the count above and in NONE of the dollar figures below.
  ///
  /// Zero on any pad whose launches are all quoted in Arc USDC. One today. It
  /// is carried so a hint can name the gap between the two sets rather than
  /// leaving a reader to assume they are the same launches - see `padFigures`,
  /// which states it on every figure the exclusion touches.
  unpricedLaunches: number;
  /// Launches quoted in an asset other than Arc USDC that the site CAN price.
  ///
  /// 🔴 A THIRD SET, AND IT OVERLAPS NEITHER OF THE OTHER TWO. These launches
  /// have a real dollar price - composed through their quote, see
  /// lib/quotePricing.ts - so they are in the launch count AND in the market
  /// cap. What they are not in is VOLUME or the swap counts: those come out of
  /// a walk that reads each swap's quote leg as a 6dp USDC amount, and this
  /// launch's leg is a raw 18-decimal balance of something else. There is no
  /// rate that fixes a history either, so the rows are excluded and named.
  ///
  /// Zero on any pad whose launches are all quoted in Arc USDC. One today,
  /// BABYARGUS. Carried so the volume figures can say what they left out rather
  /// than quietly covering fewer launches than the cap beside them.
  altQuotedLaunches: number;
  /// Launches whose bond flag is latched. A COUNT, not a rate: at one launch
  /// that has graduated this reads 1 of 1, and the page must not let that be
  /// read as a 100% graduation rate.
  ///
  /// 🔴 IT IS A CROSS-LINE FIGURE, AND THIS COMMENT SAID IT COULD NEVER BE ONE.
  /// The old text read "there is no bond flag on the hooked line ... and
  /// `lib/board.ts` reports `graduated: false` for those rows". That was true of
  /// the FIRST hooked Portal and of nothing since: #4, #5 and #6 record a
  /// `tickBond` per launch, their hooks latch a `bonded` flag on the swap that
  /// crosses it, and the board reads that flag off the hook. A hooked launch
  /// that has bonded belongs in this number, and while it was excluded the
  /// board's hero and this page printed different counts on one page load.
  ///
  /// What has NOT changed is the denominator rule. This counts only launches
  /// that CAN latch, and `bondable` below is the only figure it may be stated
  /// against: `3 of 54` on a pad where most launches never had a milestone is
  /// exactly the silently-wrong graduation RATE this file exists to refuse.
  ///
  /// Null when the launches could not be sorted into their lines, which is the
  /// same refusal the window figures make: an uncounted line would shorten this
  /// without saying so. Both halves go null together - see {graduationFrom},
  /// which is also what the board's hero folds, so the two cannot drift.
  graduated: number | null;
  /// Launches that could ever latch a bond flag: the v3 line, plus every hooked
  /// launch carrying a `tickBond`. The denominator for `graduated`, and never
  /// `tokensLaunched`.
  bondable: number | null;
  /// Fully diluted, summed with `fullyDilutedUsdc6` so this total and the figure
  /// on each board card cannot disagree about what a market cap means. Note that
  /// `readBoard` does not gate on pool depth the way the arc-tokens indexer
  /// does, so one token priced off a dust pool would dominate this sum. Moot at
  /// one launch, and worth knowing before there are sixty.
  ///
  /// NULL WHEN A LAUNCH THAT SHOULD BE IN IT IS MISSING - see `Board.omitted`.
  /// A row trimmed by a cap, or one whose own reads failed, leaves this sum
  /// real, smaller than the truth, and indistinguishable from a correct one.
  ///
  /// THE UNPRICED LAUNCHES DO NOT NULL IT, and that is the one distinction this
  /// field turns on. There are no dollars to add for a launch quoted in
  /// something else, so their absence is stated in the hint rather than treated
  /// as a failure to read.
  marketCapUsdc6: bigint | null;
  /// USDC sitting in the v3 launch pools, or null when the read failed. See
  /// `readBalances` for what this does and does not claim.
  ///
  /// 🔴 THE NAME CARRIES THE SCOPE BECAUSE THE SCOPE CANNOT BE FIXED. A v4 pool
  /// holds no balance of its own: every pool on the chain shares the
  /// PoolManager's, so `balanceOf` on the singleton is the whole of Uniswap v4
  /// on Arc and tells you nothing about one launch. `StateView.getLiquidity` is
  /// the in-range L of the curve, which is not a dollar reserve and cannot be
  /// added to one. So the hooked line contributes nothing here and no read
  /// exists that would let it. Nothing renders this today - the pad-wide
  /// Liquidity card was removed, see `padFigures` - and whoever renders it next
  /// has to label it for the launches it actually counted.
  liquidityUsdc6V3Only: bigint | null;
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

/// The floor for the HOOKED line's half of the walk: the block the first v4
/// Portal was deployed at, which is recorded beside its address in lib/arc.ts.
///
/// WHY A SECOND FLOOR RATHER THAN REUSING THE ONE ABOVE. A v4 pool is created by
/// the Portal that launches into it, so no pool this page walks can predate the
/// Portal, and the pad's genesis sits ~844,000 blocks - about 94 pages - below
/// it. Walking those pages would ask the PoolManager for logs from pools that
/// did not exist, doubling the cold cost of this page to re-learn nothing. The
/// v3 half still starts at the pad's genesis, because those pools do go back
/// that far.
///
/// 🔴 SET TOO HIGH IT SILENTLY TRUNCATES ALL-TIME v4 VOLUME - the pages below it
/// are never requested, so the swaps in them are absent rather than failed, and
/// nothing on the page could tell. It was checked rather than copied:
/// `eth_getCode` on the one hooked launch, JOAN, returns `0x` at this block, so
/// that token was not yet deployed here. IT MUST BE LOWERED if a hooked Portal
/// deployed EARLIER is ever added to ARGUS_PORTALS.
const V4_GENESIS_BLOCK = 19_663_707n;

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
  /// v4 ONLY. A v3 page is selected by pool address and never reads its topics;
  /// a v4 page arrives from one shared emitter and topic 1 is the only thing
  /// saying which pool a swap belongs to.
  topics?: readonly string[];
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

/// One swap, from either Uniswap version.
///
/// `pool` is a lowercased VENUE KEY and not always an address: on the older line
/// it is the pool contract's address, on the hooked line it is the v4 pool id,
/// which is a bytes32 and therefore can never collide with one. Only the page
/// cache and the per-pool bucketing read it - `foldWindow` and `foldDaily`
/// never do - which is what lets swaps from both lines share one array and one
/// fold, so a total cannot be assembled from two code paths that disagree.
export type WindowSwap = {
  pool: string;
  block: number;
  tsSec: number | null;
  /// The dollar leg, SIGNED, exactly as the log wrote it.
  ///
  /// 🔴 THE SIGN MEANS OPPOSITE THINGS PER VENUE AND IS NOT A DIRECTION.
  /// `decodePage` (v3) signs from the pool's side; `decodeV4Page` (v4) signs
  /// from the swapper's. Every reader in this file takes `abs()` of it, which is
  /// why platform volume was never wrong. A reader that wants buy-or-sell must
  /// go through `readSwapLegs` with the venue, never through `usdc6 > 0n`.
  usdc6: bigint;
  /// The OTHER leg of the same log, as a magnitude in the token's own base
  /// units. Named for the 18 decimals every Argus launch has, matching
  /// `Trade.token18` in lib/trades.ts; the arithmetic uses `BoardEntry.decimals`.
  ///
  /// RETAINED, NOT FETCHED. Every Swap log already carries both signed words and
  /// this used to read one and drop the other, so a caller wanting a size in
  /// tokens or a per-trade price had to walk the same logs again. Nothing about
  /// the request changed to add it.
  ///
  /// 🔴 WHICH WORD IT IS COMES FROM `readSwapLegs`, NOT FROM NEGATING `usdc6`'s
  /// pick inline. The two orientations are inverses and writing the inversion
  /// out at each site is exactly how one of them ends up reading dollars as
  /// tokens - which does not throw, it prints a size off by 1e12.
  token18: bigint;
};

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
    // `!side` because `readSwapLegs` asks whether the TOKEN is token0 while this
    // function's argument says whether USDC is. The negation lives here, once,
    // rather than in a hand-picked `side ? amount1 : amount0` beside the line
    // above: the two picks must always be opposite, and written separately they
    // agree until somebody edits one of them.
    //
    // `usdc6` above is deliberately NOT re-derived from these legs. It is signed
    // and they are magnitudes, so recovering the sign would take `isBuy`, which
    // reads the TOKEN leg - and on the one log where the token leg is exactly
    // zero that flips a positive dollar leg to negative. Nothing else moved.
    const {tokenAmount} = readSwapLegs(d.amount0, d.amount1, !side, "v3");
    const swap: WindowSwap = {
      pool,
      block: Number(BigInt(lg.blockNumber)),
      tsSec: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
      usdc6,
      token18: tokenAmount,
    };
    const list = out.get(pool);
    if (list) list.push(swap);
    else out.set(pool, [swap]);
  }
  return out;
}

/// The same thing for a page of Uniswap v4 swaps, which is a different job in
/// every particular except the answer.
///
/// 🔴 IT KEYS ON THE POOL ID, NOT ON `log.address`, AND THAT IS THE WHOLE
/// REASON IT IS A SEPARATE FUNCTION. Every v4 log on the chain comes from the
/// same PoolManager, so `decodePage`'s address lookup would hand ONE
/// orientation to EVERY hooked pool at once. Today there is a single hooked
/// launch and that would look fine; the second one lands the moment a creator
/// launches a token that sorts the other side of USDC, which lib/v4.ts measured
/// at 40.2% of pools on this chain. The wrong side does not error, it sums
/// token units as though they were dollars.
///
/// The amounts are `int128` here rather than `int256`. 🔴 THEY ARE NOT SIGNED
/// THE SAME WAY AS v3's: v4 signs from the SWAPPER's side, so a leg negative
/// here is what the swapper PAID, the opposite of `decodePage` above. It does
/// not change this function's answer - `volumeUsdc6` takes `abs()` and
/// `token18` is already a magnitude - but `usdc6` is stored SIGNED, and any
/// future reader that takes its sign for a direction must negate it on this
/// venue. See lib/v4.ts, which measured it. They
/// arrive sign-extended to a full word, so reading one unsigned turns the
/// negative leg into a number near 1.16e77 - the same trap `toInt256` exists for
/// on the older line. `decodeSwapLog` is v4.ts's tested decoder and it also
/// checks topic 0, which is what keeps a differently-shaped event from the same
/// emitter out of these totals.
///
/// A log for a pool the caller did not ask about is DROPPED, and here that is
/// load-bearing rather than defensive: the node filters by topic, and a proxy
/// that ignored the topic filter would hand back every swap on Arc's v4
/// deployment for these totals to swallow.
export function decodeV4Page(
  logs: RawLog[],
  usdcIsToken0: (poolId: string) => boolean | undefined
): Map<string, WindowSwap[]> {
  const out = new Map<string, WindowSwap[]>();
  for (const lg of logs) {
    const d = decodeSwapLog(lg as {topics?: string[]; data?: string});
    if (!d) continue;
    const key = d.poolId.toLowerCase();
    const side = usdcIsToken0(key);
    if (side === undefined) continue;
    if ((d.amount0 > 0n && d.amount1 > 0n) || (d.amount0 < 0n && d.amount1 < 0n)) continue;
    const usdc6 = side ? d.amount0 : d.amount1;
    if (usdc6 === 0n) continue;
    // Same inversion, same reason, and it matters more on this line: v4 is where
    // `readSwapLegs` lives and where the convention was got backwards by hand
    // once already. See the note in `decodePage`.
    const {tokenAmount} = readSwapLegs(d.amount0, d.amount1, !side, "v4");
    const swap: WindowSwap = {
      pool: key,
      block: Number(BigInt(lg.blockNumber)),
      tsSec: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
      usdc6,
      token18: tokenAmount,
    };
    const list = out.get(key);
    if (list) list.push(swap);
    else out.set(key, [swap]);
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
///
/// 🔴 `pools` IS THE v3 POOLS AND ONLY THOSE, which is not a filter but the
/// limit of what a balance means now. A v4 pool holds nothing of its own: the
/// PoolManager singleton holds every pool on the chain in one balance, so
/// `balanceOf` on it is a figure about Uniswap and not about a launch. The burn
/// side is unaffected and stays cross-line - it asks the TOKEN what sits at the
/// burn address, and a hooked launch's token is an ERC-20 like any other.
async function readBalances(
  pools: Address[],
  tokens: BoardEntry[]
): Promise<{
  liquidityUsdc6V3Only: bigint | null;
  burnedValueUsdc6: bigint | null;
  burnedByToken: BurnedRow[];
}> {
  if (pools.length === 0 && tokens.length === 0) {
    return {liquidityUsdc6V3Only: 0n, burnedValueUsdc6: 0n, burnedByToken: []};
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
    return {liquidityUsdc6V3Only: null, burnedValueUsdc6: null, burnedByToken: []};
  }

  let liquidityUsdc6V3Only: bigint | null = 0n;
  for (let i = 0; i < pools.length; i++) {
    const r = results[i];
    if (r.status !== "success") {
      liquidityUsdc6V3Only = null;
      break;
    }
    liquidityUsdc6V3Only += r.result;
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
    liquidityUsdc6V3Only,
    burnedValueUsdc6,
    burnedByToken: burnedByToken.filter(
      (b) => b.raw > 0n && b.address.toLowerCase() === ARGUS_TOKEN.toLowerCase()
    ),
  };
}

/// Walk every launch pool's Swap logs, on BOTH Uniswap versions, and hand back
/// the swaps rather than a total.
///
/// TWO REQUESTS PER PAGE, ONE ARRAY OUT. The two lines are selected in opposite
/// ways - v3 pools by address, v4 pools by topic against one shared emitter - so
/// they cannot share a request, but they do share the page grid, the page cache
/// and the fold. Keeping one array is what makes it impossible for the daily
/// chart to disagree with the all-time pair about a trade, and impossible for a
/// figure to end up meaning "the older Portals only" without anyone noticing.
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
  entries: BoardEntry[],
  venues: ReadonlyMap<string, Venue>
): Promise<{swaps: WindowSwap[]; head: {block: bigint; tsSec: number}} | null> {
  /// Orientation comes from the Portal's own launch record rather than from
  /// sorting the addresses ourselves. Both answers agree today - USDC's 0x3600
  /// view sorts below ARGUS, and the launch says tokenIsToken0 false - but one
  /// is the pad's stored fact about the pool and the other is our inference
  /// about it, and only the first stays right if the quote asset ever moves.
  ///
  /// Keyed by VENUE, so one map covers both lines: a v3 pool address and a v4
  /// pool id are both lowercased hex and can never collide, being 20 bytes and
  /// 32. What differs is how the logs are asked for, which is the only place
  /// below that has to know which line a launch is on.
  const orientation = new Map<string, boolean>();
  const address = new Map<string, Address>();
  const v3Keys: string[] = [];
  const poolIdOf = new Map<string, string>();
  const v4Keys: string[] = [];
  for (const e of entries) {
    const venue = venues.get(e.address.toLowerCase());
    // A launch with no venue is not silently skipped. `venuesFrom` never
    // returns a partial map - it fails whole - so this cannot be a launch it
    // failed to classify, and `readPadStats` has already refused in that case.
    if (!venue || venue.kind === "none") continue;
    if (venue.kind === "v3") {
      const key = venue.pool.toLowerCase();
      orientation.set(key, !e.tokenIsToken0);
      address.set(key, venue.pool);
      v3Keys.push(key);
    } else {
      const key = venue.poolId.toLowerCase();
      orientation.set(key, !e.tokenIsToken0);
      poolIdOf.set(key, venue.poolId);
      v4Keys.push(key);
    }
  }
  if (v3Keys.length + v4Keys.length === 0) return {swaps: [], head: {block: 0n, tsSec: 0}};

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

      const sealed = hiGrid + REORG_MARGIN <= head.block;

      // ── THE OLDER LINE. Pools are contracts, so they are the log filter's
      // `address` and the event is the only topic.
      const missingV3 = v3Keys.filter((p) => !cacheGet(`${p}:${page}`));
      if (missingV3.length > 0) {
        let logs: RawLog[];
        try {
          logs = await rpc<RawLog[]>("eth_getLogs", [
            {
              fromBlock: hex(lo),
              toBlock: hex(hi),
              // Every missing pool in ONE request. This is what keeps the cost
              // proportional to the window rather than to the launch count.
              address: missingV3.map((p) => address.get(p) ?? p),
              topics: [SWAP_TOPIC],
            },
          ]);
        } catch {
          failed = true;
          return;
        }
        const decoded = decodePage(logs, (pool) => orientation.get(pool));
        // Every pool asked for gets an entry, INCLUDING the ones with no logs.
        // Caching only the pools that traded would re-fetch a quiet pool's page
        // on every request, and most pools are quiet most of the time.
        for (const p of missingV3) {
          cacheSet(`${p}:${page}`, {swaps: decoded.get(p) ?? [], sealed, atMs: Date.now()});
        }
      }

      // ── THE HOOKED LINE. The filter INVERTS: the address is the one
      // PoolManager every v4 pool on Arc shares, and the pool itself is topic 1.
      // That is in our favour - the node does the per-pool filtering, where a
      // client-side sift over a chain-wide sweep would hit Arc's block cap and
      // silently truncate before reaching our pools - but it means these logs
      // cannot ride in the request above, which is already spending its one
      // `address` field on the v3 pools.
      //
      // SEQUENTIAL WITH THE FETCH ABOVE, NOT PARALLEL. `PAGE_CONCURRENCY` is 3
      // because rpc.arc-scan.org returns most of a fan-out bad at eight;
      // Promise.all-ing the two legs would quietly make the real concurrency 6.
      // The cost is nil in practice - the v4 floor means only a couple of pages
      // ask for both.
      //
      // Pages entirely below the hooked Portal's own deploy block ask for
      // nothing: see V4_GENESIS_BLOCK, including what happens if it is wrong.
      const missingV4 =
        v4Keys.length > 0 && hi >= V4_GENESIS_BLOCK
          ? v4Keys.filter((p) => !cacheGet(`${p}:${page}`))
          : [];
      if (missingV4.length > 0) {
        let logs: RawLog[];
        try {
          logs = await rpc<RawLog[]>("eth_getLogs", [
            {
              fromBlock: hex(lo),
              toBlock: hex(hi),
              address: ARC_V4.poolManager,
              // An ARRAY in topic position 1 is an OR over pool ids, so every
              // hooked launch still costs one request per page however many
              // there are - the same property the address array gives the line
              // above.
              topics: [V4_SWAP_TOPIC, missingV4.map((p) => poolIdOf.get(p) ?? p)],
            },
          ]);
        } catch {
          failed = true;
          return;
        }
        const decoded = decodeV4Page(logs, (id) => orientation.get(id));
        for (const p of missingV4) {
          cacheSet(`${p}:${page}`, {swaps: decoded.get(p) ?? [], sealed, atMs: Date.now()});
        }
      }

      // ONE ARRAY FOR BOTH LINES. A page below the v4 floor simply has no entry
      // for a hooked venue, which is the truth about it rather than a gap.
      for (const p of v3Keys) {
        const entry = cacheGet(`${p}:${page}`);
        if (entry) collected.push(...entry.swaps);
      }
      for (const p of v4Keys) {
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
  // 🔴 `readAllLaunches`, NOT `readBoard`, AND THE DIFFERENCE IS THE ROW CAP.
  // Every figure on this page is a TOTAL, and `readBoard` hands back the newest
  // MAX_ROWS = 60 launches with nothing said about the rest - so on the day the
  // pad crossed sixty, every total here would have started shrinking silently
  // under a label that says "every launch". The pad was at 55 and launching
  // several a day when this was changed.
  //
  // MEASURED BEFORE IT WAS CHANGED, on 2026-09-11 against rpc.arc-scan.org:
  // the capped and uncapped reads of the live board are the SAME read at 55
  // launches - 54 rows, 10 requests, 282.7 KB of request body, ~2.1s - because
  // 54 is under the cap. The cost of uncapping is therefore zero today, and it
  // grows at 0.094 requests per launch: the four dependency PHASES do not move,
  // only the last one's payload, and viem splits a multicall into another
  // `eth_call` about every eleventh launch. ~14 requests at 100 launches, ~99
  // at 1,000. Wall time was flat across every cap measured, because it is
  // round-trip latency rather than payload.
  //
  // So the row count is not where this page breaks. `ALLTIME_MAX_PAGES` is:
  // the log walk grows ~19 pages a day and gives up at 2,000, about 100 days of
  // Arc, and it already returns null and says so rather than walking less.
  const board = await readAllLaunches();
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

  // 🔴 A LAUNCH THAT SHOULD HAVE A ROW AND HAS NOT. Uncapping removed one of
  // the two ways this happens; the other is a row whose own reads failed -
  // an address that would not resolve, a record that would not decode, a
  // `slot0` that did not answer - and `readBoardWith` drops each of those
  // silently, which is the same silent shortfall one level down. Every dollar
  // figure below is summed over `rows`, so each one is short by exactly this
  // many launches, and each one goes NULL rather than smaller.
  //
  // NOT `unpriced`. Those launches are real and counted, they simply have no
  // dollars to contribute - see `Board.unpriced`. Nulling a market cap because
  // one launch is quoted in ARGUS would be refusing a figure that is correct
  // about every launch it can price, which is why the two are separate fields
  // and only one of them is a failure.
  const short = board.omitted > 0;

  // 🔴 WHICH LINE EACH LAUNCH IS ON, BEFORE ANYTHING IS SUMMED. This used to be
  // one filter - drop the rows whose pool is the zero address, because asking an
  // endpoint for logs at 0x0 gets the whole page refused - and that filter is
  // what made the hooked line disappear: `lib/board.ts` has nothing to put in
  // `pool` for a v4 launch, so it puts zero, and every total quietly became the
  // older Portals'. The board now carries the hooked row's pool id beside its
  // pool address, so this is a fold over rows already in hand rather than three
  // more reads - and the id it walks is the same one the row was PRICED on, so
  // the market cap and the volume cannot describe different pools. See
  // lib/padVenues.ts.
  /// 🔴 THE SWAP WALK IS DOLLARS AND A NON-USDC POOL'S LEGS ARE NOT.
  ///
  /// Volume and the swap count come out of one walk that reads each swap's
  /// QUOTE leg as a 6dp USDC amount - `usdc6` in `decodeSwap`, summed with
  /// `abs()` and printed with `formatCompactUsd`. On a pool quoted in ARGUS
  /// that leg is a raw 18-decimal ARGUS amount, so folding it in would add a
  /// number a million million times too large and the pad's volume would
  /// become that one launch.
  ///
  /// 🔴 AND IT CANNOT BE CONVERTED THE WAY THE MARKET CAP IS. The cap is a
  /// price at one moment and composes honestly; a walk is swaps from blocks
  /// spread over the pad's whole history, and the quote's own price moved
  /// across every one of them. Multiplying the sum by today's rate would be a
  /// dollar figure nobody ever traded.
  ///
  /// So those rows are left out of the walk and the count of them is REPORTED -
  /// see `altQuotedLaunches` - rather than silently dropped. They stay in the
  /// market cap, which is correct about them, and in the launch count, which
  /// needs no price at all. This is the same three-way split `Board.unpriced`
  /// already draws, one figure further down.
  const dollarLegged = rows.filter((e) => isUsdcQuote(e.quoteAsset));
  const altQuotedLaunches = rows.length - dollarLegged.length;
  const venues = venuesFrom(dollarLegged);

  // The same refusal the board's own `unreadable` gets, for the same reason: a
  // launch whose line is unknown is a launch that would be walked as though it
  // had never traded, and a total short by one launch is a smaller number
  // wearing the confidence of a correct one.
  const byToken = venues.kind === "resolved" ? venues.byToken : null;

  // A v3 launch whose record names no pool has nothing to walk anywhere, which
  // is a fact about that launch rather than a failure to read it - it stays out
  // of the balance read and contributes no swaps. Not reachable today.
  const v3Pools =
    byToken === null
      ? []
      : dollarLegged.flatMap((e) => {
          const v = byToken.get(e.address.toLowerCase());
          return v?.kind === "v3" ? [v.pool] : [];
        });

  const [balances, walked] = await Promise.all([
    // v3 POOLS for the liquidity, because those are the only pools that hold a
    // balance of their own; every ROW for the burn, which is a token read and
    // spans both lines, and which is also the market cap's own list. See
    // `readBalances`.
    readBalances(v3Pools, rows),
    byToken === null ? Promise.resolve(null) : readSwaps(dollarLegged, byToken),
  ]);

  // ONE WALK, FOLDED TWICE. `foldWindow` is pure and takes its own cutoff, so
  // the day and the whole history come out of the same array of swaps rather
  // than out of two requests for overlapping pages.
  //
  // A cutoff of 0 and a floor of 0 mean "keep everything", which is exactly
  // right here: the walk's own floor already IS the pad's genesis, so nothing
  // older than the pad can be in this array to let through.
  //
  // `short` takes the walk down with it, and not because the walk failed. The
  // walk is addressed to the venues of the rows that were built, so a launch
  // missing from `rows` is a launch whose pool was never asked for logs - its
  // swaps are ABSENT rather than failed, and nothing downstream could tell.
  // That is the same wrong-but-plausible total as a dropped page, so it gets
  // the same answer.
  const usable = short ? null : walked;
  const window =
    usable === null
      ? null
      : foldWindow(
          usable.swaps,
          usable.head.tsSec - WINDOW_HOURS * 3_600,
          usable.head.block > WINDOW_BLOCKS ? usable.head.block - WINDOW_BLOCKS : 0n
        );
  const allTime = usable === null ? null : foldWindow(usable.swaps, 0, 0n);
  // Same array again. The walk already reaches the pad's genesis, so the daily
  // series costs nothing beyond the arithmetic.
  const daily =
    usable === null ? [] : foldDaily(usable.swaps, usable.head.tsSec || Math.floor(Date.now() / 1000));

  // GRADUATION IS COUNTED AGAINST THE LINE, NOT THE PAD, and it is counted by
  // the SAME function the board's hero calls. This used to be an inline filter
  // here and a different inline filter in app/page.tsx, and the two printed
  // GRADUATED 2 and GRADUATED 3 on one page load the day the board started
  // reading `bonded()` off each hook. A shared fold is what makes that
  // impossible rather than unlikely. See {graduationFrom}.
  const graduation = graduationFrom(rows);
  return {
    // THE PORTALS' OWN COUNT. It survives a failed row and a launch with no
    // price, both of which shorten `rows`, because neither is evidence about
    // how many coins have launched. See the field.
    tokensLaunched: board.reported,
    unpricedLaunches: board.unpriced.length,
    altQuotedLaunches,
    // BOTH HALVES OF THE BONDING PAIR ARE FOLDED OVER `rows`, so a missing row
    // shortens them exactly as it shortens the market cap, and they take the
    // same answer. `graduationFrom` already nulls when the lines cannot be told
    // apart; this is the other way the pair can be short.
    graduated: short ? null : graduation.graduated,
    bondable: short ? null : graduation.bondable,
    marketCapUsdc6: short ? null : rows.reduce((a, e) => a + fullyDilutedUsdc6(e), 0n),
    // NULL RATHER THAN THE ZERO `readBalances` WOULD HAND BACK. With no venues
    // there are no pools to ask, so that read sums an empty list and returns a
    // perfectly well-formed $0 - a claim that the launch pools hold nothing,
    // made on the strength of not having asked. `balanceOf` failing is a
    // different thing and is already null by then.
    liquidityUsdc6V3Only: byToken === null || short ? null : balances.liquidityUsdc6V3Only,
    // The pad-wide burn total is summed over `rows` like the market cap, so it
    // is short by a missing launch in the same way. `burnedByToken` below is
    // NOT: it is scoped to ARGUS and is a per-token fact rather than a total,
    // so a launch missing elsewhere says nothing about it.
    burnedValueUsdc6: short ? null : balances.burnedValueUsdc6,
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
  // The market cap is null when a launch is missing from it, and a share of a
  // number we declined to state is not a number either.
  if (burned === null || burned === 0n || !stats.marketCapUsdc6) return null;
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

  // 🔴 THE COUNT AND THE DOLLAR FIGURES COVER DIFFERENT SETS OF LAUNCHES, SO
  // EVERY FIGURE SAYS WHICH. A launch quoted in something other than Arc USDC
  // is a real launch with no price here: it belongs in "Coins launched" and it
  // cannot belong in a sum of dollars. Printing both sets under a row of
  // figures that each say "every launch" is how "54" and "55" end up on one
  // page meaning the same thing.
  //
  // NOTHING AT ALL WHEN THERE IS NOTHING TO SAY. A hint reading "leaves out 0
  // launches" is a caveat about a thing that did not happen, and it would be on
  // screen for every pad whose launches are all quoted in USDC.
  const n = stats.unpricedLaunches;
  const launches = `${n} launch${n === 1 ? "" : "es"}`;
  const unpricedNote =
    n === 0 ? "" : ` Leaves out ${launches} with no USD price, which the launch count still includes.`;

  // 🔴 THE SECOND EXCLUSION, AND IT IS NOT THE ONE ABOVE. A launch quoted in an
  // asset this site can price has a real market cap and no dollar VOLUME: its
  // swap legs are that asset's own units, and a history cannot be converted at
  // a single moment's rate. So it sits in the count, in the cap, and outside
  // the four figures folded from the swap walk, which say so.
  //
  // Same rule as the note above about saying nothing when there is nothing to
  // say: on a pad quoted entirely in USDC this is empty.
  const alt = stats.altQuotedLaunches;
  const altNote =
    alt === 0
      ? ""
      : ` Leaves out ${alt} launch${alt === 1 ? "" : "es"} quoted in another asset, whose legs are not dollars.`;
  const walkNote = unpricedNote + altNote;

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
      // 🔴 A COUNT, SO IT COUNTS EVERY LAUNCH. It is the Portals' own
      // `tokenCount`, not the length of the row list the dollar figures are
      // summed over, and the hint says so whenever the two differ.
      hint:
        n === 0
          ? "Read off every Portal, old line and hooked, not a list."
          : `Read off every Portal, old line and hooked, not a list. Includes ${launches} with no USD price, which the dollar figures below leave out.`,
      empty: stats.tokensLaunched === 0,
    },
    {
      // A COUNT. The hint says so, because "1 of 1" is a graduation RATE of 100%
      // to anyone who reads it as a ratio, and this figure is not that claim.
      //
      // 🔴 AND THE DENOMINATOR IS NOT `tokensLaunched`. A launch that recorded
      // no bond milestone can never enter the numerator, so stating it in the
      // denominator would print "3 of 54" for a pad where only a few launches
      // were ever eligible, which is a graduation RATE that is wrong in the
      // direction that flatters nobody and misleads everybody. The hint names
      // the smaller set, and says why it is smaller.
      //
      // 🔴 THE HINT USED TO SAY "The hooked line has no curve and is in neither
      // number", WHICH IS NOW FALSE. Hooked Portals #4, #5 and #6 record a
      // milestone and their hooks latch the flag, so those launches are in both
      // numbers. What is excluded is a launch with NO milestone, on either line.
      label: "Graduated",
      known: count(stats.graduated),
      hint:
        stats.bondable === null
          ? "Launches whose bond flag is latched. Which launches have a milestone at all could not be read."
          : `Of ${stats.bondable.toLocaleString("en-US")} with a milestone to reach. The flag is the Portal's on the older line and the hook's on the hooked one; a launch with no milestone is in neither number.`,
      empty: !stats.graduated,
    },
    {
      // "Total" because this tile sits in a row of pad-wide counters and a bare
      // "Market cap" beside a token's own market cap elsewhere on the site
      // reads as the same measurement at two scales. It is the sum across every
      // launch on both lines.
      label: "Total market cap",
      known: usd(stats.marketCapUsdc6),
      hint: "Every launch on both lines, priced at full supply from its own pool." + unpricedNote,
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
      hint: "Both sides of every swap, on the USDC leg, in v3 pools and v4 alike." + walkNote,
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
      hint:
        "Swap events on both lines, not people. On Arc the caller is usually a router." +
        walkNote,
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
      hint:
        "Both sides of every swap, on the USDC leg, in v3 pools and v4 alike, since the first launch." +
        walkNote,
      empty: !a?.volumeUsdc6,
    },
    {
      label: "Swaps, all time",
      known: count(a ? a.swapCount : null),
      hint: "Every swap the launch pools have seen, on the same counting as above." + walkNote,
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
