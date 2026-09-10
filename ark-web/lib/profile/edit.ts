/**
 * WHAT AN EDIT IS ALLOWED TO DO, DECIDED WITH NO STORE AND NO CHAIN.
 *
 * Same discipline as lib/profile/name.ts next door, and for the same reason: the
 * browser form and the POST route both import these functions, so a save the
 * form shows as fine is a save the route accepts. The two only stay in step
 * while the rules live in one file that neither of them can reach a runtime
 * from. Nothing here opens a socket, reads a file or touches `process.env`
 * except through a record the caller passes in.
 *
 * 🔴 THE FUNCTIONS THAT BUILD A SIGNING SUBJECT ARE THE POINT OF THIS FILE.
 * `profileSubjectValues` and `visibilitySubjectValues` are the only two places
 * that turn a form into the values `subjectFor` hashes. The browser calls them
 * to decide what to sign; the route calls them to decide what it is about to
 * write. One byte of disagreement between those two calls is a signature that
 * verifies against nothing, and the user reads that as "your wallet is wrong".
 * So there is one function per action and both ends call it. See
 * lib/auth/message.ts, which explains what the hash buys.
 *
 * WHAT IS NOT HERE. Username shape, length, the hyphen rule and the cooldown
 * arithmetic are all in ./name.ts and are imported rather than restated. This
 * file composes them against a row and answers "may this edit be written".
 */
import type {ProfileValues, VisibilityValues} from "../auth/message";
import {
  bioError,
  cooldownRemainingMs,
  firstFreeUsername,
  formatCooldown,
  isReservedForX,
  normalizeUsername,
  usernameError,
  USERNAME_MIN,
  USERNAME_NOUNS,
  type TakenUsernames,
} from "./name";

/// One profile, exactly as a row is stored.
///
/// Snake_case because these are column names and this type is what both drivers
/// in ./store.ts read and write. Renaming a field here without renaming the
/// column is a driver that silently writes nulls.
///
/// 🔴 WHICH FIELDS A SIGNATURE COVERS, because the answer is not "all of them"
/// and the difference is the whole security of the write path:
///
///   username, bio, avatar_url    the `profile` action. See {profileSubjectValues}
///   is_private                   the `visibility` action, separately signed
///   username_set_at, created_at,
///   updated_at                   THE SERVER'S OWN CLOCK. Never off a request
///                                body, so there is nothing for a signature to
///                                cover and nothing a caller can forge.
///   x_handle, x_verified,
///   x_followers                  NOT WRITABLE BY ANY PATH TODAY. There is no X
///                                app, so nothing sets them and they stay null
///                                and false. When X connect lands it brings its
///                                own verified write; until then a route that
///                                accepted a typed handle would be publishing a
///                                claim nobody checked.
export type ProfileRow = {
  /// Primary key, LOWERCASE. Every read and every comparison normalises, so a
  /// checksummed address and a lowercase one are one profile.
  address: string;
  /// The claimed name, or null when the wallet has never claimed one and the
  /// derived name from `deriveUsername` still stands.
  username: string | null;
  /// When the username last CHANGED, ISO 8601 with a zone. Read the trap in
  /// `cooldownRemainingMs`: a zone-less timestamp parses as local time and the
  /// cooldown then differs between two machines reading one row.
  username_set_at: string | null;
  bio: string | null;
  /// `ipfs://<cid>` or null. Never a gateway URL: see {avatarUrlError}.
  avatar_url: string | null;
  x_handle: string | null;
  x_verified: boolean;
  /// Null rather than 0. Nobody has connected X, so the follower count is not
  /// known, and 0 is a number we would be making up.
  x_followers: number | null;
  is_private: boolean;
  created_at: string;
  updated_at: string;
};

/// The three fields one `profile` signature covers, as they arrive from a form.
///
/// ALL THREE ARE REQUIRED, and that is a deliberate refusal to be helpful. If a
/// body could omit `bio`, the route would have to hash the bio it is about to
/// write, which is the STORED bio, which the browser did not have when it built
/// the message. The signature would then never match and the failure would read
/// as a wallet fault. So the client always sends all three and an empty string
/// means clear, not omit.
export type ProfileEdit = {
  username: string;
  bio: string;
  /// `ipfs://<cid>`, or "" to drop back to the assigned face.
  avatarUrl: string;
};

/// Which field a refusal is about, so the form can put the message under the
/// input the user has to fix rather than at the bottom of the panel.
export type EditRefusal = {field: "username" | "bio" | "avatar"; message: string};

/// A bare IPFS CID: base58 v0 or base32 v1. The same shape `app/api/description`
/// admits, because both are guarding the same class of input.
const CID = /^[A-Za-z0-9]{46,62}$/;

/**
 * Validate an avatar URI. Returns an error string, or null when valid.
 *
 * 🔴 `ipfs://<cid>` ONLY, AND AN EMPTY STRING. A gateway URL is refused even
 * though it would render: a gateway is an operator, and storing
 * `https://gateway.pinata.cloud/...` on a profile freezes one company into a
 * row that outlives the reason we picked them. `app/api/upload` hands back the
 * bare form for exactly this reason and this is the only value it produces, so
 * anything else arriving here came from somewhere other than our own upload.
 *
 * An arbitrary https URL is worse than merely wrong. It is an outbound request
 * from every visitor's browser to a host the profile's owner chose, which hands
 * that host every reader's IP address on a page the reader thought was ours.
 */
export function avatarUrlError(uri: string): string | null {
  const raw = (uri ?? "").trim();
  if (raw === "") return null; // cleared: the assigned face takes over
  if (!raw.startsWith("ipfs://")) return "Upload an image, or use the default.";
  const cid = raw.slice("ipfs://".length).replace(/^ipfs\//, "");
  if (!CID.test(cid)) return "That image reference is not a CID.";
  return null;
}

/// Canonical bio: trimmed, and nothing else.
///
/// Both ends call this before hashing, so trailing whitespace a user did not
/// mean to type cannot be the reason their signature does not verify. It is
/// deliberately NOT a strip of newlines: a bio may contain them, `hashFields`
/// length-prefixes every value, and a bio is not on a line of the signed
/// message. See the field-split collision in lib/auth/message.ts.
export function normalizeBio(bio: string): string {
  return (bio ?? "").trim();
}

/// Canonical avatar URI. Trim only; the shape is checked by {avatarUrlError}.
export function normalizeAvatarUrl(uri: string): string {
  return (uri ?? "").trim();
}

/**
 * The values a `profile` signature commits to, from a form.
 *
 * CALLED BY BOTH ENDS. The browser calls it to build the subject it signs; the
 * route calls it on the values it is about to write. Normalisation therefore
 * has to be idempotent, and it is: trimming a trimmed string and lowercasing a
 * lowercase one change nothing, so a client that sends already-normalised
 * values and a server that normalises again produce the same bytes.
 *
 * The address is lowercased inside `subjectFor` too, so its case here is free.
 */
export function profileSubjectValues(address: string, edit: ProfileEdit): ProfileValues {
  return {
    address,
    displayName: normalizeUsername(edit.username),
    bio: normalizeBio(edit.bio),
    avatarUrl: normalizeAvatarUrl(edit.avatarUrl),
  };
}

/// The column the visibility action names, spelled exactly as the row spells it.
///
/// `VisibilityValues.target` is documented as the store's own name for the thing
/// being hidden, so it is the column and not a friendlier synonym. A rename of
/// the column is a rename of this constant on the same day, and old signatures
/// stop verifying, which is correct: they committed to a field that no longer
/// exists.
export const VISIBILITY_TARGET = "is_private";

/**
 * The values a `visibility` signature commits to.
 *
 * 🔴 THE FLAG IS INVERTED AGAINST THE COLUMN AND THAT IS ON PURPOSE. The signed
 * field is `visible`, which reads as "shown publicly", and the stored column is
 * `is_private`, which reads as the opposite. Both spellings are right in their
 * own file and the inversion has to happen exactly once. It happens here,
 * called by both ends, so there is no second place for it to happen again and
 * cancel itself out.
 */
export function visibilitySubjectValues(address: string, isPrivate: boolean): VisibilityValues {
  return {address, target: VISIBILITY_TARGET, visible: !isPrivate};
}

/**
 * HOW MANY NUMBERED VARIANTS ARE CHECKED BEFORE A NAME IS SUGGESTED.
 *
 * `firstFreeUsername` takes a set or a predicate, and a predicate has to be
 * SYNCHRONOUS, which a store lookup is not. So the caller pre-fetches a handful
 * of candidates in one query and hands the taken ones over as a set. Ten,
 * because a derived name is drawn from 1,232 pairs and a tenth collision on one
 * pair is not a thing that happens on a pad this size.
 *
 * WHAT HAPPENS IF IT DOES. `firstFreeUsername` would answer with an eleventh
 * variant this list never asked about, the form would suggest a name somebody
 * holds, and the save would be refused with "That name is taken." That is a
 * visible failure the user can act on, which is why the depth is allowed to be
 * small rather than exhaustive.
 */
export const SUGGEST_DEPTH = 10;

/// The names to ask a store about before suggesting one.
///
/// 🔴 MIRRORS `firstFreeUsername`'s NUMBERING and has no way to enforce that it
/// still does, so ./edit.test.ts pins the two together: a change to the suffix
/// scheme over there fails a test over here rather than quietly narrowing the
/// suggestion to a name that is taken.
export function suggestionCandidates(base: string): string[] {
  const b = normalizeUsername(base);
  const out = [b];
  for (let n = 2; n <= SUGGEST_DEPTH; n++) out.push(`${b}${n}`);
  return out;
}

/* ------------------------------------------------------------------ *
 * The way out of the hyphen rule
 * ------------------------------------------------------------------ */

/// The longest handle X will issue. `[A-Za-z0-9_]{1,15}`.
///
/// 🔴 DUPLICATED FROM lib/profile/x.ts ON PURPOSE, AND THIS IS THE REASON.
/// `x.ts` imports `ProfileRow` from this file, so importing `xHandleError` back
/// would be a cycle. The bound is one integer that X has published for fifteen
/// years, and it is used here for ONE thing: deciding whether a typed name is
/// short enough that a real account could hold it. Getting it wrong makes a
/// sentence slightly less specific; it changes no rule and lets no name through.
const X_HANDLE_MAX = 15;

/// A way out of the hyphen rule, offered rather than described.
export type NameSuggestion = {
  /// A valid name built from what the person actually typed, free as far as
  /// `taken` knows. Never a name from somewhere else: the point is that they
  /// keep the word they came here to use.
  suggestion: string;
  /// The X handle the typed name is being held for, or null when X could not
  /// issue that handle at all and the reservation is the blanket rule rather
  /// than one account. Naming an account that cannot exist would be inventing
  /// a fact to make a sentence read better.
  reservedFor: string | null;
};

/**
 * "potato is taken by a rule" turned into "take potato-arc".
 *
 * 🔴 WHY THIS EXISTS. `usernameError` returns a correct sentence that is also a
 * dead end: it states the rule, gives `wishful-cynical` as an example, and
 * leaves the person to invent something. The example is not a name they asked
 * for and not a name they can have, so the only move left is to guess, and a
 * deliberate namespace policy reads as a chore. Observed, from the owner typing
 * `potato`: "is that normal? i have to setup hyphens?"
 *
 * NULL IS THE GATE, AND IT MEANS "THE HYPHEN RULE IS NOT WHAT BIT". A caller
 * renders this instead of `usernameError`'s line only when it is non-null, so
 * nothing here has to re-decide which message a name deserves. Null covers
 * every other case: a name that is already valid, one that is too short, one
 * carrying characters the class refuses, one so long that no suffix fits, and
 * one whose owner has PROVED the X handle and may now take it un-hyphenated.
 *
 * THE SUFFIX IS THE FIRST NOUN THAT FITS, in list order, with no hash. Shortest
 * first is not laziness: `USERNAME_NOUNS` runs 3 characters to 9, so the head of
 * the list is both the least noisy suffix and the one most likely to fit under
 * `USERNAME_MAX` behind a long stem. Everyone typing `potato` gets
 * `potato-arc`, which is stable, predictable, and still unique per stem.
 *
 * A DIFFERENT WORD BEATS A NUMBER. Every noun is tried before the numbering in
 * `firstFreeUsername` is allowed to produce `potato-arc2`, because `potato-ark`
 * is a name and `potato-arc2` is a queue ticket.
 *
 * Pure. `taken` is whatever the caller knows, and it is allowed to know
 * nothing: the browser has no store, so it passes the empty set and may offer a
 * name somebody else holds. The save then refuses with "That name is taken.",
 * which is the same honest degradation `SUGGEST_DEPTH` documents above.
 */
export function hyphenSuggestion(
  typed: string,
  taken: TakenUsernames = new Set<string>(),
  provedXHandle?: string | null,
): NameSuggestion | null {
  const stem = normalizeUsername(typed);

  // Already legal, so there is nothing to route around. This is also what makes
  // the proved-X bypass work without being restated here: `usernameError` says
  // null for a handle its owner has proved, and this returns null with it.
  if (usernameError(stem, provedXHandle) === null) return null;
  // It has a hyphen, so whatever is wrong with it is not the hyphen rule.
  if (!isReservedForX(stem)) return null;
  // The message they are being shown is the length one. Answering it with a
  // suffix would be answering a question they did not ask.
  if (stem.length < USERNAME_MIN) return null;

  const reservedFor = stem.length <= X_HANDLE_MAX ? stem : null;

  let numbered: string | null = null;
  for (const noun of USERNAME_NOUNS) {
    const candidate = `${stem}-${noun}`;
    // `firstFreeUsername` validates before it searches, so a candidate that is
    // too long or carries a character the class refuses comes back null and is
    // skipped. That is why nothing here re-implements the character rules: a
    // stem like `pot@to` poisons every candidate and this returns null.
    const free = firstFreeUsername(candidate, taken);
    if (free === null) continue;
    if (free === candidate) return {suggestion: candidate, reservedFor};
    numbered ??= free;
  }

  return numbered === null ? null : {suggestion: numbered, reservedFor};
}

/// The one line to show above the offer.
///
/// "Reserved" rather than "taken" or "not allowed", because it is reserved FOR
/// somebody rather than withheld from everybody: the person typing it can have
/// it by proving they hold the handle. Wording that implied otherwise would be
/// more absolute than the rule actually is.
export function hyphenHint(s: NameSuggestion): string {
  return s.reservedFor === null
    ? "Names without a hyphen are reserved for X handles."
    : `Reserved for @${s.reservedFor} on X. Connect X to claim it.`;
}

/// What an edit is judged against: the row as it stands, who else holds the
/// name, and the clock.
export type EditContext = {
  /// The profile being written, or null when this wallet has no row yet.
  current: ProfileRow | null;
  /// The address that already holds the requested username, LOWERCASE, or null
  /// when nobody does. Passing the editor's OWN address here is the normal case
  /// for a save that does not change the name, and it must not be refused.
  takenBy: string | null;
  nowMs: number;
};

/**
 * May this edit be written? Returns the refusal, or null when it may.
 *
 * ORDER IS THE MESSAGE. Shape before uniqueness before cooldown: telling
 * somebody their name is taken when they typed two characters answers a
 * question they did not ask, and telling them to wait seven hours for a name
 * that was never going to be accepted is worse.
 *
 * 🔴 THE COOLDOWN ONLY APPLIES TO A CHANGE. Saving a new bio under the same
 * username is not a rename and must not restart the clock or be refused by it,
 * or a wallet that claimed a name would be locked out of editing anything else
 * for a day.
 *
 * PURE. The caller does the two reads this needs (the row, and whoever holds
 * the name) and passes the answers in, so every rule below is testable with no
 * store.
 */
export function editError(address: string, edit: ProfileEdit, ctx: EditContext): EditRefusal | null {
  const wanted = normalizeUsername(edit.username);
  const me = (address ?? "").toLowerCase();

  // 🔴 READ OFF THE ROW THE SERVER JUST READ, AND GATED ON `x_verified`. This
  // is what lets somebody claim their own X handle as their Argus name, which
  // is the entire reason the handle is verified in the first place. Both halves
  // matter: `ctx.current` is the store's answer rather than the caller's, and
  // an unverified `x_handle` is a claim rather than a proof. Passing anything
  // off the request body here would hand the reserved namespace to anyone who
  // can type JSON.
  const proved = ctx.current?.x_verified ? ctx.current.x_handle : null;

  const shape = usernameError(wanted, proved);
  if (shape !== null) return {field: "username", message: shape};

  if (ctx.takenBy !== null && ctx.takenBy.toLowerCase() !== me) {
    return {field: "username", message: "That name is taken."};
  }

  const held = normalizeUsername(ctx.current?.username ?? "");
  if (held !== "" && wanted !== held) {
    const left = cooldownRemainingMs(ctx.current?.username_set_at, ctx.nowMs);
    if (left > 0) {
      return {field: "username", message: `Name changed recently. ${formatCooldown(left)} to go.`};
    }
  }

  const bio = bioError(normalizeBio(edit.bio));
  if (bio !== null) return {field: "bio", message: bio};

  const avatar = avatarUrlError(edit.avatarUrl);
  if (avatar !== null) return {field: "avatar", message: avatar};

  return null;
}

/**
 * The row to write, from the row that was there.
 *
 * `nowIso` is a parameter rather than a read, so the route stamps request time,
 * a test stamps whatever it likes, and this stays pure.
 *
 * EMPTY MEANS NULL for the three optional fields. A row carrying `""` and a row
 * carrying `null` render the same and compare differently, and two spellings of
 * "not set" is how a uniqueness check starts matching everybody who cleared
 * their name. There is one spelling.
 *
 * The X columns are CARRIED, never rewritten. They are not part of any
 * signature and no edit path sets them, so an edit that touched them would be
 * writing a value nobody signed for.
 */
export function applyEdit(
  address: string,
  edit: ProfileEdit,
  current: ProfileRow | null,
  nowIso: string,
): ProfileRow {
  const username = normalizeUsername(edit.username) || null;
  const held = normalizeUsername(current?.username ?? "") || null;

  return {
    address: (address ?? "").toLowerCase(),
    username,
    // Only a real change moves the stamp. See the cooldown note in editError.
    username_set_at: username === held ? (current?.username_set_at ?? null) : nowIso,
    bio: normalizeBio(edit.bio) || null,
    avatar_url: normalizeAvatarUrl(edit.avatarUrl) || null,
    x_handle: current?.x_handle ?? null,
    x_verified: current?.x_verified ?? false,
    x_followers: current?.x_followers ?? null,
    is_private: current?.is_private ?? false,
    created_at: current?.created_at ?? nowIso,
    updated_at: nowIso,
  };
}

/// The row to write when only the private toggle moved. Everything else is
/// carried, because a visibility signature covers the flag and nothing else.
export function applyVisibility(
  address: string,
  isPrivate: boolean,
  current: ProfileRow | null,
  nowIso: string,
): ProfileRow {
  const base = current ?? {
    address: (address ?? "").toLowerCase(),
    username: null,
    username_set_at: null,
    bio: null,
    avatar_url: null,
    x_handle: null,
    x_verified: false,
    x_followers: null,
    is_private: false,
    created_at: nowIso,
    updated_at: nowIso,
  };
  return {...base, address: base.address.toLowerCase(), is_private: isPrivate, updated_at: nowIso};
}

/// What a page may draw of one profile.
///
/// `username` and `avatar_url` are null when the profile has not set them, and
/// the CALLER resolves the fallbacks: `deriveUsername` for the name and
/// `avatarSrc` for the face. They are not resolved here because this file has
/// no gateway and no avatar table, and inventing either would be this module
/// claiming to know something it does not.
export type ProfileView = {
  username: string | null;
  avatar_url: string | null;
  bio: string;
  isPrivate: boolean;
  /// Whether the launches section may be drawn. Never a claim that the wallet
  /// launched nothing: a hidden section renders as hidden, not as empty.
  showLaunches: boolean;
  /// Whether the holdings section may be drawn. Same discipline, and a SECOND
  /// flag rather than a second reading of the one above: they move together
  /// today and one of them will move on its own - launches are a public event
  /// the board already lists, holdings are somebody's money - and a single flag
  /// doing two jobs is what makes that change unsafe.
  showPositions: boolean;
  /// True when the wallet looking at this page is the one it belongs to, proved
  /// by a signed session rather than announced by a browser. Only interesting
  /// while `isPrivate` is also true: that pair is "you are seeing something
  /// nobody else can", which the page has to SAY, or the owner reads their own
  /// visible holdings as the toggle having failed.
  isOwnerView: boolean;
  /// The linked X handle, and NULL UNLESS IT IS VERIFIED.
  ///
  /// 🔴 A HANDLE IS A CLAIM ABOUT SOMEBODY ELSE'S ACCOUNT. Shown without the
  /// verified flag it is impersonation with our styling on it: anybody could
  /// type a founder's handle into their own profile and wear it. The OAuth
  /// callback is the only writer and it sets both, so an unverified handle
  /// should not exist; this makes that a property of the read rather than a
  /// promise about the write.
  ///
  /// PUBLIC EVEN WHEN THE PROFILE IS PRIVATE, per the owner: private hides the
  /// aggregation, not the identity, and a name and a face people can recognise
  /// is what makes a private profile a profile rather than a 404.
  x_handle: string | null;
  /// Followers as of the moment the handle was connected. Null when unknown, and
  /// never 0 for unknown: nobody's follower count is a number we invent.
  x_followers: number | null;
};

/**
 * 🔴 WHAT PRIVATE HIDES: THE IDENTITY, NOT THE STATS. THIS IS THE OPPOSITE OF
 * WHAT IT USED TO DO, AND THE OLD WAY PROTECTED NOTHING.
 *
 * It used to hide the launch list and the holdings while KEEPING the name and
 * the face. The argument against that is in this file's own history: "it hides
 * them ON THIS SITE ONLY. Every launch is a public event on a public chain and
 * every balance is a public read, so anyone with an explorer can rebuild both in
 * a minute." A toggle whose whole effect is undone by opening a block explorer
 * is not privacy, it is the appearance of it, which is worse than none because
 * somebody relies on it.
 *
 * The thing that exists NOWHERE BUT OUR DATABASE is the link between a wallet
 * and a person: their chosen name, their face, their bio, their X account. That
 * link is the only thing we are actually able to withhold, so that is what the
 * toggle withholds.
 *
 *   private  ->  the page is an ADDRESS with stats. No username, no avatar, no
 *                bio, no X handle, anywhere in the app.
 *   public   ->  the wallet wears the name.
 *
 * Anyone can still type any address and read its launches and holdings, which is
 * the point: those are public facts about a public chain and pretending
 * otherwise was the old bug. What they cannot learn is WHOSE wallet it is.
 *
 * The owner still sees their own identity while signed in, because a wallet must
 * not be hidden from itself.
 *
 * 🔴 THE VIEWER IS KNOWN NOW, AND THIS PARAGRAPH USED TO SAY IT COULD NOT BE.
 * It read: "there is no session, so the server cannot tell the owner from a
 * stranger... a private profile hides its launches from EVERYONE, its owner
 * included, and the owner turns the flag off to see them again." That was true
 * when it was written and stopped being true when sign-once sessions shipped.
 * `readSession` verifies a signed `argus_session` cookie SERVER SIDE, so the
 * owner is identifiable before a single row is rendered.
 *
 * Leaving it as it was made the toggle mean the wrong thing. Private is a
 * statement about who ELSE may look, not an instruction to hide a wallet from
 * itself, and an owner who had to make their profile public to read their own
 * holdings was being asked to pay in exposure for access to their own data.
 *
 * 🔴 THE OTHER HALF OF THAT OLD PARAGRAPH STILL BINDS AND IS THE REASON THIS
 * TAKES A VIEWER RATHER THAN A FLAG THE CLIENT SETS. "The tempting alternative
 * is to render the rows and reveal them client side once the wallet matches,
 * and that hides nothing at all: the list would be sitting in the HTML of every
 * visitor who looked." Still exactly right. The decision is made here, from a
 * SIGNED cookie, and a stranger's HTML never contains the rows at all. A
 * connected wallet is not evidence of anything - anyone can claim any address in
 * a browser - so it is the signature that decides, never `window.ethereum`.
 *
 * And it hides them ON THIS SITE ONLY. Every launch is a public event on a
 * public chain and every balance is a public read, so anyone with an explorer
 * can rebuild both in a minute. What the toggle withholds is the AGGREGATION -
 * one page that gathers a wallet's launches and holdings into a portrait - and
 * the UI must say that rather than implying the data left the world.
 */
/// The row as a given viewer is allowed to see it, for anything that returns a
/// PROFILE rather than rendering one.
///
/// 🔴 THE PAGE AND THE API MUST AGREE, AND THIS IS WHY IT IS ONE FUNCTION. The
/// profile page redacts through {visibleTo}; `GET /api/profile` returns a row.
/// If those two decided separately, closing a leak in one would leave it open in
/// the other, and the API is the easier of the two to forget because nothing
/// visibly breaks.
///
/// `is_private` is deliberately NOT redacted: the page shows a Private badge to
/// everybody, so the flag is not a secret, and the owner's own client needs it
/// to draw the toggle in the right position.
export function redactForViewer(
  row: ProfileRow | null,
  viewer?: string | null,
): ProfileRow | null {
  if (!row) return null;
  const isOwner =
    !!viewer && !!row.address && viewer.toLowerCase() === row.address.toLowerCase();
  if (!row.is_private || isOwner) return row;
  return {
    ...row,
    username: null,
    avatar_url: null,
    bio: null,
    x_handle: null,
    x_followers: null,
    x_verified: false,
  };
}

export function visibleTo(
  row: ProfileRow | null,
  /// The address the VIEWER proved with a signed session, lowercased, or null
  /// for a signed-out visitor. Never a wallet address the browser merely
  /// announced: see the note above.
  viewer?: string | null,
): ProfileView {
  const isPrivate = row?.is_private ?? false;
  // A private profile is still fully visible to the wallet it belongs to.
  // Compared lowercased on both sides because one source is a checksummed
  // address off the chain and the other is a database column, and this file has
  // paid for that mismatch before.
  const isOwner =
    !!viewer && !!row?.address && viewer.toLowerCase() === row.address.toLowerCase();
  // Private conceals the IDENTITY and never the chain data. `hideIdentity` is
  // the whole of what the flag now does.
  const hideIdentity = isPrivate && !isOwner;
  return {
    username: hideIdentity ? null : (row?.username ?? null),
    avatar_url: hideIdentity ? null : (row?.avatar_url ?? null),
    bio: hideIdentity ? "" : (row?.bio ?? ""),
    isPrivate,
    // 🔴 ALWAYS TRUE NOW, AND THE FIELDS SURVIVE ON PURPOSE. Launches and
    // holdings are public on chain, so withholding them here bought nothing.
    // The flags are kept rather than deleted because they are the seam a future
    // "hide my holdings too" would use, and re-adding a removed gate is how a
    // page ends up reading a stale row while it is being wired.
    showLaunches: true,
    showPositions: true,
    /// True only when the owner is looking at their own private profile, so the
    /// page can say "only you can see this" instead of showing the rows with no
    /// explanation and letting them think the toggle failed.
    isOwnerView: isOwner,
    // Verified AND not concealed. An X handle is the strongest identity link on
    // the page - it names a real account - so it is the first thing private has
    // to take away.
    x_handle: !hideIdentity && row?.x_verified ? (row.x_handle ?? null) : null,
    x_followers: !hideIdentity && row?.x_verified ? (row.x_followers ?? null) : null,
  };
}

/* ------------------------------------------------------------------ *
 * Which backend the process is talking to
 * ------------------------------------------------------------------ */

export type DriverName = "supabase" | "file";

/// The backend, and everything needed to reach it.
///
/// `note` is a WARNING THAT SURVIVES TO THE UI. A half-configured Supabase
/// (a URL and no key) would otherwise fall silently back to a JSON file, which
/// works perfectly in dev and loses every profile on the next deploy, and
/// nothing on screen would have said a word.
export type DriverChoice =
  | {driver: "supabase"; url: string; key: string; note: string | null}
  | {driver: "file"; dir: string; note: string | null};

/// Where the JSON backend writes when nothing says otherwise. Relative to the
/// process working directory, which for `next dev` and `next start` is this app.
export const DEFAULT_PROFILE_DIR = ".profiles";

/**
 * Pick a backend from an environment.
 *
 * Supabase when BOTH variables are set, a JSON file otherwise, and a note when
 * exactly one of them is set. Pure over a record so the choice can be tested
 * without setting anything on the process.
 *
 * The key is the SERVICE ROLE key and it never leaves the server: it defeats
 * row-level security by design, which is what lets one route hold the whole
 * profile table. A route that echoed it, or a `NEXT_PUBLIC_` spelling of it,
 * hands every reader write access to every profile.
 */
export function chooseDriver(env: Record<string, string | undefined>): DriverChoice {
  const url = (env.SUPABASE_URL ?? "").trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  const dir = (env.PROFILE_STORE_DIR ?? "").trim() || DEFAULT_PROFILE_DIR;

  if (url && key) return {driver: "supabase", url: url.replace(/\/+$/, ""), key, note: null};
  if (url) {
    return {driver: "file", dir, note: "SUPABASE_URL is set but SUPABASE_SERVICE_ROLE_KEY is not."};
  }
  if (key) {
    return {driver: "file", dir, note: "SUPABASE_SERVICE_ROLE_KEY is set but SUPABASE_URL is not."};
  }
  return {driver: "file", dir, note: null};
}

/// The one line the edit panel prints about durability.
///
/// It exists because "saved" is not one fact. A save into Supabase is a save; a
/// save into a JSON file beside the dev server is a save until somebody deletes
/// a folder, and telling a user those are the same thing is the lie this
/// codebase keeps refusing to tell.
export function driverNote(choice: DriverChoice): string {
  if (choice.note) return `${choice.note} Saving to a local file instead.`;
  return choice.driver === "supabase"
    ? "Saved to the profile database."
    : "Saved to a local file. Not persisted across deploys.";
}
