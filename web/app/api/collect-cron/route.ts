// Scheduled crank that REALIZES the launchpad's share of locked-LP trading fees.
//
// Fees accrue inside every launch's locked Uniswap v3 position and only move when
// `collect(positionId)` is called on that pad's PotatoFeeLocker. Nothing ever
// called it, so the pads' half sat unrealized on-chain. This route enumerates
// every locked position across every pad and collects them in batched Multicall3
// transactions. `collect()` is permissionless and pays the treasury, the holders
// and the creators regardless of who calls it, so the signer is a DISPOSABLE
// gas-only wallet — never the treasury or deployer key. See lib/keeper/collectFees.
//
// SCHEDULING: this route does not schedule itself. An external scheduler (Railway
// cron, GitHub Actions, cron-job.org, etc.) should hit it a few times a day with
// the SHARED CRON_SECRET — the SAME secret the feedback and bond crons use, so no
// new variable is needed:
//
//   curl -X POST https://potato.fm/api/collect-cron \
//     -H "Authorization: Bearer $CRON_SECRET"
//
// GET works too (for schedulers that only issue GET), with the secret in the
// header or as ?secret=... Add ?dry=1 to preview without sending anything.
//
// Env:
//   CRON_SECRET         required. Without it the route returns 503 and does nothing.
//   KEEPER_PRIVATE_KEY  optional. The gas-only signer (same disposable wallet
//                       scripts/bond-keeper.mjs uses). WITHOUT IT, OR WITH ?dry=1,
//                       OR IF THAT WALLET HOLDS NO GAS, the sweep runs read-only:
//                       it still simulates every collect and reports the WETH it
//                       WOULD realize. The key is never logged or returned.
//
// It NEVER 500s the scheduler: the sweep is best-effort throughout and degrades to
// { ok: false } rather than throwing.
import { type NextRequest, NextResponse } from "next/server";
import { runCollectSweep } from "@/lib/keeper/collectFees";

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
    const dry = req.nextUrl.searchParams.get("dry");
    const result = await runCollectSweep({ dryRun: dry === "1" || dry === "true" });
    return NextResponse.json(result);
  } catch {
    // runCollectSweep is best-effort and should not throw; never 500 the scheduler.
    return NextResponse.json({ ok: false });
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handle(req);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handle(req);
}
