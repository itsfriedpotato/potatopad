import { NextRequest, NextResponse } from "next/server";
import type { Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { RpcProvider } from "@/lib/terminal/providers/rpc";
import { POOL_REF_RE } from "@/lib/terminal/providers/types";

/**
 * Live on-chain state for a v3 pool page: slot0 tick/price, in-range liquidity,
 * and the pool's token0/token1 reserves (balanceOf on the pool contract) — the
 * one thing no price API carries per token. Feeds the "Reserves" sidebar.
 *
 * v3 only: getLiveState reads slot0 + balanceOf on the pool CONTRACT. A Uniswap
 * v4 pool is a 32-byte PoolId inside the singleton PoolManager (which holds every
 * pool's tokens together), so there is no per-pool balance to read — reject those
 * up front (400) rather than letting the RPC 500. POOL_REF_RE accepts both a
 * 20-byte address (len 42) and a 32-byte id (len 66), so length is the gate.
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
  if (pool.length !== 42) {
    return NextResponse.json({ error: "live reserves are available for Uniswap v3 pools only" }, { status: 400 });
  }

  const key = pool.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }
  try {
    const provider = new RpcProvider(TERMINAL_CHAIN_ID);
    const state = await provider.getLiveState(pool as Address);
    const body = { pool, state };
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers: { "x-cache": "stale" } });
    return NextResponse.json({ error: e instanceof Error ? e.message : "live state failed" }, { status: 502 });
  }
}
