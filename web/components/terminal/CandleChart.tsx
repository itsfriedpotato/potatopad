"use client";

import {
  CandlestickSeries,
  ColorType,
  createChart,
  type CandlestickData,
  type IChartApi,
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

export default function CandleChart({ pool }: { pool: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [res, setRes] = useState<Resolution>("60");
  const [state, setState] = useState<"loading" | "ok" | "error" | "empty">("loading");

  // create the chart once
  useEffect(() => {
    if (!boxRef.current) return;
    const chart = createChart(boxRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0C0A09" },
        textColor: "#A8A29E",
        fontFamily: "ui-monospace, SFMono-Regular, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: "rgba(255,255,255,0.08)" },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.08)" },
      crosshair: { mode: 0 },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#4ADE80",
      downColor: "#F87171",
      borderVisible: false,
      wickUpColor: "#4ADE80",
      wickDownColor: "#F87171",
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

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0C0A09]">
      <div className="flex items-center gap-1 border-b border-white/[0.06] px-2 py-1.5">
        {RES.map((r) => (
          <button
            key={r.id}
            onClick={() => setRes(r.id)}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              res === r.id ? "bg-amber-500/10 text-amber-400" : "text-[#78716C] hover:text-[#A8A29E]"
            }`}
          >
            {r.label}
          </button>
        ))}
        {state === "loading" && <span className="ml-2 text-[10px] text-[#57534E]">loading…</span>}
        {state === "error" && <span className="ml-2 text-[10px] text-red-400">chart unavailable</span>}
        {state === "empty" && <span className="ml-2 text-[10px] text-[#57534E]">no candles yet</span>}
      </div>
      <div ref={boxRef} className="h-[360px] w-full" />
    </div>
  );
}
