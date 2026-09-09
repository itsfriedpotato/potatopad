import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {privateKeyToAccount} from "viem/accounts";

import {
  AUTH_ACTIONS,
  AUTH_DOMAIN,
  AUTH_PRODUCT,
  buildMessage,
  subjectFor,
  type ProfileValues,
} from "./message";
import {
  authorizeAction,
  checkNonce,
  freshness,
  isFresh,
  newNonce,
  NONCE_TTL_MS,
  verifySignature,
  verifySignedAction,
  type NonceRecord,
  type NonceStore,
  type SignedClaim,
} from "./verify";

/* --------------------------------------------------------------------------- *
 * WHAT A SIGNATURE HERE IS ACTUALLY WORTH.
 *
 * Every test below is asking one question: does this signature still mean
 * something after somebody has changed what it is being checked against. A
 * verifier that recovers an address and compares it is trivially green on a
 * happy path and worthless in production, because the only interesting inputs
 * are the dishonest ones.
 *
 * REAL SIGNATURES, NOT MOCKS. `privateKeyToAccount` signs with the same
 * secp256k1 a wallet does, so the recovery under test is the real one. A mocked
 * signer would let a verifier that ignores the message pass everything here.
 * The keys are the two published Hardhat test keys - well known, worthless, and
 * fixed so that a failure reproduces byte for byte.
 *
 * NO CHAIN AND NO STORE. The nonce store is an interface, and the fake below is
 * fifteen lines. That is deliberate: the RULES about a nonce are what break, and
 * they must be testable without anything to connect to.
 * --------------------------------------------------------------------------- */

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const OTHER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

const account = privateKeyToAccount(KEY);
const other = privateKeyToAccount(OTHER_KEY);

/// Checksummed, as a wallet hands it over.
const SIGNER = account.address;
const NONCE = "0123456789abcdef0123456789abcdef";
const ISSUED_AT = "2026-09-09T12:00:00.000Z";

const BASE_PROFILE: ProfileValues = {
  address: SIGNER,
  displayName: "argus-reader",
  bio: "watches the tape",
  avatarUrl: "https://arguspad.io/a.png",
};

/// Sign a profile edit the way the browser will: build the message, hand it to
/// the wallet, keep the signature.
async function signProfile(values: ProfileValues, over: Partial<SignedClaim> = {}) {
  const message = buildMessage({
    domain: AUTH_DOMAIN,
    address: over.address ?? SIGNER,
    action: "profile",
    subject: subjectFor["profile"](values),
    nonce: over.nonce ?? NONCE,
    issuedAt: over.issuedAt ?? ISSUED_AT,
  });
  const signature = await account.signMessage({message});
  return {
    message,
    claim: {
      address: over.address ?? SIGNER,
      nonce: over.nonce ?? NONCE,
      issuedAt: over.issuedAt ?? ISSUED_AT,
      signature,
    } satisfies SignedClaim,
  };
}

describe("the canonical string is frozen", () => {
  it("is exactly these bytes", () => {
    // PINNED IN FULL, and it has to be. Everything else in this file round
    // trips build -> sign -> build -> verify, which stays green through any
    // change made to both ends at once - while every signature already sitting
    // in a user's wallet dialog silently stops verifying. A whole-string
    // equality is the only assertion that notices a moved space.
    const message = buildMessage({
      domain: AUTH_DOMAIN,
      address: SIGNER,
      action: "profile",
      subject: subjectFor["profile"](BASE_PROFILE),
      nonce: NONCE,
      issuedAt: ISSUED_AT,
    });
    assert.equal(
      message,
      "Argus - account action\n" +
        "Domain: arguspad.io\n" +
        "Address: 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n" +
        "Action: profile\n" +
        "Subject: 0x4d17323204db80b83923c5553dd25bc1ee886c88d1ced57d21bdfaaeec6257df\n" +
        "Nonce: 0123456789abcdef0123456789abcdef\n" +
        "Issued At: 2026-09-09T12:00:00.000Z\n" +
        "\n" +
        "Signing is free and gasless. It only proves you control this wallet.",
    );
  });

  it("names Argus and never the pad it was ported from", () => {
    // This string is read by a human in a wallet dialog before they agree to
    // something. A leftover brand there is not a cosmetic slip, it is the site
    // asking to be trusted while calling itself by another name.
    const message = buildMessage({
      domain: AUTH_DOMAIN,
      address: SIGNER,
      action: "visibility",
      subject: subjectFor["visibility"]({address: SIGNER, target: "holdings", visible: false}),
      nonce: NONCE,
      issuedAt: ISSUED_AT,
    });
    assert.doesNotMatch(message, /potato/i);
    assert.doesNotMatch(`${AUTH_PRODUCT} ${AUTH_DOMAIN}`, /potato/i);
    assert.match(message, /^Argus - account action\n/);
    assert.match(message, /^Domain: arguspad\.io$/m);
  });

  it("produces one string whichever case the address arrives in", () => {
    // The trap the reference walks into: it signs whatever case the client
    // sent and compares against a lowercased copy. One side normalising - a
    // lowercase column, a checksum on a form - makes the two ends build
    // different bytes, and the failure surfaces as "signature does not match",
    // which reads to the user as "wrong wallet".
    const of = (address: string) =>
      buildMessage({
        domain: AUTH_DOMAIN,
        address,
        action: "profile",
        subject: subjectFor["profile"](BASE_PROFILE),
        nonce: NONCE,
        issuedAt: ISSUED_AT,
      });
    assert.equal(of(SIGNER.toLowerCase()), of(SIGNER));
    assert.equal(of(SIGNER.toUpperCase().replace("0X", "0x")), of(SIGNER));
    // And the canonical form is the one a human can eyeball for typos.
    assert.match(of(SIGNER.toLowerCase()), new RegExp(`^Address: ${SIGNER}$`, "m"));
  });

  it("refuses a field that could forge a line rather than encoding it", () => {
    // Two claims that a naive builder renders identically. `Nonce: a` +
    // `Issued At: X\nIssued At: Y` is the same string as `Nonce: a\nIssued At:
    // X` + `Issued At: Y`, so one signature would cover both readings.
    const naive = (nonce: string, issuedAt: string) =>
      ["Nonce: " + nonce, "Issued At: " + issuedAt].join("\n");
    assert.equal(
      naive("a", "2020-01-01\nIssued At: 2026-01-01"),
      naive("a\nIssued At: 2020-01-01", "2026-01-01"),
      "the collision this guard exists for is not reproducible any more",
    );

    const build = (nonce: string, issuedAt: string) =>
      buildMessage({
        domain: AUTH_DOMAIN,
        address: SIGNER,
        action: "profile",
        subject: subjectFor["profile"](BASE_PROFILE),
        nonce,
        issuedAt,
      });
    assert.throws(() => build("a", "2020-01-01\nIssued At: 2026-01-01"), /line break/);
    assert.throws(() => build("a\nIssued At: 2020-01-01", "2026-01-01"), /line break/);
  });

  it("refuses an address that is not an address", () => {
    assert.throws(() =>
      buildMessage({
        domain: AUTH_DOMAIN,
        address: "0xnot-an-address",
        action: "profile",
        subject: subjectFor["profile"](BASE_PROFILE),
        nonce: NONCE,
        issuedAt: ISSUED_AT,
      }),
    );
  });
});

describe("the subject commits to the values that will be persisted", () => {
  it("changes when any single persisted field changes", () => {
    // A field the hash does not cover is a field that can be swapped between
    // signing and writing while the signature still checks out. This is the
    // list of columns, asserted rather than trusted to a code review.
    const base = subjectFor["profile"](BASE_PROFILE);
    const mutations: ProfileValues[] = [
      {...BASE_PROFILE, address: other.address},
      {...BASE_PROFILE, displayName: "argus-reader "},
      {...BASE_PROFILE, bio: "watches the tape."},
      {...BASE_PROFILE, avatarUrl: "https://arguspad.io/b.png"},
    ];
    for (const m of mutations) {
      assert.notEqual(subjectFor["profile"](m), base);
    }
  });

  it("cannot be confused by a delimiter inside a value", () => {
    // 🔴 THE DEFECT IN THE REFERENCE, REPRODUCED FIRST. It hashes
    // `[address, username, bio, avatarUrl].join("\n")`, so a bio containing a
    // newline can pretend to be a field boundary: these two profiles are
    // different and hash the same, which means one signature authorises both.
    const a = {displayName: "a", bio: "b\nc"};
    const b = {displayName: "a\nb", bio: "c"};
    const asReference = (p: {displayName: string; bio: string}) =>
      [SIGNER.toLowerCase(), p.displayName, p.bio, ""].join("\n");
    assert.equal(asReference(a), asReference(b), "the collision is not reproducible any more");

    const subjectA = subjectFor["profile"]({...BASE_PROFILE, ...a, avatarUrl: ""});
    const subjectB = subjectFor["profile"]({...BASE_PROFILE, ...b, avatarUrl: ""});
    assert.notEqual(subjectA, subjectB);
  });

  it("cannot be confused by a whole forged field inside a value", () => {
    // 🔴 THE COLLISION THE FIELD NAME ALONE DOES NOT CLOSE, and the reason the
    // byte count is load-bearing rather than belt and braces. Naming the fields
    // but not measuring them - `name:value` joined by "\n" - stops a value
    // pretending to be a BOUNDARY, and still lets it open a whole FIELD of its
    // own: a display name ending in "\nbio:q" swallows the real bio's opening.
    // These two profiles are different, encode identically, and one signature
    // would authorise both.
    //
    // Written because it was missing and the gap was invisible: with the length
    // prefix removed from `encodeField`, every other test in this file stayed
    // green except the pinned-bytes one, which goes red for any hash change at
    // all and says nothing about ambiguity.
    const a = {displayName: "a\nbio:q", bio: "b"};
    const b = {displayName: "a", bio: "q\nbio:b"};
    const namedButUnmeasured = (p: {displayName: string; bio: string}) =>
      [
        `address:${SIGNER.toLowerCase()}`,
        `displayName:${p.displayName}`,
        `bio:${p.bio}`,
        "avatarUrl:",
      ].join("\n");
    assert.equal(
      namedButUnmeasured(a),
      namedButUnmeasured(b),
      "the collision is not reproducible any more",
    );

    assert.notEqual(
      subjectFor["profile"]({...BASE_PROFILE, ...a, avatarUrl: ""}),
      subjectFor["profile"]({...BASE_PROFILE, ...b, avatarUrl: ""}),
    );
  });

  it("does not let a link signature read as an unlink", () => {
    // The two share a values type. Without the action in the hash they would be
    // the same 32 bytes, and any code that compared subjects alone - an audit
    // row, a de-duplicator - would treat one as the other.
    const values = {account: SIGNER, wallet: other.address};
    assert.notEqual(subjectFor["link-wallet"](values), subjectFor["unlink-wallet"](values));
  });

  it("binds a wallet link in one direction only", () => {
    // Attaching B to A is not attaching A to B: the first says "this profile
    // owns that wallet" and the second hands the wallet's history to whoever
    // signed. Swapping the fields must not produce the same subject.
    assert.notEqual(
      subjectFor["link-wallet"]({account: SIGNER, wallet: other.address}),
      subjectFor["link-wallet"]({account: other.address, wallet: SIGNER}),
    );
  });

  it("separates showing a thing from hiding it", () => {
    const shown = subjectFor["visibility"]({address: SIGNER, target: "holdings", visible: true});
    const hidden = subjectFor["visibility"]({address: SIGNER, target: "holdings", visible: false});
    const elsewhere = subjectFor["visibility"]({address: SIGNER, target: "wallets", visible: true});
    assert.notEqual(shown, hidden);
    assert.notEqual(shown, elsewhere);
  });

  it("ignores the case of an address but nothing else", () => {
    // A checksummed address and a lowercase one are the same account, so they
    // must be the same subject - otherwise a store that lowercases its column
    // would recompute a hash that never matches. Everything else is bytes.
    assert.equal(
      subjectFor["profile"]({...BASE_PROFILE, address: SIGNER.toLowerCase()}),
      subjectFor["profile"]({...BASE_PROFILE, address: SIGNER}),
    );
    assert.notEqual(
      subjectFor["profile"]({...BASE_PROFILE, displayName: "Argus-Reader"}),
      subjectFor["profile"](BASE_PROFILE),
    );
  });

  it("has a builder for every action there is", () => {
    // The mapped type already fails the build if one is missing; this catches
    // the other direction, a builder that was renamed out from under an action.
    for (const action of AUTH_ACTIONS) {
      assert.equal(typeof subjectFor[action], "function", `${action} has no subject builder`);
    }
  });
});

describe("a signature over one set of values does not verify against another", () => {
  it("verifies the values that were signed", async () => {
    // The control. Every refusal below is worthless without it: a verifier that
    // says no to everything would pass the rest of this block.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(claim, {
      domain: AUTH_DOMAIN,
      action: "profile",
      subject: subjectFor["profile"](BASE_PROFILE),
    });
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.address, SIGNER.toLowerCase());
  });

  it("refuses when the server is about to write a different bio", async () => {
    // THE WHOLE POINT. The user signed one profile; the route recomputes the
    // subject from what it actually has in hand, and if that is not what was
    // signed the message does not rebuild and the recovery lands elsewhere.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(claim, {
      domain: AUTH_DOMAIN,
      action: "profile",
      subject: subjectFor["profile"]({...BASE_PROFILE, bio: "watches nothing"}),
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "no-match");
  });

  it("refuses a bio that was reshaped across the field boundary", async () => {
    // The reference's newline collision, end to end: under `join("\n")` these
    // two profiles share a subject, so this signature would have authorised a
    // display name the user never typed.
    const signed = {...BASE_PROFILE, displayName: "a", bio: "b\nc", avatarUrl: ""};
    const swapped = {...BASE_PROFILE, displayName: "a\nb", bio: "c", avatarUrl: ""};
    const {claim} = await signProfile(signed);
    const result = await verifySignedAction(claim, {
      domain: AUTH_DOMAIN,
      action: "profile",
      subject: subjectFor["profile"](swapped),
    });
    assert.equal(result.ok, false);
  });

  it("refuses a tampered action", async () => {
    // The signature was taken over "profile". A route that treats it as a
    // visibility change is checking a signature the user never gave.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(claim, {
      domain: AUTH_DOMAIN,
      action: "visibility",
      subject: subjectFor["profile"](BASE_PROFILE),
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "no-match");
  });

  it("refuses a tampered nonce", async () => {
    // Replay, in the form it actually arrives in: a captured signature
    // presented with a fresh nonce.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(
      {...claim, nonce: "ffffffffffffffffffffffffffffffff"},
      {domain: AUTH_DOMAIN, action: "profile", subject: subjectFor["profile"](BASE_PROFILE)},
    );
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "no-match");
  });

  it("refuses a tampered issuedAt", async () => {
    // The other half of replay: an old signature re-dated to look fresh.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(
      {...claim, issuedAt: "2026-09-09T12:00:01.000Z"},
      {domain: AUTH_DOMAIN, action: "profile", subject: subjectFor["profile"](BASE_PROFILE)},
    );
    assert.equal(result.ok, false);
  });

  it("refuses a signature taken on another site's dialog", async () => {
    // Why `SignedClaim` carries no domain: if the route echoed one from the
    // body, a signature a user gave on some other product would satisfy this.
    const {claim} = await signProfile(BASE_PROFILE);
    const result = await verifySignedAction(claim, {
      domain: "evil.example",
      action: "profile",
      subject: subjectFor["profile"](BASE_PROFILE),
    });
    assert.equal(result.ok, false);
  });
});

describe("the address comparison folds case and nothing else", () => {
  it("accepts the expected address in any case", async () => {
    // `recoverMessageAddress` returns EIP-55; a store column holds lowercase.
    // Neither side may be the one that decides.
    const message = "Argus - account action\nAddress: check";
    const signature = await account.signMessage({message});
    for (const expected of [SIGNER, SIGNER.toLowerCase(), SIGNER.toUpperCase().replace("0X", "0x")]) {
      const result = await verifySignature({message, signature, expected});
      assert.equal(result.ok, true, `rejected ${expected}`);
    }
  });

  it("refuses an address that differs by one character", async () => {
    // The other half: folding case must not have become folding anything. A
    // near-miss address is a different account, and the recovery is reported so
    // the difference is visible rather than guessed at.
    const message = "Argus - account action\nAddress: check";
    const signature = await account.signMessage({message});
    const nearMiss = SIGNER.slice(0, -1) + (SIGNER.endsWith("6") ? "7" : "6");
    const result = await verifySignature({message, signature, expected: nearMiss});
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "no-match");
    assert.equal(result.ok === false && result.recovered, SIGNER.toLowerCase());
  });

  it("refuses another wallet's signature over the same message", async () => {
    const message = "Argus - account action\nAddress: check";
    const signature = await other.signMessage({message});
    const result = await verifySignature({message, signature, expected: SIGNER});
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.recovered, other.address.toLowerCase());
  });
});

describe("every way a signature can fail stays distinguishable", () => {
  const message = "Argus - account action\nAddress: check";

  it("never throws, whatever arrives", async () => {
    // Every input here reaches a route from a request body. A throw is a 500,
    // and a 500 on a hand-crafted payload is a denial of service.
    for (const signature of ["", "0x", "not hex", "0x" + "zz".repeat(65), "0xabc"]) {
      const result = await verifySignature({message, signature, expected: SIGNER});
      assert.equal(result.ok, false);
    }
  });

  it("calls a truncated paste malformed rather than a smart account", async () => {
    // An empty or half-a-byte signature is not a signature of any kind, and
    // answering it with a paragraph about ERC-1271 sends somebody off to debug
    // a wallet that was never the problem.
    for (const signature of ["0x", "0xabc"]) {
      const result = await verifySignature({message, signature, expected: SIGNER});
      assert.equal(result.ok === false && result.reason, "malformed-signature", signature);
    }
  });

  it("tells a smart-contract wallet apart from a wrong signer", async () => {
    // 🔴 THE OPAQUE FAILURE THIS MODULE REFUSES TO SHIP. viem throws a bare
    // Error("invalid signature length") from inside recoverPublicKey for a
    // signature that is not 65 bytes, and a catch that flattens it tells a Safe
    // user their signature was bad. It was not bad, it was a different kind of
    // signature entirely, and no amount of retrying will change that.
    const contractish = ("0x" + "ab".repeat(200)) as string;
    const result = await verifySignature({message, signature: contractish, expected: SIGNER});
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "not-eoa-signature");
    assert.match(result.ok === false ? result.detail : "", /ERC-1271/);
    // A hint, never a verdict: nothing here read the chain, so nothing here may
    // say what the user's wallet IS.
    assert.doesNotMatch(result.ok === false ? result.detail : "", /is a smart-contract wallet/);
  });

  it("names the ERC-6492 envelope when it sees one", async () => {
    // An account that has not been deployed yet signs inside this wrapper. It
    // is the one case where the shape identifies itself, so it gets said.
    const wrapped = ("0x" + "ab".repeat(100) + "6492".repeat(16)) as string;
    const result = await verifySignature({message, signature: wrapped, expected: SIGNER});
    assert.equal(result.ok === false && result.reason, "not-eoa-signature");
    assert.match(result.ok === false ? result.detail : "", /6492/);
  });

  it("separates 'could not read it' from 'read it and it was someone else'", async () => {
    // 65 bytes with a recovery byte outside {0, 1, 27, 28}. secp256k1 refuses,
    // and refusing is NOT the same answer as recovering an unexpected address -
    // one is a broken payload and the other is a wrong wallet.
    const bad = ("0x" + "11".repeat(64) + "ff") as string;
    const result = await verifySignature({message, signature: bad, expected: SIGNER});
    assert.equal(result.ok === false && result.reason, "unreadable");
    assert.equal(result.ok === false && result.recovered, null);
  });

  it("reports a claim it could not even build a message from", async () => {
    const signature = await account.signMessage({message});
    const junk = await verifySignature({message, signature, expected: "0x1234"});
    assert.equal(junk.ok === false && junk.reason, "malformed-claim");

    const broken = await verifySignedAction(
      {address: "0xnope", nonce: NONCE, issuedAt: ISSUED_AT, signature},
      {domain: AUTH_DOMAIN, action: "profile", subject: subjectFor["profile"](BASE_PROFILE)},
    );
    assert.equal(broken.ok === false && broken.reason, "malformed-claim");

    const forged = await verifySignedAction(
      {address: SIGNER, nonce: "a\nIssued At: 2020-01-01", issuedAt: ISSUED_AT, signature},
      {domain: AUTH_DOMAIN, action: "profile", subject: subjectFor["profile"](BASE_PROFILE)},
    );
    assert.equal(forged.ok === false && forged.reason, "malformed-claim");
  });
});

describe("freshness keeps expiry apart from a broken clock", () => {
  const now = Date.parse("2026-09-09T12:10:00.000Z");

  it("is fresh right up to the boundary and not one millisecond past it", () => {
    assert.equal(freshness(now - (NONCE_TTL_MS - 1), now, NONCE_TTL_MS).kind, "fresh");
    assert.equal(freshness(now - NONCE_TTL_MS, now, NONCE_TTL_MS).kind, "fresh");
    assert.equal(freshness(now - (NONCE_TTL_MS + 1), now, NONCE_TTL_MS).kind, "expired");
    assert.equal(isFresh(now - NONCE_TTL_MS, now, NONCE_TTL_MS), true);
    assert.equal(isFresh(now - NONCE_TTL_MS - 1, now, NONCE_TTL_MS), false);
  });

  it("keeps the ten minute window", () => {
    // Long enough for a hardware wallet, short enough that a signature caught
    // on a screen share is worthless by the time anyone tries it.
    assert.equal(NONCE_TTL_MS, 10 * 60 * 1000);
  });

  it("reads an ISO timestamp and a millisecond count identically", () => {
    // The two callers hold different kinds: a store column and a signed claim.
    const iso = "2026-09-09T12:05:00.000Z";
    assert.deepEqual(
      freshness(iso, now, NONCE_TTL_MS),
      freshness(Date.parse(iso), now, NONCE_TTL_MS),
    );
  });

  it("does not report an unreadable timestamp as an expired one", () => {
    // The house rule, in the place it costs the most: "we could not read it" is
    // a broken store and "it expired" is a slow user, and sending the first one
    // round the sign-again loop never ends.
    const broken = freshness("last Tuesday", now, NONCE_TTL_MS);
    assert.equal(broken.kind, "unreadable");
    assert.equal(isFresh("last Tuesday", now, NONCE_TTL_MS), false);
    assert.notEqual(broken.kind, "expired");
  });

  it("says how far ahead a future timestamp is rather than judging it", () => {
    // How much clock skew is acceptable is a policy, and this module has no
    // basis to invent one. It reports the number and lets the caller decide.
    const ahead = freshness(now + 90_000, now, NONCE_TTL_MS);
    assert.equal(ahead.kind, "not-yet-valid");
    assert.equal(ahead.kind === "not-yet-valid" && ahead.aheadMs, 90_000);
  });
});

describe("a nonce is one address's, once, briefly", () => {
  const now = Date.parse("2026-09-09T12:05:00.000Z");
  const record = (over: Partial<NonceRecord> = {}): NonceRecord => ({
    nonce: NONCE,
    address: SIGNER.toLowerCase(),
    used: false,
    createdAtMs: now - 60_000,
    ...over,
  });
  const claim = {address: SIGNER, nonce: NONCE};

  it("accepts a fresh unused nonce belonging to the caller", () => {
    assert.equal(checkNonce(record(), claim, now).ok, true);
  });

  it("distinguishes a nonce that was never issued from one already spent", () => {
    // Both mean "sign again" to the user and completely different things to
    // whoever is reading the logs: one is a lost row, the other is a replay.
    const missing = checkNonce(null, claim, now);
    assert.equal(missing.ok === false && missing.reason, "not-found");
    const used = checkNonce(record({used: true}), claim, now);
    assert.equal(used.ok === false && used.reason, "already-used");
  });

  it("refuses a nonce issued to somebody else", () => {
    // Without this a nonce is a bearer token: scraped from one request, spent
    // by another wallet.
    const stolen = checkNonce(record({address: other.address.toLowerCase()}), claim, now);
    assert.equal(stolen.ok === false && stolen.reason, "wrong-address");
  });

  it("does not care how the store cased the address it stored", () => {
    // A store that keeps checksummed addresses must not silently refuse
    // everyone who asks.
    assert.equal(checkNonce(record({address: SIGNER}), claim, now).ok, true);
    assert.equal(checkNonce(record(), {...claim, address: SIGNER.toLowerCase()}, now).ok, true);
  });

  it("expires on the store's clock", () => {
    const stale = checkNonce(record({createdAtMs: now - NONCE_TTL_MS - 1}), claim, now);
    assert.equal(stale.ok === false && stale.reason, "expired");
  });

  it("reports a timestamp it could not read as exactly that", () => {
    const broken = checkNonce(record({createdAtMs: Number.NaN}), claim, now);
    assert.equal(broken.ok === false && broken.reason, "unreadable-timestamp");
  });

  it("mints nonces that are distinct and single-line", () => {
    // Uniqueness is the only property the string itself carries; single use and
    // expiry belong to the store and to the TTL. A dash or a line break would
    // land in a dialog a user reads.
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const n = newNonce();
      assert.match(n, /^[0-9a-f]{32}$/);
      assert.equal(seen.has(n), false);
      seen.add(n);
    }
  });
});

/// The store the persistence track owns, in memory, with the conditional burn
/// the interface demands. Fifteen lines is the whole point: the rules being
/// tested below are the caller's, not the database's.
function fakeStore(rows: NonceRecord[]) {
  const byNonce = new Map(rows.map((r) => [r.nonce, {...r}]));
  const calls = {read: 0, burn: 0};
  const store: NonceStore = {
    async issue(nonce, address) {
      // `Date.now()` and not `0`: a real store writes its own clock here, and
      // this fake is the worked example the persistence track will read. A `0`
      // is 1970, which every freshness check in this file would call expired -
      // exactly the collapse `NonceRecord.createdAtMs` is documented to refuse.
      byNonce.set(nonce, {
        nonce,
        address: address.toLowerCase(),
        used: false,
        createdAtMs: Date.now(),
      });
    },
    async read(nonce) {
      calls.read++;
      return byNonce.get(nonce) ?? null;
    },
    async burn(nonce) {
      calls.burn++;
      const row = byNonce.get(nonce);
      // The conditional update the interface asks for: report whether THIS call
      // is the one that spent it.
      if (!row || row.used) return false;
      row.used = true;
      return true;
    },
  };
  return {store, calls, byNonce};
}

describe("authorizeAction runs the three checks in the only safe order", () => {
  const now = Date.parse("2026-09-09T12:05:00.000Z");
  const expected = {
    domain: AUTH_DOMAIN,
    action: "profile" as const,
    subject: subjectFor["profile"](BASE_PROFILE),
  };
  const row = (): NonceRecord => ({
    nonce: NONCE,
    address: SIGNER.toLowerCase(),
    used: false,
    createdAtMs: now - 60_000,
  });

  it("authorises once and leaves the nonce spent", async () => {
    const {claim} = await signProfile(BASE_PROFILE);
    const {store, byNonce} = fakeStore([row()]);
    const first = await authorizeAction(store, claim, expected, now);
    assert.equal(first.ok, true);
    assert.equal(first.ok && first.address, SIGNER.toLowerCase());
    assert.equal(byNonce.get(NONCE)?.used, true);
  });

  it("refuses the same signature a second time", async () => {
    // Replay, against a store rather than against a rule: the signature is
    // still perfectly valid, and it is the spent nonce that stops it.
    const {claim} = await signProfile(BASE_PROFILE);
    const {store} = fakeStore([row()]);
    await authorizeAction(store, claim, expected, now);
    const replay = await authorizeAction(store, claim, expected, now);
    assert.equal(replay.ok, false);
    assert.equal(replay.ok === false && replay.stage, "nonce");
    assert.equal(replay.ok === false && replay.stage === "nonce" && replay.reason, "already-used");
  });

  it("does not burn a nonce on a signature that failed", async () => {
    // Burning first would hand anyone a way to destroy another user's nonce
    // with a junk signature, over and over, and the user would only ever see
    // "invalid nonce" on a signature they had just given.
    const {claim} = await signProfile(BASE_PROFILE);
    const {store, calls, byNonce} = fakeStore([row()]);
    const result = await authorizeAction(
      store,
      {...claim, signature: "0x" + "11".repeat(64) + "1c"},
      expected,
      now,
    );
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.stage, "signature");
    assert.equal(calls.burn, 0, "a bad signature burned the nonce");
    assert.equal(byNonce.get(NONCE)?.used, false);
  });

  it("refuses when another request won the burn", async () => {
    // 🔴 THE RACE THE REFERENCE LOSES. It reads the row, checks `used`, verifies
    // and then writes `used = true` unconditionally, so two requests carrying
    // one nonce that arrive together both pass. Single use has to be decided by
    // the write, and the write's answer has to be checked.
    const {claim} = await signProfile(BASE_PROFILE);
    const {store} = fakeStore([row()]);
    const loser: NonceStore = {...store, burn: async () => false};
    const result = await authorizeAction(loser, claim, expected, now);
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.stage, "burn");
  });

  it("spends no crypto on a nonce that was never going to work", async () => {
    // Signature recovery is the expensive step and it is last for that reason.
    const {claim} = await signProfile(BASE_PROFILE);
    const {store, calls} = fakeStore([]);
    const result = await authorizeAction(store, claim, expected, now);
    assert.equal(result.ok === false && result.stage, "nonce");
    assert.equal(calls.burn, 0);
    assert.equal(calls.read, 1);
  });

  it("refuses a valid signature over values the server is not writing", async () => {
    // The end to end version of the point of this module: the nonce is good,
    // the signature is real, the wallet is right, and the payload is not the
    // one that was agreed to.
    const {claim} = await signProfile(BASE_PROFILE);
    const {store, byNonce} = fakeStore([row()]);
    const result = await authorizeAction(
      store,
      claim,
      {...expected, subject: subjectFor["profile"]({...BASE_PROFILE, avatarUrl: "https://evil/x.png"})},
      now,
    );
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.stage, "signature");
    assert.equal(byNonce.get(NONCE)?.used, false, "a refused action still spent the nonce");
  });
});
