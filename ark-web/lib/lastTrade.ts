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
///
/// 🔴 THE QUOTE LEG IS NOT DOLLARS, AND THIS FILE USED TO ASSUME IT WAS. Every
/// amount a Swap log carries on its quote side is in the QUOTE ASSET's own base
/// units at the QUOTE ASSET's own decimals. That is 6dp USDC on 163 of Portal
/// #6's 168 launches and 18dp ARGUS on the other five, so reading the raw word
/// as a 6dp dollar figure overstates those five by exactly 1e12. It shipped:
/// a $48 BABYARGUS buy printed on the live tape as "over $1,000T", and the $4
/// floor that keeps a spammer from pinning a token to the top of the board was
/// cleared by any ARGUS swap at all, however small.
///
/// So nothing in here compares or prints a quote leg without composing it
/// first, through the pad's ONE price path: `composeUsdc6X18(raw, quote)` in
/// lib/quotePricing.ts, with the quote map the board already read. For a
/// USDC-quoted launch that composition is the exact identity - see
/// {tradeUsdc6} - so the 163 rows are unchanged bit for bit rather than
/// unchanged by inspection.
import type {Address} from "viem";

import {BLOCK_SECONDS, SWAP_TOPIC} from "@/lib/candles";
import type {BoardEntry} from "@/lib/board";
import {decodePage, type WindowSwap} from "@/lib/padStats";
import {composeUsdc6X18, type QuoteUsd} from "@/lib/quotePricing";
import {ARC_V4, decodeSwapLog, readSwapLegs, swapLogFilter} from "@/lib/v4";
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

/// The same span in seconds, floored to a whole hour for the same reason the
/// blocks are floored to a whole page. 18,000 blocks at the measured 0.506s
/// cadence is 2.53 hours, so this is two.
///
/// SPLIT OUT FROM THE LABEL rather than the label doing its own arithmetic,
/// because the tape clamps against it: what the board PRINTS is the promise, so
/// the number and the phrase have to be the same claim by construction. Clamping
/// against the raw block span instead is one step short and looks correct - it
/// yields 2h 31m beside a board saying 2h, which is the contradiction the clamp
/// exists to remove.
export const LOOKBACK_SECS =
  Math.floor((Number(LOOKBACK_BLOCKS) * BLOCK_SECONDS) / 3_600) * 3_600;

/// That span as the phrase every row prints.
export const LOOKBACK_LABEL = `${LOOKBACK_SECS / 3_600}h`;

/// How many tape rows the walk carries out, at most.
///
/// The tape is a strip, so nothing renders forty rows; this is the ceiling on
/// what a render is ALLOWED to ask for, and it exists because the answer would
/// otherwise grow with how busy the pad was rather than with what is shown.
///
/// 🔴 `PER_PAGE_KEEP` BELOW IS THIS SAME NUMBER AND MUST NOT FALL UNDER IT.
/// One pool can supply every row, so a per-pool cap smaller than the global one
/// would silently drop rows that belong in the answer.
export const RECENT_MAX = 40;

/// Tape rows kept per pool per page in the cache.
///
/// The NEWEST that many, so slicing cannot cost a row the tape would have shown.
/// The argument is PER PAGE and holds whether the floor sits on the newest page
/// or two below it: a row this drops is older than `PER_PAGE_KEEP` rows kept on
/// its own page, so it can only enter the newest `RECENT_MAX` overall if those
/// are already in, and they are. Raising `RECENT_MAX` alone breaks that, which
/// is why the two are one number rather than two that happen to match.
const PER_PAGE_KEEP = RECENT_MAX;

const RPC_TRIES = 3;
const RPC_TIMEOUT_MS = 12_000;

/// Blocks behind head before a page can never change again. Below this the page
/// is still being written, so it is re-read on a short TTL rather than kept.
const REORG_MARGIN = 32n;
const OPEN_TTL_MS = 10_000;

/// Pages kept, per pool. Each entry is one small record plus at most
/// `PER_PAGE_KEEP` tape rows, so this is bounded whatever the pad's volume does.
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
  /// Block of the newest trade seen of at least `LAST_TRADE_MIN_USDC6`.
  block: number;
  /// Its own timestamp when the endpoint sent one, else null.
  tsSec: number | null;
};

/// ONE SWAP, FOR THE TAPE. The same log `LastTrade` above reduces to a block
/// number, kept whole instead of thrown away.
///
/// The walk already fetches every swap on every pool and used to keep exactly
/// one row per venue. This is the rest of them, and it costs nothing: same
/// requests, same pages, same decode. See `readLastTrades`.
///
/// 🔴 `side` IS THE SIGN OF THE DOLLAR LEG AND NOTHING ELSE. No transaction is
/// read to establish it and none needs to be.
///
/// 🔴 BUT THE TWO VENUES DO NOT AGREE ON WHAT THAT SIGN MEANS, so only ONE of
/// them may hand `tapeRow` a raw decoded word. v3 signs from the pool's side, so
/// `tapeTradesFrom` passes `decodePage`'s `usdc6` straight through and positive
/// is dollars entering the pool, which is a buy. v4 signs from the SWAPPER's
/// side, so `v4TapeTrades` puts the sign back from `readSwapLegs` - which was
/// told the venue - instead of forwarding the raw word. Forwarding it there
/// would print BUY over every v4 sell, which is what this tape did until the
/// convention was measured. See lib/v4.ts.
export type TapeTrade = {
  /// The venue key this swap belongs to, lowercased - see `venueKey`. It joins
  /// back to a `BoardEntry` through that same function, which is how the tape
  /// gets a symbol, a logo and the decimals `token18` is denominated in.
  venue: string;
  side: "buy" | "sell";
  /// The QUOTE leg as a MAGNITUDE, in the QUOTE ASSET's own base units. The
  /// sign moved into `side`, so nothing downstream has to remember which way it
  /// pointed.
  ///
  /// 🔴 IT IS NOT DOLLARS AND IT IS NOT 6dp. It was called `usdc6` and was read
  /// as both, which is the defect this rename exists to make unrepeatable: on
  /// an ARGUS-quoted launch the word is 18dp ARGUS, so `formatCompactUsd` on it
  /// printed a $48 trade as "over $1,000T". A row reaches a screen through
  /// {PricedTrade} below, never through this field.
  quoteRaw: bigint;
  /// The token leg as a magnitude, in the token's own base units.
  token18: bigint;
  block: number;
  /// The log's own timestamp, or null when the endpoint sent none. Never an
  /// estimate: `tradeAgeLabel` is where a block distance becomes an approximate
  /// age, and it says "about" when it does.
  tsSec: number | null;
  /// This swap's position in its pool's own page of logs, which is log order,
  /// which is execution order.
  ///
  /// IT IS AN IDENTITY, NOT A RANKING. Two swaps in one block need a stable key
  /// to render under and nothing else on this row supplies one: `transactionHash`
  /// and `logIndex` are on the raw log but not on the decoded swap, and adding
  /// them is a change to what `decodePage` retains for a second reason. Logs
  /// arrive oldest-first and a re-read of the same page only ever APPENDS, so an
  /// index does not move under a row between renders.
  seq: number;
};

/// A tape row WITH a dollar figure attached. The only shape a render may take.
///
/// 🔴 IT IS A SEPARATE TYPE SO THAT "PRICED" IS A THING THE COMPILER CHECKS.
/// `TapeTrade` is what the walk caches and it holds an amount in the quote's own
/// units; this is what leaves the walk, and it holds dollars. Anything that
/// formats money takes this, so a component cannot reach the raw leg by
/// accident, which is exactly how the 1e12 defect got onto the live board.
export type PricedTrade = TapeTrade & {
  /// The quote leg converted to USDC's 6dp view, a MAGNITUDE.
  ///
  /// SPOT, AND COMPOSED AT THE END OF THE WALK RATHER THAN CACHED. See
  /// {pricedRows}: a figure stored in the page cache would be frozen at
  /// whatever the quote was worth the first time that page was read, and a
  /// sealed page is never read again.
  usdc6: bigint;
};

/// One quote leg in dollars, or null when the quote has no dollar price.
///
/// 🔴 THE USDC CASE IS THE EXACT IDENTITY, NOT AN APPROXIMATION OF ONE, and
/// that is what makes "compose every row" safe rather than merely tidy.
/// {USDC_QUOTE} carries `priceUsdc6X18 = 10**24` and `decimals = 6`, so this
/// evaluates `raw * 10**24 / 10**6 / 10**18`, and in bigint arithmetic those
/// three factors cancel with no truncation for every non-negative `raw`. The
/// 163 USDC-quoted rows on the board therefore render the same bytes they
/// always did. `lastTrade.test.ts` asserts it over a spread rather than
/// asserting the paragraph.
///
/// NULL IS "NO DOLLAR FIGURE EXISTS FOR THIS ROW". Never zero, and never the
/// raw leg with a dollar sign on it. Callers drop the row rather than invent
/// one; see {readLastTrades}.
export function tradeUsdc6(quoteRaw: bigint, quote: QuoteUsd | null | undefined): bigint | null {
  if (!quote) return null;
  return composeUsdc6X18(quoteRaw < 0n ? -quoteRaw : quoteRaw, quote);
}

/// What one pool's Swap logs on one page reduced to, cached under `pool:page`.
/// `buy` null is a real answer and the common one: this pool traded nothing here.
///
/// 🔴 `buy` IS NOT DERIVED FROM `trades`, and the redundancy is deliberate. It
/// still comes from `newestTrades`/`newestV4Trades` exactly as it did, because
/// those settle a same-block tie by keeping the LAST log and a newest-first sort
/// of `trades` settles it by keeping the first. The board's default order hangs
/// off `buy`; re-deriving it would change that order for a reason no reader
/// could see.
///
/// It is also where the board's $4 floor bites. `buy` is the newest swap of at
/// least `LAST_TRADE_MIN_USDC6`, so a page holding only smaller swaps caches
/// `buy: null`, the pool stays pending, and the walk reads the next page down for
/// it. A spammed pool therefore costs up to `MAX_PAGES` pages rather than one;
/// the ceiling itself does not move.
///
/// 🔴 SO THE ONE THING IN THIS FILE COMPOSED AT FETCH TIME IS THAT THRESHOLD,
/// AND IT IS DELIBERATE RATHER THAN AN OVERSIGHT. `trades` below holds raw
/// quote legs and is composed fresh at the end of every walk - see
/// {pricedRows} - precisely so no printed figure is ever a stale conversion.
/// `buy` cannot work that way: it is the answer to "walk deeper until this pool
/// answers", so the size test has to run while the page is being read, and the
/// verdict is then cached with the page.
///
/// WHAT THAT COSTS, EXACTLY. On a SEALED page, which is never re-read, the $4
/// test used the quote's price at the moment that page was first fetched. So a
/// swap in the $4 band on an alt-quoted launch can be counted as a last trade
/// while the strip beside it prints $3.50, or the reverse. It needs a sealed
/// page, a move in the quote, and a swap inside the band.
///
/// WHY IT IS LEFT THERE. The value is a boolean gate on ordering, never a
/// figure anyone reads, and for a sealed page the fetch-time price is NEARER
/// the trade's own moment than today's price is - so composing it late would
/// be the less accurate of the two, not the more. It is identical on every
/// USDC-quoted launch either way, because that quote's price is the constant
/// {USDC_QUOTE}.
type PageEntry = {
  buy: LastTrade | null;
  trades: TapeTrade[];
  sealed: boolean;
  atMs: number;
};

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
  /// v4 only. The pool is a TOPIC rather than the emitting address there, so
  /// this is what tells one pool's swaps from another's in a shared answer.
  topics?: string[];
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

/// The smallest dollar leg that counts as a token's LAST TRADE on the board, in
/// USDC's own base units: four dollars.
///
/// THE OWNER'S RULE, AND IT EXISTS BECAUSE THE BOARD WAS BEING FARMED. `/` opens
/// sorted by last trade, so a stream of tiny buys kept one token pinned to the
/// top for the price of the gas. A swap under this size still happened and still
/// prints on the tape; it just does not make a token read as freshly traded, and
/// it does not move the sort.
///
/// 🔴 SIX DECIMALS, NOT EIGHTEEN, for the reason `TAPE_MIN_USDC6` spells out
/// below. Typed as 4e18 this raises the floor to four trillion dollars, every row
/// reads "No trade in the last 2h", and the board looks like a pad nobody trades.
///
/// 🔴 A SEPARATE NUMBER FROM `TAPE_MIN_USDC6`, NOT A RAISE OF IT. The tape says
/// what just happened, and a $2 swap did happen; the board says who is being
/// traded, which is the question the spammer was answering for everyone. Two
/// questions, two floors. One shared number would either hide real $1 to $4
/// trades from the tape or hand the board back to the spammer.
///
/// 🔴 MAGNITUDE ONLY. The two venues sign the dollar leg from OPPOSITE sides - v3
/// from the pool's, v4 from the swapper's, see lib/v4.ts - so a floor compared
/// against a signed figure would count every buy and drop every sell on one venue
/// and do the reverse on the other. `countsAsLastTrade` takes the absolute value
/// and reads no direction at all.
///
/// 🔴 IT IS A FLOOR ON DOLLARS, SO IT MAY ONLY EVER MEET A COMPOSED FIGURE.
/// Compared against a raw quote leg it did nothing at all on the five
/// ARGUS-quoted launches: one ARGUS is 1e18 base units, so a swap worth a
/// hundredth of a cent cleared a four-dollar floor by twelve orders of
/// magnitude, and the farming this rule exists to stop was wide open on exactly
/// the rows nobody was checking. `quoteOf` on the two reducers below is what
/// closes it.
export const LAST_TRADE_MIN_USDC6 = 4_000_000n;

/// Is this swap big enough to be a token's last trade?
///
/// Takes the DOLLAR figure signed or not - the v3 builder hands it a signed
/// composition and the v4 one a magnitude - and judges only its size. Zero is
/// under the floor, so the old "a swap that moved no dollars is not a trade"
/// drop is this rule's smallest case rather than a second rule beside it.
///
/// 🔴 NULL IS UNDER THE FLOOR, which is the only safe reading. Null means the
/// quote had no dollar price, so there is no figure to compare and no honest
/// way to call the pool freshly traded.
export function countsAsLastTrade(usdc6: bigint | null): boolean {
  if (usdc6 === null) return false;
  return (usdc6 < 0n ? -usdc6 : usdc6) >= LAST_TRADE_MIN_USDC6;
}

/// What a venue's swaps are quoted in, looked up by the venue key.
///
/// A FUNCTION RATHER THAN A MAP so the two reducers below can be handed a
/// closure over whatever the caller already holds - the board's quote map keyed
/// by quote ASSET, joined through each row's `quoteAsset` - without this file
/// knowing how that join is made. `undefined` and `null` mean the same thing
/// here and both mean "no dollar price": the row is dropped.
export type QuoteOf = (venue: string) => QuoteUsd | null | undefined;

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
/// label that still looked right.
///
/// SIZE STILL DECIDES, and since the owner's rule it decides more than zero: a
/// swap worth under `LAST_TRADE_MIN_USDC6` is skipped, buy or sell, which is what
/// stops a burst of tiny buys from pinning a token to the top of the board. The
/// size is read as a magnitude, so the sign still decides nothing.
///
/// 🔴 `quoteOf` IS WHAT MAKES THAT FLOOR MEAN FOUR DOLLARS. `decodePage` hands
/// back the pool's QUOTE leg in the quote's own base units, and this compared it
/// straight against the floor - correct on a 6dp USDC pool and meaningless on an
/// 18dp ARGUS one, where every swap passed. A pool whose quote has no dollar
/// price yields no last trade at all, which reads as a quiet pool rather than as
/// a freshly traded one, and is the honest end of "we cannot say".
///
/// Ties on block go to whichever swap `decodePage` listed later, which is log
/// order within the block, which is execution order. Two trades in one block are
/// the same second either way, so this only decides which timestamp is quoted.
export function newestTrades(
  decoded: Map<string, {block: number; tsSec: number | null; usdc6: bigint}[]>,
  quoteOf: QuoteOf
): Map<string, LastTrade> {
  const out = new Map<string, LastTrade>();
  for (const [pool, swaps] of decoded) {
    const quote = quoteOf(pool);
    if (!quote) continue;
    for (const s of swaps) {
      if (!countsAsLastTrade(tradeUsdc6(s.usdc6, quote))) continue;
      const held = out.get(pool);
      if (!held || s.block >= held.block) out.set(pool, {block: s.block, tsSec: s.tsSec});
    }
  }
  return out;
}

/// WHICH VENUE A ROW'S TRADES LIVE ON, as one string.
///
/// THE WALK AND THE PAGE MUST AGREE ON THIS OR THE FEATURE SILENTLY INVERTS, so
/// it is derived here once rather than written out at each call site - the same
/// discipline, and the same reason, as `launchStage` in lib/board.ts.
///
/// A v3 launch is keyed by its own pool address, which is what the logs are
/// addressed to. A v4 launch has NO POOL CONTRACT - every one of them emits from
/// the single PoolManager, and `pool` on the row is the zero address - so the
/// pool id is the only thing that tells them apart. Keying those by `pool` would
/// collapse every hooked launch on the board onto one entry, and the symptom
/// would be several tokens all quoting whichever of them traded last.
export function venueKey(e: {pool: string; poolId: string | null}): string {
  return (e.poolId ?? e.pool).toLowerCase();
}

/// The newest trade per pool out of one page of v4 logs.
///
/// PURE AND EXPORTED for the same reason `newestTrades` is: the orientation is
/// where this goes silently wrong, and a chain read cannot exercise it.
///
/// BUCKETED BY TOPIC, NOT BY ADDRESS, which is the whole difference from the v3
/// path. Every log in this answer comes from the same PoolManager, so
/// `log.address` identifies nothing; `decodeSwapLog` lifts the pool id out of
/// topics[1] and that is the key.
///
/// `readSwapLegs` owns the sign convention rather than this function reading the
/// words itself, and it is told the venue. 🔴 v4 SIGNS FROM THE SWAPPER'S SIDE,
/// not the pool's, which is the opposite of v3 and the opposite of what this
/// comment claimed until it was measured over 48 consecutive Arc swap pairs.
/// See lib/v4.ts, which pins a real pair. A swap worth under
/// `LAST_TRADE_MIN_USDC6` is skipped, matching the v3 rule; `quoteAmount` is
/// already a magnitude, so no direction is read to judge it.
///
/// 🔴 `quoteOf` FOR THE SAME REASON `newestTrades` TAKES ONE, and this is the
/// side it actually mattered on: every alt-quoted launch on the pad is a v4
/// launch, so before this the four-dollar floor was inert on exactly the five
/// rows quoted in an 18dp asset.
export function newestV4Trades(
  logs: RawLog[],
  tokenIsToken0: (poolId: string) => boolean | undefined,
  quoteOf: QuoteOf
): Map<string, LastTrade> {
  const out = new Map<string, LastTrade>();
  for (const lg of logs) {
    const d = decodeSwapLog(lg);
    if (!d) continue;
    const key = d.poolId.toLowerCase();
    // A pool the caller did not ask about is DROPPED rather than counted. The
    // topic filter already narrows this, but topic0 is unauthenticated and the
    // filter is only as good as the request; this is that filter restated over
    // the answer, exactly as decodePage does for the v3 side.
    const side = tokenIsToken0(key);
    if (side === undefined) continue;
    const legs = readSwapLegs(d.amount0, d.amount1, side, "v4");
    if (!countsAsLastTrade(tradeUsdc6(legs.quoteAmount, quoteOf(key)))) continue;
    const block = Number(BigInt(lg.blockNumber));
    const held = out.get(key);
    if (!held || block >= held.block) {
      out.set(key, {
        block,
        tsSec: lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
      });
    }
  }
  return out;
}

/// One tape row, from the parts both venues have in common.
///
/// ONE BUILDER FOR TWO DECODERS, so `side` cannot be read one way on the older
/// line and the other way on the hooked one. Getting the two legs out of a log
/// is genuinely different work per venue; deciding what a row MEANS is not, and
/// this is the whole of that decision.
/// 🔴 `quoteSigned` IS THE QUOTE LEG, NOT DOLLARS, and the sign is the only
/// thing read off it. Composing here would be wrong twice: the result is cached
/// per page, and the direction has to be readable without a price at all.
function tapeRow(
  venue: string,
  seq: number,
  block: number,
  tsSec: number | null,
  quoteSigned: bigint,
  token18: bigint
): TapeTrade {
  return {
    venue,
    // Quote into the pool is somebody buying. Free from the sign that is
    // already on the log; nothing is fetched to establish it.
    side: quoteSigned > 0n ? "buy" : "sell",
    quoteRaw: quoteSigned < 0n ? -quoteSigned : quoteSigned,
    token18,
    block,
    tsSec,
    seq,
  };
}

/// A decoded page of v3 swaps, kept whole instead of reduced to one row.
///
/// PURE AND EXPORTED for the same reason its neighbours are: the sign is where
/// this goes silently wrong, and a chain read cannot exercise it. A row that
/// classified backwards does not error, it prints BUY over a sell.
///
/// It takes what `decodePage` already returned - so nothing here decodes, filters
/// by pool, or reads an orientation a second time. Every drop this walk makes
/// (a stranger's log, a zero-dollar swap, a payload of the wrong shape) has
/// already happened upstream, and repeating any of them here would be a second
/// opinion about a question that has an answer.
///
/// `seq` is the index within the pool's own page, which is log order. Kept as an
/// identity rather than a rank; see {TapeTrade}.
export function tapeTradesFrom(decoded: Map<string, WindowSwap[]>): Map<string, TapeTrade[]> {
  const out = new Map<string, TapeTrade[]>();
  for (const [venue, swaps] of decoded) {
    out.set(
      venue,
      swaps.map((s, i) => tapeRow(venue, i, s.block, s.tsSec, s.usdc6, s.token18))
    );
  }
  return out;
}

/// The same thing for a page of v4 logs.
///
/// 🔴 IT READS `tokenIsToken0`, THE SAME MAP `newestV4Trades` READS, and that is
/// why it exists at all rather than routing through `decodeV4Page`. That decoder
/// wants the INVERSE orientation, and this file's walk holds the v4 side only in
/// the token-first form - so reaching it would mean negating a boolean at a call
/// site far from the launch record it came from, which is the one move this
/// module's header spends a paragraph forbidding. A negation that goes missing
/// does not throw; it reads the token leg as the dollar leg, and the tape prints
/// a nine-figure size in dollars and calls every buy a sell.
///
/// The drops match `newestV4Trades` line for line EXCEPT ON SIZE. Both drop a
/// stranger's pool, a log that is not a Swap and a zero quote leg; only
/// `newestV4Trades` drops the band under `LAST_TRADE_MIN_USDC6`. So a $2 swap is
/// on the tape and deliberately absent from the board's recency reading - the
/// owner's rule, not drift - while nothing the board counts is dropped here.
export function v4TapeTrades(
  logs: RawLog[],
  tokenIsToken0: (poolId: string) => boolean | undefined
): Map<string, TapeTrade[]> {
  const out = new Map<string, TapeTrade[]>();
  for (const lg of logs) {
    const d = decodeSwapLog(lg);
    if (!d) continue;
    const key = d.poolId.toLowerCase();
    const side = tokenIsToken0(key);
    if (side === undefined) continue;
    const legs = readSwapLegs(d.amount0, d.amount1, side, "v4");
    if (legs.quoteAmount === 0n) continue;
    const list = out.get(key) ?? [];
    list.push(
      tapeRow(
        key,
        list.length,
        Number(BigInt(lg.blockNumber)),
        lg.blockTimestamp ? Number(BigInt(lg.blockTimestamp)) : null,
        // `readSwapLegs` hands back magnitudes, so the sign is put back from the
        // direction it already decided. Not re-read off the raw words: that
        // would be a second opinion about the orientation, and the two would
        // disagree on exactly the pools that sort the other side of USDC.
        legs.isBuy ? legs.quoteAmount : -legs.quoteAmount,
        legs.tokenAmount
      )
    );
    out.set(key, list);
  }
  return out;
}

/// The smallest dollar figure the TAPE will print, in USDC's own base units.
///
/// 🔴 SIX DECIMALS, NOT EIGHTEEN. A dollar is 1_000_000 here and never 1e18.
/// Retyping it as 1e18 does not error and does not empty the tape in any way a
/// reader could see: it raises the floor to a trillion dollars and the strip
/// simply goes quiet, which looks exactly like a pad nobody is trading. That
/// slip has shipped in this repo before, which is why the number is a named
/// constant with this paragraph attached rather than a literal at a call site.
///
/// 🔴 THE OTHER HALF OF THAT RULE IS THAT THE THING IT IS COMPARED AGAINST MUST
/// ALSO BE 6dp DOLLARS. It used to meet a raw quote leg, which IS 6dp on a USDC
/// pool and is 18dp on an ARGUS one, so the floor silently moved by 1e12 per
/// row rather than per constant. {aboveTapeDust} now takes a composed figure
/// and the type says so.
///
/// ONE DOLLAR, BECAUSE THAT IS EXACTLY THE BAND THAT RENDERED AS "<$1".
/// `formatCompactUsd` in lib/arc.ts prints the literal string "<$1" for
/// 0 < n < 1 and "$1" at n === 1, so `>= TAPE_MIN_USDC6` is the precise
/// complement of the range that produced the rows this drop exists to remove.
/// Measured on the live board before the change: 2 of 19 rows on `/` were in
/// that band, both of them sub-cent swaps wearing a full-size row.
export const TAPE_MIN_USDC6 = 1_000_000n;

/// Is this row worth a row? The tape's dust rule, as one predicate.
///
/// 🔴 IT MAY ONLY EVER BE APPLIED TO THE TAPE. The board has its own floor,
/// `LAST_TRADE_MIN_USDC6`, which is higher and sits somewhere else, and the two
/// must not be merged in either direction. Three places in this file look like
/// they would take this one and must not:
///
///   `newestTrades` / `newestV4Trades`  These build `byVenue`, which is what
///     `byLastTrade` orders the board with and what `lastTradeLabel` prints.
///     They take the BOARD's floor, through `countsAsLastTrade`, and only that
///     one. A swap between the two floors, $1 to $4, is deliberately on the tape
///     and not the board's last trade; that disagreement is the owner's rule.
///
///   `tapeTradesFrom` / `v4TapeTrades`  The per-venue builders. They keep every
///     non-zero swap, so each size rule lives at exactly one site: the board's
///     in the reducers beside them, the tape's at the return of `readLastTrades`.
///
///   `orderTape`  Pure sort plus the completeness floor, and both are exercised
///     by tests that build rows with a nominal amount. The rule sits at its one
///     call site instead, which is the same step of the same pipeline.
///
/// A ROW THIS DROPS STILL COSTS ITS SLOT IN THE PER-PAGE CACHE, and that is the
/// one visible cost of putting the rule this late. `readLastTrades` keeps the
/// newest `PER_PAGE_KEEP` rows per pool per page, and that slice runs on the
/// unfiltered list, so a pool that took 40 sub-dollar swaps in one page can push
/// a real trade out of the cache before this ever sees it. Filtering in the tape
/// builders would fix it. It used to be barred because it would have left the
/// tape and the board disagreeing about whether a pool traded at all; now that
/// the board's floor is above this one, a swap under a dollar is on neither, so
/// that reason is gone. It was left alone in the $4 change only because that
/// change was about the board.
///
/// 🔴 IT TAKES A {PricedTrade}, WHICH IS THE WHOLE POINT OF THAT TYPE. The
/// argument used to be `{usdc6: bigint}` and a `TapeTrade` satisfied it, so the
/// raw quote leg met a dollar floor with nothing to say it should not.
export function aboveTapeDust(t: Pick<PricedTrade, "usdc6">): boolean {
  return t.usdc6 >= TAPE_MIN_USDC6;
}

/// The newest `limit` trades across the whole pad, newest first.
///
/// 🔴 `fromBlock` IS NOT A WINDOW, IT IS A COMPLETENESS FLOOR, and dropping it
/// would make this function lie rather than merely show less. `readLastTrades`
/// walks backwards and REMOVES a pool from the request the moment that pool
/// answers, so the second page is fetched only for pools that were silent on the
/// first. A list assembled across every page is therefore "every trade on the
/// newest page, plus a sample from below it biased towards whatever was quiet" -
/// which renders as an ordinary tape and is not one. Below the floor the answer
/// is incomplete, so below the floor there is no answer.
///
/// It is the same argument `LOOKBACK_BLOCKS` makes one screen up: a claim that
/// is true most of the time and false at a page boundary is not true.
///
/// PURE AND EXPORTED because the sort is the other place this goes quietly
/// wrong. Newest first means DESCENDING, and an ascending sort does not error -
/// it prints the oldest trade on the pad in the position a reader reads as "just
/// now".
///
/// IT DOES NOT APPLY THE DUST RULE. The floor here is about COMPLETENESS - which
/// blocks the walk can vouch for - and the size of a trade has nothing to do
/// with that. `aboveTapeDust` is the size rule and it is applied at this
/// function's one call site, one step above; keeping the two apart is what lets
/// each say what it is for.
///
/// GENERIC OVER THE ROW, because ordering reads `block` and `seq` and nothing
/// else. Its caller hands it {PricedTrade}s and gets {PricedTrade}s back, so
/// the dollar figure survives the sort without this function knowing there is
/// one.
export function orderTape<T extends {block: number; seq: number}>(
  trades: T[],
  fromBlock: number,
  limit: number
): T[] {
  return trades
    .filter((t) => t.block >= fromBlock)
    .sort((a, b) => b.block - a.block || b.seq - a.seq)
    .slice(0, Math.max(0, limit));
}

/// Order two board rows by how recently each was TRADED, newest first.
///
/// The wording matters and used to be wrong here. This file once ranked buys
/// only; it ranks every trade now - `newestTrades` skips a swap whose quote leg
/// is zero and keeps the rest - and this comment was the last place still saying
/// "bought", which is how a reader ends up concluding the filter is the thing
/// that drifted rather than the prose.
///
/// PURE AND EXPORTED because it is the half of this feature a chain read cannot
/// exercise: the comparator has to put a token that has not traded LAST rather
/// than first, and a null block sorted naively does exactly the wrong thing -
/// read as a zero it lands at the back by luck, and subtracted against a number
/// it yields NaN and leaves the array in whatever order the engine's sort
/// happened to touch it in.
///
/// A null is "no trade inside the lookback", never "never traded": this walk did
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

/// How long ago one tape row happened, in both of the cases it has.
///
/// PURE, and a function rather than a ternary at the call site for the same
/// reason `lastTradeLabel` is: the second case has to SAY it is a second case. A
/// log that arrived without `blockTimestamp` has its age reconstructed from the
/// block distance at Arc's measured mean cadence, which drifts with block time,
/// and a guessed clock rendered as a real one is worse than an absent one. Both
/// known Arc endpoints send the field, so this is the path a proxy in front of
/// one would take rather than the ordinary one.
export function tradeAgeLabel(
  t: {block: number; tsSec: number | null},
  at: {nowSec: number; nowBlock: number}
): string {
  if (t.tsSec !== null) return formatAge(t.tsSec, at.nowSec);
  const estSec = at.nowSec - Math.round((at.nowBlock - t.block) * BLOCK_SECONDS);
  return `about ${formatAge(estSec, at.nowSec)}`;
}

/// A span of chain, as a phrase, FLOORED.
///
/// Floored in every unit for the reason the whole of this file is floored: the
/// number ends up in a sentence claiming what was actually looked at, and a
/// rounded-up span claims coverage the walk did not have. 119 seconds is one
/// minute here, never two.
///
/// Under a minute is its own string rather than "0m", which reads as a bug. It
/// is reachable and not rare-in-principle: the tape's floor is a page boundary
/// on an absolute grid, so head sits one block above it roughly once every
/// 9,000 blocks.
export function formatSpan(secs: number): string {
  if (secs < 60) return "<1m";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/// The board's last-buy reading, or the fact that there is not one.
export type LastTrades = {
  /// Keyed by VENUE, lowercased - see `venueKey`. A v3 launch keys on its pool
  /// address and a v4 launch on its pool id, because every v4 launch shares one
  /// PoolManager and keying those by address would collapse them onto a single
  /// entry. A venue absent from the map had no trade of at least
  /// `LAST_TRADE_MIN_USDC6` inside the lookback - smaller swaps may still be on
  /// the tape - and it is not a claim that the token has never traded.
  byVenue: Map<string, LastTrade>;
  /// Every trade the walk saw inside the span it can vouch for that moved at
  /// least `TAPE_MIN_USDC6`, newest first, capped at `RECENT_MAX`.
  ///
  /// 🔴 EMPTY IS A REAL ANSWER AND IT IS NO LONGER "NOTHING TRADED". Since the
  /// dust rule it is "nothing over a dollar traded", which is a weaker claim,
  /// and the strip has to word it that way - a pad taking sub-cent swaps and
  /// printing "no trades" would be saying something false about the pad. See
  /// {Note} in components/TradeTape.tsx.
  ///
  /// It is the same logs `byVenue` is built from, kept instead of discarded. The
  /// two are different questions about one fetch - "when did each token last
  /// move" and "what just happened on the pad" - and neither costs the other
  /// anything.
  ///
  /// 🔴 {PricedTrade}, SO EVERY ROW CARRIES DOLLARS RATHER THAN A QUOTE LEG.
  /// The composition happens at the end of the walk, against the quote prices
  /// this render read, and a row whose quote had no dollar price never gets
  /// here. See {pricedRows}.
  recent: PricedTrade[];
  /// 🔴 THE SPAN `recent` COVERS, WHICH IS NOT `lookbackLabel` AND IS USUALLY
  /// MUCH SHORTER. Do not print the other one over this list.
  ///
  /// `lookbackLabel` is a promise about `byVenue`: for ANY ONE pool, the walk
  /// looked back that far. `recent` is a claim about the pad as a whole, and it
  /// can only be made over blocks where EVERY pool was asked - which is the
  /// newest page, because the walk drops a pool from the request as soon as that
  /// pool answers. See `orderTape`.
  ///
  /// It varies, between under a minute and about 76 minutes, because the page
  /// grid is absolute and head sits at an arbitrary offset inside the newest
  /// page. Carried as a string built by the walk that did the looking, so a
  /// caller cannot compute a longer one.
  recentSpanLabel: string;
  /// The floor itself, for anything that needs the block rather than the phrase.
  /// Zero when the walk asked about no pools at all.
  recentFromBlock: number;
  /// The head block's timestamp, so ages are measured against the chain rather
  /// than against whatever the render server thinks the time is.
  nowSec: number;
  /// The head block itself, which is only ever used to ESTIMATE an age for a
  /// buy whose log arrived without a timestamp. Both known Arc endpoints send
  /// `blockTimestamp`, so this is the path a proxy in front of one would take.
  nowBlock: number;
  /// The span actually promised FOR `byVenue`, for the label. Carried rather
  /// than imported at the call site so the sentence and the walk cannot drift
  /// apart. Not the tape's span - see `recentSpanLabel`.
  lookbackLabel: string;
};

/// Put a dollar figure on every cached row, or drop it.
///
/// 🔴 IT RUNS AT THE END OF THE WALK AND NEVER INSIDE THE PAGE CACHE, and that
/// placement is the whole of the rule this file exists under. A sealed page is
/// cached for the life of the process and is never read again, so a dollar
/// figure stored in one would be the quote's price at whatever moment that page
/// was first fetched - hours or days old, silently, on rows that render as
/// current. Composing here means every printed figure is a SPOT conversion done
/// in the render that prints it, which is the one conversion lib/quotePricing.ts
/// permits. See its header: a recent trade may be converted at today's rate; a
/// series may not.
///
/// PURE AND EXPORTED, because "drops the unpriceable row" is a decision worth
/// asserting rather than a line inside a network walk.
export function pricedRows(rows: readonly TapeTrade[], quoteOf: QuoteOf): PricedTrade[] {
  const out: PricedTrade[] = [];
  for (const t of rows) {
    const usdc6 = tradeUsdc6(t.quoteRaw, quoteOf(t.venue));
    // NO DOLLAR FIGURE, NO ROW. The alternative is printing the quote leg with
    // a dollar sign on it, which is the defect, or printing an amount with no
    // unit, which is worse on a strip whose every other row is money. The board
    // makes this unreachable - it drops an unpriceable launch before the walk
    // is ever called - so this is the backstop and not the ordinary path.
    if (usdc6 === null) continue;
    out.push({...t, usdc6});
  }
  return out;
}

/// Walk backwards from head until every pool has a last trade - a swap that
/// passes `countsAsLastTrade` - or the lookback runs out.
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
export async function readLastTrades(
  entries: BoardEntry[],
  /// WHAT EACH QUOTE ASSET IS WORTH, keyed by LOWERCASED quote address. This is
  /// `Board.quotes` verbatim, and it is REQUIRED rather than optional on
  /// purpose: a default of "assume dollars" is exactly the assumption that put
  /// "over $1,000T" on the live board, and an optional parameter is a default
  /// waiting to be taken.
  quotes: ReadonlyMap<string, QuoteUsd | null>
): Promise<LastTrades | null> {
  /// Orientation from the Portal's own launch record, matching lib/padStats.ts
  /// line for line. `tokenIsToken0` false means USDC is token0. Inferring it by
  /// sorting the two addresses agrees today and stops agreeing the day the quote
  /// asset moves, and the failure is silent: the token leg would be read as the
  /// dollar leg and every buy would classify as a sell.
  /// TWO ORIENTATION MAPS, AND THEY ARE INVERSES OF EACH OTHER ON PURPOSE.
  /// `decodePage` on the v3 side wants to know whether USDC is token0;
  /// `readSwapLegs` on the v4 side wants to know whether the TOKEN is. Storing
  /// one and negating it at the far call site is exactly how the two paths would
  /// end up disagreeing, and neither failure throws: each simply reads the token
  /// leg as the dollar leg and back again.
  const usdcIsToken0 = new Map<string, boolean>();
  const tokenIsToken0 = new Map<string, boolean>();
  /// v3 only: the pool contract the logs are addressed to.
  const address = new Map<string, Address>();
  /// v4 only: the pool id that identifies the row inside the PoolManager's logs.
  const poolIds = new Map<string, `0x${string}`>();
  /// 🔴 THE VENUE'S QUOTE PRICE, JOINED ONCE, HERE. Both size floors and every
  /// printed figure below read it, and joining it at each of those call sites
  /// instead is how two of them would end up disagreeing about what a row is
  /// worth. The join is the row's own `quoteAsset` against the board's map,
  /// lowercased on both sides.
  const quoteByVenue = new Map<string, QuoteUsd>();

  for (const e of entries) {
    const key = venueKey(e);
    const quote = quotes.get(e.quoteAsset.toLowerCase()) ?? null;
    // A VENUE WITH NO PRICEABLE QUOTE IS NEVER ASKED ABOUT. Not asked, rather
    // than asked and then filtered: there is nothing honest this walk could do
    // with the answer. Both of its outputs are dollars - a four-dollar floor
    // and a printed figure - and neither exists without a quote price. The
    // board already drops such a launch into `Board.unpriced` before building a
    // row, so an entry reaching here without one is a caller that passed a
    // different map than the one the board priced with.
    if (!quote) continue;
    quoteByVenue.set(key, quote);
    if (e.poolId) {
      // HOOKED. There is no pool contract to address logs to - `e.pool` is the
      // zero address by construction - so this row is reached by topic on the
      // PoolManager instead. Skipping it, which is what this function used to do
      // by falling through the zero-address guard below, is what made every v4
      // launch report "no trade" however much it was trading.
      poolIds.set(key, e.poolId);
      tokenIsToken0.set(key, e.tokenIsToken0);
      continue;
    }
    // A hookless launch whose pool came back as the zero address is not a pool.
    // Asking an endpoint for logs at 0x0 gets the whole request refused rather
    // than an empty answer, which would null this reading for every other token
    // too - the same filter lib/padStats.ts applies before its own walk. It is
    // reached only when `poolId` is null, so it no longer swallows the v4 rows
    // it was never meant to judge.
    if (/^0x0{40}$/i.test(e.pool)) continue;
    usdcIsToken0.set(key, !e.tokenIsToken0);
    address.set(key, e.pool);
  }

  /// The join above, as the one function every size rule and every figure below
  /// reads. `quoteByVenue` is complete over the venues that are asked about, so
  /// a miss here is a pool nobody asked for and reads as unpriceable.
  const quoteOf: QuoteOf = (venue) => quoteByVenue.get(venue) ?? null;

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

  const byVenue = new Map<string, LastTrade>();
  // No pools to ask is not a failure. An empty board is an empty answer, and the
  // head read above is what makes even that carry a real `nowSec`.
  let pending = [...usdcIsToken0.keys(), ...poolIds.keys()];

  /// Every tape row read on any page, unfiltered. The completeness floor and the
  /// dust rule are both applied where this is read, at the return below.
  const seen: TapeTrade[] = [];
  const venueCount = pending.length;
  /// 🔴 THE DEEPEST PAGE ON WHICH EVERY VENUE WAS ASKED, as an index, or -1 for
  /// none. It is what makes the tape a statement about the pad rather than about
  /// whatever happened to be quiet.
  ///
  /// TESTED ON `pending`, NOT ON `missing`. `pending` is who this page is asked
  /// ABOUT; `missing` is who it is FETCHED for, and a page already in the cache
  /// has an empty `missing` while still being fully covered. Reading the wrong
  /// one collapses the floor to the newest page on the second render of a cached
  /// page and empties the tape for no reason a reader could see.
  ///
  /// What makes `pending` SUFFICIENT rather than merely more generous: a cache
  /// miss re-fetches, it never skips. An expired open page and an evicted sealed
  /// one both land back in `missing` and are read again, so a venue in `pending`
  /// has this page's answer either way. The only thing that removes a venue is
  /// an answer, which is what the count is measuring.
  ///
  /// `pending` only ever shrinks, so this is the count of leading full pages
  /// minus one. On a lively pad that is page 0 and nothing more. On a silent pad
  /// nobody answers, `pending` stays whole, and the floor extends by itself -
  /// which is the case that needed the wider span.
  let coveredThrough = -1;

  const topPage = head.block / PAGE_BLOCKS;
  for (let i = 0; i < MAX_PAGES && pending.length > 0; i++) {
    const page = topPage - BigInt(i);
    // AFTER the guard, not before. A page below the start of the chain is never
    // read, so counting it as covered would floor the tape at a block nothing
    // was ever fetched for and claim a span the walk did not look at.
    if (page < 0n) break;
    if (pending.length === venueCount) coveredThrough = i;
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
      // TWO REQUESTS AT MOST, AND ONLY THE ONES THAT HAVE WORK. The two venues
      // cannot share a filter: a v3 swap is emitted BY the pool and found by
      // address, a v4 swap is emitted by the one PoolManager and found by topic,
      // and the two events do not even share a topic0. So a board of only
      // hookless launches still costs exactly one request per page, as before,
      // and a mixed board costs two. Both are addressed to every unanswered pool
      // of their kind at once, so neither grows with the number of tokens.
      const missingV3 = missing.filter((p) => address.has(p));
      const missingV4 = missing.filter((p) => poolIds.has(p));
      const found = new Map<string, LastTrade>();
      /// The same logs, kept whole. Nothing below fetches to fill this.
      const rows = new Map<string, TapeTrade[]>();
      try {
        if (missingV3.length > 0) {
          const logs = await rpc<RawLog[]>("eth_getLogs", [
            {
              fromBlock: hex(lo),
              toBlock: hex(hi),
              address: missingV3.map((p) => address.get(p) ?? p),
              topics: [SWAP_TOPIC],
            },
          ]);
          // ONE DECODE, TWO READINGS. `newestTrades` reduces it to a row per
          // pool for the board's order and `tapeTradesFrom` keeps the rest for
          // the tape; both read the same `decodePage` output, so the two can
          // never be built from pages that disagree.
          const decoded = decodePage(logs, (pool) => usdcIsToken0.get(pool));
          for (const [k, v] of newestTrades(decoded, quoteOf)) found.set(k, v);
          for (const [k, v] of tapeTradesFrom(decoded)) rows.set(k, v);
        }
        if (missingV4.length > 0) {
          // `swapLogFilter` builds this, rather than the topic being written out
          // here. The topic0 is a constant of somebody else's contract and the
          // two Portal lines have already diverged once on an event signature -
          // `TokenCreated` carries `bytes32 poolId` on the hooked line where the
          // older one carries `address pool` - which produced zero matches and
          // no error at all. One place owns each topic, and it has a test
          // against a real Arc log.
          const logs = await rpc<RawLog[]>("eth_getLogs", [
            swapLogFilter(
              missingV4.map((p) => poolIds.get(p)!),
              lo,
              hi
            ),
          ]);
          for (const [k, v] of newestV4Trades(logs, (id) => tokenIsToken0.get(id), quoteOf)) {
            found.set(k, v);
          }
          for (const [k, v] of v4TapeTrades(logs, (id) => tokenIsToken0.get(id))) {
            rows.set(k, v);
          }
        }
      } catch {
        return null;
      }
      const sealed = hiGrid + REORG_MARGIN <= head.block;
      // EVERY pool asked about gets an entry, including the ones with no logs.
      // Caching only the pools that traded would re-fetch a quiet pool's page on
      // every request, and a quiet pool is the case this walk spends the most on.
      for (const p of missing) {
        cacheSet(`${p}:${page}`, {
          buy: found.get(p) ?? null,
          // The NEWEST `PER_PAGE_KEEP`, so the slice takes from the end: logs
          // arrive oldest first. `seq` stays each row's original index, which is
          // what keeps a render key stable across a re-read that appended.
          trades: (rows.get(p) ?? []).slice(-PER_PAGE_KEEP),
          sealed,
          atMs: Date.now(),
        });
      }
    }

    const stillPending: string[] = [];
    for (const p of pending) {
      const entry = cacheGet(`${p}:${page}`);
      // Collected from the CACHE rather than from `rows`, so a page that was
      // already held contributes its trades too. Reading `rows` here would empty
      // the tape on any render that hit the cache while `byVenue`, which does
      // read the cache, stayed full - two answers from one fetch disagreeing
      // about whether the fetch happened.
      if (entry) seen.push(...entry.trades);
      if (entry?.buy) byVenue.set(p, entry.buy);
      else stillPending.push(p);
    }
    pending = stillPending;
  }

  // Below this block the walk stopped asking about pools that had already
  // answered, so a list crossing it is biased rather than short. -1 is "no page
  // was fully covered", which happens only when there were no pools to ask
  // about, and floors the tape at head so it renders empty rather than partial.
  const recentFromBlock =
    coveredThrough < 0 ? Number(head.block) : Number((topPage - BigInt(coveredThrough)) * PAGE_BLOCKS);

  return {
    byVenue,
    // 🔴 THE DUST DROP HAPPENS HERE AND NOWHERE ELSE IN THIS FILE, one step
    // before the sort. `seen` is read by this expression and by nothing else, so
    // this is the whole of the tape and none of the board: `byVenue` above was
    // built from `entry.buy`, which never passes through here, and its ordering
    // and its "last traded" sentence are untouched by what the strip shows. It
    // has its own, higher floor, applied in the reducers: `LAST_TRADE_MIN_USDC6`.
    // See `aboveTapeDust` for the three neighbouring places that must not take
    // this one.
    //
    // 🔴 PRICED FIRST, THEN FILTERED, AND THE ORDER IS THE FIX. `seen` holds
    // raw quote legs out of the page cache; the dust floor is a dollar and so
    // is what the strip prints, so the conversion has to happen before either.
    // Run the other way round the floor was comparing 18dp ARGUS against a 6dp
    // dollar and passed everything, and the strip printed the leg itself.
    recent: orderTape(pricedRows(seen, quoteOf).filter(aboveTapeDust), recentFromBlock, RECENT_MAX),
    // The floor's distance from head at Arc's measured cadence. An estimate, and
    // floored by `formatSpan` so it under-claims rather than over-claims.
    //
    // 🔴 CLAMPED AT THE BOARD'S OWN PROMISE, and the clamp is PRESENTATIONAL
    // rather than a correction to what was covered. On a pad where nothing
    // answered on any page the floor drops to the bottom page and the true span
    // reaches 2h 42m - honest about that walk, and it lands on a screen where
    // every row is simultaneously printing "No trade in the last 2h" from
    // `lookbackLabel`. A pad claiming a WIDER window for the whole board than
    // for any one token in it reads as one of the two being broken, and nothing
    // on screen can explain that neither is. Clamping only ever shortens the
    // claim, so it cannot make it false. The ordinary path is nowhere near it:
    // 1,288 blocks against 18,000.
    recentSpanLabel: formatSpan(
      Math.min((Number(head.block) - recentFromBlock) * BLOCK_SECONDS, LOOKBACK_SECS)
    ),
    recentFromBlock,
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
/// A pool whose only swaps in the window were under `LAST_TRADE_MIN_USDC6` lands
/// in that middle case too, on purpose: the owner asked that those not show as a
/// last trade, so they read and sort exactly like a quiet pool. The tape beside
/// the board still prints the ones over a dollar.
///
/// The third case, "about", is the log that arrived without its own timestamp.
/// The age is then the block distance at Arc's measured mean cadence, which is
/// an estimate and drifts with block time, so it says so. Both known Arc
/// endpoints send `blockTimestamp`, so this is the path a proxy in front of one
/// would take rather than the ordinary one.
export function lastTradeLabel(
  trade: LastTrade | null | undefined,
  at: {nowSec: number; nowBlock: number; lookbackLabel: string},
  /// 🔴 DROP THE "Last trade" PREFIX WHERE A COLUMN HEADER ALREADY SAYS IT.
  ///
  /// The card has no header, so it needs the words: "Last trade 51m ago" is the
  /// whole sentence there. In the table that same string sits under a `<th>`
  /// reading "Last trade", so every row repeats its own column name, and it is
  /// the widest cell on a nine column table that has to fit 1098px. Measured:
  /// the column was 201px of a 1408px natural width, and the table was clipping
  /// its own last column.
  ///
  /// A parameter rather than the caller slicing the prefix off the string,
  /// because "No trade in the last 2h" has no prefix to slice and a
  /// `.replace("Last trade ", "")` would silently do nothing to it while
  /// looking like it handled every case.
  bare = false
): string {
  if (!trade) return bare ? `None in the last ${at.lookbackLabel}` : `No trade in the last ${at.lookbackLabel}`;
  const lead = bare ? "" : "Last trade ";
  if (trade.tsSec !== null) return `${lead}${formatAge(trade.tsSec, at.nowSec)}`;
  const estSec = at.nowSec - Math.round((at.nowBlock - trade.block) * BLOCK_SECONDS);
  return `${lead}about ${formatAge(estSec, at.nowSec)}`;
}
