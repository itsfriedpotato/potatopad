export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/// Railway's healthcheck target.
///
/// 🔴 UNAUTHENTICATED AND DELIBERATELY EMPTY. Railway cannot present a password,
/// so this endpoint is public and therefore says NOTHING about the pad: no
/// balances, no endpoint names, not even whether checks are passing. It answers
/// only "this process is alive and serving", which is the single question a
/// platform healthcheck is entitled to ask.
///
/// It must never grow into a status summary. The moment it reports a check
/// result it becomes an unauthenticated window onto the operator's monitoring.
export function GET(): Response {
  return Response.json({ok: true}, {headers: {"cache-control": "no-store"}});
}
