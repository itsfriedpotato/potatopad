import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {subjectFor} from "../auth/message";
import {USERNAME_COOLDOWN_MS, firstFreeUsername} from "./name";
import {
  applyEdit,
  applyVisibility,
  avatarUrlError,
  chooseDriver,
  driverNote,
  editError,
  normalizeBio,
  profileSubjectValues,
  suggestionCandidates,
  SUGGEST_DEPTH,
  visibilitySubjectValues,
  visibleTo,
  VISIBILITY_TARGET,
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

describe("private hides the launches and keeps the identity", () => {
  const hidden = row({username: "gold-arcadia", avatar_url: `ipfs://${CID}`, is_private: true});

  it("keeps the name and the face", () => {
    // 🔴 A page that hid these would be a 404 wearing a profile. A link has to
    // stay recognisable or privacy has deleted the profile rather than hidden
    // part of it.
    const v = visibleTo(hidden);
    assert.equal(v.username, "gold-arcadia");
    assert.equal(v.avatar_url, `ipfs://${CID}`);
    assert.equal(v.isPrivate, true);
  });

  it("hides the launches from everyone, owner included", () => {
    // 🔴 There is no viewer to make an exception for. The page is server
    // rendered with no session, and revealing the rows client side once a
    // wallet matches would leave the whole list in every visitor's HTML.
    assert.equal(visibleTo(hidden).showLaunches, false);
  });

  it("hides the holdings too, which is the half that is somebody's money", () => {
    assert.equal(visibleTo(hidden).showPositions, false);
  });

  it("shows everything when nothing is hidden", () => {
    assert.equal(visibleTo(row({username: "gold-arcadia"})).showLaunches, true);
    assert.equal(visibleTo(row({username: "gold-arcadia"})).showPositions, true);
    assert.equal(visibleTo(null).showLaunches, true);
    assert.equal(visibleTo(null).showPositions, true);
  });

  it("🔴 refuses to show an unverified handle, which is impersonation with our styling on it", () => {
    // Nothing but the OAuth callback writes x_handle, so this should be
    // unreachable. It is asserted anyway because the cost of being wrong is
    // somebody wearing a founder's handle on a page we rendered.
    const claimed = row({x_handle: "elonmusk", x_verified: false, x_followers: 200_000_000});
    assert.equal(visibleTo(claimed).x_handle, null);
    assert.equal(visibleTo(claimed).x_followers, null);
  });

  it("shows a verified handle even on a private profile", () => {
    // Private hides the aggregation, not the identity. A name and a face people
    // recognise is what makes a private profile a profile rather than a 404.
    const v = visibleTo(row({is_private: true, x_handle: "argus", x_verified: true, x_followers: 1234}));
    assert.equal(v.x_handle, "argus");
    assert.equal(v.x_followers, 1234);
    assert.equal(v.showPositions, false);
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
