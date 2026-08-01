"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import ApeInModal, { apeable } from "@/components/terminal/ApeInModal";
import { ScreenerSkeleton } from "@/components/terminal/Skeleton";
import { useTerminalGate } from "@/components/terminal/TerminalGate";
import { UNIV3_DEX, type PoolRow, type Protocol, type PoolTab, type Window } from "@/lib/terminal/providers/types";

/**
 * LP terminal — Phase 1 screener. Dense Meteora-style table over CoinGecko-
 * ranked Robinhood pools: token logos, fee badges, trend sparklines, sortable
 * columns, token search, favorites (localStorage), and an Ape-In stub tagged
 * SOON until swaps land in Phase 4. Data via /api/terminal/pools (Pro key
 * server-side). Row count is the active set GT ranks, not all 211k pools.
 */

// ---- tabs / windows -------------------------------------------------------

const TABS: { id: PoolTab | "favorites"; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
  { id: "favorites", label: "★ Favorites" },
];
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

// ---- formatters -----------------------------------------------------------

const compact = (n: number): string => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(a >= 1 ? 0 : 2);
};
const usd = (n: number): string => `$${compact(n)}`;
const pct = (frac: number): string => `${(frac * 100).toFixed(2)}%`;
const feeLabel = (t: number): string => `${(t / 10_000).toFixed(t < 3000 ? 2 : t < 10_000 ? 1 : 0)}%`;
const ratio = (n: number): string => `${n.toFixed(2)}x`;
/** Annualize a window's fee yield into an APR: 24h x365, 6h x1460, 1h x8760, 5m x105120. */
const annualFactor = (w: Window): number => (w === "5m" ? 105_120 : w === "1h" ? 8760 : w === "6h" ? 1460 : 365);
const aprPct = (feesUsd: number, tvlUsd: number, w: Window): string => {
  if (tvlUsd < 1) return "—";
  const apr = (feesUsd / tvlUsd) * annualFactor(w) * 100;
  if (apr >= 1_000_000) return ">1M%";
  if (apr >= 1000) return `${Math.round(apr).toLocaleString()}%`;
  return `${apr.toFixed(1)}%`;
};
const ageStr = (ms: number): string => {
  if (!ms) return "—";
  const d = ms / 86_400_000;
  if (d >= 1) return `${Math.floor(d)}d`;
  const h = ms / 3_600_000;
  if (h >= 1) return `${Math.floor(h)}h`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m`;
};

/** Price with DexScreener-style subscript notation for tiny memecoin prices. */
function Price({ n }: { n: number }) {
  if (!n) return <span className="text-[#57534E]">—</span>;
  if (n >= 1) return <>${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}</>;
  if (n >= 0.01) return <>${n.toFixed(4)}</>;
  const dec = n.toFixed(20).split(".")[1] ?? "";
  let z = 0;
  while (dec[z] === "0") z++;
  const sig = dec.slice(z, z + 3).replace(/0+$/, "") || "0";
  return (
    <>
      $0.0<sub className="text-[9px]">{z}</sub>
      {sig}
    </>
  );
}

// ---- little components -----------------------------------------------------

function Avatar({ symbol, logo }: { symbol: string; logo?: string }) {
  const [err, setErr] = useState(false);
  const cls = "h-7 w-7 rounded-full ring-2 ring-[#0C0A09] bg-[#1C1917] object-cover";
  if (logo && !err) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt={symbol} onError={() => setErr(true)} className={cls} />;
  }
  return (
    <div className={`${cls} flex items-center justify-center text-[9px] font-semibold text-[#A8A29E]`}>
      {symbol?.[0]?.toUpperCase() ?? "?"}
    </div>
  );
}

const VERSION_STYLE: Record<Protocol, string> = {
  v4: "bg-violet-500/15 text-violet-300",
  v3: "bg-sky-500/15 text-sky-300",
  v2: "bg-[#241c14] text-[#A8A29E]",
  other: "bg-[#241c14] text-[#78716C]",
};
/** Short protocol label; a non-Uniswap dex shows its family (pons, curve, …). */
const shortDex = (dex: string): string => dex.replace(/-robinhood$/, "").slice(0, 12);
function VersionBadge({ version, dex }: { version: Protocol; dex: string }) {
  const label = version === "other" ? shortDex(dex) || "dex" : version.toUpperCase();
  return (
    <span className={`rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${VERSION_STYLE[version]}`} title={dex || "unknown dex"}>
      {label}
    </span>
  );
}

/** Which pools the terminal's write paths (LP mint, swap) are wired for. */
const canTrade = (r: PoolRow): boolean => r.dex === UNIV3_DEX;

function Sparkline({ data, changePct }: { data: number[]; changePct: number }) {
  if (!data || data.length < 2) return <span className="text-[#3F3B39]">—</span>;
  const w = 60;
  const h = 20;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const pts = data
    .map((v, i) => `${((i / (data.length - 1)) * w).toFixed(1)},${(h - ((v - min) / range) * h).toFixed(1)}`)
    .join(" ");
  const color = changePct > 0.0005 ? "#4ADE80" : changePct < -0.0005 ? "#F87171" : "#A8A29E";
  return (
    <svg width={w} height={h} className="overflow-visible" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ---- sorting --------------------------------------------------------------

type SortKey = "age" | "price" | "mcap" | "tvl" | "fees" | "feesTvl" | "vol" | "volTvl" | "txns" | "traders";
const sortValue = (r: PoolRow, k: SortKey): number => {
  switch (k) {
    case "age": return r.ageMs;
    case "price": return r.priceUsd;
    case "mcap": return r.mcapUsd;
    case "traders": return r.traders;
    case "tvl": return r.tvlUsd;
    case "fees": return r.feesUsd;
    case "feesTvl": return r.tvlUsd >= 1 ? r.feesUsd / r.tvlUsd : -1;
    case "vol": return r.volumeUsd;
    case "volTvl": return r.volTvl;
    case "txns": return r.txns;
  }
};

// ---- page -----------------------------------------------------------------

export default function TerminalPage() {
  const router = useRouter();
  const { ready, gate } = useTerminalGate();
  const [tab, setTab] = useState<PoolTab | "favorites">("trending");
  const [win, setWin] = useState<Window>("24h");
  const [rows, setRows] = useState<PoolRow[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);
  const [favs, setFavs] = useState<Set<string>>(new Set());
  const [apeRow, setApeRow] = useState<PoolRow | null>(null);

  // load favorites once
  useEffect(() => {
    try {
      const raw = localStorage.getItem("terminal_favs");
      if (raw) setFavs(new Set(JSON.parse(raw) as string[]));
    } catch {
      /* ignore */
    }
  }, []);

  const toggleFav = (addr: string) => {
    setFavs((prev) => {
      const next = new Set(prev);
      if (next.has(addr)) next.delete(addr);
      else next.add(addr);
      try {
        localStorage.setItem("terminal_favs", JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // fetch (favorites reuses the top list, then filters client-side)
  useEffect(() => {
    let live = true;
    setState("loading");
    const serverTab: PoolTab = tab === "favorites" ? "top" : tab;
    const limit = tab === "favorites" ? 300 : 150;
    fetch(`/api/terminal/pools?tab=${serverTab}&window=${win}&limit=${limit}`)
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
        setErr(String(e?.message ?? e));
        setState("error");
      });
    return () => {
      live = false;
    };
  }, [tab, win]);

  const visible = useMemo(() => {
    let list = rows;
    if (tab === "favorites") list = list.filter((r) => favs.has(r.address));
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.token0.symbol.toLowerCase().includes(q) ||
          r.token1.symbol.toLowerCase().includes(q) ||
          r.address.toLowerCase().includes(q),
      );
    }
    if (sort) {
      const dir = sort.dir === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => (sortValue(a, sort.key) - sortValue(b, sort.key)) * dir);
    }
    return list;
  }, [rows, tab, favs, query, sort]);

  const onSort = (key: SortKey) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }));

  // Aggregate stats across the rows currently shown (respects search / favorites
  // / window). TVL and fees are per-pool so summing is honest; we never sum mcap
  // (it is per-token and repeats across a token's fee tiers).
  const stats = useMemo(() => {
    let tvl = 0;
    let vol = 0;
    let fees = 0;
    for (const r of visible) {
      tvl += r.tvlUsd || 0;
      vol += r.volumeUsd || 0;
      fees += r.feesUsd || 0;
    }
    return { count: visible.length, tvl, vol, fees };
  }, [visible]);

  if (!ready) return null; // wait for hydration before deciding access
  if (gate) return gate; // not on the allowlist — show the private-beta screen

  return (
    // The dense screener wants width, but the app layout boxes every page into
    // max-w-6xl. Break out to a wider, viewport-centered band (capped at the
    // viewport so it never forces a horizontal scrollbar) just for the terminal.
    <div className="relative left-1/2 min-h-screen w-[min(1440px,100vw-1rem)] -translate-x-1/2 bg-[#0C0A09] px-3 py-6 sm:px-4">
      {/* header */}
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#E8E1DF]">LP Terminal</h1>
          <p className="text-xs text-[#78716C]">
            Robinhood pools · Uniswap v3 &amp; v4 concentrated liquidity via CoinGecko · {visible.length} shown
          </p>
        </div>
        <Link
          href="/terminal/positions"
          className="shrink-0 rounded-lg border border-[#352a1f] bg-[#17130f] px-3 py-1.5 text-xs font-semibold text-[#A8A29E] transition-colors hover:text-[#E8E1DF]"
        >
          My positions →
        </Link>
      </div>

      {/* aggregate stats bar */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard label="Pools shown" value={stats.count.toLocaleString()} />
        <StatCard label="TVL · shown" value={usd(stats.tvl)} />
        <StatCard label={`${win} Volume · shown`} value={usd(stats.vol)} />
        <StatCard label={`${win} Fees · shown`} value={usd(stats.fees)} accent />
      </div>

      {/* controls */}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg bg-[#1C1917] p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === t.id ? "bg-amber-500 text-[#0C0A09]" : "text-[#A8A29E] hover:text-[#E8E1DF]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex gap-1">
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWin(w)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                win === w
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                  : "border-[#352a1f] text-[#78716C] hover:text-[#A8A29E]"
              }`}
            >
              {w}
            </button>
          ))}
        </div>

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search symbol or address…"
          className="ml-auto w-full max-w-[240px] rounded-lg border border-[#352a1f] bg-[#221F1E] px-3 py-1.5 text-xs text-[#E8E1DF] placeholder-[#78716C] outline-none focus:border-amber-500/60"
        />
      </div>

      {state === "loading" && <ScreenerSkeleton />}
      {state === "error" && <p className="py-10 text-center text-sm text-red-400">error: {err}</p>}
      {state === "ok" && visible.length === 0 && (
        <p className="py-10 text-center text-sm text-[#78716C]">
          {tab === "favorites" ? "no favorites yet — tap ★ on a pool" : "no pools match"}
        </p>
      )}

      {state === "ok" && visible.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-[#2a2119]">
          <table className="w-full min-w-[1080px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#2a2119] text-[11px] uppercase tracking-wider text-[#78716C]">
                <Th className="w-8 pl-3 text-left">#</Th>
                <Th className="text-left">Pool</Th>
                <Th className="text-center">Trend</Th>
                <Th sortable active={sort?.key === "age"} dir={sort?.dir} onClick={() => onSort("age")}>Age</Th>
                <Th sortable active={sort?.key === "price"} dir={sort?.dir} onClick={() => onSort("price")}>Price</Th>
                <Th sortable active={sort?.key === "mcap"} dir={sort?.dir} onClick={() => onSort("mcap")}>MCap</Th>
                <Th sortable active={sort?.key === "tvl"} dir={sort?.dir} onClick={() => onSort("tvl")}>TVL</Th>
                <Th sortable active={sort?.key === "fees"} dir={sort?.dir} onClick={() => onSort("fees")}>{win} Fees</Th>
                <Th sortable active={sort?.key === "feesTvl"} dir={sort?.dir} onClick={() => onSort("feesTvl")} title={`${win} fee yield annualized`}>APR</Th>
                <Th sortable active={sort?.key === "vol"} dir={sort?.dir} onClick={() => onSort("vol")}>{win} Vol</Th>
                <Th sortable active={sort?.key === "volTvl"} dir={sort?.dir} onClick={() => onSort("volTvl")}>Vol/TVL</Th>
                <Th sortable active={sort?.key === "txns"} dir={sort?.dir} onClick={() => onSort("txns")}>Txns</Th>
                <Th sortable active={sort?.key === "traders"} dir={sort?.dir} onClick={() => onSort("traders")} title={`unique traders (buyers + sellers), ${win}`}>Traders</Th>
                <Th className="pr-3 text-right">Ape</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => {
                const faved = favs.has(r.address);
                return (
                  <tr
                    key={r.address}
                    onClick={() => router.push(`/terminal/${r.address}`)}
                    className="cursor-pointer border-b border-[#221b14] transition-colors hover:bg-[#1a140e]"
                  >
                    <td className="py-2 pl-3 text-left">
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleFav(r.address); }}
                        aria-pressed={faved}
                        aria-label={`${faved ? "Unfavorite" : "Favorite"} ${r.token0.symbol}/${r.token1.symbol}`}
                        title={faved ? "Unfavorite" : "Favorite"}
                        className={`text-sm leading-none transition-colors ${faved ? "text-amber-400" : "text-[#44403C] hover:text-[#78716C]"}`}
                      >
                        <span aria-hidden>★</span>
                      </button>
                    </td>
                    <td className="py-2">
                      <Link href={`/terminal/${r.address}`} className="flex items-center gap-2 hover:opacity-80">
                        <div className="flex -space-x-1.5">
                          <Avatar symbol={r.token0.symbol} logo={r.token0.logo} />
                          <Avatar symbol={r.token1.symbol} logo={r.token1.logo} />
                        </div>
                        <span className="font-medium text-[#E8E1DF]">
                          {r.token0.symbol}
                          <span className="text-[#57534E]">/</span>
                          {r.token1.symbol}
                        </span>
                        <span className="rounded bg-[#241c14] px-1 py-0.5 text-[10px] text-amber-400/90">
                          {feeLabel(r.feeTier)}
                        </span>
                        <VersionBadge version={r.version} dex={r.dex} />
                      </Link>
                    </td>
                    <td className="py-2 text-center">
                      <div className="inline-flex">
                        <Sparkline data={r.sparkline} changePct={r.priceChangePct} />
                      </div>
                    </td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#A8A29E]">{ageStr(r.ageMs)}</td>
                    <td className="py-2 text-right">
                      <div className="font-mono text-xs tabular-nums text-[#E8E1DF]"><Price n={r.priceUsd} /></div>
                      <div className={`font-mono text-[10px] tabular-nums ${r.priceChangePct > 0.0005 ? "text-emerald-400/80" : r.priceChangePct < -0.0005 ? "text-red-400/80" : "text-[#57534E]"}`}>
                        {r.priceChangePct > 0 ? "+" : ""}{(r.priceChangePct * 100).toFixed(1)}%
                      </div>
                    </td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#E8E1DF]">{r.mcapUsd ? usd(r.mcapUsd) : "—"}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#E8E1DF]">{usd(r.tvlUsd)}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-teal-300">{usd(r.feesUsd)}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-amber-400/90">{aprPct(r.feesUsd, r.tvlUsd, win)}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#E8E1DF]">{usd(r.volumeUsd)}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#A8A29E]">{r.volTvl ? ratio(r.volTvl) : "—"}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#A8A29E]">{r.txns.toLocaleString()}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums text-[#A8A29E]">{r.traders ? r.traders.toLocaleString() : "—"}</td>
                    <td className="py-2 pr-3 text-right">
                      {apeable(r.token0, r.token1).ok && canTrade(r) ? (
                        <button
                          onClick={(e) => { e.stopPropagation(); setApeRow(r); }}
                          aria-label={`Ape in ${r.token0.symbol}`}
                          className="rounded-md bg-amber-500/90 px-2 py-1 text-[10px] font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400"
                        >
                          <span aria-hidden>⚡</span> Ape
                        </button>
                      ) : (
                        <button
                          disabled
                          title={!canTrade(r) ? (r.version === "v4" ? "Uniswap v4 pool — trading coming" : "Uniswap v3 pools only") : "WETH-paired pools only"}
                          className="cursor-not-allowed rounded-md border border-[#352a1f] px-2 py-1 text-[10px] font-semibold text-[#57534E]"
                        >
                          <span aria-hidden>⚡</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {apeRow && (
        <ApeInModal
          pool={apeRow.address}
          token0={apeRow.token0}
          token1={apeRow.token1}
          feeTier={apeRow.feeTier}
          onClose={() => setApeRow(null)}
        />
      )}
    </div>
  );
}

// ---- header stat card ------------------------------------------------------

function StatCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-lg border border-[#2a2119] bg-[#17120d] px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-[#78716C]">{label}</div>
      <div className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${accent ? "text-teal-300" : "text-[#E8E1DF]"}`}>
        {value}
      </div>
    </div>
  );
}

// ---- table header cell ----------------------------------------------------

function Th({
  children,
  className = "text-right",
  sortable = false,
  active = false,
  dir,
  onClick,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  sortable?: boolean;
  active?: boolean;
  dir?: "asc" | "desc";
  onClick?: () => void;
  title?: string;
}) {
  return (
    <th
      className={`whitespace-nowrap px-3 py-2 font-semibold ${className}`}
      aria-sort={sortable ? (active ? (dir === "asc" ? "ascending" : "descending") : "none") : undefined}
    >
      {sortable ? (
        <button
          onClick={onClick}
          title={title}
          className={`inline-flex items-center gap-1 transition-colors hover:text-[#E8E1DF] ${active ? "text-amber-400" : ""}`}
        >
          {children}
          {active && (
            <span className="text-[9px]" aria-hidden>
              {dir === "asc" ? "▲" : "▼"}
            </span>
          )}
        </button>
      ) : (
        children
      )}
    </th>
  );
}
