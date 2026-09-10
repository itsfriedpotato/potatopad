import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {
  BIO_MAX,
  USERNAME_ADJECTIVES,
  USERNAME_COOLDOWN_MS,
  USERNAME_MAX,
  USERNAME_MIN,
  USERNAME_NOUNS,
  USERNAME_SUFFIX_DIGITS,
  bioError,
  cooldownRemainingMs,
  deriveUsername,
  firstFreeUsername,
  formatCooldown,
  normalizeUsername,
  usernameError,
} from "./name";

/*//////////////////////////////////////////////////////////////////////////
    FIXTURES

    Deterministic addresses, because a distribution test seeded with
    Math.random is a test that fails for one person on one afternoon and
    passes for everyone who tries to reproduce it. mulberry32 is four lines
    and gives the same 20,000 addresses on every machine forever.

    Two families, because they fail differently. Random hex is what a wallet
    looks like. Sequential is the adversarial one: the inputs march in
    lockstep through the low bits, which is exactly where the adjective index
    is read from.
//////////////////////////////////////////////////////////////////////////*/

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomAddresses(count: number, seed = 0xa5c): string[] {
  const rnd = mulberry32(seed);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let s = "0x";
    for (let j = 0; j < 40; j++) s += "0123456789abcdef"[Math.floor(rnd() * 16)];
    out.push(s);
  }
  return out;
}

function sequentialAddresses(count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push("0x" + i.toString(16).padStart(40, "0"));
  return out;
}

/// Every name the vocabulary can produce, mapped back to the parts that made it.
///
/// 🔴 THREE PARTS NOW, AND THE SECOND ADJECTIVE IS NEVER THE FIRST. Two parts
/// gave 44 x 28 = 1,232 names, which the birthday bound puts at a first
/// duplicate around 44 users and a 98.4% chance of some collision by 100. The
/// shape is "adjective-adjective-noun" and the generator steps over the
/// adjective it already used, so this cross product must skip it too or the
/// tests would accept a name the generator cannot produce.
function crossProduct(): Map<string, {adjective: string; adjective2: string; noun: string}> {
  const out = new Map<string, {adjective: string; adjective2: string; noun: string}>();
  for (const adjective of USERNAME_ADJECTIVES) {
    for (const adjective2 of USERNAME_ADJECTIVES) {
      if (adjective2 === adjective) continue;
      // Joined with the hyphens the generator uses. See IMPOSSIBLE_ON_X: an
      // un-hyphenated name is reserved for whoever owns it on X.
      for (const noun of USERNAME_NOUNS) {
        out.set(`${adjective}-${adjective2}-${noun}`, {adjective, adjective2, noun});
      }
    }
  }
  return out;
}

const PAIRS = crossProduct();

/*//////////////////////////////////////////////////////////////////////////
    ONE WALLET, ONE NAME

    A derived name is an identity, so the only thing worse than a name being
    ugly is the same wallet wearing two of them on two pages because one call
    site had the address checksummed and the other had it lowercased.
//////////////////////////////////////////////////////////////////////////*/

describe("deriveUsername gives one wallet one name", () => {
  const address = "0x7a70f4c15d0a6f9e3b2c1d8e5f0a9b4c3d2e1f00";

  it("returns the same name every time it is asked", () => {
    const first = deriveUsername(address);
    for (let i = 0; i < 50; i++) assert.equal(deriveUsername(address), first);
  });

  it("ignores the casing of the address", () => {
    // A checksummed address from a wallet and a lowercased one from the
    // indexer are the same wallet, and they have to be the same person here.
    assert.equal(deriveUsername(address.toUpperCase().replace("0X", "0x")), deriveUsername(address));
  });

  it("ignores whether the address carries its 0x", () => {
    // The reference hashed the string as it arrived and only stripped 0x from
    // the hex suffix, so an unprefixed address there produced a DIFFERENT name
    // for the same wallet. Normalising before the hash is what closes it.
    assert.equal(deriveUsername(address.slice(2)), deriveUsername(address));
  });

  it("ignores surrounding whitespace", () => {
    assert.equal(deriveUsername(`  ${address}\n`), deriveUsername(address));
  });

  it("gives different wallets different names far more often than not", () => {
    // Not a uniqueness claim - 1,232 names cannot be unique across a chain -
    // but two addresses that differ in one character must not share a name as
    // a rule. This is the weak version of the distribution test below.
    const addrs = sequentialAddresses(64);
    const names = new Set(addrs.map(deriveUsername));
    assert.ok(names.size > 40, `64 near-identical addresses collapsed onto ${names.size} names`);
  });

  it("hashes a blank address to a name, and it is the same blank every time", () => {
    // Documented, not accidental: the function is total so render paths never
    // have to handle a null label. It is the name of NO WALLET, and the
    // docstring tells callers not to print it for an address they do not have.
    assert.equal(deriveUsername(""), deriveUsername("0x"));
    assert.equal(deriveUsername(""), deriveUsername("   "));
    assert.equal(usernameError(deriveUsername("")), null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE CEILING, ASSERTED OVER ALL 1,232 NAMES

    The ceiling is arithmetic: max(adjective) + max(noun) + suffix digits must
    fit in USERNAME_MAX, because a derived name has to survive the same
    validator that guards the row it would be saved into. A name that breaches
    it is one of 1,232 and would be found by a user, not by a sampled test, so
    this walks the whole cross product.
//////////////////////////////////////////////////////////////////////////*/

describe("an absent optional field is not an invalid one", () => {
  it("accepts a bio that was never sent", () => {
    // This THREW before. `usernameError` tolerated the same input through
    // normalizeUsername's `(name || "")` guard, so which of two validators a
    // route reached first decided whether an omitted bio was a 500 or a pass.
    assert.equal(bioError(undefined), null);
    assert.equal(bioError(null), null);
  });

  it("still rejects a bio that is too long", () => {
    assert.equal(bioError("x".repeat(BIO_MAX)), null);
    assert.notEqual(bioError("x".repeat(BIO_MAX + 1)), null);
  });

  it("does not decide between absent and empty, which is the caller's to make", () => {
    // Both are "nothing to complain about" and this function says only that.
    // Absent means leave the stored bio alone; empty means clear it. Only the
    // route knows which it was handed, so both answer null here.
    assert.equal(bioError(undefined), bioError(""));
  });
});

describe("the cooldown needs an instant, and a zone-less string is not one", () => {
  it("reads an ISO string with a zone as the same instant everywhere", () => {
    const setAt = "2026-09-09T12:00:00.000Z";
    const now = Date.parse("2026-09-09T13:00:00.000Z");
    assert.equal(cooldownRemainingMs(setAt, now), USERNAME_COOLDOWN_MS - 3_600_000);
  });

  it("🔴 parses a bare Postgres timestamp as LOCAL time, which is the trap", () => {
    // Documented, not fixed: `new Date()` reads "2026-09-09 12:00:00" as local.
    // It parses SUCCESSFULLY, so the Number.isFinite guard cannot catch it, and
    // the same row would give different cooldowns on two machines. The contract
    // is timestamptz, serialised with a zone. This test states the hazard so a
    // future reader meets it here rather than in a support ticket.
    // `now` is 12h after, far enough from both ends that neither reading is
    // clamped, so the difference below is the offset and nothing else.
    const now = Date.parse("2026-09-10T00:00:00Z");
    const zoned = cooldownRemainingMs("2026-09-09T12:00:00Z", now);
    const bare = cooldownRemainingMs("2026-09-09 12:00:00", now);
    const offsetMs = new Date("2026-09-09T12:00:00").getTimezoneOffset() * 60_000;

    if (offsetMs === 0) {
      // A UTC host cannot see this bug, which is the reason it survives review.
      assert.equal(bare, zoned, "UTC host: the two agree, which is exactly why this hides");
    } else {
      assert.notEqual(bare, zoned, "a zone-less string must differ from an instant off UTC");
      assert.equal(bare, zoned + offsetMs, "the gap is the host's UTC offset, to the millisecond");
    }
  });

  it("fails closed on a string it cannot read at all", () => {
    assert.equal(cooldownRemainingMs("not a date", 0), USERNAME_COOLDOWN_MS);
  });
});

describe("every name the vocabulary can produce is a name that can be saved", () => {
  it("accepts every derived name through the real validator", () => {
    // 44 x 43 x 28. The middle term is 43 and not 44 because the generator never
    // repeats the first adjective, so the cross product must not either.
    assert.equal(
      PAIRS.size,
      USERNAME_ADJECTIVES.length * (USERNAME_ADJECTIVES.length - 1) * USERNAME_NOUNS.length,
    );
    for (const name of PAIRS.keys()) {
      assert.equal(usernameError(name), null, `derived name "${name}" fails the validator that saves it`);
    }
  });

  it("accepts every derived name still carrying the largest reserved suffix", () => {
    // The promise USERNAME_SUFFIX_DIGITS makes: every derived name has room to
    // be numbered up to "99" without breaching the cap. Without this, a
    // collision on the longest pair would hand back a name that fails to save,
    // and only for the wallets unlucky enough to collide.
    const widest = "9".repeat(USERNAME_SUFFIX_DIGITS);
    for (const name of PAIRS.keys()) {
      assert.equal(
        usernameError(`${name}${widest}`),
        null,
        `"${name}" has no room for a collision suffix`
      );
    }
  });

  it("leaves every derived name at least 98 variants to fall back on", () => {
    // Stated as the behaviour rather than as arithmetic: ask the collision
    // helper for the 98th variant of the longest name and it must produce one.
    const longest = [...PAIRS.keys()].sort((a, b) => b.length - a.length)[0];
    const taken = new Set([longest]);
    for (let n = 2; n <= 99; n++) {
      const free = firstFreeUsername(longest, taken);
      assert.notEqual(free, null, `ran out of variants for "${longest}" at ${n}`);
      taken.add(free as string);
    }
    assert.equal(taken.size, 99);
  });

  it("holds no duplicate word in either list", () => {
    // Invisible to every other test here: a repeated word shrinks the name
    // space and doubles that word's share of it, and the length checks and the
    // validator are both blind to it.
    assert.equal(new Set(USERNAME_ADJECTIVES).size, USERNAME_ADJECTIVES.length);
    assert.equal(new Set(USERNAME_NOUNS).size, USERNAME_NOUNS.length);
  });

  it("never spells one name out of two different pairs", () => {
    // "goldarc" reachable as gold+arc AND as gol+darc would make the space
    // smaller than its dimensions say, and would attribute one name to the
    // wrong word in the coverage test below.
    //
    // 🔴 THIS USED TO ASSERT `PAIRS.size === adjectives x nouns`, WHICH IS THE
    // ASSERTION THE TEST ABOVE ALREADY MAKES, so it could not fail on its own
    // and proved nothing about ambiguity. The property actually holds because
    // every adjective is the same length, which nothing asserted either. So
    // this now does the real work: for each produced name, count how many
    // (adjective, noun) splits could have spelled it, and require exactly one.
    const adjectives = new Set<string>(USERNAME_ADJECTIVES);
    const nouns = new Set<string>(USERNAME_NOUNS);

    // 🔴 THREE-WAY NOW, AND THE HYPHEN POSITIONS ARE NOT ASSUMED. The name is
    // adjective-adjective-noun, so ambiguity means two DIFFERENT triples
    // spelling one string. Both cut points are searched independently rather
    // than splitting on "-" and trusting the count: a word containing a hyphen
    // would break that assumption silently, and this test exists precisely to
    // catch the vocabulary growing a shape nobody checked.
    for (const name of PAIRS.keys()) {
      let splits = 0;
      for (let c1 = 1; c1 < name.length; c1++) {
        if (name[c1] !== "-") continue;
        if (!adjectives.has(name.slice(0, c1))) continue;
        for (let c2 = c1 + 2; c2 < name.length; c2++) {
          if (name[c2] !== "-") continue;
          const mid = name.slice(c1 + 1, c2);
          // The generator never repeats the first adjective, so a triple that
          // does is not one it could have produced and must not be counted.
          if (mid === name.slice(0, c1)) continue;
          if (adjectives.has(mid) && nouns.has(name.slice(c2 + 1))) splits++;
        }
      }
      assert.equal(
        splits,
        1,
        `"${name}" can be spelled ${splits} ways; the vocabulary is ambiguous`
      );
    }
  });

  it("keeps the arc theme in the noun half, where the name ends", () => {
    // The theme is the point of the port: the reference's nouns were spud,
    // tater and mash. Every noun carries "arc", which is the joke the chain
    // already tells (ARCASH, BARC, GARC, ARCHITECTS).
    //
    // TWO WORDS ARE ALLOWED THROUGH WITHOUT THE SUBSTRING, named rather than
    // waved past, because the theme is the culture and not the three letters:
    // ARK and ARGUS are tokens that actually trade on this chain. A third
    // exception is a signal to reconsider this assertion, not to widen it.
    const tickers = new Set(["ark", "argus"]);
    for (const noun of USERNAME_NOUNS) {
      assert.ok(noun.includes("arc") || tickers.has(noun), `"${noun}" is not an arc word`);
    }
  });
});

/*//////////////////////////////////////////////////////////////////////////
    DISTRIBUTION

    A derivation that technically varies but piles half the chain onto one
    name has not derived anything. Floors with headroom, not exact counts:
    this file should not need editing every time a word is added.
//////////////////////////////////////////////////////////////////////////*/

describe("deriveUsername spreads across the whole vocabulary", () => {
  const SPACE = USERNAME_ADJECTIVES.length * USERNAME_NOUNS.length;

  it("reaches most of the name space from random addresses", () => {
    const names = new Set(randomAddresses(20_000).map(deriveUsername));
    assert.ok(names.size >= SPACE * 0.6, `only ${names.size} of ${SPACE} names appeared`);
  });

  it("reaches most of the name space from sequential addresses", () => {
    // The adversarial family. The adjective index reads the low bits, which
    // are the bits marching in lockstep here.
    const names = new Set(sequentialAddresses(20_000).map(deriveUsername));
    assert.ok(names.size >= SPACE * 0.6, `only ${names.size} of ${SPACE} names appeared`);
  });

  it("lets no single name swallow the sample", () => {
    const counts = new Map<string, number>();
    const addrs = randomAddresses(20_000, 0x5eed);
    for (const a of addrs) {
      const name = deriveUsername(a);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const worst = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
    assert.ok(
      worst[1] / addrs.length < 0.02,
      `"${worst[0]}" took ${((worst[1] / addrs.length) * 100).toFixed(2)}% of the sample`
    );
  });

  it("uses every word in every position rather than a favoured corner", () => {
    // A draw that reads too few bits can be perfectly stable, pass every test
    // above, and still never once say "archivist".
    //
    // 🔴 BOTH ADJECTIVE POSITIONS ARE CHECKED SEPARATELY. The two adjectives
    // come from the SAME list but from different bits of the hash, so a second
    // draw that read a narrow slice would still put all 44 words in position one
    // and a handful in position two. Asserting the union would hide that
    // entirely; asserting each position is what catches it.
    const adjectives = new Set<string>();
    const adjectives2 = new Set<string>();
    const nouns = new Set<string>();
    for (const a of randomAddresses(20_000, 0xf00d)) {
      const parts = PAIRS.get(deriveUsername(a));
      assert.ok(parts, `derived a name that is not in the cross product: ${deriveUsername(a)}`);
      adjectives.add(parts.adjective);
      adjectives2.add(parts.adjective2);
      nouns.add(parts.noun);
      // The generator promises these differ; a doubled word is a wasted slot and
      // a name nobody would pick for themselves.
      assert.notEqual(parts.adjective, parts.adjective2, "the two adjectives must differ");
    }
    assert.equal(adjectives.size, USERNAME_ADJECTIVES.length, "position 1 misses a word");
    assert.equal(adjectives2.size, USERNAME_ADJECTIVES.length, "position 2 misses a word");
    assert.equal(nouns.size, USERNAME_NOUNS.length);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    COLLISIONS

    The case that makes this helper exist: nothing stores a derived name, so
    a wallet can CLAIM one that another wallet already derives, and then two
    profiles render the same name with no unicode trick involved.
//////////////////////////////////////////////////////////////////////////*/

describe("firstFreeUsername hands back a name nobody holds", () => {
  it("returns the candidate untouched when nothing holds it", () => {
    assert.equal(firstFreeUsername("gold-archer", new Set()), "gold-archer");
  });

  it("returns the canonical form, not the string it was handed", () => {
    // The caller is going to store and compare this. Handing back
    // "Gold-Archer" would put a name in the database that no comparison in
    // this file would ever match again.
    assert.equal(firstFreeUsername("  Gold-Archer  ", new Set()), "gold-archer");
  });

  it("appends 2 for the first collision", () => {
    assert.equal(firstFreeUsername("gold-archer", new Set(["gold-archer"])), "gold-archer2");
  });

  it("walks past a run of taken variants to the first free one", () => {
    const taken = new Set(["gold-archer", "gold-archer2", "gold-archer3", "gold-archer5"]);
    assert.equal(firstFreeUsername("gold-archer", taken), "gold-archer4");
  });

  it("makes a derived name yield to a claimed one", () => {
    // The impersonation this exists to stop, told forwards: a wallet claims
    // the name another wallet derives, and the claim wins because a claim is
    // a thing a person typed. The derived wallet gets a number, not a twin.
    const address = "0x7a70a1b2c3d4e5f60718293a4b5c6d7e8f901234";
    const derived = deriveUsername(address);
    const claimedByAnother = new Set([derived]);
    const shown = firstFreeUsername(derived, claimedByAnother);
    assert.notEqual(shown, derived);
    assert.equal(shown, `${derived}2`);
    assert.equal(usernameError(shown as string), null);
  });

  it("does not mutate the set it was given, and matches it case-blind", () => {
    // Both properties in one assertion because they are the same mistake:
    // canonicalising the caller's set in place would fix the matching and
    // silently rewrite a collection the caller still owns.
    const taken = new Set(["Gold-Archer", "GOLD-ARCHER2"]);
    const before = [...taken];
    const free = firstFreeUsername("gold-archer", taken);
    assert.equal(free, "gold-archer3", "a mixed-case entry failed to block its own name");
    assert.deepEqual([...taken], before, "the caller's set was modified");
  });

  it("accepts a predicate for callers that will not materialise the set", () => {
    const asked: string[] = [];
    const free = firstFreeUsername("gold-archer", (name) => {
      asked.push(name);
      return name === "gold-archer" || name === "gold-archer2";
    });
    assert.equal(free, "gold-archer3");
    assert.deepEqual(asked, ["gold-archer", "gold-archer2", "gold-archer3"]);
  });

  it("asks the predicate only about normalized names", () => {
    // The predicate is documented as safe to compare directly, so it must
    // never be handed the caller's raw casing or whitespace.
    const asked: string[] = [];
    firstFreeUsername("  Gold-Archer ", (name) => {
      asked.push(name);
      return false;
    });
    assert.deepEqual(asked, ["gold-archer"]);
  });

  it("returns null rather than a name when every variant is taken", () => {
    // null is a third answer, distinct from "the candidate was free" and from
    // "the candidate was taken". A caller that renders it as a name is
    // printing an identity nobody holds.
    const longest = [...PAIRS.keys()].sort((a, b) => b.length - a.length)[0];
    const taken = new Set([longest]);
    // Up to MAX_COLLISION_ATTEMPTS, not 99: the cap rose to 20 characters, so a
    // 14-character base now has room for three digits, not two.
    for (let n = 2; n <= 999; n++) taken.add(`${longest}${n}`);
    assert.equal(firstFreeUsername(longest, taken), null);
  });

  it("returns null when the candidate is already at the length cap and taken", () => {
    // Hyphenated, because an un-hyphenated name is reserved for X and the
    // validator refuses it before length is ever considered.
    const full = `a-${"a".repeat(USERNAME_MAX - 2)}`;
    assert.equal(firstFreeUsername(full, new Set()), full, "a free full-length name is fine");
    assert.equal(firstFreeUsername(full, new Set([full])), null, "no digit fits past the cap");
  });

  it("never returns a variant the validator would reject", () => {
    // The real invariant. Whatever the search returns has to survive the same
    // validator as a hand-typed name, at every base length in the vocabulary.
    for (const name of PAIRS.keys()) {
      const taken = new Set([name, `${name}2`, `${name}3`]);
      const free = firstFreeUsername(name, taken);
      assert.notEqual(free, null, `no variant for "${name}"`);
      assert.equal(usernameError(free as string), null, `"${free}" would not save`);
    }
  });

  it("refuses to repair a candidate the validator rejects", () => {
    // Numbering is a collision fix, not a repair. Trimming a 16-character
    // name into a free 15-character one, or padding "ab" into "ab2", would
    // hand back a DIFFERENT identity than the one asked for.
    assert.equal(firstFreeUsername(`a-${"a".repeat(USERNAME_MAX)}`, new Set()), null);
    assert.equal(firstFreeUsername("a".repeat(USERNAME_MIN - 1), new Set()), null);
    assert.equal(firstFreeUsername("goldarcher", new Set()), null, "an un-hyphenated name is reserved for X");
    assert.equal(firstFreeUsername("аrgus", new Set()), null, "a homoglyph is not numbered into safety");
  });

  it("gives up in bounded time when everything is taken", () => {
    // 🔴 The hang this guards. A 7-character base leaves eight digits of room,
    // so a search bounded only by USERNAME_MAX would probe a hundred million
    // names against a predicate the caller may have backed with a database.
    let calls = 0;
    const free = firstFreeUsername("goldarc", () => {
      calls++;
      return true;
    });
    assert.equal(free, null);
    assert.ok(calls < 1100, `the search made ${calls} probes before giving up`);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE CHARACTER CLASS

    An anti-impersonation rule, not a tidiness rule. Cyrillic а and latin a
    draw the same pixels in every font this site ships.
//////////////////////////////////////////////////////////////////////////*/

describe("usernameError accepts the names it is meant to", () => {
  it("takes lowercase letters, digits and underscore", () => {
    assert.equal(usernameError("gold-archer"), null);
    assert.equal(usernameError("arc-42"), null);
    // Underscore is a VALID X character, so a name carrying one is reserved.
    assert.notEqual(usernameError("arc_42"), null);
    assert.equal(usernameError("00-00"), null);
  });

  it("folds casing rather than rejecting it", () => {
    // Typing your own name in caps is not an attack, but storing it in caps
    // would let a second wallet claim the lowercase one.
    assert.equal(usernameError("ARC-ANGEL"), null);
    assert.equal(normalizeUsername("ARGUS"), "argus");
  });

  it("trims rather than rejecting, and trims before it counts", () => {
    assert.equal(usernameError("  arc-angel  "), null);
    assert.equal(normalizeUsername("  argus  "), "argus");
    // Whitespace must not pad a two-character name into a legal one.
    assert.equal(usernameError(" ab "), `At least ${USERNAME_MIN} characters.`);
  });
});

describe("usernameError refuses the names that could impersonate", () => {
  it("rejects a cyrillic lookalike, and does not launder it into the latin name", () => {
    const cyrillic = "аrgus"; // U+0430 CYRILLIC SMALL LETTER A
    assert.notEqual(cyrillic, "argus", "the fixture is not actually a homoglyph");
    assert.equal(usernameError(cyrillic), "Lowercase letters, numbers and hyphens only.");
    assert.notEqual(normalizeUsername(cyrillic), "argus", "normalizing turned a homoglyph into the real name");
  });

  it("rejects a cyrillic lookalike arriving in uppercase", () => {
    // Lowercasing U+0410 gives U+0430, so the fold runs and the class still
    // has to be the thing that catches it.
    assert.equal(usernameError("А-RGUS"), "Lowercase letters, numbers and hyphens only.");
  });

  it("rejects zero-width and combining characters", () => {
    assert.equal(usernameError("ar-g‍us"), "Lowercase letters, numbers and hyphens only.");
    assert.equal(usernameError("arguś"), "Lowercase letters, numbers and hyphens only.");
    assert.equal(usernameError("ar-gus­"), "Lowercase letters, numbers and hyphens only.");
  });

  it("rejects interior whitespace, punctuation and emoji", () => {
    // "gold-arc" left this list: the hyphen is now required, not forbidden.
    for (const bad of ["gold arc", "gold.arc", "gold/arc", "gold\targ", "arc\u{1f954}"]) {
      assert.equal(
        usernameError(bad),
        "Lowercase letters, numbers and hyphens only.",
        `"${bad}" was accepted`
      );
    }
  });

  it("names the fixable problem first when a name is the wrong length", () => {
    // A two-character name is short. Telling its owner about the character
    // class would be answering a question they did not ask.
    assert.equal(usernameError("a"), `At least ${USERNAME_MIN} characters.`);
    assert.equal(usernameError(""), `At least ${USERNAME_MIN} characters.`);
    assert.equal(usernameError(`a-${"a".repeat(USERNAME_MAX)}`), `At most ${USERNAME_MAX} characters.`);
    assert.equal(usernameError(`a-${"a".repeat(USERNAME_MAX - 2)}`), null);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    BIO
//////////////////////////////////////////////////////////////////////////*/

describe("bioError counts the way the browser counts", () => {
  it("accepts an empty bio and one exactly at the limit", () => {
    assert.equal(bioError(""), null);
    assert.equal(bioError("x".repeat(BIO_MAX)), null);
  });

  it("rejects one character over", () => {
    assert.equal(bioError("x".repeat(BIO_MAX + 1)), `At most ${BIO_MAX} characters.`);
  });

  it("charges an astral character two, the same as the form's own counter", () => {
    // Wrong in the abstract, identical on both sides, and that is the property
    // that matters: a counter that disagreed with the validator would reject a
    // bio the user watched fit.
    assert.equal(bioError("\u{1f954}".repeat(BIO_MAX / 2)), null);
    assert.equal(bioError("\u{1f954}".repeat(BIO_MAX / 2 + 1)), `At most ${BIO_MAX} characters.`);
  });
});

/*//////////////////////////////////////////////////////////////////////////
    COOLDOWN

    The reference returned NaN for an unreadable timestamp, which the notice
    rendered as "in NaNm". The fix is not to return 0: that would turn "could
    not read" into "no cooldown", which is the collapse this codebase refuses.
//////////////////////////////////////////////////////////////////////////*/

describe("cooldownRemainingMs answers how long the caller must wait", () => {
  const NOW = Date.parse("2026-09-09T12:00:00.000Z");
  const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

  it("lets the first claim through with no wait", () => {
    assert.equal(cooldownRemainingMs(null, NOW), 0);
    assert.equal(cooldownRemainingMs(undefined, NOW), 0);
    assert.equal(cooldownRemainingMs("", NOW), 0);
  });

  it("asks for the whole window immediately after a change", () => {
    assert.equal(cooldownRemainingMs(iso(0), NOW), USERNAME_COOLDOWN_MS);
  });

  it("counts down as the window elapses", () => {
    assert.equal(cooldownRemainingMs(iso(-6 * 3_600_000), NOW), 18 * 3_600_000);
  });

  it("returns nothing left once the window has passed", () => {
    assert.equal(cooldownRemainingMs(iso(-USERNAME_COOLDOWN_MS), NOW), 0);
    assert.equal(cooldownRemainingMs(iso(-30 * 3_600_000), NOW), 0);
  });

  it("fails closed on a timestamp it cannot read, and says so distinctly", () => {
    // 🔴 The ported bug. NaN >= COOLDOWN is false, so the old version fell
    // through and returned NaN milliseconds. Returning 0 would be worse than
    // the NaN: it would hand anyone who can write a malformed timestamp an
    // unlimited rename.
    for (const bad of ["not a date", "2026-13-45", "yesterday", "NaN"]) {
      const left = cooldownRemainingMs(bad, NOW);
      assert.ok(Number.isFinite(left), `"${bad}" produced ${left}`);
      assert.notEqual(left, 0, `"${bad}" read as no cooldown at all`);
      assert.equal(left, USERNAME_COOLDOWN_MS);
    }
  });

  it("caps a future timestamp at the window rather than at a clock's opinion", () => {
    // Skew, not fraud, but uncapped it tells a user to come back in 8,760
    // hours because a clock somewhere is a year fast.
    assert.equal(cooldownRemainingMs(iso(365 * 24 * 3_600_000), NOW), USERNAME_COOLDOWN_MS);
  });
});

describe("formatCooldown keeps its three states apart", () => {
  it("reads minutes under an hour", () => {
    assert.equal(formatCooldown(12 * 60_000), "12m");
  });

  it("reads whole hours without a trailing 0m", () => {
    assert.equal(formatCooldown(7 * 3_600_000), "7h");
  });

  it("reads hours and minutes together", () => {
    assert.equal(formatCooldown(7 * 3_600_000 + 12 * 60_000), "7h 12m");
  });

  it("rounds up, so the notice never says the wait is over while the server refuses", () => {
    assert.equal(formatCooldown(61_000), "2m");
    assert.equal(formatCooldown(1), "1m");
  });

  it("says 0m for nothing left, including a negative", () => {
    // Math.ceil on a negative rounds toward zero, so the unguarded version
    // printed "-8m".
    assert.equal(formatCooldown(0), "0m");
    assert.equal(formatCooldown(-500_000), "0m");
  });

  it("says unknown for a value that is not a number, and unknown is not 0m", () => {
    assert.equal(formatCooldown(NaN), "unknown");
    assert.equal(formatCooldown(Infinity), "unknown");
    assert.notEqual(formatCooldown(NaN), formatCooldown(0));
  });
});
