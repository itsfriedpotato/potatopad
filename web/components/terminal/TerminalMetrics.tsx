"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Candle, PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import {
  compactNum,
  compactUsd,
  computeActiveTvl,
  computeVolatility,
  mult2,
  pct2,
} from "@/lib/terminal/metrics";
import { feeLabel } from "@/components/terminal/portfolioFormat";
import { Sk } from "@/components/terminal/Skeleton";

/**
 * Position-decision metrics for the pool page (the Meteora left-sidebar panel).
 *
 * Everything shown is derived from data the app already serves:
 *   - Volatility: stdev of hourly log returns from /api/terminal/ohlcv (res 60).
 *   - Active TVL: USD of liquidity within +/-15% of the current price, summed
 *     from the /api/terminal/liquidity histogram via Uniswap's
 *     getAmountsForLiquidity (see @/lib/terminal/metrics).
 *   - Fee yield / capital efficiency: 24h fees and volume over Active TVL.
 *   - Raw 24h stats straight from `detail`.
 *
 * Metrics that would need an on-chain event indexer this app does not have (net
 * deposits, LP position count, opens/closes, in-range LP count) are flagged
 * UNAVAILABLE rather than faked.
 *
 * Fetches its own candles + histogram client-side (best effort, skeleton while
 * loading); `detail` is passed down by the pool page.
 */

function Metric({
  label,
  value,
  sub,
  hint,
  loading,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  hint?: string;
  loading?: boolean;
  tone?: "default" | "muted" | "teal";
}) {
  const valueColor =
    tone === "muted" ? "text-[#41464C]" : tone === "teal" ? "text-teal-300" : "text-[#1B3158]";
  return (
    <div className="min-w-0" title={hint}>
      <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#41464C]">
        <span className="truncate">{label}</span>
        {hint ? <span className="text-[#41464C]">ⓘ</span> : null}
      </div>
      <div className="mt-1">
        {loading ? (
          <Sk className="h-5 w-20" />
        ) : (
          <span className={`font-mono text-[15px] font-bold tabular-nums ${valueColor}`}>{value}</span>
        )}
      </div>
      {!loading && sub ? <div className="mt-0.5 text-[10px] text-[#41464C]">{sub}</div> : null}
    </div>
  );
}

export default function TerminalMetrics({ pool, detail }: { pool: string; detail?: PoolDetail | null }) {
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [volLoading, setVolLoading] = useState(true);
  const [view, setView] = useState<PoolLiquidityView | null>(null);
  const [liqLoading, setLiqLoading] = useState(true);

  // Hourly candles for the volatility estimate (res 60, latest page).
  useEffect(() => {
    let live = true;
    setVolLoading(true);
    fetch(`/api/terminal/ohlcv?pool=${pool}&res=60`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        setCandles(Array.isArray(j.candles) ? (j.candles as Candle[]) : null);
      })
      .catch(() => live && setCandles(null))
      .finally(() => live && setVolLoading(false));
    return () => {
      live = false;
    };
  }, [pool]);

  // Liquidity histogram for Active TVL.
  useEffect(() => {
    let live = true;
    setLiqLoading(true);
    fetch(`/api/terminal/liquidity?pool=${pool}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        setView(j && j.histogram ? (j.histogram as PoolLiquidityView) : null);
      })
      .catch(() => live && setView(null))
      .finally(() => live && setLiqLoading(false));
    return () => {
      live = false;
    };
  }, [pool]);

  const vol = useMemo(() => computeVolatility(candles), [candles]);
  const activeTvl = useMemo(() => computeActiveTvl(view, detail), [view, detail]);

  // Yield basis: prefer Active TVL (capital actually in range); fall back to the
  // pool's total TVL and relabel honestly when Active TVL is unavailable.
  const activeUsd = activeTvl && activeTvl.activeUsd > 0 ? activeTvl.activeUsd : null;
  const totalTvl = detail && detail.tvlUsd > 0 ? detail.tvlUsd : null;
  const usingActive = activeUsd != null;
  const basis = activeUsd ?? totalTvl;

  const feesUsd = detail ? detail.feesUsd : null;
  const volumeUsd = detail ? detail.volumeUsd : null;
  const feeYieldPct = feesUsd != null && basis ? (feesUsd / basis) * 100 : null;
  const capEff = volumeUsd != null && basis ? volumeUsd / basis : null;

  const basisNote = usingActive ? "vs Active TVL" : totalTvl ? "vs total TVL" : undefined;
  // Which window the detail feed's volume/fees/txns actually cover (usually 24h).
  const win = detail?.window ?? "24h";
  // Honest band description: the +/-15% claim only holds if the histogram covered it.
  const bandDesc = activeTvl
    ? activeTvl.bandCovered
      ? `within +/-${activeTvl.bandPct}% of price`
      : "within the available histogram range"
    : undefined;

  return (
    <section className="rounded-2xl border border-[#F4F6F8] bg-[#F4F6F8] p-4">
      <h3 className="mb-3 text-sm font-bold text-teal-300">Position metrics</h3>

      {/* Decision metrics — computed from our own candle + histogram data. */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Metric
          label="Volatility 1h"
          loading={volLoading}
          value={vol ? pct2(vol.hourlyPct) : "n/a"}
          sub={vol ? `~${pct2(vol.annualPct)} annualized` : "not enough candles"}
          hint={
            vol
              ? `Stdev of hourly log returns of the ${
                  view?.token0.symbol ?? "base"
                }/${view?.token1.symbol ?? "quote"} price over the last ${vol.samples} hourly candles. Annualized by sqrt(24*365). This is pair-ratio volatility (what impermanent loss tracks), not USD volatility.`
              : "Needs a few hourly candles to estimate."
          }
        />

        <Metric
          label="Active TVL"
          loading={liqLoading}
          tone="teal"
          value={activeTvl ? compactUsd(activeTvl.activeUsd) : "n/a"}
          sub={
            activeTvl
              ? `${bandDesc}${activeTvl.windowed ? " (windowed)" : ""}`
              : totalTvl
                ? `total TVL ${compactUsd(totalTvl)}`
                : undefined
          }
          hint={
            activeTvl
              ? `USD value of liquidity ${bandDesc} (${activeTvl.binsInBand} of ${activeTvl.binsTotal} bins) - the capital actually in range and earning fees now. Reconstructed from the on-chain liquidity histogram.`
              : "Could not value the near-price liquidity in USD from our data; showing total TVL instead."
          }
        />

        <Metric
          label={usingActive ? `Fee yield ${win}` : `Fees / TVL ${win}`}
          loading={liqLoading}
          value={pct2(feeYieldPct)}
          sub={basisNote}
          hint={`${win} fees (${compactUsd(feesUsd ?? 0)}) divided by ${
            usingActive ? "Active TVL" : "total TVL"
          }. A ${win} fee return on the capital in range, not annualized.`}
        />

        <Metric
          label={usingActive ? `Capital efficiency ${win}` : `Volume / TVL ${win}`}
          loading={liqLoading}
          value={mult2(capEff)}
          sub={basisNote}
          hint={`${win} volume (${compactUsd(volumeUsd ?? 0)}) divided by ${
            usingActive ? "Active TVL" : "total TVL"
          }. How many times the in-range capital turned over.`}
        />
      </div>

      {/* Raw 24h pool stats straight from the detail feed. */}
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-[#F4F6F8] pt-4">
        <Metric label={`${win} Volume`} value={detail ? compactUsd(detail.volumeUsd) : "n/a"} />
        <Metric label={`${win} Fees`} value={detail ? compactUsd(detail.feesUsd) : "n/a"} />
        <Metric
          label="TVL (total)"
          value={detail ? compactUsd(detail.tvlUsd) : "n/a"}
          hint="Total value locked across the whole pool (all price ranges), from the pool feed."
        />
        <Metric label="Fee tier" value={detail ? feeLabel(detail.feeTier) : "n/a"} />
        <Metric label={`${win} Txns`} value={detail ? compactNum(detail.txns) : "n/a"} />
        <Metric label={`${win} Traders`} value={detail ? compactNum(detail.traders) : "n/a"} />
      </div>
    </section>
  );
}
