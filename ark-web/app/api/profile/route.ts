/// READ A PROFILE, AND WRITE ONE THAT WAS SIGNED FOR.
///
/// 🔴 THE PROPERTY THIS ROUTE EXISTS TO HOLD: the signature is checked against
/// the values the route is ABOUT TO WRITE, not against the values the caller
/// says it signed. Nothing off the request body reaches `subjectFor` untouched.
/// The order below is the enforcement and it is the part that gets rewritten by
/// accident:
///
///   1. parse and shape-check the body;
///   2. read the row and whoever holds the requested name;
///   3. VALIDATE, and refuse here if the values are not allowed;
///   4. build the subject FROM THE VALIDATED VALUES;
///   5. AUTHORISE: the session cookie when there is a usable one, otherwise
///      `authorizeAction`, which judges the nonce, verifies against that
///      subject, and only then burns it;
///   6. compare the authorised address against the account being written, on
///      BOTH paths;
///   7. write.
///
/// Step 3 sits before step 5 on purpose. `authorizeAction` spends the nonce, so
/// a "that name is taken" refusal after it would cost the user their nonce and
/// a second wallet prompt for a failure that was knowable before any of it.
/// Nothing about the session path relaxes that: a cookie is cheaper than a
/// prompt, but a 422 that arrives before any authorisation is still the only
/// one that costs the user nothing.
///
/// Step 6 is the one lib/auth/verify.ts marks 🔴 and it cannot be dropped. A
/// signature proves "this key signed these 32 bytes" and not one word about
/// whose row those bytes describe, and a cookie proves even less: it is a bearer
/// token, and the only thing standing between one and another wallet's row is
/// this comparison.
///
/// TWO WAYS IN, AND THE SECOND ONE DOES NOT REPLACE THE FIRST. A wallet signs
/// once at /api/profile/session, which sets an httpOnly cookie carrying the
/// address inside a signed payload; this route accepts that in place of a nonce
/// and a signature. The signature path below is UNCHANGED and cannot be deleted:
/// it is the only path a browser without a cookie has, and it is what opens the
/// session in the first place. A session for one wallet is never a reason to
/// refuse a signature for another, so a cookie that does not match the row being
/// written is passed over rather than rejected, and the request falls through to
/// the signature it must have brought.
///
/// TWO ACTIONS, TWO SIGNATURES, and that is not an oversight. `ProfileValues` in
/// lib/auth/message.ts covers displayName, bio and avatarUrl; the private toggle
/// has its own `visibility` action with its own subject. Folding the flag into
/// the profile subject would mean editing a message format that is frozen and
/// pinned, and every signature already taken over it would stop verifying. So
/// the panel saves the fields with one prompt and the toggle with its own.
import {
  AUTH_DOMAIN,
  subjectFor,
  type AuthAction,
} from "@/lib/auth/message";
import {refusal} from "@/lib/auth/refusal";
import {
  SESSION_COOKIE,
  chooseWriteAuth,
  readCookie,
  readSession,
  sessionSecret,
} from "@/lib/auth/session";
import {authorizeAction, type Authorization} from "@/lib/auth/verify";
import {rateLimited, tooMany} from "@/lib/apiGuard";
import {
  applyEdit,
  applyVisibility,
  editError,
  normalizeAvatarUrl,
  normalizeBio,
  profileSubjectValues,
  visibilitySubjectValues,
  redactForViewer,
  type ProfileEdit,
  type ProfileRow,
} from "@/lib/profile/edit";
import {normalizeUsername} from "@/lib/profile/name";
import {profileStore} from "@/lib/profile/store";

export const runtime = "nodejs";
/// A profile changes the moment its owner saves it, and the panel reads this
/// back to confirm. Never cached.
export const dynamic = "force-dynamic";

const IS_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/// Exactly what `newNonce` produces: a UUID with the dashes stripped. Checked
/// before the value is interpolated into a PostgREST filter, where a comma or a
/// dot would change the meaning of the query rather than fail to match it.
const IS_NONCE = /^[0-9a-f]{32}$/;

/// An ISO timestamp is 24 characters and an offset form is a few more. The bound
/// is not a validation, it is a refusal to build a wallet dialog around a
/// kilobyte of text; `buildMessage` rejects the line breaks and `freshness`
/// judges the value against the store's own clock.
const MAX_ISSUED_AT = 64;

/* ------------------------------------------------------------------ *
 * GET
 * ------------------------------------------------------------------ */

/// Read by address or by claimed name.
///
/// `profile: null` means NO ROW, which is the ordinary state of every wallet
/// that has never edited anything. It is not an error and the caller renders the
/// derived name and the assigned face for it, exactly as the page does today.
export async function GET(req: Request) {
  if (rateLimited("profile-read", req, {globalPerWindow: 600, perIpPerWindow: 120})) {
    return tooMany();
  }

  const params = new URL(req.url).searchParams;
  const address = (params.get("address") ?? "").trim();
  const handle = (params.get("handle") ?? "").trim();

  if (!address && !handle) {
    return Response.json({error: "pass address or handle"}, {status: 400});
  }
  if (address && !IS_ADDRESS.test(address)) {
    return Response.json({error: "bad address"}, {status: 400});
  }

  const store = profileStore();
  let profile: ProfileRow | null;
  try {
    profile = address
      ? await store.readProfile(address)
      : await store.readByUsername(normalizeUsername(handle));
  } catch (e) {
    console.error("profile read failed:", e);
    // 🔴 NOT `profile: null`. "We could not read it" and "there is no profile"
    // are different answers and the second one invites somebody to claim a name
    // they already hold.
    return Response.json({error: "could not read the profile"}, {status: 503});
  }

  // 🔴 THIS ROUTE IS THE LEAK PRIVATE HAS TO CLOSE. It used to return the whole
  // row to anyone who asked, so a private wallet's username, avatar, bio and X
  // handle were one query away no matter what the profile PAGE rendered. The
  // Nav reads this route by address, which is exactly the shape an attacker
  // would use to de-anonymise a list of wallets.
  //
  // The owner is identified the same way the page does it - a signed
  // `argus_session` cookie, never a claimed address - and sees their own row
  // whole.
  const viewer =
    readSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE), {
      nowMs: Date.now(),
      secret: sessionSecret(process.env).secret,
    })?.address ?? null;

  // `is_private` STAYS in the response, deliberately. It is not a secret - the
  // page shows a Private badge to everyone - and the owner's own client needs it
  // to render the toggle in the right position.
  const safe = redactForViewer(profile, viewer);
  return Response.json({driver: store.driver, note: store.note, profile: safe});
}

/* ------------------------------------------------------------------ *
 * POST
 * ------------------------------------------------------------------ */

type Body = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export async function POST(req: Request) {
  // Writes are cheaper to serve than the chain reads apiGuard was written for,
  // but they are still an unauthenticated store write until step 5 says
  // otherwise, so the bucket is its own and it is tight.
  if (rateLimited("profile-write", req, {globalPerWindow: 120, perIpPerWindow: 20})) {
    return tooMany();
  }

  let body: Body;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Body;
  } catch {
    return Response.json({error: "expected a JSON object"}, {status: 400});
  }

  const address = (str(body.address) ?? "").trim();
  const nonce = (str(body.nonce) ?? "").trim();
  const issuedAt = (str(body.issuedAt) ?? "").trim();
  const signature = (str(body.signature) ?? "").trim();
  const action = (str(body.action) ?? "profile").trim();

  if (!IS_ADDRESS.test(address)) return Response.json({error: "bad address"}, {status: 400});
  if (action !== "profile" && action !== "visibility") {
    return Response.json({error: "unknown action"}, {status: 400});
  }

  const account = address.toLowerCase();

  // 🔴 READ HERE, IN STEP 1, AND SPENT IN STEP 5. The cookie is not authorised
  // against anything at this point; it is read early only because it decides
  // WHICH shape checks below apply, and a route cannot demand a nonce it does
  // not need. Nothing between here and step 5 may act on it, and the header
  // still describes step 5 as where authorisation happens, because it is.
  //
  // A cookie for ANOTHER wallet leaves `bySession` null and the request goes on
  // to need a signature, which is what a second wallet in one browser has to be
  // able to do. It is refused below only if it brought no signature either, and
  // then by its own sentence rather than by a nonce complaint.
  const session = readSession(readCookie(req.headers.get("cookie"), SESSION_COOKIE), {
    nowMs: Date.now(),
    secret: sessionSecret(process.env).secret,
  });
  const path = chooseWriteAuth(session, account, {nonce, issuedAt, signature});
  const bySession = path.kind === "session" ? path.address : null;

  // 🔴 A 401 AND NOT A 400. "You are not signed in" is not a malformed request,
  // and a client that cannot tell the two apart cannot retry: it does not know
  // whether to open a wallet dialog or to fix its own body. The old answer here
  // was `bad nonce`, which named a field the caller had never sent.
  if (path.kind === "refuse") {
    return Response.json({error: path.message}, {status: 401});
  }

  // Only on the signature path, and only once something was actually attempted.
  // These stay 400s: a half-built signature IS a malformed request.
  if (path.kind === "signature") {
    if (!IS_NONCE.test(nonce)) return Response.json({error: "bad nonce"}, {status: 400});
    if (!issuedAt || issuedAt.length > MAX_ISSUED_AT) {
      return Response.json({error: "bad issuedAt"}, {status: 400});
    }
    if (!signature) return Response.json({error: "no signature"}, {status: 400});
  }

  const store = profileStore();

  let current: ProfileRow | null;
  try {
    current = await store.readProfile(account);
  } catch (e) {
    console.error("profile read failed:", e);
    return Response.json({error: "could not read the profile"}, {status: 503});
  }

  /* --- steps 3 and 4: validate, then build the subject from what survived --- */

  let subject: `0x${string}`;
  let next: ProfileRow;
  const nowIso = new Date().toISOString();

  if (action === "profile") {
    // 🔴 ALL THREE FIELDS ARE REQUIRED. If a body could omit the bio, the route
    // would have to hash the STORED bio, which the browser did not hold when it
    // built the message, so the signature could never match and the failure
    // would read as a wallet fault. Empty means clear; absent is a bad request.
    const username = str(body.username);
    const bio = str(body.bio);
    const avatarUrl = str(body.avatarUrl);
    if (username === null || bio === null || avatarUrl === null) {
      return Response.json(
        {error: "username, bio and avatarUrl are all required (empty string to clear)"},
        {status: 400},
      );
    }

    const edit: ProfileEdit = {
      username: normalizeUsername(username),
      bio: normalizeBio(bio),
      avatarUrl: normalizeAvatarUrl(avatarUrl),
    };

    let takenBy: ProfileRow | null;
    try {
      takenBy = await store.readByUsername(edit.username);
    } catch (e) {
      console.error("username lookup failed:", e);
      return Response.json({error: "could not check that name"}, {status: 503});
    }

    const bad = editError(account, edit, {
      current,
      takenBy: takenBy?.address ?? null,
      nowMs: Date.now(),
    });
    if (bad) return Response.json({error: bad.message, field: bad.field}, {status: 422});

    subject = subjectFor.profile(profileSubjectValues(account, edit));
    next = applyEdit(account, edit, current, nowIso);
  } else {
    const isPrivate = body.isPrivate;
    if (typeof isPrivate !== "boolean") {
      return Response.json({error: "isPrivate must be true or false"}, {status: 400});
    }
    subject = subjectFor.visibility(visibilitySubjectValues(account, isPrivate));
    next = applyVisibility(account, isPrivate, current, nowIso);
  }

  /* --- step 5: the cookie, or the nonce, the signature and the burn --- */

  // Who this request is authorised to write for. One variable for both paths, so
  // step 6 below is one comparison and not two, and so a path added later that
  // forgets to set it fails to compile rather than skipping the check.
  let authorized: string;

  if (bySession !== null) {
    // The subject was still built above and is deliberately unused here. Nothing
    // is being verified against it on this path: the session was verified once,
    // when it was minted, and what it authorises is "writes for this address"
    // rather than "these bytes". That is the whole of what a session costs, and
    // step 6 is what bounds it.
    authorized = bySession;
  } else {
    let auth: Authorization;
    try {
      auth = await authorizeAction(
        store,
        {address, nonce, issuedAt, signature},
        // Every field here is the ROUTE'S. The domain is the module constant, the
        // action is this branch's own literal, and the subject was built two
        // statements ago from the values below. There is no path by which a
        // caller's account of what it was doing reaches this object.
        {domain: AUTH_DOMAIN, action: action as AuthAction, subject},
      );
    } catch (e) {
      console.error("profile authorize failed:", e);
      return Response.json({error: "could not check that signature"}, {status: 503});
    }

    if (!auth.ok) {
      const {message, status} = refusal(auth);
      return Response.json({error: message}, {status});
    }
    authorized = auth.address;
  }

  /* --- step 6: the takeover check --- */

  // 🔴 `authorized` is who PROVED they were here, by a key or by a cookie.
  // `next.address` is whose row is about to be overwritten. They are two
  // variables and this compares them, which is the check lib/auth/verify.ts says
  // a route without it has a profile takeover in.
  //
  // It runs on BOTH paths and it is not a formality on either. On the signature
  // path they cannot differ today, because one `address` field on the wire is
  // used both to build the message and to name the row, so tampering with it
  // makes the recovery land elsewhere and the signature stage refuses first;
  // that is a property of the current wire format and the day somebody adds a
  // separate `signer` field it stops holding silently. On the session path the
  // selection of `bySession` above already required the match, and this is the
  // second, unconditional one, so a future edit that loosens that selection
  // cannot quietly turn a cookie for one wallet into a write for another.
  if (authorized.toLowerCase() !== next.address.toLowerCase()) {
    return Response.json(
      {
        error:
          bySession !== null
            ? "your session is for another wallet"
            : "that signature is for another wallet",
      },
      {status: 403},
    );
  }

  /* --- step 7 --- */

  try {
    await store.writeProfile(next);
  } catch (e) {
    console.error("profile write failed:", e);
    // What a retry COSTS differs by path, and telling a user the wrong one sends
    // them somewhere they do not need to go. The signature path has already
    // burned its nonce, so a retry is a fresh prompt; the session path spent
    // nothing and the same button works again.
    return Response.json(
      {error: bySession !== null ? "could not save. Try again." : "could not save. Sign again to retry."},
      {status: 503},
    );
  }

  return Response.json({ok: true, driver: store.driver, note: store.note, profile: next});
}
