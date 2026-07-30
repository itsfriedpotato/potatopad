import { NextRequest, NextResponse } from "next/server";
import type { Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { GeckoTerminalProvider } from "@/lib/terminal/providers/geckoterminal";
import { POOL_REF_RE, type Window } from "@/lib/terminal/providers/types";

/** Single-pool detail (GT row: symbols, TVL, volume, fees, fee tier) for the pool-page header + stats sidebar. */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const CACHE_TTL_MS = 20_000;
const WINDOWS: Window[] = ["5m", "1h", "6h", "24h"];

type Cached = { at: number; body: unknown };
const cache = new Map<string, Cached>();

export async function GET(req: NextRequest) {
  const pool = req.nextUrl.searchParams.get("pool");
  const window = (req.nextUrl.searchParams.get("window") as Window) ?? "24h";
  if (!pool || !POOL_REF_RE.test(pool)) {
    return NextResponse.json({ error: "bad pool address" }, { status: 400 });
  }
  if (!WINDOWS.includes(window)) return NextResponse.json({ error: "bad window" }, { status: 400 });

  const key = `${pool.toLowerCase()}:${window}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }
  try {
    const provider = new GeckoTerminalProvider(TERMINAL_CHAIN_ID);
    const pool_ = await provider.getPool(pool as Address, window);
    const body = { pool: pool_ };
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "pool fetch failed" }, { status: 502 });
  }
}
