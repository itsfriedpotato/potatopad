/**
 * WHAT CONNECTING X IS ALLOWED TO CHANGE, AND THE STATE THAT SURVIVES A DEPLOY.
 *
 * Same discipline as ./edit.ts and ./name.ts beside it: every rule is a function
 * over values the caller passes in, so the two routes in app/api/auth/x can be
 * read as plumbing and the decisions can be tested with no X app, no store and
 * no clock. `nowMs`, the signing secret and the environment all arrive as
 * arguments; nothing here reads `process.env` or opens a socket.
 *
 * 🔴 THREE COLUMNS. `x_handle`, `x_verified`, `x_followers`, and NOTHING ELSE.
 * The reference this was ported from overwrote `username` and `avatarUrl` from
 * the X profile, and doing that here would dismantle the guarantee in
 * ./name.ts: `IMPOSSIBLE_ON_X` reserves every un-hyphenated name precisely so a
 * derived name can never collide with a real handle. Take the handle as the
 * name automatically and a wallet that connected @argus now holds "argus" here,
 * which is the impersonation the hyphen rule was written to make impossible.
 * `applyXLink` therefore CARRIES the name and the face, exactly as `applyEdit`
 * carries the X columns in the other direction.
 *
 * 🔴 THE PKCE VERIFIER LIVES IN A SIGNED COOKIE, NOT IN A MAP. The reference
 * kept `state -> {codeVerifier, userId}` in a module-level `Map` exported from a
 * route file. That works on one long-lived instance and nowhere else: a redeploy
 * mid-login, or a second container serving the callback, loses the entry and the
 * user is told their link expired seconds after starting it. A signed cookie has
 * no store to lose, needs no instance affinity, and the browser carrying it is
 * the same browser that is coming back with the code.
 *
 * 🔴 THE DEADLINE IS INSIDE THE SIGNATURE. A cookie `maxAge` is a request the
 * browser may honour; the value itself carries no time at all, so a cookie kept
 * and replayed a week later is byte-identical to a fresh one. `expMs` is signed
 * with the rest, which is what makes `readXState` able to say "expired" rather
 * than trusting that the browser threw it away.
 *
 * 🔴 WHY THIS FILE MAY IMPORT `node:crypto` WHEN ITS NEIGHBOURS MAY NOT, AND
 * WHAT BREAKS IF THAT CHANGES. ./name.ts and ./edit.ts are shared with the
 * browser form, so a node import there breaks the bundle. This one is reached
 * only from two route handlers, and the values it signs must never be in a
 * browser bundle anyway. So NOTHING WITH `"use client"` MAY IMPORT FROM HERE,
 * not even `xStatusMessage`, which looks like harmless copy and would drag
 * `node:crypto` into the client graph and fail the build. A client component
 * that needs a line of this takes it as a PROP from a server component.
 */
import {createHash, createHmac, randomBytes, timingSafeEqual} from "node:crypto";

import type {ProfileRow} from "./edit";

/* ------------------------------------------------------------------ *
 * Configuration
 * ------------------------------------------------------------------ */

/// 🔴 THE PATH IS A CONSTANT BECAUSE X COMPARES IT BYTE FOR BYTE. The redirect
/// URI sent to `/2/oauth2/authorize` and the one sent to `/2/oauth2/token` must
/// be identical strings or the exchange fails with `invalid_grant`, and the
/// owner registers this exact URL in the developer portal. One constant, built
/// into both calls by `callbackUrl`, so there is no second spelling to drift.
export const X_CALLBACK_PATH = "/api/auth/x/callback";

/// Where the app answers, for building the callback X sends the user back to.
///
/// Trailing slashes are stripped the way `chooseDriver` strips them, because
/// `https://argus.io/` + `/api/...` is a double slash and a double slash is a
/// different string to X than the one the owner registered.
export function appBaseUrl(env: Record<string, string | undefined>): string {
  const raw =
    (env.ARGUS_BASE_URL ?? "").trim() ||
    (env.NEXT_PUBLIC_ARGUS_BASE_URL ?? "").trim() ||
    "http://localhost:3100";
  return raw.replace(/\/+$/, "");
}

/// The full callback, which is the string to paste into the X developer portal.
export function callbackUrl(env: Record<string, string | undefined>): string {
  return `${appBaseUrl(env)}${X_CALLBACK_PATH}`;
}

/**
 * Everything the flow needs, or the one sentence to show instead.
 *
 * 🔴 FAIL CLOSED AND SAY SO. With no credentials this returns a refusal and both
 * routes answer with it; there is no demo mode, no fake handle and no path that
 * marks `x_verified` true without X having said so. A stub that "worked" in dev
 * would be a verified badge nobody earned.
 *
 * `clientSecret` is nullable ON PURPOSE. An X app registered as a CONFIDENTIAL
 * client has one and authenticates the token exchange with HTTP Basic; one
 * registered as a PUBLIC client has none and sends `client_id` in the form body
 * instead. Which one the owner created is not knowable from here, so the shape
 * admits both and `tokenAuth` picks per request.
 */
export type XConfig =
  | {
      ok: true;
      clientId: string;
      /// Null for a public client. See above.
      clientSecret: string | null;
      /// Byte-identical in the authorize link and the token exchange.
      callbackUrl: string;
      /// HMAC key for the state cookie. NEVER serialised into a response.
      stateSecret: string;
    }
  | {ok: false; message: string};

/// The sentence a caller sees when X connect is not set up. One string, so the
/// two routes cannot describe the same missing variable two different ways.
export const X_UNCONFIGURED = "X connect is not configured.";

/**
 * Read the flow's configuration out of an environment.
 *
 * 🔴 THE COOKIE KEY FALLS BACK TO THE CLIENT SECRET, WHICH IS DELIBERATE AND
 * NARROW. `X_STATE_SECRET` wins when it is set. Otherwise the client secret is
 * used as an HMAC key over a message prefixed with this flow's own label, which
 * is domain separation in the standard sense: no other signer in this app uses
 * that key, and HMAC over a labelled message does not leak the key to anyone who
 * can see the tag. The benefit is that a confidential client needs no third
 * variable and there is no dev default to forget to override, which is how a
 * signed cookie ends up signed with the string "dev". A public client has no
 * secret to borrow, so it must set `X_STATE_SECRET` and the refusal below names
 * it. Rotating the client secret invalidates in-flight links only, and they are
 * ten minutes long.
 */
export function xConfig(env: Record<string, string | undefined>): XConfig {
  const clientId = (env.TWITTER_CLIENT_ID ?? "").trim();
  const clientSecret = (env.TWITTER_CLIENT_SECRET ?? "").trim();
  const stateSecret = (env.X_STATE_SECRET ?? "").trim() || clientSecret;

  if (!clientId) return {ok: false, message: X_UNCONFIGURED};
  if (!stateSecret) {
    return {
      ok: false,
      message: `${X_UNCONFIGURED} Set X_STATE_SECRET for a public client app.`,
    };
  }

  return {
    ok: true,
    clientId,
    clientSecret: clientSecret || null,
    callbackUrl: callbackUrl(env),
    stateSecret,
  };
}

/* ------------------------------------------------------------------ *
 * The state cookie
 * ------------------------------------------------------------------ */

/// Named for what it holds rather than for X, so it is obvious in a browser's
/// cookie list that it is a short-lived link attempt and not a session.
export const X_STATE_COOKIE = "argus_x_link";

/// Ten minutes. Long enough to log in to X and approve on a phone, short enough
/// that a cookie left on a shared machine is not a standing authorisation.
export const X_STATE_TTL_MS = 10 * 60_000;

/// What the cookie carries between the two routes.
///
/// The ADDRESS is in here because the callback has no other honest source for
/// it. X tells us who the X user is; only the cookie can say which wallet asked,
/// and it is signed for exactly that reason. Take the address off a query
/// parameter instead and anyone can write a verified handle onto a stranger's
/// profile by editing a URL.
export type XState = {
  /// The CSRF value echoed by X. Compared in constant time on the way back.
  state: string;
  /// The PKCE secret. Proves the party redeeming the code is the party that
  /// started the flow, which is what makes a public client safe.
  codeVerifier: string;
  /// Lowercase wallet address, taken from the session and never from a body.
  address: string;
  /// Absolute deadline in epoch ms. Signed, see the header.
  expMs: number;
};

/// Base64url with no padding, which is what both PKCE and this cookie want, and
/// what `Buffer.from(v, "base64url")` reads back on the other side.
function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

/// The label that separates this signature from every other HMAC an operator
/// might one day compute with the same key. Part of the signed bytes, so a tag
/// made for another purpose cannot be replayed as a state cookie.
const STATE_LABEL = "argus/x-link/1";

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`${STATE_LABEL}\n${payload}`).digest("hex");
}

/**
 * Constant-time string comparison that cannot throw.
 *
 * 🔴 `timingSafeEqual` THROWS ON A LENGTH MISMATCH, which turns the natural
 * spelling into a crash on exactly the input an attacker controls. Hashing both
 * sides first gives two 32-byte buffers whatever came in, so the comparison is
 * always defined and always the same length. The extra hash is not for secrecy,
 * it is for making the lengths equal.
 */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

/// The cookie value: `<base64url payload>.<hex tag>`.
export function encodeXState(state: XState, secret: string): string {
  const payload = b64url(Buffer.from(JSON.stringify(state), "utf8"));
  return `${payload}.${sign(payload, secret)}`;
}

/// Why a cookie was not usable. Kept apart rather than folded into one falsy
/// answer because they send a user somewhere different: "expired" means start
/// again, "bad-signature" means something tampered, "missing" means the browser
/// dropped it and third party cookie settings are worth mentioning.
export type XStateRefusal = "missing" | "bad-format" | "bad-signature" | "expired";

export type XStateRead = {ok: true; state: XState} | {ok: false; reason: XStateRefusal};

/**
 * Verify and decode a state cookie. Never throws, whatever arrives.
 *
 * ORDER IS THE SECURITY. The signature is checked BEFORE the payload is
 * believed, so `expMs` is a value we wrote and not a value the browser chose.
 * Checking expiry first would let a forged cookie with a distant deadline decide
 * how much work happens next.
 */
export function readXState(
  raw: string | null | undefined,
  opts: {nowMs: number; secret: string},
): XStateRead {
  const value = (raw ?? "").trim();
  if (!value) return {ok: false, reason: "missing"};

  const dot = value.lastIndexOf(".");
  if (dot <= 0 || dot === value.length - 1) return {ok: false, reason: "bad-format"};

  const payload = value.slice(0, dot);
  const tag = value.slice(dot + 1);
  if (!safeEqual(tag, sign(payload, opts.secret))) return {ok: false, reason: "bad-signature"};

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    // Signed but unreadable. Not a tamper, so it is a format refusal: the only
    // way here is our own encoder having changed shape under a live cookie.
    return {ok: false, reason: "bad-format"};
  }

  const s = parsed as Partial<XState> | null;
  if (
    !s ||
    typeof s.state !== "string" ||
    typeof s.codeVerifier !== "string" ||
    typeof s.address !== "string" ||
    typeof s.expMs !== "number" ||
    !Number.isFinite(s.expMs)
  ) {
    return {ok: false, reason: "bad-format"};
  }

  if (opts.nowMs >= s.expMs) return {ok: false, reason: "expired"};

  return {
    ok: true,
    state: {
      state: s.state,
      codeVerifier: s.codeVerifier,
      address: s.address.toLowerCase(),
      expMs: s.expMs,
    },
  };
}

/**
 * The `Set-Cookie` line for the state cookie, and for clearing it.
 *
 * Shaped like `sessionCookieHeader` in lib/auth/session.ts and carrying the same
 * warning: a clear is this same header with an empty value and `Max-Age=0`, and
 * it MUST repeat the `Path` and `Secure` the set used or the browser matches
 * nothing and the old cookie stays.
 *
 * 🔴 `SameSite=Lax` IS LOAD-BEARING, NOT A DEFAULT. The callback is a top level
 * navigation arriving FROM x.com, which is cross-site. `Strict` would withhold
 * the cookie on exactly that request, so every link would come back reading as
 * "missing" and the flow could never complete. `Lax` sends it on a top level GET
 * and still excludes the cross-site POST, which is the whole of what it is for.
 *
 * `secure` is a parameter for the reason the session cookie makes it one: a
 * `Secure` cookie is dropped silently on the plain http dev server, so the
 * response would look fine and nothing would ever come back.
 */
export function xCookieHeader(value: string, opts: {maxAgeMs: number; secure: boolean}): string {
  const bits = [
    `${X_STATE_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeMs / 1000))}`,
  ];
  if (opts.secure) bits.push("Secure");
  return bits.join("; ");
}

/// Whether this deployment is served over https, which decides `Secure` above.
/// Read off the base URL rather than off the incoming request: behind a proxy
/// the request arrives as http even when the browser spoke https, and a cookie
/// set without `Secure` there is one a network attacker can read.
export function secureCookies(env: Record<string, string | undefined>): boolean {
  return appBaseUrl(env).startsWith("https:");
}

/* ------------------------------------------------------------------ *
 * PKCE
 * ------------------------------------------------------------------ */

/// A fresh verifier and CSRF state.
///
/// 32 random bytes each. Base64url of 32 bytes is 43 characters, which is the
/// MINIMUM length RFC 7636 allows for a verifier, so this is the short end of a
/// legal value rather than an arbitrary string that happens to fit.
export function newPkce(): {state: string; codeVerifier: string} {
  return {state: b64url(randomBytes(32)), codeVerifier: b64url(randomBytes(32))};
}

/// The S256 challenge. `plain` is not offered: it makes the verifier visible in
/// the authorize URL, which is the whole thing PKCE exists to avoid.
export function pkceChallenge(verifier: string): string {
  return b64url(createHash("sha256").update(verifier, "ascii").digest());
}

/// Exactly the scopes the two reads below need.
///
/// `users.read` fetches the profile; `tweet.read` is required alongside it by
/// X's own scope rules for `/2/users/me`. Nothing that writes, nothing that
/// reads a timeline, and no `offline.access`: there is no refresh token to keep
/// because the token is used once, in the callback, and then dropped.
export const X_SCOPES = ["users.read", "tweet.read"] as const;

/// X's three endpoints, named so a host rename is one edit rather than a search.
/// `x.com` and `api.x.com` are aliases of these today; these are the spellings
/// the OAuth 2 documentation and every working client still use.
export const X_AUTHORIZE_URL = "https://twitter.com/i/oauth2/authorize";
export const X_TOKEN_URL = "https://api.twitter.com/2/oauth2/token";
export const X_ME_URL = "https://api.twitter.com/2/users/me";

/// The link to send the user to.
export function authorizeUrl(
  cfg: Extract<XConfig, {ok: true}>,
  pkce: {state: string; codeVerifier: string},
): string {
  const u = new URL(X_AUTHORIZE_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", cfg.callbackUrl);
  u.searchParams.set("scope", X_SCOPES.join(" "));
  u.searchParams.set("state", pkce.state);
  u.searchParams.set("code_challenge", pkceChallenge(pkce.codeVerifier));
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

/// The fields `/2/users/me` is asked for. `public_metrics` is the follower
/// count, and it is the one field the reference did not request.
export const X_USER_FIELDS = ["username", "name", "profile_image_url", "public_metrics"] as const;

/**
 * How the token exchange authenticates itself, decided by whether a secret
 * exists. See the note on `XConfig.clientSecret`.
 *
 * Returns the header to add and the extra body fields, so the route builds one
 * request either way and there is no branch in the plumbing.
 */
export function tokenAuth(cfg: Extract<XConfig, {ok: true}>): {
  headers: Record<string, string>;
  body: Record<string, string>;
} {
  if (cfg.clientSecret) {
    const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, "utf8").toString("base64");
    return {headers: {Authorization: `Basic ${basic}`}, body: {}};
  }
  return {headers: {}, body: {client_id: cfg.clientId}};
}

/**
 * The whole token exchange, as data.
 *
 * Built here rather than inline in the route so the one field that silently
 * breaks it is under test: 🔴 `redirect_uri` MUST BE THE SAME BYTES AS THE
 * AUTHORIZE LINK SENT. X compares the string, not the destination, and the
 * mismatch comes back as `invalid_grant`, which reads as a bad code and sends
 * anyone debugging it to look at the code.
 */
export function tokenRequest(
  cfg: Extract<XConfig, {ok: true}>,
  args: {code: string; codeVerifier: string},
): {url: string; headers: Record<string, string>; body: string} {
  const auth = tokenAuth(cfg);
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: args.code,
    redirect_uri: cfg.callbackUrl,
    code_verifier: args.codeVerifier,
    ...auth.body,
  });
  return {
    url: X_TOKEN_URL,
    headers: {"Content-Type": "application/x-www-form-urlencoded", ...auth.headers},
    body: form.toString(),
  };
}

/// `GET /2/users/me` with the fields this flow reads, `public_metrics` included.
export function meUrl(): string {
  return `${X_ME_URL}?user.fields=${X_USER_FIELDS.join(",")}`;
}

/// The same call asking for NOTHING beyond the default fields.
///
/// 🔴 A FIELD MUST NOT BE ABLE TO COST SOMEBODY THEIR LINK. `public_metrics` is
/// the follower count and it is the only thing here that is nice to have; the
/// handle is the whole point. X gates fields by plan and answers a request for
/// one you cannot have by refusing the WHOLE call, so asking for the follower
/// count on the wrong tier would fail a link that had otherwise succeeded, after
/// the user had already approved it on X's own screen.
///
/// So the route falls back to this and stores a null follower count, which the
/// schema already models as "not known" rather than as zero. Connecting X costs
/// nothing and must keep costing nothing.
export function meUrlMinimal(): string {
  return X_ME_URL;
}

/* ------------------------------------------------------------------ *
 * Handles
 * ------------------------------------------------------------------ */

/// X's own shape: 1 to 15 of letters, digits and underscore. No hyphen, which is
/// the property ./name.ts leans on.
const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/// Canonical handle: no leading `@`, trimmed, LOWERCASE.
///
/// 🔴 LOWERCASE IS WHAT MAKES THE 1:1 RULE HOLD. X treats @Argus and @argus as
/// one account. Store the case the user happened to have and the uniqueness
/// check is bypassable by capitalising a letter, which links one X account to
/// two profiles. Same reasoning, and the same answer, as `normalizeUsername`.
export function normalizeXHandle(handle: string): string {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

/// Validate a handle as X could have issued it. Returns an error, or null.
///
/// This guards a value that arrives from X's API rather than from a user, so it
/// is a sanity check on the wire and not a form rule: a handle that fails here
/// means the response was not the shape we think it is, and writing it would put
/// arbitrary text into a column the profile page renders as a link to x.com.
export function xHandleError(handle: string): string | null {
  const h = normalizeXHandle(handle);
  if (!h) return "X did not return a handle.";
  if (!X_HANDLE.test(h)) return "That is not a usable X handle.";
  return null;
}

/* ------------------------------------------------------------------ *
 * The write
 * ------------------------------------------------------------------ */

/// The half of `GET /2/users/me` this flow reads. Everything past `username` is
/// optional because X omits a field rather than nulling it when it has nothing.
export type XUser = {
  id?: string;
  username: string;
  name?: string;
  profile_image_url?: string;
  public_metrics?: {followers_count?: number; following_count?: number};
};

/// Follower count, or null when X did not say.
///
/// ZERO IS A REAL ANSWER and is kept. Null is reserved for "not known", which is
/// what the column's comment in ./schema.sql demands: a new account with no
/// followers and an account whose metrics we failed to fetch are different
/// facts, and rendering both as "0 followers" states one of them falsely.
export function followersOf(user: XUser): number | null {
  const n = user.public_metrics?.followers_count;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/**
 * The row to write once X has confirmed who the user is.
 *
 * Mirrors `applyVisibility` in ./edit.ts: everything is carried, three fields
 * move. 🔴 `username` AND `avatar_url` ARE CARRIED, and that is the load-bearing
 * difference from the implementation this was ported from. See the file header.
 *
 * `nowIso` is a parameter so the route stamps request time and a test stamps
 * whatever it likes, which is the same rule every function in ./edit.ts follows.
 */
export function applyXLink(
  address: string,
  user: XUser,
  current: ProfileRow | null,
  nowIso: string,
): ProfileRow {
  const base: ProfileRow = current ?? {
    address: (address ?? "").toLowerCase(),
    username: null,
    username_set_at: null,
    bio: null,
    avatar_url: null,
    x_handle: null,
    x_verified: false,
    x_followers: null,
    is_private: false,
    created_at: nowIso,
    updated_at: nowIso,
  };

  return {
    ...base,
    address: base.address.toLowerCase(),
    x_handle: normalizeXHandle(user.username),
    // True because X just told us, in a token exchange this process started and
    // a code only this browser could redeem. It is the only path that sets it.
    x_verified: true,
    x_followers: followersOf(user),
    updated_at: nowIso,
  };
}

/// The row to write when a link is being removed. Kept beside the link so the
/// two halves of one column's lifecycle are read together; nothing calls it yet.
export function applyXUnlink(current: ProfileRow, nowIso: string): ProfileRow {
  return {...current, x_handle: null, x_verified: false, x_followers: null, updated_at: nowIso};
}

/**
 * 🔴 ONE X ACCOUNT, ONE PROFILE.
 *
 * True when `holder` is a DIFFERENT wallet already carrying this handle, which
 * is the case the callback must refuse. Re-linking the same handle to the same
 * address is not a conflict: it is what happens when somebody presses connect
 * twice, and refusing it would make a verified handle unrefreshable.
 *
 * WHAT THIS IS NOT. It is a read followed by a write, so two callbacks racing
 * for one handle can both pass it. Postgres holds the real line: see the unique
 * index on `lower(x_handle)` in ./schema.sql. The file driver has no index, so
 * in dev this check IS the enforcement and the window is real. Stated rather
 * than papered over, because the dev backend is a laptop and the race needs two
 * people finishing an X login in the same instant.
 */
export function xHandleConflict(address: string, holder: ProfileRow | null): boolean {
  if (!holder) return false;
  return holder.address.toLowerCase() !== (address ?? "").toLowerCase();
}

/* ------------------------------------------------------------------ *
 * How the callback reports back
 * ------------------------------------------------------------------ */

/// The query parameter the profile page reads after the round trip. Short
/// because it is a URL a user sees, and one word because the page turns it into
/// a sentence with `xStatusMessage` rather than printing it.
export const X_STATUS_PARAM = "x";

export type XStatus =
  /// Connected. The only success.
  | "linked"
  /// The user pressed cancel on X's own screen.
  | "denied"
  /// The cookie aged out mid flow, or the browser dropped it.
  | "expired"
  /// The echoed state did not match. Someone else started this request.
  | "mismatch"
  /// The handle is already on another profile. See `xHandleConflict`.
  | "taken"
  /// X answered, but not with something usable.
  | "failed"
  /// 🔴 X REFUSED ON QUOTA OR PAYMENT, which "failed" would have told the user
  /// to retry. It is a distinct state because retrying cannot fix it and the
  /// person who has to act is the operator, not the visitor. X returns 402
  /// "credits depleted" for a read outside the app's plan and 429 when the
  /// window is spent.
  | "quota"
  /// No credentials on this deployment.
  | "unconfigured";

/// One line per status, for the page to show. Compact on purpose: this renders
/// as a single line under the connect button, not as a paragraph.
export function xStatusMessage(status: XStatus): string {
  switch (status) {
    case "linked":
      // 🔴 EMPTY ON PURPOSE, AND THE PAGE MUST DROP THE LINE RATHER THAN RENDER
      // A BLANK ONE. "X connected." sat directly under a handle badge that
      // already showed the X mark, the @handle and a follower count, so it
      // said a fourth time what three things above it had established. The
      // owner: "remove 'X connected' not needed".
      //
      // Every OTHER status keeps its sentence, because those are the ones a
      // reader cannot see for themselves: a quota failure, a cancelled connect
      // and an expired link all look identical to never having tried.
      return "";
    case "quota":
      return "X is not answering right now. Nothing was changed.";
    case "denied":
      return "X connect was cancelled.";
    case "expired":
      return "That took too long. Connect again.";
    case "mismatch":
      return "That link did not match this browser. Connect again.";
    case "taken":
      return "That X account is already connected to another profile.";
    case "unconfigured":
      return X_UNCONFIGURED;
    default:
      return "X connect failed. Try again.";
  }
}

/// True for a value off a URL, so the page can narrow it without a cast.
export function isXStatus(v: string | null | undefined): v is XStatus {
  return (
    v === "linked" ||
    v === "denied" ||
    v === "expired" ||
    v === "mismatch" ||
    v === "taken" ||
    v === "failed" ||
    v === "quota" ||
    v === "unconfigured"
  );
}

/**
 * Where the callback sends the browser when it is done.
 *
 * Always back to the profile that started the flow, success or failure, because
 * the alternative is an API URL rendering a JSON error in a tab the user opened
 * by pressing a button on their own profile.
 *
 * The address is used as the handle segment: app/u/[handle] accepts either an
 * address or a claimed name, and the address is the one the callback is certain
 * of. A profile with a claimed name still resolves through it.
 *
 * 🔴 AN EMPTY ADDRESS LANDS ON THE HOME PAGE RATHER THAN ON `/u/`. The address
 * comes out of the state cookie, so the cases where there is none are exactly
 * the cases where the cookie was missing, forged or stale, and those are the
 * cases where a caller would most like to choose the page we send a browser to.
 * `/u/` with nothing after it is a 404 the user reads as their profile being
 * gone.
 */
export function xReturnUrl(base: string, address: string, status: XStatus): string {
  const b = (base ?? "").replace(/\/+$/, "");
  const who = (address ?? "").trim().toLowerCase();
  const q = `${X_STATUS_PARAM}=${status}`;
  return who ? `${b}/u/${encodeURIComponent(who)}?${q}` : `${b}/?${q}`;
}
