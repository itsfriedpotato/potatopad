"use client";

import { useEffect, useState } from "react";
import type { PoolRow, PoolTab, Window } from "@/lib/terminal/providers/types";

/**
 * LP terminal — Phase 0 screener (bare). Proves the data path end-to-end:
 * CoinGecko (via /api/terminal/pools) -> ranked Robinhood pools with real
 * volume/TVL/fees/txns. No styling yet; Phase 1 turns this into the dense
 * Meteora-style table (sparklines, sorting, virtualization, Ape-In).
 */

const TABS: { id: PoolTab; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
];
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

const usd = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(2)}`;
const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const feeLabel = (tier: number) => `${(tier / 10_000).toFixed(tier < 3000 ? 2 : tier < 10000 ? 1 : 0)}%`;
const age = (ms: number) => {
  const d = ms / 86_400_000;
  if (d >= 1) return `${Math.floor(d)}d`;
  const h = ms / 3_600_000;
  if (h >= 1) return `${Math.floor(h)}h`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m`;
};

export default function TerminalPage() {
  const [tab, setTab] = useState<PoolTab>("top");
  const [win, setWin] = useState<Window>("24h");
  const [rows, setRows] = useState<PoolRow[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    setState("loading");
    fetch(`/api/terminal/pools?tab=${tab}&window=${win}&limit=150`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j;
      })
      .then((j) => {
        if (!live) return;
        setRows(j.rows ?? []);
        setState("ok");
      })
      .catch((e) => {
        if (!live) return;
        setErr(String(e.message ?? e));
        setState("error");
      });
    return () => {
      live = false;
    };
  }, [tab, win]);

  return (
    <div style={{ padding: 24, fontFamily: "ui-monospace, monospace", color: "#e5e5e5", background: "#0a0a0a", minHeight: "100vh" }}>
      <h1 style={{ fontSize: 20, marginBottom: 4 }}>LP Terminal — Robinhood</h1>
      <p style={{ color: "#888", fontSize: 12, marginBottom: 16 }}>
        Phase 0 screener · data via CoinGecko on-chain · {rows.length} pools
      </p>

      <div style={{ display: "flex", gap: 16, marginBottom: 16, alignItems: "center" }}>
        <div style={{ display: "flex", gap: 8 }}>
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{ padding: "4px 12px", background: tab === t.id ? "#e5a00d" : "#1a1a1a", color: tab === t.id ? "#000" : "#aaa", border: "none", borderRadius: 6, cursor: "pointer", fontSize: 12 }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWin(w)}
              style={{ padding: "4px 8px", background: win === w ? "#333" : "transparent", color: win === w ? "#fff" : "#666", border: "1px solid #333", borderRadius: 4, cursor: "pointer", fontSize: 11 }}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      {state === "loading" && <p style={{ color: "#888" }}>loading…</p>}
      {state === "error" && <p style={{ color: "#f66" }}>error: {err}</p>}
      {state === "ok" && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: 12, width: "100%", minWidth: 900 }}>
            <thead>
              <tr style={{ color: "#888", textAlign: "right", borderBottom: "1px solid #333" }}>
                <th style={{ textAlign: "left", padding: "6px 10px" }}>#</th>
                <th style={{ textAlign: "left", padding: "6px 10px" }}>Pool</th>
                <th style={{ padding: "6px 10px" }}>Age</th>
                <th style={{ padding: "6px 10px" }}>Price</th>
                <th style={{ padding: "6px 10px" }}>TVL</th>
                <th style={{ padding: "6px 10px" }}>{win} Fees</th>
                <th style={{ padding: "6px 10px" }}>Fees/TVL</th>
                <th style={{ padding: "6px 10px" }}>{win} Vol</th>
                <th style={{ padding: "6px 10px" }}>Txns</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.address} style={{ borderBottom: "1px solid #1a1a1a", textAlign: "right" }}>
                  <td style={{ textAlign: "left", padding: "6px 10px", color: "#666" }}>{i + 1}</td>
                  <td style={{ textAlign: "left", padding: "6px 10px" }}>
                    {r.token0.symbol} / {r.token1.symbol}{" "}
                    <span style={{ color: "#e5a00d", fontSize: 10 }}>{feeLabel(r.feeTier)}</span>
                  </td>
                  <td style={{ padding: "6px 10px", color: "#aaa" }}>{age(r.ageMs)}</td>
                  <td style={{ padding: "6px 10px" }}>{r.priceUsd ? usd(r.priceUsd) : "—"}</td>
                  <td style={{ padding: "6px 10px" }}>{usd(r.tvlUsd)}</td>
                  <td style={{ padding: "6px 10px", color: "#6c6" }}>{usd(r.feesUsd)}</td>
                  <td style={{ padding: "6px 10px", color: "#aaa" }}>{r.tvlUsd >= 1 ? pct(r.feesUsd / r.tvlUsd) : "—"}</td>
                  <td style={{ padding: "6px 10px" }}>{usd(r.volumeUsd)}</td>
                  <td style={{ padding: "6px 10px", color: "#aaa" }}>{r.txns.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
