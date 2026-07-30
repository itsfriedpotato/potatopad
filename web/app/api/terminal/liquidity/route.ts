import { NextRequest, NextResponse } from "next/server";
import type { Address, Hex } from "viem";
import { robinhoodChain } from "@/lib/config";
import { RpcProvider } from "@/lib/terminal/providers/rpc";
import { POOL_REF_RE } from "@/lib/terminal/providers/types";

/**
 * Liquidity-distribution histogram for a pool page. Reads tick data on-chain
 * (Multicall3-batched) since no price API carries it, and caches briefly — the
 * distribution moves only as LPs mint/burn, not every swap.
 */

export const runtime = "nodejs";

const TERMINAL_CHAIN_ID = robinhoodChain.id;
const CACHE_TTL_MS = 15_000;

type Cached = { at: number; body: unknown };
const cache = new Map<string, Cached>();

export async function GET(req: NextRequest) {
  const pool = req.nextUrl.searchParams.get("pool");
  if (!pool || !POOL_REF_RE.test(pool)) {
    return NextResponse.json({ error: "bad pool address" }, { status: 400 });
  }
  const isV4 = pool.length === 66; // 32-byte PoolId -> StateView path; 20-byte address -> v3 pool contract
  const priceRange = Math.min(Math.max(Number(req.nextUrl.searchParams.get("range")) || 0.6, 0.05), 5);
  const key = `${pool.toLowerCase()}:${priceRange}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }
  try {
    const provider = new RpcProvider(TERMINAL_CHAIN_ID);
    const histogram = isV4
      ? await provider.getV4Histogram(pool as Hex, { priceRange })
      : await provider.getHistogram(pool as Address, { priceRange });
    const body = { pool, histogram };
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "histogram failed" }, { status: 502 });
  }
}
