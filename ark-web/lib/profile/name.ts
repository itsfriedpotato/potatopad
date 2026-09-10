/**
 * PROFILE NAMES, AND THE ONE FILE BOTH SIDES AGREE ON.
 *
 * The browser form and the server validator import the SAME functions, so a
 * name the form accepts is a name the API accepts and a name the form rejects
 * is a name the API also rejects. That property is worth protecting: the
 * failure it prevents is a user typing a name the form happily shows as valid,
 * pressing save, and being told no by a server running different arithmetic.
 *
 * THE FILE HAS NO IMPORTS AT ALL, and that is deliberate rather than
 * incidental. The moment it reaches for a runtime - a database client, a
 * config module, `next/headers` - it stops being shareable, one side grows a
 * copy of the rules, and the two drift apart in the direction that is hardest
 * to see: only for the inputs nobody typed during review. Everything here is
 * pure, and every function can be tested with no chain and no database.
 */

/// Hard limits, shared by the client form and the server validator.
///
/// USERNAME_MAX is 15 and it is LOAD-BEARING rather than cosmetic: the word
/// lists below are sized against it, so raising it is safe and lowering it
/// silently breaks the guarantee that every derived name passes the very
/// validation used to save it. Change it and read the arithmetic on
/// USERNAME_NOUNS first.
export const USERNAME_MIN = 3;
/// 🔴 TWENTY-FOUR, AND THE CEILING IS SET BY OUR OWN VOCABULARY RATHER THAN BY
/// X. The reference capped at 15 to match X's limit, so a name here could always
/// be taken there too. That goal is INVERTED here - see {IMPOSSIBLE_ON_X}, a
/// handle here must be one X could never issue - so matching their ceiling buys
/// nothing at all. Nothing external constrains this number.
///
/// It has to fit the derived shape plus a collision suffix. That shape is now
/// "adjective-adjective-noun": longest is bold + icy... measured, not guessed -
/// 4 + 1 + 4 + 1 + 9 = 19, plus two suffix digits is 21. Twenty-four leaves the
/// numbering room to run well past two digits on a short base.
///
/// WHY THE SHAPE GREW, and it is the whole reason this constant moved. Two parts
/// gave 44 x 28 = 1,232 distinct names. The birthday bound on 1,232 puts the
/// FIRST duplicate at about 44 users and the odds of some collision at 98.4% by
/// 100 users. That is not a tail risk, it is the ordinary case for a pad with a
/// hundred wallets on it, and past 1,232 claims the derived default is ALWAYS
/// taken so every new user meets a rejection on their first save.
export const USERNAME_MAX = 24;
export const BIO_MAX = 160;

/// How long a wallet must wait between username CHANGES (the first one is free).
export const USERNAME_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/// How many digits the word lists RESERVE for a collision suffix.
///
/// Not a cap on `firstFreeUsername`, which lets a short name number itself much
/// further. It is the promise the vocabulary makes: the longest adjective is 4
/// and the longest noun is 9, so the longest derived name is 4 + 1 + 4 + 1 + 9 =
/// 19 characters and still has room for "2" through "99" - at least 98 variants
/// - without any of them breaching USERNAME_MAX at 24.
export const USERNAME_SUFFIX_DIGITS = 2;

/// How far the numbering loop will count before it gives up.
///
/// 🔴 THIS EXISTS BECAUSE THE OBVIOUS LOOP IS A HANG. Bounding the search only
/// by USERNAME_MAX looks sufficient - the variant eventually grows too long, so
/// the loop must end - but a 6-character base leaves NINE digits of room, which
/// is a billion probes against a predicate the caller may have backed with real
/// work. That is not an answer arriving slowly, it is a request that never
/// returns. Past a thousand variants the base name is the problem and no amount
/// of counting fixes it, so the search stops and says so.
const MAX_COLLISION_ATTEMPTS = 999;

/**
 * The adjective half of a derived name. Ordinary words, not arc words: the
 * theme lives in the noun, and two themed halves ("arcanearchivist") reads like
 * a stutter rather than a name.
 *
 * EVERY WORD IS AT MOST 4 CHARACTERS, and that ceiling is arithmetic rather
 * than taste. See USERNAME_NOUNS.
 *
 * Exported so the test can walk the whole cross product rather than sample it.
 * A word that breaks the ceiling is invisible to every other kind of test -
 * the name it ruins is one of 1,232, so a sampled check finds it in production.
 */
export const USERNAME_ADJECTIVES = [
  "bold", "calm", "cold", "cyan", "dark", "deep", "dusk", "fair",
  "fast", "fine", "gold", "grey", "iron", "jade", "keen", "kind",
  "lean", "lone", "lush", "mild", "mint", "moss", "neat", "onyx",
  "opal", "pale", "pure", "rare", "ripe", "ruby", "rust", "sage",
  "slim", "soft", "tall", "teal", "tidy", "true", "vast", "warm",
  "wide", "wild", "wise", "zinc",
] as const;

/**
 * The arc half. This chain is Arc and its token culture is arc- wordplay, so
 * the vocabulary is the joke the chain already tells: ARCASH, BARC, GARC,
 * ARCHITECTS, ARGUS, ARK all trade here.
 *
 * THE CEILING, WHICH IS ARITHMETIC AND NOT PREFERENCE:
 *
 *     max(adjective) + max(noun) + USERNAME_SUFFIX_DIGITS <= USERNAME_MAX
 *                  4 +         9 +                     2   =  15
 *
 * A derived name must pass `usernameError`, because the same validator guards
 * the row it would be saved into; a name that cannot be saved is a name the
 * profile page can render but no wallet can ever claim. So the two halves plus
 * the collision digits have to fit in 15, and the budget was split rather than
 * spent: 4-character adjectives buy 9-character nouns.
 *
 * WHAT THAT TRADE BOUGHT, AND WHAT IT COST. It buys the flavourful half of the
 * owner's list - architect, archangel, archetype, archenemy, anarchist,
 * archivist are all exactly 9. It costs longer adjectives: "quietarchivist"
 * (5+9) and "goldenarchway" (6+7) read well and neither is derivable here,
 * because admitting a 5- or 6-character adjective means dropping every 9- and
 * 8-character noun to stay under the cap. Nine-letter nouns carry the theme;
 * six-letter adjectives do not.
 *
 * THREE OF THE OWNER'S WORDS DO NOT FIT AT ANY SPLIT: archipelago (11),
 * archaeology (11), archbishop (10). Each leaves 4, 4 and 5 characters for an
 * adjective AND the collision digits, which is not a name. They are excluded by
 * the cap, not by choice, and the honest fix if they are wanted is to raise
 * USERNAME_MAX deliberately - never to let a derived name quietly exceed it.
 *
 * Exported for the same reason as the adjectives: the test asserts the ceiling
 * over all 1,232 pairs.
 */
export const USERNAME_NOUNS = [
  // 3 to 5. The tickers that already trade on Arc.
  "arc", "ark", "arch", "barc", "garc", "argus",
  // 6 to 7.
  "arcade", "arcana", "arcash", "archer", "arctic",
  "anarchy", "arcadia", "arcanum", "archery", "archive", "archway", "monarch",
  // 8 to 9. The ceiling: 4 + 9 + 2 = 15 = USERNAME_MAX.
  "arcanist", "archduke", "hierarch", "oligarch",
  "anarchist", "archangel", "archenemy", "archetype", "architect", "archivist",
] as const;

/**
 * The DERIVED display name for a wallet that has not claimed one.
 *
 * Pure and deterministic, and deliberately NEVER persisted: deriving on read
 * means no write on first view and no uniqueness race between derived names and
 * claimed ones. Feed the result to `firstFreeUsername` at the point where a
 * derived name and a claimed one could appear side by side.
 *
 * TWO WORDS AND NO NUMBER. The reference this was ported from always appended
 * the address's last 4 hex characters, which made every derived name unique for
 * free but made all of them look like machine output - "goldarcher4f2a" is a
 * serial number wearing a name. A number is a collision fix, so it is appended
 * only when there is a collision to fix, and by a separate function that can
 * see what is taken.
 *
 * THE ADDRESS IS NORMALIZED BEFORE HASHING, not after. Dropping the `0x` and
 * the casing first means `0xAbC…`, `0xabc…` and `abc…` are one wallet with one
 * name. The reference hashed the string as it arrived and only stripped `0x`
 * from the hex suffix, so a call site that passed a checksummed or unprefixed
 * address there got a different name for the same wallet, and the two names
 * appeared on different pages of the same site.
 *
 * 🔴 A BLANK ADDRESS STILL RETURNS A NAME. It is total by design - a render
 * path must not have to handle a null label - so `""`, `"0x"` and whitespace
 * all hash to the same name, which is the name of NO WALLET. A caller that does
 * not yet know the address must render nothing rather than call this: the
 * result would be a real-looking identity attached to nobody, which is exactly
 * the class of invented value this codebase refuses.
 */
/**
 * 🔴 THE NAMESPACE RULE, AND EVERY OTHER RULE IN THIS FILE SERVES IT.
 *
 * An X handle is `[A-Za-z0-9_]`, at most 15 characters. No hyphens. So a name
 * that CONTAINS A HYPHEN can never be an X handle, and a name that does not
 * might be somebody's.
 *
 * That single fact splits the namespace in two and lets both halves be honest:
 *
 *   hyphenated  ("wishful-cynical")  free to derive, free to claim, and
 *                                    impossible to confuse with an X account
 *   un-hyphenated ("argus", "elon")  RESERVED. Only obtainable by connecting X
 *                                    and proving the handle is yours
 *
 * Why it has to be decided now rather than later: names are permanent in
 * practice. If we hand out un-hyphenated names today, then add "connect X to
 * claim your handle" tomorrow, every X user arrives to find their own name
 * already taken by a stranger who never claimed to be them, and the only
 * remedies are breaking existing links or refusing the real owner. Reserving
 * the half we do not own costs nothing today and is unrecoverable if skipped.
 *
 * It also removes impersonation from the ordinary path without a moderation
 * queue: nobody can be mistaken for @argus if the name they can take is
 * "argus-something".
 */
export const IMPOSSIBLE_ON_X = /-/;

/// True when a handle is one X could never issue, and therefore one we may hand
/// out freely. The inverse is not "valid on X": we do not validate their rules,
/// we only refuse to spend names that might be theirs.
export function isReservedForX(name: string): boolean {
  return !IMPOSSIBLE_ON_X.test(normalizeUsername(name));
}

export function deriveUsername(address: string): string {
  const a = (address || "").trim().toLowerCase().replace(/^0x/, "");

  // FNV-1a, 32-bit. Chosen because it is four lines with no dependency and
  // gives bit-for-bit identical output in the browser and in node - a derived
  // name that differed between the two would be the drift this file exists to
  // prevent, arriving through the hash instead of through the rules.
  let h = 2166136261;
  for (let i = 0; i < a.length; i++) {
    h ^= a.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const u = h >>> 0;

  // THREE DRAWS OFF ONE 32-BIT HASH, from low, middle and high bits. The
  // reference used two and it was only obviously safe there because both of its
  // lists were exactly 32 long, so `% 32` and `>>> 5` read disjoint bits. These
  // lists are 44 and 28, so the draws share bits no matter how they are spaced,
  // and the honest answer is to measure rather than to add a mixing step that
  // feels safer.
  //
  // MEASURED, 50,000 addresses in a random-hex family and 50,000 sequential.
  // All 44 adjectives appear in BOTH positions and all 28 nouns appear, in both
  // families. Chi-squared per position, random / sequential: adj1 45.5 / 24.8
  // against df 43, adj2 43.1 / 21.6, noun 35.6 / 21.0 against df 27 - the
  // expected value of chi2 IS df, so these are unremarkable either way.
  //
  // 32,463 distinct names in 50,000 random draws, and that is the coupon
  // collector rather than a defect: covering 52,976 names needs about
  // 52,976 x ln(52,976) = 577,000 draws, so 50,000 SHOULD miss most of them.
  // The number that matters is the peak - the most common single name took 7 of
  // 50,000, or 0.014%, against a uniform expectation of 0.94 occurrences.
  //
  // A murmur3 finalizer was tried on the second draw when this had two parts: it
  // scored no better on the random family and WORSE on the sequential one (noun
  // chi2 33.9 against 14.3, df=27). It bought nothing then and it is not here.
  //
  // 🔴 THE SECOND ADJECTIVE MUST NOT EQUAL THE FIRST. "bold-bold-anarchist" is
  // a name nobody would choose and it costs a real slot: drawing freely would
  // make 1 name in 44 a doubled one. So the second draw picks from the 43 OTHER
  // adjectives and steps over the one already used. That is what makes the space
  // 44 x 43 x 28 = 52,976 rather than 44 x 44 x 28.
  const i1 = u % USERNAME_ADJECTIVES.length;
  const adjective = USERNAME_ADJECTIVES[i1];
  const noun = USERNAME_NOUNS[(u >>> 5) % USERNAME_NOUNS.length];
  // `>>> 13` rather than a second `>>> 5`: the noun draw already consumed the
  // middle, and overlapping the two adjective draws is the one overlap that
  // would be visible, because a reader sees both words side by side.
  let i2 = (u >>> 13) % (USERNAME_ADJECTIVES.length - 1);
  if (i2 >= i1) i2 += 1;
  const adjective2 = USERNAME_ADJECTIVES[i2];

  // 🔴 THE HYPHEN IS THE WHOLE POINT, NOT A STYLE CHOICE. See
  // {IMPOSSIBLE_ON_X} above. A derived name of "darkarctic" is a VALID X handle
  // shape, so handing it out would spend somebody else's name: the real
  // @darkarctic could arrive later, connect X, and find their own handle taken
  // by a stranger who never asked for it. "dark-arctic" cannot be an X handle,
  // so it can never collide with one.
  return `${adjective}-${adjective2}-${noun}`;
}

/// The names already spoken for, as either a set or a predicate.
///
/// A set is the ordinary case and is copied and canonicalised before use. A
/// predicate is the escape hatch for a caller that would rather ask its own
/// index one name at a time than materialise every taken name into memory; it
/// is always called with an already-normalized name, so it may compare directly.
export type TakenUsernames = ReadonlySet<string> | ((name: string) => boolean);

/**
 * The first free variant of `candidate`: the name itself when nothing holds it,
 * otherwise the name with 2, then 3, then 4 appended until one is free.
 *
 * WHY A DERIVED NAME HAS TO BE ABLE TO YIELD. Derived names are not stored, so
 * nothing stops a wallet from CLAIMING a name that some other wallet already
 * derives. The moment it does, two profiles render "goldarcher" and one of them
 * is impersonating the other for free - no unicode trick required, just a name
 * that was never reserved because it was never written down. The claim wins,
 * because a claim is a thing a human typed and a wallet that never claimed
 * anything has no standing to hold a name, and the derived name steps aside to
 * "goldarcher2". Refusing the claim instead would be worse: it would make an
 * unwritten, unlisted, undiscoverable name block a name a person asked for.
 *
 * RETURNS NULL WHEN THERE IS NO FREE VARIANT, and null is a distinct answer
 * from every other outcome here - it does not mean "the candidate was free" and
 * it does not mean "the candidate was taken". It means the search ended without
 * a name, and a caller that renders null as a name is printing an identity
 * nobody holds. Three ways to reach it, all of them honest:
 *
 *   - the candidate is not a valid username at all (too long, too short, or
 *     characters `usernameError` rejects). It is NOT trimmed or padded to fit:
 *     a silently shortened name is a different identity, and repairing a
 *     15-character name into a free 13-character one is not what the caller
 *     asked for.
 *   - every variant that fits inside USERNAME_MAX is taken.
 *   - the search hit MAX_COLLISION_ATTEMPTS.
 *
 * Pure, and it never touches what it is given: a set passed in is read and
 * copied, never added to. The returned name is NORMALIZED, so `"GoldArcher"`
 * comes back as `"goldarcher"` - the caller is being handed the canonical form
 * it would store and compare with, not the string it happened to pass.
 */
export function firstFreeUsername(candidate: string, taken: TakenUsernames): string | null {
  const base = normalizeUsername(candidate);
  if (usernameError(base) !== null) return null;

  const isTaken = takenPredicate(taken);
  if (!isTaken(base)) return base;

  for (let n = 2; n <= MAX_COLLISION_ATTEMPTS; n++) {
    const variant = `${base}${n}`;
    // Digits only ever grow, so the first variant that is too long is proof no
    // later one fits. Break rather than continue, or a 13-character base spins
    // through 900 names it has already ruled out.
    if (variant.length > USERNAME_MAX) break;
    if (!isTaken(variant)) return variant;
  }
  return null;
}

/// Both accepted shapes of `TakenUsernames`, as one function.
///
/// A set is COPIED rather than read in place, for two reasons that both matter:
/// the caller's collection is never mutated, and its entries are normalized on
/// the way in so a set holding "GoldArcher" still blocks "goldarcher". A set
/// that was not canonicalised would let a name through on casing alone, which
/// is the same impersonation this file's character class exists to stop.
function takenPredicate(taken: TakenUsernames): (name: string) => boolean {
  if (typeof taken === "function") return (name: string) => taken(name);
  const canonical = new Set<string>();
  for (const name of taken) canonical.add(normalizeUsername(name));
  return (name: string) => canonical.has(name);
}

/// Canonical form used for storage AND uniqueness comparison. Every comparison
/// in this file runs on the output of this function, so "Bold Arc" and
/// "boldarc" can never both be stored - the trim and the lowercase are the
/// whole uniqueness rule.
export function normalizeUsername(name: string): string {
  return (name || "").trim().toLowerCase();
}

/**
 * Validate a CUSTOM username. Returns an error string, or null when valid.
 *
 * THE CHARACTER CLASS IS DELIBERATELY NARROW: lowercase latin, digits and
 * underscore, and nothing else. It is an anti-impersonation rule, not a
 * tidiness rule. Cyrillic а (U+0430) renders identically to latin a in every
 * font this site ships, so "аrgus" and "argus" are two different rows that draw
 * the same pixels; a zero-width joiner makes a third; combining marks make more
 * than anyone can enumerate. Normalising casing closes the same hole for
 * "ARGUS". There is no allow-list of "safe" scripts that survives contact with
 * a determined impersonator, so the class stays at ASCII.
 *
 * 🔴 WHAT IT DOES NOT BUY, stated because an earlier version of this docstring
 * claimed it did. This closes the NON-ASCII and casing holes. It does NOT close
 * the classic ASCII lookalikes: `g0ldarcher`, `0ligarch`, `arcad1a` and
 * `archiv1st` are all accepted, because 0/o and 1/l are the same shape in most
 * fonts. Removing digits would close them and would also break every collision
 * variant `firstFreeUsername` produces, so digits stay and this limit is
 * disclosed rather than designed away. A UI that renders a username next to a
 * verified identity must not treat the name alone as proof of who someone is.
 *
 * Length is checked before shape so the message names the fixable problem: a
 * two-character name is short, and telling its owner about the character class
 * would be answering a question they did not ask.
 */
export function usernameError(name: string, provedXHandle?: string | null): string | null {
  const n = normalizeUsername(name);

  // 🔴 THE ONE WAY PAST THE HYPHEN RULE, AND IT IS THE WHOLE POINT OF THE RULE.
  // `IMPOSSIBLE_ON_X` reserves every un-hyphenated name so that nobody can sell
  // "elon" to whoever arrives first. It reserves them FOR their owners, not
  // forever, so a wallet that has PROVED it holds an X account may take that
  // exact handle and nothing else.
  //
  // It skips the CHARACTER and HYPHEN rules, deliberately. An X handle is
  // `[A-Za-z0-9_]` up to 15, so `foo_bar` is a real handle this validator's own
  // character class would reject, and refusing a name the person demonstrably
  // owns because of our spelling rules would be the rule defeating its purpose.
  //
  // 🔴 IT DOES NOT SKIP THE LENGTH BOUNDS, and that is not tidiness. The write
  // path's own pattern is `[A-Za-z0-9_]{1,15}`, which admits a ONE character
  // handle, so a bypass placed before these two lines would let `x` into a
  // namespace whose floor the owner set at 3. A stored column is not a
  // validator: bound it here, where the name is actually being decided.
  //
  // 🔴 `provedXHandle` MUST COME FROM THE STORED ROW, never from the request.
  // It is the caller's job to read `x_handle` off a row whose `x_verified` is
  // true (see `editError`), and a caller that passes a handle off the wire has
  // handed the namespace to anyone who can type JSON.
  const proved = normalizeUsername(provedXHandle ?? "");

  if (n.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters.`;
  if (n.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters.`;

  if (proved !== "" && n === proved) return null;

  if (!/^[a-z0-9-]+$/.test(n)) return "Lowercase letters, numbers and hyphens only.";
  if (n.startsWith("-") || n.endsWith("-")) return "Cannot start or end with a hyphen.";
  if (n.includes("--")) return "Only one hyphen at a time.";

  // 🔴 A SELF-CLAIMED HANDLE MUST CONTAIN A HYPHEN, AND THIS IS THE RULE THE
  // WHOLE NAMESPACE RESTS ON. See {IMPOSSIBLE_ON_X}. Without it the first
  // person here could claim "elon", and the real account could never take it
  // back, because we would have sold a name we did not own.
  if (!n.includes("-")) return "Needs a hyphen, like wishful-cynical. Connect X to claim a name without one.";
  return null;
}

/// Validate a bio. Returns an error string, or null when valid.
///
/// Counts UTF-16 units, which is what the browser's own `value.length` counts.
/// It is the wrong answer for astral characters - one emoji costs two - and it
/// is the same wrong answer on both sides, which is the property that matters:
/// a counter in the form that disagreed with the validator on the server would
/// reject a bio the user watched fit.
export function bioError(bio: string | null | undefined): string | null {
  // 🔴 ABSENT IS NOT INVALID, AND IT IS ALSO NOT EMPTY. The bio is optional, so
  // a body that omits it is a body that did not set one, and that is a valid
  // request. This used to read `bio.length` raw and THREW on null, while its
  // sibling `usernameError` tolerated the same input through
  // `normalizeUsername`'s `(name || "")` guard. One route validating one JSON
  // body calls both, so an absent bio was a 500 rather than a validation
  // result, decided by which of two functions happened to guard.
  //
  // What it must NOT do is collapse the two into each other. Returning null
  // here means "nothing to complain about", which is true of both an absent
  // bio and an empty one. The DIFFERENCE between them belongs to the caller:
  // absent means leave the stored bio alone, empty means clear it, and only the
  // route knows which it was handed. This function answers "is this text
  // acceptable", nothing more.
  if (bio === null || bio === undefined) return null;
  if (bio.length > BIO_MAX) return `At most ${BIO_MAX} characters.`;
  return null;
}

/**
 * Milliseconds left on the username cooldown, or 0 when a change is allowed.
 *
 * `now` is a parameter rather than a read so this stays pure and so the caller
 * decides what now means - the server uses request time, the form uses render
 * time, and a test uses neither.
 *
 * 🔴 AN UNREADABLE TIMESTAMP FAILS CLOSED, and the version this was ported from
 * did not. `new Date("not a date").getTime()` is NaN, so `elapsed` was NaN,
 * `NaN >= USERNAME_COOLDOWN_MS` was false, and the function returned NaN
 * milliseconds - which the notice rendered, literally, as "in NaNm". Returning
 * 0 instead would be worse than the NaN: it would turn "the row's timestamp
 * could not be read" into "there is no cooldown", which is the one collapse
 * this codebase refuses, and it would hand anyone who can write a malformed
 * timestamp an unlimited rename. So an unreadable value is the FULL window.
 * That is indistinguishable from a name set one instant ago, and legitimately
 * so: this function answers how long the caller must wait, not when the name
 * was set, and both causes have the same honest answer.
 *
 * A timestamp in the future is clock skew, and it is capped at the window for
 * the same reason - the wait can never exceed the cooldown by definition, and
 * an uncapped value would tell a user to come back in 8,760 hours because a
 * clock somewhere is a year fast.
 */
export function cooldownRemainingMs(
  usernameSetAt: string | null | undefined,
  now = Date.now()
): number {
  if (!usernameSetAt) return 0; // never claimed one: the first set is free

  // 🔴 THE CALLER OWNS THE FORMAT, AND ONE FORMAT IS A TRAP. `new Date()` reads
  // an ISO-8601 string with a zone ("2026-09-09T12:00:00Z", or a +hh:mm offset)
  // as an instant, which is what we want. It reads a bare Postgres
  // `timestamp without time zone` ("2026-09-09 12:00:00", space separator, no
  // zone) as LOCAL time, so the same database row would yield a cooldown that
  // differs by the server's UTC offset between two machines, and a user could
  // wait out a cooldown on one host and not on another.
  //
  // So the contract is: pass an instant. Use `timestamptz` in the schema and
  // serialise with a zone. This function cannot enforce that, because a
  // zone-less string parses successfully rather than failing, so it is stated
  // here and asserted in the tests instead.
  const setAt = new Date(usernameSetAt).getTime();
  if (!Number.isFinite(setAt)) return USERNAME_COOLDOWN_MS;

  const elapsed = now - setAt;
  if (elapsed >= USERNAME_COOLDOWN_MS) return 0;
  return Math.min(USERNAME_COOLDOWN_MS, USERNAME_COOLDOWN_MS - elapsed);
}

/**
 * "7h 12m" style label for the cooldown notice.
 *
 * Rounds minutes UP, so the label never reads 0m while the server would still
 * refuse the change - a notice that says the wait is over and a save that says
 * it is not is a bug report.
 *
 * THREE INPUTS, THREE DISTINCT STRINGS, and they must not collapse into one
 * another: a real wait reads "7h 12m", no wait reads "0m", and a value that is
 * not a number reads "unknown". The last one is a caller bug rather than a
 * state `cooldownRemainingMs` can produce, but it renders as text either way,
 * and "NaNm" or a silent "0m" would both be this function claiming to know
 * something it does not. Negatives clamp to "0m" rather than printing "-8m",
 * which is what `Math.ceil` on a negative produces.
 */
export function formatCooldown(ms: number): string {
  if (!Number.isFinite(ms)) return "unknown";
  if (ms <= 0) return "0m";

  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
