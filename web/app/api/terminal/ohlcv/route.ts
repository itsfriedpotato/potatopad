import { NextRequest, NextResponse } from "next/server";
import type { Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { GeckoTerminalProvider } from "@/lib/terminal/providers/geckoterminal";
import { POOL_REF_RE, type Resolution } from "@/lib/terminal/providers/types";

/**
 * Candles for the pool-page chart. Proxies GT's OHLCV (key server-side) with an
 * age-aware TTL: a historical page (a `to` cursor into the past, all bars
 * closed) is immutable so it caches long; the live edge caches briefly.
 */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const RESOLUTIONS: Resolution[] = ["1", "5", "15", "60", "240", "1D"];
const LIVE_TTL_MS = 30_000;
const HISTORICAL_TTL_MS = 6 * 60 * 60 * 1000;

type Cached = { at: number; ttl: number; body: unknown };
const cache = new Map<string, Cached>();

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const pool = sp.get("pool");
  const res = (sp.get("res") as Resolution) ?? "60";
  const to = Number(sp.get("to")) || 0;
  const from = Number(sp.get("from")) || 0;
  if (!pool || !POOL_REF_RE.test(pool)) {
    return NextResponse.json({ error: "bad pool address" }, { status: 400 });
  }
  if (!RESOLUTIONS.includes(res)) return NextResponse.json({ error: "bad res" }, { status: 400 });

  const key = `${pool.toLowerCase()}:${res}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }
  try {
    const provider = new GeckoTerminalProvider(TERMINAL_CHAIN_ID);
    const candles = await provider.getOhlcv(pool as Address, res, from, to);
    const body = { pool, res, candles };
    // Historical page (paging back) is immutable; live edge is not.
    const ttl = to > 0 ? HISTORICAL_TTL_MS : LIVE_TTL_MS;
    cache.set(key, { at: Date.now(), ttl, body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "ohlcv failed" }, { status: 502 });
  }
}
