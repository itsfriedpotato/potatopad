/// CHECKING A SIGNATURE, AND EVERY WAY THAT CAN FAIL, KEPT DISTINCT.
///
/// 🔴 EOA ONLY. READ THIS BEFORE SHOWING ANY ERROR FROM THIS FILE TO A USER.
///
/// `recoverMessageAddress` does one thing: it takes 65 bytes of ECDSA and works
/// out which PUBLIC KEY produced them. A smart-contract wallet - Safe, Coinbase
/// Smart Wallet, any ERC-4337 account, any passkey wallet - has no key of its
/// own. It answers `isValidSignature` (ERC-1271) from code, and the bytes it
/// hands back are not an ECDSA triple. There is no arithmetic that turns them
/// into an address; the only way to check one is to CALL THE CONTRACT, and this
/// module has no chain by design.
///
/// So a user on a smart account cannot sign in here, and the reference
/// implementation this was ported from (web/lib/feedback/auth.ts on potato.fm)
/// has the same limit and never says so. What that user actually sees there is
/// "bad signature", because viem throws `Error("invalid signature length")`
/// from inside `recoverPublicKey` and the catch flattens it. They will try
/// again, try another wallet, and conclude the site is broken - and they will
/// be right, but not about the thing they are looking at.
///
/// This file therefore separates "that is not the shape an EOA signature comes
/// in" from "that did not recover to you", so a route can say the true thing.
/// It is a HINT and never a determination: some contract wallets do return 65
/// bytes, and without a chain read nothing here can tell you what kind of wallet
/// an address is. The fix, when it is wanted, is viem's `verifyMessage` on a
/// public client (or `verifyHash`, which handles ERC-6492 for accounts not yet
/// deployed) - a chain call, in a module that is allowed one.
///
/// 🔴 WHOEVER MAKES THAT CALL IS ADDING THIS PATH'S FIRST SELECTOR, and should
/// read the sentence above as a warning as much as an instruction. ERC-1271
/// means invoking `isValidSignature` on a wallet contract, so a path that today
/// depends on nothing but arithmetic would acquire a dependency on somebody
/// else's deployed code and on the shape that code has THIS WEEK. Two defects of
/// exactly that kind were found in this repo on one day: a keeper asserting
/// `claim()` pays `msg.sender`, and a fee card hardcoding a selector that a
/// pending PR replaces rather than adds beside. Both read as correct, because
/// the comment beside each recorded a real measurement with no expiry written on
/// it. So when it comes: simulate before writing, take the selector from an ABI
/// rather than pinning it, and give the note you leave behind a CONDITION that
/// makes it false when the world moves, not just a date.
///
/// WHAT IS PURE HERE AND WHAT IS NOT. Everything in this file is storage-free:
/// the nonce STORE is the persistence track's, and it arrives as an interface.
/// The decisions about a nonce - is it this address's, is it spent, is it still
/// fresh - are made here as pure functions over a record that was already read,
/// because those are the rules and rules belong somewhere they can be tested
/// without a database.
import {recoverMessageAddress} from "viem";

import {buildMessage, type AuthAction, type SignedAction} from "./message";

/// How long a nonce stays signable. Ten minutes: long enough for a hardware
/// wallet, a misplaced phone and a second attempt, short enough that a
/// signature captured off a screen share is worthless by the time it is used.
export const NONCE_TTL_MS = 10 * 60 * 1000;

/// The 32-byte magic that ends an ERC-6492 wrapped signature, used only to
/// explain a failure. A counterfactual smart account - one whose address is
/// known but whose code is not deployed yet - signs in this envelope.
const ERC6492_SUFFIX = "6492".repeat(16);

/// A nonce as it was stored. The store's row, not this module's.
export type NonceRecord = {
  nonce: string;
  /// The address that asked for it, LOWERCASE. A nonce is issued to one wallet
  /// and is not a bearer token: without this field a nonce scraped from one
  /// user's request could be spent by another.
  address: string;
  /// Whether it has already been spent. Single use is not optional - see
  /// `NonceStore.burn`.
  used: boolean;
  /// When the store wrote it, in milliseconds on the SERVER's clock. The store
  /// almost certainly keeps an ISO timestamp; converting it is the store's job,
  /// and a timestamp that will not parse must reach this module as a failure
  /// rather than as `0`, which would read as "issued in 1970" and expire.
  createdAtMs: number;
};

/**
 * What the persistence track implements. This module never touches it.
 *
 * 🔴 `burn` RETURNS WHETHER IT WON, and that is the one thing in this interface
 * that cannot be simplified away. The reference implementation reads the row,
 * checks `used`, verifies the signature and then writes `used = true`
 * unconditionally. Two requests carrying the same nonce that arrive together
 * both read `used = false`, both verify, and both proceed: single use that
 * holds only when nobody is trying. The implementation must be a CONDITIONAL
 * update - `update ... set used = true where nonce = $1 and used = false`,
 * reporting rows affected - and the caller must fail when it reports zero.
 * `authorizeAction` below does exactly that.
 */
export interface NonceStore {
  /// Persist a freshly minted nonce against the address that asked for it.
  ///
  /// MUST THROW if the write did not land. This is the one rule here the
  /// reference already learned: `issueNonce` throws on the insert error, and
  /// its own comment records why - it used to return a nonce it had failed to
  /// store, and the user met that minutes later as "invalid nonce" on a
  /// signature that was perfectly good. It is written into the interface so the
  /// lesson survives the next implementation rather than the next reviewer.
  issue(nonce: string, address: string): Promise<void>;

  /// Read one nonce.
  ///
  /// `null` means THERE IS NO SUCH ROW. It must never mean the store could not
  /// be reached - a store that answers "no such nonce" while it is actually
  /// down turns an outage into a page telling every user their signature was
  /// rejected. An unreachable store throws.
  read(nonce: string): Promise<NonceRecord | null>;

  /// Spend it, and report whether THIS call is the one that spent it. `false`
  /// means somebody else got there first and this request must be refused.
  burn(nonce: string): Promise<boolean>;
}

/// Mint a nonce.
///
/// Not a secret and not a token: 122 bits of randomness whose only jobs are to
/// be unguessable and to be unique. What makes a signature single-use is the
/// store burning this, and what makes it short-lived is `NONCE_TTL_MS` - the
/// string itself carries no expiry and no identity.
///
/// Dashes are stripped so the nonce is a plain hex word on the `Nonce:` line of
/// a dialog a user reads.
export function newNonce(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

/// How old a timestamp is, with "we could not read it" kept apart from "it has
/// expired".
///
/// FOUR OUTCOMES AND NOT TWO. A boolean cannot distinguish a nonce issued
/// eleven minutes ago from a `created_at` the store handed over as `NaN`, and
/// the two want opposite responses: the first is a user who took too long and
/// should be asked to sign again, the second is a broken store and should page
/// somebody. `not-yet-valid` carries how far ahead it is rather than being
/// judged here, because how much clock skew is tolerable is a policy this
/// module has no basis to invent.
export type Freshness =
  | {kind: "fresh"; ageMs: number}
  | {kind: "expired"; ageMs: number}
  | {kind: "not-yet-valid"; aheadMs: number}
  | {kind: "unreadable"; detail: string};

/**
 * Age a timestamp against a TTL.
 *
 * Accepts either milliseconds or an ISO string, because the two timestamps a
 * caller has are of different kinds and BOTH get asked this question: the
 * store's `created_at`, which is the server's own clock and is the only
 * authority, and the signed `issuedAt`, which is the client's clock and is a
 * claim. Checking the claim alone is worthless - it is a string the caller
 * chose, and a caller who wants a nonce to live forever simply writes a
 * different one.
 *
 * The boundary is inclusive: at exactly `ttlMs` old the timestamp is still
 * fresh, and one millisecond later it is not.
 */
export function freshness(
  issuedAtOrCreatedAt: string | number,
  nowMs: number,
  ttlMs: number,
): Freshness {
  const at =
    typeof issuedAtOrCreatedAt === "number"
      ? issuedAtOrCreatedAt
      : new Date(issuedAtOrCreatedAt).getTime();

  if (!Number.isFinite(at)) {
    return {
      kind: "unreadable",
      detail: `not a timestamp: ${JSON.stringify(issuedAtOrCreatedAt)}`,
    };
  }
  if (!Number.isFinite(nowMs)) {
    return {kind: "unreadable", detail: `not a clock reading: ${JSON.stringify(nowMs)}`};
  }

  const ageMs = nowMs - at;
  if (ageMs < 0) return {kind: "not-yet-valid", aheadMs: -ageMs};
  return ageMs <= ttlMs ? {kind: "fresh", ageMs} : {kind: "expired", ageMs};
}

/// The yes/no, for the one caller that only needs to gate on it.
///
/// Anything that REPORTS to a user must call `freshness` instead: this collapses
/// three different failures into `false`, and telling somebody their signature
/// expired when the store's timestamp was unreadable sends them round a loop
/// that cannot end.
export function isFresh(
  issuedAtOrCreatedAt: string | number,
  nowMs: number,
  ttlMs: number,
): boolean {
  return freshness(issuedAtOrCreatedAt, nowMs, ttlMs).kind === "fresh";
}

/// Why a signature was not accepted. Five reasons, none of which may be folded
/// into another, because each one sends the user somewhere different.
export type SignatureFailure =
  /// The claim could not even be turned into a message: an address that is not
  /// an address, a field carrying a newline. Nothing was checked.
  | "malformed-claim"
  /// The signature is not hex. A truncated paste, a wallet that returned an
  /// object, a field that arrived undefined.
  | "malformed-signature"
  /// Well-formed hex, but not the 65 bytes an ECDSA signature comes in. Very
  /// likely a smart-contract wallet - see the header. NOT a verdict on the
  /// user's wallet, and must never be phrased as one.
  | "not-eoa-signature"
  /// 65 bytes that secp256k1 refused: a recovery byte outside {0,1,27,28}, a
  /// point that is not on the curve. We could not read it, which is not the
  /// same as reading it and finding somebody else.
  | "unreadable"
  /// It recovered cleanly to a DIFFERENT address. Either another key signed, or
  /// the values being verified are not the values that were signed - and
  /// nothing here can tell those apart, because a tampered message recovers to
  /// an arbitrary address rather than to an error. Both mean refuse.
  | "no-match";

/// The result of checking one signature.
///
/// `recovered` is `null` when NOTHING was recovered and an address when
/// something was, and the two must not be confused in a log: "recovered
/// 0xabc... but expected 0xdef..." is a user with two wallets, while "recovered
/// nothing" is a signature that never made it out of the wallet intact.
export type SignatureCheck =
  | {ok: true; address: string}
  | {ok: false; reason: SignatureFailure; recovered: string | null; detail: string};

const isHexString = (s: string) => /^0x[0-9a-fA-F]*$/.test(s);

/// 0x + 40 hex, lowercased. `null` for anything else, so a caller cannot
/// accidentally compare against a string that is not an address at all.
function normalizeAddress(a: string): string | null {
  return /^0x[0-9a-fA-F]{40}$/.test(a) ? a.toLowerCase() : null;
}

/**
 * Does this signature over this exact message come from this exact address?
 *
 * NEVER THROWS. Every input to it is attacker-controlled on the server side,
 * and a route that 500s on a hand-crafted body is a route with a denial of
 * service in it.
 *
 * The comparison is case-insensitive because `recoverMessageAddress` returns
 * EIP-55 and callers hold lowercase; it is case-insensitive AND NOTHING ELSE -
 * both sides go through `normalizeAddress`, which folds case and rejects
 * anything that is not an address, rather than through a loose `includes` or a
 * prefix test that would accept a near miss.
 */
export async function verifySignature(p: {
  message: string;
  signature: string;
  /// The address the caller believes signed. Any case.
  expected: string;
}): Promise<SignatureCheck> {
  const expected = normalizeAddress(p.expected);
  if (expected === null) {
    return {
      ok: false,
      reason: "malformed-claim",
      recovered: null,
      detail: `expected address is not an address: ${JSON.stringify(p.expected)}`,
    };
  }

  if (typeof p.signature !== "string" || !isHexString(p.signature)) {
    return {
      ok: false,
      reason: "malformed-signature",
      recovered: null,
      detail: "signature is not a hex string",
    };
  }

  // Empty or half a byte long. Kept apart from the length check below because
  // those are not signatures of any kind, and answering them with a paragraph
  // about smart-contract wallets would send somebody with a truncated paste off
  // to debug the wrong thing entirely.
  const digits = p.signature.length - 2;
  if (digits === 0 || digits % 2 !== 0) {
    return {
      ok: false,
      reason: "malformed-signature",
      recovered: null,
      detail: digits === 0 ? "signature is empty" : "signature has an odd number of hex digits",
    };
  }

  // 65 bytes: r, s and the recovery byte. Checked here rather than left to
  // viem, which throws a bare Error("invalid signature length") that the catch
  // below would flatten into the same message as every other failure - the
  // opaque failure this file exists to stop a smart-account user from meeting.
  const bytes = digits / 2;
  if (bytes !== 65) {
    const wrapped = p.signature.toLowerCase().endsWith(ERC6492_SUFFIX);
    return {
      ok: false,
      reason: "not-eoa-signature",
      recovered: null,
      detail:
        `signature is ${bytes} bytes, not the 65 an EOA produces` +
        (wrapped ? " and carries the ERC-6492 wrapper of an undeployed smart account" : "") +
        ". This may be a smart-contract wallet (ERC-1271), which cannot be verified " +
        "without a chain read, and this module has no chain.",
    };
  }

  let recovered: string;
  try {
    recovered = await recoverMessageAddress({
      message: p.message,
      signature: p.signature as `0x${string}`,
    });
  } catch (e) {
    return {
      ok: false,
      reason: "unreadable",
      recovered: null,
      detail: `signature could not be recovered: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  const got = normalizeAddress(recovered);
  if (got === null) {
    return {
      ok: false,
      reason: "unreadable",
      recovered: null,
      detail: `recovery returned something that is not an address: ${JSON.stringify(recovered)}`,
    };
  }
  if (got !== expected) {
    return {
      ok: false,
      reason: "no-match",
      recovered: got,
      detail:
        "the signature is valid but belongs to another address, or the values being " +
        "verified are not the values that were signed",
    };
  }
  return {ok: true, address: got};
}

/// What the client sends. NOTE WHAT IS ABSENT.
///
/// There is no `domain` and no `subject` here, and their absence is the
/// strongest thing in this module. `verifyAction` in the reference takes the
/// action AND the subject as plain parameters and rebuilds the message from
/// them, so the server signs off on whatever the caller says the payload was;
/// the comment above `profileHash` there asks the caller to please recompute
/// it, and an ask is not an enforcement. Here the only way to get a message is
/// to supply them SEPARATELY as `ExpectedAction`, so a route physically cannot
/// verify against the client's account of what it was doing.
///
/// The domain is the one the reference got right by accident of shape: it is a
/// module constant there, never a parameter. It is a parameter here because
/// this file is isomorphic and the browser is the other caller, so the absence
/// of a `domain` field on this type is what does the same job.
export type SignedClaim = {
  /// Who the client says signed. Checked, not trusted: it is only ever compared
  /// against the recovery.
  address: string;
  nonce: string;
  issuedAt: string;
  signature: string;
};

/// What the SERVER says the action was. Every field comes from the route's own
/// constants and from the values it is about to write - never from the body.
export type ExpectedAction = {
  /// `AUTH_DOMAIN`. A literal, at the call site.
  domain: string;
  /// The route's own action. The route for editing a profile passes "profile"
  /// and nothing else, so a tampered action is not a thing that can be sent.
  action: AuthAction;
  /// `subjectFor[action](values)` over THE VALUES ABOUT TO BE PERSISTED, after
  /// trimming and validation. If they differ from what was signed by one byte
  /// the rebuilt message differs, the recovery lands elsewhere, and this
  /// returns `no-match`.
  subject: SignedAction["subject"];
};

/**
 * Rebuild the message from what the server knows and check the claim against it.
 *
 * This is the whole verification of a signature, minus the nonce - which needs
 * a store and lives in `authorizeAction`.
 */
export async function verifySignedAction(
  claim: SignedClaim,
  expected: ExpectedAction,
): Promise<SignatureCheck> {
  let message: string;
  try {
    message = buildMessage({
      domain: expected.domain,
      address: claim.address,
      action: expected.action,
      subject: expected.subject,
      nonce: claim.nonce,
      issuedAt: claim.issuedAt,
    });
  } catch (e) {
    // A body with a newline in the nonce or junk in the address gets here.
    // Reported, not thrown: this is a 400, not a crash.
    return {
      ok: false,
      reason: "malformed-claim",
      recovered: null,
      detail: e instanceof Error ? e.message : String(e),
    };
  }

  return verifySignature({message, signature: claim.signature, expected: claim.address});
}

/// Why a nonce was refused. `not-found` and `already-used` are deliberately
/// separate even though both mean "sign again": the first is a nonce that was
/// never issued (or was issued by another deployment, or the store lost it) and
/// the second is a replay, and only one of those is an attack worth counting.
export type NonceFailure =
  | "not-found"
  | "already-used"
  | "wrong-address"
  | "expired"
  | "not-yet-valid"
  | "unreadable-timestamp";

export type NonceCheck = {ok: true} | {ok: false; reason: NonceFailure; detail: string};

/**
 * Is this nonce spendable by this address right now?
 *
 * Pure, over a record the caller has already read, so every rule below can be
 * tested without a store. It does NOT burn anything - burning is a write, it
 * has to happen after the signature checks out, and it has to be conditional.
 * `authorizeAction` sequences the three.
 */
export function checkNonce(
  record: NonceRecord | null,
  claim: {address: string; nonce: string},
  nowMs: number,
  ttlMs: number = NONCE_TTL_MS,
): NonceCheck {
  if (record === null) return {ok: false, reason: "not-found", detail: "no such nonce"};
  if (record.used) return {ok: false, reason: "already-used", detail: "nonce already spent"};

  // A nonce belongs to the wallet that asked for it. Both sides normalised, so
  // a store that keeps checksummed addresses does not silently refuse everyone.
  const owner = normalizeAddress(record.address);
  const asked = normalizeAddress(claim.address);
  if (owner === null || asked === null || owner !== asked) {
    return {
      ok: false,
      reason: "wrong-address",
      detail: "this nonce was issued to a different address",
    };
  }
  if (record.nonce !== claim.nonce) {
    // The caller read the wrong row. Not reachable through `authorizeAction`,
    // which reads by the claimed nonce - stated rather than assumed, because a
    // mismatch here would mean the message was rebuilt around a nonce the store
    // never issued.
    return {ok: false, reason: "not-found", detail: "the record is for another nonce"};
  }

  const age = freshness(record.createdAtMs, nowMs, ttlMs);
  switch (age.kind) {
    case "fresh":
      return {ok: true};
    case "expired":
      return {ok: false, reason: "expired", detail: `issued ${Math.round(age.ageMs / 1000)}s ago`};
    case "not-yet-valid":
      return {
        ok: false,
        reason: "not-yet-valid",
        detail: `the store's timestamp is ${Math.round(age.aheadMs / 1000)}s in the future`,
      };
    case "unreadable":
      return {ok: false, reason: "unreadable-timestamp", detail: age.detail};
  }
}

/// The outcome of a complete authorisation.
///
/// Three shapes rather than two, because "the signature was fine but somebody
/// else spent the nonce first" is neither a bad signature nor a stale nonce and
/// must not be reported as either.
export type Authorization =
  | {ok: true; address: string}
  | {ok: false; stage: "nonce"; reason: NonceFailure; detail: string}
  | {ok: false; stage: "signature"; reason: SignatureFailure; recovered: string | null; detail: string}
  | {ok: false; stage: "burn"; detail: string};

/**
 * The whole check, in the only order that is safe, against a store the caller
 * provides.
 *
 * THE ORDER IS THE POINT and it is the part that gets rewritten by accident:
 *
 *   1. read the nonce and judge it, so a spent or stale one costs no crypto;
 *   2. verify the signature against the server's OWN domain, action and
 *      subject;
 *   3. only then burn, conditionally, and REFUSE IF THE BURN DID NOT WIN.
 *
 * Burning before step 2 would let anyone destroy another user's nonce with a
 * junk signature. Ignoring the burn's answer restores the race the whole
 * single-use rule exists to close.
 *
 * The caller writes its row AFTER this returns ok - and writes exactly the
 * values it hashed into `expected.subject`, or the signature covered something
 * else.
 *
 * 🔴 THE RETURNED ADDRESS IS THE ONLY ACCOUNT THE CALLER MAY WRITE FOR. What
 * this proves is "that address signed for that subject", and it cannot prove
 * one word more: a subject is 32 opaque bytes by the time it arrives, so
 * nothing below can ask who it was ABOUT. Somebody holding a nonce of their
 * own and a key of their own can sign a subject built over another user's row,
 * and this returns ok - correctly, because they did sign it. A route that
 * takes the account from the request body and does not compare it against this
 * address has a profile takeover in which every signature is genuine.
 */
export async function authorizeAction(
  store: NonceStore,
  claim: SignedClaim,
  expected: ExpectedAction,
  nowMs: number = Date.now(),
  ttlMs: number = NONCE_TTL_MS,
): Promise<Authorization> {
  const record = await store.read(claim.nonce);
  const nonce = checkNonce(record, claim, nowMs, ttlMs);
  if (!nonce.ok) return {ok: false, stage: "nonce", reason: nonce.reason, detail: nonce.detail};

  const signature = await verifySignedAction(claim, expected);
  if (!signature.ok) {
    return {
      ok: false,
      stage: "signature",
      reason: signature.reason,
      recovered: signature.recovered,
      detail: signature.detail,
    };
  }

  const burned = await store.burn(claim.nonce);
  if (!burned) {
    return {
      ok: false,
      stage: "burn",
      detail: "this nonce was spent by another request between the read and the burn",
    };
  }

  return {ok: true, address: signature.address};
}
