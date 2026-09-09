/// OPEN A SESSION WITH ONE SIGNATURE, CLOSE IT, OR ASK WHETHER THERE IS ONE.
///
/// This is the only route that turns a signature into something reusable. The
/// panel next door used to open a wallet dialog for every save; it now opens one
/// here, and every later write is authorised by the cookie this sets. The
/// signature path in ../route.ts is not removed and cannot be: it is what a
/// browser with no session has, and it is what opens the session in the first
/// place.
///
/// 🔴 THE MINTED ADDRESS IS `auth.address` AND NEVER `body.address`. They are
/// equal today, because `verifySignedAction` checks the recovery against the
/// address the body claimed, so a tampered address recovers elsewhere and the
/// signature stage refuses first. That is a property of the current wire format
/// and not of this route, and the day somebody adds a separate `signer` field it
/// stops holding silently. Minting from the recovered address costs nothing and
/// survives that change.
///
/// A NONCE IS BOUND TO AN ADDRESS, NOT TO AN ACTION, so the nonce a browser
/// fetched to edit a profile is spendable here. That is safe rather than
/// tolerated: the `Action:` line and the subject both differ between the two, so
/// a profile signature rebuilt as a session open recovers to a different address
/// and fails. The nonce is single use either way, and whichever request burns it
/// first is the one that gets it.
import {rateLimited, tooMany} from "@/lib/apiGuard";
import {AUTH_DOMAIN, subjectFor} from "@/lib/auth/message";
import {refusal} from "@/lib/auth/refusal";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  mintSession,
  readCookie,
  readSession,
  sessionCookieHeader,
  sessionSecret,
} from "@/lib/auth/session";
import {authorizeAction, type Authorization} from "@/lib/auth/verify";
import {profileStore} from "@/lib/profile/store";

/// node:crypto signs the cookie and the nonce store keeps module state. Never
/// edge.
export const runtime = "nodejs";
/// The answer depends on a cookie, so a cached one is another wallet's session
/// handed to whoever asked next.
export const dynamic = "force-dynamic";

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/// Exactly what `newNonce` produces. Same bound as ../route.ts, and for the same
/// reason: it reaches a PostgREST filter where a comma changes the query.
const IS_NONCE = /^[0-9a-f]{32}$/;
const MAX_ISSUED_AT = 64;

/// Whether the cookie may carry `Secure`.
///
/// A `Secure` cookie is DISCARDED by the browser over plain http and nothing
/// reports it: the response says ok, the panel says signed in, and no cookie
/// ever comes back. `next dev` is plain http, so this cannot be a constant.
/// `x-forwarded-proto` is what a proxy in front of us sets, and the last entry
/// is the one our own infrastructure wrote, for the same reason `callerKey` in
/// lib/apiGuard.ts reads the last entry of `x-forwarded-for`.
function isHttps(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) {
    const parts = proto.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1].toLowerCase() === "https";
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

/// The current session, read from the request's own cookie header.
function current(req: Request): {address: string} | null {
  return readSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE), {
    nowMs: Date.now(),
    secret: sessionSecret(process.env).secret,
  });
}

/* ------------------------------------------------------------------ *
 * GET
 * ------------------------------------------------------------------ */

/// Who this browser is, if anybody.
///
/// The panel asks before it decides whether to open a wallet dialog, so this is
/// hit on page load and is limited apart from the mint below. Sharing one bucket
/// would let an hour of ordinary readers exhaust the allowance for signing in.
///
/// `address: null` is the ordinary answer for every visitor who has not signed,
/// and it is not an error.
export async function GET(req: Request) {
  if (rateLimited("profile-session-read", req, {globalPerWindow: 600, perIpPerWindow: 120})) {
    return tooMany();
  }

  return Response.json(
    {address: current(req)?.address ?? null},
    // `force-dynamic` governs Next's cache and says nothing to a proxy in
    // between. A cached `{address: "0x..."}` served to the next visitor is worse
    // than a leaked secret, because it is silent and it is wrong.
    {headers: {"Cache-Control": "no-store"}},
  );
}

/* ------------------------------------------------------------------ *
 * POST
 * ------------------------------------------------------------------ */

type Body = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export async function POST(req: Request) {
  // A mint is one HMAC, but it is reached through a store read, a signature
  // recovery and a write, and it is unauthenticated until `authorizeAction`
  // says otherwise. Same bucket size as the nonce route it is paired with.
  if (rateLimited("profile-session", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  let body: Body;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Body;
  } catch {
    return Response.json({error: "expected a JSON object"}, {status: 400});
  }

  const address = (str(body.address) ?? "").trim();
  const nonce = (str(body.nonce) ?? "").trim();
  const issuedAt = (str(body.issuedAt) ?? "").trim();
  const signature = (str(body.signature) ?? "").trim();

  if (!IS_ADDRESS.test(address)) return Response.json({error: "bad address"}, {status: 400});
  if (!IS_NONCE.test(nonce)) return Response.json({error: "bad nonce"}, {status: 400});
  if (!issuedAt || issuedAt.length > MAX_ISSUED_AT) {
    return Response.json({error: "bad issuedAt"}, {status: 400});
  }
  if (!signature) return Response.json({error: "no signature"}, {status: 400});

  // Built by the route from the validated address, never from a field. There is
  // nothing else in a session subject to get wrong, which is the one way this
  // action is simpler than the others.
  const subject = subjectFor.session({address});

  let auth: Authorization;
  try {
    auth = await authorizeAction(
      profileStore(),
      {address, nonce, issuedAt, signature},
      {domain: AUTH_DOMAIN, action: "session", subject},
    );
  } catch (e) {
    console.error("session authorize failed:", e);
    return Response.json({error: "could not check that signature"}, {status: 503});
  }

  if (!auth.ok) {
    const {message, status} = refusal(auth);
    return Response.json({error: message}, {status});
  }

  const {secret, note} = sessionSecret(process.env);
  const nowMs = Date.now();
  const token = mintSession(auth.address, {nowMs, ttlMs: SESSION_TTL_MS, secret});

  return Response.json(
    {
      ok: true,
      address: auth.address,
      expiresAt: new Date(nowMs + SESSION_TTL_MS).toISOString(),
      /// Same habit as the nonce route: say what kind of durable this is before
      /// the user relies on it. Null on a configured deployment.
      note,
    },
    {
      headers: {
        "Set-Cookie": sessionCookieHeader(token, {
          maxAgeMs: SESSION_TTL_MS,
          secure: isHttps(req),
        }),
        "Cache-Control": "no-store",
      },
    },
  );
}

/* ------------------------------------------------------------------ *
 * DELETE
 * ------------------------------------------------------------------ */

/// Sign out. ALWAYS 200, and never a 401 for a caller who had no session.
///
/// "You were not signed in" and "you are not signed in now" are the same state
/// to anybody pressing this button, and a failure on the way out is a user
/// stuck looking at a signed in panel they cannot leave. The clear carries the
/// same path and `Secure` as the set, because a browser matches a deletion by
/// name and path and ignores one that does not line up.
export async function DELETE(req: Request) {
  if (rateLimited("profile-session", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  return Response.json(
    {ok: true},
    {
      headers: {
        "Set-Cookie": sessionCookieHeader("", {maxAgeMs: 0, secure: isHttps(req)}),
        "Cache-Control": "no-store",
      },
    },
  );
}
