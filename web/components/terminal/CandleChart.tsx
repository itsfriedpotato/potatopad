"use client";

import {
  CandlestickSeries,
  ColorType,
  createChart,
  LineStyle,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import type { Resolution } from "@/lib/terminal/providers/types";

/**
 * Candlestick chart for the pool page, on lightweight-charts (Apache-2.0). The
 * chart is a canvas that lives in the React tree — no iframe, so no persistent-
 * host workaround. Data comes from /api/terminal/ohlcv (GT, key server-side).
 */

const RES: { id: Resolution; label: string }[] = [
  { id: "5", label: "5m" },
  { id: "15", label: "15m" },
  { id: "60", label: "1H" },
  { id: "240", label: "4H" },
  { id: "1D", label: "1D" },
];

export default function CandleChart({
  pool,
  rangeLines,
}: {
  pool: string;
  /**
   * Optional LP range to overlay as gold min/max price lines (Meteora-style),
   * in the chart's own price unit (quote per base = token1 per token0). Lifted
   * from the add-liquidity panel; null/undefined draws nothing. DISPLAY ONLY.
   */
  rangeLines?: { min: number; max: number } | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [res, setRes] = useState<Resolution>("60");
  const [state, setState] = useState<"loading" | "ok" | "error" | "empty">("loading");
  // Plotted price extent (min low / max high) so a range line far outside the
  // visible data (e.g. a full-range pick at ~1e38) can be skipped before it
  // hijacks the price-scale autoscale and flattens every candle.
  const [bounds, setBounds] = useState<{ lo: number; hi: number } | null>(null);

  // create the chart once
  useEffect(() => {
    if (!boxRef.current) return;
    const chart = createChart(boxRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#FFFFFF" },
        textColor: "#41464C",
        fontFamily: "var(--font-dm-sans), ui-sans-serif, system-ui, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#E8EDF1" },
        horzLines: { color: "#E8EDF1" },
      },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: "#D5E0E7" },
      rightPriceScale: { borderColor: "#D5E0E7" },
      crosshair: {
        mode: 0,
        vertLine: { color: "#41464C", labelBackgroundColor: "#1B3158" },
        horzLine: { color: "#41464C", labelBackgroundColor: "#1B3158" },
      },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#2F578C", // validator-blue
      downColor: "#702718", // burnt-block
      borderVisible: false,
      wickUpColor: "#2F578C",
      wickDownColor: "#702718",
    });
    chartRef.current = chart;
    seriesRef.current = series;
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // (re)load data on pool/resolution change
  useEffect(() => {
    let live = true;
    setState("loading");
    fetch(`/api/terminal/ohlcv?pool=${pool}&res=${res}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live || !seriesRef.current) return;
        if (j.error) {
          setState("error");
          return;
        }
        // lightweight-charts needs strictly-ascending unique times (seconds).
        const seen = new Set<number>();
        const data: CandlestickData[] = [];
        for (const c of j.candles ?? []) {
          const t = Math.floor(c.time / 1000);
          if (seen.has(t)) continue;
          seen.add(t);
          data.push({ time: t as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });
        }
        // Price precision must adapt to magnitude: a $1900 pair wants 2 decimals,
        // a 2e-5 memecoin wants ~8, or the whole axis reads "0.00". Base it on the
        // smallest low so the tiniest bars stay legible (~4 significant figures).
        const lows = data.map((d) => d.low).filter((x) => x > 0);
        const highs = data.map((d) => d.high).filter((x) => x > 0);
        setBounds(lows.length && highs.length ? { lo: Math.min(...lows), hi: Math.max(...highs) } : null);
        const ref = lows.length ? Math.min(...lows) : 0;
        if (ref > 0) {
          const precision = Math.min(12, Math.max(2, Math.ceil(-Math.log10(ref)) + 3));
          seriesRef.current.applyOptions({
            priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) },
          });
        }
        seriesRef.current.setData(data);
        chartRef.current?.timeScale().fitContent();
        setState(data.length ? "ok" : "empty");
      })
      .catch(() => {
        if (live) setState("error");
      });
    return () => {
      live = false;
    };
  }, [pool, res]);

  // Overlay the LP range as gold price lines while the add-liquidity panel is
  // open. Skip any line that is non-finite, non-positive, or more than ~1 order
  // of magnitude outside the plotted candles — otherwise a full-range pick would
  // dominate autoscale. Off-screen lines carry no information, so omitting them
  // silently is the correct behavior.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const inScale = (p: number) =>
      isFinite(p) && p > 0 && (!bounds || (p >= bounds.lo / 10 && p <= bounds.hi * 10));
    const lines: IPriceLine[] = [];
    if (rangeLines) {
      const add = (price: number, title: string) => {
        if (!inScale(price)) return;
        lines.push(
          series.createPriceLine({
            price,
            color: "#664C88",
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title,
          }),
        );
      };
      add(rangeLines.max, "Max");
      add(rangeLines.min, "Min");
    }
    return () => {
      // On unmount the create-chart effect's cleanup disposes the series first
      // and nulls seriesRef; skip removePriceLine on a dead series.
      if (seriesRef.current !== series) return;
      for (const l of lines) series.removePriceLine(l);
    };
    // Depend on the primitive min/max (not the object identity) so an unrelated
    // re-render carrying the same range doesn't rebuild the lines; `bounds`
    // re-runs it when the plotted candle data (and thus the scale) changes.
  }, [rangeLines?.min, rangeLines?.max, bounds]);

  return (
    <div className="rounded-xl border border-[#F4F6F8] bg-[#FFFFFF]">
      <div className="flex items-center gap-1 border-b border-[#F4F6F8] px-2 py-1.5">
        {RES.map((r) => (
          <button
            key={r.id}
            onClick={() => setRes(r.id)}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              res === r.id ? "bg-amber-500/10 text-amber-400" : "text-[#41464C] hover:text-[#41464C]"
            }`}
          >
            {r.label}
          </button>
        ))}
        {state === "loading" && <span className="ml-2 text-[10px] text-[#41464C]">loading…</span>}
        {state === "error" && <span className="ml-2 text-[10px] text-red-400">chart unavailable</span>}
        {state === "empty" && <span className="ml-2 text-[10px] text-[#41464C]">no candles yet</span>}
      </div>
      <div ref={boxRef} className="h-[520px] w-full" />
    </div>
  );
}
