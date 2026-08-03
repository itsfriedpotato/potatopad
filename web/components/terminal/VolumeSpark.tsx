"use client";

import { useEffect, useState } from "react";
import type { Candle } from "@/lib/terminal/providers/types";

/** Small 48h hourly-volume bar chart for the pool sidebar (GT OHLCV volume series). */
export default function VolumeSpark({ pool }: { pool: string }) {
  const [vols, setVols] = useState<number[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/terminal/ohlcv?pool=${pool}&res=60`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        const candles = (j.candles as Candle[] | undefined) ?? [];
        setVols(candles.slice(-48).map((c) => c.volume || 0));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pool]);

  if (!vols || vols.length < 2) return null;
  const max = Math.max(...vols, 1);
  const W = 220;
  const H = 42;
  const bw = W / vols.length;
  return (
    <div className="pt-2">
      <div className="mb-1 text-[10px] uppercase tracking-wide text-[#78716C]">Volume · 48h</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 42 }} preserveAspectRatio="none" aria-hidden>
        {vols.map((v, i) => {
          const h = Math.max(1, (v / max) * H);
          return <rect key={i} x={i * bw} y={H - h} width={Math.max(0.5, bw - 0.6)} height={h} fill="#EAB308" opacity={0.55} />;
        })}
      </svg>
    </div>
  );
}
