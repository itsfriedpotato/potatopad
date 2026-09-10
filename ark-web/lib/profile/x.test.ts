import {describe, it} from "node:test";
import assert from "node:assert/strict";

import type {ProfileRow} from "./edit";
import {
  applyXLink,
  applyXUnlink,
  appBaseUrl,
  authorizeUrl,
  callbackUrl,
  encodeXState,
  followersOf,
  isXStatus,
  meUrl,
  meUrlMinimal,
  normalizeXHandle,
  newPkce,
  pkceChallenge,
  readXState,
  safeEqual,
  secureCookies,
  tokenAuth,
  tokenRequest,
  xCookieHeader,
  X_CALLBACK_PATH,
  X_ME_URL,
  X_SCOPES,
  X_STATE_TTL_MS,
  X_UNCONFIGURED,
  xConfig,
  xHandleConflict,
  xHandleError,
  xReturnUrl,
  xStatusMessage,
  type XUser,
} from "./x";

/*//////////////////////////////////////////////////////////////////////////
    WHAT CONNECTING X IS ALLOWED TO CHANGE

    Two failures are worth more than all the others here and both have a test
    that fails loudly rather than quietly:

      1. the link taking the profile's NAME or FACE, which is what the
         implementation this was ported from did, and what would dismantle the
         reservation `IMPOSSIBLE_ON_X` makes in ./name.ts;
      2. a state cookie being believed when it was forged, replayed or aged out,
         because the wallet address the whole write hangs on lives inside it.

    No store, no network, no clock. Every function takes its `now` and its key.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x0bffa97f774824e9da843699aedd2835cb1b8022";
const CID = "QmYwAPJzv5CZsnAzt8auVZRnJn6tHrFbG3PhY9UPBcuVzx";
const SECRET = "a-server-side-key-that-never-leaves-the-process";

const T0 = Date.parse("2026-09-09T12:00:00.000Z");
const ISO0 = new Date(T0).toISOString();
const ISO1 = new Date(T0 + 60_000).toISOString();

function row(over: Partial<ProfileRow> = {}): ProfileRow {
  return {
    address: ALICE,
    username: null,
    username_set_at: null,
    bio: null,
    avatar_url: null,
    x_handle: null,
    x_verified: false,
    x_followers: null,
    is_private: false,
    created_at: ISO0,
    updated_at: ISO0,
    ...over,
  };
}

/// What `GET /2/users/me?user.fields=...` actually answers with, copied in
/// shape from a real response rather than reduced to the fields under test: a
/// payload missing `id` or carrying `following_count` must not change anything.
function xUser(over: Partial<XUser> = {}): XUser {
  return {
    id: "1465432193378590720",
    username: "ArgusPad",
    name: "Argus",
    profile_image_url: "https://pbs.twimg.com/profile_images/1465/argus_normal.jpg",
    public_metrics: {followers_count: 4210, following_count: 87},
    ...over,
  };
}

const ok = (env: Record<string, string | undefined>) => {
  const cfg = xConfig(env);
  assert.equal(cfg.ok, true, "expected a configured flow");
  if (!cfg.ok) throw new Error("unreachable");
  return cfg;
};

const CONFIGURED = {
  TWITTER_CLIENT_ID: "Wm5VeHhs",
  TWITTER_CLIENT_SECRET: "not-a-real-secret",
  ARGUS_BASE_URL: "https://argus.example",
};

/*//////////////////////////////////////////////////////////////////////////
    CONFIGURATION, WHICH FAILS CLOSED
//////////////////////////////////////////////////////////////////////////*/

describe("with no credentials the flow refuses rather than pretending", () => {
  it("refuses an empty environment", () => {
    const cfg = xConfig({});
    assert.equal(cfg.ok, false);
    if (cfg.ok) return;
    assert.equal(cfg.message, X_UNCONFIGURED);
  });

  it("refuses a client id that is only whitespace", () => {
    // The variable being PRESENT is not the test. A blank value in a dashboard
    // is the common way this half-lands, and `"  "` is truthy.
    assert.equal(xConfig({TWITTER_CLIENT_ID: "   ", TWITTER_CLIENT_SECRET: "s"}).ok, false);
  });

  it("refuses a public client with no cookie key, and names the variable", () => {
    // No client secret means nothing to borrow as an HMAC key, so the refusal
    // has to say which variable fixes it or the operator sets the two X ones
    // again and gets the same message.
    const cfg = xConfig({TWITTER_CLIENT_ID: "Wm5VeHhs"});
    assert.equal(cfg.ok, false);
    if (cfg.ok) return;
    assert.match(cfg.message, /X_STATE_SECRET/);
  });

  it("accepts a public client once X_STATE_SECRET is set", () => {
    const cfg = ok({TWITTER_CLIENT_ID: "Wm5VeHhs", X_STATE_SECRET: SECRET});
    assert.equal(cfg.clientSecret, null);
    assert.equal(cfg.stateSecret, SECRET);
  });

  it("prefers X_STATE_SECRET over the borrowed client secret", () => {
    const cfg = ok({...CONFIGURED, X_STATE_SECRET: SECRET});
    assert.equal(cfg.stateSecret, SECRET);
    assert.equal(cfg.clientSecret, "not-a-real-secret");
  });
});

describe("the callback URL is one string in both calls", () => {
  it("defaults to the dev port when nothing says otherwise", () => {
    assert.equal(appBaseUrl({}), "http://localhost:3100");
    assert.equal(callbackUrl({}), `http://localhost:3100${X_CALLBACK_PATH}`);
  });

  it("strips a trailing slash, because X compares the URI byte for byte", () => {
    // 🔴 `https://argus.example//api/...` is a DIFFERENT string to the one the
    // owner registered, and the failure arrives as `invalid_grant` on the token
    // exchange rather than as anything mentioning a slash.
    assert.equal(callbackUrl({ARGUS_BASE_URL: "https://argus.example/"}), `https://argus.example${X_CALLBACK_PATH}`);
    assert.equal(callbackUrl({ARGUS_BASE_URL: "https://argus.example///"}), `https://argus.example${X_CALLBACK_PATH}`);
  });

  it("is the same value the authorize link carries", () => {
    const cfg = ok(CONFIGURED);
    const url = new URL(authorizeUrl(cfg, {state: "s", codeVerifier: "v"}));
    assert.equal(url.searchParams.get("redirect_uri"), cfg.callbackUrl);
    assert.equal(cfg.callbackUrl, callbackUrl(CONFIGURED));
  });
});

/*//////////////////////////////////////////////////////////////////////////
    PKCE AND THE AUTHORIZE LINK
//////////////////////////////////////////////////////////////////////////*/

describe("PKCE", () => {
  it("matches the RFC 7636 test vector", () => {
    // Pinned against the spec's own appendix B rather than against ourselves, so
    // a change to the encoding fails here instead of failing at X.
    assert.equal(
      pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("mints verifiers of a length RFC 7636 allows, and never twice", () => {
    const a = newPkce();
    const b = newPkce();
    assert.equal(a.codeVerifier.length, 43); // the spec's minimum
    assert.match(a.codeVerifier, /^[A-Za-z0-9\-._~]+$/);
    assert.notEqual(a.codeVerifier, b.codeVerifier);
    assert.notEqual(a.state, b.state);
  });

  it("sends the challenge and never the verifier", () => {
    // The entire point. A verifier in the authorize URL is in the browser's
    // history, in a referrer and in any proxy log on the way.
    const cfg = ok(CONFIGURED);
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const raw = authorizeUrl(cfg, {state: "st4te", codeVerifier: verifier});
    assert.equal(raw.includes(verifier), false);
    const url = new URL(raw);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("code_challenge"), pkceChallenge(verifier));
    assert.equal(url.searchParams.get("state"), "st4te");
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("client_id"), "Wm5VeHhs");
  });

  it("asks for the two scopes and nothing else", () => {
    // No `offline.access`: the token is spent once in the callback and dropped,
    // so a refresh token would be a stored credential with no reader.
    const url = new URL(authorizeUrl(ok(CONFIGURED), newPkce()));
    assert.equal(url.searchParams.get("scope"), "users.read tweet.read");
    assert.deepEqual([...X_SCOPES], ["users.read", "tweet.read"]);
  });
});

describe("the token exchange authenticates whichever way the app is registered", () => {
  it("uses HTTP Basic when there is a client secret", () => {
    const {headers, body} = tokenAuth(ok(CONFIGURED));
    assert.deepEqual(body, {});
    const decoded = Buffer.from(headers.Authorization.replace("Basic ", ""), "base64").toString();
    assert.equal(decoded, "Wm5VeHhs:not-a-real-secret");
  });

  it("falls back to client_id in the body for a public client", () => {
    const {headers, body} = tokenAuth(ok({TWITTER_CLIENT_ID: "Wm5VeHhs", X_STATE_SECRET: SECRET}));
    assert.deepEqual(headers, {});
    assert.deepEqual(body, {client_id: "Wm5VeHhs"});
  });

  it("🔴 sends the same redirect_uri bytes the authorize link sent", () => {
    // X compares the STRING, not the destination, and the mismatch comes back as
    // `invalid_grant`, which reads as a bad code and sends anyone debugging it
    // to look at the code. Both are built from `cfg.callbackUrl`; this pins it.
    const cfg = ok(CONFIGURED);
    const sent = new URL(authorizeUrl(cfg, newPkce())).searchParams.get("redirect_uri");
    const back = new URLSearchParams(tokenRequest(cfg, {code: "c", codeVerifier: "v"}).body);
    assert.equal(back.get("redirect_uri"), sent);
  });

  it("posts a form carrying the verifier and the grant type", () => {
    const req = tokenRequest(ok(CONFIGURED), {code: "abc.123", codeVerifier: "the-verifier"});
    assert.equal(req.url, "https://api.twitter.com/2/oauth2/token");
    assert.equal(req.headers["Content-Type"], "application/x-www-form-urlencoded");
    const form = new URLSearchParams(req.body);
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("code"), "abc.123");
    assert.equal(form.get("code_verifier"), "the-verifier");
    // Confidential client: the id is in the Basic header, not in the body.
    assert.equal(form.get("client_id"), null);
    assert.match(req.headers.Authorization, /^Basic /);
  });

  it("puts client_id in the body for a public client", () => {
    const cfg = ok({TWITTER_CLIENT_ID: "Wm5VeHhs", X_STATE_SECRET: SECRET});
    const req = tokenRequest(cfg, {code: "c", codeVerifier: "v"});
    assert.equal(new URLSearchParams(req.body).get("client_id"), "Wm5VeHhs");
    assert.equal(req.headers.Authorization, undefined);
  });

  it("asks users/me for public_metrics, which is the field the reference missed", () => {
    const url = new URL(meUrl());
    assert.equal(url.origin + url.pathname, "https://api.twitter.com/2/users/me");
    const fields = (url.searchParams.get("user.fields") ?? "").split(",");
    assert.equal(fields.includes("public_metrics"), true);
    assert.equal(fields.includes("username"), true);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE STATE COOKIE, WHICH IS THE WHOLE OF THE AUTHORISATION

    🔴 The wallet address the callback writes to lives in here and nowhere else.
    Every refusal below is a way somebody could otherwise write a verified handle
    onto a profile they do not own.
//////////////////////////////////////////////////////////////////////////*/

const state = () => ({
  state: "st4te-from-newPkce",
  codeVerifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
  address: ALICE,
  expMs: T0 + X_STATE_TTL_MS,
});

describe("the state cookie round trips", () => {
  it("comes back exactly as it went in", () => {
    const cookie = encodeXState(state(), SECRET);
    const read = readXState(cookie, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, true);
    if (!read.ok) return;
    assert.deepEqual(read.state, state());
  });

  it("lowercases the address on the way out", () => {
    // The row's primary key is lowercase and every comparison normalises, so a
    // checksummed address in the cookie must not produce a second profile.
    const cookie = encodeXState({...state(), address: ALICE.toUpperCase().replace("0X", "0x")}, SECRET);
    const read = readXState(cookie, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, true);
    if (!read.ok) return;
    assert.equal(read.state.address, ALICE);
  });

  it("carries no secret in a readable field", () => {
    // A sanity check on the encoding, not on secrecy: base64url is not
    // encryption and the cookie is httpOnly, but the signing key must never be
    // part of what is signed.
    const cookie = encodeXState(state(), SECRET);
    assert.equal(cookie.includes(SECRET), false);
    assert.equal(Buffer.from(cookie.split(".")[0], "base64url").toString().includes(SECRET), false);
  });
});

describe("a state cookie that was not ours is refused", () => {
  it("refuses a tampered payload", () => {
    // 🔴 THE ATTACK THIS EXISTS FOR. Re-point the address at a wallet you do not
    // own, finish a real X login, and the callback would write a verified handle
    // onto a stranger's profile. The tag no longer matches the payload.
    const cookie = encodeXState(state(), SECRET);
    const [payload, tag] = cookie.split(".");
    const forged = JSON.parse(Buffer.from(payload, "base64url").toString());
    forged.address = BOB;
    const swapped = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${tag}`;

    const read = readXState(swapped, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, false);
    if (read.ok) return;
    assert.equal(read.reason, "bad-signature");
  });

  it("refuses a tampered tag", () => {
    const cookie = encodeXState(state(), SECRET);
    const flipped = cookie.slice(0, -1) + (cookie.endsWith("a") ? "b" : "a");
    const read = readXState(flipped, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, false);
    if (read.ok) return;
    assert.equal(read.reason, "bad-signature");
  });

  it("refuses a cookie signed with another key", () => {
    const cookie = encodeXState(state(), "some-other-deployments-key");
    const read = readXState(cookie, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, false);
    if (read.ok) return;
    assert.equal(read.reason, "bad-signature");
  });

  it("refuses rubbish without throwing, whatever shape it is", () => {
    // Everything here is attacker controlled: a `timingSafeEqual` on unequal
    // lengths, an unpadded base64 body, a JSON parse. Each of them throws in the
    // natural spelling, and a throw in a route handler is a 500 with a stack.
    for (const bad of ["", "   ", "nodot", ".", "a.", ".b", "%%%.%%%", "a.b.c.d"]) {
      const read = readXState(bad, {nowMs: T0, secret: SECRET});
      assert.equal(read.ok, false, `expected a refusal for ${JSON.stringify(bad)}`);
    }
    assert.equal(readXState(null, {nowMs: T0, secret: SECRET}).ok, false);
    assert.equal(readXState(undefined, {nowMs: T0, secret: SECRET}).ok, false);
  });

  it("tells a missing cookie apart from a broken one", () => {
    const missing = readXState("", {nowMs: T0, secret: SECRET});
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.reason, "missing");
  });

  it("refuses a correctly signed cookie whose payload is the wrong shape", () => {
    // Reachable only by us, by changing the encoding under a live cookie. It
    // must read as a format refusal and not as `{address: undefined}` reaching a
    // store write.
    const payload = Buffer.from(JSON.stringify({state: "s"})).toString("base64url");
    const cookie = encodeXState(state(), SECRET);
    const signedEmpty = `${payload}.${cookie.split(".")[1]}`;
    assert.equal(readXState(signedEmpty, {nowMs: T0, secret: SECRET}).ok, false);
  });
});

describe("the deadline is inside the signature, not on the cookie", () => {
  it("accepts one millisecond before the deadline", () => {
    const cookie = encodeXState(state(), SECRET);
    assert.equal(readXState(cookie, {nowMs: T0 + X_STATE_TTL_MS - 1, secret: SECRET}).ok, true);
  });

  it("refuses at the deadline and after it", () => {
    // 🔴 A cookie `maxAge` is a REQUEST the browser may honour and the value
    // itself carries no time at all, so a replayed cookie is byte-identical to a
    // fresh one. This is the only thing that expires it.
    const cookie = encodeXState(state(), SECRET);
    for (const at of [T0 + X_STATE_TTL_MS, T0 + X_STATE_TTL_MS + 1, T0 + 7 * 86_400_000]) {
      const read = readXState(cookie, {nowMs: at, secret: SECRET});
      assert.equal(read.ok, false);
      if (read.ok) return;
      assert.equal(read.reason, "expired");
    }
  });

  it("refuses a forged deadline before it is believed", () => {
    // Order matters: the signature is checked first, so an unsigned `expMs` in
    // the year 3000 is a bad signature and never a valid far-future cookie.
    const forged = Buffer.from(
      JSON.stringify({...state(), expMs: T0 + 1_000 * 86_400_000}),
    ).toString("base64url");
    const read = readXState(`${forged}.${"0".repeat(64)}`, {nowMs: T0, secret: SECRET});
    assert.equal(read.ok, false);
    if (read.ok) return;
    assert.equal(read.reason, "bad-signature");
  });
});

describe("the Set-Cookie line", () => {
  it("🔴 is SameSite=Lax, because the callback arrives from x.com", () => {
    // `Strict` withholds the cookie on a cross-site top level navigation, which
    // is exactly what the callback is. Every link would come back "missing" and
    // nothing in either route would look wrong.
    const line = xCookieHeader("value", {maxAgeMs: X_STATE_TTL_MS, secure: true});
    assert.match(line, /SameSite=Lax/);
    assert.equal(line.includes("SameSite=Strict"), false);
  });

  it("is httpOnly and scoped to the whole site", () => {
    const line = xCookieHeader("value", {maxAgeMs: X_STATE_TTL_MS, secure: true});
    assert.match(line, /HttpOnly/);
    assert.match(line, /Path=\//);
    assert.match(line, /Max-Age=600/);
    assert.match(line, /Secure/);
  });

  it("omits Secure on the dev server, where it would be dropped in silence", () => {
    const line = xCookieHeader("value", {maxAgeMs: X_STATE_TTL_MS, secure: false});
    assert.equal(line.includes("Secure"), false);
    assert.equal(secureCookies({}), false); // the localhost default
    assert.equal(secureCookies({ARGUS_BASE_URL: "https://argus.example"}), true);
  });

  it("clears with the same Path and Secure it set", () => {
    // A browser matches a deletion by name and path. A clear written with a
    // different path leaves the cookie sitting there.
    const set = xCookieHeader("value", {maxAgeMs: X_STATE_TTL_MS, secure: true});
    const clear = xCookieHeader("", {maxAgeMs: 0, secure: true});
    assert.match(clear, /Max-Age=0/);
    assert.equal(clear.includes("Path=/"), set.includes("Path=/"));
    assert.equal(clear.includes("Secure"), set.includes("Secure"));
  });
});

describe("safeEqual compares without leaking and without throwing", () => {
  it("is true only for identical strings", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual("", ""), true);
  });

  it("survives a length mismatch, which is what the raw call cannot", () => {
    // 🔴 `timingSafeEqual` THROWS on unequal lengths, and the state echoed by X
    // is entirely caller controlled. Hashing both sides makes them 32 bytes
    // whatever arrives.
    assert.equal(safeEqual("a", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), false);
    assert.equal(safeEqual("", "x"), false);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    HANDLES
//////////////////////////////////////////////////////////////////////////*/

describe("a handle is stored one way", () => {
  it("drops the @ and lowercases", () => {
    // 🔴 X treats @Argus and @argus as ONE account. Store the case the user
    // happened to have and the 1:1 rule is bypassable by capitalising a letter.
    assert.equal(normalizeXHandle("@ArgusPad"), "arguspad");
    assert.equal(normalizeXHandle("  @@arguspad  "), "arguspad");
    assert.equal(normalizeXHandle("ARGUSPAD"), "arguspad");
  });

  it("accepts what X can issue and refuses what it cannot", () => {
    assert.equal(xHandleError("ArgusPad"), null);
    assert.equal(xHandleError("a"), null);
    assert.equal(xHandleError("_"), null);
    assert.equal(xHandleError("a".repeat(15)), null);
    assert.notEqual(xHandleError(""), null);
    assert.notEqual(xHandleError("a".repeat(16)), null);
    assert.notEqual(xHandleError("has space"), null);
    // A hyphen is the one character X cannot issue, which is exactly why
    // ./name.ts hands out hyphenated names. A handle carrying one did not come
    // from X.
    assert.notEqual(xHandleError("gold-arcadia"), null);
    // Not a form rule but a wire check: this column is rendered as a link to
    // x.com, so arbitrary text in it is a link somewhere we did not choose.
    assert.notEqual(xHandleError("../../evil"), null);
    assert.notEqual(xHandleError("a</span>"), null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE PATCH

    🔴 The section that matters most. The reference implementation set
    `username` and `avatarUrl` from X here.
//////////////////////////////////////////////////////////////////////////*/

describe("linking X writes three columns", () => {
  it("takes the handle, the flag and the follower count from a real payload", () => {
    const next = applyXLink(ALICE, xUser(), row(), ISO1);
    assert.equal(next.x_handle, "arguspad");
    assert.equal(next.x_verified, true);
    assert.equal(next.x_followers, 4210);
    assert.equal(next.updated_at, ISO1);
  });

  it("🔴 leaves the name and the face alone", () => {
    // THE WHOLE POINT. `IMPOSSIBLE_ON_X` in ./name.ts reserves every
    // un-hyphenated name so a derived name can never be a real handle. Take the
    // handle as the name automatically and a wallet that connected @argus now
    // holds "argus" here, which is the impersonation that rule prevents.
    const before = row({
      username: "gold-arcadia",
      username_set_at: ISO0,
      bio: "launching things",
      avatar_url: `ipfs://${CID}`,
    });
    const next = applyXLink(ALICE, xUser(), before, ISO1);

    assert.equal(next.username, "gold-arcadia");
    assert.equal(next.avatar_url, `ipfs://${CID}`);
    assert.equal(next.username_set_at, ISO0);
    assert.equal(next.bio, "launching things");
  });

  it("does not take the name for a profile that has none either", () => {
    // The tempting shortcut is "there is no name yet, so use the handle". It is
    // the same impersonation with an extra condition on it.
    const next = applyXLink(ALICE, xUser(), null, ISO1);
    assert.equal(next.username, null);
    assert.equal(next.avatar_url, null);
    assert.equal(next.username_set_at, null);
  });

  it("does not take the avatar even when the profile has none", () => {
    const next = applyXLink(ALICE, xUser(), row({avatar_url: null}), ISO1);
    assert.equal(next.avatar_url, null);
    // And nothing anywhere on the row is the X image URL.
    assert.equal(JSON.stringify(next).includes("pbs.twimg.com"), false);
  });

  it("carries every other column, including the private flag", () => {
    const before = row({is_private: true, created_at: ISO0, bio: "x"});
    const next = applyXLink(ALICE, xUser(), before, ISO1);
    assert.equal(next.is_private, true);
    assert.equal(next.created_at, ISO0);
    assert.equal(next.bio, "x");
  });

  it("creates a row for a wallet that has never saved anything", () => {
    const next = applyXLink(ALICE.toUpperCase().replace("0X", "0x"), xUser(), null, ISO1);
    assert.equal(next.address, ALICE);
    assert.equal(next.created_at, ISO1);
    assert.equal(next.x_handle, "arguspad");
  });

  it("re-linking overwrites the previous handle and count", () => {
    const before = row({x_handle: "oldname", x_verified: true, x_followers: 12});
    const next = applyXLink(ALICE, xUser(), before, ISO1);
    assert.equal(next.x_handle, "arguspad");
    assert.equal(next.x_followers, 4210);
  });

  it("unlinking clears all three and nothing else", () => {
    const linked = applyXLink(ALICE, xUser(), row({username: "gold-arcadia"}), ISO1);
    const next = applyXUnlink(linked, ISO1);
    assert.equal(next.x_handle, null);
    assert.equal(next.x_verified, false);
    assert.equal(next.x_followers, null);
    assert.equal(next.username, "gold-arcadia");
  });
});

describe("the follower count keeps zero and refuses to invent one", () => {
  it("keeps a real zero", () => {
    // A brand new account HAS no followers. Rendering that as unknown would be
    // as wrong as rendering unknown as zero.
    assert.equal(followersOf(xUser({public_metrics: {followers_count: 0}})), 0);
  });

  it("is null when X did not say", () => {
    // 🔴 The column's own comment in ./schema.sql: null is "not known" and 0 is a
    // number we would be making up. X omits a field rather than nulling it, so
    // this is the ordinary shape of a response we did not ask metrics for.
    assert.equal(followersOf(xUser({public_metrics: undefined})), null);
    assert.equal(followersOf(xUser({public_metrics: {}})), null);
    assert.equal(applyXLink(ALICE, xUser({public_metrics: undefined}), row(), ISO1).x_followers, null);
  });

  it("refuses a value that is not a count", () => {
    const bad = [NaN, Infinity, -1, "4210" as unknown as number];
    for (const n of bad) {
      assert.equal(followersOf(xUser({public_metrics: {followers_count: n}})), null);
    }
  });

  it("floors, because the column is an integer", () => {
    assert.equal(followersOf(xUser({public_metrics: {followers_count: 4210.9}})), 4210);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    ONE X ACCOUNT, ONE PROFILE
//////////////////////////////////////////////////////////////////////////*/

describe("a handle already linked to another address is refused", () => {
  it("refuses when another wallet holds it", () => {
    const holder = row({address: BOB, x_handle: "arguspad", x_verified: true});
    assert.equal(xHandleConflict(ALICE, holder), true);
  });

  it("allows the same wallet to re-link, which is what pressing connect twice is", () => {
    const holder = row({address: ALICE, x_handle: "arguspad", x_verified: true});
    assert.equal(xHandleConflict(ALICE, holder), false);
  });

  it("does not care how either address was cased", () => {
    const holder = row({address: ALICE.toUpperCase().replace("0X", "0x"), x_handle: "arguspad"});
    assert.equal(xHandleConflict(ALICE, holder), false);
    assert.equal(xHandleConflict(BOB, holder), true);
  });

  it("is not a conflict when nobody holds it", () => {
    assert.equal(xHandleConflict(ALICE, null), false);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    HOW THE ROUND TRIP REPORTS BACK
//////////////////////////////////////////////////////////////////////////*/

describe("the callback always lands on a profile page", () => {
  it("returns to the address that started the flow", () => {
    assert.equal(
      xReturnUrl("https://argus.example", ALICE, "linked"),
      `https://argus.example/u/${ALICE}?x=linked`,
    );
  });

  it("lands on the profile on failure too, not on an API URL", () => {
    // A JSON error rendered in a tab the user opened by pressing a button on
    // their own profile is a dead end with no way back.
    assert.match(xReturnUrl("https://argus.example", ALICE, "taken"), /\/u\/0x[0-9a-f]{40}\?x=taken$/);
  });

  it("normalises the base and the address", () => {
    assert.equal(
      xReturnUrl("https://argus.example/", ALICE.toUpperCase().replace("0X", "0x"), "failed"),
      `https://argus.example/u/${ALICE}?x=failed`,
    );
  });

  it("🔴 falls back to the home page when no address is known", () => {
    // The address comes out of the state cookie, so "no address" is exactly the
    // missing, forged or stale cookie. `/u/` with nothing after it is a 404 the
    // user reads as their profile having been deleted.
    assert.equal(xReturnUrl("https://argus.example", "", "expired"), "https://argus.example/?x=expired");
    assert.equal(xReturnUrl("https://argus.example", "  ", "mismatch"), "https://argus.example/?x=mismatch");
  });

  it("has a line for every status that needs one, and narrows one off a URL", () => {
    const all = ["linked", "denied", "expired", "mismatch", "taken", "failed", "unconfigured"] as const;
    for (const s of all) {
      assert.equal(isXStatus(s), true);
      // Compact copy: one line under a button, never a paragraph.
      assert.equal(xStatusMessage(s).length < 80, true, `${s} is too long for the panel`);
    }

    // 🔴 "linked" IS THE ONE STATUS WITH NO LINE, AND THAT IS THE RULE RATHER
    // THAN AN OMISSION. It used to say "X connected." directly under a badge
    // already showing the X mark, the @handle and a follower count - a fourth
    // statement of what three things above it had established. The owner asked
    // for it gone.
    //
    // Every OTHER status keeps its sentence, and the reason is the asymmetry:
    // success is VISIBLE on the page, and a quota failure, a cancelled connect
    // and an expired link are not. Those three look identical to never having
    // tried, so the only way a reader learns which happened is this line.
    assert.equal(xStatusMessage("linked"), "", "linked says nothing; the badge already did");
    for (const s of all.filter((x) => x !== "linked")) {
      assert.notEqual(xStatusMessage(s), "", `${s} is invisible without a line`);
    }
    assert.equal(isXStatus("something-else"), false);
    assert.equal(isXStatus(null), false);
    assert.equal(xStatusMessage("unconfigured"), X_UNCONFIGURED);
  });
});

describe("a plan we do not have must not cost somebody their link", () => {
  it("offers a fields-free users/me alongside the fielded one", () => {
    // 🔴 THE FAILURE THIS PREVENTS IS SILENT AND LATE. X gates `user.fields` by
    // plan and refuses the WHOLE call when one is out of reach, so asking for
    // `public_metrics` on the wrong tier fails a link the user had already
    // approved on X's own screen. The handle is the point; the follower count
    // is not.
    assert.ok(meUrl().includes("public_metrics"), "the fielded call still asks for the count");
    assert.ok(!meUrlMinimal().includes("user.fields"), "the fallback asks for no fields at all");
    assert.ok(meUrlMinimal().startsWith(X_ME_URL), "and it is still users/me");
  });

  it("has a status for a refusal that retrying cannot fix", () => {
    // 402 "credits depleted" and 429 are the operator's problem, not the
    // visitor's, and "X connect failed. Try again." sends them round a loop
    // over somebody else's billing.
    assert.ok(isXStatus("quota"));
    assert.notEqual(xStatusMessage("quota"), xStatusMessage("failed"));
    assert.doesNotMatch(xStatusMessage("quota"), /try again/i);
  });

  it("says nothing was changed, because nothing was", () => {
    // The callback returns before any write on this path, so the profile is
    // untouched. The line has to say so or a reader assumes a half-done link.
    assert.match(xStatusMessage("quota"), /nothing was changed/i);
  });
});
