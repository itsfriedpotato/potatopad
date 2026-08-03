"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import AddLiquidityPanel from "@/components/terminal/AddLiquidityPanel";
import LiquidityHistogram from "@/components/terminal/LiquidityHistogram";
import PositionsPanel from "@/components/terminal/PositionsPanel";
import TerminalMetrics from "@/components/terminal/TerminalMetrics";
import { PairHeaderSkeleton } from "@/components/terminal/Skeleton";
import { useTerminalGate } from "@/components/terminal/TerminalGate";
// TVChartLazy is itself the client-only lazy boundary (it wraps the TradingView
// widget in dynamic(ssr:false)), so a plain import is correct here.
// (CandleChart.tsx is kept on disk as a fallback if we need to revert.)
import TVChartLazy from "@/components/terminal/TVChartLazy";
import VolumeSpark from "@/components/terminal/VolumeSpark";
import { UNIV3_DEX, UNIV4_DEX, type PoolDetail } from "@/lib/terminal/providers/types";

const compact = (n: number): string => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(a >= 1 ? 0 : 2);
};
const usd = (n: number) => `$${compact(n)}`;
const feeLabel = (t: number) => `${(t / 10_000).toFixed(t < 3000 ? 2 : t < 10_000 ? 1 : 0)}%`;

function Price({ n }: { n: number }) {
  if (!n) return <>—</>;
  if (n >= 1) return <>${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}</>;
  if (n >= 0.01) return <>${n.toFixed(4)}</>;
  const dec = n.toFixed(20).split(".")[1] ?? "";
  let z = 0;
  while (dec[z] === "0") z++;
  return <>$0.0<sub className="text-[9px]">{z}</sub>{dec.slice(z, z + 3).replace(/0+$/, "") || "0"}</>;
}

function Avatar({ symbol, logo }: { symbol: string; logo?: string }) {
  const [err, setErr] = useState(false);
  const cls = "h-9 w-9 rounded-full ring-2 ring-[#0C0A09] bg-[#1C1917] object-cover";
  if (logo && !err) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt={symbol} onError={() => setErr(true)} className={cls} />;
  }
  return <div className={`${cls} flex items-center justify-center text-xs font-semibold text-[#A8A29E]`}>{symbol?.[0]?.toUpperCase() ?? "?"}</div>;
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-[#221b14] py-2.5 text-[13px] last:border-b-0">
      <span className="text-[#8A8079]">{label}</span>
      <span className="font-mono font-semibold tabular-nums text-[#E8E1DF]">{children}</span>
    </div>
  );
}

interface LiveState {
  token0: { symbol: string; decimals: number };
  token1: { symbol: string; decimals: number };
  reserve0: string;
  reserve1: string;
}

/** Live token0/token1 reserves held by the pool contract (v3 only). */
function PoolReserves({ pool }: { pool: string }) {
  const [st, setSt] = useState<LiveState | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/terminal/livestate?pool=${pool}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j?.state) setSt(j.state as LiveState);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pool]);
  if (!st) return null;
  // Number(bigint) is lossy above 2^53 but these are display magnitudes fed to
  // the compact formatter, so the top few significant digits are all that show.
  const amt = (raw: string, dec: number): string => {
    try {
      return compact(Number(BigInt(raw)) / 10 ** dec);
    } catch {
      return "—";
    }
  };
  return (
    <>
      <Stat label={`${st.token0.symbol} reserve`}>{amt(st.reserve0, st.token0.decimals)}</Stat>
      <Stat label={`${st.token1.symbol} reserve`}>{amt(st.reserve1, st.token1.decimals)}</Stat>
    </>
  );
}

export default function PoolPage() {
  const { ready, gate } = useTerminalGate();
  const params = useParams();
  const pool = String(params.pool ?? "").toLowerCase();
  const [detail, setDetail] = useState<PoolDetail | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [addMode, setAddMode] = useState(false);
  // Selected LP range in the chart's price unit, lifted from AddLiquidityPanel so
  // CandleChart can draw it as gold min/max lines. Cleared when the panel closes.
  const [range, setRange] = useState<{ min: number; max: number } | null>(null);
  // Range as produced by DRAGGING the gold lines on the chart (raw candle unit).
  // Flows the other way: chart → panel via `externalRange`, which snaps it to
  // ticks and re-emits, closing the two-way loop. Stable identity per drag emit.
  const [chartRange, setChartRange] = useState<{ min: number; max: number } | null>(null);
  const onChartRange = useCallback((min: number, max: number) => setChartRange({ min, max }), []);

  useEffect(() => {
    if (!pool) return;
    let live = true;
    fetch(`/api/terminal/pool?pool=${pool}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j.error || !j.pool) {
          setState("error");
          return;
        }
        setDetail(j.pool);
        setState("ok");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [pool]);

  const change = detail ? detail.priceChangePct : 0;
  // Write paths (LP mint / swap) are wired for Uniswap v3 only; v4 is read-only
  // for now (histogram via StateView); other DEXes get chart + stats.
  const isUniV3 = detail?.dex === UNIV3_DEX;
  const isUniV4 = detail?.dex === UNIV4_DEX;
  const canShowHistogram = isUniV3 || isUniV4;
  // Force histogram view (never the add-liquidity form) for non-v3 pools.
  const showAddPanel = addMode && isUniV3;

  if (!ready) return null;
  if (gate) return gate;

  return (
    <div className="min-h-screen bg-[#0C0A09] px-4 py-5 sm:px-6">
      <Link href="/terminal" className="mb-4 inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#A8A29E]">
        ← Back to screener
      </Link>

      {/* pair header */}
      <div className="mb-6 flex flex-wrap items-center gap-4">
        {detail ? (
          <>
            <div className="flex -space-x-2">
              <Avatar symbol={detail.token0.symbol} logo={detail.token0.logo} />
              <Avatar symbol={detail.token1.symbol} logo={detail.token1.logo} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-extrabold tracking-tight text-[#E8E1DF]">
                  {detail.token0.symbol}<span className="text-[#57534E]">/</span>{detail.token1.symbol}
                </h1>
                <span className="rounded bg-[#241c14] px-1.5 py-0.5 text-[10px] font-semibold text-amber-400/90">{feeLabel(detail.feeTier)}</span>
                {detail.version === "v4" ? (
                  <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-300">V4</span>
                ) : detail.dex && detail.version !== "v3" ? (
                  <span className="rounded bg-[#241c14] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#A8A29E]">{detail.version === "other" ? detail.dex.replace(/-robinhood$/, "").slice(0, 12) : detail.version}</span>
                ) : null}
              </div>
              <div className="mt-1 flex items-center gap-3">
                <span className="font-mono text-xl font-bold tabular-nums text-[#E8E1DF]"><Price n={detail.priceUsd} /></span>
                <span className={`text-sm font-semibold ${change > 0 ? "text-emerald-400" : change < 0 ? "text-red-400" : "text-[#78716C]"}`}>
                  {change > 0 ? "+" : ""}{(change * 100).toFixed(2)}% 24h
                </span>
              </div>
            </div>
          </>
        ) : state === "error" ? (
          <h1 className="text-lg font-bold text-[#78716C]">Pool not found</h1>
        ) : (
          <PairHeaderSkeleton />
        )}
      </div>

      {/* chart + stats — hidden for v4 pools (write paths not wired); "coming soon" card instead */}
      {detail && isUniV4 ? (
        <div className="rounded-2xl border border-[#2a2119] bg-[#17130f] p-10 text-center">
          <div className="mb-3 text-3xl">🦄</div>
          <h2 className="text-lg font-bold text-violet-300">Uniswap v4 — coming soon</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#8A8079]">
            v4 pools use a different architecture (a shared PoolManager plus hooks), so providing
            liquidity works differently than v3. The terminal is v3-only for now — v4 support is on the way.
          </p>
          <Link href="/terminal" className="mt-4 inline-block text-xs text-amber-400 hover:text-amber-300">
            ← Back to screener
          </Link>
        </div>
      ) : (
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#2a2119] bg-[#17130f] p-3">
            <TVChartLazy
              pool={pool}
              rangeLines={showAddPanel ? range : null}
              onRangeChange={showAddPanel ? onChartRange : undefined}
            />
          </div>
          {showAddPanel ? (
            <AddLiquidityPanel
              pool={pool}
              detail={detail}
              onClose={() => {
                setAddMode(false);
                setRange(null);
                setChartRange(null);
              }}
              onRangeChange={setRange}
              externalRange={chartRange}
            />
          ) : canShowHistogram ? (
            <LiquidityHistogram pool={pool} detail={detail} />
          ) : (
            <div className="rounded-2xl border border-[#2a2119] bg-[#17130f] p-5 text-center text-xs text-[#78716C]">
              Liquidity distribution is available for Uniswap v3 &amp; v4 pools.
            </div>
          )}
        </div>
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#2a2119] bg-[#17130f] p-5">
            <div className="mb-3 text-sm font-bold text-teal-300">Pool stats</div>
            {detail && (
              <>
                <Stat label="Market cap">{detail.mcapUsd ? usd(detail.mcapUsd) : "—"}</Stat>
                <Stat label="TVL">{usd(detail.tvlUsd)}</Stat>
                {isUniV3 && <PoolReserves pool={pool} />}
                <Stat label="24h Volume">{usd(detail.volumeUsd)}</Stat>
                <Stat label="24h Fees"><span className="text-teal-300">{usd(detail.feesUsd)}</span></Stat>
                <Stat label="Fees/TVL">{detail.tvlUsd >= 1 ? `${((detail.feesUsd / detail.tvlUsd) * 100).toFixed(2)}%` : "—"}</Stat>
                <Stat label="24h Txns">{detail.txns.toLocaleString()}</Stat>
                <Stat label="24h Traders">{detail.traders ? detail.traders.toLocaleString() : "—"}</Stat>
                <Stat label="Fee tier">{feeLabel(detail.feeTier)}</Stat>
                <div className="pt-3">
                  <VolumeSpark pool={pool} />
                </div>
                <div className="pt-4">
                  {isUniV3 ? (
                    <button
                      onClick={() => setAddMode((v) => !v)}
                      className={`w-full rounded-xl py-2.5 text-sm font-bold transition-colors ${
                        addMode
                          ? "border border-[#352a1f] text-[#A8A29E] hover:text-[#E8E1DF]"
                          : "bg-amber-500 text-[#0C0A09] hover:bg-amber-400"
                      }`}
                    >
                      {addMode ? "Cancel" : "+ Add Liquidity"}
                    </button>
                  ) : (
                    <div className="rounded-xl border border-[#352a1f] py-2.5 text-center text-[11px] text-[#78716C]">
                      {isUniV4 ? "v4 LP coming soon" : "LP available on Uniswap v3 pools"}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
          {detail && <TerminalMetrics pool={pool} detail={detail} />}
          <PositionsPanel pool={pool} detail={detail} />
        </div>
      </div>
      )}
    </div>
  );
}
