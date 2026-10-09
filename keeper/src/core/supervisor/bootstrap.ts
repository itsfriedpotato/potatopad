/**
 * Volume bootstrap (2026-10-07, HANDOFF step 0). A fresh Railway volume has no operations.json,
 * secrets or keystores, and the normal start exits at once without them, so the restart loop
 * leaves no shell to place them with. With KEEPER_BOOTSTRAP set (to ANY value, including "0" or
 * empty: only deleting the variable leaves the mode) processes/service.ts runs this instead of
 * its children: the service stays up with nothing running (no crank, API, holder or ledger; no
 * store opened, no RPC call, nothing signed; KEEPER_SEND is forced to "0"), and logs what is still
 * missing every time that changes, so the operator can `railway ssh` in and place the files.
 *
 * The checks run after the service dropped to UID 1000, so "unreadable" is what the keeper itself
 * would hit. Keystores, password files and the API token are only stat()ed and access()-checked,
 * never opened or read. Only paths and states are logged: never a file's content, never an RPC URL.
 */
import { accessSync, constants, readdirSync, readFileSync, statSync } from "node:fs";
import type { Logger } from "../log/index.ts";
import { OperatorConfigError, operationsConfig, webhook } from "./config.ts";
import type { OperationsConfig } from "./config.ts";
import { notifyDirect } from "../alerts/engine.ts";
import { rawKeyProblems } from "../signer/env.ts";

export const BOOTSTRAP_ENV = "KEEPER_BOOTSTRAP";
/** Bootstrap is left only when the variable is absent: "0", "false" or "" all stay in bootstrap. */
export const bootstrapRequested = (env: NodeJS.ProcessEnv): boolean => env[BOOTSTRAP_ENV] !== undefined;

export type ItemState = "ok" | "unset" | "missing" | "unreadable" | "not-a-file" | "not-a-directory" | "invalid";
export interface BootstrapItem { item: string; path?: string; state: ItemState; note?: string }
export interface BootstrapReport { ready: boolean; items: BootstrapItem[] }

const paths = (value: string | undefined) => (value ?? "").split(/[,\n]/).map(p => p.trim()).filter(Boolean);

/**
 * Review round 1 (H1): a path variable is where an operator who is placing secrets pastes the secret itself
 * (a password into KEEPER_PASSWORD_FILE, a keystore JSON or hex key into KEEPER_KEYSTORES). Only a value
 * shaped like a plain absolute path is ever logged or touched; anything else is withheld.
 */
const PATH_SHAPE = /^\/[A-Za-z0-9._\/-]{1,255}$/;
// A hex run of 32+ characters may be key material; exactly 40 is an address (geth-style UTC--…--<address>,
// /state/keys/0x<address>) and is allowed (review round 2, L-2).
export const plainPath = (value: string) => PATH_SHAPE.test(value) && !(value.match(/[0-9a-fA-F]+/g) ?? []).some(run => run.length >= 32 && run.length !== 40);

/** stat + access(R_OK) as the current user. Never opens the file. */
function probe(item: string, path: string, kind: "file" | "directory" = "file"): BootstrapItem {
  if (!plainPath(path)) return { item, state: "invalid", note: "value is not a plain absolute file path (withheld; it may be a secret: put secrets in files, never in variables)" };
  let stat;
  try { stat = statSync(path); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { item, path, state: code === "EACCES" ? "unreadable" : "missing", ...(code && code !== "ENOENT" && code !== "EACCES" ? { note: code } : {}) };
  }
  if (kind === "file" && !stat.isFile()) return { item, path, state: "not-a-file" };
  if (kind === "directory" && !stat.isDirectory()) return { item, path, state: "not-a-directory" };
  try { accessSync(path, kind === "directory" ? constants.R_OK | constants.X_OK : constants.R_OK); } catch {
    return { item, path, state: "unreadable", note: `not readable by uid ${process.getuid?.() ?? "?"}: chown 1000:1000` };
  }
  return { item, path, state: "ok" };
}

const safeError = (error: unknown) => error instanceof OperatorConfigError ? error.message : error instanceof SyntaxError ? "not valid JSON" : error instanceof Error ? error.message.slice(0, 200) : "invalid";

export function bootstrapReport(env: NodeJS.ProcessEnv): BootstrapReport {
  const items: BootstrapItem[] = [];
  // Names only: the same raw-key refusal loadConfig applies, without ever echoing a value.
  for (const bad of rawKeyProblems(env)) items.push({ item: bad.split(" ")[0]!, state: "invalid", note: "raw private key in the environment is refused (value withheld): remove the variable" });
  const required = (item: string, value: string | undefined, kind: "file" | "directory" = "file") =>
    items.push(value ? probe(item, value, kind) : { item, state: "unset" });
  items.push(env.KEEPER_CHAIN_ID === "5042" ? { item: "KEEPER_CHAIN_ID", state: "ok" } : { item: "KEEPER_CHAIN_ID", state: env.KEEPER_CHAIN_ID ? "invalid" : "unset", note: "must be 5042" });
  // The URLs carry provider tokens: only their count is reported.
  const rpc = paths(env.KEEPER_RPC_URLS?.replace(/\s+/g, ","));
  items.push(rpc.length ? { item: "KEEPER_RPC_URLS", state: "ok", note: `${rpc.length} endpoint(s)` } : { item: "KEEPER_RPC_URLS", state: "unset" });
  required("KEEPER_MODULES_DIR", env.KEEPER_MODULES_DIR, "directory");
  const modules = items[items.length - 1]!;
  if (modules.state === "ok") {
    const yaml = readdirSync(env.KEEPER_MODULES_DIR!).filter(f => f.endsWith(".yaml")).sort();
    modules.note = yaml.length ? yaml.join(",") : "no <module>.yaml yet (first run: p6p7.yaml)";
  }
  required("KEEPER_OPERATIONS_FILE", env.KEEPER_OPERATIONS_FILE);
  let ops: OperationsConfig | undefined;
  if (items[items.length - 1]!.state === "ok") {
    try { ops = operationsConfig(env.KEEPER_OPERATIONS_FILE!); } catch (error) {
      items[items.length - 1] = { item: "KEEPER_OPERATIONS_FILE", path: env.KEEPER_OPERATIONS_FILE!, state: "invalid", note: safeError(error) };
    }
  }
  if (ops) {
    if (env.PORT !== undefined && env.PORT !== String(ops.port)) items.push({ item: "PORT", state: "invalid", note: `must equal operations.json port ${ops.port}` });
    const token = probe("apiTokenFile", ops.apiTokenFile);
    // Size from stat only: the token itself is never read here.
    if (token.state === "ok" && statSync(ops.apiTokenFile).size < 24) Object.assign(token, { state: "invalid", note: "shorter than 24 bytes" });
    items.push(token);
    if (ops.webhookFile) {
      const hook = probe("webhookFile", ops.webhookFile);
      if (hook.state === "ok") try { webhook(ops); } catch (error) { Object.assign(hook, { state: "invalid", note: safeError(error) }); }
      items.push(hook);
    } else items.push({ item: "webhookFile", state: "unset", note: "required before sending (G-8)" });
    if (ops.sendControlFile) {
      const control = probe("sendControlFile", ops.sendControlFile);
      if (control.state === "ok") try {
        const gate = JSON.parse(readFileSync(ops.sendControlFile, "utf8")) as { send?: unknown };
        control.note = gate?.send === false ? "send: false" : "send is not false: the first real start must use send: false";
      } catch (error) { Object.assign(control, { state: "invalid", note: safeError(error) }); }
      items.push(control);
    } else items.push({ item: "sendControlFile", state: "unset", note: "required before sending" });
    for (const [item, path] of [["p9MonitorFile", ops.p9MonitorFile], ["holderFile", ops.holderFile], ["ledgerFile", ops.ledgerFile]] as const)
      if (path) items.push(probe(item, path));
  }
  // Key material: existence and readability only. Never opened, never read, never logged.
  if (env.KEEPER_KEYSTORES) {
    for (const path of paths(env.KEEPER_KEYSTORES)) items.push(probe("KEEPER_KEYSTORES", path));
    required("KEEPER_PASSWORD_FILE", env.KEEPER_PASSWORD_FILE);
  }
  if (env.KEEPER_HOLDER_KEYSTORES) {
    for (const path of paths(env.KEEPER_HOLDER_KEYSTORES)) items.push(probe("KEEPER_HOLDER_KEYSTORES", path));
    required("KEEPER_HOLDER_PASSWORD_FILE", env.KEEPER_HOLDER_PASSWORD_FILE);
  }
  return { ready: items.every(i => i.state === "ok" || (i.state === "unset" && (i.item === "webhookFile" || i.item === "sendControlFile"))), items };
}

export const BOOTSTRAP_STEPS = [
  "bootstrap mode: nothing runs (no crank, API, holder or ledger; no store, RPC or signing); KEEPER_SEND forced to 0",
  "place files from a shell in this service (railway ssh); pipe secrets in on stdin (cat > FILE), never as variables or arguments",
  "chown -R 1000:1000 /state/config /state/secrets /state/keys && chmod 0400 the secrets and keystores",
  "node /app/scripts/handoff-check.ts must print one JSON line",
  "then DELETE the KEEPER_BOOTSTRAP variable (setting it to 0 is not enough) and redeploy with KEEPER_SEND=0",
];

/** Day-one D1 item 7: bootstrap forces SEND=0 and runs nothing — a silent stop. Said once, loud, for Telegram. */
export const BOOTSTRAP_ALERT = "keeper is in BOOTSTRAP mode: KEEPER_SEND is forced to 0 and NOTHING is running (no crank, API, holder or ledger). It stays up only so files can be placed. Delete the KEEPER_BOOTSTRAP variable (setting it to 0 is not enough) and redeploy to leave this mode.";

/** Day-one D1 item 7: build a direct Telegram/Discord notifier from the bootstrap env, or undefined if the
 * webhook config is absent or not yet valid (then the log warning is the only channel). Reads config, which
 * is bootstrap's own job (service.ts stays config-free before entering bootstrap, per H-1). */
function defaultBootstrapNotify(env: NodeJS.ProcessEnv): ((message: string) => Promise<void>) | undefined {
  try {
    const hook = webhook(operationsConfig(env.KEEPER_OPERATIONS_FILE ?? ""));
    return hook ? (message: string) => notifyDirect(hook, message) : undefined;
  } catch { return undefined; }
}

/**
 * Stay up with nothing running until `signal` aborts. Logs the steps once, then the report at start
 * and whenever it changes (checked every `intervalMs`). Day-one D1 item 7: bootstrap also alerts through
 * `notify` (a Telegram/Discord channel, when one is configured) at startup and on every check, because this
 * SEND=0 stop is otherwise silent — no store is opened and no /healthz runs in bootstrap mode.
 */
export async function runBootstrap(env: NodeJS.ProcessEnv, opts: { signal: AbortSignal; log: Logger; intervalMs?: number; notify?: ((message: string) => void | Promise<void>) | undefined }): Promise<void> {
  const { signal, log } = opts;
  log.warn("keeper bootstrap mode", { steps: BOOTSTRAP_STEPS, ...(env.KEEPER_SEND === "1" ? { ignored: "KEEPER_SEND=1 has no effect in bootstrap mode" } : {}) });
  // Day-one D1 item 7: default the channel from the env bootstrap already reads (not from service.ts, which
  // must enter bootstrap before reading any config). Best effort: a missing/invalid webhook leaves it silent.
  const notify = opts.notify ?? defaultBootstrapNotify(env);
  const alert = () => { void (async () => { try { await notify?.(BOOTSTRAP_ALERT); } catch (error) { log.warn("bootstrap alert could not be delivered", { error: safeError(error) }); } })(); };
  let last = "";
  const check = () => {
    alert();
    let report: BootstrapReport;
    try { report = bootstrapReport(env); } catch (error) {
      report = { ready: false, items: [{ item: "bootstrap check", state: "invalid", note: safeError(error) }] };
    }
    const text = JSON.stringify(report);
    if (text === last) return;
    last = text;
    log[report.ready ? "info" : "warn"](report.ready ? "bootstrap: every configured file is in place; run handoff-check, then delete KEEPER_BOOTSTRAP"
      : "bootstrap: still missing", { ready: report.ready, missing: report.items.filter(i => i.state !== "ok"), present: report.items.filter(i => i.state === "ok") });
  };
  check();
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setInterval(check, opts.intervalMs ?? 60_000);
    signal.addEventListener("abort", () => { clearInterval(timer); resolve(); }, { once: true });
  });
}
