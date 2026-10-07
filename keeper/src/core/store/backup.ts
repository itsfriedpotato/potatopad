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
 * deletes them), writes the backup in under a temporary name with VACUUM INTO (so a backup's own -wal is
 * included), fsyncs, renames, and checks that the result is the verified database. The next keeper start applies any newer migration.
 */
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, closeSync, statfsSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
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

/** Tables every keeper store has; a file without them is not a keeper store (review round 1, M2). */
const CORE_TABLES = ["schema_migrations", "tx_journal", "wallet_leases", "heartbeats", "alerts", "keeper_runtime"];

export interface StoreInspection {
  integrity: string;
  migrations: { version: number; name: string; sha256: string }[];
  keeperStore: boolean;
  chainIds: number[];
}

/** Full integrity_check, the applied migrations, and whether it is a keeper store. Opened read-only, never migrated. */
export function inspectStore(path: string): StoreInspection {
  regularFile(path, "store");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    // Some damage makes integrity_check itself fail with SQLITE_CORRUPT instead of listing problems.
    let integrity: string;
    try {
      integrity = (db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[]).map(r => r.integrity_check).join("; ");
    } catch (error) {
      return { integrity: `integrity_check failed: ${(error as Error).message}`, migrations: [], keeperStore: false, chainIds: [] };
    }
    if (integrity !== "ok") return { integrity, migrations: [], keeperStore: false, chainIds: [] };
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(t => t.name));
    const keeperStore = CORE_TABLES.every(t => tables.has(t));
    const migrations = tables.has("schema_migrations") ? db.prepare("SELECT version, name, sha256 FROM schema_migrations ORDER BY version").all() as { version: number; name: string; sha256: string }[] : [];
    const chainIds = keeperStore ? (db.prepare("SELECT chain_id FROM tx_journal UNION SELECT chain_id FROM wallet_leases ORDER BY 1").all() as { chain_id: number }[]).map(r => r.chain_id) : [];
    return { integrity, migrations, keeperStore, chainIds };
  } finally {
    db.close();
  }
}

export interface BackupResult { path: string; bytes: number; sha256: string; integrity: "ok"; migrations: number; at: string }

const fileSize = (path: string) => { try { return lstatSync(path).size; } catch { return 0; } };
/** Headroom kept free on the volume beyond the copy itself, so the running crank can keep writing. */
export const BACKUP_HEADROOM_BYTES = 64 * 1024 * 1024;

/** Online backup of `source` to `out` (default: <dir>/backups/keeper-<UTC stamp>.sqlite). Safe while the keeper runs. */
export function backupStore(source: string, out?: string, now = Date.now()): BackupResult {
  regularFile(source, "store");
  const target = out ?? join(dirname(source), "backups", `${basename(source, ".sqlite")}-${stamp(now)}.sqlite`);
  if (existsSync(target)) throw new StoreError(`backup ${target} already exists; choose another path`);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  // Review round 1 (M1): the copy is at most the store's size; on the keeper's only volume a full disk would stop
  // the crank's own writes, so refuse unless the copy plus headroom fits.
  const need = fileSize(source) + fileSize(`${source}-wal`) + BACKUP_HEADROOM_BYTES;
  const fs = statfsSync(dirname(target));
  const free = Number(fs.bavail) * Number(fs.bsize);
  if (free < need) throw new StoreError(`not enough free space for a backup: ${free} bytes free, ${need} needed (store, WAL and ${BACKUP_HEADROOM_BYTES} bytes headroom); prune old backups first`);
  // Per-process name: two concurrent backups never share a partial file (review round 1, L1).
  const partial = `${target}.${process.pid}.partial`;
  try {
    const db = new DatabaseSync(source);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      db.prepare("VACUUM INTO ?").run(partial);
    } finally {
      db.close();
    }
    chmodSync(partial, 0o600);
    const { integrity, migrations } = inspectStore(partial);
    if (integrity !== "ok") throw new StoreError(`backup failed integrity_check: ${integrity.slice(0, 200)}`);
    fsyncPath(partial);
    if (existsSync(target)) throw new StoreError(`backup ${target} appeared while writing; choose another path`);
    renameSync(partial, target);
    fsyncPath(dirname(target));
    return { path: target, bytes: lstatSync(target).size, sha256: sha256(target), integrity: "ok", migrations: migrations.length, at: new Date(now).toISOString() };
  } catch (error) {
    // Review round 1 (M1): a failed VACUUM INTO (e.g. disk full) must not leave its partial copy behind.
    rmSync(partial, { force: true });
    throw error;
  }
}

export interface RestoreResult { restored: string; from: string; sha256: string; integrity: "ok"; migrations: number; movedAside: string[]; note: string }
export interface RestoreOptions {
  /** Expected chain id (KEEPER_CHAIN_ID): a backup whose journal or leases name another chain is refused. */
  chainId?: number;
  /** The current store cannot even be opened (destroyed): restore over it without the liveness check. The caller
   * allows this only in bootstrap mode, where no keeper process runs (review round 1, M3). */
  targetUnreadable?: boolean;
}

/** Offline restore of `backup` over `target`. Refuses while a keeper process is live on `target`. */
export function restoreStore(backup: string, target: string, now = Date.now(), opts: RestoreOptions = {}): RestoreResult {
  const checked = inspectStore(backup);
  if (checked.integrity !== "ok") throw new StoreError(`backup failed integrity_check: ${checked.integrity.slice(0, 200)}`);
  // Review round 1 (M2): an empty or foreign SQLite file passed the prefix check vacuously.
  if (!checked.keeperStore || checked.migrations.length === 0) throw new StoreError(`backup is not a keeper store (it lacks the keeper's tables or applied migrations)`);
  const known = readMigrations();
  checked.migrations.forEach((m, i) => {
    const f = known[i];
    if (!f || f.version !== m.version || f.sha256 !== m.sha256)
      throw new StoreError(`backup migration ${m.name} is not this build's (newer or changed schema); restore it with the build that wrote it`);
  });
  if (opts.chainId !== undefined && checked.chainIds.some(c => c !== opts.chainId))
    throw new StoreError(`backup is from chain ${checked.chainIds.join(",")}, not ${opts.chainId}`);
  if (existsSync(target) && !opts.targetUnreadable) {
    regularFile(target, "store");
    // Review round 2 (M-B): every liveness read is inside the catch, so a store that opens but is corrupt
    // points to --target-unreadable too, instead of failing with a bare SQLite error.
    let live: string | undefined;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(target, { readOnly: true });
      db.exec("PRAGMA busy_timeout = 5000");
      const table = (name: string) => db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
      const beat = table("heartbeats") ? db.prepare("SELECT process, at FROM heartbeats WHERE at > ? ORDER BY at DESC LIMIT 1").get(now - LIVE_MS) as { process: string; at: number } | undefined : undefined;
      const lease = table("wallet_leases") ? db.prepare("SELECT wallet, heartbeat_at FROM wallet_leases WHERE heartbeat_at > ? LIMIT 1").get(now - LIVE_MS) as { wallet: string; heartbeat_at: number } | undefined : undefined;
      if (beat) live = `${beat.process} heartbeated ${Math.round((now - beat.at) / 1000)} s ago: stop the service first (KEEPER_BOOTSTRAP=1), wait ${LIVE_MS / 1000} s, then restore`;
      else if (lease) live = `the lease of ${lease.wallet} was renewed ${Math.round((now - lease.heartbeat_at) / 1000)} s ago: stop the service first, then restore`;
    } catch (error) {
      throw new StoreError(`the current store cannot be read (${(error as Error).message}), so liveness cannot be checked: in bootstrap mode (KEEPER_BOOTSTRAP set) re-run with --target-unreadable`);
    } finally {
      db?.close();
    }
    if (live) throw new StoreError(live);
  }
  const aside = `${target}.pre-restore-${stamp(now)}`;
  // Review round 1 (L1): never overwrite an earlier restore's moved-aside store.
  if (["", "-wal", "-shm"].some(x => existsSync(aside + x))) throw new StoreError(`${aside} already exists; wait a second and retry`);
  const owner = existsSync(target) ? lstatSync(target) : undefined;
  const tmp = `${target}.restore-tmp`;
  rmSync(tmp, { force: true });
  // Review round 2 (M-A): a store copied byte-for-byte loses whatever sits in its -wal (e.g. a moved-aside store of a
  // killed keeper). VACUUM INTO reads through SQLite, so the copy is exactly the database that was verified above.
  const source = new DatabaseSync(backup, { readOnly: true });
  try { source.prepare("VACUUM INTO ?").run(tmp); } catch (error) { rmSync(tmp, { force: true }); throw error; } finally { source.close(); }
  chmodSync(tmp, 0o600);
  // Review round 1 (L3): a root shell restores a file the keeper's own user must open; keep the old owner.
  if (owner && process.getuid?.() === 0) chownSync(tmp, owner.uid, owner.gid);
  fsyncPath(tmp);
  const movedAside: string[] = [];
  for (const suffix of ["", "-wal", "-shm"]) {
    if (!existsSync(target + suffix)) continue;
    renameSync(target + suffix, aside + suffix);
    movedAside.push(aside + suffix);
  }
  try {
    renameSync(tmp, target);
  } catch (error) {
    // Review round 2 (L-3): never leave no store behind (a later start would create an empty one): put it back.
    for (const moved of movedAside) renameSync(moved, target + moved.slice(aside.length));
    throw new StoreError(`restore failed before the backup was in place (${(error as Error).message}); the previous store was put back`);
  }
  fsyncPath(dirname(target));
  const after = inspectStore(target);
  if (after.integrity !== "ok") throw new StoreError(`restored store failed integrity_check: ${after.integrity.slice(0, 200)}; the previous store is at ${aside}`);
  // Review round 2 (M-A): integrity "ok" alone is true of an empty database: the result must be the verified backup.
  if (!after.keeperStore || JSON.stringify(after.migrations) !== JSON.stringify(checked.migrations) || JSON.stringify(after.chainIds) !== JSON.stringify(checked.chainIds))
    throw new StoreError(`restored store does not match the verified backup (tables, migrations or chain ids); the previous store is at ${aside}`);
  return { restored: target, from: backup, sha256: sha256(target), integrity: "ok", migrations: after.migrations.length, movedAside,
    note: "start with KEEPER_SEND=0 first; any lane that sent after this backup was taken halts with second-sender (expected): follow HANDOFF step 5" };
}
