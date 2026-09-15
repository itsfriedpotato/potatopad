import { boundedBody, BodyTooLarge } from "@/lib/boundedBody";
export const dynamic = "force-dynamic";
const valid = (s: unknown): s is string =>
  typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s);
async function service(path: string, init?: RequestInit) {
  const url = process.env.FEE_SERVICE_URL,
    secret = process.env.FEE_SERVICE_SECRET;
  if (!url || !secret)
    return Response.json(
      { error: "Processing status unavailable" },
      { status: 503 },
    );
  try {
    const r = await fetch(new URL(path, url), {
      ...init,
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return Response.json(await r.json(), { status: r.status });
  } catch {
    return Response.json(
      { error: "Processing status unavailable" },
      { status: 503 },
    );
  }
}
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token");
  if (!valid(token))
    return Response.json({ error: "Invalid token" }, { status: 400 });
  return service(`/token?address=${token}`);
}
export async function POST(req: Request) {
  const origin=process.env.FEE_PUBLIC_ORIGIN??new URL(req.url).origin;
  if (req.headers.get("origin") !== origin)
    return Response.json({ error: "Origin mismatch" }, { status: 403 });
  if (Number(req.headers.get("content-length") ?? 0) > 256)
    return Response.json({ error: "Too large" }, { status: 413 });
  try {
    const body = await boundedBody(req, 256);
    if (body.length > 256)
      return Response.json({ error: "Too large" }, { status: 413 });
    const { token } = JSON.parse(body);
    if (!valid(token))
      return Response.json({ error: "Invalid token" }, { status: 400 });
    return service("/request", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  } catch (e) {
    if (e instanceof BodyTooLarge)
      return Response.json({ error: "Too large" }, { status: 413 });
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
}
