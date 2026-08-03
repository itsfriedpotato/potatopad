import { type NextRequest, NextResponse } from "next/server";
import { isAddress } from "viem";
import { getPadHoldingsUsd } from "@/lib/terminal/holdings";
import { TERMINAL_MIN_USD, type TerminalAccess } from "@/lib/terminal/access";

/**
 * GET /api/terminal/access?address=0x... -> TerminalAccess
 *
 * Terminal entry is "hold at least $20 of ANY potato.fm token", replacing the
 * old hardcoded beta allowlist.
 *
 * Every launch counts (see lib/terminal/holdings.ts). Reusing /feedback's
 * qualifying-token floors was tried and rejected: measured live they admit 2 of
 * 142 launches, so as an access rule they locked out nearly every real holder,
 * including 3 of the 4 original beta testers.
 *
 * Unlike /feedback this applies NO 24h hold requirement and no Supabase lookups
 * (no bans, snapshots or cooldowns) — it is an access check, not a rewards one.
 */

export const runtime = "nodejs";

// The upstream engine caches qualifying tokens for 30 min; this is just to keep a
// page's own re-checks (gate + header link) from re-reading balances every time.
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; body: TerminalAccess }>();
const CACHE_MAX = 500;

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  if (!isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  const key = address.toLowerCase();

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });
  }

  try {
    const usd = await getPadHoldingsUsd(key);
    const body: TerminalAccess = {
      eligible: usd >= TERMINAL_MIN_USD,
      usd: Math.round(usd * 100) / 100,
      minUsd: TERMINAL_MIN_USD,
    };
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "x-cache": "miss" } });
  } catch (e) {
    // Never serve a hard "denied" on an outage: an RPC blip must not lock out a
    // wallet that genuinely holds the bag. Surface it and let the client say so.
    return NextResponse.json(
      { error: "access check unavailable", detail: String(e).slice(0, 300) },
      { status: 503 },
    );
  }
}
