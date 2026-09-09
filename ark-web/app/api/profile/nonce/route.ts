/// ONE NONCE, ISSUED TO ONE WALLET, GOOD FOR TEN MINUTES AND ONE SIGNATURE.
///
/// The browser asks for this before it opens a wallet dialog, puts it on the
/// `Nonce:` line of the message, and spends it on the POST next door. What it
/// buys is that a signature captured off a screen share, a log or a proxy
/// cannot be replayed: `authorizeAction` burns it conditionally, so the second
/// request carrying it is refused even if it arrives in the same millisecond.
///
/// 🔴 THIS IS AN UNAUTHENTICATED WRITE TO OUR STORE, which is the whole reason
/// it is rate limited harder than a read would be. Nothing here checks a
/// signature, because there is nothing to sign yet; anyone may ask for a nonce
/// for anyone's address. That is harmless on its own (a nonce is not a
/// capability, and one issued to an address is spendable only by that address's
/// key) and it is not harmless in volume, so the bucket is its own and it is
/// small. The file driver also sweeps on every issue, so the row count is
/// bounded by the ten minute window rather than by the life of the process.
import {rateLimited, tooMany} from "@/lib/apiGuard";
import {NONCE_TTL_MS, newNonce} from "@/lib/auth/verify";
import {profileStore} from "@/lib/profile/store";

/// Module state in the store and in the limiter both need a reused process, and
/// the file driver needs a filesystem. Never edge.
export const runtime = "nodejs";
/// A nonce is a fresh secret every time. A cached one is the same nonce handed
/// to two people, which is the one thing it must never be.
export const dynamic = "force-dynamic";

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export async function GET(req: Request) {
  if (rateLimited("profile-nonce", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  const address = (new URL(req.url).searchParams.get("address") ?? "").trim();
  if (!IS_ADDRESS.test(address)) {
    return Response.json({error: "bad address"}, {status: 400});
  }

  const store = profileStore();
  const nonce = newNonce();
  try {
    await store.issue(nonce, address.toLowerCase());
  } catch (e) {
    // The store's own message names tables and paths, so it goes to the log.
    // What the caller gets is that the nonce does not exist, which is true and
    // is the only thing they can act on. Handing back a nonce we failed to
    // store is the failure this catch exists to prevent: it is met minutes
    // later as "invalid nonce" on a signature that was perfectly good.
    console.error("profile nonce issue failed:", e);
    return Response.json({error: "could not issue a nonce"}, {status: 503});
  }

  return Response.json({
    nonce,
    ttlMs: NONCE_TTL_MS,
    /// Reported on every answer so the panel can say where a save is going
    /// before the user presses anything.
    driver: store.driver,
    note: store.note,
  });
}
