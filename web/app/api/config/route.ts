import { NextRequest, NextResponse } from "next/server";
import { CHAINS, ZERO_ADDRESS } from "@/lib/config";
import { DEFAULT_FEED_CHAIN_ID } from "@/lib/tokenFeed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The server's CURRENT launch-pad wiring, read from env at request time.
 *
 * Why this exists: the pad address is baked into the client bundle at build
 * time, so a browser tab that predates a repoint keeps writing to the OLD pad
 * — silently. That is how DeepFryer, FROG and POND launched on a retired pad
 * (bounded LP range, no holder rewards) hours after the curve pad went live.
 * The create form calls this endpoint right before submitting and refuses to
 * launch if its baked-in address no longer matches, telling the user to
 * reload instead.
 *
 * This used to return only the single Robinhood env var, which would have left
 * the stale-tab guard blind on any other chain. It now reports every chain, and
 * `?chain=<id>` narrows it. The legacy top-level `curvePad` key is retained so
 * an older client bundle keeps working during a deploy.
 */
export async function GET(req: NextRequest) {
  const chainParam = req.nextUrl.searchParams.get("chain");
  const requested = chainParam ? Number(chainParam) : undefined;

  const byChain: Record<number, string | null> = {};
  for (const c of CHAINS) {
    if (requested !== undefined && c.chain.id !== requested) continue;
    const addr = c.curvePadAddress;
    byChain[c.chain.id] = addr && addr !== ZERO_ADDRESS ? addr : null;
  }

  return NextResponse.json(
    {
      curvePadByChain: byChain,
      // Back-compat for client bundles that predate the switcher.
      curvePad: byChain[requested ?? DEFAULT_FEED_CHAIN_ID] ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
