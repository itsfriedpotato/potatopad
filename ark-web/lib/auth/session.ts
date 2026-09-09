/// SIGN ONCE, THEN SAVE WITHOUT A WALLET DIALOG.
///
/// The signature machinery next door proves a wallet agreed to ONE set of bytes,
/// and it charges a `personal_sign` prompt for every one of them. That is the
/// right price for a first authorisation and the wrong price for the fourth
/// consecutive edit of the same bio: the user learns to press Sign without
/// reading, which is the failure mode the wording in ./message.ts exists to
/// avoid. So a wallet signs once to OPEN a session, this module mints a token
/// carrying who they are and when it stops being true, and the profile route
/// accepts that in place of a fresh signature.
///
/// 🔴 WHAT THIS TRADES AWAY, STATED PLAINLY. A signature is proof; a cookie is a
/// BEARER TOKEN. Anyone holding the string is the address inside it until it
/// expires, and there is no burn, no nonce and no second factor to stop a
/// replay. Three things keep that bounded and all three are load-bearing:
///
///   1. The cookie is `httpOnly`, so a script on the page cannot read it and an
///      XSS that would otherwise walk off with a session has to ride the
///      browser instead.
///   2. The cookie is `sameSite: "lax"`, which excludes the cross-site POST. Up
///      to now every write needed a fresh signature, so the write routes were
///      structurally immune to cross-site forgery; that immunity is now the
///      browser's to enforce rather than arithmetic's, and `lax` is the whole of
///      it. An `Origin` check on the route would put it back on our side.
///   3. The address is INSIDE the signed payload and never read off a request
///      body. See `readSession`.
///
/// PURE, AND NOT BECAUSE PURITY IS TIDY. No `next/headers`, no `process.env`, no
/// clock of its own: every rule below is a function over values, so the expiry
/// boundary and the tamper cases are testable without a server, and the routes
/// are left holding nothing but plumbing.
import {createHmac, randomBytes, timingSafeEqual} from "node:crypto";

/// The cookie's name. One place, because a route that sets `argus_session` and
/// a route that reads `argus-session` produce a user who signs forever and is
/// never recognised, with nothing in either file looking wrong.
export const SESSION_COOKIE = "argus_session";

/// How long one signature buys.
///
/// Seven days, against ten minutes for a nonce, and the gap is the point: a
/// nonce is a challenge that must not survive a screen share, a session is a
/// convenience that must survive a weekend. Longer would be defensible for a
/// login and is not defensible here, because there is no way to revoke one. The
/// only cancellation this design has is expiry and rotating the secret.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/// What is written inside the token. Two fields, and neither is optional.
///
/// `exp` is ABSOLUTE rather than a duration, so nothing has to remember when the
/// token was minted to know whether it is dead. A duration plus an issue time is
/// the same fact spelled twice, and the two spellings can disagree.
type SessionPayload = {
  /// The wallet this session speaks for, lowercase.
  address: string;
  /// Milliseconds since the epoch, on the minting server's clock.
  exp: number;
};

/// 0x and 40 hex, either case in, lowercase out.
///
/// The mint lowercases and this lowercases again, so a caller comparing a
/// session address against a row never has to think about casing. Same rule as
/// `normalizeAddress` in ./verify.ts, and the same reason: a comparison that is
/// case-sensitive on one side of the app and not the other refuses a real user.
function normalizeAddress(a: unknown): string | null {
  return typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) ? a.toLowerCase() : null;
}

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");

/// The MAC over the ENCODED payload, never over the decoded object.
///
/// Signing the base64url text rather than the JSON means the verifier does not
/// have to re-serialise anything to check it, and re-serialising is where a
/// forgery gets in: two JSON strings with the same keys in a different order are
/// the same object and different bytes, so a verifier that parses first and
/// hashes second is checking a MAC over a string the attacker did not send.
function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Mint a token for an address.
 *
 * `ttlMs` and `nowMs` are parameters rather than constants so a test can stand
 * at the expiry boundary without waiting a week, and so a caller that wants a
 * shorter session can have one without editing this file.
 *
 * The address is normalised HERE, once, so `readSession` can promise its caller
 * a lowercase address without a second pass. An input that is not an address
 * throws: there is no token that could be minted for it, and returning a string
 * that will never read back is worse than failing at the call site.
 */
export function mintSession(
  address: string,
  opts: {nowMs: number; ttlMs: number; secret: string},
): string {
  const owner = normalizeAddress(address);
  if (owner === null) {
    throw new Error(`mintSession: not an address: ${JSON.stringify(address)}`);
  }
  if (!Number.isFinite(opts.nowMs) || !Number.isFinite(opts.ttlMs)) {
    throw new Error("mintSession: nowMs and ttlMs must both be finite");
  }
  if (!opts.secret) throw new Error("mintSession: refusing to sign with an empty secret");

  const payload: SessionPayload = {address: owner, exp: opts.nowMs + opts.ttlMs};
  const encoded = b64url(JSON.stringify(payload));
  return `${encoded}.${mac(encoded, opts.secret)}`;
}

/**
 * Read a token, or refuse it.
 *
 * ONE RETURN VALUE FOR EVERY FAILURE, which is the opposite of the choice
 * ./verify.ts makes and is right for the opposite reason. A signature failure is
 * reported to a user who has to act on it, so its five causes stay apart. A
 * cookie failure is reported to nobody: every cause means the same thing to the
 * client, which is "you have no session, sign again", and a route that told a
 * caller WHICH part of a forged token was wrong would be answering questions
 * only a forger asks.
 *
 * 🔴 THE ADDRESS COMES OUT OF THE SIGNED PAYLOAD AND NOWHERE ELSE. The whole
 * value of this function is that its answer cannot be influenced by the request
 * body it arrived with. A route that reads the address from `body.address` and
 * uses this only to check that SOME session exists has built a profile takeover
 * where every cookie is genuine, which is the same defect `authorizeAction`
 * marks 🔴 in ./verify.ts, wearing a cookie.
 */
export function readSession(
  token: string | null | undefined,
  opts: {nowMs: number; secret: string},
): {address: string} | null {
  if (typeof token !== "string" || !token || !opts.secret) return null;

  // Exactly two parts. base64url contains no dot, so a token carrying a second
  // one was not minted here, and splitting on the first would let a forger hide
  // whatever they liked in the tail.
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, presented] = parts;
  if (!encoded || !presented) return null;

  // The two MACs are compared as the base64url TEXT they arrived as, not as the
  // bytes they decode to. `Buffer.from(s, "base64url")` skips characters it does
  // not recognise instead of failing, so decoding first would accept several
  // spellings of one MAC and quietly widen what counts as a match.
  const expected = Buffer.from(mac(encoded, opts.secret), "utf8");
  const got = Buffer.from(presented, "utf8");
  // `timingSafeEqual` THROWS on a length mismatch rather than returning false,
  // so the guard is not an optimisation. A length is not a secret and comparing
  // it in variable time leaks nothing.
  if (got.length !== expected.length) return null;
  if (!timingSafeEqual(got, expected)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    // Only reachable with our own secret, so this is a bug on our side rather
    // than an attack. Refused all the same: a token we cannot read is a token
    // that authorises nobody.
    return null;
  }
  // `JSON.parse("123")` and `JSON.parse("null")` both succeed, and both would
  // sail through a property read as `undefined`.
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const {address, exp} = parsed as Partial<SessionPayload>;
  const owner = normalizeAddress(address);
  if (owner === null || typeof exp !== "number" || !Number.isFinite(exp)) return null;

  // Inclusive at the boundary, matching `freshness` in ./verify.ts: at exactly
  // `exp` the session is still good and one millisecond later it is not. A
  // `nowMs` that is not a number fails this comparison rather than passing it,
  // which is the direction a broken clock should fail in.
  if (!(opts.nowMs <= exp)) return null;

  return {address: owner};
}

/// The signing key, and a warning when there is not really one.
///
/// `note` follows the habit `chooseDriver` in lib/profile/edit.ts set: a
/// configuration that half works must say so out loud, because the half that
/// works is the half a developer sees.
export type SessionSecret = {secret: string; note: string | null};

/// The fallback, minted once for the life of the process.
///
/// 🔴 MEMOISED ON PURPOSE, and the purpose is not caching. A fresh random secret
/// per call would sign every token with a key that is gone by the time anyone
/// reads it, so every session would be minted and immediately rejected, and
/// nothing in the request would look wrong. It is the string that is kept rather
/// than the whole result, so a call made once the environment IS configured
/// cannot be answered with the random one.
let ephemeralSecret: string | null = null;

/**
 * Which key signs sessions, from an environment.
 *
 * Pure over a record for the same reason `chooseDriver` is: the choice can be
 * tested without setting anything on the process.
 *
 * There is deliberately NO fixed fallback string. A constant compiled into the
 * repository is a secret every reader of the source holds, and it would let
 * anyone mint a cookie for any address on every deployment that forgot the
 * variable. Randomness that dies with the process is the failure that announces
 * itself: users get logged out, somebody reads the note, the variable gets set.
 */
export function sessionSecret(env: Record<string, string | undefined>): SessionSecret {
  const configured = (env.PROFILE_SESSION_SECRET ?? "").trim();
  if (configured) return {secret: configured, note: null};

  if (ephemeralSecret === null) ephemeralSecret = randomBytes(32).toString("base64url");
  return {
    secret: ephemeralSecret,
    note:
      "PROFILE_SESSION_SECRET is not set, so sessions are signed with a key this process " +
      "invented. They end at the next restart and a second instance will not accept them.",
  };
}

/* ------------------------------------------------------------------ *
 * Which authorisation a write gets to use
 * ------------------------------------------------------------------ */

/// What a write may authorise itself with, decided before any of it is spent.
///
/// `refuse` carries the sentence AND the reason it is true, because those are
/// two different failures wearing one status: a caller with nothing at all has
/// to sign in, and a caller holding a session for another wallet has to switch
/// wallets. Both are 401 and neither is a malformed request.
export type WriteAuth =
  | {kind: "session"; address: string}
  | {kind: "signature"}
  | {kind: "refuse"; reason: "no-session" | "other-wallet"; message: string};

/**
 * Session, signature, or neither.
 *
 * Pure, over values the route has already read, for the reason ./verify.ts gives
 * for `checkNonce`: these are the rules, and rules belong somewhere they can be
 * tested without a store, a cookie jar or a wallet.
 *
 * 🔴 "NOTHING WAS SUPPLIED" IS NOT "A FIELD IS MALFORMED", and collapsing the
 * two is what this function exists to stop. A caller with no cookie and no
 * signature used to be told `bad nonce`, which names a field they never sent and
 * dresses "you are not signed in" as a 400. A client cannot recover from that
 * automatically: it cannot tell a request it should retry after signing in from
 * a request it built wrong. So a caller who ATTEMPTED none of the three is
 * refused here, and a caller who attempted any of them goes on to the shape
 * checks and keeps the 400s they earn.
 */
export function chooseWriteAuth(
  session: {address: string} | null,
  /// The row being written.
  account: string,
  /// The signature fields as they arrived, trimmed, empty when absent.
  supplied: {nonce: string; issuedAt: string; signature: string},
): WriteAuth {
  // A session is only ever usable for its OWN row. The route compares again
  // after the row is built, and that second comparison is the one that holds.
  if (session && session.address === account.toLowerCase()) {
    return {kind: "session", address: session.address};
  }

  // Any one of the three is an attempt at signing, and an attempt is judged by
  // the shape checks rather than turned away here. Half a signature is a
  // malformed request and deserves to be told which half.
  if (supplied.nonce || supplied.issuedAt || supplied.signature) return {kind: "signature"};

  // A cookie for another wallet is not nothing, and saying "sign in" to somebody
  // who plainly is would send them to a button they have already pressed.
  if (session) {
    return {
      kind: "refuse",
      reason: "other-wallet",
      message: "That session is for another wallet.",
    };
  }
  return {kind: "refuse", reason: "no-session", message: "Sign in to save."};
}

/* ------------------------------------------------------------------ *
 * The cookie itself
 * ------------------------------------------------------------------ */

/**
 * One cookie out of a `Cookie:` header.
 *
 * Written here rather than reached for from `next/headers` so the parsing is
 * testable and so this module stays usable from a plain `Request`, which is what
 * every route in this app is handed.
 *
 * The name is matched on the whole segment, never on a prefix: `argus_session`
 * and `argus_session_old` share fourteen characters, and a startsWith would read
 * the wrong one whenever both are present.
 */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (typeof header !== "string" || !header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    // Cookie values may be quoted, and a quoted value is the same value.
    const raw = part.slice(eq + 1).trim();
    return raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1) : raw;
  }
  return null;
}

/**
 * The `Set-Cookie` line, for setting and for clearing.
 *
 * Clearing is the same header with an empty value and `Max-Age=0`, and it MUST
 * carry the same `Path` and `Secure` as the set did. A browser matches a
 * deletion by name and path, so a clear written with a different path leaves the
 * original cookie sitting there and the user stays signed in through a button
 * that told them they were not.
 *
 * `secure` is a parameter because a dev server is plain http, and a `Secure`
 * cookie is silently dropped there: the session would be minted, the response
 * would say ok, and no cookie would ever come back.
 */
export function sessionCookieHeader(
  value: string,
  opts: {maxAgeMs: number; secure: boolean},
): string {
  const bits = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeMs / 1000))}`,
  ];
  if (opts.secure) bits.push("Secure");
  return bits.join("; ");
}
