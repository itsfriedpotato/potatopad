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

  if (!process.env.ADMIN_PASSWORD) {
    return Response.redirect(new URL("/?e=2", req.url), 303);
  }
  if (!passwordMatches(submitted)) {
    /// No detail about WHY. "Too short", "wrong characters" and similar are
    /// each a free bit for anyone guessing.
    return Response.redirect(new URL("/?e=1", req.url), 303);
  }

  return new Response(null, {
    status: 303,
    headers: {location: new URL("/", req.url).toString(), "set-cookie": cookieHeader(issueCookie())},
  });
}
