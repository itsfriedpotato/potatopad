import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {SET_SIZE, avatarIndex, avatarSrc} from "./assign";

/*//////////////////////////////////////////////////////////////////////////
    THE ASSIGNMENT IS THE ONLY DETERMINISM THE GEMINI SET HAS

    The art is not a function of the address; the CHOICE is. So the properties
    worth testing are the ones an identity needs: the same address always draws
    the same face, different addresses spread across the set rather than piling
    onto one, and an input we cannot use produces nothing rather than quietly
    producing the first face.
//////////////////////////////////////////////////////////////////////////*/

const A = "0xeCe5cA8bf9220718E5727754026757512212cb3c";
const B = "0x0BFFa97f774824e9dA843699aEDd2835cb1b8022";

describe("an address always draws the same face", () => {
  it("is stable across calls", () => {
    assert.equal(avatarIndex(A), avatarIndex(A));
    assert.equal(avatarSrc(A), avatarSrc(A));
  });

  it("does not care about casing, because an address does not", () => {
    // A checksummed address and its lowercase form are the same wallet. If they
    // hashed differently, the nav link and the profile page could disagree
    // about a person's face depending on which one built the URL.
    assert.equal(avatarIndex(A), avatarIndex(A.toLowerCase()));
    assert.equal(avatarIndex(A), avatarIndex(A.toUpperCase().replace("0X", "0x")));
  });

  it("ignores surrounding whitespace", () => {
    assert.equal(avatarIndex(` ${A} `), avatarIndex(A));
  });
});

describe("an unusable address produces nothing, never face zero", () => {
  it("refuses empty, null and undefined", () => {
    // 🔴 THE POINT OF THE NULL. If these returned an index they would all land
    // on the same one, that face would appear far more often than any other,
    // and nobody would ever trace it back to a validation gap.
    assert.equal(avatarIndex(""), null);
    assert.equal(avatarIndex(null), null);
    assert.equal(avatarIndex(undefined), null);
  });

  it("refuses anything that is not a 20-byte hex address", () => {
    assert.equal(avatarIndex("0x123"), null);
    assert.equal(avatarIndex("not an address"), null);
    assert.equal(avatarIndex(`${A}00`), null);
    assert.equal(avatarIndex(A.slice(2)), null, "a missing 0x is not an address");
  });

  it("returns no src when it has no index", () => {
    assert.equal(avatarSrc("0x123"), null);
  });
});

describe("the set is used, not a corner of it", () => {
  it("stays inside the set for every input", () => {
    for (let i = 0; i < 4000; i++) {
      const addr = `0x${i.toString(16).padStart(40, "0")}`;
      const idx = avatarIndex(addr);
      assert.ok(idx !== null && idx >= 0 && idx < SET_SIZE, `${addr} landed outside the set`);
    }
  });

  it("reaches every face, so no art ships unused", () => {
    // A hash that never selects face 31 means one image nobody ever sees. With
    // 4,000 draws over 48 faces the expected count per face is ~83, so a face
    // at zero is a real defect and not thin sampling.
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      seen.add(avatarIndex(`0x${i.toString(16).padStart(40, "0")}`)!);
    }
    assert.equal(seen.size, SET_SIZE, `only ${seen.size} of ${SET_SIZE} faces are reachable`);
  });

  it("does not pile onto one face", () => {
    // Not a chi-square, deliberately: this is a smoke test for a broken hash,
    // not a randomness proof. A stuck hash puts everything on one index and
    // this catches that; a slightly lumpy one is fine and should not fail CI.
    const counts = new Array(SET_SIZE).fill(0);
    const draws = 4800;
    for (let i = 0; i < draws; i++) {
      counts[avatarIndex(`0x${(i * 7919).toString(16).padStart(40, "0")}`)!]++;
    }
    const expected = draws / SET_SIZE;
    const worst = Math.max(...counts);
    assert.ok(worst < expected * 3, `one face took ${worst} of ${draws}, expected about ${expected}`);
    assert.ok(Math.min(...counts) > 0, "a face was never drawn");
  });
});

describe("every index the hash can produce has a file behind it", () => {
  it("has all 48 images on disk", () => {
    // 🔴 THE FAILURE THIS CATCHES ALREADY HAPPENED. The first generation run
    // came back with 47 of 48: index 36 failed its API call and nothing said
    // so, because a missing file is a 404 on one avatar for a subset of
    // addresses, not an error anywhere. SET_SIZE and the shipped set have to be
    // checked against each other or they drift silently.
    const dir = new URL("../../public/avatars/", import.meta.url);
    const have = new Set(
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      (require("node:fs").readdirSync(dir) as string[])
        .filter((f) => f.startsWith("arc-"))
        .map((f) => Number(f.slice(4, 7)))
    );
    const missing = [];
    for (let i = 0; i < SET_SIZE; i++) if (!have.has(i)) missing.push(i);
    assert.deepEqual(missing, [], `SET_SIZE is ${SET_SIZE} but these have no file`);
  });
});

describe("the src path matches what the generator writes", () => {
  it("zero-pads to three digits", () => {
    // The generator writes arc-000.png through arc-047.png. If the padding here
    // and there ever disagree, EVERY avatar 404s at once, which is the kind of
    // failure that looks like a deploy problem rather than a one-character bug.
    const src = avatarSrc(B)!;
    assert.match(src, /^\/avatars\/arc-\d{3}\.png$/);
  });

  it("never points outside the shipped range", () => {
    for (let i = 0; i < 500; i++) {
      const src = avatarSrc(`0x${i.toString(16).padStart(40, "0")}`)!;
      const n = Number(src.match(/arc-(\d{3})\.png$/)![1]);
      assert.ok(n < SET_SIZE, `${src} is outside the ${SET_SIZE} that ship`);
    }
  });
});
