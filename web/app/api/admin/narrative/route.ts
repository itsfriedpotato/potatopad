import { type NextRequest, NextResponse } from "next/server";
import { isAddress } from "viem";
import { isAdmin } from "@/lib/config";
import { verifyAction } from "@/lib/feedback/auth";
import { listNarratives, upsertNarrative, deleteNarrative } from "@/lib/admin/narratives";

export const runtime = "nodejs";
// This route reads NO request params, so without this Next would statically
// prerender the GET at build time — evaluating it once (when Supabase env is
// absent), baking in {} forever, and silently killing live narratives. Force
// dynamic so every request hits the store.
export const dynamic = "force-dynamic";

// GET /api/admin/narrative  -> { narratives: Record<token, narrative> }
// PUBLIC read: the Trending cards need it to render. Never 500 — on any error
// (incl. Supabase not configured, which makes requireSupabase throw) it degrades
// to an empty map so the page still renders.
export async function GET() {
  try {
    return NextResponse.json({ narratives: await listNarratives() });
  } catch {
    return NextResponse.json({ narratives: {}, unavailable: true });
  }
}

interface NarrativeBody {
  admin?: string;
  token?: string;
  narrative?: string;
  action?: string;
  nonce?: string;
  issuedAt?: string;
  signature?: string;
}

// POST /api/admin/narrative — set or delete a token's operator narrative.
// Gasless + admin-gated. The wallet signs a governance message whose action is
// "set-narrative"|"delete-narrative" and whose subject is the token address, so
// the signature binds signer, intent, target, and a single-use nonce. The subject
// binds only the token (not the narrative text) — replay is blocked by the
// single-use nonce, and only the one trusted admin wallet is ever accepted.
export async function POST(req: NextRequest) {
  let payload: NarrativeBody;
  try {
    payload = (await req.json()) as NarrativeBody;
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const { admin, nonce, issuedAt, signature } = payload;
  const action = payload.action;
  const token = (payload.token ?? "").toLowerCase();
  const narrative = payload.narrative ?? "";

  if (!admin || !isAddress(admin)) return NextResponse.json({ error: "bad admin address" }, { status: 400 });
  if (!isAddress(token)) return NextResponse.json({ error: "bad token address" }, { status: 400 });
  if (action !== "set-narrative" && action !== "delete-narrative")
    return NextResponse.json({ error: "bad action" }, { status: 400 });
  if (!nonce || !issuedAt || !signature)
    return NextResponse.json({ error: "missing signature" }, { status: 400 });

  // Cheap gate first: reject a non-admin claim before touching the DB / burning a
  // nonce, and without leaking "valid signature, wrong wallet".
  if (!isAdmin(admin)) return NextResponse.json({ error: "not authorized" }, { status: 403 });

  // Verify the signature recovers to the claimed admin, over this exact action +
  // token + fresh single-use nonce. Reuses the feedback/profile verifier.
  const v = await verifyAction({ address: admin, action, subject: token, nonce, issuedAt, signature });
  if (!v.ok) return NextResponse.json({ error: v.error ?? "unauthorized" }, { status: 401 });

  // Enforce the gate on the RECOVERED signer, not the claimed field: v.address is
  // the lowercased wallet the signature actually proves control of.
  if (!isAdmin(v.address)) return NextResponse.json({ error: "not authorized" }, { status: 403 });

  try {
    if (action === "set-narrative") {
      const text = narrative.trim();
      if (!text) return NextResponse.json({ error: "narrative required" }, { status: 400 });
      await upsertNarrative(token, text, v.address);
    } else {
      await deleteNarrative(token);
    }
    return NextResponse.json({ narratives: await listNarratives() });
  } catch {
    return NextResponse.json({ error: "save failed" }, { status: 500 });
  }
}
