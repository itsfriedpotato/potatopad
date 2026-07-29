import { NextRequest, NextResponse } from "next/server";
import { robinhoodChain } from "@/lib/config";
import { GeckoTerminalProvider } from "@/lib/terminal/providers/geckoterminal";
import type { PoolTab, Window } from "@/lib/terminal/providers/types";

/**
 * Screener data for the LP terminal. Proxies CoinGecko's on-chain API so the
 * COINGECKO_API_KEY stays server-side, and caches the result in-memory so a
 * burst of screener loads collapses to one upstream call per (tab,window).
 *
 * Robinhood-only for v1 (the only chain GT indexes here). The PoolDataProvider
 * abstraction means adding a GT-covered chain later is a one-line provider swap.
 */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const CACHE_TTL_MS = 20_000;
const TABS: PoolTab[] = ["top", "trending", "new"];
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

type Cached = { at: number; body: unknown };
const cache = new Map<string, Cached>();

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const tab = (sp.get("tab") as PoolTab) ?? "top";
  const window = (sp.get("window") as Window) ?? "24h";
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 100, 1), 300);
  if (!TABS.includes(tab)) return NextResponse.json({ error: "bad tab" }, { status: 400 });
  if (!WINDOWS.includes(window)) return NextResponse.json({ error: "bad window" }, { status: 400 });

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
