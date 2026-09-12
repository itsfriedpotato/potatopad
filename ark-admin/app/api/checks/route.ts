import {gate} from "@/lib/auth";
import {runChecks} from "@/lib/snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/// The snapshot as JSON, for a script or a cron that wants to act on it.
///
/// Behind the same gate as the page, via `x-admin-key` so it can be used from a
/// job without a browser session. It returns exactly what the page renders, so
/// there is no second definition of "is the pad healthy" to drift.
export async function GET(req: Request): Promise<Response> {
  const g = gate(req);
  if (!g.ok) {
    return Response.json({error: g.why}, {status: g.status});
  }
  const snap = await runChecks();
  /// 200 even when checks are alarming: the REQUEST succeeded. Folding the
  /// pad's health into the HTTP status would make a caller unable to tell "the
  /// panel is down" from "the panel says something is wrong", which are
  /// different problems with different responses.
  return Response.json(snap, {headers: {"cache-control": "no-store"}});
}
