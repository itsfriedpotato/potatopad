/**
 * SQLite state store (GK-PRD §8). WAL, synchronous=FULL, STRICT tables.
 *
 * DRIVER: node:sqlite (built in). Chosen over better-sqlite3 in GK-1 by
 * measurement; the reasons and the numbers are in docs/GK-1_REPORT.md. Every
 * driver call goes through the four-method `Db` interface below, so swapping to
 * better-sqlite3 is one file.
 *
 * MIGRATIONS. `migrations/NNN.sql`, applied in order, each in its own
 * transaction, recorded with its SHA-256. On open, an applied migration whose
 * file has changed, or an applied version whose file is gone, is a refusal: a
 * schema that no longer matches its source is not a state to run on.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../migrations");
/**
 * Audit F-2 (step 3b): `quick_check` reads the whole file, and every child process and operator script opens the
 * store. Above this size it is skipped at open (and logged by the caller's probe of the file size); retention keeps a
 * running keeper's file far below it. WAL with synchronous=FULL is what keeps the file consistent across crashes.
 */
export const QUICK_CHECK_MAX_BYTES = 256 * 1024 * 1024;

export type Row = Record<string, unknown>;
export type Param = string | number | bigint | null | Uint8Array;

export interface Db {
  exec(sql: string): void;
  run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = Row>(sql: string, ...params: Param[]): T | undefined;
  all<T = Row>(sql: string, ...params: Param[]): T[];
  close(): void;
}

class NodeSqliteDb implements Db {
  readonly #d: DatabaseSync;
  constructor(path: string) {
    this.#d = new DatabaseSync(path);
  }
  exec(sql: string): void {
    this.#d.exec(sql);
  }
  run(sql: string, ...params: Param[]) {
    const r = this.#d.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid };
  }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.#d.prepare(sql).get(...params) as T | undefined;
  }
  all<T = Row>(sql: string, ...params: Param[]): T[] {
    return this.#d.prepare(sql).all(...params) as T[];
  }
  close(): void {
    this.#d.close();
  }
}

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
  sha256: string;
}

export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const out: Migration[] = [];
  for (const f of readdirSync(dir).sort()) {
    const m = /^(\d{3})(?:[-_].*)?\.sql$/.exec(f);
    // AF-116 (c) (R3): a .sql file off the numbering rule (0021.sql, 21.sql, 021.SQL) is refused, not skipped: a
    // skipped migration leaves its schema change out while every later one runs.
    if (!m && /\.sql$/i.test(f)) throw new StoreError(`migration file ${f} does not match the numbering rule (three digits, optional -name, lower-case .sql: 021.sql or 021-name.sql)`);
    if (!m) continue;
    const sql = readFileSync(join(dir, f), "utf8");
    out.push({ version: Number(m[1]), name: f, sql, sha256: createHash("sha256").update(sql).digest("hex") });
  }
  out.forEach((m, i) => {
    if (m.version !== i + 1) throw new StoreError(`migrations must be numbered 001, 002, … without gaps; found ${m.name} at position ${i + 1}`);
  });
  return out;
}

export class Store {
  readonly db: Db;
  readonly applied: Migration[];
  private constructor(db: Db, applied: Migration[]) {
    this.db = db;
    this.applied = applied;
  }

  static open(path: string, opts: { migrationsDir?: string; now?: () => number; quickCheckMaxBytes?: number } = {}): Store {
    const db = new NodeSqliteDb(path);
    try {
      // Audit F-4 (fixed in step 3a): busy_timeout first, so a concurrent open waits instead of failing at once.
      db.exec("PRAGMA busy_timeout = 5000");
      // Switching a fresh file to WAL can answer SQLITE_BUSY without consulting the busy handler while another
      // process does the same: retry for up to the busy timeout.
      for (let waited = 0; ; waited += 50) {
        try { db.exec("PRAGMA journal_mode = WAL"); break; } catch (e) {
          if (!/locked|busy/i.test((e as Error).message) || waited >= 5_000) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        }
      }
      db.exec("PRAGMA synchronous = FULL");
      db.exec("PRAGMA foreign_keys = ON");
      const mode = db.get<{ journal_mode: string }>("PRAGMA journal_mode");
      if (path !== ":memory:" && mode?.journal_mode !== "wal") throw new StoreError(`journal_mode is ${mode?.journal_mode}, expected wal`);
      const size = path === ":memory:" ? 0 : (statSync(path, { throwIfNoEntry: false })?.size ?? 0);
      if (size <= (opts.quickCheckMaxBytes ?? QUICK_CHECK_MAX_BYTES)) {
        const ic = db.get<{ quick_check: string }>("PRAGMA quick_check");
        if (ic?.quick_check !== "ok") throw new StoreError(`quick_check failed: ${ic?.quick_check}`);
      }
      const applied = Store.#migrate(db, readMigrations(opts.migrationsDir), opts.now ?? Date.now);
      return new Store(db, applied);
    } catch (e) {
      db.close();
      throw e;
    }
  }

  static #migrate(db: Db, files: Migration[], now: () => number): Migration[] {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT`);
    const done = db.all<{ version: number; name: string; sha256: string }>("SELECT version, name, sha256 FROM schema_migrations ORDER BY version");
    // AF-116 (c) (R3): the applied versions must be exactly 1..n. Comparing the count alone let a gap (1, 2, 4) pass:
    // the pending list then started after the gap and migration 3 was never applied.
    done.forEach((row, i) => {
      if (row.version !== i + 1) throw new StoreError(`schema_migrations has a gap: version ${i + 1} is missing but ${row.version} (${row.name}) is applied; refusing to run on this database`);
    });
    for (const row of done) {
      const f = files[row.version - 1];
      if (!f) throw new StoreError(`database has migration ${row.version} (${row.name}) but no such file exists; refusing to run on a newer schema`);
      if (f.sha256 !== row.sha256) throw new StoreError(`migration ${f.name} changed after it was applied (sha256 ${row.sha256.slice(0, 12)}… → ${f.sha256.slice(0, 12)}…); write a new migration instead`);
    }
    for (const f of files.slice(done.length)) {
      db.exec("BEGIN IMMEDIATE");
      try {
        // Audit F-4 (fixed in step 3a): another process opening the same file (crank and api start together)
        // may have applied this migration since `done` was read. Re-read under the write lock and skip it.
        const already = db.get<{ sha256: string }>("SELECT sha256 FROM schema_migrations WHERE version = ?", f.version);
        if (already) {
          if (already.sha256 !== f.sha256) throw new Error(`changed after it was applied (sha256 ${already.sha256.slice(0, 12)}… → ${f.sha256.slice(0, 12)}…); write a new migration instead`);
          db.exec("COMMIT");
          continue;
        }
        db.exec(f.sql);
        db.run("INSERT INTO schema_migrations (version, name, sha256, applied_at) VALUES (?, ?, ?, ?)", f.version, f.name, f.sha256, now());
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw new StoreError(`migration ${f.name} failed: ${(e as Error).message}`);
      }
    }
    return files;
  }

  /** Runs fn in BEGIN IMMEDIATE … COMMIT; rolls back and rethrows on any throw. Not reentrant. */
  tx<T>(fn: (db: Db) => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn(this.db);
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  // Small typed helpers used by GK-1 code and tests. Later runs add their own.

  getCursor(module: string, kind: "topic" | "portal", name: string): number | undefined {
    return this.db.get<{ value: number }>("SELECT value FROM cursors WHERE module = ? AND kind = ? AND name = ?", module, kind, name)?.value;
  }

  /** Cursors only move forward. A lower value is an error, not a silent no-op. */
  setCursor(module: string, kind: "topic" | "portal", name: string, value: number, now = Date.now()): void {
    const cur = this.getCursor(module, kind, name);
    if (cur !== undefined && value < cur) throw new StoreError(`cursor ${module}/${kind}/${name} would move backwards: ${cur} → ${value}`);
    this.db.run(
      `INSERT INTO cursors (module, kind, name, value, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (module, kind, name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      module, kind, name, value, now,
    );
  }

  heartbeat(process: string, pid: number, at = Date.now(), info: Record<string, unknown> = {}): void {
    this.db.run(
      `INSERT INTO heartbeats (process, pid, at, info) VALUES (?, ?, ?, ?)
       ON CONFLICT (process) DO UPDATE SET pid = excluded.pid, at = excluded.at, info = excluded.info`,
      process, pid, at, JSON.stringify(info),
    );
  }
}
