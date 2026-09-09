/// FINISH THE X LINK, OR SAY WHY IT DID NOT.
///
/// 🔴 THE ORDER BELOW IS THE ENFORCEMENT, and it is the part that gets rewritten
/// by accident:
///
///   1. read the STATE COOKIE and verify its signature, which is the only thing
///      that says which wallet started this;
///   2. compare the state X echoed against the state in the cookie, in constant
///      time;
///   3. exchange the code, which only succeeds for the browser holding the PKCE
///      verifier;
///   4. read the user from X;
///   5. refuse a handle another profile already holds;
///   6. write three columns, carrying everything else.
///
/// Step 1 comes first because every later step needs an address, and there is
/// exactly one honest source for it. `?address=` on this URL would be a verified
/// handle written onto any profile by editing a query string.
///
/// 🔴 THE CODE IS SPENT WHATEVER HAPPENS AFTER IT. A failure at step 5 or 6
/// leaves the user having authorised us at X with nothing written here, and the
/// only remedy is to press connect again. That is why the conflict check reads
/// before the exchange would be better and is not possible: the handle is not
/// known until X answers.
///
/// EVERY EXIT CLEARS THE COOKIE. A state cookie that outlives its round trip is
/// a replayable authorisation sitting in a browser, and the implementation this
/// was ported from cleared its store entry on the success path only.
import {rateLimited, tooMany} from "@/lib/apiGuard";
import {readCookie} from "@/lib/auth/session";
import {
  appBaseUrl,
  applyXLink,
  meUrl,
  meUrlMinimal,
  readXState,
  safeEqual,
  secureCookies,
  tokenRequest,
  X_STATE_COOKIE,
  xConfig,
  xCookieHeader,
  xHandleConflict,
  xHandleError,
  xReturnUrl,
  type XStatus,
  type XUser,
} from "@/lib/profile/x";
import {profileStore} from "@/lib/profile/store";
import type {ProfileRow} from "@/lib/profile/edit";

export const runtime = "nodejs";
/// Reads a cookie, calls X and writes a row. Nothing about it is cacheable.
export const dynamic = "force-dynamic";

/// How long the two calls to X may take before this gives up.
///
/// A hung upstream here holds a request open with a browser waiting on a blank
/// tab, and the user's only signal is the tab. Ten seconds each, so the worst
/// case is twenty and not forever.
const X_TIMEOUT_MS = 10_000;

/// One redirect, built once, so no exit path can forget the cookie.
function done(base: string, address: string, status: XStatus, secure: boolean): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: xReturnUrl(base, address, status),
      // 🔴 `Response.redirect()` produces IMMUTABLE headers, so a `Set-Cookie`
      // added to one is silently dropped and the state cookie survives the
      // round trip. This is why the redirect is built by hand.
      "Set-Cookie": xCookieHeader("", {maxAgeMs: 0, secure}),
    },
  });
}

/// Every call to X, bounded. `AbortSignal.timeout` rather than a race against a
/// promise, so a slow response is actually cancelled instead of being left to
/// arrive at a handler nobody is waiting on.
function toX(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {...init, cache: "no-store", signal: AbortSignal.timeout(X_TIMEOUT_MS)});
}

export async function GET(req: Request) {
  const env = process.env;
  const base = appBaseUrl(env);
  const secure = secureCookies(env);

  // Cheap and tight. This route spends X's quota and writes a row, and the only
  // thing gating it before the cookie check is this.
  if (rateLimited("x-link-callback", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  const cfg = xConfig(env);
  if (!cfg.ok) return done(base, "", "unconfigured", secure);

  /* --- step 1: who started this --- */

  const read = readXState(readCookie(req.headers.get("cookie"), X_STATE_COOKIE), {
    nowMs: Date.now(),
    secret: cfg.stateSecret,
  });
  if (!read.ok) {
    // No address is known here, so the redirect lands on the home page. The two
    // groups are kept apart because they mean different things to the user:
    // "missing" and "expired" are time and browser settings, the other two are
    // a cookie that was not ours.
    const status: XStatus = read.reason === "expired" || read.reason === "missing" ? "expired" : "mismatch";
    return done(base, "", status, secure);
  }
  const {address, codeVerifier} = read.state;

  /* --- step 2: the state X echoed --- */

  const params = new URL(req.url).searchParams;
  // X sends `error=access_denied` when the user presses cancel on its own
  // screen. It is not a failure and must not be reported as one.
  if (params.get("error")) return done(base, address, "denied", secure);

  const code = (params.get("code") ?? "").trim();
  const echoed = (params.get("state") ?? "").trim();
  if (!code || !echoed) return done(base, address, "failed", secure);
  // Constant time, and it cannot throw on a length mismatch. See `safeEqual`.
  if (!safeEqual(echoed, read.state.state)) return done(base, address, "mismatch", secure);

  /* --- step 3: the exchange --- */

  let accessToken: string;
  try {
    const t = tokenRequest(cfg, {code, codeVerifier});
    const res = await toX(t.url, {method: "POST", headers: t.headers, body: t.body});
    if (!res.ok) {
      // 🔴 STATUS ONLY. The body of a failed token exchange echoes the request,
      // and the request carries the client secret in an Authorization header and
      // the verifier in the form. Same discipline as lib/profile/store.ts, which
      // keeps Postgres' own message out of a caller's hands.
      console.error(`x token exchange failed: ${res.status}`);
      return done(base, address, "failed", secure);
    }
    const body = (await res.json().catch(() => null)) as {access_token?: unknown} | null;
    if (!body || typeof body.access_token !== "string" || !body.access_token) {
      console.error("x token exchange returned no access_token");
      return done(base, address, "failed", secure);
    }
    accessToken = body.access_token;
  } catch (e) {
    // A timeout or a DNS failure. Logged as a message and never as the error
    // object, which on a fetch failure can carry the request.
    console.error(`x token exchange errored: ${e instanceof Error ? e.message : "unknown"}`);
    return done(base, address, "failed", secure);
  }

  /* --- step 4: who X says this is --- */

  let user: XUser;
  try {
    // 🔴 ASK FOR THE FOLLOWER COUNT, THEN ASK WITHOUT IT. X gates `user.fields`
    // by plan and refuses the WHOLE call when one is out of reach, so a metric
    // we merely like would otherwise fail a link the user had already approved
    // on X's own screen. The retry drops every field and keeps the handle,
    // which is the part that matters; the count stays null, which the schema
    // already means as "not known" rather than as zero.
    //
    // 401 is excluded from the retry because a dead token will not answer the
    // second call either, and a pointless round trip holds a browser open.
    let res = await toX(meUrl(), {headers: {Authorization: `Bearer ${accessToken}`}});
    if (!res.ok && res.status !== 401) {
      console.error(`x users/me with fields failed: ${res.status}, retrying without them`);
      res = await toX(meUrlMinimal(), {headers: {Authorization: `Bearer ${accessToken}`}});
    }
    if (!res.ok) {
      console.error(`x users/me failed: ${res.status}`);
      // 402 is "credits depleted" and 429 is a spent window. Neither is fixed
      // by the visitor pressing the button again, and "try again" sends them
      // round a loop over somebody else's billing.
      const quota = res.status === 402 || res.status === 429;
      return done(base, address, quota ? "quota" : "failed", secure);
    }
    const body = (await res.json().catch(() => null)) as {data?: XUser} | null;
    if (!body?.data?.username) {
      console.error("x users/me returned no user");
      return done(base, address, "failed", secure);
    }
    user = body.data;
  } catch (e) {
    console.error(`x users/me errored: ${e instanceof Error ? e.message : "unknown"}`);
    return done(base, address, "failed", secure);
  }

  // A shape check on the wire and not a form rule: this column is rendered as a
  // link to x.com, so anything that is not a handle X could have issued means
  // the response was not what we think it is.
  if (xHandleError(user.username) !== null) {
    console.error("x users/me returned an unusable handle");
    return done(base, address, "failed", secure);
  }

  /* --- steps 5 and 6 --- */

  const store = profileStore();
  const nowIso = new Date().toISOString();

  let current: ProfileRow | null;
  let holder: ProfileRow | null;
  try {
    [current, holder] = await Promise.all([
      store.readProfile(address),
      store.readByXHandle(user.username),
    ]);
  } catch (e) {
    // A store that could not be reached must not read as "nobody holds it".
    // Answering that during a blip is how one X account reaches two profiles.
    console.error("profile read failed:", e);
    return done(base, address, "failed", secure);
  }

  // 🔴 ONE X ACCOUNT, ONE PROFILE. Re-linking to the SAME wallet is allowed:
  // that is what pressing connect twice is, and refusing it would make a
  // verified handle unrefreshable.
  if (xHandleConflict(address, holder)) return done(base, address, "taken", secure);

  try {
    await store.writeProfile(applyXLink(address, user, current, nowIso));
  } catch (e) {
    // Two things land here and this route cannot tell them apart: an unreachable
    // store, and the unique index on `lower(x_handle)` refusing a second
    // callback that raced past the check above. Reported as the honest "failed"
    // rather than guessed at, because a retry answers it: the check reads the
    // winning row and says "taken" with certainty.
    console.error("x link write failed:", e);
    return done(base, address, "failed", secure);
  }

  return done(base, address, "linked", secure);
}
