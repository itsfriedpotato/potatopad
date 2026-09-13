/// OHLCV candles for an Arc token, built from Uniswap v3 Swap events.
///
/// This file is the pure half: decoding, pricing, bucketing. Everything that
/// touches the network lives in app/api/candles/route.ts. The split is not
/// tidiness, it is so the bucketing rules can be unit tested without an RPC.
///
/// There is no indexer and no OHLCV API for Arc. GeckoTerminal does not cover
/// the chain, and GMGN sends x-frame-options SAMEORIGIN with its API behind
/// Cloudflare, so it is a link out and nothing else. Candles therefore come
/// from the only primary source there is: the pool's own Swap logs.

/// Uniswap v3 `Swap(address,address,int256,int256,uint160,uint128,int24)`.
export const SWAP_TOPIC =
  "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

/// The 6-decimal ERC-20 view of Arc's native USDC. Every pool the index carries
/// is a token against this.
export const USDC = "0x3600000000000000000000000000000000000000";

const Q96 = 2n ** 96n;

// ---------------------------------------------------------------------------
// Resolutions
//
// The keys are TradingView's resolution strings VERBATIM, because that is what
// the widget passes into getBars and subscribeBars: a trailing `S` means
// seconds, a bare integer means minutes (so "60" is an hour and "240" is four),
// and "1D" is a day. They are not a naming choice, they are a wire format, and
// inventing "5m" here would mean a translation table on the client that has to
// be kept in step with this one.
// ---------------------------------------------------------------------------

export const RESOLUTION_MS: Record<string, number> = {
  "1S": 1_000,
  "5S": 5_000,
  "1": 60_000,
  "5": 300_000,
  "15": 900_000,
  "60": 3_600_000,
  "240": 14_400_000,
  "1D": 86_400_000,
};

/// Accepts a resolution string and returns its bucket width in milliseconds.
///
/// Rejects anything not in the table rather than guessing. An unknown
/// resolution that silently became "1 minute" would draw a chart whose axis
/// disagrees with its own label, which is worse than an error the caller can
/// see. Case is normalised because TV emits "1D" but a hand-written URL is as
/// likely to say "1d".
export function parseResolution(raw: string | null | undefined): {key: string; ms: number} | null {
  if (!raw) return null;
  const key = raw.trim().toUpperCase();
  const ms = RESOLUTION_MS[key];
  return ms === undefined ? null : {key, ms};
}

/// Arc mines a block roughly every 0.506s, so a "1S" bucket is FINER than the
/// chain's own cadence. That is legal and it is not a bug, but it has a
/// consequence worth knowing before reading such a chart: several swaps in one
/// block share one timestamp exactly, so they collapse into a single candle
/// whose open and close are the first and last swap in log order. At 1S the
/// gaps between candles are mostly the chain not producing a block, not the
/// market going quiet.
export const BLOCK_SECONDS = 0.506;

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/// One 32-byte word read as a two's complement int256.
///
/// This is the single most dangerous line in the file. `amount0` and `amount1`
/// are SIGNED: a v3 swap pays one side in and takes the other out, so exactly
/// one of them is negative on every real trade. Reading them unsigned does not
/// throw and does not look wrong at a glance, it turns the negative side into a
/// number around 1.16e77, which then dominates any volume sum it lands in.
export function toInt256(word: string): bigint {
  const v = BigInt("0x" + word);
  return v >= 1n << 255n ? v - (1n << 256n) : v;
}

export type DecodedSwap = {
  amount0: bigint;
  amount1: bigint;
  /// The pool's sqrt price immediately AFTER this trade. This is what makes a
  /// Swap log self sufficient: the event states the resulting price, so nothing
  /// here has to go back and read the pool. Verified against the chain, the last
  /// swap's third word equals the pool's live slot0 sqrtPriceX96 exactly.
  sqrtPriceX96: bigint;
};

/// Split a Swap log's data blob into the three words that matter.
///
/// Layout is (int256 amount0, int256 amount1, uint160 sqrtPriceX96,
/// uint128 liquidity, int24 tick): five words, 320 hex characters. Anything
/// shorter is not this event whatever its topic claims, because topic0 is
/// unauthenticated and any contract on Arc can emit it carrying any payload.
///
/// sqrtPriceX96 is read UNSIGNED, unlike the two amounts before it. A uint160
/// never fills a 256-bit word, so a two's complement read of it would never trip
/// on real data and would be wrong in exactly the way nobody ever finds.
export function decodeSwap(data: string): DecodedSwap | null {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  if (hex.length < 320) return null;
  return {
    amount0: toInt256(hex.slice(0, 64)),
    amount1: toInt256(hex.slice(64, 128)),
    sqrtPriceX96: BigInt("0x" + hex.slice(128, 192)),
  };
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

/// USDC 6dp-units per whole token, scaled by 1e18. Divide by 1e24 for dollars.
///
/// 🔴 THE USDC IN THE NAME IS THE CALLER'S ASSUMPTION AND NOT THIS
/// EXPRESSION'S. There is no 6 and no 1e6 anywhere below: a Uniswap ratio is
/// QUOTE base units per TOKEN base unit whichever assets the pool holds, and
/// multiplying by `10**tokenDecimals` lifts the denominator to a whole token.
/// So this same function prices an ARGUS-quoted pool correctly, in ARGUS wei
/// rather than USDC 6dp units, and the token page's chart relies on exactly
/// that - see the `denom` prop on components/PriceSeriesChart.tsx, which is
/// what carries the unit the number itself does not. `quoteRawPerTokenX18` in
/// lib/quotePricing.ts is this expression with the general name.
///
/// Mirrors `usdcPerTokenX18` in contracts-ark/tools/arc-tokens.mjs and the copy
/// in app/api/live-prices/route.ts term for term, deliberately: a chart whose
/// candle close disagreed with the price printed above it, because the two used
/// formulas that merely agreed to a few decimals, reads as a broken chart.
///
/// The second argument is `usdcIsToken0`, and the name is the whole point.
/// (sqrtP/2^96)^2 is token1 per token0 in RAW units, so which side USDC sits on
/// decides whether it is inverted, and getting it backwards does not error, it
/// reports 1/p instead of p. Roughly one Arc token in five sorts below 0x3600
/// and flips, so a version of this that took `tokenIsToken0` and was called with
/// the same boolean would be silently wrong for a fifth of the chain.
export function usdcPerTokenX18(sqrtP: bigint, usdcIsToken0: boolean, decimals: number): bigint {
  if (sqrtP <= 0n) return 0n;
  const unit = 10n ** BigInt(decimals);
  if (usdcIsToken0) return (unit * 10n ** 18n * Q96 * Q96) / (sqrtP * sqrtP);
  return (sqrtP * sqrtP * unit * 10n ** 18n) / (Q96 * Q96);
}

/// Which side of the pool USDC is, derived from the addresses alone.
///
/// Sound because the v3 factory sorts token0 < token1 numerically, and the pools
/// this route charts are that token against USDC by construction. No RPC needed.
/// The cross-check script verifies it against a live pool.token0() call on both
/// sides of the flip rather than leaving it as an argument.
export function usdcIsToken0For(token: string): boolean {
  return BigInt(USDC) < BigInt(token.toLowerCase());
}

/// x1e24-scaled price to a plain dollar figure.
///
/// Done as a single Number division on purpose. A double carries about 16
/// significant digits, and these prices span roughly $2 down to $1e-9, which is
/// a range of magnitude, not of precision: every one of them has far fewer than
/// 16 significant digits of real information behind it. TradingView wants
/// numbers, so the conversion has to happen somewhere, and doing it once at the
/// edge keeps every comparison before this point exact bigint arithmetic.
export function usdFromX18(priceX18: bigint): number {
  return Number(priceX18) / 1e24;
}

export type PricedSwap = {
  /// Unix MILLISECONDS. Exact where the RPC returned `blockTimestamp` on the
  /// log, which both known Arc endpoints do.
  tMs: number;
  block: number;
  logIndex: number;
  /// USDC 6dp-units per whole token, x1e18. Kept as a bigint all the way through
  /// bucketing so high and low are exact comparisons.
  priceX18: bigint;
  /// The absolute USDC side of the trade, in 6dp units.
  volUsdc6: bigint;
  /// The absolute token side, in token wei.
  volToken: bigint;
};

export type PriceSwapsResult = {
  points: PricedSwap[];
  /// Swaps whose data blob was too short or whose price was zero.
  skipped: number;
  /// Swaps where amount0 and amount1 carried the SAME sign while both were
  /// non-zero. A v3 swap pays one side in and one out, so this can only mean the
  /// int256 decode above is wrong, and if it is then every candle built here is
  /// nonsense. The indexer raises the same alarm on the same quantity. It is
  /// surfaced in the API response rather than logged, because a number nobody
  /// reads is not a check.
  signViolations: number;
};

export type RawSwapLog = {
  data: string;
  blockNumber: string | number;
  logIndex?: string | number;
  /// Unix SECONDS as a hex quantity, when the endpoint supplies it.
  blockTimestamp?: string;
};

const num = (v: string | number | undefined): number =>
  typeof v === "number" ? v : v === undefined ? 0 : Number(v);

/// Decode and price a pool's Swap logs.
///
/// `timeForBlock` is injected rather than read here so the caller owns where a
/// timestamp comes from: the log itself on both known Arc endpoints, and an
/// explicit block read on one that omits `blockTimestamp`. Returning null for a
/// block drops that swap rather than inventing a time for it.
export function priceSwaps(
  logs: RawSwapLog[],
  opts: {usdcIsToken0: boolean; decimals: number; timeForBlock: (block: number) => number | null}
): PriceSwapsResult {
  const points: PricedSwap[] = [];
  let skipped = 0;
  let signViolations = 0;

  for (const log of logs) {
    const d = decodeSwap(log.data ?? "");
    if (!d) {
      skipped++;
      continue;
    }
    if (d.amount0 !== 0n && d.amount1 !== 0n && d.amount0 > 0n === d.amount1 > 0n) {
      signViolations++;
    }
    const priceX18 = usdcPerTokenX18(d.sqrtPriceX96, opts.usdcIsToken0, opts.decimals);
    if (priceX18 === 0n) {
      skipped++;
      continue;
    }
    const block = num(log.blockNumber);
    const tSec = timestampOf(log, opts.timeForBlock, block);
    if (tSec === null) {
      skipped++;
      continue;
    }
    const usdcRaw = opts.usdcIsToken0 ? d.amount0 : d.amount1;
    const tokenRaw = opts.usdcIsToken0 ? d.amount1 : d.amount0;
    points.push({
      tMs: tSec * 1000,
      block,
      logIndex: num(log.logIndex),
      priceX18,
      volUsdc6: usdcRaw < 0n ? -usdcRaw : usdcRaw,
      volToken: tokenRaw < 0n ? -tokenRaw : tokenRaw,
    });
  }

  return {points, skipped, signViolations};
}

function timestampOf(
  log: RawSwapLog,
  timeForBlock: (block: number) => number | null,
  block: number
): number | null {
  if (typeof log.blockTimestamp === "string" && log.blockTimestamp.length > 2) {
    const t = Number(BigInt(log.blockTimestamp));
    if (Number.isFinite(t) && t > 0) return t;
  }
  return timeForBlock(block);
}

// ---------------------------------------------------------------------------
// Bucketing
// ---------------------------------------------------------------------------

export type Candle = {
  /// Bucket START, unix MILLISECONDS.
  ///
  /// Milliseconds because that is what TradingView's Bar.time is, while the
  /// getBars `from`/`to` it hands the datafeed are unix SECONDS. That asymmetry
  /// is inside TradingView's own contract, it is easy to get backwards, and
  /// getting it backwards puts every bar in 1970 or in the year 57000 rather
  /// than raising anything. The API query string follows TradingView and takes
  /// seconds; this field follows TradingView and emits milliseconds.
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /// Volume in DOLLARS, the absolute USDC side of every swap in the bucket.
  v: number;
  /// Volume in whole tokens.
  vt: number;
  /// Swap count. Not part of TradingView's Bar, and carried anyway: a candle
  /// built from one trade and a candle built from four hundred look identical
  /// on a chart, and the difference is most of what a reader wants to know
  /// about a thin pool.
  n: number;
};

export function bucketStart(tMs: number, resMs: number): number {
  return Math.floor(tMs / resMs) * resMs;
}

/// The first bucket boundary at or after `tMs`: the oldest bucket a window
/// starting at `tMs` can report WHOLE.
///
/// A window's lower edge arrives wherever the caller put it, and TradingView's
/// first getBars call anchors `to` to the current second, so its `from` is an
/// arbitrary second too. Filtering swaps on that raw value still yields the
/// bucket containing it, built only from the swaps after it: the same `t` as a
/// whole bucket, but an open that is the first trade after the edge rather than
/// the bucket's first trade, with high, low and volume short by the same swaps.
///
/// Returning the boundary instead means that bucket is withheld rather than
/// drawn partial. A candle that misstates its own open is the same class of
/// defect as a candle for a period that never traded, and this file refuses to
/// draw the second one.
///
/// What withholding costs depends on the caller, and only the first half of
/// this is guaranteed here. Guaranteed: the bucket is never published wrong,
/// and an edge already on the grid is returned unchanged, so this is a no-op
/// whenever the caller aligns. Not guaranteed, because it is the caller's
/// behaviour and not this function's: that the bucket is seen at all. A caller
/// paging backwards with an exclusive upper bound set to the oldest bar it
/// holds does reach it, and builds it whole from a lower edge far enough below
/// to contain every swap in it. That is the TradingView pattern and it was
/// verified against the live route on 2026-08-30. A caller that asks once, with
/// an unaligned edge, and never pages, simply does not see that bucket.
export function firstWholeBucket(tMs: number, resMs: number): number {
  if (resMs <= 0) return tMs;
  return Math.ceil(tMs / resMs) * resMs;
}

/// Fold priced swaps into OHLCV buckets.
///
/// Open is the FIRST swap in the bucket, close the LAST, high and low the
/// extremes, volume the sum. Ordering is by (block, logIndex), which is the
/// order the chain actually executed them in: up to three swaps can share a
/// block, and on Arc they share a timestamp exactly, so sorting by time alone
/// leaves the open and close of a busy bucket down to the sort's stability.
///
/// A bucket with no swaps produces NO candle. It is not forward filled to a flat
/// bar at the previous close, and this is the one rule here worth defending: a
/// flat bar is a drawing of a trade that did not happen, and on a pool that
/// trades a few times an hour, forward filling turns a chart that honestly shows
/// nothing happening into an unbroken line that reads as a stable price. The
/// consumer should set TradingView's `has_empty_bars: false` so the widget
/// renders the gaps rather than closing them itself.
///
/// Open is likewise NOT pinned to the previous candle's close. Between two
/// candles here there is a real gap in time with no trades in it, so the two
/// prices are simply the last trade before and the first trade after, and
/// stitching them would assert continuity across a period nothing was traded.
export function buildCandles(points: PricedSwap[], resMs: number, decimals: number): Candle[] {
  if (resMs <= 0 || points.length === 0) return [];

  const ordered = [...points].sort((a, b) =>
    a.block !== b.block ? a.block - b.block : a.logIndex - b.logIndex
  );

  type Acc = {t: number; o: bigint; h: bigint; l: bigint; c: bigint; v: bigint; vt: bigint; n: number};
  const acc = new Map<number, Acc>();

  for (const p of ordered) {
    const t = bucketStart(p.tMs, resMs);
    const cur = acc.get(t);
    if (!cur) {
      acc.set(t, {
        t,
        o: p.priceX18,
        h: p.priceX18,
        l: p.priceX18,
        c: p.priceX18,
        v: p.volUsdc6,
        vt: p.volToken,
        n: 1,
      });
      continue;
    }
    if (p.priceX18 > cur.h) cur.h = p.priceX18;
    if (p.priceX18 < cur.l) cur.l = p.priceX18;
    cur.c = p.priceX18;
    cur.v += p.volUsdc6;
    cur.vt += p.volToken;
    cur.n++;
  }

  // Token volume is divided at the very end, once per bucket, so the sum stays
  // exact bigint arithmetic. `10 ** 18` is not representable exactly as a double
  // but it is the nearest double to it, and the quantity being produced is a
  // display figure with far fewer significant digits than that costs.
  const unit = 10 ** decimals;
  return [...acc.values()]
    .sort((a, b) => a.t - b.t)
    .map((a) => ({
      t: a.t,
      o: usdFromX18(a.o),
      h: usdFromX18(a.h),
      l: usdFromX18(a.l),
      c: usdFromX18(a.c),
      v: Number(a.v) / 1e6,
      vt: Number(a.vt) / unit,
      n: a.n,
    }));
}

// ---------------------------------------------------------------------------
// Block timestamps, for an endpoint that does not put them on the log
// ---------------------------------------------------------------------------

/// Piecewise linear timestamp for a block, between exactly known anchors.
///
/// NOT the primary path and not currently reached on Arc. Both endpoints tested
/// (rpc.arc-scan.org and arc-mainnet-rpc.baracat.meme) return `blockTimestamp`
/// on every log from eth_getLogs, and it was checked against
/// eth_getBlockByNumber on the same block and matched exactly, so the time axis
/// this route serves is measured, not inferred. This exists so a proxy or an
/// older node that omits the field degrades to an approximate axis instead of an
/// empty chart, and so the response can say which of the two it got.
///
/// Error bound: linear between two anchors b0 and b1, the worst error is the
/// largest deviation of real block cadence from the average across that span.
/// Arc's cadence is ~0.506s, so an anchor gap of G blocks admits an error of
/// roughly G x (cadence jitter), and the caller keeps G small by anchoring on
/// every distinct block it can afford to read. With anchors at both ends of a
/// 9,000-block page and nothing between, the bound is the page's own duration
/// times the jitter fraction, which is why the route reports the largest gap it
/// actually used rather than a single reassuring number.
///
/// Anchors must be sorted ascending by block. Outside the anchor range this
/// EXTRAPOLATES at the nearest segment's cadence, which is strictly worse than
/// interpolation, so the route arranges for the range to be covered.
export function interpolateBlockTime(
  block: number,
  anchors: {block: number; tSec: number}[]
): number | null {
  if (anchors.length === 0) return null;
  if (anchors.length === 1) return anchors[0].tSec;

  let lo = 0;
  let hi = anchors.length - 1;
  if (block <= anchors[0].block) {
    hi = 1;
    lo = 0;
  } else if (block >= anchors[hi].block) {
    lo = hi - 1;
  } else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid].block <= block) lo = mid;
      else hi = mid;
    }
  }
  const a = anchors[lo];
  const b = anchors[hi];
  if (b.block === a.block) return a.tSec;
  const cadence = (b.tSec - a.tSec) / (b.block - a.block);
  return Math.round(a.tSec + (block - a.block) * cadence);
}

/// Largest gap in blocks between consecutive anchors, which is the number the
/// error bound above is a function of. Reported so nobody has to take the axis
/// on trust.
export function maxAnchorGap(anchors: {block: number}[]): number {
  let g = 0;
  for (let i = 1; i < anchors.length; i++) {
    const d = anchors[i].block - anchors[i - 1].block;
    if (d > g) g = d;
  }
  return g;
}
