/** Offline host preflight for Potato's first SEND=0 run. No RPC, key reads, or writes. */
import { statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/core/config/index.ts";
import { OperatorConfigError, operationsConfig, webhook } from "../src/core/supervisor/config.ts";
import { childEnvironment } from "../src/core/supervisor/environment.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/handoff-check.ts
  node scripts/handoff-check.ts --help

Offline gate for the first SEND=0 start (HANDOFF step 3). Reads the keeper config exactly as the crank
would and checks that every configured file exists and is a regular file; validates the webhook file
(Telegram needs a well-formed chatId, H-1). Makes no RPC call, opens no key or password file, writes
nothing. It does NOT test what UID 1000 can read (the bootstrap-mode log does; HANDOFF step 0).
It refuses KEEPER_SEND=1 and any send switch that is true, by design. It ignores KEEPER_BOOTSTRAP, so it
also runs from a bootstrap-mode shell.

Environment (the service's own):
  KEEPER_CHAIN_ID=5042, KEEPER_DB_PATH, KEEPER_OPERATIONS_FILE, KEEPER_MODULES_DIR, KEEPER_RPC_URLS,
  KEEPER_SEND=0; optional KEEPER_KEYSTORES, KEEPER_PASSWORD_FILE, KEEPER_HOLDER_KEYSTORES, ...

Examples:
  node /app/scripts/handoff-check.ts

Exit codes:
  0  one JSON line: {"chainId":5042,"endpoints":N,"modules":[...],"wallets":{...},"send":false}
  1  "handoff check failed: <ErrorName>; inspect host config locally" on stderr. Only an
     OperatorConfigError (e.g. the webhook file) adds its message, which names no path, URL or secret.
`;

function regularFile(path: string, label: string): number {
  const stat = statSync(path);
  if (!stat.isFile()) throw Error(`${label} is not a regular file`);
  return stat.size;
}

export function checkHandoff(input: NodeJS.ProcessEnv): { chainId: number; endpoints: number;
  modules: string[]; wallets: Record<string, number>; send: false } {
  // This check is offline and runs no keeper process, so it also works from a bootstrap-mode shell.
  const env: NodeJS.ProcessEnv = { ...input };
  delete env.KEEPER_BOOTSTRAP;
  // The service launcher removes holder-only variables before strict child config loads.
  // Check that same boundary here, including the disjoint path assertion.
  const cfg = loadConfig(childEnvironment("crank", env));
  if (cfg.chainId !== 5042) throw Error("handoff requires Arc chain 5042");
  if (cfg.send) throw Error("first host run must use KEEPER_SEND=0");
  const holderEnv = childEnvironment("holder", env);
  if (env.KEEPER_HOLDER_KEYSTORES) loadConfig(holderEnv);
  for (const module of Object.values(cfg.modules)) {
    if (module?.send) throw Error(`${module.name} must have send: false for the first host run`);
  }
  const operationsFile = env.KEEPER_OPERATIONS_FILE;
  if (!operationsFile) throw Error("KEEPER_OPERATIONS_FILE is required");
  regularFile(operationsFile, "operations file");
  const ops = operationsConfig(operationsFile);
  // A token shorter than 24 bytes cannot satisfy the API's minimum length.
  // The runtime checks the trimmed token; this offline check never reads it.
  if (regularFile(ops.apiTokenFile, "API token file") < 24) throw Error("API token file is too short");
  if (!ops.sendControlFile) throw Error("sendControlFile is required for host handoff");
  regularFile(ops.sendControlFile, "send control file");
  const control = JSON.parse(readFileSync(ops.sendControlFile, "utf8")) as unknown;
  if (!control || typeof control !== "object" || Array.isArray(control)
      || Object.keys(control).some(k => !["send", "modules"].includes(k))) throw Error("invalid send control file");
  const gate = control as {send?: unknown; modules?: unknown};
  if (gate.send !== false || !gate.modules || typeof gate.modules !== "object" || Array.isArray(gate.modules)
      || Object.entries(gate.modules).some(([k, v]) => !["p6p7", "p8", "p9", "ops", "holders"].includes(k) || v !== false))
    throw Error("all send control switches must be false");
  if (cfg.modules.p9?.mode !== "OFF" && cfg.modules.p9 && !ops.p9MonitorFile)
    throw Error("Portal 9 requires p9MonitorFile");
  // H-1: the crank refuses a webhook file it could never deliver through; refuse it here first.
  if (ops.webhookFile) {
    regularFile(ops.webhookFile, "webhook");
    webhook(ops);
  }
  for (const [path, label] of [[ops.holderFile, "holder"],
    [ops.ledgerFile, "ledger"], [ops.p9MonitorFile, "Portal 9 monitor"],
    [cfg.sender?.passwordFile, "keystore password"], [holderEnv.KEEPER_PASSWORD_FILE, "holder keystore password"],
    ...(cfg.sender?.keystores ?? []).map(p => [p, "keystore"]),
    ...(holderEnv.KEEPER_KEYSTORES ?? "").split(/[,\n]/).filter(Boolean).map(p => [p, "holder keystore"])] as const) {
    if (path) regularFile(path, label);
  }
  const wallets = {crank: 0, holder: 0, hub: 0};
  for (const wallet of ops.wallets) wallets[wallet.role]++;
  return {chainId: cfg.chainId, endpoints: cfg.rpc.endpoints.length,
    modules: Object.values(cfg.modules).filter(m => m?.mode !== "OFF").map(m => m!.name).sort(), wallets, send: false};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(checkHandoff(process.env)) + "\n");
  } catch (cause) {
    // Config errors may embed operator paths or endpoint URLs with credentials. Only an
    // OperatorConfigError is written to name no path, URL or secret, so only its message is shown.
    const what = cause instanceof OperatorConfigError ? `${cause.name}: ${cause.message}` : cause instanceof Error ? cause.name : "Error";
    process.stderr.write(`handoff check failed: ${what}; inspect host config locally\n`);
    process.exitCode = 1;
  }
}
