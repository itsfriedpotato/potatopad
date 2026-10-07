/**
 * F-5 (HANDOFF §B, 2026-10-07): online backup and offline restore of the keeper store.
 *
 * BACKUP is `VACUUM INTO`: one read transaction, so the copy is a consistent snapshot of the last
 * commit, and in WAL mode it never blocks the crank's writers (readers do not block writers). The
 * page-by-page backup API was not used: it restarts whenever another connection writes the source,
 * which a running crank does every few seconds. The copy is written under a temporary name, checked
 * with a full `PRAGMA integrity_check`, fsynced, made 0600 and only then renamed to its final name, so
 * a file with the final name is always a complete, verified backup. This connection runs no
 * migration and writes nothing to the source.
 *
 * RESTORE is offline: it refuses while any keeper process has written a heartbeat or renewed a
 * wallet lease within LIVE_MS. It verifies the backup (integrity_check; its migrations must be a
 * prefix of this build's, same SHA-256), moves the current store and its -wal/-shm aside (never
 * deletes them), copies the backup in under a temporary name, fsyncs, renames, and runs
 * integrity_check on the result. The next keeper start applies any newer migration.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readMigrations, StoreError } from "./index.ts";

/** A keeper process that heartbeated (or renewed a lease) this recently is treated as running. */
export const LIVE_MS = 120_000;

const stamp = (now: number) => new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
function fsyncPath(path: string) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function regularFile(path: string, what: string) {
  let stat;
  try { stat = lstatSync(path); } catch { throw new StoreError(`${what} ${path} does not exist`); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new StoreError(`${what} ${path} is not a regular file`);
}

/** Full integrity_check and the applied migrations of a store file. Opens it without migrating. */
export function inspectStore(path: string): { integrity: string; migrations: { version: number; name: string; sha256: string }[] } {
  regularFile(path, "store");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    // Some damage makes integrity_check itself fail with SQLITE_CORRUPT instead of listing problems.
    let integrity: string;
    try {
      integrity = (db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[]).map(r => r.integrity_check).join("; ");
    } catch (error) {
      return { integrity: `integrity_check failed: ${(error as Error).message}`, migrations: [] };
    }
    if (integrity !== "ok") return { integrity, migrations: [] };
    const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    const migrations = hasTable ? db.prepare("SELECT version, name, sha256 FROM schema_migrations ORDER BY version").all() as { version: number; name: string; sha256: string }[] : [];
    return { integrity, migrations };
  } finally {
    db.close();
  }
}

export interface BackupResult { path: string; bytes: number; sha256: string; integrity: "ok"; migrations: number; at: string }

/** Online backup of `source` to `out` (default: <dir>/backups/keeper-<UTC stamp>.sqlite). Safe while the keeper runs. */
export function backupStore(source: string, out?: string, now = Date.now()): BackupResult {
  regularFile(source, "store");
  const target = out ?? join(dirname(source), "backups", `${basename(source, ".sqlite")}-${stamp(now)}.sqlite`);
  if (existsSync(target)) throw new StoreError(`backup ${target} already exists; choose another path`);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  const db = new DatabaseSync(source);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("VACUUM INTO ?").run(partial);
  } finally {
    db.close();
  }
  try {
    chmodSync(partial, 0o600);
    const { integrity, migrations } = inspectStore(partial);
    if (integrity !== "ok") throw new StoreError(`backup failed integrity_check: ${integrity.slice(0, 200)}`);
    fsyncPath(partial);
    renameSync(partial, target);
    fsyncPath(dirname(target));
    return { path: target, bytes: lstatSync(target).size, sha256: sha256(target), integrity: "ok", migrations: migrations.length, at: new Date(now).toISOString() };
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

export interface RestoreResult { restored: string; from: string; sha256: string; integrity: "ok"; migrations: number; movedAside: string[]; note: string }

/** Offline restore of `backup` over `target`. Refuses while a keeper process is live on `target`. */
export function restoreStore(backup: string, target: string, now = Date.now()): RestoreResult {
  const checked = inspectStore(backup);
  if (checked.integrity !== "ok") throw new StoreError(`backup failed integrity_check: ${checked.integrity.slice(0, 200)}`);
  const known = readMigrations();
  checked.migrations.forEach((m, i) => {
    const f = known[i];
    if (!f || f.version !== m.version || f.sha256 !== m.sha256)
      throw new StoreError(`backup migration ${m.name} is not this build's (newer or changed schema); restore it with the build that wrote it`);
  });
  if (existsSync(target)) {
    regularFile(target, "store");
    const db = new DatabaseSync(target);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      const table = (name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
      const beat = table("heartbeats") ? db.prepare("SELECT process, at FROM heartbeats WHERE at > ? ORDER BY at DESC LIMIT 1").get(now - LIVE_MS) as { process: string; at: number } | undefined : undefined;
      if (beat) throw new StoreError(`${beat.process} heartbeated ${Math.round((now - beat.at) / 1000)} s ago: stop the service first (KEEPER_BOOTSTRAP=1), wait ${LIVE_MS / 1000} s, then restore`);
      const lease = table("wallet_leases") ? db.prepare("SELECT wallet, heartbeat_at FROM wallet_leases WHERE heartbeat_at > ? LIMIT 1").get(now - LIVE_MS) as { wallet: string; heartbeat_at: number } | undefined : undefined;
      if (lease) throw new StoreError(`the lease of ${lease.wallet} was renewed ${Math.round((now - lease.heartbeat_at) / 1000)} s ago: stop the service first, then restore`);
    } finally {
      db.close();
    }
  }
  const tmp = `${target}.restore-tmp`;
  rmSync(tmp, { force: true });
  copyFileSync(backup, tmp);
  chmodSync(tmp, 0o600);
  fsyncPath(tmp);
  const movedAside: string[] = [];
  const aside = `${target}.pre-restore-${stamp(now)}`;
  for (const suffix of ["", "-wal", "-shm"]) {
    if (!existsSync(target + suffix)) continue;
    renameSync(target + suffix, aside + suffix);
    movedAside.push(aside + suffix);
  }
  renameSync(tmp, target);
  fsyncPath(dirname(target));
  const after = inspectStore(target);
  if (after.integrity !== "ok") throw new StoreError(`restored store failed integrity_check: ${after.integrity.slice(0, 200)}; the previous store is at ${aside}`);
  return { restored: target, from: backup, sha256: sha256(target), integrity: "ok", migrations: after.migrations.length, movedAside,
    note: "start with KEEPER_SEND=0 first; any lane that sent after this backup was taken halts with second-sender (expected): follow HANDOFF step 5" };
}
