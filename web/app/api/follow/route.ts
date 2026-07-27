import { type NextRequest, NextResponse } from "next/server";
import { isAddress } from "viem";
import { verifyAction } from "@/lib/feedback/auth";
import {
  follow,
  unfollow,
  getFollowerCount,
  getFollowingCount,
  isFollowing,
} from "@/lib/follow/store";

export const runtime = "nodejs";

// GET /api/follow?address=0x...&viewer=0x...
// Returns { followers, following, isFollowing }. `isFollowing` is only meaningful
// when a viewer is supplied. Never throws a 500: on any error (incl. Supabase not
// configured, which makes requireSupabase throw) it degrades to zeros / false.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const address = (sp.get("address") ?? "").toLowerCase();
  const viewer = (sp.get("viewer") ?? "").toLowerCase();
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad address" }, { status: 400 });
  }

  try {
    const [followers, following] = await Promise.all([
      getFollowerCount(address),
      getFollowingCount(address),
    ]);
    const following_ =
      viewer && isAddress(viewer) && viewer !== address ? await isFollowing(viewer, address) : false;
    return NextResponse.json({ followers, following, isFollowing: following_ });
  } catch {
    return NextResponse.json({ followers: 0, following: 0, isFollowing: false, unavailable: true });
  }
}

interface FollowBody {
  followee?: string;
  action?: string;
  address?: string;
  nonce?: string;
  issuedAt?: string;
  signature?: string;
}

// POST /api/follow  — follow / unfollow a creator (gasless, wallet-signed).
// The wallet signs a governance message whose action is "follow"|"unfollow" and
// whose subject is the followee address, so the signature binds signer, intent,
// target, and a single-use nonce. The recovered signer IS the follower.
export async function POST(req: NextRequest) {
  let payload: FollowBody;
  try {
    payload = (await req.json()) as FollowBody;
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const { address, nonce, issuedAt, signature } = payload;
  const action = payload.action;
  const followee = (payload.followee ?? "").toLowerCase();

  if (!address || !isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  if (!isAddress(followee)) return NextResponse.json({ error: "bad followee" }, { status: 400 });
  if (action !== "follow" && action !== "unfollow")
    return NextResponse.json({ error: "bad action" }, { status: 400 });
  if (!nonce || !issuedAt || !signature)
    return NextResponse.json({ error: "missing signature" }, { status: 400 });

  // Verify the signature recovers to the claimed follower, over this exact action
  // + followee + fresh single-use nonce. Reuses the feedback/profile verifier.
  const v = await verifyAction({
    address,
    action,
    subject: followee,
    nonce,
    issuedAt,
    signature,
  });
  if (!v.ok) return NextResponse.json({ error: v.error ?? "unauthorized" }, { status: 401 });

  // v.address is the lowercased signer. Reject self-follow after normalization.
  if (v.address === followee) return NextResponse.json({ error: "cannot follow yourself" }, { status: 400 });

  try {
    if (action === "follow") await follow(v.address, followee);
    else await unfollow(v.address, followee);

    const [followers, following] = await Promise.all([
      getFollowerCount(followee),
      getFollowingCount(followee),
    ]);
    return NextResponse.json({ followers, following, isFollowing: action === "follow" });
  } catch {
    return NextResponse.json({ error: "follow failed" }, { status: 500 });
  }
}
