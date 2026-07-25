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
 * State is degraded but NOT collapsed to the worst part. A plain worst-of rule
 * looks right and behaves badly: one unreachable chain (a stale
 * NEXT_PUBLIC_PAD_ADDRESS_LOCALHOST pointing at a node that is not running is
 * enough) made the whole feed report "unavailable", which the Discover page
 * treats as "still loading" and renders as skeletons — hiding a hundred
 * perfectly good coins from the chains that answered.
 *
 * So: "unavailable" only when NOTHING came back from anywhere. If any chain
 * produced rows while another failed, the list is genuinely partial, which is
 * exactly what "stale" already means to the client — it renders the rows and
 * shows a degraded-freshness note.
 */
function mergeFeeds(payloads: FeedPayload[]): FeedPayload {
  const creations = payloads
    .flatMap((p) => p.creations)
    .sort((a, b) => b.timestamp - a.timestamp);

  const anyDegraded = payloads.some((p) => p.state !== "fresh");
  const state = creations.length === 0
    ? (anyDegraded ? "unavailable" : "fresh")
    : anyDegraded
      ? "stale"
      : "fresh";

  return {
    // No single chain owns the combined feed; each row carries its own chainId.
    chainId: 0,
    servedAt: Date.now(),
    // Oldest successful scan across the parts — the combined feed is only as
    // fresh as its least-recently-scanned chain. Chains that never scanned
    // (scanCompletedAt 0) are excluded, or one dead chain would peg this to the
    // epoch and make every timestamp in the UI read as ancient.
    scanCompletedAt: (() => {
      const stamps = payloads.map((p) => p.scanCompletedAt).filter((t) => t > 0);
      return stamps.length ? Math.min(...stamps) : 0;
    })(),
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
