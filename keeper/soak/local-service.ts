/**
 * SOAK HARNESS ONLY: the local-runtime stand-in for src/processes/service.ts.
 *
 * service.ts hard-requires KEEPER_DB_PATH=/state/keeper.sqlite and chowns /state as root, which a macOS
 * host cannot provide (read-only root, no Docker engine). Everything after that bootstrap is reproduced
 * here with the SAME production modules and no changes: operationsConfig, childEnvironment and
 * superviseServices run src/processes/crank.ts and src/processes/api.ts (plus holder/ledger when the
 * operations file names them) as separate child processes with always-restart and bounded backoff.
 * The Docker runtime (soak/Dockerfile.soak) runs the real service.ts instead.
 */
import { fileURLToPath } from "node:url";
import { operationsConfig } from "../src/core/supervisor/config.ts";
import { childEnvironment } from "../src/core/supervisor/environment.ts";
import type { ServiceChild } from "../src/core/supervisor/service.ts";
import { superviseServices } from "../src/core/supervisor/service.ts";
import { onShutdownSignals } from "../src/core/supervisor/index.ts";

if (process.env.SOAK_HARNESS !== "1") throw new Error("soak/local-service.ts runs only under the soak harness");
const config = operationsConfig(process.env.KEEPER_OPERATIONS_FILE ?? "");
if (process.env.PORT !== undefined && process.env.PORT !== String(config.port)) throw new Error("PORT must match operations.json port");
const controller = new AbortController();
onShutdownSignals(() => controller.abort()); // as src/processes/service.ts (audit B-3: a second signal is ignored)
const proc = (name: string) => fileURLToPath(new URL(`../src/processes/${name}.ts`, import.meta.url));
const env = { ...process.env };
delete env.SOAK_HARNESS;
const children: ServiceChild[] = [
  { name: "crank", args: [proc("crank")], env: childEnvironment("crank", env) },
  { name: "api", args: [proc("api")], env: childEnvironment("api", env) },
];
if (config.holderFile) children.push({ name: "holder", args: [proc("holder")], env: childEnvironment("holder", env) });
if (config.ledgerFile) children.push({ name: "ledger", args: [proc("ledger")], env: childEnvironment("ledger", env) });
await superviseServices(children, { signal: controller.signal, onSpawn: (name, pid) => console.error(JSON.stringify({ soak: "spawn", name, pid, at: Date.now() })) });
