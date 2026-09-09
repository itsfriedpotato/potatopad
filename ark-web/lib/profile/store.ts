/**
 * WHERE A PROFILE ACTUALLY GOES, AND THE TWO PLACES IT CAN GO.
 *
 * ONE INTERFACE, TWO DRIVERS, CHOSEN AT RUNTIME. Supabase when the two
 * variables are set, a JSON file under `.profiles/` otherwise, so the entire
 * signed write path is drivable on a laptop with no credentials and no account
 * anywhere. `chooseDriver` in ./edit.ts makes the choice and this file obeys it.
 *
 * 🔴 THE DRIVER IN USE IS REPORTED TO THE UI AND THAT IS NOT A DEBUG AID. A save
 * into Postgres and a save into a file beside a dev server are both "saved", and
 * only one of them survives a deploy. The API returns `driver` on every answer
 * and the panel prints one line from it, so nobody is told their profile is
 * permanent when it is a file in a temp directory.
 *
 * NO `@supabase/supabase-js`. The package is not a dependency and is not lazily
 * imported either: a literal `import("@supabase/supabase-js")` fails
 * `tsc --noEmit` with TS2307 when the package is absent, and Next resolves
 * dynamic imports at build time so it would fail the build too. PostgREST is a
 * plain HTTP API and `fetch` reaches it with no package at all, which satisfies
 * the actual requirement (the file backend runs without it installed) more
 * completely than an optional import would. The SQL that creates the two tables
 * is in ./schema.sql.
 *
 * THE NONCE STORE LIVES HERE TOO, because it is the same two backends and the
 * same choice. Its contract is written in lib/auth/verify.ts and the two rules
 * that cannot be softened are repeated at each implementation below: `issue`
 * throws when the write did not land, and `burn` reports whether THIS call is
 * the one that spent it.
 */
import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";

import {NONCE_TTL_MS, type NonceRecord, type NonceStore} from "../auth/verify";
import {chooseDriver, type DriverChoice, type DriverName, type ProfileRow} from "./edit";

/// Everything a route needs from persistence, and nothing else.
///
/// It extends `NonceStore` rather than sitting beside one because the two are
/// always the same backend: a nonce issued into Postgres and burned in a file
/// is a nonce that is never burned at all.
export interface ProfileStore extends NonceStore {
  readonly driver: DriverName;
  /// A misconfiguration worth showing, or null. See `DriverChoice`.
  readonly note: string | null;

  /// One profile by address, any case. `null` means NO SUCH ROW. A store that
  /// could not be reached throws, exactly as `NonceStore.read` requires, because
  /// answering "no profile" during an outage would show every user an empty
  /// profile and invite them to claim a name they already hold.
  readProfile(address: string): Promise<ProfileRow | null>;

  /// The holder of a username, or null when it is free. The uniqueness check
  /// runs on this, so a driver that answered null on failure would hand the same
  /// name to two wallets during a blip.
  readByUsername(username: string): Promise<ProfileRow | null>;

  /// The profile carrying this X handle, or null when nobody does.
  ///
  /// 🔴 THIS IS THE 1:1 RULE. One X account links to at most one Argus profile,
  /// and app/api/auth/x/callback checks this before it writes. Handles are
  /// compared LOWERCASE: X treats @Argus and @argus as one account, so a
  /// case-sensitive comparison would let one account link to two profiles.
  ///
  /// Throws when the store cannot be reached, exactly as `readByUsername` does
  /// and for the same reason: answering "nobody holds it" during a blip is how a
  /// verified handle ends up on two profiles.
  readByXHandle(handle: string): Promise<ProfileRow | null>;

  /// Which of these names are already claimed, in ONE round trip.
  ///
  /// Exists because `firstFreeUsername` needs a synchronous predicate and a
  /// store lookup is not one. The caller pre-fetches `suggestionCandidates`
  /// and hands the answer over as a set. Names are compared in canonical form.
  takenAmong(names: string[]): Promise<Set<string>>;

  /// Write the whole row. The caller has already merged it with what was there
  /// (see `applyEdit`), so this is a replace and not a patch.
  ///
  /// LAST WRITE WINS. Two saves for one address racing each other resolve to
  /// whichever landed second, and the loser's fields are gone with no error.
  /// That is acceptable here and stated rather than hidden: both writes are
  /// signed by the same wallet, so the only way to reach it is to press save
  /// twice in two tabs.
  writeProfile(row: ProfileRow): Promise<void>;
}

/// How long a spent or stale nonce is kept before it is swept.
///
/// TWICE the TTL, deliberately. Sweeping at exactly the TTL would turn every
/// just-expired nonce into `not-found`, and lib/auth/verify.ts keeps those two
/// answers apart on purpose: "you took too long" and "that nonce never existed"
/// send a user somewhere different. Keeping them for a second window means the
/// honest answer is still available for as long as anyone is likely to ask.
const NONCE_KEEP_MS = 2 * NONCE_TTL_MS;

/* ------------------------------------------------------------------ *
 * The file driver
 * ------------------------------------------------------------------ */

/// The whole store, as one JSON document.
///
/// One file rather than two, so a write is one `rename` and there is no window
/// where the profiles have landed and the nonces have not.
type FileShape = {
  profiles: Record<string, ProfileRow>;
  nonces: Record<string, NonceRecord>;
};

const EMPTY: FileShape = {profiles: {}, nonces: {}};

/**
 * The JSON backend.
 *
 * 🔴 EVERY READ AND WRITE IS SYNCHRONOUS, AND THAT IS THE CONCURRENCY MODEL.
 * `burn` has to be a read, a test and a write with nothing in between, or two
 * requests carrying one nonce both read `used: false`, both write `true` and
 * both return true, which deletes the single-use property that the whole signed
 * path rests on. `await readFile` then `await writeFile` has exactly that gap.
 * An async function body runs to its first `await` without yielding, and there
 * is no `await` in any method here, so each one is atomic against the others in
 * this process.
 *
 * WHAT IT IS NOT. One process. Two Next instances pointed at one directory would
 * race on the file itself and clobber each other, and this driver is for a
 * laptop, not for that. Supabase is the answer at more than one process, which
 * is what the other driver is for.
 */
class FileProfileStore implements ProfileStore {
  readonly driver = "file" as const;
  readonly note: string | null;
  private readonly path: string;

  constructor(dir: string, note: string | null) {
    // Resolved once so a later `process.chdir` cannot move the store out from
    // under a running server.
    this.path = resolve(join(dir, "store.json"));
    this.note = note;
  }

  /// Where the data is, for the operator who wants to look at it or delete it.
  get location(): string {
    return this.path;
  }

  /// The whole document. Named `load` rather than `read` because `read` is the
  /// nonce reader the `NonceStore` interface demands, and two meanings for one
  /// name on one class is how the wrong one gets called.
  private load(): FileShape {
    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch (e) {
      // No file yet is genuinely no rows. Anything else (a permission error, a
      // directory where a file should be) is the store being unreachable and
      // must throw rather than read as empty.
      if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return {profiles: {}, nonces: {}};
      throw e;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<FileShape>;
      return {profiles: parsed.profiles ?? {}, nonces: parsed.nonces ?? {}};
    } catch (e) {
      // A truncated or hand-edited file. Not empty: returning EMPTY here would
      // silently hand out every taken username again.
      throw new Error(`profile store at ${this.path} is not readable JSON: ${String(e)}`);
    }
  }

  private write(db: FileShape): void {
    mkdirSync(dirname(this.path), {recursive: true});
    // Write beside the target and rename over it, so a crash mid-write leaves
    // the previous store intact rather than half a file.
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
    renameSync(tmp, this.path);
  }

  async readProfile(address: string): Promise<ProfileRow | null> {
    return this.load().profiles[(address ?? "").toLowerCase()] ?? null;
  }

  async readByUsername(username: string): Promise<ProfileRow | null> {
    const want = (username ?? "").trim().toLowerCase();
    if (!want) return null;
    for (const row of Object.values(this.load().profiles)) {
      if ((row.username ?? "").toLowerCase() === want) return row;
    }
    return null;
  }

  async readByXHandle(handle: string): Promise<ProfileRow | null> {
    // Leading `@` stripped here as well as by `normalizeXHandle`, so a caller
    // that forgot to normalise gets the right answer rather than a silent null
    // that reads as "free" and breaks the 1:1 rule.
    const want = (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
    if (!want) return null;
    for (const row of Object.values(this.load().profiles)) {
      if ((row.x_handle ?? "").toLowerCase() === want) return row;
    }
    return null;
  }

  async takenAmong(names: string[]): Promise<Set<string>> {
    const want = new Set(names.map((n) => (n ?? "").trim().toLowerCase()).filter(Boolean));
    const out = new Set<string>();
    for (const row of Object.values(this.load().profiles)) {
      const held = (row.username ?? "").toLowerCase();
      if (held && want.has(held)) out.add(held);
    }
    return out;
  }

  async writeProfile(row: ProfileRow): Promise<void> {
    const db = this.load();
    db.profiles[row.address.toLowerCase()] = {...row, address: row.address.toLowerCase()};
    this.write(db);
  }

  async issue(nonce: string, address: string): Promise<void> {
    const db = this.load();
    const now = Date.now();
    // Swept on the way in, so the file does not grow for the life of a dev
    // session. Nothing else ever visits these rows, so this is the only chance.
    for (const [k, v] of Object.entries(db.nonces)) {
      if (now - v.createdAtMs > NONCE_KEEP_MS) delete db.nonces[k];
    }
    db.nonces[nonce] = {nonce, address: (address ?? "").toLowerCase(), used: false, createdAtMs: now};
    // Throws on a full disk or a read-only directory, which is the contract:
    // handing back a nonce that was not stored gets met minutes later as
    // "invalid nonce" on a signature that was perfectly good.
    this.write(db);
  }

  async read(nonce: string): Promise<NonceRecord | null> {
    return this.load().nonces[nonce] ?? null;
  }

  async burn(nonce: string): Promise<boolean> {
    // Load, test and write with no `await` between them. That is the atomicity;
    // see the class docstring.
    const db = this.load();
    const rec = db.nonces[nonce];
    if (!rec || rec.used) return false;
    rec.used = true;
    this.write(db);
    return true;
  }
}

/* ------------------------------------------------------------------ *
 * The Supabase driver
 * ------------------------------------------------------------------ */

const PROFILES_TABLE = "argus_profiles";
const NONCES_TABLE = "argus_profile_nonces";

/// The row as Postgres holds it. Identical to `ProfileRow` except for the nonce
/// timestamp, which is a `timestamptz` string on the way in and milliseconds by
/// the time `checkNonce` sees it.
type NonceRowJson = {nonce: string; address: string; used: boolean; created_at: string};

/**
 * Supabase over PostgREST, with no client library.
 *
 * The service role key is sent on every request and NEVER leaves this process.
 * It bypasses row-level security by design, which is what lets one route hold
 * the whole table; a `NEXT_PUBLIC_` spelling of it would hand every reader write
 * access to every profile.
 */
class SupabaseProfileStore implements ProfileStore {
  readonly driver = "supabase" as const;
  readonly note: string | null;
  private readonly url: string;
  private readonly key: string;

  constructor(url: string, key: string, note: string | null) {
    this.url = url;
    this.key = key;
    this.note = note;
  }

  private async call(path: string, init: RequestInit & {prefer?: string} = {}): Promise<Response> {
    const {prefer, ...rest} = init;
    let res: Response;
    try {
      res = await fetch(`${this.url}/rest/v1/${path}`, {
        ...rest,
        headers: {
          apikey: this.key,
          Authorization: `Bearer ${this.key}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(prefer ? {Prefer: prefer} : {}),
          ...(rest.headers ?? {}),
        },
        cache: "no-store",
      });
    } catch (e) {
      // Unreachable is a THROW, never a null. See the contract on readProfile.
      throw new Error(`supabase unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      // The body carries Postgres' own message, which is useful in a server log
      // and must never reach a caller: it names tables, columns and constraints.
      const detail = await res.text().catch(() => "");
      throw new Error(`supabase ${res.status} on ${path}: ${detail.slice(0, 300)}`);
    }
    return res;
  }

  private async rows<T>(path: string): Promise<T[]> {
    const res = await this.call(path);
    const body = (await res.json().catch(() => null)) as T[] | null;
    if (!Array.isArray(body)) throw new Error(`supabase returned a non-array for ${path}`);
    return body;
  }

  async readProfile(address: string): Promise<ProfileRow | null> {
    const a = encodeURIComponent((address ?? "").toLowerCase());
    const rows = await this.rows<ProfileRow>(`${PROFILES_TABLE}?address=eq.${a}&select=*&limit=1`);
    return rows[0] ?? null;
  }

  async readByUsername(username: string): Promise<ProfileRow | null> {
    const want = (username ?? "").trim().toLowerCase();
    if (!want) return null;
    const n = encodeURIComponent(want);
    const rows = await this.rows<ProfileRow>(`${PROFILES_TABLE}?username=eq.${n}&select=*&limit=1`);
    return rows[0] ?? null;
  }

  async readByXHandle(handle: string): Promise<ProfileRow | null> {
    const want = (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
    if (!want) return null;
    // `eq.` on the stored value, which is written lowercase by `applyXLink`. The
    // unique index in ./schema.sql is on `lower(x_handle)` and is the backstop
    // for a writer that forgets, exactly as the username index is.
    const n = encodeURIComponent(want);
    const rows = await this.rows<ProfileRow>(`${PROFILES_TABLE}?x_handle=eq.${n}&select=*&limit=1`);
    return rows[0] ?? null;
  }

  async takenAmong(names: string[]): Promise<Set<string>> {
    const want = names.map((n) => (n ?? "").trim().toLowerCase()).filter(Boolean);
    if (want.length === 0) return new Set();
    // PostgREST's `in.(a,b,c)` list. Every candidate came out of
    // `suggestionCandidates`, so it is already `[a-z0-9-]` with no quoting to
    // worry about, and it is encoded anyway.
    const list = encodeURIComponent(want.join(","));
    const rows = await this.rows<{username: string | null}>(
      `${PROFILES_TABLE}?username=in.(${list})&select=username`,
    );
    return new Set(rows.map((r) => (r.username ?? "").toLowerCase()).filter(Boolean));
  }

  async writeProfile(row: ProfileRow): Promise<void> {
    await this.call(PROFILES_TABLE, {
      method: "POST",
      // Upsert on the primary key. `return=minimal` because the caller already
      // holds the row it asked for and a returned copy is one more thing to
      // disagree with it.
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify([{...row, address: row.address.toLowerCase()}]),
    });
  }

  async issue(nonce: string, address: string): Promise<void> {
    // `call` throws on any non-2xx, which is the contract: a nonce reported as
    // issued but never stored is a good signature refused ten minutes later.
    await this.call(NONCES_TABLE, {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify([
        {
          nonce,
          address: (address ?? "").toLowerCase(),
          used: false,
          created_at: new Date().toISOString(),
        },
      ]),
    });
    // Swept opportunistically on the same trip a nonce is minted. The failure is
    // swallowed because a full nonce table is a housekeeping problem and losing
    // the issue over it would be an outage.
    const cutoff = encodeURIComponent(new Date(Date.now() - NONCE_KEEP_MS).toISOString());
    await this.call(`${NONCES_TABLE}?created_at=lt.${cutoff}`, {
      method: "DELETE",
      prefer: "return=minimal",
    }).catch(() => {});
  }

  async read(nonce: string): Promise<NonceRecord | null> {
    const n = encodeURIComponent(nonce);
    const rows = await this.rows<NonceRowJson>(`${NONCES_TABLE}?nonce=eq.${n}&select=*&limit=1`);
    const row = rows[0];
    if (!row) return null;
    return {
      nonce: row.nonce,
      address: (row.address ?? "").toLowerCase(),
      used: !!row.used,
      // NaN when the column is unreadable, and NaN is the right answer: it
      // reaches `checkNonce` as `unreadable-timestamp` rather than as 0, which
      // would read as "issued in 1970" and expire.
      createdAtMs: Date.parse(row.created_at),
    };
  }

  async burn(nonce: string): Promise<boolean> {
    const n = encodeURIComponent(nonce);
    // 🔴 THE CONDITIONAL UPDATE, WHICH IS THE WHOLE OF SINGLE USE. `used=eq.false`
    // is in the filter, so Postgres decides the race and only one caller's PATCH
    // matches a row. `return=representation` is what makes the answer readable:
    // the array holds the rows this statement actually changed, so an empty one
    // means somebody else got there first.
    const res = await this.call(`${NONCES_TABLE}?nonce=eq.${n}&used=eq.false`, {
      method: "PATCH",
      prefer: "return=representation",
      body: JSON.stringify({used: true}),
    });
    const body = (await res.json().catch(() => null)) as unknown[] | null;
    return Array.isArray(body) && body.length === 1;
  }
}

/* ------------------------------------------------------------------ *
 * The choice
 * ------------------------------------------------------------------ */

let cached: ProfileStore | null = null;

/// Build a store from an explicit choice. Exported for tests, which point the
/// file driver at a temporary directory rather than at the app's own.
export function storeFor(choice: DriverChoice): ProfileStore {
  return choice.driver === "supabase"
    ? new SupabaseProfileStore(choice.url, choice.key, choice.note)
    : new FileProfileStore(choice.dir, choice.note);
}

/// The process's store, built once.
///
/// Memoised because the environment does not change under a running server and
/// because the file driver resolves its path in the constructor. Every route
/// calls this; nothing else constructs a store.
export function profileStore(): ProfileStore {
  if (!cached) cached = storeFor(chooseDriver(process.env));
  return cached;
}
