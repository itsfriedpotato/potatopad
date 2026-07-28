// Scheduled sweep that keeps the sticky "ever-migrated" set current.
//
// For every curve token across every pad it marks the token migrated in the DB if
// it has EVER crossed its bond tick (see lib/migrated/detect). This is what makes
// "Migrated" AUTO + STICKY-FOREVER for future tokens; the one-shot backfill script
// seeds history. Once a token is marked it is never unmarked.
//
// SCHEDULING: this route does not schedule itself. An external scheduler (Railway
// cron, GitHub Actions, cron-job.org, etc.) should hit it every few hours with the
// SHARED CRON_SECRET — the SAME secret the feedback cron uses, so no new variable
// is needed:
//
//   curl -X POST https://<host>/api/bond-cron \
//     -H "Authorization: Bearer $CRON_SECRET"
//
// GET works too (for schedulers that only issue GET), with the secret in the header
// or as ?secret=... Without CRON_SECRET set the route returns 503 and does nothing.
//
// It NEVER 500s the scheduler: detection is best-effort and returns zeroed results
// on failure rather than throwing.
import { type NextRequest, NextResponse } from "next/server";
import { MIGRATED_OVERRIDES } from "@/lib/config";
import { runMigratedScan } from "@/lib/migrated/detect";
import { markMigrated } from "@/lib/migrated/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 503 when the secret is not configured, 401 when it does not match, null when OK.
function denyStatus(req: NextRequest): number | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return 503;
  const header = req.headers.get("authorization") ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const query = req.nextUrl.searchParams.get("secret") ?? "";
  return bearer === secret || query === secret ? null : 401;
}

async function handle(req: NextRequest): Promise<NextResponse> {
  const status = denyStatus(req);
  if (status !== null) {
    const error = status === 503 ? "cron not configured" : "unauthorized";
    return NextResponse.json({ ok: false, error }, { status });
  }
  try {
    // Belt-and-suspenders: keep the hand-curated overrides in the DB set too, so
    // the fallback list and the durable set never disagree. Idempotent — a no-op
    // once each is present (detection also rediscovers them retroactively).
    let seeded = 0;
    for (const token of MIGRATED_OVERRIDES) {
      if (await markMigrated(token, "override")) seeded++;
    }
    const results = await runMigratedScan();
    const marked = results.reduce((n, r) => n + r.marked, 0);
    return NextResponse.json({ ok: true, seeded, marked, chains: results });
  } catch {
    // runMigratedScan is best-effort and should not throw; never 500 the scheduler.
    return NextResponse.json({ ok: false });
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handle(req);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handle(req);
}
