"use client";

import { useEffect, useMemo, useState } from "react";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { Sk } from "@/components/terminal/Skeleton";

const WETH = WETH_ADDRESSES[robinhoodChain.id];
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Liquidity-distribution histogram (Meteora-style): one bar per price bin,
 * height = active liquidity, colored by which token the liquidity sits in
 * relative to the current price, with a marker at the current price. Data from
 * /api/terminal/liquidity (on-chain tick reads, Multicall3-batched).
 */

const W = 600;
const H = 150;

const SUBS = "₀₁₂₃₄₅₆₇₈₉";
/** Human price: plain for normal magnitudes, DexScreener-style subscript
 *  (0.0₄333) for tiny memecoin prices instead of 3.33e-5. */
function fmtPrice(n: number): string {
  if (!n || !isFinite(n)) return "-";
  if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 0.01) return n.toPrecision(3);
  const dec = n.toFixed(20).split(".")[1] ?? "";
  let z = 0;
  while (dec[z] === "0") z++;
  const sub = String(z).replace(/\d/g, (d) => SUBS[+d]);
  const sig = dec.slice(z, z + 3).replace(/0+$/, "") || "0";
  return `0.0${sub}${sig}`;
}

export default function LiquidityHistogram({ pool, detail }: { pool: string; detail?: PoolDetail | null }) {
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
      const fill = b.side === "token1" ? "#2F578C" : b.side === "token0" ? "#8A6FB0" : "#1B3158";
      return <rect key={i} x={i * bw} y={H - h} width={Math.max(0.5, bw - 0.4)} height={h} fill={fill} opacity={0.85} />;
    });
    return { rects, currentX, first: bins[0], last: bins[bins.length - 1] };
  }, [view]);

  // Price the axis in the BASE (memecoin) token's USD price, not the raw
  // token1/token0 ratio (which reads "78,021 PONS per WETH" — meaningless). GT's
  // base/quote order isn't the on-chain order, so match USD by address. When the
  // base is the on-chain token1, USD-per-base is the INVERSE of the ratio and the
  // axis must be mirrored to keep the base's price rising left→right.
  const t0Usd = view && detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = view && detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const hasUsd = t0Usd > 0 || t1Usd > 0;
  // Which on-chain token is the DISPLAY base? Match by address against detail's
  // base. The old "whichever isn't WETH" proxy inverts on pools whose GT base IS
  // WETH (e.g. WETH/USDC): it mirrored the axis and labelled a $3,000 base ~$1.
  // Keep the proxy only as the pre-detail fallback.
  const baseIsToken0 = !view ? true : detail ? same(view.token0.address, detail.token0.address) : !same(view.token0.address, WETH);
  const flip = hasUsd && !baseIsToken0;
  const toUsd = (raw: number) => (raw > 0 ? (baseIsToken0 ? raw * t1Usd : t0Usd / raw) : 0);
  const showP = (raw: number) => (hasUsd ? (toUsd(raw) ? `$${fmtPrice(toUsd(raw))}` : "-") : fmtPrice(raw));

  return (
    <div className="rounded-xl border border-[#F4F6F8] bg-[#FFFFFF] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1B3158]">
          Liquidity distribution
          {view?.hooked && (
            <span
              className="rounded bg-violet-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase text-violet-300"
              title="This v4 pool has a hooks contract, so fees or behavior may be customized."
            >
              ⚓ hook
            </span>
          )}
        </span>
        {view && (
          <span className="text-[10px] text-[#41464C]">
            <span className="text-[#2F578C]">{view.token1.symbol}</span> ·{" "}
            <span className="text-[#8A6FB0]">{view.token0.symbol}</span> · price{" "}
            <span className="font-mono tabular-nums text-[#41464C]">{showP(view.currentPrice)}</span>
          </span>
        )}
      </div>
      {view && view.protocolFeePct > 0 && (
        <div className="mb-2 -mt-1 text-[10px] text-[#41464C]">
          {view.fee / 10000}% pool fee · protocol keeps{" "}
          {view.protocolFeePct % 1 ? view.protocolFeePct.toFixed(1) : view.protocolFeePct}% ·{" "}
          <span className="text-[#8A6FB0]/90">
            ~{((view.fee / 10000) * (1 - view.protocolFeePct / 100)).toFixed(2)}% to LPs
          </span>
        </div>
      )}
      {state === "loading" && <Sk className="h-[150px] w-full rounded-lg" />}
      {state === "error" && <p className="py-8 text-center text-xs text-red-400">histogram unavailable</p>}
      {state === "ok" && bars && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" preserveAspectRatio="none" style={{ height: 150 }}>
            {/* Mirror horizontally when the display base is the on-chain token1,
                so the base token's price (and thus the axis labels below) rises
                left→right. */}
            <g transform={flip ? `translate(${W},0) scale(-1,1)` : undefined}>
              {bars.rects}
              {bars.currentX != null && (
                <line x1={bars.currentX} y1={0} x2={bars.currentX} y2={H} stroke="#1B3158" strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
              )}
            </g>
          </svg>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#41464C]">
            <span>{showP(flip ? bars.last.price : bars.first.price)}</span>
            <span className="text-[10px] font-sans text-[#41464C]">← price →</span>
            <span>{showP(flip ? bars.first.price : bars.last.price)}</span>
          </div>
        </>
      )}
      {state === "ok" && !bars && <p className="py-8 text-center text-xs text-[#41464C]">no initialized ticks in range</p>}
    </div>
  );
}
