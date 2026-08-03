"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import { CreatePoolModal } from "@/components/terminal/CreatePoolCard";
import { ScreenerSkeleton } from "@/components/terminal/Skeleton";
import { isHexAddress, resolvePoolRef } from "@/lib/terminal/resolvePool";
import { type PoolRow, type Protocol, type PoolTab, type Window } from "@/lib/terminal/providers/types";

/**
 * Liquidity Terminal screener. Dense Meteora-style table over CoinGecko-ranked
 * Robinhood pools: token logos, fee badges, trend sparklines, sortable columns,
 * token search and favorites (localStorage). Every row opens the pool's LP page.
 *
 * Rows themselves are LP-only (a row opens the pool's LP page, not a swap); the
 * header carries a "Buy tokens" link out to the launchpad so someone who lands
 * here without a bag has an obvious way to get one, which also happens to be
 * what the $20 access gate asks for. Per-pool buying still lives on the pool and
 * token pages, where ApeInModal has the pool it needs. Data via
 * /api/terminal/pools (Pro key server-side). Row count is the active set GT
 * ranks, not all 211k pools.
 *
 * Lives in a component (not app/terminal/page.tsx) so the view can be rendered
 * outside the wallet gate for visual QA, and so the page file stays a thin
 * gate wrapper.
 */

// ---- tabs / windows -------------------------------------------------------

const TABS: { id: PoolTab | "favorites"; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "trending", label: "Trending" },
  { id: "new", label: "New" },
  { id: "favorites", label: "★ Favorites" },
];
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

/** Below this a symbol search is too broad to be worth a round trip. */
const SEARCH_MIN_CHARS = 2;
/** Typing pause before the server search fires, so it is one request, not one per key. */
const SEARCH_DEBOUNCE_MS = 350;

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
const shortAddr = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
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
  const cls = "h-7 w-7 shrink-0 rounded-full ring-2 ring-[#17130f] bg-[#1C1917] object-cover";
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
  v4: "border-violet-500/25 bg-violet-500/10 text-violet-300",
  v3: "border-sky-500/25 bg-sky-500/10 text-sky-400",
  v2: "border-[#352a1f] bg-[#241c14] text-[#A8A29E]",
  other: "border-[#352a1f] bg-[#241c14] text-[#78716C]",
};
/** Short protocol label; a non-Uniswap dex shows its family (pons, curve, …). */
const shortDex = (dex: string): string => dex.replace(/-robinhood$/, "").slice(0, 12);
function VersionBadge({ version, dex }: { version: Protocol; dex: string }) {
  const label = version === "other" ? shortDex(dex) || "dex" : version.toUpperCase();
  return (
    <span
      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${VERSION_STYLE[version]}`}
      title={dex || "unknown dex"}
    >
      {label}
    </span>
  );
}

/** Which pools the terminal's write paths (LP mint, swap) are wired for. */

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
    // A pool with no `pool_created_at` gets ageMs 0 and renders "—". Sorting the
    // raw 0 floats those unknowns to the TOP of the default (desc) sort as if they
    // were the oldest. Push them past the real values with the same -1 sentinel
    // feesTvl uses, so unknown age sorts to the BOTTOM.
    case "age": return r.ageMs > 0 ? r.ageMs : -1;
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

// ---- view -----------------------------------------------------------------

export default function ScreenerView() {
  const router = useRouter();
  const [tab, setTab] = useState<PoolTab | "favorites">("trending");
  const [win, setWin] = useState<Window>("24h");
  const [rows, setRows] = useState<PoolRow[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);
  const [favs, setFavs] = useState<Set<string>>(new Set());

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

  // What the LOADED page yields for the current tab/search. Kept separate from
  // what is rendered because it is also the trigger for the server search below:
  // if searched-in rows fed back into this list, the trigger would flip false the
  // moment results arrived, clear them, flip true again, and flicker forever.
  const localVisible = useMemo(() => {
    // Uniswap v4 pools are hidden for now (LP/swap write paths aren't wired) — the
    // subtitle says "v4 soon" instead of listing them.
    let list = rows.filter((r) => r.version !== "v4");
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
    return list;
  }, [rows, tab, favs, query]);

  // ---- server-side symbol search ------------------------------------------
  // The loaded page is only the ~150 pools CoinGecko ranks, so a symbol outside
  // it ("chip") matched nothing locally and read as "this token does not exist".
  // When the local filter comes up empty on a symbol-ish query, ask the API to
  // search the whole chain (GT search + our own launch feed) and render the hits.
  const trimmedQuery = query.trim();
  const isAddrQuery = isHexAddress(trimmedQuery);
  const [searchRows, setSearchRows] = useState<PoolRow[]>([]);
  // "warming" = the server answered but could not consult every source yet (the
  // launch feed's first scan). Distinct from "done" so an incomplete empty result
  // never renders as "no pools match", which is the very lie this fix exists to kill.
  const [searchState, setSearchState] = useState<
    "idle" | "searching" | "done" | "warming" | "error"
  >("idle");
  // Repeat queries (backspacing, retyping) never hit the network again.
  const searchCache = useRef(new Map<string, PoolRow[]>());

  const wantsSearch =
    state === "ok" &&
    // Favorites is a local set by definition; pulling in pools you never starred
    // would contradict the tab.
    tab !== "favorites" &&
    localVisible.length === 0 &&
    trimmedQuery.length >= SEARCH_MIN_CHARS &&
    // A 0x query belongs to the on-chain address resolver below, not to a text search.
    !trimmedQuery.toLowerCase().startsWith("0x");

  useEffect(() => {
    if (!wantsSearch) {
      // keep the same array identity when already empty, so typing inside a
      // query that DOES match locally re-renders nothing extra
      setSearchRows((prev) => (prev.length === 0 ? prev : []));
      setSearchState("idle");
      return;
    }
    // The window is part of the key: volume/fees/txns are per-window, so a 24h
    // result must never linger in a 5m table (or its aggregate stats).
    const key = `${trimmedQuery.toLowerCase()}:${win}`;
    const cached = searchCache.current.get(key);
    if (cached) {
      setSearchRows(cached);
      setSearchState("done");
      return;
    }
    let live = true;
    const ctl = new AbortController();
    setSearchState("searching");
    // Debounced: one request per pause in typing, and the in-flight one is
    // aborted the moment another keystroke lands.
    const timer = setTimeout(() => {
      fetch(
        `/api/terminal/pools?q=${encodeURIComponent(trimmedQuery)}&window=${win}&limit=50`,
        { signal: ctl.signal },
      )
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
          return j;
        })
        .then((j) => {
          if (!live) return;
          const found = (j.rows ?? []) as PoolRow[];
          // `partial` means a source was still warming up server-side; caching it
          // would pin an incomplete answer for the rest of the session.
          if (!j.partial) searchCache.current.set(key, found);
          setSearchRows(found);
          setSearchState(j.partial && found.length === 0 ? "warming" : "done");
        })
        .catch(() => {
          if (!live) return; // superseded or aborted
          setSearchRows([]);
          setSearchState("error");
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [wantsSearch, trimmedQuery, win]);

  // What actually renders: the loaded page when it matches, otherwise whatever the
  // server search found. Searched-in rows are ordinary PoolRows, so sorting,
  // favorites and the aggregate stats treat them exactly like loaded ones.
  const visible = useMemo(() => {
    // The searched set is NOT re-filtered by the query text: the server already
    // matched it, and GT also matches token names, so a legitimate hit can have
    // the query in neither symbol.
    const base = localVisible.length > 0 ? localVisible : searchRows.filter((r) => r.version !== "v4");
    if (!sort) return base;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...base].sort((a, b) => (sortValue(a, sort.key) - sortValue(b, sort.key)) * dir);
  }, [localVisible, searchRows, sort]);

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

  // Address fallback: the screener only filters the ~150 pools CoinGecko ranks,
  // so a token/pool outside that set matches nothing. When the query IS a 40-hex
  // address and no loaded row matches, resolve it on-chain (read-only) and offer
  // a card that opens the pool directly. Gated on state==="ok" so it only fires
  // once we KNOW the loaded set doesn't contain it (no flash during load).
  // Gated on the LOADED set (not `visible`) so it is unaffected by the server
  // search, which never fires for a 0x query anyway.
  const needsResolve = state === "ok" && localVisible.length === 0 && isAddrQuery;
  const [resolveState, setResolveState] = useState<
    | { status: "idle" | "resolving" | "notfound" | "unsupported" | "error" }
    | { status: "found"; pool: Address; via: "pool" | "token"; input: string }
  >({ status: "idle" });

  useEffect(() => {
    if (!needsResolve) {
      setResolveState({ status: "idle" });
      return;
    }
    let live = true;
    const input = trimmedQuery;
    setResolveState({ status: "resolving" });
    resolvePoolRef(input)
      .then((res) => {
        if (!live) return; // a newer query superseded this lookup
        if (!res) setResolveState({ status: "notfound" });
        // Pool-shaped but not v3 (e.g. a Uniswap v2 pair): the pool page can't
        // render it, so say so instead of offering a link into a dead end.
        else if (res.via === "unsupported") setResolveState({ status: "unsupported" });
        else setResolveState({ status: "found", pool: res.pool, via: res.via, input });
      })
      .catch(() => {
        // A thrown error is a transport/RPC failure, NOT proof the pool is absent —
        // surface it distinctly so we never tell the user "no pool" on a blip.
        if (live) setResolveState({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, [needsResolve, trimmedQuery]);

  // Create-pool overlay. `closeCreate` is memoized because the modal's Escape +
  // scroll-lock effect depends on it — an unstable callback would re-run that
  // effect every render and capture the already-locked overflow as the value to
  // restore, leaving the page unscrollable after close.
  const [createOpen, setCreateOpen] = useState(false);
  const closeCreate = useCallback(() => setCreateOpen(false), []);

  return (
    <div>
      {/* header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 sm:items-end">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-[#E8E1DF] sm:text-3xl">Liquidity Terminal</h1>
          <p className="mt-1.5 text-xs text-[#8A8079]">
            Robinhood pools · Uniswap v3 concentrated liquidity · v4 soon · {visible.length} shown
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {/* Modal, not a route hop: creating a pool is a short form, and staying
              on the screener keeps the user's tab/search/sort state intact.
              /terminal/create still exists for deep links. */}
          {/* Two tiers on purpose: Portfolio is where you go back to, so it is the
              solid gold one; Create pool and Buy tokens are rarer and stay outlined.
              All were muted grey on near-black before, which read as disabled.
              Buy tokens carries the teal accent so trading reads as a different
              kind of action from the gold LP ones. */}
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#28403c] bg-[#141a19] px-4 py-2.5 text-xs font-semibold text-[#E8E1DF] shadow-sm shadow-black/40 transition-all hover:border-teal-400/50 hover:bg-[#182220] hover:text-teal-300 active:scale-[0.98]"
          >
            <svg
              width={13}
              height={13}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              className="text-teal-400"
            >
              <circle cx="9" cy="20" r="1.4" />
              <circle cx="18" cy="20" r="1.4" />
              <path d="M2 3h2.2l2.4 12h11.6l2.3-8H6" />
            </svg>
            Buy tokens
          </Link>
          <button
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#3a2f22] bg-[#1C1714] px-4 py-2.5 text-xs font-semibold text-[#E8E1DF] shadow-sm shadow-black/40 transition-all hover:border-amber-500/50 hover:bg-[#241c14] hover:text-amber-300 active:scale-[0.98]"
          >
            <span aria-hidden className="text-sm font-bold leading-none text-amber-400">
              +
            </span>
            Create pool
          </button>
          <Link
            href="/terminal/positions"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-bold text-[#0C0A09] shadow-sm shadow-amber-500/25 transition-all hover:bg-amber-400 active:scale-[0.98]"
          >
            Portfolio
            <svg
              width={13}
              height={13}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </Link>
        </div>
      </div>

      {/* aggregate stats bar */}
      {/* 2-up on phones, not 1-up: four stacked cards pushed the table a whole
          screen down before you could see a single pool. */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Pools shown" value={stats.count.toLocaleString()} />
        <StatCard label="TVL" value={usd(stats.tvl)} />
        <StatCard label={`${win} Volume`} value={usd(stats.vol)} />
        <StatCard label={`${win} Fees`} value={usd(stats.fees)} accent />
      </div>

      {/* controls: tabs, time window and search share one panel */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#2a2119] bg-[#100e0d] p-2.5">
        <div className="flex flex-wrap gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? "bg-amber-500 text-[#0C0A09]"
                  : "text-[#8A8079] hover:bg-[#1C1917] hover:text-[#E8E1DF]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <span aria-hidden className="hidden h-6 w-px shrink-0 bg-[#2a2119] sm:block" />

        <div className="flex gap-0.5 rounded-lg border border-[#2a2119] bg-[#17130f] p-0.5">
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWin(w)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                win === w
                  ? "bg-[#2a2119] text-amber-400"
                  : "text-[#57534E] hover:text-[#A8A29E]"
              }`}
            >
              {w}
            </button>
          ))}
        </div>

        <div className="relative ml-auto w-full sm:w-[260px]">
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#57534E]"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search symbol or address…"
            aria-label="Search pools by symbol or address"
            className="w-full rounded-lg border border-[#2a2119] bg-[#17130f] py-2 pl-8 pr-3 text-xs text-[#E8E1DF] placeholder-[#57534E] outline-none transition-colors focus:border-amber-500/60"
          />
        </div>
      </div>

      {/* address fallback: open a pool that isn't in the loaded set */}
      {needsResolve && (
        <div className="mb-4">
          {resolveState.status === "resolving" && (
            <p className="text-xs text-[#78716C]">Looking up that address on-chain…</p>
          )}
          {resolveState.status === "found" && (
            <Link
              href={`/terminal/${resolveState.pool}`}
              className="group flex items-center justify-between gap-3 rounded-2xl border border-[#2a2119] bg-[#17130f] px-4 py-3 transition-colors hover:border-amber-500/40 hover:bg-[#1a140e]"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-[10px] uppercase tracking-wider text-[#78716C]">
                  {resolveState.via === "token" ? "Token found · open its pool" : "Pool · not in the list"}
                </span>
                <span className="truncate font-mono text-sm text-[#E8E1DF]">
                  {shortAddr(resolveState.via === "token" ? resolveState.input : resolveState.pool)}
                </span>
              </span>
              <span className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#0C0A09] transition-colors group-hover:bg-amber-400">
                Open pool →
              </span>
            </Link>
          )}
          {resolveState.status === "notfound" && (
            <p className="text-xs text-[#78716C]">No pool found for that address.</p>
          )}
          {resolveState.status === "unsupported" && (
            <p className="text-xs text-[#78716C]">
              That address is a pool, but not a Uniswap v3 one. The terminal supports v3 pools only.
            </p>
          )}
          {resolveState.status === "error" && (
            <p className="text-xs text-[#78716C]">Couldn&apos;t reach the chain. Try again.</p>
          )}
        </div>
      )}

      {/* symbol search: the loaded page has nothing, so we asked the whole chain */}
      {wantsSearch && searchState === "searching" && (
        <p className="mb-4 text-xs text-[#78716C]">Searching every Robinhood pool for “{trimmedQuery}”…</p>
      )}
      {/* counts what actually renders (v4 rows are filtered out of `visible`) */}
      {wantsSearch && searchState === "done" && visible.length > 0 && (
        <p className="mb-3 text-[11px] text-[#78716C]">
          {visible.length === 1 ? "1 pool" : `${visible.length} pools`} found outside the ranked list.
        </p>
      )}
      {/* the launch index is still warming server-side: say so instead of
          claiming the token does not exist */}
      {wantsSearch && searchState === "warming" && (
        <p className="mb-4 text-xs text-[#78716C]">
          Still indexing our launches. Try that search again in a moment.
        </p>
      )}
      {wantsSearch && searchState === "error" && (
        <p className="mb-4 text-xs text-[#78716C]">Search is unavailable right now. Try again.</p>
      )}

      {state === "loading" && <ScreenerSkeleton />}
      {state === "error" && <p className="py-10 text-center text-sm text-red-400">error: {err}</p>}
      {state === "ok" &&
        visible.length === 0 &&
        !needsResolve &&
        searchState !== "searching" &&
        searchState !== "warming" &&
        searchState !== "error" && (
          <p className="py-10 text-center text-sm text-[#78716C]">
            {tab === "favorites" ? "no favorites yet — tap ★ on a pool" : "no pools match"}
          </p>
        )}

      {state === "ok" && visible.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-[#2a2119] bg-[#17130f]">
          <table className="w-full border-collapse text-sm sm:min-w-[1080px]">
            <thead>
              <tr className="border-b border-[#2a2119] bg-[#100e0d] text-[10px] uppercase tracking-[0.12em] text-[#8A8079]">
                <Th className="w-8 pl-3 text-left">#</Th>
                <Th className="text-left">Pool</Th>
                <Th className="hidden text-center sm:table-cell">Trend</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "age"} dir={sort?.dir} onClick={() => onSort("age")}>Age</Th>
                <Th sortable active={sort?.key === "price"} dir={sort?.dir} onClick={() => onSort("price")}>Price</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "mcap"} dir={sort?.dir} onClick={() => onSort("mcap")}>MCap</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "tvl"} dir={sort?.dir} onClick={() => onSort("tvl")}>TVL</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "fees"} dir={sort?.dir} onClick={() => onSort("fees")}>{win} Fees</Th>
                <Th sortable active={sort?.key === "feesTvl"} dir={sort?.dir} onClick={() => onSort("feesTvl")} title={`${win} fee yield annualized`}>APR</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "vol"} dir={sort?.dir} onClick={() => onSort("vol")}>{win} Vol</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "volTvl"} dir={sort?.dir} onClick={() => onSort("volTvl")}>Vol/TVL</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "txns"} dir={sort?.dir} onClick={() => onSort("txns")}>Txns</Th>
                <Th className="hidden text-right sm:table-cell" sortable active={sort?.key === "traders"} dir={sort?.dir} onClick={() => onSort("traders")} title={`unique traders (buyers + sellers), ${win}`}>Traders</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => {
                const faved = favs.has(r.address);
                return (
                  <tr
                    key={r.address}
                    onClick={() => router.push(`/terminal/${r.address}`)}
                    className="cursor-pointer border-b border-[#221b14] transition-colors last:border-b-0 hover:bg-amber-500/[0.045]"
                  >
                    <td className="py-2.5 pl-3 text-left">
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
                    <td className="py-2.5 pr-3">
                      <Link href={`/terminal/${r.address}`} className="flex items-center gap-2 hover:opacity-80">
                        <div className="flex -space-x-2">
                          <Avatar symbol={r.token0.symbol} logo={r.token0.logo} />
                          <Avatar symbol={r.token1.symbol} logo={r.token1.logo} />
                        </div>
                        <span className="whitespace-nowrap text-sm font-bold text-[#E8E1DF]">
                          {r.token0.symbol}
                          <span className="font-medium text-[#8A8079]">/{r.token1.symbol}</span>
                        </span>
                        <span className="shrink-0 rounded-md border border-[#352a1f] bg-[#241c14] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-400/90">
                          {feeLabel(r.feeTier)}
                        </span>
                        <VersionBadge version={r.version} dex={r.dex} />
                      </Link>
                    </td>
                    <td className="hidden py-2.5 text-center sm:table-cell">
                      <div className="inline-flex">
                        <Sparkline data={r.sparkline} changePct={r.priceChangePct} />
                      </div>
                    </td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#8A8079] sm:table-cell">{ageStr(r.ageMs)}</td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="font-mono text-xs tabular-nums text-[#E8E1DF]"><Price n={r.priceUsd} /></div>
                      <div className={`font-mono text-[10px] tabular-nums ${r.priceChangePct > 0.0005 ? "text-emerald-400" : r.priceChangePct < -0.0005 ? "text-red-400" : "text-[#57534E]"}`}>
                        {r.priceChangePct > 0 ? "+" : ""}{(r.priceChangePct * 100).toFixed(1)}%
                      </div>
                    </td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#8A8079] sm:table-cell">{r.mcapUsd ? usd(r.mcapUsd) : "—"}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums text-[#E8E1DF] sm:table-cell">{usd(r.tvlUsd)}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums text-teal-400 sm:table-cell">{usd(r.feesUsd)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs font-bold tabular-nums text-amber-400">{aprPct(r.feesUsd, r.tvlUsd, win)}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#E8E1DF] sm:table-cell">{usd(r.volumeUsd)}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#8A8079] sm:table-cell">{r.volTvl ? ratio(r.volTvl) : "—"}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#8A8079] sm:table-cell">{r.txns.toLocaleString()}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#8A8079] sm:table-cell">{r.traders ? r.traders.toLocaleString() : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {createOpen && <CreatePoolModal onClose={closeCreate} />}
    </div>
  );
}

// ---- header stat card ------------------------------------------------------

function StatCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="relative flex h-24 flex-col justify-between overflow-hidden rounded-xl border border-[#2a2119] bg-[#17130f] p-3 transition-colors hover:border-[#352a1f] hover:bg-[#1a140e] sm:h-28 sm:p-4">
      {/* gold wash — pointer-events-none so it never eats the card's hover */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-amber-500/[0.07] via-transparent to-transparent"
      />
      <div className="relative text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8A8079]">{label}</div>
      {/* value shrinks a step on phones so "$85.13M" cannot overflow a half-width card */}
      <div className={`relative truncate font-mono text-xl font-bold tabular-nums sm:text-2xl ${accent ? "text-teal-400" : "text-[#E8E1DF]"}`}>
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
      className={`whitespace-nowrap px-3 py-3 font-semibold ${className}`}
      aria-sort={sortable ? (active ? (dir === "asc" ? "ascending" : "descending") : "none") : undefined}
    >
      {sortable ? (
        <button
          onClick={onClick}
          title={title}
          className={`inline-flex items-center gap-1 uppercase tracking-[0.12em] transition-colors hover:text-[#E8E1DF] ${active ? "text-amber-400" : ""}`}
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
