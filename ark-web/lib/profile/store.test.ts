import {describe, it} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {NONCE_TTL_MS, checkNonce} from "../auth/verify";
import {storeFor} from "./store";
import type {ProfileRow} from "./edit";

/*//////////////////////////////////////////////////////////////////////////
    THE FILE DRIVER, WHICH IS THE ONE ANYBODY CAN RUN

    A temporary directory is not a database and not a chain: every test here is
    a real round trip through the driver the app uses with no credentials, and
    it finishes in milliseconds. The Supabase driver is not exercised, because
    reaching it means an account, and the properties worth pinning are the ones
    the interface demands of BOTH drivers.

    🔴 THE ONE THAT MATTERS IS THE BURN. lib/auth/verify.ts marks single use as
    the property that cannot be simplified away: two requests carrying one nonce
    must not both proceed. The reference implementation it warns about reads the
    row, checks `used`, verifies, and then writes `used = true` unconditionally,
    which holds only while nobody is trying.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x0bffa97f774824e9da843699aedd2835cb1b8022";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "argus-profiles-"));
}

function fileStore(dir: string) {
  return storeFor({driver: "file", dir, note: null});
}

function row(over: Partial<ProfileRow> = {}): ProfileRow {
  const now = new Date().toISOString();
  return {
    address: ALICE,
    username: "gold-arcadia",
    username_set_at: now,
    bio: "hi",
    avatar_url: null,
    x_handle: null,
    x_verified: false,
    x_followers: null,
    is_private: false,
    created_at: now,
    updated_at: now,
    ...over,
  };
}

describe("a profile round trips through a file", () => {
  it("writes and reads one row", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      assert.equal(await s.readProfile(ALICE), null, "an unwritten profile is null, not a stub");
      await s.writeProfile(row());
      const back = await s.readProfile(ALICE);
      assert.equal(back?.username, "gold-arcadia");
      assert.equal(back?.bio, "hi");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("treats a checksummed address and a lowercase one as one profile", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row({address: ALICE.toUpperCase().replace("0X", "0x")}));
      // Two rows for one wallet is two identities, and the second one would be
      // invisible to every path that lowercases.
      assert.notEqual(await s.readProfile(ALICE), null);
      assert.equal((await s.readProfile(ALICE))?.address, ALICE);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("finds a name's holder, whatever case it is asked in", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row());
      assert.equal((await s.readByUsername("gold-arcadia"))?.address, ALICE);
      assert.equal((await s.readByUsername("GOLD-ARCADIA"))?.address, ALICE);
      assert.equal(await s.readByUsername("cold-archive"), null);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("does not report every nameless profile as the holder of nothing", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row({username: null}));
      // An empty lookup must not match a null username, or the first wallet to
      // clear its name would block every future claim.
      assert.equal(await s.readByUsername(""), null);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("finds an X handle's holder, whatever case or @ it is asked with", async () => {
    // 🔴 THE 1:1 RULE RESTS ON THIS. X treats @Argus and @argus as ONE account,
    // so a case-sensitive lookup would answer "free" for a handle somebody holds
    // and link one X account to two profiles. `applyXLink` writes the handle
    // lowercase; this is the read side of the same rule.
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row({x_handle: "arguspad", x_verified: true, x_followers: 4210}));
      assert.equal((await s.readByXHandle("arguspad"))?.address, ALICE);
      assert.equal((await s.readByXHandle("ArgusPad"))?.address, ALICE);
      assert.equal((await s.readByXHandle("@arguspad"))?.address, ALICE);
      assert.equal((await s.readByXHandle("  @ArgusPad  "))?.address, ALICE);
      assert.equal(await s.readByXHandle("someoneelse"), null);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("does not report an unconnected profile as the holder of nothing", async () => {
    // Same trap as the nameless profile above, and the same consequence: the
    // first wallet with no X account would block every future link.
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row({x_handle: null}));
      assert.equal(await s.readByXHandle(""), null);
      assert.equal(await s.readByXHandle("@"), null);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("answers which of a list of names are taken, in one call", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row());
      await s.writeProfile(row({address: BOB, username: "gold-arcadia2"}));
      const taken = await s.takenAmong(["gold-arcadia", "gold-arcadia2", "gold-arcadia3"]);
      assert.deepEqual([...taken].sort(), ["gold-arcadia", "gold-arcadia2"]);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("reports nothing taken when nothing is stored", async () => {
    const dir = tmp();
    try {
      assert.equal((await fileStore(dir).takenAmong(["gold-arcadia"])).size, 0);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("survives a second store pointed at the same directory", async () => {
    const dir = tmp();
    try {
      await fileStore(dir).writeProfile(row());
      // Nothing is held in memory. A restarted dev server reads the same rows.
      assert.equal((await fileStore(dir).readProfile(ALICE))?.username, "gold-arcadia");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe("a nonce is single use", () => {
  it("issues, reads back, and burns once", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.issue("a".repeat(32), ALICE);
      const rec = await s.read("a".repeat(32));
      assert.equal(rec?.address, ALICE);
      assert.equal(rec?.used, false);
      assert.equal(await s.burn("a".repeat(32)), true);
      assert.equal(await s.burn("a".repeat(32)), false, "the second spend must lose");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("🔴 gives exactly one winner when two requests race", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.issue("b".repeat(32), ALICE);
      // Both calls are started before either is awaited. The driver's read,
      // test and write are synchronous with no `await` between them, which is
      // what makes this decidable at all; a read-await-write would let both see
      // `used: false`.
      const [one, two] = await Promise.all([s.burn("b".repeat(32)), s.burn("b".repeat(32))]);
      assert.equal([one, two].filter(Boolean).length, 1);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("reports an unknown nonce as absent rather than as anything else", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      assert.equal(await s.read("c".repeat(32)), null);
      assert.equal(await s.burn("c".repeat(32)), false);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("belongs to the wallet it was issued to", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.issue("d".repeat(32), ALICE);
      const rec = await s.read("d".repeat(32));
      // The record is what `checkNonce` judges. A nonce is not a bearer token,
      // and this is the field that makes that true.
      const mine = checkNonce(rec, {address: ALICE, nonce: "d".repeat(32)}, Date.now());
      const theirs = checkNonce(rec, {address: BOB, nonce: "d".repeat(32)}, Date.now());
      assert.equal(mine.ok, true);
      assert.equal(theirs.ok, false);
      assert.equal(theirs.ok === false && theirs.reason, "wrong-address");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("stores a clock reading `checkNonce` can age", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.issue("e".repeat(32), ALICE);
      const rec = await s.read("e".repeat(32));
      assert.ok(Number.isFinite(rec?.createdAtMs));
      const stale = checkNonce(
        rec,
        {address: ALICE, nonce: "e".repeat(32)},
        Date.now() + NONCE_TTL_MS + 1000,
      );
      assert.equal(stale.ok === false && stale.reason, "expired");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("sweeps nonces nobody can use any more", async () => {
    const dir = tmp();
    try {
      const path = join(dir, "store.json");
      const ancient = Date.now() - 5 * NONCE_TTL_MS;
      writeFileSync(
        path,
        JSON.stringify({
          profiles: {},
          nonces: {old: {nonce: "old", address: ALICE, used: false, createdAtMs: ancient}},
        }),
        "utf8",
      );
      const s = fileStore(dir);
      await s.issue("f".repeat(32), ALICE);
      // Without a sweep the file grows for the life of the session and the ten
      // minute TTL is only half implemented.
      assert.equal(await s.read("old"), null);
      assert.notEqual(await s.read("f".repeat(32)), null);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("keeps a just-expired nonce long enough to say it expired", async () => {
    const dir = tmp();
    try {
      const path = join(dir, "store.json");
      const justOver = Date.now() - NONCE_TTL_MS - 1000;
      writeFileSync(
        path,
        JSON.stringify({
          profiles: {},
          nonces: {recent: {nonce: "recent", address: ALICE, used: false, createdAtMs: justOver}},
        }),
        "utf8",
      );
      const s = fileStore(dir);
      await s.issue("g".repeat(32), ALICE);
      // 🔴 "You took too long" and "that nonce never existed" send a user
      // somewhere different, so a sweep at exactly the TTL would delete the
      // honest answer at the moment it becomes useful.
      const rec = await s.read("recent");
      assert.notEqual(rec, null);
      const judged = checkNonce(rec, {address: ALICE, nonce: "recent"}, Date.now());
      assert.equal(judged.ok === false && judged.reason, "expired");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe("a store that cannot be read says so", () => {
  it("throws on a file that is not JSON, rather than reading as empty", async () => {
    const dir = tmp();
    try {
      writeFileSync(join(dir, "store.json"), "{ this is not json", "utf8");
      // 🔴 Returning empty would hand out every taken username again.
      await assert.rejects(() => fileStore(dir).readProfile(ALICE), /not readable JSON/);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("throws when the nonce write cannot land", async () => {
    const dir = tmp();
    try {
      // A file where the store's directory should be. `mkdirSync` refuses, so
      // `issue` throws, which is the contract: handing back a nonce that was
      // never stored is met minutes later as "invalid nonce" on a signature
      // that was perfectly good.
      mkdirSync(join(dir, "blocked"), {recursive: true});
      writeFileSync(join(dir, "blocked", "inner"), "not a directory", "utf8");
      const s = fileStore(join(dir, "blocked", "inner", "deeper"));
      await assert.rejects(() => s.issue("h".repeat(32), ALICE));
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });

  it("writes valid JSON a human can read and delete", async () => {
    const dir = tmp();
    try {
      const s = fileStore(dir);
      await s.writeProfile(row());
      const raw = readFileSync(join(dir, "store.json"), "utf8");
      const parsed = JSON.parse(raw) as {profiles: Record<string, ProfileRow>};
      assert.equal(parsed.profiles[ALICE]?.username, "gold-arcadia");
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });
});

/*//////////////////////////////////////////////////////////////////////////
    THE SUPABASE DRIVER, AS FAR AS IT CAN BE REACHED WITHOUT AN ACCOUNT

    `fetch` is the whole of that driver's dependency, so stubbing it pins the one
    thing a file-driver test cannot see: the PostgREST query it builds. A typo in
    a column name there is a 400 that surfaces as a throw, and the callback maps
    a throw to "failed", so the 1:1 refusal would silently never fire.
//////////////////////////////////////////////////////////////////////////*/

describe("the Supabase driver asks Postgres the right question", () => {
  /// Run `fn` with `fetch` replaced, and give back every path it requested.
  async function captured(fn: (s: ReturnType<typeof storeFor>) => Promise<unknown>): Promise<string[]> {
    const paths: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      paths.push(String(input));
      return new Response("[]", {status: 200, headers: {"Content-Type": "application/json"}});
    }) as typeof fetch;
    try {
      await fn(storeFor({driver: "supabase", url: "https://p.supabase.co", key: "k", note: null}));
    } finally {
      globalThis.fetch = real;
    }
    return paths;
  }

  it("filters on x_handle, lowercased, against the table the schema creates", async () => {
    // 🔴 The column name and the table name are the wire format. Renaming either
    // in schema.sql without renaming it here is a driver that answers "nobody
    // holds this handle" for every handle.
    const [path] = await captured((s) => s.readByXHandle("@ArgusPad"));
    assert.match(path, /\/rest\/v1\/argus_profiles\?x_handle=eq\.arguspad&select=\*&limit=1$/);
  });

  it("does not ask at all for an empty handle", async () => {
    // A `x_handle=eq.` query matches every row with an empty string in it, and
    // one of those would read as the holder of nothing.
    assert.deepEqual(await captured((s) => s.readByXHandle("")), []);
  });
});
