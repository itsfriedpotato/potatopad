import { type NextRequest, NextResponse } from "next/server";
import { isAddress } from "viem";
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
}

// POST /api/follow  — follow / unfollow a creator. One-click, no signature: the
// follower is the connected wallet the client sends. Following is a low-stakes
// social signal, so we trade the wallet-signature proof for a frictionless UX
// (a direct API call could spoof a follow, which is acceptable here).
export async function POST(req: NextRequest) {
  let payload: FollowBody;
  try {
    payload = (await req.json()) as FollowBody;
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const action = payload.action;
  const follower = (payload.address ?? "").toLowerCase();
  const followee = (payload.followee ?? "").toLowerCase();

  if (!isAddress(follower)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  if (!isAddress(followee)) return NextResponse.json({ error: "bad followee" }, { status: 400 });
  if (action !== "follow" && action !== "unfollow")
    return NextResponse.json({ error: "bad action" }, { status: 400 });
  if (follower === followee) return NextResponse.json({ error: "cannot follow yourself" }, { status: 400 });

  try {
    if (action === "follow") await follow(follower, followee);
    else await unfollow(follower, followee);

    const [followers, following] = await Promise.all([
      getFollowerCount(followee),
      getFollowingCount(followee),
    ]);
    return NextResponse.json({ followers, following, isFollowing: action === "follow" });
  } catch {
    return NextResponse.json({ error: "follow failed" }, { status: 500 });
  }
}
