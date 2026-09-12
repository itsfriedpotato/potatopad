import {createHmac, randomBytes, timingSafeEqual} from "node:crypto";

/// The gate. Everything on this service is behind it.
///
/// 🔴 IT FAILS CLOSED, AND THAT IS NOT THE OBVIOUS DEFAULT. A panel that starts
/// with no password configured and serves anyway is the worst outcome available:
/// it looks like it is working, so nobody notices, and it publishes every wallet
/// balance and every prepared transaction to the internet. So a missing
/// ADMIN_PASSWORD makes every route refuse and say why. A service that will not
/// start is a bad afternoon; a service that quietly opened is a bad quarter.
///
/// 🔴 AND THE PANEL HOLDS NO PRIVATE KEY. Whatever gets through this gate can
/// read, and can be shown calldata to sign somewhere else. It cannot move money
/// and cannot revoke a quote. That is a deliberate ceiling on what a leaked
/// password is worth, and it is the reason this file can be as simple as it is:
/// the blast radius is information, not funds.

/// Exported so the page reads the same cookie the API writes.
export const COOKIE = "ark_admin";
/// Eight hours. Long enough for a working day, short enough that a laptop left
/// open in a cafe is not a standing grant.
const TTL_MS = 8 * 60 * 60 * 1000;

export type Gate = {ok: true} | {ok: false; why: string; status: 401 | 503};

function secret(): string | null {
  const p = process.env.ADMIN_PASSWORD;
  return typeof p === "string" && p.length > 0 ? p : null;
}

/// A key for signing cookies. Derived from the password when none is given, so
/// the panel works with one secret configured, and changing the password
/// invalidates every session already issued - which is what an operator
/// rotating a leaked password expects to happen.
function signingKey(): string {
  return process.env.ADMIN_SESSION_SECRET || `derived:${secret() ?? ""}`;
}

/// Constant time, so a wrong password cannot be found one character at a time by
/// measuring the reply. `timingSafeEqual` throws on a length mismatch, which is
/// itself a leak, so both sides are hashed to a fixed width first.
function sameSecret(a: string, b: string): boolean {
  const ha = createHmac("sha256", "compare").update(a).digest();
  const hb = createHmac("sha256", "compare").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function sign(payload: string): string {
  return createHmac("sha256", signingKey()).update(payload).digest("hex");
}

/// `<expiryMs>.<nonce>.<hmac>`. No identity in it: there is one operator and one
/// password, so a session says "somebody knew the password before this time" and
/// nothing more. The nonce exists so two logins in the same millisecond do not
/// produce the same cookie.
export function issueCookie(): string {
  const exp = Date.now() + TTL_MS;
  const nonce = randomBytes(9).toString("base64url");
  const body = `${exp}.${nonce}`;
  return `${body}.${sign(body)}`;
}

function cookieValid(raw: string | undefined): boolean {
  if (!raw) return false;
  const i = raw.lastIndexOf(".");
  if (i <= 0) return false;
  const body = raw.slice(0, i);
  const mac = raw.slice(i + 1);
  if (!sameSecret(mac, sign(body))) return false;
  const exp = Number(body.split(".")[0]);
  return Number.isFinite(exp) && Date.now() < exp;
}

/// The same validity test, for a server component that has the cookie value
/// rather than a Request. Exported so the page and the API agree on what a
/// session is: two implementations of "are you signed in" is how one of them
/// ends up more generous than the other.
export function sessionOk(raw: string | undefined): boolean {
  if (secret() === null) return false;
  return cookieValid(raw);
}

/// Is this request allowed through?
///
/// Two ways in, because they are for different callers. A browser presents the
/// signed cookie. A script presents `x-admin-key`, which is checked against
/// ADMIN_API_KEY and never against the password: a key that can be pasted into a
/// cron job should be revocable without locking the operator out of the UI.
export function gate(req: Request): Gate {
  if (secret() === null) {
    return {
      ok: false,
      status: 503,
      why: "ADMIN_PASSWORD is not set on this deployment, so the panel refuses every request. Set it and redeploy.",
    };
  }

  const key = req.headers.get("x-admin-key");
  const configured = process.env.ADMIN_API_KEY;
  if (key && configured && configured.length > 0 && sameSecret(key, configured)) {
    return {ok: true};
  }

  const jar = req.headers.get("cookie") ?? "";
  const hit = jar
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`));
  if (cookieValid(hit?.slice(COOKIE.length + 1))) return {ok: true};

  return {ok: false, status: 401, why: "Not signed in."};
}

/// Whether a submitted password is the configured one. Returns false rather than
/// throwing when nothing is configured, so the caller's fail-closed branch in
/// {gate} stays the single place that explains it.
export function passwordMatches(submitted: unknown): boolean {
  const s = secret();
  if (s === null || typeof submitted !== "string" || submitted.length === 0) return false;
  return sameSecret(submitted, s);
}

export function cookieHeader(value: string): string {
  /// `HttpOnly` so a script cannot read it, `SameSite=Lax` so another origin
  /// cannot ride it, `Secure` because this is served over TLS in production.
  /// Max-Age matches the signed expiry rather than outliving it, so the browser
  /// stops sending a cookie the server would reject anyway.
  const secure = process.env.NODE_ENV === "production" ? " Secure;" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax;${secure} Max-Age=${Math.floor(TTL_MS / 1000)}`;
}

export function clearCookieHeader(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/// A small fixed delay on every password check.
///
/// Not a rate limiter and not pretending to be one: it is a floor on how fast an
/// attacker can walk a dictionary through this endpoint, which matters because
/// there is exactly one password and no lockout. 250ms is invisible to a person
/// logging in once a day and makes an online guessing attack hopeless.
export async function loginDelay(): Promise<void> {
  await new Promise((r) => setTimeout(r, 250));
}
