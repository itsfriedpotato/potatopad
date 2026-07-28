// Public read of the sticky "ever-migrated" token set.
//
// GET -> { tokens: string[] } (lowercased 0x... addresses). The client fetches
// this ONCE (see lib/migrated/useMigratedTokens) and ORs it into every row's
// migrated flag, so a curve token that has ever crossed its bond tick renders as
// Migrated forever without a per-card network fan-out.
//
// This route MUST NEVER 500: listMigrated() already degrades to [] on any error
// (Supabase down or unconfigured — the common local-dev case), and the handler
// wraps it again so the UI always gets a valid, if empty, set and falls back to
// the on-chain flag + MIGRATED_OVERRIDES.
import { NextResponse } from "next/server";
import { listMigrated } from "@/lib/migrated/store";

export const runtime = "nodejs";
// Always recompute per request rather than statically prerender at build time —
// the set changes as the cron marks new tokens.
export const dynamic = "force-dynamic";

// Let a same-origin cache hold the set briefly so a burst of visitors shares one
// read, while staleness stays under a minute (a newly-migrated token appears fast).
const CACHE_HEADERS = {
  "Cache-Control": "public, max-age=30, s-maxage=45, stale-while-revalidate=60",
};

export async function GET() {
  try {
    const tokens = await listMigrated();
    return NextResponse.json({ tokens }, { headers: CACHE_HEADERS });
  } catch {
    // Defense in depth — listMigrated already never throws, but a 500 here would
    // break the feed's badge path, so degrade to an empty set no matter what.
    return NextResponse.json({ tokens: [] }, { headers: CACHE_HEADERS });
  }
}
