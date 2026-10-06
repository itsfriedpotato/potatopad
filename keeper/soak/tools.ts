/**
 * SOAK HARNESS ONLY. Small helpers the orchestrator runs next to the keeper's state (with `docker exec`
 * in the Docker runtime, where the host cannot safely open the container's SQLite WAL):
 *
 *   node soak/tools.ts query "<sql>" [param ...]   read-only query of KEEPER_DB_PATH, JSON rows on stdout
 *   node soak/tools.ts lock <ms>                   hold BEGIN EXCLUSIVE on KEEPER_DB_PATH for <ms>
 *   node soak/tools.ts fill <dir>                  write <dir>/filler.bin until ENOSPC; prints bytes written
 *   node soak/tools.ts unfill <dir>                remove <dir>/filler.bin
 *   node soak/tools.ts quick-check                 PRAGMA quick_check, read-only
 */
import { closeSync, existsSync, openSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [cmd, ...rest] = process.argv.slice(2);
const dbPath = process.env.KEEPER_DB_PATH ?? "";
if (cmd === "query") {
  if (!existsSync(dbPath)) { process.stdout.write("[]"); process.exit(0); }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA busy_timeout = 2000");
  try { process.stdout.write(JSON.stringify(db.prepare(rest[0]!).all(...rest.slice(1)))); } finally { db.close(); }
} else if (cmd === "lock") {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 10000");
  db.exec("BEGIN EXCLUSIVE");
  await new Promise(r => setTimeout(r, Number(rest[0])));
  db.exec("COMMIT");
  db.close();
} else if (cmd === "fill") {
  const fd = openSync(join(rest[0]!, "filler.bin"), "w"), chunk = Buffer.alloc(1 << 20);
  let wrote = 0;
  try { for (;;) { writeSync(fd, chunk); wrote += chunk.length; } } catch { /* ENOSPC */ }
  closeSync(fd);
  process.stdout.write(String(wrote));
} else if (cmd === "unfill") {
  unlinkSync(join(rest[0]!, "filler.bin"));
} else if (cmd === "quick-check") {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { process.stdout.write((db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check); } finally { db.close(); }
} else {
  process.stderr.write("usage: query|lock|fill|unfill|quick-check\n");
  process.exit(2);
}
