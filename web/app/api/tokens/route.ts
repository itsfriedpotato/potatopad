import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_FEED_CHAIN_ID,
  feedChainIds,
  loadAllFeeds,
  loadFeed,
  type FeedPayload,
} from "@/lib/tokenFeed";

/**
 * Server-side, cached Discover feed. The scan + cache live in `@/lib/tokenFeed`
 * so the token page's metadata and OG image share the same one-scan-per-TTL feed.
 *
 * Query params:
 *   ?chain=<id>   one chain's feed. Omitted = Robinhood, so every existing
 *                 caller (including the bond keeper) is unaffected.
 *   ?chain=all    COMBINED feed across every deployed chain, merged and sorted
 *                 newest-first. This backs the Discover page.
 *
 * `private, no-store` so shared caches never freeze `servedAt` (rolling windows
 * and stale labels depend on a per-response clock).
 */

export const runtime = "nodejs";

const CACHE_HEADERS = {
  "Cache-Control": "private, no-store",
};

/**
 * Merge per-chain payloads into one.
 *
 * Sorted by TIMESTAMP, never block number: heights are not comparable across
 * chains (Robinhood sits around 17M at 0.1s blocks while Arc starts from 0 at
 * 0.48s), so a block-number sort would bucket all of one chain above the other
 * regardless of when anything actually launched.
 *
 * The merged `state` is the WORST of the parts: if one chain's scan was gappy,
 * the combined list is incomplete and the UI should treat it as such rather than
 * presenting a truncated feed as authoritative.
 */
function mergeFeeds(payloads: FeedPayload[]): FeedPayload {
  const creations = payloads
    .flatMap((p) => p.creations)
    .sort((a, b) => b.timestamp - a.timestamp);

  const state = payloads.some((p) => p.state === "unavailable")
    ? "unavailable"
    : payloads.some((p) => p.state === "stale")
      ? "stale"
      : "fresh";

  return {
    // No single chain owns the combined feed; each row carries its own chainId.
    chainId: 0,
    servedAt: Date.now(),
    // Oldest successful scan across the parts — the combined feed is only as
    // fresh as its least-recently-scanned chain.
    scanCompletedAt: payloads.length
      ? Math.min(...payloads.map((p) => p.scanCompletedAt))
      : 0,
    state,
    creations,
    unavailable: state === "unavailable",
  };
}

export async function GET(req: NextRequest) {
  const chainParam = req.nextUrl.searchParams.get("chain");

  // loadFeed soft-degrades on RPC failure (last good payload, or unavailable),
  // so we always return HTTP 200 and the UI degrades gracefully.
  if (chainParam === "all") {
    return NextResponse.json(mergeFeeds(await loadAllFeeds()), { headers: CACHE_HEADERS });
  }

  const chainId = chainParam ? Number(chainParam) : DEFAULT_FEED_CHAIN_ID;
  if (!Number.isFinite(chainId) || !feedChainIds().includes(chainId)) {
    // An unknown or not-yet-deployed chain is an empty feed, not an error: Arc
    // sits here until its pad env var is set, and the UI shows "not deployed".
    return NextResponse.json(
      {
        chainId: Number.isFinite(chainId) ? chainId : 0,
        servedAt: Date.now(),
        scanCompletedAt: 0,
        state: "fresh" as const,
        creations: [],
        unavailable: false,
      },
      { headers: CACHE_HEADERS },
    );
  }

  return NextResponse.json(await loadFeed(chainId), { headers: CACHE_HEADERS });
}
