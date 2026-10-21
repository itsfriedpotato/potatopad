/** Offline host preflight for Potato's first SEND=0 run. No RPC, key reads, or writes. */
import { statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, rpcHostProblems } from "../src/core/config/index.ts";
import { OperatorConfigError, operationsConfig, webhook } from "../src/core/supervisor/config.ts";
import { childEnvironment, HolderEnvironmentError } from "../src/core/supervisor/environment.ts";
import { Store } from "../src/core/store/index.ts";
import { createP9Runtime } from "../src/modules/p9/runtime.ts";
import { createP9MonitorRuntime } from "../src/modules/p9/monitor-runtime.ts";
import { p8Config } from "../src/modules/p8/config.ts";
import { checkCrankModules } from "../src/processes/crank-modules.ts";
import type { KeeperConfig } from "../src/core/config/index.ts";
import type { OperationsConfig } from "../src/core/supervisor/config.ts";
import { helpRequested } from "./help.ts";

export const HELP = `Usage:
  node scripts/handoff-check.ts
  node scripts/handoff-check.ts --pre-deploy
  node scripts/handoff-check.ts --post-deploy
  node scripts/handoff-check.ts --help

Offline gate for the first SEND=0 start (HANDOFF step 3). Reads the keeper config exactly as the crank
would and checks that every configured file exists and is a regular file; validates the webhook file
(Telegram needs a well-formed chatId, H-1); requires every KEEPER_RPC_URLS host to be an official Arc
host or one of operations.json rpc.paidNodeHosts, as the keeper does at start (AF-26b). Makes no RPC
call, opens no key or password file, writes nothing.
It also requires the five operating conditions under which disclosure D-1's "Argus monitors Arc for
protocol-fee changes on Portal 9 and Portal 8 pools" holds (AF-24), and fails naming each one missing:
  1. webhook        a valid alert webhook (webhookFile; every keeper mode refuses to start without one)
  2. p9-module-on   the P9 module runs (p9.yaml mode MONITOR or CRANK): the C9 watch runs in the P9 monitor
  3. p9-deployment  p9.yaml params bind the Portal 9 deployment (portal, the line addresses, deploymentBlock)
  4. p9-monitor     p9MonitorFile is set and is a valid P9 monitor policy (it builds the monitor C9 runs in)
  5. p8-source      p8.yaml (any mode, OFF included) with params.portal and params.fromBlock, so Portal 8
                    pools are discovered for the watch.
--pre-deploy (AF-24b; HANDOFF step 3, before Portal 9 is deployed): every other check as above, but of the five
conditions only those that need none of Portal 9's addresses (webhook, p8-source); p9-module-on, p9-deployment and
p9-monitor are reported by name as "deferred until deploy". It refuses (AF-24c) when p9.yaml's mode is MONITOR or
CRANK: once the P9 module is on, the deferred conditions must be checked, with --post-deploy. Like --post-deploy
(AF-86), it does not apply the refusals that require sending to be off, so it also checks a host that already sends
(step 3.5, before Portal 9 deploys); send.json must still be well formed.
--post-deploy (AF-24c; HANDOFF step 3.6, after Portal 9 deploys, when the keeper may already be sending): every check
of the full mode, all five conditions included, but not the refusals that require sending to be off (KEEPER_SEND=1, a
module's send: true, a send.json switch that is true); send.json must still be well formed.
It does NOT test what UID 1000 can read (the bootstrap-mode log does; HANDOFF step 0).
The full mode refuses KEEPER_SEND=1 and any send switch that is true, by design. It ignores
KEEPER_BOOTSTRAP, so it also runs from a bootstrap-mode shell.

Environment (the service's own):
  KEEPER_CHAIN_ID=5042, KEEPER_DB_PATH, KEEPER_OPERATIONS_FILE, KEEPER_MODULES_DIR, KEEPER_RPC_URLS,
  KEEPER_SEND=0; optional KEEPER_KEYSTORES, KEEPER_PASSWORD_FILE, KEEPER_HOLDER_KEYSTORES, ...

Examples:
  node /app/scripts/handoff-check.ts

Exit codes:
  0  one JSON line: {"chainId":5042,"endpoints":N,"modules":[...],"wallets":{...},"send":false}; with --pre-deploy
     "send" is KEEPER_SEND as set, "mode":"pre-deploy" and "d1":{"webhook":"ok","p8-source":"ok",
     "p9-module-on":"deferred until deploy",…}; with --post-deploy "send" as set, "mode":"post-deploy" and every "d1"
     condition "ok"
  1  "handoff check failed: <ErrorName>; inspect host config locally" on stderr. Only an
     OperatorConfigError (e.g. the webhook file) adds its message, which names no path, URL or secret.
     Any argument but --pre-deploy or --post-deploy (or --help) is a usage error, exit 1.
`;

/** AF-24: the five operating conditions under which disclosure D-1's last sentence holds, in order. */
export const D1_CONDITIONS = ["webhook", "p9-module-on", "p9-deployment", "p9-monitor", "p8-source"] as const;
export type D1Condition = (typeof D1_CONDITIONS)[number];
/**
 * AF-24b (M, 2026-10-17): `--pre-deploy` checks the conditions that need none of Portal 9's addresses and defers the
 * rest. p9-module-on is deferred too: the P9 module cannot run before its deployment params exist (P9-H1), so p9.yaml
 * stays absent or OFF until then (HANDOFF step 1), and p9-monitor is validated against that module.
 */
export const D1_PRE_DEPLOY: readonly D1Condition[] = ["webhook", "p8-source"];
export const D1_DEFERRED_UNTIL_DEPLOY: readonly D1Condition[] = D1_CONDITIONS.filter(c => !D1_PRE_DEPLOY.includes(c));
/**
 * AF-24 (R2 J5): which of disclosure D-1's five operating conditions this config lacks (empty when all hold). Offline:
 * the P9 runtime and monitor are built against a stub RPC and a throwaway in-memory store, exactly as the crank parses
 * them, and nothing is called. Each reason is fixed text or a validator message, never a path, URL or file content.
 */
export function missingD1Conditions(cfg: Pick<KeeperConfig, "modules">, ops: OperationsConfig,
  only: readonly D1Condition[] = D1_CONDITIONS): string[] {
  const missing: string[] = [];
  const why = (error: unknown) => error instanceof SyntaxError ? "not valid JSON" : error instanceof Error ? error.message : "invalid";
  if (!ops.webhookFile) missing.push("webhook: operations.json has no webhookFile");
  else {
    try { regularFile(ops.webhookFile, "webhook"); webhook(ops); }
    catch (error) { missing.push(`webhook: ${error instanceof OperatorConfigError ? error.message : "the webhook file cannot be read"}`); }
  }
  const p9 = cfg.modules.p9;
  if (!p9 || p9.mode === "OFF") missing.push("p9-module-on: p9.yaml is absent or mode OFF, so the C9 watch does not run");
  const store = Store.open(":memory:");
  try {
    let runtime: ReturnType<typeof createP9Runtime> | undefined;
    try {
      if (!p9) throw Error("no p9.yaml");
      runtime = createP9Runtime({ rpc: { async request<T>(): Promise<T> { throw Error("offline"); } }, store, params: p9.params, wallets: ops.wallets.map(w => w.address.toLowerCase() as `0x${string}`), maxGas: 1n });
    } catch (error) { missing.push(`p9-deployment: ${why(error)}`); }
    if (!ops.p9MonitorFile) missing.push("p9-monitor: operations.json has no p9MonitorFile");
    else {
      try {
        regularFile(ops.p9MonitorFile, "Portal 9 monitor");
        const policy: unknown = JSON.parse(readFileSync(ops.p9MonitorFile, "utf8"));
        // Validated against the P9 module when it builds; the monitor's own shape is checked either way.
        if (runtime) createP9MonitorRuntime(runtime.module, policy);
        else if (!policy || typeof policy !== "object" || Array.isArray(policy)) throw Error("monitor object required");
      } catch (error) { missing.push(`p9-monitor: ${why(error)}`); }
    }
  } finally { store.close(); }
  const p8 = cfg.modules.p8;
  if (!p8) missing.push("p8-source: no p8.yaml, so Portal 8 pools are not discovered (mode OFF is enough)");
  else {
    try { p8Config(p8.params); }
    catch (error) { missing.push(`p8-source: ${why(error)}`); }
  }
  // AF-24b: each reason starts with its condition's name; report only the conditions asked for.
  return missing.filter(m => only.some(c => m.startsWith(`${c}: `)));
}

function regularFile(path: string, label: string): number {
  const stat = statSync(path);
  if (!stat.isFile()) throw Error(`${label} is not a regular file`);
  return stat.size;
}

/** Run B8 item 1: the holder's environment as the service builds it; a refusal is shown by name and fixed text. */
function holderEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  try { return childEnvironment("holder", env); }
  catch (error) {
    if (error instanceof HolderEnvironmentError)
      throw new OperatorConfigError(`holderFile is set, so the service starts the holder, which refuses: ${error.name}: ${error.message}`);
    throw error;
  }
}

export type HandoffMode = "full" | "pre-deploy" | "post-deploy";
/** The full mode's line is unchanged; `--pre-deploy` and `--post-deploy` add `mode` and each D-1 condition's state. */
type HandoffResult = { chainId: number; endpoints: number; modules: string[]; wallets: Record<string, number>; send: boolean;
  mode?: "pre-deploy" | "post-deploy"; d1?: Record<D1Condition, "ok" | "deferred until deploy"> };

/**
 * AF-24b, AF-24c: the mode from argv: none is the full check, `--pre-deploy` defers the P9 conditions, `--post-deploy`
 * is the full check without the refusals that require sending to be off.
 */
export function handoffMode(argv: readonly string[]): HandoffMode {
  if (argv.length === 0) return "full";
  if (argv.length === 1 && argv[0] === "--pre-deploy") return "pre-deploy";
  if (argv.length === 1 && argv[0] === "--post-deploy") return "post-deploy";
  throw new OperatorConfigError("usage: node scripts/handoff-check.ts [--pre-deploy | --post-deploy]");
}

export function checkHandoff(input: NodeJS.ProcessEnv, mode: HandoffMode = "full"): HandoffResult {
  // This check is offline and runs no keeper process, so it also works from a bootstrap-mode shell.
  const env: NodeJS.ProcessEnv = { ...input };
  delete env.KEEPER_BOOTSTRAP;
  // The service launcher removes holder-only variables before strict child config loads.
  // Check that same boundary here, including the disjoint path assertion.
  const cfg = loadConfig(childEnvironment("crank", env));
  if (cfg.chainId !== 5042) throw Error("handoff requires Arc chain 5042");
  // AF-24c: once the P9 module is on, the conditions --pre-deploy defers are checkable and must be checked.
  const p9Mode = cfg.modules.p9?.mode;
  if (mode === "pre-deploy" && (p9Mode === "MONITOR" || p9Mode === "CRANK"))
    throw new OperatorConfigError(`--pre-deploy refused: p9.yaml mode is ${p9Mode}, so the P9 module is on and disclosure D-1's deferred conditions (${D1_DEFERRED_UNTIL_DEPLOY.join(", ")}) must be checked; run handoff-check --post-deploy (AF-24c)`);
  // AF-24c: --post-deploy runs on a host that may already send (P6/P7 after the 72 h run, the P8 failover, AF-25),
  // so it skips only the refusals that require sending to be off; every other check stands. AF-86 (run B4): so does
  // --pre-deploy, for the host between step 3.5 (sending on) and Portal 9's deploy; it still refuses P9 on (above).
  const sendingOff = mode === "full";
  if (sendingOff && cfg.send) throw Error("first host run must use KEEPER_SEND=0");
  for (const module of Object.values(cfg.modules)) {
    if (sendingOff && module?.send) throw Error(`${module.name} must have send: false for the first host run`);
  }
  const operationsFile = env.KEEPER_OPERATIONS_FILE;
  if (!operationsFile) throw Error("KEEPER_OPERATIONS_FILE is required");
  regularFile(operationsFile, "operations file");
  const ops = operationsConfig(operationsFile);
  // Run B8 item 1: the service starts the holder only when operations.json sets holderFile
  // (src/processes/service.ts), so its environment is built and checked only then.
  const holderEnv = ops.holderFile ? holderEnvironment(env) : {};
  if (ops.holderFile && env.KEEPER_HOLDER_KEYSTORES) loadConfig(holderEnv);
  // AF-26b (b): the crank, holder and ledger refuse an endpoint off the official Arc hosts and rpc.paidNodeHosts.
  const hosts = rpcHostProblems(cfg.rpc.endpoints.map(e => e.url), ops.rpc?.paidNodeHosts ?? []);
  if (hosts.length) throw new OperatorConfigError(`RPC endpoints refused (AF-26b): ${hosts.join("; ")}`);
  // A token shorter than 24 bytes cannot satisfy the API's minimum length.
  // The runtime checks the trimmed token; this offline check never reads it.
  if (regularFile(ops.apiTokenFile, "API token file") < 24) throw Error("API token file is too short");
  if (!ops.sendControlFile) throw Error("sendControlFile is required for host handoff");
  regularFile(ops.sendControlFile, "send control file");
  const control = JSON.parse(readFileSync(ops.sendControlFile, "utf8")) as unknown;
  if (!control || typeof control !== "object" || Array.isArray(control)
      || Object.keys(control).some(k => !["send", "modules"].includes(k))) throw Error("invalid send control file");
  const gate = control as {send?: unknown; modules?: unknown};
  const switchOk = (v: unknown) => sendingOff ? v === false : typeof v === "boolean";
  if (!switchOk(gate.send) || !gate.modules || typeof gate.modules !== "object" || Array.isArray(gate.modules)
      || Object.entries(gate.modules).some(([k, v]) => !["p6p7", "p8", "p9", "ops", "holders"].includes(k) || !switchOk(v)))
    throw Error(sendingOff ? "all send control switches must be false" : "invalid send control file: every switch must be true or false");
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
  // AF-115 (d) (R3): the crank's own module checks, so a module file the crank refuses (v3.yaml without a ledgerFile,
  // p6p7.yaml with params) fails here too (after the files above are known to exist). Its messages name the module only.
  checkCrankModules(cfg.modules, ops);
  // AF-24: the hand-off fails unless every condition D-1's last sentence rests on holds. AF-24b: before Portal 9 is
  // deployed, only those that need none of its addresses; the others are named as deferred.
  const checked = mode === "pre-deploy" ? D1_PRE_DEPLOY : D1_CONDITIONS;
  const missing = missingD1Conditions(cfg, ops, checked);
  if (missing.length) throw new OperatorConfigError(`disclosure D-1 conditions missing (${missing.length} of ${checked.length}${mode === "pre-deploy" ? `, pre-deploy; deferred until deploy: ${D1_DEFERRED_UNTIL_DEPLOY.join(", ")}` : ""}): ${missing.join("; ")}`);
  const wallets = {crank: 0, holder: 0, hub: 0};
  for (const wallet of ops.wallets) wallets[wallet.role]++;
  const result: HandoffResult = {chainId: cfg.chainId, endpoints: cfg.rpc.endpoints.length,
    modules: Object.values(cfg.modules).filter(m => m?.mode !== "OFF").map(m => m!.name).sort(), wallets, send: cfg.send};
  if (mode === "full") return result;
  const d1 = Object.fromEntries(D1_CONDITIONS.map(c => [c, checked.includes(c) ? "ok" : "deferred until deploy"]));
  return {...result, mode, d1: d1 as NonNullable<HandoffResult["d1"]>};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    process.stdout.write(JSON.stringify(checkHandoff(process.env, handoffMode(process.argv.slice(2)))) + "\n");
  } catch (cause) {
    // Config errors may embed operator paths or endpoint URLs with credentials. Only an
    // OperatorConfigError is written to name no path, URL or secret, so only its message is shown.
    const what = cause instanceof OperatorConfigError ? `${cause.name}: ${cause.message}` : cause instanceof Error ? cause.name : "Error";
    process.stderr.write(`handoff check failed: ${what}; inspect host config locally\n`);
    process.exitCode = 1;
  }
}
