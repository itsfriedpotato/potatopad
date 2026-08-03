import { NextRequest, NextResponse } from "next/server";
import type { Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { GeckoTerminalProvider } from "@/lib/terminal/providers/geckoterminal";
import { POOL_REF_RE } from "@/lib/terminal/providers/types";

/** Recent trades for the pool-page Trades tab. Proxies GT's trades feed (key server-side). */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const CACHE_TTL_MS = 12_000;

type Cached = { at: number; body: unknown };
const cache = new Map<string, Cached>();

export async function GET(req: NextRequest) {
  const pool = req.nextUrl.searchParams.get("pool");
  if (!pool || !POOL_REF_RE.test(pool)) {
    return NextResponse.json({ error: "bad pool address" }, { status: 400 });
  }
  const key = pool.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }
  try {
    const provider = new GeckoTerminalProvider(TERMINAL_CHAIN_ID);
    const trades = await provider.getTrades(pool as Address);
    const body = { pool, trades };
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "trades failed" }, { status: 502 });
  }
}
