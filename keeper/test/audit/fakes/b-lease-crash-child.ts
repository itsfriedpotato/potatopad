/**
 * AUDIT B-3 fake: one keeper-like child run under superviseServices.
 * argv: <db> <wallet> <log> <mode>, mode = "kill" | "exit".
 * Run 1 takes the wallet lease and then dies WITHOUT releasing it (SIGKILL,
 * as an OOM kill or kill -9 does; or process.exit(1), as the heartbeat-fatal
 * path does). Every later run records whether it could take the lease, then
 * exits 0. One line per run is appended to <log>.
 */
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { Store } from "../../../src/core/store/index.ts";
import { WalletLease, LeaseHeld } from "../../../src/core/sender/lease.ts";

const [db, wallet, log, mode] = process.argv.slice(2) as [string, string, string, string];
const marker = `${log}.first`;
const store = Store.open(db);
const lease = new WalletLease(store, 31337, wallet, { ttlMs: 60_000 });
let result: string;
try {
  lease.acquire();
  result = "acquired";
} catch (e) {
  result = e instanceof LeaseHeld ? "LeaseHeld" : `error:${(e as Error).message}`;
}
appendFileSync(log, `${Date.now()} ${process.pid} ${result}\n`);
if (!existsSync(marker) && result === "acquired") {
  writeFileSync(marker, String(process.pid));
  if (mode === "kill") process.kill(process.pid, "SIGKILL");
  process.exit(1); // heartbeat-fatal path: no finally, no lane.close()
}
if (result === "acquired") lease.release();
store.close();
process.exitCode = 0;
