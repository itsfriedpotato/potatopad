/** Offline host preflight for Potato's first SEND=0 run. No RPC, key reads, or writes. */
import { statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadConfig, rpcHostProblems } from "../src/core/config/index.ts";
import { OperatorConfigError, operationsConfig, webhook } from "../src/core/supervisor/config.ts";
import { SEND_SWITCHES } from "../src/core/supervisor/send-control.ts";
import { childEnvironment, HolderEnvironmentError } from "../src/core/supervisor/environment.ts";
import { scrub } from "../src/core/log/index.ts";
import { Store } from "../src/core/store/index.ts";
import { createP9Runtime } from "../src/modules/p9/runtime.ts";
import { createP9MonitorRuntime } from "../src/modules/p9/monitor-runtime.ts";
import { parseTwapGuard } from "../src/modules/p9/monitor-twap-guard.ts";
import { parseAddonConfig } from "../src/modules/p9/addon.ts";
import { parseAddonMonitor } from "../src/modules/p9/monitor-addon.ts";
import { p8Config } from "../src/modules/p8/config.ts";
import { holderPolicy } from "../src/modules/holders/runtime.ts";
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
module's send: true, a send.json switch that is true); send.json must still be well formed. It also refuses
(TwapGuardBandError, run B14) when the P9 module is on and p9MonitorFile sets no twapGuard.band: the automatic TWAP
guard (AF-29) chooses a second venue for every one-pool quote but compares nothing until the band is set from the
deploy measurements.
When operations.json sets holderFile, the holder policy is validated as the holder parses it (run B14: p8 is true,
false or "census"; HolderPolicyError otherwise).
The v4 quote add-on (run B18; off unless p9.yaml has params.addon): every mode validates that block and p9MonitorFile's
addon block as the crank parses them, and refuses (AddonConfigError) an addon.keeper that is not in operations.json
wallets, is a holder wallet or is the hub, an addon.recorder with no { mode: "recorded" } reader binding, addon.m1Pools with no { mode: "safe" }
binding, and send.json modules.addon true with no block. After the full and --post-deploy success line, a warning on
stderr when addon.keeper is a crank wallet: production requires a dedicated key, role "addon" (a warning, not a refusal).
It does NOT test what UID 1000 can read (the bootstrap-mode log does; HANDOFF step 0).
The full mode refuses KEEPER_SEND=1 and any send switch that is true, by design. It ignores
KEEPER_BOOTSTRAP, so it also runs from a bootstrap-mode shell.

Environment (the service's own):
  KEEPER_CHAIN_ID=5042, KEEPER_DB_PATH, KEEPER_OPERATIONS_FILE, KEEPER_MODULES_DIR, KEEPER_RPC_URLS,
  KEEPER_SEND=0; optional KEEPER_KEYSTORES, KEEPER_PASSWORD_FILE, KEEPER_HOLDER_KEYSTORES, ...

Examples:
  node /app/scripts/handoff-check.ts

After the full and --post-deploy success line, one reminder line on stderr (run B14, AF-238): the external dead-man
monitor (HANDOFF step 4, H23) is required before KEEPER_SEND=1; this check cannot see it and verifies nothing about it.

Exit codes:
  0  one JSON line: {"chainId":5042,"endpoints":N,"modules":[...],"wallets":{...},"send":false}; with --pre-deploy
     "send" is KEEPER_SEND as set, "mode":"pre-deploy" and "d1":{"webhook":"ok","p8-source":"ok",
     "p9-module-on":"deferred until deploy",…}; with --post-deploy "send" as set, "mode":"post-deploy" and every "d1"
     condition "ok"
  1  "handoff check failed: <RefusalName>: <reason>; inspect host config locally" on stderr. Every refusal
     is named (SendNotOffError, HostFileError, ApiTokenTooShortError, SendControlFileError, TwapGuardBandError,
     HolderPolicyError, ...) and its
     reason names the setting to fix, never a path, URL or secret. Any argument but --pre-deploy or
     --post-deploy (or --help) is a UsageError, exit 1.
`;

/**
 * Run B14 item 3 (AF-238, M 2026-10-26): the external dead-man monitor is required before KEEPER_SEND=1. An offline check
 * cannot see a monitor outside the host, so this is a reminder on stderr after the full and --post-deploy success line,
 * never a verdict.
 */
export const H23_REMINDER = "reminder (AF-238; not checked here): the external dead-man monitor (HANDOFF step 4, H23) polling /healthz and paging on a channel separate from the keeper's bot is required before KEEPER_SEND=1; handoff-check cannot see it";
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

/**
 * Run B9 item 1 (AF-160): every refusal handoff-check makes, by name. Each is an OperatorConfigError, so the command
 * line prints its name and message; each message names the setting to fix (an environment variable, an operations.json
 * field, a module file), never a path, URL or secret.
 */
const refusal = (name: string) => class extends OperatorConfigError {
  constructor(message: string) { super(message); this.name = name; }
};
/** An argument other than --pre-deploy, --post-deploy or --help. */
export const UsageError = refusal("UsageError");
/** KEEPER_CHAIN_ID is not Arc mainnet (5042). */
export const WrongChainError = refusal("WrongChainError");
/** The full mode's sending-off gate: KEEPER_SEND=1, a module's send: true, or a send.json switch that is true. */
export const SendNotOffError = refusal("SendNotOffError");
/** A setting the hand-off needs is absent (KEEPER_OPERATIONS_FILE, sendControlFile, p9MonitorFile). */
export const MissingSettingError = refusal("MissingSettingError");
/** A configured file is missing, unreadable or not a regular file; named by its setting and the error code. */
export const HostFileError = refusal("HostFileError");
/** operations.json is not valid JSON or fails its validator. */
export const OperationsFileError = refusal("OperationsFileError");
/** The API token file is shorter than the API's 24-byte minimum. */
export const ApiTokenTooShortError = refusal("ApiTokenTooShortError");
/** send.json is not valid JSON, not an object, or has a key or switch the gate does not know. */
export const SendControlFileError = refusal("SendControlFileError");
/** operations.json ledgerFile is not valid JSON or not a valid ledger policy. */
export const LedgerPolicyError = refusal("LedgerPolicyError");
/** Run B14 item 2: operations.json holderFile is not valid JSON or not a valid holder policy (`holderPolicy`: p8 is true, false or "census", ...). */
export const HolderPolicyError = refusal("HolderPolicyError");
/** loadConfig's problems (KEEPER_* variables, module files), each with any URL or path reduced. */
export const KeeperConfigError = refusal("KeeperConfigError");
/**
 * Run B14 item 1 (AF-29; M, 2026-10-26): `--post-deploy` with the P9 module on and no `twapGuard.band` in the monitor
 * file. The band is a deploy-day measurement with no default; without it the automatic TWAP guard chooses and shows
 * a venue for every one-pool quote (EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted: the deploy config's
 * admitAtDeploy false, run B16 item 8) but compares nothing, and
 * `p9:twap-guard-missing:<quote>` holds with the reason "no band". The full and `--pre-deploy` modes do not refuse:
 * the band cannot exist before the deploy measurements.
 */
export const TwapGuardBandError = refusal("TwapGuardBandError");
/**
 * Run B18 item 4: the v4 quote add-on's settings do not hold together: p9.yaml params.addon, p9MonitorFile `addon` or its
 * reader bindings, the wallet inventory, or send.json modules.addon on with nothing to run it. Every mode that reads the
 * files checks it (the add-on is enabled only after deploy day; a host with no add-on block has nothing to check).
 */
export const AddonConfigError = refusal("AddonConfigError");

const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;

function regularFile(path: string, label: string): number {
  let stat;
  try { stat = statSync(path); }
  catch (error) { throw new HostFileError(`${label} names a file that cannot be read (${String(errorCode(error) ?? "unreadable")})`); }
  if (!stat.isFile()) throw new HostFileError(`${label} is not a regular file`);
  return stat.size;
}

/** A configured JSON file's content; a read error by its code only, a parse error by name (it can quote the file). */
function readJson(path: string, label: string, Refusal: new (message: string) => OperatorConfigError): unknown {
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (error) { throw new HostFileError(`${label} names a file that cannot be read (${String(errorCode(error) ?? "unreadable")})`); }
  try { return JSON.parse(text); }
  catch { throw new Refusal(`${label} is not valid JSON`); }
}

/** URLs and absolute paths in a loadConfig problem, reduced (registered secrets are scrubbed first). */
export function safeProblem(problem: string): string {
  return scrub(problem).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, "<url>").replace(/(^|[\s'"(=])\/[^\s'"),;]*/g, "$1<path>");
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

/** Run B18 item 4: the add-on's blocks, as the crank parses them, and what they need of each other. Fixed text and setting names only. */
function checkAddon(cfg: Pick<KeeperConfig, "modules">, ops: OperationsConfig, switches: Record<string, boolean>): void {
  const message = (error: unknown) => error instanceof SyntaxError ? "not valid JSON" : error instanceof Error ? error.message : "invalid";
  let addon: ReturnType<typeof parseAddonConfig>;
  try { addon = parseAddonConfig((cfg.modules.p9?.params as { addon?: unknown } | undefined)?.addon); }
  catch (error) { throw new AddonConfigError(`p9.yaml params.addon: ${message(error)}`); }
  if (switches.addon === true && !addon) throw new AddonConfigError("send.json modules.addon is true but p9.yaml has no params.addon block: there is nothing to feed; set modules.addon false, or add the block");
  if (addon) {
    const wallet = ops.wallets.find(w => w.address.toLowerCase() === addon!.keeper);
    if (!wallet) throw new AddonConfigError("p9.yaml params.addon.keeper is not in operations.json wallets: no lane could send its pokes");
    if (wallet.role === "holder") throw new AddonConfigError("p9.yaml params.addon.keeper is a holder wallet in operations.json wallets: it can never feed, because the crank opens no lane for a holder wallet; give the duty a dedicated wallet, role \"addon\"");
    if (wallet.role === "hub") throw new AddonConfigError("p9.yaml params.addon.keeper is the hub wallet in operations.json wallets: a hub lane sends only ops");
  }
  if (!ops.p9MonitorFile) { if (addon) throw new AddonConfigError("p9.yaml params.addon needs p9MonitorFile: its alerts run in the P9 monitor"); return; }
  let monitor: { readers?: Record<string, { mode?: string; recorder?: string; feed?: string }>; addon?: unknown };
  try { monitor = JSON.parse(readFileSync(ops.p9MonitorFile, "utf8")) as typeof monitor; }
  catch { return; } // refused as the p9-monitor condition, by name, below
  const readers = Object.values(monitor?.readers ?? {});
  let policy: ReturnType<typeof parseAddonMonitor>;
  try { policy = parseAddonMonitor(monitor?.addon); }
  catch (error) { throw new AddonConfigError(`p9MonitorFile addon: ${message(error)}`); }
  if (addon && !readers.some(r => r?.mode === "recorded" && r.recorder?.toLowerCase() === addon!.recorder))
    throw new AddonConfigError("p9.yaml params.addon.recorder has no reader binding in p9MonitorFile: add the recorded reader's address to readers with { \"mode\": \"recorded\", \"recorder\": <addon.recorder> }");
  if (policy && Object.keys(policy.m1Pools).length > 0 && !readers.some(r => r?.mode === "safe"))
    throw new AddonConfigError("p9MonitorFile addon.m1Pools needs the Safe price reader bound in readers: { \"mode\": \"safe\", \"feed\": <the price feed> }");
}

/**
 * B18 follow-up (M, 2026-11-02): addon.keeper must be a dedicated wallet in production. A warning, never a refusal, and not
 * part of the success line. Fixed text and setting names only.
 */
export function addonKeeperWarning(cfg: Pick<KeeperConfig, "modules">, ops: OperationsConfig): string | null {
  const addon = parseAddonConfig((cfg.modules.p9?.params as { addon?: unknown } | undefined)?.addon);
  const role = addon && ops.wallets.find(w => w.address.toLowerCase() === addon.keeper)?.role;
  const dedicated = 'production requires a dedicated key: give the duty its own wallet, role "addon" in operations.json wallets, and make that wallet recorder.isKeeper';
  if (role === "crank") return `warning: p9.yaml params.addon.keeper is a crank wallet in operations.json; ${dedicated}. Sharing it, its lane is held for every due poke, which delays cranks`;
  return null;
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
  throw new UsageError("usage: node scripts/handoff-check.ts [--pre-deploy | --post-deploy]");
}

export function checkHandoff(input: NodeJS.ProcessEnv, mode: HandoffMode = "full", warnings: string[] = []): HandoffResult {
  // This check is offline and runs no keeper process, so it also works from a bootstrap-mode shell.
  const env: NodeJS.ProcessEnv = { ...input };
  delete env.KEEPER_BOOTSTRAP;
  // The service launcher removes holder-only variables before strict child config loads.
  // Check that same boundary here, including the disjoint path assertion.
  let cfg: KeeperConfig;
  try { cfg = loadConfig(childEnvironment("crank", env)); }
  catch (error) {
    if (error instanceof ConfigError)
      throw new KeeperConfigError(`invalid config (${error.problems.length}): ${error.problems.map(safeProblem).join("; ")}`);
    // A module file or directory the loader could not read (it names the path): by its code only.
    throw new HostFileError(`KEEPER_MODULES_DIR or a module file in it cannot be read (${String(errorCode(error) ?? "unreadable")})`);
  }
  if (cfg.chainId !== 5042) throw new WrongChainError(`handoff requires Arc chain 5042: KEEPER_CHAIN_ID is ${cfg.chainId}, set KEEPER_CHAIN_ID=5042`);
  // AF-24c: once the P9 module is on, the conditions --pre-deploy defers are checkable and must be checked.
  const p9Mode = cfg.modules.p9?.mode;
  if (mode === "pre-deploy" && (p9Mode === "MONITOR" || p9Mode === "CRANK"))
    throw new OperatorConfigError(`--pre-deploy refused: p9.yaml mode is ${p9Mode}, so the P9 module is on and disclosure D-1's deferred conditions (${D1_DEFERRED_UNTIL_DEPLOY.join(", ")}) must be checked; run handoff-check --post-deploy (AF-24c)`);
  // AF-24c: --post-deploy runs on a host that may already send (P6/P7 after the 72 h run, the P8 failover, AF-25),
  // so it skips only the refusals that require sending to be off; every other check stands. AF-86 (run B4): so does
  // --pre-deploy, for the host between step 3.5 (sending on) and Portal 9's deploy; it still refuses P9 on (above).
  const sendingOff = mode === "full";
  const sendingOn = "a host that already sends is checked with --pre-deploy or --post-deploy";
  if (sendingOff && cfg.send) throw new SendNotOffError(`first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 (${sendingOn})`);
  for (const module of Object.values(cfg.modules)) {
    if (sendingOff && module?.send) throw new SendNotOffError(`${module.name} must have send: false for the first host run: ${module.name}.yaml has send: true (${sendingOn})`);
  }
  const operationsFile = env.KEEPER_OPERATIONS_FILE;
  if (!operationsFile) throw new MissingSettingError("KEEPER_OPERATIONS_FILE is required: set it to the path of operations.json");
  regularFile(operationsFile, "KEEPER_OPERATIONS_FILE");
  readJson(operationsFile, "KEEPER_OPERATIONS_FILE", OperationsFileError);
  let ops: OperationsConfig;
  try { ops = operationsConfig(operationsFile); }
  // Its validator's messages are fixed text (no value, path or secret).
  catch (error) { throw new OperationsFileError(`operations.json: ${error instanceof Error ? error.message : "invalid"}`); }
  // Run B8 item 1: the service starts the holder only when operations.json sets holderFile
  // (src/processes/service.ts), so its environment is built and checked only then.
  const holderEnv = ops.holderFile ? holderEnvironment(env) : {};
  if (ops.holderFile && env.KEEPER_HOLDER_KEYSTORES) loadConfig(holderEnv);
  // AF-26b (b): the crank, holder and ledger refuse an endpoint off the official Arc hosts and rpc.paidNodeHosts.
  const hosts = rpcHostProblems(cfg.rpc.endpoints.map(e => e.url), ops.rpc?.paidNodeHosts ?? []);
  if (hosts.length) throw new OperatorConfigError(`RPC endpoints refused (AF-26b): ${hosts.join("; ")}`);
  // A token shorter than 24 bytes cannot satisfy the API's minimum length.
  // The runtime checks the trimmed token; this offline check never reads it.
  if (regularFile(ops.apiTokenFile, "operations.json apiTokenFile") < 24)
    throw new ApiTokenTooShortError("API token file is too short: operations.json apiTokenFile holds fewer than 24 bytes, and the API requires a token of at least 24 characters");
  if (!ops.sendControlFile) throw new MissingSettingError("sendControlFile is required for host handoff: operations.json has none");
  regularFile(ops.sendControlFile, "operations.json sendControlFile");
  const control = readJson(ops.sendControlFile, "operations.json sendControlFile", SendControlFileError);
  if (!control || typeof control !== "object" || Array.isArray(control)
      || Object.keys(control).some(k => !["send", "modules"].includes(k)))
    throw new SendControlFileError("invalid send control file: it must be an object with only \"send\" and \"modules\"");
  const gate = control as {send?: unknown; modules?: unknown};
  const switches = SEND_SWITCHES;
  if (typeof gate.send !== "boolean" || !gate.modules || typeof gate.modules !== "object" || Array.isArray(gate.modules)
      || Object.entries(gate.modules).some(([k, v]) => !switches.includes(k) || typeof v !== "boolean"))
    throw new SendControlFileError(`invalid send control file: every switch must be true or false, and modules may name only ${switches.join(", ")}`);
  const on = [...(gate.send ? ["send"] : []), ...Object.entries(gate.modules).filter(([, v]) => v).map(([k]) => `modules.${k}`)];
  if (sendingOff && on.length)
    throw new SendNotOffError(`all send control switches must be false for the first host run: true in send.json: ${on.join(", ")} (${sendingOn})`);
  if (cfg.modules.p9?.mode !== "OFF" && cfg.modules.p9 && !ops.p9MonitorFile)
    throw new MissingSettingError(`Portal 9 requires p9MonitorFile: p9.yaml mode is ${cfg.modules.p9.mode} and operations.json has no p9MonitorFile`);
  // H-1: the crank refuses a webhook file it could never deliver through; refuse it here first.
  if (ops.webhookFile) {
    regularFile(ops.webhookFile, "operations.json webhookFile");
    // Its validator's refusals are OperatorConfigErrors; a read error names the path, so by its code only.
    try { webhook(ops); }
    catch (error) {
      if (error instanceof OperatorConfigError) throw error;
      throw new HostFileError(`operations.json webhookFile names a file that cannot be read (${String(errorCode(error) ?? "unreadable")})`);
    }
  }
  for (const [path, label] of [[ops.holderFile, "operations.json holderFile"],
    [ops.ledgerFile, "operations.json ledgerFile"], [ops.p9MonitorFile, "operations.json p9MonitorFile"],
    [cfg.sender?.passwordFile, "KEEPER_PASSWORD_FILE"], [holderEnv.KEEPER_PASSWORD_FILE, "KEEPER_HOLDER_PASSWORD_FILE"],
    ...(cfg.sender?.keystores ?? []).map((p, i) => [p, `KEEPER_KEYSTORES[${i}]`]),
    ...(holderEnv.KEEPER_KEYSTORES ?? "").split(/[,\n]/).filter(Boolean).map((p, i) => [p, `KEEPER_HOLDER_KEYSTORES[${i}]`])] as const) {
    if (path) regularFile(path, label);
  }
  // Run B14 item 2: the holder's policy file as the holder parses it (p8: true, false or "census"; the intervals, the
  // P6/P7 starts); its validator's messages are fixed text, a parse error is named without quoting the file.
  if (ops.holderFile) {
    try { holderPolicy(ops.holderFile); }
    catch (error) { throw new HolderPolicyError(`operations.json holderFile: ${error instanceof SyntaxError ? "not valid JSON" : error instanceof Error ? error.message : "invalid holder policy"}`); }
  }
  checkAddon(cfg, ops, gate.modules as Record<string, boolean>);
  // AF-115 (d) (R3): the crank's own module checks, so a module file the crank refuses (v3.yaml without a ledgerFile,
  // p6p7.yaml with params) fails here too (after the files above are known to exist). Its messages name the module only.
  if (ops.ledgerFile) readJson(ops.ledgerFile, "operations.json ledgerFile", LedgerPolicyError);
  try { checkCrankModules(cfg.modules, ops); }
  catch (error) {
    if (error instanceof OperatorConfigError) throw error;
    // Only ledgerPolicy throws otherwise; the file was read and parsed above, so this is its validator.
    throw new LedgerPolicyError(`operations.json ledgerFile: ${error instanceof Error ? error.message : "invalid ledger policy"}`);
  }
  // AF-24: the hand-off fails unless every condition D-1's last sentence rests on holds. AF-24b: before Portal 9 is
  // deployed, only those that need none of its addresses; the others are named as deferred.
  const checked = mode === "pre-deploy" ? D1_PRE_DEPLOY : D1_CONDITIONS;
  const missing = missingD1Conditions(cfg, ops, checked);
  if (missing.length) throw new OperatorConfigError(`disclosure D-1 conditions missing (${missing.length} of ${checked.length}${mode === "pre-deploy" ? `, pre-deploy; deferred until deploy: ${D1_DEFERRED_UNTIL_DEPLOY.join(", ")}` : ""}): ${missing.join("; ")}`);
  // Run B14 item 1: after the deploy, a one-pool quote's guard needs the band (the automatic venue is chosen without it,
  // but nothing is compared until the band is set from the deploy measurements, AF-29).
  if (mode === "post-deploy" && p9Mode !== undefined && p9Mode !== "OFF" && ops.p9MonitorFile) {
    let band: unknown;
    try { band = parseTwapGuard((JSON.parse(readFileSync(ops.p9MonitorFile, "utf8")) as { twapGuard?: unknown }).twapGuard).band; }
    catch { band = undefined; } // an unreadable or invalid monitor file was already refused as p9-monitor above
    if (band === undefined)
      throw new TwapGuardBandError(`Portal 9 is on (p9.yaml mode ${p9Mode}) and p9MonitorFile sets no twapGuard.band: every one-pool quote (EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted) has its second venue chosen automatically but nothing is compared until the band is set from the deploy measurements (AF-29, no default); set twapGuard.band.warnBps and band.criticalBps`);
  }
  // An `addon` wallet is counted only when there is one: the success line is compared exactly (the CI image job).
  const wallets: Record<string, number> = {crank: 0, holder: 0, hub: 0};
  for (const wallet of ops.wallets) wallets[wallet.role] = (wallets[wallet.role] ?? 0) + 1;
  const keeperWarning = mode === "pre-deploy" ? null : addonKeeperWarning(cfg, ops);
  if (keeperWarning) warnings.push(keeperWarning);
  const result: HandoffResult = {chainId: cfg.chainId, endpoints: cfg.rpc.endpoints.length,
    modules: Object.values(cfg.modules).filter(m => m?.mode !== "OFF").map(m => m!.name).sort(), wallets, send: cfg.send};
  if (mode === "full") return result;
  const d1 = Object.fromEntries(D1_CONDITIONS.map(c => [c, checked.includes(c) ? "ok" : "deferred until deploy"]));
  return {...result, mode, d1: d1 as NonNullable<HandoffResult["d1"]>};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) {
  try {
    const mode = handoffMode(process.argv.slice(2));
    const warnings: string[] = [];
    process.stdout.write(JSON.stringify(checkHandoff(process.env, mode, warnings)) + "\n");
    // Run B14 item 3: the reminder is not part of the success line (stdout is compared exactly by the CI image job).
    if (mode !== "pre-deploy") process.stderr.write(H23_REMINDER + "\n");
    for (const warning of warnings) process.stderr.write(warning + "\n");
  } catch (cause) {
    // Config errors may embed operator paths or endpoint URLs with credentials. Only an
    // OperatorConfigError is written to name no path, URL or secret, so only its message is shown; anything else
    // (none is known, run B9 item 1) by name and error code.
    const code = errorCode(cause);
    const what = cause instanceof OperatorConfigError ? `${cause.name}: ${cause.message}`
      : `${cause instanceof Error ? cause.name : "Error"}${typeof code === "string" ? ` (${code})` : ""}`;
    process.stderr.write(`handoff check failed: ${what}; inspect host config locally\n`);
    process.exitCode = 1;
  }
}
