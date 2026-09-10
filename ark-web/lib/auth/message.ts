/// THE EXACT STRING A WALLET IS ASKED TO SIGN, built in ONE place because two
/// places is the whole bug class.
///
/// Isomorphic on purpose: no server-only imports, viem is already a client
/// dependency. The browser builds this string to hand to `personal_sign`; the
/// route rebuilds it from the values it is about to write and checks the
/// signature recovers to the claimed wallet. Those two strings must be
/// byte-identical or nothing verifies, and "nothing verifies" arrives at the
/// user as "signature does not match", which reads as "you signed with the
/// wrong wallet" when in fact the two halves of one app disagreed about a
/// space.
///
/// 🔴 THREE WAYS THE REFERENCE IMPLEMENTATION (web/lib/feedback/message.ts on
/// potato.fm) CAN BE MADE TO LIE, ALL OF THEM SILENT. This file exists to close
/// them, and each one is closed by a named function below rather than by a
/// comment asking the caller to be careful.
///
///   1. THE FIELD-SPLIT COLLISION. The reference hashes a profile as
///      `[address, username, bio, avatarUrl].join("\n")`. A bio may contain a
///      newline, so the encoding is AMBIGUOUS: username "a" with bio "b\nc"
///      hashes identically to username "a\nb" with bio "c". Those are two
///      different profiles and one signature covers both. A user who signs a
///      harmless bio can have their signature replayed to store a display name
///      they never chose. `hashFields` length-prefixes every value, so a
///      delimiter inside a value cannot be read as a delimiter between values.
///
///   2. THE SAME COLLISION IN THE MESSAGE ITSELF. `Nonce: a` + `Issued At:
///      X\nIssued At: Y` renders exactly the same bytes as `Nonce:
///      a\nIssued At: X` + `Issued At: Y`. `buildMessage` therefore REFUSES a
///      field carrying a newline rather than producing a string whose fields
///      cannot be recovered from it.
///
///   3. THE ADDRESS-CASING TRAP. The reference signs whatever case the client
///      sent and compares the recovery against a lowercased copy. That works
///      only while the client and the server pass the same string through. The
///      moment one side normalises - a lowercase column, a checksum on a form -
///      the rebuilt message differs by a few capital letters, recovery returns
///      a completely unrelated address, and the error blames the user's wallet.
///      `buildMessage` canonicalises to EIP-55 itself, so both ends produce the
///      same bytes no matter which case they were handed.
///
/// EOA ONLY. See lib/auth/verify.ts - the signature this string is fed to can
/// only be checked for a plain key-pair wallet. That limit is stated there
/// because that is where it bites.
import {getAddress, keccak256, toHex, type Hex} from "viem";

/// The `Domain:` line, and the ONLY value a server may put on it.
///
/// It is passed into `buildMessage` rather than read from inside it because the
/// browser and the route are two callers of one function and the value has to
/// travel; it is NOT a field for a request body to supply. A route that echoes
/// a client-sent domain has built a signature that proves control of a wallet
/// on some other site's dialog, which is the exact confusion the line exists to
/// prevent. `verifySignedAction` in lib/auth/verify.ts is shaped so that the
/// claim CANNOT carry a domain.
export const AUTH_DOMAIN = "arguspad.io";

/// The first line of the wallet dialog, and the only sentence in this file a
/// user reads before deciding.
///
/// "account action" rather than the reference's "governance action": nothing
/// here votes on anything. The actions edit a profile, attach a second wallet,
/// detach one, change what is shown publicly, and open a session. A dialog that
/// says governance in front of a profile edit teaches the reader that the words
/// in these dialogs are decorative, and the words in these dialogs are the only
/// defence a user has.
export const AUTH_PRODUCT = "Argus - account action";

/// Every action a signature can authorise. The list is the source of the type,
/// so adding one here fails the build until `subjectFor` below gains a matching
/// entry - an action with no subject builder is an action whose signature
/// covers nothing but its own name.
export const AUTH_ACTIONS = [
  "profile",
  "link-wallet",
  "unlink-wallet",
  "visibility",
  "session",
] as const;

export type AuthAction = (typeof AUTH_ACTIONS)[number];

/// A profile edit, as the row will be written.
///
/// EVERY PERSISTED FIELD IS HERE. A field the store writes but this type omits
/// is a field the signature does not cover, which means it can be swapped
/// between the signing and the writing and the signature will still check out.
/// If the profile table grows a column, it grows a field here on the same day.
export type ProfileValues = {
  /// The profile's owner. Included in the hash as well as on the `Address:`
  /// line, so a subject built for one account is not the subject of another.
  ///
  /// 🔴 THAT IS NOT THE SAME AS BINDING IT TO THE SIGNER, and nothing in this
  /// module does that. By the time a subject reaches `verifySignedAction` it is
  /// 32 opaque bytes, and there is no way back out of a hash to ask who it was
  /// about. A signer holding their own good nonce and their own good key can
  /// sign a subject built over SOMEBODY ELSE'S address, and every check here
  /// will pass - because every check here did pass; they really did sign it.
  /// The route is what compares the account it is about to write against the
  /// address `authorizeAction` hands back. See that function.
  address: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
};

/// Attaching or detaching a second address.
///
/// WHO HAS TO SIGN IS NOT THE SAME FOR THE TWO, and the difference is the
/// entire point of the pair:
///
///   - `link-wallet` must be signed by `wallet`. The claim being made is "I
///     control this second address", and only that address's own key can make
///     it. A link signed by `account` would let anyone attach a stranger's
///     wallet - and every holding, balance and history it carries - to their own
///     profile.
///   - `unlink-wallet` must be signed by `account`. Detaching is the owner
///     tidying their own profile, and requiring the second key would strand a
///     profile permanently attached to a wallet whose key was lost, which is
///     the most common reason anyone unlinks at all.
///
/// Neither rule can be enforced here: this module hashes values and does not
/// know who is holding the pen. The route enforces it by choosing which address
/// it passes as `expected` to `verifySignedAction`, and it is written down here
/// because there is nowhere else it fits.
export type WalletLinkValues = {
  /// The profile the wallet is being attached to or detached from.
  account: string;
  /// The second address.
  wallet: string;
};

/// A change to what a profile shows publicly.
///
/// `target` IS NOT AN ENUM HERE, and that is a statement about what this module
/// knows rather than laziness. The names of the things that can be hidden are
/// the storage track's to define - they are column names or row keys in a table
/// this file has never seen. What matters for a signature is that whatever
/// string is WRITTEN is the string that is HASHED. If the store persists
/// "holdings" and the client signs "holdings ", those are two different
/// subjects and the verify fails loudly, which is the correct outcome and far
/// better than a shared enum here drifting out of step with the column it names.
export type VisibilityValues = {
  address: string;
  /// What is being shown or hidden, spelled exactly as the store records it.
  target: string;
  visible: boolean;
};

/// Opening a session: one signature that stands in for the next week of them.
///
/// ONE FIELD, AND THE ONE FIELD IS NOT AN OVERSIGHT. The other actions bind the
/// values they are about to persist, because the danger there is a route writing
/// something other than what was agreed to. A session persists nothing. What is
/// being agreed to is "I am this wallet, here, now", and the address is the
/// whole of that claim.
///
/// 🔴 THE DURATION IS NOT IN HERE, so the signature does not cover it. The
/// server picks the TTL, which means raising `SESSION_TTL_MS` in lib/auth/
/// session.ts retroactively widens what every signature already taken over this
/// subject authorised. That is not a hole, because the server mints the cookie
/// either way and could have minted a longer one regardless, but it is the sort
/// of thing that gets discovered during an incident rather than read here.
///
/// DEFERRED ON PURPOSE, AND HERE IS THE DESIGN SO THE NEXT READER STARTS FROM A
/// DECISION RATHER THAN A QUESTION. What closing it buys is CONSENT AND
/// VISIBILITY and not a boundary: the user would see the duration before signing,
/// and a TTL increase would need fresh signatures instead of applying silently to
/// sessions already open. It does not constrain a compromised server, for the
/// reason the paragraph above gives. Priced at about an hour and judged not to
/// clear the bar while contracts that custody real money are mid deploy prep.
///
/// THE TRIGGER TO DO IT: anybody proposing to raise `SESSION_TTL_MS`. That is
/// the moment the reason is in front of you.
///
/// THE SHAPE, when it is picked up:
///
///   1. Add `expiresAt` here and fold it into the `session` subject in
///      `subjectFor` below, via `hashFields` like every other bound value.
///   2. Have the session route clamp the minted cookie's `exp` TO THE SIGNED
///      VALUE rather than computing it from `SESSION_TTL_MS` a second time. Two
///      expiries derived independently can disagree, and the signature would
///      then fail to cover the one that actually governs the cookie.
///   3. Have `GET /api/profile/nonce` return the exact `expiresAt` the server
///      intends to honour, and have the client sign THAT. It removes client
///      clock skew instead of clamping around it.
///
/// 🔴 IT CANNOT LAND ALONE, AND HALF OF IT IS AN OUTAGE. lib/profile/useSession.ts
/// lines 77 to 84 build the client half of this message. A subject the client
/// does not sign means the two ends stop agreeing, so shipping the server half
/// by itself does not degrade anything, it breaks EVERY session sign-in for
/// EVERYBODY. The two files have different owners and must land together. That
/// risk, and not the signature count, is why this was deferred.
///
/// 🔴 THE OTHER TRAP. `buildMessage` is SHARED, so adding an `Expires At:` LINE
/// to it changes the bytes for `profile` and `visibility` too, and every
/// signature in flight over those stops verifying. Binding the value in the
/// session SUBJECT only, as step 1 does, avoids that entirely. Prefer the
/// subject.
///
/// AND NOT EIP-4361, WHICH WAS CONSIDERED AND COSTED. SIWE carries a structured
/// `Expiration Time` and renders as a recognised sign-in card on MetaMask and
/// Rainbow, but it needs the domain to be origin-derived and allowlisted, which
/// inverts the rule written at `AUTH_DOMAIN` above. It also buys nothing on
/// Rabby, where an unresolved bug (RabbyHub/Rabby #2109, #2969) shows "Unknown
/// Signature Type" for compliant SIWE too. Rabby fails to CLASSIFY a signature,
/// not to DISPLAY one: it prints this message verbatim, line by line. So a value
/// in our own format reaches that user as text, where SIWE's structured field
/// would reach a parser that does not run.
///
/// Costs no live session either way. A cookie is an HMAC over `{address, exp}`
/// and carries no memory of the message that opened it, so changing this subject
/// signs nobody out; the blast radius is sign-ins caught inside the ten minute
/// nonce window, which retry once.
export type SessionValues = {
  address: string;
};

/// Which values each action commits to. Adding an action to `AUTH_ACTIONS`
/// without adding it here is a compile error at `subjectFor`.
type SubjectValues = {
  "profile": ProfileValues;
  "link-wallet": WalletLinkValues;
  "unlink-wallet": WalletLinkValues;
  "visibility": VisibilityValues;
  "session": SessionValues;
};

const utf8 = new TextEncoder();

/// One field, encoded so its contents cannot be mistaken for its structure.
///
/// `name:byteLength:value`. The byte count is what makes the encoding
/// injective: a reader takes the name up to the first colon, the length up to
/// the second, and then exactly that many bytes - so a newline, a colon or the
/// whole rest of the encoding sitting INSIDE a value is just bytes, and cannot
/// shift where the next field begins. The length is in UTF-8 bytes rather than
/// JavaScript characters because that is what `toHex` will hash; an emoji in a
/// display name is one character and four bytes, and counting the wrong one
/// would reintroduce the ambiguity in the one case nobody tests.
///
/// Field NAMES are literals in this file and contain no colon. Values are user
/// input and may contain anything at all.
function encodeField(name: string, value: string): string {
  return `${name}:${utf8.encode(value).length}:${value}`;
}

/// keccak256 over the exact values that will be persisted, bound to the action
/// that persists them.
///
/// THIS IS WHAT MAKES A SIGNATURE COVER THE PAYLOAD RATHER THAN BEING THEATRE.
/// Without it a signature says only "this wallet pressed a button"; with it a
/// signature says "this wallet agreed to THESE bytes", and the route can prove
/// the bytes it is about to write are the bytes that were agreed to - by
/// recomputing this hash from them and rebuilding the message around it.
///
/// The action is mixed in because two actions share a values type:
/// `link-wallet` and `unlink-wallet` are both `{account, wallet}` and would
/// otherwise produce the identical subject. The `Action:` line already
/// separates the two messages, so nothing is broken today - but a subject that
/// does not name its own action is one comparison away from a link signature
/// being accepted as an unlink, and that comparison is cheap to write by
/// accident.
export function hashFields(
  action: AuthAction,
  fields: readonly (readonly [name: string, value: string])[],
): Hex {
  const encoded = [encodeField("action", action), ...fields.map(([n, v]) => encodeField(n, v))];
  return keccak256(toHex(`argus/auth/1\n${encoded.join("\n")}`));
}

/// A boolean as a hashed value. Written out rather than templated inline so
/// that "true" is one decision in one place: `String(false)` and `"0"` and `""`
/// are all defensible and only one of them can ever be right, because the
/// client and the server both have to pick the same one forever.
const flag = (b: boolean) => (b ? "true" : "false");

/// Addresses are lowercased inside a subject rather than checksummed.
///
/// Deliberately NOT the same normalisation as the `Address:` line, which is
/// EIP-55 because a human reads it. Nobody reads a hash, and a subject that
/// changed when a caller passed a checksummed address instead of a lowercase
/// one would be a verify failure with no visible cause. Both ends of the
/// comparison in lib/auth/verify.ts lowercase too.
const addr = (a: string) => a.toLowerCase();

/**
 * The subject builder for each action.
 *
 * A record rather than four loose functions so that TypeScript, not a reviewer,
 * is what notices an action with no way to bind its payload. The mapped type
 * requires one entry per member of `AUTH_ACTIONS`.
 *
 * The route MUST call these with the values it is about to write, AFTER
 * validation and trimming, and never with the values as they arrived. Hashing
 * the raw request and then writing a trimmed copy signs one thing and stores
 * another, which is the same defect as not hashing at all, wearing a hash.
 */
export const subjectFor: {[K in AuthAction]: (values: SubjectValues[K]) => Hex} = {
  "profile": (v) =>
    hashFields("profile", [
      ["address", addr(v.address)],
      ["displayName", v.displayName],
      ["bio", v.bio],
      ["avatarUrl", v.avatarUrl],
    ]),
  "link-wallet": (v) =>
    hashFields("link-wallet", [
      ["account", addr(v.account)],
      ["wallet", addr(v.wallet)],
    ]),
  "unlink-wallet": (v) =>
    hashFields("unlink-wallet", [
      ["account", addr(v.account)],
      ["wallet", addr(v.wallet)],
    ]),
  "visibility": (v) =>
    hashFields("visibility", [
      ["address", addr(v.address)],
      ["target", v.target],
      ["visible", flag(v.visible)],
    ]),
  "session": (v) => hashFields("session", [["address", addr(v.address)]]),
};

/// Everything the signed string is built from.
///
/// `subject` is a `Hex` and not a free string because every action here binds a
/// payload. The reference allowed a bare label - a post id, an admin verb - and
/// that is how an action ends up with a signature that proves nothing about
/// what it changed.
export type SignedAction = {
  /// `AUTH_DOMAIN`. Never a value off a request body; see the constant.
  domain: string;
  /// The signer. Any case; the message carries the EIP-55 form.
  address: string;
  action: AuthAction;
  /// `subjectFor[action](...)` over the values that will be persisted.
  subject: Hex;
  nonce: string;
  /// ISO 8601, as the client's clock read it. A CLAIM, not evidence: freshness
  /// is decided against the store's own `created_at` in lib/auth/verify.ts.
  issuedAt: string;
};

/// Fields that may not carry a newline, and what each one would forge.
///
/// A value containing "\n" can close its own line and open another, so
/// `Nonce: a` + `Issued At: X\nIssued At: Y` and `Nonce: a\nIssued At: X` +
/// `Issued At: Y` are the SAME STRING and one signature covers both readings.
/// Refusing is right rather than escaping: none of these fields has any reason
/// to contain a line break, so a break in one is a bug or an attack, and both
/// deserve to stop here rather than to be quietly rewritten.
const SINGLE_LINE: readonly (keyof SignedAction)[] = [
  "domain",
  "action",
  "subject",
  "nonce",
  "issuedAt",
];

/**
 * Build the exact string the wallet signs.
 *
 * THROWS on an input that cannot be encoded unambiguously: an address that is
 * not an address, or a field carrying a newline. Both are programmer errors on
 * the client side, and on the server side both arrive from a request body -
 * which is why `verifySignedAction` calls this inside a try and reports a
 * malformed claim rather than letting a route 500 on a hand-crafted payload.
 *
 * The format is FROZEN. Every signature currently in a user's wallet dialog was
 * taken over these bytes, so a change here invalidates all of them mid-flight;
 * lib/auth/message.test.ts pins the whole string for that reason.
 */
export function buildMessage(p: SignedAction): string {
  for (const key of SINGLE_LINE) {
    if (/[\r\n]/.test(p[key])) {
      throw new Error(`buildMessage: ${key} contains a line break, which would forge a field`);
    }
  }

  // Throws `InvalidAddressError` on anything that is not 0x + 40 hex. Casing is
  // normalised rather than validated: viem checksums without requiring the
  // input to have been checksummed, which is what lets a lowercase column and a
  // checksummed form produce the same message.
  const address = getAddress(p.address);

  return [
    AUTH_PRODUCT,
    `Domain: ${p.domain}`,
    `Address: ${address}`,
    `Action: ${p.action}`,
    `Subject: ${p.subject}`,
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt}`,
    "",
    "Signing is free and gasless. It only proves you control this wallet.",
  ].join("\n");
}
