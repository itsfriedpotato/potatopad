import { NextRequest, NextResponse } from "next/server";
import { robinhoodChain } from "@/lib/config";
import { MAX_QUERY_LEN, MIN_QUERY_LEN, searchPoolRows } from "@/lib/terminal/poolSearch";
import { GeckoTerminalProvider } from "@/lib/terminal/providers/geckoterminal";
import type { PoolTab, Window } from "@/lib/terminal/providers/types";

/**
 * Screener data for the LP terminal. Proxies CoinGecko's on-chain API so the
 * COINGECKO_API_KEY stays server-side, and caches the result in-memory so a
 * burst of screener loads collapses to one upstream call per (tab,window).
 *
 * Two modes on the one route, because both return the identical PoolRow shape
 * and the screener swaps between them in place:
 *   - no `q`  -> the ranked page (tab = top/trending/new).
 *   - `q=...` -> a chain-wide symbol/name search (lib/terminal/poolSearch), so a
 *     pool outside the ranked page is findable instead of reading as nonexistent.
 *
 * Robinhood-only for v1 (the only chain GT indexes here). The PoolDataProvider
 * abstraction means adding a GT-covered chain later is a one-line provider swap.
 */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const CACHE_TTL_MS = 20_000;
/** Search results move slower than the ranked page and cost more to build. */
const SEARCH_CACHE_TTL_MS = 60_000;
/** Hard cap on distinct cached queries — the key space is user-typed, so unbounded otherwise. */
const SEARCH_CACHE_MAX = 200;
const TABS: PoolTab[] = ["top", "trending", "new"];
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

type Cached = { at: number; body: unknown };
const cache = new Map<string, Cached>();
const searchCache = new Map<string, Cached>();

/** Insert with LRU-ish eviction: Map preserves insertion order, so drop the oldest key. */
function rememberSearch(key: string, body: unknown) {
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest !== undefined) searchCache.delete(oldest);
  }
  searchCache.set(key, { at: Date.now(), body });
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const tab = (sp.get("tab") as PoolTab) ?? "top";
  const window = (sp.get("window") as Window) ?? "24h";
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 100, 1), 300);
  const q = (sp.get("q") ?? "").trim();
  if (!TABS.includes(tab)) return NextResponse.json({ error: "bad tab" }, { status: 400 });
  if (!WINDOWS.includes(window)) return NextResponse.json({ error: "bad window" }, { status: 400 });

  // ---- search mode --------------------------------------------------------
  if (q) {
    if (q.length < MIN_QUERY_LEN || q.length > MAX_QUERY_LEN) {
      return NextResponse.json({ error: "bad query" }, { status: 400 });
    }
    // Window is part of the key: volume/fees/txns/sparkline are all per-window,
    // so a 24h result must never be served into a 5m table.
    const key = `${q.toLowerCase()}:${window}:${limit}`;
    const cached = searchCache.get(key);
    if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
      return NextResponse.json(cached.body, { headers: { "x-cache": "hit" } });
    }
    try {
      const { rows, partial } = await searchPoolRows(TERMINAL_CHAIN_ID, q, window, limit);
      const body = { chainId: TERMINAL_CHAIN_ID, q, window, count: rows.length, rows, partial };
      // A partial answer (launch feed still cold-scanning) is never cached: the
      // retry a few seconds later is the one worth keeping.
      if (!partial) rememberSearch(key, body);
      return NextResponse.json(body, { headers: { "x-cache": partial ? "skip" : "miss" } });
    } catch (e) {
      if (cached) return NextResponse.json(cached.body, { headers: { "x-cache": "stale" } });
      const msg = e instanceof Error ? e.message : "pool search failed";
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  // ---- ranked page --------------------------------------------------------
  const cacheKey = `${tab}:${window}:${limit}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }

  try {
    const provider = new GeckoTerminalProvider(TERMINAL_CHAIN_ID);
    const rows = await provider.listPools({ tab, window, limit });
    const body = { chainId: TERMINAL_CHAIN_ID, tab, window, count: rows.length, rows };
    cache.set(cacheKey, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    // Serve stale on upstream failure rather than a hard error, if we have any.
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    const msg = e instanceof Error ? e.message : "screener fetch failed";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
