import {publicOrigin} from "@/lib/requestOrigin";
import { boundedBody, BodyTooLarge } from "@/lib/boundedBody";
import { gate } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const access = gate(req);
  if (!access.ok)
    return Response.json({ error: access.why }, { status: access.status });
  const origin=publicOrigin(req);
  if (!origin || req.headers.get("origin") !== origin)
    return Response.json({ error: "Origin mismatch" }, { status: 403 });
  try {
    if (
      !req.headers
        .get("content-type")
        ?.startsWith("application/x-www-form-urlencoded")
    )
      return Response.json({ error: "Invalid encoding" }, { status: 415 });
    const data = new URLSearchParams(await boundedBody(req, 2048)),
      operation = String(data.get("operation") ?? ""),
      subject = String(data.get("subject") ?? "");
    if (
      !["pause", "resume", "ack", "reevaluate"].includes(operation) ||
      subject.length > 200
    )
      return Response.json({ error: "Invalid operation" }, { status: 400 });
    if (!process.env.FEE_SERVICE_URL || !process.env.FEE_CONTROL_SECRET)
      return Response.json({ error: "Controls unavailable" }, { status: 503 });
    const r = await fetch(new URL("/control", process.env.FEE_SERVICE_URL), {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.FEE_CONTROL_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ operation, subject }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!r.ok)
      return Response.json(
        { error: "Control not confirmed; inspect state before retrying" },
        { status: 503 },
      );
    return Response.redirect(new URL("/fee-processing", origin), 303);
  } catch (e) {
    if (e instanceof BodyTooLarge)
      return Response.json({ error: "Too large" }, { status: 413 });
    return Response.json({ error: "Control unavailable" }, { status: 503 });
  }
}

export async function GET(req: Request) {
  const access = gate(req);
  if (!access.ok)
    return Response.json({ error: access.why }, { status: access.status });
  const { reportQuery, feeService } = await import("@/lib/feeProcessing");
  const params = reportQuery(new URL(req.url).searchParams);
  if (!params)
    return Response.json(
      {
        error: "Token and UTC timestamps ending in Z, up to 90 days, required",
      },
      { status: 400 },
    );
  try {
    const data = await feeService("/report?" + params);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition":
          'attachment; filename="fee-processing-report.json"',
        "cache-control": "no-store",
      },
    });
  } catch {
    return Response.json(
      {
        error:
          "Report unavailable; narrow the range or retry when the service recovers",
      },
      { status: 503 },
    );
  }
}
