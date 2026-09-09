/// START THE X LINK. RETURNS A URL, SETS A COOKIE, WRITES NOTHING.
///
/// 🔴 THE WALLET IS THE IDENTITY HERE AND X IS A LINK ON TOP OF IT. That is the
/// opposite of the app this was ported from, where X WAS the login, and the
/// difference decides the whole shape: this route authorises the caller as a
/// wallet FIRST, off the session cookie lib/auth/session.ts mints, and carries
/// that address through the round trip inside a signed cookie. An address off a
/// query parameter would be a verified handle written onto any profile by
/// editing a URL, so there is no parameter to pass one.
///
/// 🔴 NO STORE, NO MAP, NO INSTANCE AFFINITY. The reference kept the PKCE
/// verifier in a module-level `Map` exported from this file. A redeploy or a
/// second container loses every in-flight link and the user is told it expired
/// seconds after starting. The verifier rides in the cookie instead, signed so
/// the browser cannot edit it. See lib/profile/x.ts.
///
/// CONFIG IS CHECKED BEFORE THE SESSION, deliberately. "X connect is not
/// configured" is not a secret and it is the answer an operator needs on a
/// deployment with no credentials; making them sign in first to be told the
/// feature does not exist wastes a wallet prompt.
import {rateLimited, tooMany} from "@/lib/apiGuard";
import {SESSION_COOKIE, readCookie, readSession, sessionSecret} from "@/lib/auth/session";
import {
  authorizeUrl,
  encodeXState,
  newPkce,
  secureCookies,
  X_STATE_TTL_MS,
  xConfig,
  xCookieHeader,
} from "@/lib/profile/x";

export const runtime = "nodejs";
/// Mints fresh randomness and reads a cookie on every call. Never cached.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // Unauthenticated until the session check below, and every call mints crypto
  // and hands back a URL. Its own bucket, and a tight one.
  if (rateLimited("x-link-start", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  const env = process.env;

  const cfg = xConfig(env);
  // 503 rather than 500: nothing is broken, the feature is not set up on this
  // deployment. `cfg.message` is the one sentence lib/profile/x.ts owns, so the
  // two routes cannot describe the same missing variable two different ways.
  if (!cfg.ok) return Response.json({error: cfg.message}, {status: 503});

  const {secret} = sessionSecret(env);
  const session = readSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE), {
    nowMs: Date.now(),
    secret,
  });
  if (!session) {
    return Response.json({error: "Sign in with your wallet first."}, {status: 401});
  }

  const pkce = newPkce();
  // 🔴 THE DEADLINE IS INSIDE THE SIGNED PAYLOAD as well as on the cookie. The
  // `Max-Age` is a request the browser may honour; `expMs` is what the callback
  // actually judges, because a cookie kept and replayed carries no time at all.
  const cookie = encodeXState(
    {...pkce, address: session.address, expMs: Date.now() + X_STATE_TTL_MS},
    cfg.stateSecret,
  );

  // The URL is returned rather than redirected to, so the caller opens it as a
  // top level navigation it initiated. A 302 out of a `fetch` would be followed
  // by the fetch, which lands X's login page in a response body nobody renders.
  return Response.json(
    {url: authorizeUrl(cfg, pkce)},
    {
      headers: {
        "Set-Cookie": xCookieHeader(cookie, {
          maxAgeMs: X_STATE_TTL_MS,
          secure: secureCookies(env),
        }),
      },
    },
  );
}
