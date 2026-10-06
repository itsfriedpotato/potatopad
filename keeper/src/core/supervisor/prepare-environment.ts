import { basename } from "node:path";
import { childEnvironment } from "./environment.ts";

// Used by the fixed Compose/systemd entrypoints before the daemon loads config.
const script = basename(process.argv[1] ?? "");
if (script !== "crank.ts" && script !== "api.ts" && script !== "holder.ts" && script !== "ledger.ts")
  throw new Error("Unsupported keeper service entrypoint");
const role = script === "crank.ts" ? "crank" : script === "holder.ts" ? "holder" : script === "ledger.ts" ? "ledger" : "api";
const environment = childEnvironment(role, process.env);
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, environment);
