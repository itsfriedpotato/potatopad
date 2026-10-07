/** F-5: online backup of the keeper store. Safe while the crank runs. See --help. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { backupStore } from "../src/core/store/backup.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/store-backup.ts [--out PATH]
  node scripts/store-backup.ts --help

Online backup of the keeper store (HANDOFF step 5, "Backup and restore"). Safe while the service runs:
one SQLite read transaction (VACUUM INTO), which never blocks the crank's writes. The copy is written
under PATH.partial, checked with a full PRAGMA integrity_check, fsynced, made mode 0600, and only then
renamed to PATH, so a file with the final name is always complete and verified. Opens no key, makes no
RPC call, writes nothing to the store itself. The store holds no key material.

  --out PATH   default: <store dir>/backups/keeper-<UTC stamp>.sqlite (on Railway, /state/backups/…).
               Refused if PATH exists. A backup on the same volume does not survive losing the volume:
               copy it off (HANDOFF step 5).

Environment:
  KEEPER_DB_PATH  required; the keeper store (/state/keeper.sqlite on Railway)

Examples:
  node /app/scripts/store-backup.ts
  node /app/scripts/store-backup.ts --out /state/backups/before-upgrade.sqlite

Exit codes:
  0  one JSON object: {"path","bytes","sha256","integrity":"ok","migrations","at"}
  1  "store-backup failed: <reason>" on stderr; no file with the final name was written
`;

export function storeBackup(argv: string[], env: NodeJS.ProcessEnv) {
  const { values } = parseArgs({ args: argv, strict: true, options: { out: { type: "string" } } });
  if (!env.KEEPER_DB_PATH) throw Error("KEEPER_DB_PATH is required");
  return backupStore(env.KEEPER_DB_PATH, values.out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(storeBackup(process.argv.slice(2), process.env), null, 2) + "\n");
  } catch (cause) {
    process.stderr.write(`store-backup failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
