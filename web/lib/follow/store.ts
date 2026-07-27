// SERVER ONLY. Reads/writes the `follows` table through the service_role client,
// exactly like lib/profile/store.ts. Never import from a client component.
//
// Every address is lowercased here as a second line of defense; the API already
// hands us lowercased values (the follower comes from verifyAction, the followee
// is normalized in the route), but normalizing again keeps this module correct on
// its own terms.
import { requireSupabase } from "@/lib/supabase";

/** Insert a follow edge. Idempotent: re-following is a no-op, not an error. */
export async function follow(follower: string, followee: string): Promise<void> {
  const db = requireSupabase();
  await db
    .from("follows")
    .upsert(
      { follower_address: follower.toLowerCase(), followee_address: followee.toLowerCase() },
      { onConflict: "follower_address,followee_address", ignoreDuplicates: true },
    );
}

/** Remove a follow edge. Idempotent: unfollowing when not following is a no-op. */
export async function unfollow(follower: string, followee: string): Promise<void> {
  const db = requireSupabase();
  await db
    .from("follows")
    .delete()
    .eq("follower_address", follower.toLowerCase())
    .eq("followee_address", followee.toLowerCase());
}

/** How many wallets follow this address. */
export async function getFollowerCount(address: string): Promise<number> {
  const db = requireSupabase();
  const { count } = await db
    .from("follows")
    .select("*", { count: "exact", head: true })
    .eq("followee_address", address.toLowerCase());
  return count ?? 0;
}

/** How many wallets this address follows. */
export async function getFollowingCount(address: string): Promise<number> {
  const db = requireSupabase();
  const { count } = await db
    .from("follows")
    .select("*", { count: "exact", head: true })
    .eq("follower_address", address.toLowerCase());
  return count ?? 0;
}

/** Does `follower` currently follow `followee`? */
export async function isFollowing(follower: string, followee: string): Promise<boolean> {
  const db = requireSupabase();
  const { data } = await db
    .from("follows")
    .select("follower_address")
    .eq("follower_address", follower.toLowerCase())
    .eq("followee_address", followee.toLowerCase())
    .maybeSingle();
  return !!data;
}
