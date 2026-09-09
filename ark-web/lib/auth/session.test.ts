import {describe, it} from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";

import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  chooseWriteAuth,
  mintSession,
  readCookie,
  readSession,
  sessionCookieHeader,
  sessionSecret,
} from "./session";

/*//////////////////////////////////////////////////////////////////////////
    WHAT A SESSION COOKIE IS ALLOWED TO SAY

    A signature is checked; a cookie is BELIEVED. Everything a session token
    asserts is asserted by us to ourselves, so the only thing standing between a
    forged cookie and somebody else's profile is the MAC and the expiry below.
    Every case here is a way one of those could be made to pass while looking
    fine: a payload edited in place, a MAC of the wrong length that crashes the
    comparison instead of failing it, a JSON body that is not an object, a
    fallback secret regenerated between the mint and the read.

    No server, no clock, no environment. `nowMs`, `ttlMs` and the secret are all
    parameters, which is the reason the expiry boundary can be tested at all.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x0bffa97f774824e9da843699aedd2835cb1b8022";
const SECRET = "a-test-secret-that-is-not-the-deployed-one";

const T0 = Date.parse("2026-09-09T12:00:00.000Z");

const mint = (address = ALICE, over: Partial<{nowMs: number; ttlMs: number; secret: string}> = {}) =>
  mintSession(address, {nowMs: T0, ttlMs: SESSION_TTL_MS, secret: SECRET, ...over});

/// The payload half of a token, decoded. Used to edit one and re-encode it.
function payloadOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
}

/*//////////////////////////////////////////////////////////////////////////
    THE ROUND TRIP
//////////////////////////////////////////////////////////////////////////*/

describe("a session reads back as the wallet it was minted for", () => {
  it("carries the address through", () => {
    // The control. Every refusal below is worthless without it: a reader that
    // said no to everything would pass the whole rest of this file.
    const read = readSession(mint(), {nowMs: T0, secret: SECRET});
    assert.deepEqual(read, {address: ALICE});
  });

  it("lowercases on the way in, so a checksummed address is the same session", () => {
    // The store keeps lowercase and a wallet hands back EIP-55. If the two
    // produced different sessions, a user who connected with one and saved with
    // the other would be refused by the takeover check in the profile route,
    // and the message would blame their wallet.
    const token = mint(ALICE.toUpperCase().replace("0X", "0x"));
    assert.deepEqual(readSession(token, {nowMs: T0, secret: SECRET}), {address: ALICE});
  });

  it("refuses an address that is not one, rather than minting a dead token", () => {
    // A token minted over junk would encode, sign and then never read back,
    // which is a failure discovered a request later and blamed on the cookie.
    assert.throws(() => mint("0xnope"), /not an address/);
  });

  it("is two base64url parts and nothing else", () => {
    // Pins the wire format. It ends up in a browser and in a log, and a change
    // to it silently signs every user out.
    const token = mint();
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(token.split(".").length, 2);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    EXPIRY
//////////////////////////////////////////////////////////////////////////*/

describe("a session stops being true at a time it carries itself", () => {
  it("is still good at exactly the expiry", () => {
    // Inclusive, matching `freshness` in ./verify.ts. Written down because the
    // two boundaries have to agree: a reader who is fresh at `ttl` in one file
    // and stale at `ttl` in the other produces a one millisecond window where
    // the app disagrees with itself.
    const token = mint();
    assert.deepEqual(readSession(token, {nowMs: T0 + SESSION_TTL_MS, secret: SECRET}), {
      address: ALICE,
    });
  });

  it("is refused one millisecond later", () => {
    const token = mint();
    assert.equal(readSession(token, {nowMs: T0 + SESSION_TTL_MS + 1, secret: SECRET}), null);
  });

  it("refuses a clock that will not read", () => {
    // 🔴 The direction a broken clock must fail in. `NaN <= exp` is false, so
    // an unreadable `now` expires the session instead of extending it forever.
    assert.equal(readSession(mint(), {nowMs: NaN, secret: SECRET}), null);
  });

  it("cannot be extended by editing the expiry", () => {
    // The obvious attack on a self-describing token: keep the address, push the
    // date out, hand it back. The MAC covers the encoded payload, so the edit
    // changes what was signed.
    const token = mint();
    const forged = {...payloadOf(token), exp: T0 + SESSION_TTL_MS * 100};
    const encoded = Buffer.from(JSON.stringify(forged), "utf8").toString("base64url");
    const rebuilt = `${encoded}.${token.split(".")[1]}`;
    assert.equal(readSession(rebuilt, {nowMs: T0, secret: SECRET}), null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE MAC
//////////////////////////////////////////////////////////////////////////*/

describe("nothing reads back that this process did not sign", () => {
  it("refuses a payload edited to name another wallet", () => {
    // 🔴 THE WHOLE FEATURE. If this passed, anyone could write any profile by
    // pasting a wallet address into their own cookie.
    const token = mint(ALICE);
    const forged = {...payloadOf(token), address: BOB};
    const encoded = Buffer.from(JSON.stringify(forged), "utf8").toString("base64url");
    assert.equal(
      readSession(`${encoded}.${token.split(".")[1]}`, {nowMs: T0, secret: SECRET}),
      null,
    );
  });

  it("refuses a tampered MAC of the RIGHT length", () => {
    // Same length, so the guard below does not catch it and the constant time
    // comparison is what refuses. A flipped character is the cheapest forgery
    // there is and it has to fail on the compare, not on the shape.
    const token = mint();
    const [encoded, sig] = token.split(".");
    const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    assert.equal(flipped.length, sig.length);
    assert.equal(readSession(`${encoded}.${flipped}`, {nowMs: T0, secret: SECRET}), null);
  });

  it("refuses a MAC of a different length WITHOUT throwing", () => {
    // 🔴 `timingSafeEqual` THROWS on unequal lengths rather than returning
    // false. Without the length guard this is not a refused cookie, it is a 500
    // on every request carrying a truncated one, which is a denial of service
    // any visitor can trigger by editing a cookie in their own browser.
    const [encoded, sig] = mint().split(".");
    for (const bad of [sig.slice(0, 10), sig + "AAAA", "x"]) {
      assert.equal(readSession(`${encoded}.${bad}`, {nowMs: T0, secret: SECRET}), null);
    }
  });

  it("refuses a token signed with another secret", () => {
    // What rotating `PROFILE_SESSION_SECRET` does, and what a second deployment
    // holding a different one sees. Both mean sign again.
    const token = mint(ALICE, {secret: "the-old-secret"});
    assert.equal(readSession(token, {nowMs: T0, secret: SECRET}), null);
  });

  it("refuses a token with no separator, and one with two", () => {
    // No separator is a truncated cookie. TWO is the interesting one: base64url
    // contains no dot, so a second one was added, and a reader that split on the
    // first would let a forger carry anything they liked in the tail.
    const token = mint();
    const [encoded, sig] = token.split(".");
    assert.equal(readSession(encoded + sig, {nowMs: T0, secret: SECRET}), null);
    assert.equal(readSession(`${encoded}.${sig}.extra`, {nowMs: T0, secret: SECRET}), null);
  });

  it("refuses the empty, the absent and the halves", () => {
    for (const bad of ["", ".", "abc.", ".abc", null, undefined]) {
      assert.equal(readSession(bad, {nowMs: T0, secret: SECRET}), null);
    }
  });

  it("refuses everything when there is no secret to check against", () => {
    // A misconfiguration must not read as "every cookie is fine". Symmetric
    // with `mintSession`, which refuses to sign with an empty secret.
    assert.equal(readSession(mint(), {nowMs: T0, secret: ""}), null);
    assert.throws(() => mint(ALICE, {secret: ""}), /empty secret/);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE PAYLOAD SHAPE
//////////////////////////////////////////////////////////////////////////*/

describe("a payload we signed ourselves is still checked", () => {
  /// A token whose payload is whatever is passed, signed correctly.
  ///
  /// This is the shape a bug on OUR side produces rather than an attack: the MAC
  /// is genuine, so the tamper checks above all pass and the only thing left to
  /// refuse it is the shape check on the decoded payload.
  const signedAs = (raw: string) => {
    const encoded = Buffer.from(raw, "utf8").toString("base64url");
    return `${encoded}.${createHmac("sha256", SECRET).update(encoded).digest("base64url")}`;
  };

  it("refuses valid JSON that is not an object", () => {
    // 🔴 `JSON.parse("123")` and `JSON.parse("null")` both succeed, and a
    // property read on either yields `undefined` rather than throwing, so a
    // reader without this guard falls through to the address check with nothing
    // in hand. An array is the same trap wearing brackets.
    for (const raw of ["123", "null", '"0x0"', "[]", '["0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4"]']) {
      assert.equal(readSession(signedAs(raw), {nowMs: T0, secret: SECRET}), null);
    }
  });

  it("refuses a payload that is not JSON at all", () => {
    assert.equal(readSession(signedAs("not json"), {nowMs: T0, secret: SECRET}), null);
  });

  it("refuses a missing or unusable field", () => {
    const good = `"${ALICE}"`;
    for (const raw of [
      `{"address":${good}}`,
      `{"exp":${T0 + 1000}}`,
      `{"address":"0xnope","exp":${T0 + 1000}}`,
      `{"address":${good},"exp":"${T0 + 1000}"}`,
      `{"address":${good},"exp":null}`,
    ]) {
      assert.equal(readSession(signedAs(raw), {nowMs: T0, secret: SECRET}), null, raw);
    }
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE SECRET
//////////////////////////////////////////////////////////////////////////*/

describe("the signing key is chosen from the environment and reported", () => {
  it("takes the variable when it is set, and says nothing", () => {
    const s = sessionSecret({PROFILE_SESSION_SECRET: "  from-the-env  "});
    assert.equal(s.secret, "from-the-env");
    assert.equal(s.note, null);
  });

  it("🔴 says so when it is missing, rather than inventing a fixed fallback", () => {
    // The silent failure this closes: a constant compiled into the repository
    // would be a secret every reader of the source holds, and would let anyone
    // mint a cookie for any address on every deployment that forgot the
    // variable. A key that dies with the process announces itself instead.
    const s = sessionSecret({});
    assert.ok(s.secret.length >= 32, "the fallback must not be a token-length string");
    assert.match(s.note ?? "", /PROFILE_SESSION_SECRET/);
    assert.match(s.note ?? "", /restart/);
  });

  it("treats whitespace as unset", () => {
    assert.notEqual(sessionSecret({PROFILE_SESSION_SECRET: "   "}).note, null);
  });

  it("🔴 hands back the SAME fallback twice", () => {
    // This is the property that makes an unconfigured deployment work at all.
    // A fresh random secret per call signs every token with a key that is gone
    // by the time anyone reads it: the mint succeeds, the cookie is set, and
    // every session is rejected on the next request with nothing in the logs
    // looking wrong. Every other test in this file would still pass.
    const first = sessionSecret({}).secret;
    const second = sessionSecret({}).secret;
    assert.equal(first, second);
    assert.deepEqual(
      readSession(mint(ALICE, {secret: first}), {nowMs: T0, secret: second}),
      {address: ALICE},
    );
  });

  it("does not answer a configured environment with the memoised fallback", () => {
    // The fallback is remembered as a STRING, not as the whole result, so a
    // call made after the variable is set is not served from the cache.
    sessionSecret({});
    const s = sessionSecret({PROFILE_SESSION_SECRET: "configured"});
    assert.equal(s.secret, "configured");
    assert.equal(s.note, null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    WHICH AUTHORISATION A WRITE GETS TO USE

    The rules the profile route applies before it spends anything. Pure here for
    the reason ./verify.ts keeps `checkNonce` pure: a store and a wallet are not
    needed to decide which of two doors a request came through, and a rule that
    needs them is a rule nobody tests.
//////////////////////////////////////////////////////////////////////////*/

describe("a write is authorised by a session, by a signature, or by neither", () => {
  const nothing = {nonce: "", issuedAt: "", signature: ""};
  const attempted = {nonce: "abc", issuedAt: "2026-09-09T12:00:00.000Z", signature: "0xdead"};

  it("takes the session when it is for this row", () => {
    assert.deepEqual(chooseWriteAuth({address: ALICE}, ALICE, nothing), {
      kind: "session",
      address: ALICE,
    });
  });

  it("matches the row whatever case it arrived in", () => {
    // The route lowercases before it gets here, but the guarantee belongs to the
    // function rather than to its one caller: a second caller that forgets would
    // otherwise silently demand a signature from somebody already signed in.
    const p = chooseWriteAuth({address: ALICE}, ALICE.toUpperCase().replace("0X", "0x"), nothing);
    assert.equal(p.kind, "session");
  });

  it("🔴 says SIGN IN, not `bad nonce`, when nothing at all was supplied", () => {
    // The bug this closes. Naming a field the caller never sent tells a client
    // its request was malformed, so it fixes its body instead of signing in, and
    // it can never get out of the loop on its own.
    const p = chooseWriteAuth(null, ALICE, nothing);
    assert.equal(p.kind, "refuse");
    assert.equal(p.kind === "refuse" && p.reason, "no-session");
    assert.doesNotMatch(p.kind === "refuse" ? p.message : "", /nonce/i);
  });

  it("🔴 refuses a session for ANOTHER wallet, and says which problem it is", () => {
    // The takeover attempt, arriving with no signature. It must not be told to
    // sign in, because it plainly is signed in; the thing it has to change is
    // which wallet. The route compares again after the row is built, and that
    // comparison is the unconditional guard.
    const p = chooseWriteAuth({address: BOB}, ALICE, nothing);
    assert.equal(p.kind, "refuse");
    assert.equal(p.kind === "refuse" && p.reason, "other-wallet");
    assert.match(p.kind === "refuse" ? p.message : "", /another wallet/i);
  });

  it("never hands another wallet's session back as usable", () => {
    // The property under the copy. Whatever it says, the answer for a mismatched
    // session must not be `session`, or the route would write Bob's row for
    // Alice with no signature at all.
    for (const account of [ALICE, BOB]) {
      const other = account === ALICE ? BOB : ALICE;
      assert.notEqual(chooseWriteAuth({address: other}, account, nothing).kind, "session");
      assert.notEqual(chooseWriteAuth({address: other}, account, attempted).kind, "session");
    }
  });

  it("falls through to the signature path when a session is for another wallet", () => {
    // A second wallet in one browser has to be able to sign. A cookie for the
    // first one is not a reason to refuse it.
    assert.deepEqual(chooseWriteAuth({address: BOB}, ALICE, attempted), {kind: "signature"});
  });

  it("takes the signature path when there is no session at all", () => {
    assert.deepEqual(chooseWriteAuth(null, ALICE, attempted), {kind: "signature"});
  });

  it("🔴 sends a HALF built signature to the shape checks, not to a 401", () => {
    // Any one of the three is an attempt, and an attempt earns a 400 naming the
    // field that is wrong. Refusing these as "sign in" would hide a client bug
    // behind an auth message and send its author to the wrong file.
    for (const supplied of [
      {...nothing, nonce: "abc"},
      {...nothing, issuedAt: "2026-09-09T12:00:00.000Z"},
      {...nothing, signature: "0xdead"},
    ]) {
      assert.equal(
        chooseWriteAuth(null, ALICE, supplied).kind,
        "signature",
        JSON.stringify(supplied),
      );
    }
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE COOKIE HEADER
//////////////////////////////////////////////////////////////////////////*/

describe("the cookie is read back whole and cleared the way it was set", () => {
  it("finds its own name among others", () => {
    const header = `ark:risk=1; ${SESSION_COOKIE}=abc.def; other=2`;
    assert.equal(readCookie(header, SESSION_COOKIE), "abc.def");
  });

  it("🔴 matches the whole name, not a prefix of it", () => {
    // `argus_session` and `argus_session_old` share every character of the
    // shorter one. A prefix match reads whichever comes first, so a stale cookie
    // left behind by a rename would be believed over the live one.
    const header = `${SESSION_COOKIE}_old=stale; ${SESSION_COOKIE}=live`;
    assert.equal(readCookie(header, SESSION_COOKIE), "live");
  });

  it("unwraps a quoted value and tolerates the absent header", () => {
    assert.equal(readCookie(`${SESSION_COOKIE}="abc.def"`, SESSION_COOKIE), "abc.def");
    assert.equal(readCookie(null, SESSION_COOKIE), null);
    assert.equal(readCookie("", SESSION_COOKIE), null);
    assert.equal(readCookie("nothing-here", SESSION_COOKIE), null);
  });

  it("sets an httpOnly, lax cookie and adds Secure only when asked", () => {
    // 🔴 `SameSite=Lax` is the whole cross-site defence now. Before sessions,
    // every write needed a fresh signature and the route was immune to forgery
    // by construction; a bearer cookie moves that guarantee into the browser,
    // and Lax excluding the cross-site POST is what it rests on.
    const set = sessionCookieHeader("abc.def", {maxAgeMs: SESSION_TTL_MS, secure: true});
    assert.match(set, /^argus_session=abc\.def;/);
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Lax/);
    assert.match(set, /Path=\//);
    assert.match(set, /Secure/);
    assert.match(set, new RegExp(`Max-Age=${SESSION_TTL_MS / 1000}\\b`));

    // Plain http in dev. A `Secure` cookie is dropped there without a word, so
    // the panel would report a session the browser never kept.
    assert.doesNotMatch(sessionCookieHeader("x", {maxAgeMs: 1000, secure: false}), /Secure/);
  });

  it("clears with the same path, so the browser matches the deletion", () => {
    // A clear written with a different Path leaves the original cookie in place
    // and the user stays signed in through a button that said they were not.
    const cleared = sessionCookieHeader("", {maxAgeMs: 0, secure: false});
    assert.match(cleared, /^argus_session=;/);
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /Path=\//);
  });
});
