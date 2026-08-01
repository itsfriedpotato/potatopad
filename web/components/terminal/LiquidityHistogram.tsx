"use client";

import { useEffect, useMemo, useState } from "react";
import type { PoolLiquidityView } from "@/lib/terminal/providers/types";
import { Sk } from "@/components/terminal/Skeleton";

/**
 * Liquidity-distribution histogram (Meteora-style): one bar per price bin,
 * height = active liquidity, colored by which token the liquidity sits in
 * relative to the current price, with a marker at the current price. Data from
 * /api/terminal/liquidity (on-chain tick reads, Multicall3-batched).
 */

const W = 600;
const H = 150;

function fmtPrice(n: number): string {
  if (!n) return "—";
  if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 0.0001) return n.toPrecision(3);
  return n.toExponential(2);
}

export default function LiquidityHistogram({ pool }: { pool: string }) {
  const [view, setView] = useState<PoolLiquidityView | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    let live = true;
    setState("loading");
    fetch(`/api/terminal/liquidity?pool=${pool}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j.error || !j.histogram) {
          setState("error");
          return;
        }
        setView(j.histogram);
        setState("ok");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [pool]);

  const bars = useMemo(() => {
    if (!view) return null;
    const bins = view.bins;
    if (!bins.length) return null;
    const vals = bins.map((b) => Number(BigInt(b.liquidity)));
    const max = Math.max(...vals, 1);
    const bw = W / bins.length;
    let currentX: number | null = null;
    const rects = bins.map((b, i) => {
      const h = Math.max(0, (Number(BigInt(b.liquidity)) / max) * (H - 4));
      if (b.side === "current") currentX = i * bw + bw / 2;
      const fill = b.side === "token1" ? "#2DD4BF" : b.side === "token0" ? "#FBBF24" : "#E8E1DF";
      return <rect key={i} x={i * bw} y={H - h} width={Math.max(0.5, bw - 0.4)} height={h} fill={fill} opacity={0.85} />;
    });
    return { rects, currentX, first: bins[0], last: bins[bins.length - 1] };
  }, [view]);

  return (
    <div className="rounded-xl border border-[#2a2119] bg-[#0C0A09] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E8E1DF]">
          Liquidity distribution
          {view?.hooked && (
            <span
              className="rounded bg-violet-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase text-violet-300"
              title="This v4 pool has a hooks contract — fees or behavior may be customized."
            >
              ⚓ hook
            </span>
          )}
        </span>
        {view && (
          <span className="text-[10px] text-[#78716C]">
            <span className="text-[#2DD4BF]">{view.token1.symbol}</span> ·{" "}
            <span className="text-[#FBBF24]">{view.token0.symbol}</span> · price{" "}
            {fmtPrice(view.currentPrice)}
          </span>
        )}
      </div>
      {view && view.protocolFeePct > 0 && (
        <div className="mb-2 -mt-1 text-[10px] text-[#78716C]">
          {view.fee / 10000}% pool fee · protocol keeps{" "}
          {view.protocolFeePct % 1 ? view.protocolFeePct.toFixed(1) : view.protocolFeePct}% ·{" "}
          <span className="text-[#FBBF24]/90">
            ~{((view.fee / 10000) * (1 - view.protocolFeePct / 100)).toFixed(2)}% to LPs
          </span>
        </div>
      )}
      {state === "loading" && <Sk className="h-[150px] w-full rounded-lg" />}
      {state === "error" && <p className="py-8 text-center text-xs text-red-400">histogram unavailable</p>}
      {state === "ok" && bars && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" preserveAspectRatio="none" style={{ height: 150 }}>
            {bars.rects}
            {bars.currentX != null && (
              <line x1={bars.currentX} y1={0} x2={bars.currentX} y2={H} stroke="#E8E1DF" strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
            )}
          </svg>
          <div className="mt-1 flex justify-between text-[10px] text-[#57534E]">
            <span>{fmtPrice(bars.first.price)}</span>
            <span className="text-[#A8A29E]">← price →</span>
            <span>{fmtPrice(bars.last.price)}</span>
          </div>
        </>
      )}
      {state === "ok" && !bars && <p className="py-8 text-center text-xs text-[#57534E]">no initialized ticks in range</p>}
    </div>
  );
}
