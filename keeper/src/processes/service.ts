import { chownSync, lstatSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { operationsConfig, webhook } from "../core/supervisor/config.ts";
import { notifyDirect } from "../core/alerts/engine.ts";
import { childEnvironment } from "../core/supervisor/environment.ts";
import type { ServiceChild } from "../core/supervisor/service.ts";
import { superviseServices, drainStopMs } from "../core/supervisor/service.ts";
import { onShutdownSignals } from "../core/supervisor/index.ts";
import { bootstrapRequested, runBootstrap } from "../core/supervisor/bootstrap.ts";
import { createLogger } from "../core/log/index.ts";

// Railway's mounted volume replaces image-time directory permissions. Limit the
// root bootstrap to the fixed state directory and SQLite's three known files.
if (process.env.KEEPER_DB_PATH !== "/state/keeper.sqlite") {
  throw new Error("Railway service requires KEEPER_DB_PATH=/state/keeper.sqlite");
}
mkdirSync("/state", { recursive: true });
if (!lstatSync("/state").isDirectory() || lstatSync("/state").isSymbolicLink()) {
  throw new Error("State mount must be a directory, not a symlink");
}
if (process.getuid?.() === 0) {
  for (const path of ["/state", "/state/keeper.sqlite", "/state/keeper.sqlite-wal", "/state/keeper.sqlite-shm"]) {
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || (path !== "/state" && !stat.isFile())) throw new Error("Unsafe state file");
      chownSync(path, 1000, 1000);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  process.setgroups!([]);
  process.setgid!(1000);
  process.setuid!(1000);
}
// Volume bootstrap (HANDOFF step 0): with KEEPER_BOOTSTRAP present (any value), stay up with nothing
// running so files can be placed on /state. Checked after the drop to UID 1000, so its readability
// report is the keeper's own; before operations.json is read, so a missing file is reported, not fatal.
if (bootstrapRequested(process.env)) {
  process.env.KEEPER_SEND = "0";
  const stop = new AbortController();
  onShutdownSignals(() => stop.abort());
  const bootLog = createLogger({ level: "info", base: { process: "keeper-service" } });
  // Day-one D1 item 7: a silent SEND=0 stop must still be loud on Telegram. Best-effort only — if
  // operations.json or the webhook file is not placed yet, bootstrap still logs the same notice.
  let notify: ((message: string) => Promise<void>) | undefined;
  try {
    const ops = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
    const hook = webhook(ops);
    if (hook) notify = (message: string) => notifyDirect(hook, message);
  } catch { /* no/invalid webhook config yet: the log notice is the only channel until it is placed */ }
  await runBootstrap(process.env, { signal: stop.signal, log: bootLog, notify });
  process.exit(0);
}
const config = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
if (process.env.PORT !== undefined && process.env.PORT !== String(config.port)) {
  throw new Error("Railway PORT must match operations.json port");
}
const controller = new AbortController();
onShutdownSignals(() => controller.abort());
const children: ServiceChild[] = [
  { name: "crank", args: [fileURLToPath(new URL("./crank.ts", import.meta.url))], env: childEnvironment("crank", process.env) },
  { name: "api", args: [fileURLToPath(new URL("./api.ts", import.meta.url))], env: childEnvironment("api", process.env) },
];
if (config.holderFile) {
  children.push({ name: "holder", args: [fileURLToPath(new URL("./holder.ts", import.meta.url))], env: childEnvironment("holder", process.env) });
}
if (config.ledgerFile) {
  children.push({ name: "ledger", args: [fileURLToPath(new URL("./ledger.ts", import.meta.url))], env: childEnvironment("ledger", process.env) });
}
// Day-one D1 item 10: on a clean SIGTERM, give each child most of Railway's draining window
// (RAILWAY_DEPLOYMENT_DRAINING_SECONDS, default 30) to release its leases before being SIGKILLed.
await superviseServices(children, { signal: controller.signal, stopMs: drainStopMs(process.env) });
