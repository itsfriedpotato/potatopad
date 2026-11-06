/**
 * A second keeper process for the lease test: opens the same SQLite file and
 * tries to take the lease on the same wallet. Exit 0 = took it, 3 = refused
 * (LeaseHeld), anything else = error.
 */
import { Store } from "../../src/core/store/index.ts";
import { WalletLease, LeaseHeld } from "../../src/core/sender/lease.ts";

const [db, wallet] = process.argv.slice(2) as [string, string];
const store = Store.open(db);
try {
  new WalletLease(store, 31337, wallet, { ttlMs: 60_000 }).acquire();
  process.stdout.write("acquired\n");
  process.exitCode = 0;
} catch (e) {
  process.stdout.write(`${(e as Error).name}: ${(e as Error).message}\n`);
  process.exitCode = e instanceof LeaseHeld ? 3 : 1;
} finally {
  store.close();
}
