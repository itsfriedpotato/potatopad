import {cookieHeader, issueCookie, loginDelay, passwordMatches} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/// Sign in.
///
/// 🔴 THE SAME DELAY WHETHER OR NOT THE PASSWORD IS RIGHT, and the same shape of
/// answer whether or not one is configured. A login that returns instantly for
/// "no password set" and slowly for "wrong password" has told an attacker which
/// deployment they are looking at before they have guessed anything.
///
/// A form POST rather than JSON, so the page works with no client JavaScript.
/// This is the surface an operator reaches for when something else is broken,
/// and it should have as few moving parts as the platform allows.
export async function POST(req: Request): Promise<Response> {
  await loginDelay();

  let submitted: unknown;
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    submitted = ((await req.json().catch(() => ({}))) as {password?: unknown}).password;
  } else {
    submitted = (await req.formData().catch(() => null))?.get("password");
  }

  /// 🔴 RELATIVE, NEVER BUILT FROM `req.url`. Inside the container Next sees the
  /// address it bound to, so `new URL("/", req.url)` resolves to
  /// http://0.0.0.0:3400/ and the browser is sent to an address that exists only
  /// on the host. The operator signed in successfully and landed on a dead URL.
  /// A bare path lets the browser keep the origin it already has, which is
  /// correct behind any proxy and needs no knowledge of the public hostname.
  const to = (path: string, extra?: Record<string, string>) =>
    new Response(null, {status: 303, headers: {location: path, ...extra}});

  if (!process.env.ADMIN_PASSWORD) return to("/?e=2");
  if (!passwordMatches(submitted)) {
    /// No detail about WHY. "Too short", "wrong characters" and similar are
    /// each a free bit for anyone guessing.
    return to("/?e=1");
  }
  return to("/", {"set-cookie": cookieHeader(issueCookie())});
}
