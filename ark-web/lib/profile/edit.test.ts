import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {subjectFor} from "../auth/message";
import {USERNAME_COOLDOWN_MS, USERNAME_MAX, USERNAME_NOUNS, firstFreeUsername, usernameError} from "./name";
import {
  applyEdit,
  applyVisibility,
  avatarUrlError,
  chooseDriver,
  driverNote,
  editError,
  hyphenHint,
  hyphenSuggestion,
  normalizeBio,
  profileSubjectValues,
  suggestionCandidates,
  SUGGEST_DEPTH,
  visibilitySubjectValues,
  visibleTo,
  VISIBILITY_TARGET,
  redactForViewer,
  type ProfileRow,
} from "./edit";

/*//////////////////////////////////////////////////////////////////////////
    WHAT A SIGNED EDIT IS ALLOWED TO BE

    Every function here is called by BOTH the browser form and the POST route,
    so the failures worth testing are the ones where the two ends could disagree
    without either of them looking wrong on its own: a subject built from a
    slightly different string, a cooldown that fires on a save that changed no
    name, an empty field that reaches the store as "" in one place and null in
    the other.

    No store, no chain, no clock. Every function takes its `now` and its rows.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x0bffa97f774824e9da843699aedd2835cb1b8022";
const CID = "QmYwAPJzv5CZsnAzt8auVZRnJn6tHrFbG3PhY9UPBcuVzx";

const T0 = Date.parse("2026-09-09T12:00:00.000Z");
const ISO0 = new Date(T0).toISOString();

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

const edit = (over: Partial<{username: string; bio: string; avatarUrl: string}> = {}) => ({
  username: "gold-arcadia",
  bio: "",
  avatarUrl: "",
  ...over,
});

/*//////////////////////////////////////////////////////////////////////////
    THE SUBJECT
//////////////////////////////////////////////////////////////////////////*/

describe("the subject is the same on both ends or it is nothing", () => {
  it("normalises, so a client that trims and a server that trims agree", () => {
    // The route re-normalises what arrives. If normalisation were not
    // idempotent, the second pass would produce different bytes from the first
    // and every signature would fail with "does not match this wallet".
    const raw = profileSubjectValues(ALICE, edit({username: "  Gold-Arcadia ", bio: " hi "}));
    const again = profileSubjectValues(ALICE, {
      username: raw.displayName,
      bio: raw.bio,
      avatarUrl: raw.avatarUrl,
    });
    assert.deepEqual(raw, again);
    assert.equal(raw.displayName, "gold-arcadia");
    assert.equal(raw.bio, "hi");
  });

  it("does not care how the caller cased the address", () => {
    // `subjectFor` lowercases the address itself, so a checksummed address in
    // the form and a lowercase one in the row hash to one subject.
    const lower = subjectFor.profile(profileSubjectValues(ALICE, edit()));
    const upper = subjectFor.profile(
      profileSubjectValues(ALICE.toUpperCase().replace("0X", "0x"), edit()),
    );
    assert.equal(lower, upper);
  });

  it("changes when any covered value changes", () => {
    // The whole point of hashing the payload. If two different profiles shared
    // a subject, one signature would authorise both.
    const base = subjectFor.profile(profileSubjectValues(ALICE, edit()));
    assert.notEqual(base, subjectFor.profile(profileSubjectValues(ALICE, edit({bio: "x"}))));
    assert.notEqual(
      base,
      subjectFor.profile(profileSubjectValues(ALICE, edit({avatarUrl: `ipfs://${CID}`}))),
    );
    assert.notEqual(base, subjectFor.profile(profileSubjectValues(BOB, edit())));
  });

  it("survives a bio that contains the delimiter", () => {
    // `hashFields` length-prefixes, so a newline inside a value cannot be read
    // as a break between values. Two readings of one string must not collide.
    const a = subjectFor.profile(profileSubjectValues(ALICE, edit({bio: "one\ntwo"})));
    const b = subjectFor.profile(profileSubjectValues(ALICE, edit({username: "one-two"})));
    assert.notEqual(a, b);
  });
});

describe("the visibility subject inverts exactly once", () => {
  it("names the column the store writes", () => {
    assert.equal(visibilitySubjectValues(ALICE, true).target, VISIBILITY_TARGET);
    assert.equal(VISIBILITY_TARGET, "is_private");
  });

  it("signs `visible` as the opposite of `is_private`", () => {
    // 🔴 The one inversion in the codebase. It happens in this function, called
    // by both ends, so it cannot happen a second time and cancel itself out.
    assert.equal(visibilitySubjectValues(ALICE, true).visible, false);
    assert.equal(visibilitySubjectValues(ALICE, false).visible, true);
  });

  it("gives the two states different subjects", () => {
    assert.notEqual(
      subjectFor.visibility(visibilitySubjectValues(ALICE, true)),
      subjectFor.visibility(visibilitySubjectValues(ALICE, false)),
    );
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE AVATAR URI
//////////////////////////////////////////////////////////////////////////*/

describe("only an ipfs URI we produced can be stored", () => {
  it("accepts a bare ipfs URI", () => {
    assert.equal(avatarUrlError(`ipfs://${CID}`), null);
  });

  it("accepts empty, which is how the default is restored", () => {
    assert.equal(avatarUrlError(""), null);
    assert.equal(avatarUrlError("   "), null);
  });

  it("refuses a gateway URL even though it would render", () => {
    // A gateway is an operator, not a fact. Storing one freezes a company into
    // a row that outlives the reason we picked them.
    assert.notEqual(avatarUrlError(`https://gateway.pinata.cloud/ipfs/${CID}`), null);
  });

  it("refuses an arbitrary https URL", () => {
    // 🔴 Not merely wrong: an outbound request from every visitor's browser to
    // a host the profile owner chose, handing that host every reader's IP on a
    // page the reader thought was ours.
    assert.notEqual(avatarUrlError("https://example.com/me.png"), null);
    assert.notEqual(avatarUrlError("javascript:alert(1)"), null);
    assert.notEqual(avatarUrlError("data:image/png;base64,AAAA"), null);
  });

  it("refuses an ipfs URI whose CID is not a CID", () => {
    assert.notEqual(avatarUrlError("ipfs://"), null);
    assert.notEqual(avatarUrlError("ipfs://short"), null);
    assert.notEqual(avatarUrlError(`ipfs://${CID}/../../etc`), null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE RULES ON A SAVE
//////////////////////////////////////////////////////////////////////////*/

describe("a save is judged against the row, not against the request", () => {
  const ctx = {current: null as ProfileRow | null, takenBy: null as string | null, nowMs: T0};

  it("accepts a first claim", () => {
    assert.equal(editError(ALICE, edit(), ctx), null);
  });

  it("refuses a name that could be somebody's X handle", () => {
    // The whole namespace rule. `usernameError` owns the message and this only
    // checks that the refusal reaches the caller under the right field.
    const bad = editError(ALICE, edit({username: "argus"}), ctx);
    assert.equal(bad?.field, "username");
    assert.match(bad?.message ?? "", /hyphen/i);
  });

  it("refuses a name another wallet holds", () => {
    const bad = editError(ALICE, edit(), {...ctx, takenBy: BOB});
    assert.equal(bad?.field, "username");
  });

  it("lets a wallet keep the name it already holds", () => {
    // 🔴 The regression this guards: reading "taken" without asking WHO holds it
    // locks every owner out of editing their own bio.
    const mine = row({username: "gold-arcadia", username_set_at: ISO0});
    assert.equal(
      editError(ALICE, edit({bio: "new bio"}), {current: mine, takenBy: ALICE, nowMs: T0}),
      null,
    );
  });

  it("is not fooled by the casing of the holder", () => {
    const mine = row({username: "gold-arcadia", username_set_at: ISO0});
    assert.equal(
      editError(ALICE.toUpperCase().replace("0X", "0x"), edit(), {
        current: mine,
        takenBy: ALICE,
        nowMs: T0,
      }),
      null,
    );
  });
});

describe("the cooldown applies to a rename and to nothing else", () => {
  const named = row({username: "gold-arcadia", username_set_at: ISO0});

  it("refuses a rename inside the window", () => {
    const bad = editError(ALICE, edit({username: "cold-archive"}), {
      current: named,
      takenBy: null,
      nowMs: T0 + 1000,
    });
    assert.equal(bad?.field, "username");
    assert.match(bad?.message ?? "", /to go/);
  });

  it("allows a rename once the window has passed", () => {
    assert.equal(
      editError(ALICE, edit({username: "cold-archive"}), {
        current: named,
        takenBy: null,
        nowMs: T0 + USERNAME_COOLDOWN_MS + 1,
      }),
      null,
    );
  });

  it("does not fire on a bio change under the same name", () => {
    // 🔴 The bug this exists to prevent: a wallet that claimed a name being
    // locked out of editing anything at all for a day.
    assert.equal(
      editError(ALICE, edit({bio: "still me"}), {current: named, takenBy: ALICE, nowMs: T0 + 1000}),
      null,
    );
  });

  it("does not fire on a first claim, however recent the row is", () => {
    const fresh = row({username: null, username_set_at: null, created_at: ISO0});
    assert.equal(editError(ALICE, edit(), {current: fresh, takenBy: null, nowMs: T0 + 1}), null);
  });
});

describe("a bio and an avatar are refused under their own field", () => {
  const ctx = {current: null as ProfileRow | null, takenBy: null, nowMs: T0};

  it("names the bio when the bio is too long", () => {
    const bad = editError(ALICE, edit({bio: "x".repeat(161)}), ctx);
    assert.equal(bad?.field, "bio");
  });

  it("names the avatar when the URI is not ours", () => {
    const bad = editError(ALICE, edit({avatarUrl: "https://example.com/me.png"}), ctx);
    assert.equal(bad?.field, "avatar");
  });

  it("reports the username first, because it is the fixable one", () => {
    // Telling somebody their bio is long while their name is invalid answers a
    // question they did not ask.
    const bad = editError(ALICE, edit({username: "no", bio: "x".repeat(161)}), ctx);
    assert.equal(bad?.field, "username");
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE ROW THAT GETS WRITTEN
//////////////////////////////////////////////////////////////////////////*/

describe("the row written is the row that was signed for", () => {
  const NOW = "2026-09-10T09:00:00.000Z";

  it("stores empty as null, so there is one spelling of not set", () => {
    // Two spellings is how a uniqueness check starts matching everybody who
    // cleared their name.
    const r = applyEdit(ALICE, edit({username: "gold-arcadia", bio: "", avatarUrl: ""}), null, NOW);
    assert.equal(r.bio, null);
    assert.equal(r.avatar_url, null);
  });

  it("lowercases the address it keys on", () => {
    const r = applyEdit(ALICE.toUpperCase().replace("0X", "0x"), edit(), null, NOW);
    assert.equal(r.address, ALICE);
  });

  it("stamps username_set_at only when the name actually moved", () => {
    const named = row({username: "gold-arcadia", username_set_at: ISO0});
    const same = applyEdit(ALICE, edit({bio: "new"}), named, NOW);
    assert.equal(same.username_set_at, ISO0, "a bio edit is not a rename");

    const moved = applyEdit(ALICE, edit({username: "cold-archive"}), named, NOW);
    assert.equal(moved.username_set_at, NOW);
  });

  it("keeps created_at and moves updated_at", () => {
    const r = applyEdit(ALICE, edit(), row({created_at: ISO0}), NOW);
    assert.equal(r.created_at, ISO0);
    assert.equal(r.updated_at, NOW);
  });

  it("carries the X columns rather than rewriting them", () => {
    // 🔴 No signature covers these, so an edit that touched them would write a
    // value nobody signed for. They are also the columns a future X connect
    // owns, and a profile save must not be able to clear a verified handle.
    const verified = row({x_handle: "someone", x_verified: true, x_followers: 12});
    const r = applyEdit(ALICE, edit(), verified, NOW);
    assert.equal(r.x_handle, "someone");
    assert.equal(r.x_verified, true);
    assert.equal(r.x_followers, 12);
  });

  it("carries is_private, because the profile action does not cover it", () => {
    const hidden = row({is_private: true});
    assert.equal(applyEdit(ALICE, edit(), hidden, NOW).is_private, true);
  });

  it("leaves the profile fields alone when only visibility moved", () => {
    const full = row({username: "gold-arcadia", bio: "hi", avatar_url: `ipfs://${CID}`});
    const r = applyVisibility(ALICE, true, full, NOW);
    assert.equal(r.is_private, true);
    assert.equal(r.username, "gold-arcadia");
    assert.equal(r.bio, "hi");
    assert.equal(r.avatar_url, `ipfs://${CID}`);
    assert.equal(r.updated_at, NOW);
  });

  it("can hide a profile that has no row yet", () => {
    const r = applyVisibility(ALICE, true, null, NOW);
    assert.equal(r.address, ALICE);
    assert.equal(r.is_private, true);
    assert.equal(r.username, null);
    assert.equal(r.created_at, NOW);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    WHAT A VISITOR SEES
//////////////////////////////////////////////////////////////////////////*/

describe("connecting X unlocks the one name it proves you own", () => {
  it("lets a wallet claim the X handle it proved it owns", () => {
    // The whole point of verifying: IMPOSSIBLE_ON_X reserves un-hyphenated
    // names FOR their owners, not forever. "argus" is refused for everybody
    // until somebody proves they are @argus.
    const row_ = row({x_handle: "argus", x_verified: true});
    const ctx = {current: row_, takenBy: null, nowMs: Date.parse(row_.created_at)};
    assert.equal(editError(row_.address, {username: "argus", bio: "", avatarUrl: ""}, ctx), null);
  });

  it("🔴 will not let a verified wallet claim somebody ELSE's un-hyphenated name", () => {
    // The bypass is for ONE name. If it widened to "any name once you have
    // connected anything", connecting a throwaway account would buy the whole
    // reserved namespace, which is the opposite of what the rule is for.
    const row_ = row({x_handle: "argus", x_verified: true});
    const ctx = {current: row_, takenBy: null, nowMs: Date.parse(row_.created_at)};
    const bad = editError(row_.address, {username: "elon", bio: "", avatarUrl: ""}, ctx);
    assert.equal(bad?.field, "username");
    assert.match(bad!.message, /hyphen/i);
  });

  it("🔴 will not let an UNVERIFIED handle unlock the same name", () => {
    // x_handle without x_verified is a claim, not a proof. Nothing writes that
    // combination today; this asserts the gate rather than trusting that.
    const row_ = row({x_handle: "argus", x_verified: false});
    const ctx = {current: row_, takenBy: null, nowMs: Date.parse(row_.created_at)};
    assert.equal(
      editError(row_.address, {username: "argus", bio: "", avatarUrl: ""}, ctx)?.field,
      "username"
    );
  });

  it("🔴 still refuses a proved handle that is too short for the namespace", () => {
    // The write path's pattern is [A-Za-z0-9_]{1,15}, so a one character handle
    // can reach the column. USERNAME_MIN is 3 and the bypass must not be a way
    // under it: a stored column is not a validator.
    const row_ = row({x_handle: "x", x_verified: true});
    const ctx = {current: row_, takenBy: null, nowMs: Date.parse(row_.created_at)};
    const bad = editError(row_.address, {username: "x", bio: "", avatarUrl: ""}, ctx);
    assert.equal(bad?.field, "username");
    assert.match(bad!.message, /At least 3/);
  });

  it("🔴 loses to a name somebody else already holds", () => {
    // Proving @argus does not evict whoever claimed "argus" first. The bypass
    // is over the SHAPE rules only; uniqueness is decided after it, and this
    // pins that ordering because the refusal it produces is the one a reader
    // needs ("taken", not "needs a hyphen").
    const row_ = row({x_handle: "argus", x_verified: true});
    const ctx = {
      current: row_,
      takenBy: "0x00000000000000000000000000000000000000ff",
      nowMs: Date.parse(row_.created_at),
    };
    const bad = editError(row_.address, {username: "argus", bio: "", avatarUrl: ""}, ctx);
    assert.equal(bad?.field, "username");
    assert.match(bad!.message, /taken/i);
  });

  it("accepts a handle carrying an underscore, which our own charset refuses", () => {
    // X allows [A-Za-z0-9_] and this validator does not. Refusing a name the
    // person demonstrably owns because of our spelling rules would be the rule
    // defeating its own purpose.
    const row_ = row({x_handle: "foo_bar", x_verified: true});
    const ctx = {current: row_, takenBy: null, nowMs: Date.parse(row_.created_at)};
    assert.equal(editError(row_.address, {username: "foo_bar", bio: "", avatarUrl: ""}, ctx), null);
    // and the bypass does not leak to any other underscored name
    assert.ok(editError(row_.address, {username: "foo_baz", bio: "", avatarUrl: ""}, ctx) !== null);
  });
});

describe("private hides the IDENTITY and never the chain data", () => {
  const OWNER = "0x1111111111111111111111111111111111111111";
  const hidden = row({
    address: OWNER,
    username: "gold-arcadia",
    avatar_url: `ipfs://${CID}`,
    bio: "hello",
    x_handle: "someone",
    x_verified: true,
    is_private: true,
  });

  // 🔴 THESE ASSERTIONS ARE THE REVERSE OF WHAT THEY USED TO BE, ON PURPOSE.
  // The old model hid the launches and holdings and KEPT the name and face. Its
  // own source comment is the argument against it: "it hides them ON THIS SITE
  // ONLY. Every launch is a public event on a public chain and every balance is
  // a public read, so anyone with an explorer can rebuild both in a minute."
  //
  // So the old toggle protected nothing an explorer does not hand over, while
  // withholding the one thing that exists NOWHERE BUT OUR DATABASE - the link
  // between a wallet and a person. That link is now what it protects.

  it("takes away the name, the face, the bio and the X handle", () => {
    const v = visibleTo(hidden);
    assert.equal(v.username, null, "a stranger must not learn the chosen name");
    assert.equal(v.avatar_url, null);
    assert.equal(v.bio, "");
    assert.equal(v.x_handle, null, "an X handle names a real account: the strongest link on the page");
    assert.equal(v.x_followers, null);
    assert.equal(v.isPrivate, true, "the flag itself is not a secret; the badge shows it");
  });

  it("🔴 leaves the launches and the holdings alone, because they are public anyway", () => {
    const v = visibleTo(hidden);
    assert.equal(v.showLaunches, true);
    assert.equal(v.showPositions, true);
  });

  it("shows the owner their own identity, proved by session and not by a claim", () => {
    const v = visibleTo(hidden, OWNER);
    assert.equal(v.username, "gold-arcadia");
    assert.equal(v.avatar_url, `ipfs://${CID}`);
    assert.equal(v.x_handle, "someone");
    assert.equal(v.isOwnerView, true, "the page needs this to say 'only you'");
  });

  it("is case-insensitive about the owner, because one side is checksummed", () => {
    assert.equal(visibleTo(hidden, OWNER.toUpperCase()).username, "gold-arcadia");
  });

  it("treats a DIFFERENT signed-in wallet exactly like a stranger", () => {
    const other = "0x2222222222222222222222222222222222222222";
    const v = visibleTo(hidden, other);
    assert.equal(v.username, null);
    assert.equal(v.isOwnerView, false);
  });

  it("shows everything when nothing is hidden", () => {
    assert.equal(visibleTo(row({username: "gold-arcadia"})).showLaunches, true);
    assert.equal(visibleTo(row({username: "gold-arcadia"})).showPositions, true);
    assert.equal(visibleTo(null).showLaunches, true);
    assert.equal(visibleTo(null).showPositions, true);
    assert.equal(visibleTo(row({username: "gold-arcadia"})).username, "gold-arcadia");
  });

  it("🔴 redactForViewer and visibleTo agree, because the API is the easier leak to forget", () => {
    // The page renders through visibleTo; GET /api/profile returns a row through
    // redactForViewer. If those disagreed, closing a leak in one would leave it
    // open in the other, and nothing about the API visibly breaks when it leaks.
    const asStranger = redactForViewer(hidden, null);
    assert.equal(asStranger?.username, null);
    assert.equal(asStranger?.avatar_url, null);
    assert.equal(asStranger?.x_handle, null);
    assert.equal(asStranger?.x_verified, false);
    assert.equal(asStranger?.is_private, true, "the flag stays: the owner's client needs it");

    const asOwner = redactForViewer(hidden, OWNER);
    assert.equal(asOwner?.username, "gold-arcadia");
  });

  it("🔴 refuses to show an unverified handle, which is impersonation with our styling on it", () => {
    // Nothing but the OAuth callback writes x_handle, so this should be
    // unreachable. It is asserted anyway because the cost of being wrong is
    // somebody wearing a founder's handle on a page we rendered.
    const claimed = row({x_handle: "elonmusk", x_verified: false, x_followers: 200_000_000});
    assert.equal(visibleTo(claimed).x_handle, null);
    assert.equal(visibleTo(claimed).x_followers, null);
  });

  it("🔴 HIDES a verified handle on a private profile, which reverses this test", () => {
    // This asserted the opposite and its reason was "private hides the
    // aggregation, not the identity". That is the model that was replaced: the
    // aggregation is public on chain and could never be hidden, and the identity
    // is the only thing that could. An X handle NAMES A REAL ACCOUNT, so it is
    // the single strongest wallet-to-person link on the page and the first thing
    // private has to take away.
    const hidden = row({
      address: "0x1111111111111111111111111111111111111111",
      is_private: true,
      x_handle: "argus",
      x_verified: true,
      x_followers: 1234,
    });
    const v = visibleTo(hidden);
    assert.equal(v.x_handle, null);
    assert.equal(v.x_followers, null);
    // And the holdings that used to be hidden are shown, because they are public.
    assert.equal(v.showPositions, true);

    // The owner still sees their own.
    const own = visibleTo(hidden, "0x1111111111111111111111111111111111111111");
    assert.equal(own.x_handle, "argus");
    assert.equal(own.x_followers, 1234);
  });

  it("reports no followers rather than zero when the count is unknown", () => {
    assert.equal(visibleTo(row({x_handle: "argus", x_verified: true})).x_followers, null);
  });

  it("reports no name and no face rather than inventing them", () => {
    // The caller resolves `deriveUsername` and `avatarSrc`; this module has no
    // avatar table and no gateway and must not pretend to.
    const v = visibleTo(null);
    assert.equal(v.username, null);
    assert.equal(v.avatar_url, null);
    assert.equal(v.bio, "");
  });
});

/*//////////////////////////////////////////////////////////////////////////
    WHICH BACKEND
//////////////////////////////////////////////////////////////////////////*/

describe("the backend is chosen from the environment and reported", () => {
  it("takes supabase when both variables are set", () => {
    const c = chooseDriver({SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k"});
    assert.equal(c.driver, "supabase");
    assert.equal(c.note, null);
  });

  it("trims the trailing slash, because every path is joined with one", () => {
    const c = chooseDriver({SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "k"});
    assert.equal(c.driver === "supabase" && c.url, "https://x.supabase.co");
  });

  it("falls back to a file when neither is set", () => {
    const c = chooseDriver({});
    assert.equal(c.driver, "file");
    assert.equal(c.note, null);
  });

  it("says so when exactly one is set", () => {
    // 🔴 The silent failure this closes: a half-configured Supabase works
    // perfectly in dev on a JSON file and loses every profile on the next
    // deploy, with nothing on screen having said a word.
    const half = chooseDriver({SUPABASE_URL: "https://x.supabase.co"});
    assert.equal(half.driver, "file");
    assert.match(half.note ?? "", /SUPABASE_SERVICE_ROLE_KEY/);

    const other = chooseDriver({SUPABASE_SERVICE_ROLE_KEY: "k"});
    assert.equal(other.driver, "file");
    assert.match(other.note ?? "", /SUPABASE_URL/);
  });

  it("treats whitespace as unset", () => {
    const c = chooseDriver({SUPABASE_URL: "  ", SUPABASE_SERVICE_ROLE_KEY: "  "});
    assert.equal(c.driver, "file");
    assert.equal(c.note, null);
  });

  it("tells a user which kind of saved they got", () => {
    // "Saved" is not one fact, and a file beside a dev server is not a database.
    const db = driverNote({driver: "supabase", url: "u", key: "k", note: null});
    const file = driverNote({driver: "file", dir: ".profiles", note: null});
    assert.notEqual(db, file);
    assert.match(file, /not persisted/i);
  });
});

describe("the suggested name is one firstFreeUsername could actually pick", () => {
  it("offers the derived name when nothing holds it", () => {
    assert.equal(firstFreeUsername("gold-arcadia", new Set()), "gold-arcadia");
  });

  it("🔴 numbers the same way suggestionCandidates guesses it will", () => {
    // The candidate list mirrors a numbering scheme it cannot see. This is the
    // pin: if `firstFreeUsername` ever changes its suffixes, the answer stops
    // being a member of the list and this fails, instead of the form quietly
    // suggesting a name somebody already holds.
    const base = "gold-arcadia";
    const candidates = suggestionCandidates(base);
    for (let taken = 1; taken < SUGGEST_DEPTH; taken++) {
      const held = new Set(candidates.slice(0, taken));
      const answer = firstFreeUsername(base, held);
      assert.ok(answer !== null, `no name at depth ${taken}`);
      assert.ok(candidates.includes(answer), `${answer} is outside the candidate list`);
      assert.equal(answer, candidates[taken]);
    }
  });

  it("asks about the canonical form of the base", () => {
    assert.deepEqual(suggestionCandidates("  Gold-Arcadia "), suggestionCandidates("gold-arcadia"));
    assert.equal(suggestionCandidates("gold-arcadia").length, SUGGEST_DEPTH);
  });
});

describe("normalizeBio keeps what a bio is allowed to contain", () => {
  it("trims the edges and nothing else", () => {
    assert.equal(normalizeBio("  hi  "), "hi");
    // Newlines survive: a bio is length-prefixed inside the hash and is not on
    // a line of the signed message, so there is nothing for one to forge.
    assert.equal(normalizeBio("one\ntwo"), "one\ntwo");
  });

  it("tolerates absent input", () => {
    assert.equal(normalizeBio(undefined as unknown as string), "");
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE WAY OUT OF THE HYPHEN RULE

    The rule is right and is not under test here; `name.test.ts` owns it. What
    is under test is that a person who hits it is handed a name rather than a
    lecture, that the name is built from THEIR word, and that the offer never
    appears in front of a problem a hyphen would not fix.
//////////////////////////////////////////////////////////////////////////*/

describe("a rejected name is answered with one that works", () => {
  it("keeps the word the person actually typed", () => {
    // 🔴 The whole point. Offering `wishful-cynical` is what the validator's
    // message already does, and it is a name they did not ask for and cannot
    // have. `potato-arc` is the name they asked for, spelled legally.
    const s = hyphenSuggestion("potato");
    assert.equal(s?.suggestion, "potato-arc");
    assert.ok(s!.suggestion.startsWith("potato-"));
  });

  it("offers a name the validator accepts", () => {
    // A suggestion that would be refused on save is worse than none: it moves
    // the dead end one click further away.
    for (const typed of ["potato", "elon", "argus", "a1b2c3", "x".repeat(15)]) {
      const s = hyphenSuggestion(typed);
      assert.ok(s !== null, `no suggestion for ${typed}`);
      assert.equal(usernameError(s!.suggestion), null, `${s!.suggestion} would be refused`);
    }
  });

  it("normalises before it builds", () => {
    assert.equal(hyphenSuggestion("  POTATO  ")?.suggestion, "potato-arc");
  });

  it("is stable, so the offer does not dance while somebody reads it", () => {
    assert.equal(hyphenSuggestion("potato")?.suggestion, hyphenSuggestion("potato")?.suggestion);
  });
});

describe("the offer is absent whenever a hyphen is not the answer", () => {
  it("says nothing about a name that is already valid", () => {
    assert.equal(hyphenSuggestion("gold-arcadia"), null);
  });

  it("says nothing when the name is too short", () => {
    // The message on screen is "At least 3 characters." Answering that with a
    // suffix answers a question nobody asked.
    assert.equal(hyphenSuggestion("ab"), null);
    assert.equal(hyphenSuggestion(""), null);
  });

  it("says nothing when the characters are the problem", () => {
    // 🔴 No character rules are re-implemented here. A poisoned stem poisons
    // every candidate, `firstFreeUsername` refuses each one, and the loop falls
    // out with nothing. This is the test that holds that reasoning up.
    assert.equal(hyphenSuggestion("pot@to"), null);
    assert.equal(hyphenSuggestion("PotÄto"), null);
    assert.equal(hyphenSuggestion("pot ato"), null);
  });

  it("says nothing when the fault is a hyphen already misplaced", () => {
    assert.equal(hyphenSuggestion("-potato"), null);
    assert.equal(hyphenSuggestion("potato-"), null);
    assert.equal(hyphenSuggestion("pot--ato"), null);
  });

  it("says nothing when no suffix could fit", () => {
    // There is no room for "-arc" past the ceiling, and the honest answer is the
    // plain error rather than a truncated name. A shortened name is a DIFFERENT
    // identity, which name.ts refuses to invent.
    //
    // 🔴 DERIVED FROM USERNAME_MAX, NOT TYPED. This test hardcoded 20 and went
    // red when the ceiling moved to 24 for the three-part derivation - which is
    // the test rotting rather than the code breaking, because its subject is
    // "one character too many", not "twenty-one characters". `-arc` is 4, so the
    // longest name that can still take it is USERNAME_MAX - 4.
    const fits = USERNAME_MAX - 4;
    assert.equal(hyphenSuggestion("a".repeat(USERNAME_MAX)), null, "at the ceiling");
    assert.equal(hyphenSuggestion("a".repeat(fits + 1)), null, `${fits + 1} + '-arc' overflows`);
    assert.equal(hyphenSuggestion("a".repeat(fits))?.suggestion, `${"a".repeat(fits)}-arc`);
  });

  it("🔴 says nothing to a wallet that has PROVED the handle", () => {
    // The un-hyphenated half is reserved FOR its owner, and once they have
    // proved it `usernameError` returns null. Offering them `potato-arc` at
    // that moment would be talking them out of the name they just earned.
    assert.equal(hyphenSuggestion("potato", new Set(), "potato"), null);
    assert.equal(hyphenSuggestion("potato", new Set(), "PoTaTo"), null, "casing is not identity");
    // Proving one handle does not unlock a different name.
    assert.equal(hyphenSuggestion("tomato", new Set(), "potato")?.suggestion, "tomato-arc");
  });
});

describe("the offer avoids names that are already held", () => {
  it("moves to another word rather than to a number", () => {
    // 🔴 `potato-ark` is a name. `potato-arc2` is a queue ticket. Every noun is
    // tried before the numbering is allowed to run.
    const s = hyphenSuggestion("potato", new Set(["potato-arc"]));
    assert.equal(s?.suggestion, "potato-ark");
  });

  it("walks past several taken words", () => {
    const s = hyphenSuggestion("potato", new Set(["potato-arc", "potato-ark", "potato-arch"]));
    assert.equal(s?.suggestion, "potato-barc");
  });

  it("numbers only when every word is gone", () => {
    const all = new Set(USERNAME_NOUNS.map((n) => `potato-${n}`));
    const s = hyphenSuggestion("potato", all);
    assert.equal(s?.suggestion, "potato-arc2");
  });

  it("does not care how the taken set is cased", () => {
    assert.equal(hyphenSuggestion("potato", new Set(["POTATO-ARC"]))?.suggestion, "potato-ark");
  });

  it("accepts a predicate as well as a set", () => {
    const s = hyphenSuggestion("potato", (n) => n === "potato-arc");
    assert.equal(s?.suggestion, "potato-ark");
  });
});

describe("the line above the offer says who the name is being held for", () => {
  it("names the X account when X could actually issue that handle", () => {
    const s = hyphenSuggestion("potato")!;
    assert.equal(s.reservedFor, "potato");
    assert.equal(hyphenHint(s), "Reserved for @potato on X. Connect X to claim it.");
  });

  it("🔴 names no account when X could not issue one", () => {
    // X handles stop at 15 characters, so a 16 character name is reserved by
    // the blanket rule and by nothing else. Saying "reserved for @aaaa...aaaa
    // on X" would be inventing an account that cannot exist to make a sentence
    // read better, which is the one thing this codebase will not do.
    const s = hyphenSuggestion("a".repeat(16))!;
    assert.equal(s.reservedFor, null);
    assert.equal(hyphenHint(s), "Names without a hyphen are reserved for X handles.");
  });

  it("puts the boundary exactly at 15", () => {
    assert.equal(hyphenSuggestion("a".repeat(15))!.reservedFor, "a".repeat(15));
    assert.equal(hyphenSuggestion("a".repeat(16))!.reservedFor, null);
  });

  it("says reserved rather than refused, because they can still have it", () => {
    // Wording that implied "you cannot have this" would be more absolute than
    // the rule: connecting X is the way through, and the line has to say so.
    const line = hyphenHint(hyphenSuggestion("potato")!);
    assert.match(line, /Reserved/);
    assert.match(line, /Connect X/);
    assert.ok(!/cannot|not allowed|forbidden/i.test(line));
  });

  it("stays on one line, in both shapes", () => {
    // House rule: one short line per state, no paragraphs.
    for (const typed of ["potato", "a".repeat(16)]) {
      const line = hyphenHint(hyphenSuggestion(typed)!);
      assert.ok(line.length <= 80, `${line.length} chars: ${line}`);
      assert.ok(!line.includes("\n"));
      assert.ok(!/—|--/.test(line), "no em dashes or double hyphens");
    }
  });
});
