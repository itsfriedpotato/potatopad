/** F-5: offline restore of the keeper store from a store-backup.ts file. See --help. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { inspectStore, restoreStore } from "../src/core/store/backup.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/store-restore.ts --verify PATH
  node scripts/store-restore.ts --from PATH [--target-unreadable]
  node scripts/store-restore.ts --help

Restore the keeper store from a backup (HANDOFF step 5, "Backup and restore"). OFFLINE ONLY: refused while
any keeper process heartbeated or renewed a wallet lease in the last 120 s. Stop the service first by
redeploying with KEEPER_BOOTSTRAP=1 (nothing runs; the shell stays available), then wait 2 min.

  --verify PATH  read-only: full integrity_check and the backup's applied migrations; changes nothing
  --from PATH    verify the backup (integrity_check; a keeper store, its migrations this build's, its chain
                 KEEPER_CHAIN_ID when set), move the current
                 store and its -wal/-shm aside to <store>.pre-restore-<stamp>[-wal|-shm] (never deleted),
                 copy the backup in, fsync, and integrity_check the result
  --target-unreadable  only when the current store cannot even be opened (so liveness cannot be read from it);
                 accepted only with KEEPER_BOOTSTRAP present in this shell's environment; that proves nothing about
                 the service: confirm its log shows "keeper bootstrap mode" first. Skips the liveness check.

After a restore: node /app/scripts/handoff-check.ts, then delete KEEPER_BOOTSTRAP and start with
KEEPER_SEND=0 first. A lane that sent after the backup was taken halts with second-sender (its nonces were
consumed by transactions the restored journal never saw): expected; follow step 5 (lane-resume).

Environment:
  KEEPER_DB_PATH   required for --from; the store to replace (/state/keeper.sqlite on Railway)
  KEEPER_CHAIN_ID  optional; when set, a backup naming another chain is refused
  KEEPER_BOOTSTRAP required (any value) for --target-unreadable

Examples:
  node /app/scripts/store-restore.ts --verify /state/backups/keeper-20261007T120000Z.sqlite
  node /app/scripts/store-restore.ts --from /state/backups/keeper-20261007T120000Z.sqlite

Exit codes:
  0  JSON on stdout: --verify {"integrity","keeperStore","migrations","latest","chainIds"}; --from {"restored","sha256","integrity":"ok","movedAside",…}
  1  "store-restore failed: <reason>" on stderr (a live keeper, a damaged or foreign backup); for a refusal
     before the move nothing changed
`;

export function storeRestore(argv: string[], env: NodeJS.ProcessEnv): unknown {
  const { values } = parseArgs({ args: argv, strict: true, options: { from: { type: "string" }, verify: { type: "string" }, "target-unreadable": { type: "boolean" } } });
  if ((values.from === undefined) === (values.verify === undefined)) throw Error("give exactly one of --verify PATH or --from PATH");
  if (values.verify !== undefined) {
    const r = inspectStore(values.verify);
    return { integrity: r.integrity, keeperStore: r.keeperStore, migrations: r.migrations.length, latest: r.migrations.at(-1)?.name ?? null, chainIds: r.chainIds };
  }
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  const unreadable = values["target-unreadable"] === true;
  if (unreadable && env.KEEPER_BOOTSTRAP === undefined) throw Error("--target-unreadable is accepted only in bootstrap mode (KEEPER_BOOTSTRAP present in this environment)");
  if (env.KEEPER_CHAIN_ID !== undefined && !/^[1-9][0-9]*$/.test(env.KEEPER_CHAIN_ID)) throw Error("KEEPER_CHAIN_ID must be a decimal chain id");
  return restoreStore(values.from!, env.KEEPER_DB_PATH, Date.now(), { ...(env.KEEPER_CHAIN_ID ? { chainId: Number(env.KEEPER_CHAIN_ID) } : {}), targetUnreadable: unreadable });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(storeRestore(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`store-restore failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
