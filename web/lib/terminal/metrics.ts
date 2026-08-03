/**
 * Pure math for the pool page's "position-decision" metrics panel
 * (TerminalMetrics). Everything here is derived from data the app already
 * serves — hourly candles (/api/terminal/ohlcv) and the liquidity histogram
 * (/api/terminal/liquidity) — so the panel never invents a number it cannot
 * back with real data. Metrics that would need an on-chain event indexer we do
 * not have (net deposits, LP counts, opens/closes) are NOT computed here; the
 * component flags them as unavailable instead of faking them.
 *
 * Kept as standalone pure functions so the formulas are self-reviewable and the
 * money-path helpers (amountsForLiquidity / sqrtRatioAtTick) are reused, never
 * reimplemented.
 */

import { formatUnits } from "viem";
import { sqrtRatioAtTick } from "@/lib/lp";
import { amountsForLiquidity } from "@/lib/terminal/mintMath";
import type { Candle, PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** ln(1.0001): 1 tick = a 0.01% price step. Used to size a price band in ticks. */
const LN_TICK = Math.log(1.0001);
/** Hours in a (crypto-market) year, for annualizing an hourly stdev: 24 * 365. */
const HOURS_PER_YEAR = 24 * 365;

// ----------------------------------------------------------------------------
// Volatility
// ----------------------------------------------------------------------------

export interface VolatilityResult {
  /** Stdev of hourly log returns, as a percent (e.g. 2.14 == 2.14%/hour). */
  hourlyPct: number;
  /** hourlyPct scaled by sqrt(24*365) — a rough annualized figure, in percent. */
  annualPct: number;
  /** How many log returns actually went into the estimate (window truth). */
  samples: number;
}

/**
 * Realized volatility from hourly candle closes: the sample standard deviation
 * of log returns r_i = ln(close_i / close_{i-1}).
 *
 * The closes are the pool's BASE/QUOTE price (candles are base priced in quote),
 * so this is the volatility of the pair ratio — the thing impermanent loss
 * tracks — NOT a USD volatility. Because a log return differences out any
 * constant multiplier, the fixed quote->USD factor drops out, so the number is
 * the same whether you think in quote or (roughly) USD terms.
 *
 * Uses at most `maxWindow` most-recent candles (default 168 == 7 days hourly).
 * Returns null if there is not enough data to estimate a stdev.
 */
export function computeVolatility(candles: Candle[] | null | undefined, maxWindow = 168): VolatilityResult | null {
  if (!candles || candles.length < 3) return null;
  // Candles may arrive newest-first; sort ascending so slice(-N) is the RECENT
  // window, not the oldest N.
  const asc = [...candles].sort((a, b) => a.time - b.time);
  const closes = asc
    .slice(-maxWindow)
    .map((c) => c.close)
    .filter((c) => Number.isFinite(c) && c > 0);
  if (closes.length < 3) return null;

  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const r = Math.log(closes[i] / closes[i - 1]);
    if (Number.isFinite(r)) rets.push(r);
  }
  if (rets.length < 2) return null;

  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  const hourly = Math.sqrt(variance);
  if (!Number.isFinite(hourly)) return null;

  return {
    hourlyPct: hourly * 100,
    annualPct: hourly * Math.sqrt(HOURS_PER_YEAR) * 100,
    samples: rets.length,
  };
}

// ----------------------------------------------------------------------------
// Active TVL (liquidity actually in range near the current price)
// ----------------------------------------------------------------------------

export interface ActiveTvlResult {
  /** USD value of the liquidity within +/- bandPct of the current price. */
  activeUsd: number;
  /** USD value of ALL histogram bins (a subset of pool reserves). */
  totalBinUsd: number;
  /** The band half-width in percent that `activeUsd` was summed over. */
  bandPct: number;
  binsTotal: number;
  binsInBand: number;
  /**
   * True when the +/-bandPct window fits entirely inside the histogram's tick
   * coverage. The histogram is itself windowed (default ~+/-60% price), so for a
   * normal band this is true; if a pool's histogram is narrower than the band we
   * only summed what we have and the label should say so instead of "+/-15%".
   */
  bandCovered: boolean;
  /**
   * True when the histogram covers noticeably less than the pool's full TVL
   * (it is windowed around the current price). Expected, not an error — just
   * worth a footnote so `totalBinUsd < tvlUsd` does not read as a bug.
   */
  windowed: boolean;
}

/**
 * The USD value of liquidity sitting AT/NEAR the current price — the capital
 * that is actually in range and earning fees right now.
 *
 * Each histogram bin carries a constant active liquidity L across its tick span
 * [tickLower, tickUpper]. The reserves that L holds are exact via Uniswap's
 * getAmountsForLiquidity at the pool's live sqrtPriceX96. For a bin that only
 * partially overlaps the +/- band we CLIP to the overlapping sub-segment — same
 * constant L, so the sub-segment reserves are exact, not an approximation. This
 * matters because the bin straddling the current price is often much wider than
 * the band; counting it whole would collapse "active" toward "total".
 *
 * USD per token is matched BY ADDRESS to detail (GeckoTerminal's base/quote
 * order is not the on-chain token order): token0 USD = detail.priceUsd when
 * token0 is detail's base, else detail.quotePriceUsd (same convention as
 * PositionsPanel / LiquidityHistogram).
 *
 * Returns null — and the caller should show "n/a" and fall back to
 * detail.tvlUsd as "TVL (total)" — when it cannot be computed soundly:
 *   - no histogram / no live sqrt price,
 *   - neither token can be priced in USD,
 *   - the reconstructed bin USD exceeds detail.tvlUsd by >50% (a decimals or
 *     price-matching bug; bins are a subset of reserves and must not exceed
 *     total TVL).
 */
export function computeActiveTvl(
  view: PoolLiquidityView | null | undefined,
  detail: PoolDetail | null | undefined,
  bandPct = 15,
): ActiveTvlResult | null {
  if (!view || !view.bins || view.bins.length === 0) return null;
  if (!view.sqrtPriceX96) return null;

  let sp: bigint;
  try {
    sp = BigInt(view.sqrtPriceX96);
  } catch {
    return null;
  }
  if (sp <= 0n) return null;

  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;

  // USD price per token, matched by on-chain address to detail's base/quote.
  const t0Usd = detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  if (!(t0Usd > 0) && !(t1Usd > 0)) return null; // cannot value in USD -> n/a

  const usdOf = (amount0: bigint, amount1: bigint) =>
    Number(formatUnits(amount0, dec0)) * t0Usd + Number(formatUnits(amount1, dec1)) * t1Usd;

  // Band in ticks around the current tick. A +bandPct move in token1/token0 is a
  // positive tick delta (price is monotone in tick); a -bandPct move is negative.
  const ct = view.currentTick;
  const upTick = ct + Math.round(Math.log(1 + bandPct / 100) / LN_TICK);
  const downTick = ct + Math.round(Math.log(1 - bandPct / 100) / LN_TICK);

  let activeUsd = 0;
  let totalBinUsd = 0;
  let binsInBand = 0;
  // Track the histogram's actual tick coverage so we can tell whether the band
  // fit inside it (bins are built ascending, but reduce instead of assuming).
  let minBinTick = Infinity;
  let maxBinTick = -Infinity;

  for (const bin of view.bins) {
    if (bin.tickLower < minBinTick) minBinTick = bin.tickLower;
    if (bin.tickUpper > maxBinTick) maxBinTick = bin.tickUpper;
    let L: bigint;
    try {
      L = BigInt(bin.liquidity);
    } catch {
      continue;
    }
    if (L <= 0n) continue;

    // Whole-bin reserves -> total.
    const whole = amountsForLiquidity(sp, sqrtRatioAtTick(bin.tickLower), sqrtRatioAtTick(bin.tickUpper), L);
    totalBinUsd += usdOf(whole.amount0, whole.amount1);

    // Clip to the band and value only the overlapping sub-segment (exact: L is
    // constant across the bin).
    const lo = Math.max(bin.tickLower, downTick);
    const hi = Math.min(bin.tickUpper, upTick);
    if (hi > lo) {
      const seg = amountsForLiquidity(sp, sqrtRatioAtTick(lo), sqrtRatioAtTick(hi), L);
      activeUsd += usdOf(seg.amount0, seg.amount1);
      binsInBand++;
    }
  }

  // Soundness gate: bins are a subset of pool reserves, so their USD must not
  // meaningfully exceed the pool's total TVL. If it does, our decimals/price
  // matching is wrong -> bail rather than show a bogus figure.
  const tvl = detail?.tvlUsd ?? 0;
  if (tvl > 0 && totalBinUsd > tvl * 1.5) return null;

  return {
    activeUsd,
    totalBinUsd,
    bandPct,
    binsTotal: view.bins.length,
    binsInBand,
    bandCovered: downTick >= minBinTick && upTick <= maxBinTick,
    windowed: tvl > 0 && totalBinUsd < tvl * 0.5,
  };
}

// ----------------------------------------------------------------------------
// Formatting
// ----------------------------------------------------------------------------

/** Compact USD: $1.2M, $340.5K, $12.34, $0. Non-finite -> "n/a". */
export function compactUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  const abs = Math.abs(v);
  if (abs === 0) return "$0";
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  if (abs >= 1) return `$${v.toFixed(2)}`;
  if (abs >= 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toExponential(2)}`;
}

/** Percent to 2dp, e.g. "2.14%". Non-finite -> "n/a". */
export function pct2(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  return `${v.toFixed(2)}%`;
}

/** A turnover multiple to 2dp, e.g. "3.21x". Non-finite -> "n/a". */
export function mult2(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  return `${v.toFixed(2)}x`;
}

/** Plain compact count: 1.2K, 3.4M, 950. */
export function compactNum(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return `${Math.round(v)}`;
}
