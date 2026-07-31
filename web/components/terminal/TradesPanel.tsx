"use client";

import { useEffect, useState } from "react";
import type { Trade } from "@/lib/terminal/providers/types";

/**
 * Recent trades feed for the pool page (GT trades via /api/terminal/trades).
 * Buys green, sells red, newest first, with a maker chip and a tx link.
 */

const compact = (n: number): string => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  if (a >= 1) return n.toFixed(2);
  return n.toFixed(a >= 0.01 ? 4 : 6);
};

function ago(ms: number): string {
  if (!ms) return "—";
  const s = Math.max(1, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function priceStr(n: number): string {
  if (!n) return "—";
  if (n >= 1) return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (n >= 0.0001) return `$${n.toPrecision(3)}`;
  return `$${n.toExponential(2)}`;
}

export default function TradesPanel({ pool }: { pool: string }) {
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");

  useEffect(() => {
    let live = true;
    setState("loading");
    fetch(`/api/terminal/trades?pool=${pool}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j.error || !j.trades) {
          setState("error");
          return;
        }
        setTrades(j.trades as Trade[]);
        setState("ok");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [pool]);

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0C0A09] p-3">
      <div className="mb-2 text-xs font-semibold text-[#E8E1DF]">Recent trades</div>
      {state === "loading" && <p className="py-8 text-center text-xs text-[#57534E]">loading trades…</p>}
      {state === "error" && <p className="py-8 text-center text-xs text-red-400">trades unavailable</p>}
      {state === "ok" && (!trades || trades.length === 0) && (
        <p className="py-8 text-center text-xs text-[#57534E]">no recent trades</p>
      )}
      {state === "ok" && trades && trades.length > 0 && (
        <div className="max-h-[360px] overflow-y-auto">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 bg-[#0C0A09]">
              <tr className="text-[10px] uppercase tracking-wider text-[#78716C]">
                <th className="py-1 pr-2 text-left font-semibold">Time</th>
                <th className="py-1 pr-2 text-left font-semibold">Type</th>
                <th className="py-1 pr-2 text-right font-semibold">USD</th>
                <th className="py-1 pr-2 text-right font-semibold">Price</th>
                <th className="py-1 text-right font-semibold">Maker</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {trades.map((t, i) => (
                <tr key={`${t.txHash}:${i}`} className="border-t border-white/[0.03]">
                  <td className="py-1 pr-2 text-left text-[#78716C]">{ago(t.time)}</td>
                  <td className={`py-1 pr-2 text-left font-semibold ${t.side === "buy" ? "text-emerald-400" : "text-red-400"}`}>
                    {t.side}
                  </td>
                  <td className="py-1 pr-2 text-right text-[#E8E1DF]">${compact(t.amountUsd)}</td>
                  <td className="py-1 pr-2 text-right text-[#A8A29E]">{priceStr(t.priceUsd)}</td>
                  <td className="py-1 text-right">
                    <a
                      href={`https://robinhoodchain.blockscout.com/tx/${t.txHash}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      title={t.maker}
                      className="text-[#78716C] transition-colors hover:text-amber-400"
                    >
                      {t.maker.slice(0, 6)}…{t.maker.slice(-4)}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
