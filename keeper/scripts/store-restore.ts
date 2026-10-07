/** F-5: offline restore of the keeper store from a store-backup.ts file. See --help. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { inspectStore, restoreStore } from "../src/core/store/backup.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/store-restore.ts --verify PATH
  node scripts/store-restore.ts --from PATH
  node scripts/store-restore.ts --help

Restore the keeper store from a backup (HANDOFF step 5, "Backup and restore"). OFFLINE ONLY: refused while
any keeper process heartbeated or renewed a wallet lease in the last 120 s. Stop the service first by
redeploying with KEEPER_BOOTSTRAP=1 (nothing runs; the shell stays available), then wait 2 min.

  --verify PATH  read-only: full integrity_check and the backup's applied migrations; changes nothing
  --from PATH    verify the backup (integrity_check; its migrations must be this build's), move the current
                 store and its -wal/-shm aside to <store>.pre-restore-<stamp>[-wal|-shm] (never deleted),
                 copy the backup in, fsync, and integrity_check the result

After a restore: node /app/scripts/handoff-check.ts, then delete KEEPER_BOOTSTRAP and start with
KEEPER_SEND=0 first. A lane that sent after the backup was taken halts with second-sender (its nonces were
consumed by transactions the restored journal never saw): expected; follow step 5 (lane-resume).

Environment:
  KEEPER_DB_PATH  required for --from; the store to replace (/state/keeper.sqlite on Railway)

Examples:
  node /app/scripts/store-restore.ts --verify /state/backups/keeper-20261007T120000Z.sqlite
  node /app/scripts/store-restore.ts --from /state/backups/keeper-20261007T120000Z.sqlite

Exit codes:
  0  JSON on stdout: --verify {"integrity","migrations"}; --from {"restored","sha256","integrity":"ok","movedAside",…}
  1  "store-restore failed: <reason>" on stderr (a live keeper, a damaged or foreign backup); for a refusal
     before the move nothing changed
`;

export function storeRestore(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: { from: { type: "string" }, verify: { type: "string" } } });
  if ((values.from === undefined) === (values.verify === undefined)) throw Error("give exactly one of --verify PATH or --from PATH");
  if (values.verify !== undefined) {
    const r = inspectStore(values.verify);
    return { integrity: r.integrity, migrations: r.migrations.length, latest: r.migrations.at(-1)?.name ?? null };
  }
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  return restoreStore(values.from!, env.KEEPER_DB_PATH);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(storeRestore(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`store-restore failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
