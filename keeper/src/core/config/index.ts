/**
 * Config: environment for the process, one YAML file per module.
 *
 * FAIL CLOSED. Every problem is collected and thrown together as one
 * ConfigError; nothing falls back to a default that would change behaviour on a
 * typo. Unknown keys are errors (a misspelt `sned: true` must not be ignored).
 * The kill switch defaults to OFF: `KEEPER_SEND` absent means no signing
 * (R-SUP-4), and a module sends only if both the global switch and its own
 * `send: true` are on.
 *
 * Secrets never come from YAML (R-SEC-2). A module file with a secret-shaped key
 * is refused, so a password pasted into a committed file stops the process
 * instead of being read.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { safeUrl } from "../log/index.ts";
import type { Level } from "../log/index.ts";
import { rawKeyProblems } from "../signer/env.ts";

export const ARC_MAINNET_CHAIN_ID = 5042;

export const MODULE_NAMES = ["legacy", "p6p7", "p8", "p9", "v3"] as const;
export type ModuleName = (typeof MODULE_NAMES)[number];
export type ModuleMode = "CRANK" | "MONITOR" | "OFF";

export interface EndpointConfig {
  url: string;
  /** Lower is preferred. Index in KEEPER_RPC_URLS. */
  priority: number;
  /** Not measurable without sending, so it is configured. GK-1 never sends. */
  canSend: boolean;
  /** Upper bounds. The startup probe measures; config can only lower. */
  logsMaxRange?: number;
  batchMax?: number;
}

export interface ModuleConfig {
  name: ModuleName;
  mode: ModuleMode;
  send: boolean;
  /** Module-specific keys, validated by the module itself (GK-3 onward). */
  params: Record<string, unknown>;
}

/** GK-2. Present only when KEEPER_KEYSTORES is set. */
export interface SenderConfig {
  /** One lane per keystore file. */
  keystores: string[];
  /** The keystore password is read from this file, never from argv or a variable. */
  passwordFile: string;
  gas: { maxGas: bigint; maxGasPriceWei: bigint; marginPct: number; headroomPct: number; balanceFloorWei: bigint };
  dropMs: number;
  leaseTtlMs: number;
  /** Audit A-1: blocks before an inclusion is settled. Arc finalises each block as served: 1. Raise it on a chain that reorgs. */
  confirmDepth: number;
}

export interface KeeperConfig {
  chainId: number;
  dbPath: string;
  logLevel: Level;
  send: boolean;
  rpc: { endpoints: EndpointConfig[]; timeoutMs: number };
  modules: Partial<Record<ModuleName, ModuleConfig>>;
  sender: SenderConfig | undefined;
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`invalid config (${problems.length}):\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

const SECRET_KEY = /pass(word|phrase)?|secret|private_?key|mnemonic|seed|api_?key|keystore|token_?auth|bearer/i;

const ENV_KEYS = new Set([
  "KEEPER_CHAIN_ID",
  "KEEPER_DB_PATH",
  "KEEPER_LOG_LEVEL",
  "KEEPER_SEND",
  "KEEPER_RPC_URLS",
  "KEEPER_RPC_SEND_URLS",
  "KEEPER_RPC_TIMEOUT_MS",
  "KEEPER_RPC_CAPS",
  "KEEPER_MODULES_DIR",
  // GK-2
  "KEEPER_KEYSTORES",
  "KEEPER_PASSWORD_FILE",
  "KEEPER_MAX_GAS",
  "KEEPER_MAX_GAS_PRICE_WEI",
  "KEEPER_GAS_MARGIN_PCT",
  "KEEPER_GAS_PRICE_HEADROOM_PCT",
  "KEEPER_TX_DROP_MS",
  "KEEPER_LEASE_TTL_MS",
  "KEEPER_GAS_FLOOR_WEI",
  "KEEPER_CONFIRM_DEPTH",
  "KEEPER_OPERATIONS_FILE",
  // Audit B-3: set by the service wrapper (processes/service.ts) for its own children only; it strips inherited values.
  "KEEPER_LEASE_GENERATION",
  "KEEPER_LEASE_DEAD_GENERATIONS",
]);

function wei(problems: string[], name: string, raw: string | undefined): bigint | undefined {
  if (raw === undefined || raw === "") {
    problems.push(`${name} is required when KEEPER_KEYSTORES is set (explicit ceilings; no default)`);
    return undefined;
  }
  if (!/^[1-9]\d*$/.test(raw)) {
    problems.push(`${name} must be a positive whole number, got ${JSON.stringify(raw)}`);
    return undefined;
  }
  return BigInt(raw);
}

function senderConfig(problems: string[], env: NodeJS.ProcessEnv): SenderConfig | undefined {
  const raw = env["KEEPER_KEYSTORES"];
  const others = ["KEEPER_PASSWORD_FILE", "KEEPER_MAX_GAS", "KEEPER_MAX_GAS_PRICE_WEI", "KEEPER_GAS_MARGIN_PCT", "KEEPER_GAS_PRICE_HEADROOM_PCT", "KEEPER_TX_DROP_MS", "KEEPER_LEASE_TTL_MS", "KEEPER_GAS_FLOOR_WEI", "KEEPER_CONFIRM_DEPTH"];
  if (raw === undefined || raw.trim() === "") {
    for (const k of others) if (env[k] !== undefined && env[k] !== "") problems.push(`${k} is set but KEEPER_KEYSTORES is not`);
    return undefined;
  }
  // Paths may contain spaces ("Agent Mac"), so the separator is a comma or a newline only.
  const keystores = raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  if (new Set(keystores).size !== keystores.length) problems.push("KEEPER_KEYSTORES lists the same file twice: one key, one lane (R-SND-1)");
  const passwordFile = env["KEEPER_PASSWORD_FILE"] ?? "";
  if (!passwordFile) problems.push("KEEPER_PASSWORD_FILE is required when KEEPER_KEYSTORES is set");
  const maxGasRaw = env["KEEPER_MAX_GAS"];
  const maxGas = wei(problems, "KEEPER_MAX_GAS", maxGasRaw);
  const maxGasPriceWei = wei(problems, "KEEPER_MAX_GAS_PRICE_WEI", env["KEEPER_MAX_GAS_PRICE_WEI"]);
  const floorRaw = env["KEEPER_GAS_FLOOR_WEI"] ?? "0";
  if (!/^\d+$/.test(floorRaw)) problems.push("KEEPER_GAS_FLOOR_WEI must be nonnegative whole wei");
  const balanceFloorWei = /^\d+$/.test(floorRaw) ? BigInt(floorRaw) : 0n;
  const marginPct = intIn(problems, "KEEPER_GAS_MARGIN_PCT", env["KEEPER_GAS_MARGIN_PCT"], 120, 100, 300);
  const headroomPct = intIn(problems, "KEEPER_GAS_PRICE_HEADROOM_PCT", env["KEEPER_GAS_PRICE_HEADROOM_PCT"], 110, 100, 300);
  const dropMs = intIn(problems, "KEEPER_TX_DROP_MS", env["KEEPER_TX_DROP_MS"], 30_000, 2_000, 600_000);
  const leaseTtlMs = intIn(problems, "KEEPER_LEASE_TTL_MS", env["KEEPER_LEASE_TTL_MS"], 60_000, 5_000, 600_000);
  const confirmDepth = intIn(problems, "KEEPER_CONFIRM_DEPTH", env["KEEPER_CONFIRM_DEPTH"], 1, 1, 128);
  if (maxGas === undefined || maxGasPriceWei === undefined) return undefined;
  return { keystores, passwordFile, gas: { maxGas, maxGasPriceWei, marginPct, headroomPct, balanceFloorWei }, dropMs, leaseTtlMs, confirmDepth };
}

function intIn(problems: string[], name: string, raw: string | undefined, def: number, lo: number, hi: number): number {
  if (raw === undefined || raw === "") return def;
  if (!/^\d+$/.test(raw)) {
    problems.push(`${name} must be a whole number, got ${JSON.stringify(raw)}`);
    return def;
  }
  const n = Number(raw);
  if (n < lo || n > hi) problems.push(`${name} must be in [${lo}, ${hi}], got ${n}`);
  return n;
}

function bool01(problems: string[], name: string, raw: string | undefined): boolean {
  if (raw === undefined || raw === "" || raw === "0") return false;
  if (raw === "1") return true;
  problems.push(`${name} must be 0 or 1, got ${JSON.stringify(raw)}`);
  return false;
}

function urls(problems: string[], name: string, raw: string | undefined): string[] {
  const out: string[] = [];
  for (const u of String(raw ?? "").split(/[\s,]+/).filter(Boolean)) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(u);
    } catch {
      problems.push(`${name}: not a URL: ${safeUrl(u)}`);
      continue;
    }
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname)))
      problems.push(`${name}: ${safeUrl(u)} must be https (http only for localhost)`);
    else if (out.includes(u)) problems.push(`${name}: duplicate ${safeUrl(u)}`);
    else out.push(u);
  }
  return out;
}

/**
 * KEEPER_RPC_CAPS lowers measured caps per host: "host=logs:1000/batch:3;host2=logs:100".
 * Keyed by host so the value never repeats a URL path that may carry an API key.
 */
function caps(problems: string[], raw: string | undefined): Map<string, { logsMaxRange?: number; batchMax?: number }> {
  const m = new Map<string, { logsMaxRange?: number; batchMax?: number }>();
  for (const part of String(raw ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
    const [host, spec] = part.split("=");
    if (!host || !spec) {
      problems.push(`KEEPER_RPC_CAPS: cannot parse ${JSON.stringify(part)}`);
      continue;
    }
    const entry: { logsMaxRange?: number; batchMax?: number } = {};
    for (const kv of spec.split("/")) {
      const [k, v] = kv.split(":");
      const n = Number(v);
      if (!v || !/^\d+$/.test(v) || n < 1) problems.push(`KEEPER_RPC_CAPS: ${host}: bad value ${JSON.stringify(kv)}`);
      else if (k === "logs") entry.logsMaxRange = n;
      else if (k === "batch") entry.batchMax = n;
      else problems.push(`KEEPER_RPC_CAPS: ${host}: unknown cap ${JSON.stringify(k)}`);
    }
    m.set(host.toLowerCase(), entry);
  }
  return m;
}

const MODULE_KEYS = new Set(["mode", "send", "params"]);

function secretKeys(v: unknown, path: string, out: string[]): void {
  if (v === null || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) {
    if (SECRET_KEY.test(k)) out.push(`${path}.${k}`);
    secretKeys(x, `${path}.${k}`, out);
  }
}

export function parseModuleYaml(name: string, text: string, problems: string[]): ModuleConfig | undefined {
  if (!(MODULE_NAMES as readonly string[]).includes(name)) {
    problems.push(`module file ${name}.yaml: unknown module (known: ${MODULE_NAMES.join(", ")})`);
    return undefined;
  }
  let doc: unknown;
  try {
    doc = parseYaml(text, { strict: true, uniqueKeys: true });
  } catch (e) {
    problems.push(`${name}.yaml: YAML parse error: ${(e as Error).message.split("\n")[0]}`);
    return undefined;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    problems.push(`${name}.yaml: must be a mapping`);
    return undefined;
  }
  const d = doc as Record<string, unknown>;
  const leaked: string[] = [];
  secretKeys(d, name, leaked);
  for (const p of leaked) problems.push(`${name}.yaml: secret-shaped key ${p} is not allowed in YAML; secrets come from the secret store (R-SEC-2)`);
  for (const k of Object.keys(d)) if (!MODULE_KEYS.has(k)) problems.push(`${name}.yaml: unknown key ${JSON.stringify(k)}`);
  const mode = d["mode"];
  if (mode !== "CRANK" && mode !== "MONITOR" && mode !== "OFF") problems.push(`${name}.yaml: mode must be CRANK, MONITOR or OFF`);
  const send = d["send"] ?? false;
  if (typeof send !== "boolean") problems.push(`${name}.yaml: send must be true or false`);
  if (send === true && mode !== "CRANK") problems.push(`${name}.yaml: send: true requires mode: CRANK`);
  const params = d["params"] ?? {};
  if (params === null || typeof params !== "object" || Array.isArray(params)) problems.push(`${name}.yaml: params must be a mapping`);
  return {
    name: name as ModuleName,
    mode: mode as ModuleMode,
    send: send === true,
    params: (params ?? {}) as Record<string, unknown>,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): KeeperConfig {
  const problems: string[] = [];
  for (const k of Object.keys(env)) if (k.startsWith("KEEPER_") && !ENV_KEYS.has(k)) problems.push(`unknown env ${k}`);
  for (const b of rawKeyProblems(env)) problems.push(`raw private key in the environment is refused (R-SND-5, R-SEC-2): ${b}`);

  const chainId = intIn(problems, "KEEPER_CHAIN_ID", env["KEEPER_CHAIN_ID"], ARC_MAINNET_CHAIN_ID, 1, 2 ** 32);
  const dbPath = env["KEEPER_DB_PATH"] ?? "";
  if (!dbPath) problems.push("KEEPER_DB_PATH is required");
  const level = (env["KEEPER_LOG_LEVEL"] ?? "info") as Level;
  if (!["debug", "info", "warn", "error"].includes(level)) problems.push(`KEEPER_LOG_LEVEL must be debug|info|warn|error`);
  const send = bool01(problems, "KEEPER_SEND", env["KEEPER_SEND"]);
  const timeoutMs = intIn(problems, "KEEPER_RPC_TIMEOUT_MS", env["KEEPER_RPC_TIMEOUT_MS"], 15_000, 1_000, 120_000);

  const readUrls = urls(problems, "KEEPER_RPC_URLS", env["KEEPER_RPC_URLS"]);
  if (readUrls.length === 0) problems.push("KEEPER_RPC_URLS needs at least one endpoint");
  const sendUrls = new Set(urls(problems, "KEEPER_RPC_SEND_URLS", env["KEEPER_RPC_SEND_URLS"]));
  for (const u of sendUrls) if (!readUrls.includes(u)) problems.push(`KEEPER_RPC_SEND_URLS: ${safeUrl(u)} is not in KEEPER_RPC_URLS`);
  const capMap = caps(problems, env["KEEPER_RPC_CAPS"]);
  const hosts = new Set(readUrls.map((u) => new URL(u).host.toLowerCase()));
  for (const h of capMap.keys()) if (!hosts.has(h)) problems.push(`KEEPER_RPC_CAPS: host ${h} is not in KEEPER_RPC_URLS`);

  const endpoints: EndpointConfig[] = readUrls.map((url, i) => {
    const c = capMap.get(new URL(url).host.toLowerCase()) ?? {};
    return { url, priority: i, canSend: sendUrls.has(url), ...c };
  });

  const modules: Partial<Record<ModuleName, ModuleConfig>> = {};
  const dir = env["KEEPER_MODULES_DIR"];
  if (dir) {
    if (!existsSync(dir)) problems.push(`KEEPER_MODULES_DIR ${dir} does not exist`);
    else
      for (const f of readdirSync(dir).sort()) {
        if (!f.endsWith(".yaml") && !f.endsWith(".yml")) continue;
        const m = parseModuleYaml(f.replace(/\.ya?ml$/, ""), readFileSync(join(dir, f), "utf8"), problems);
        if (m) {
          if (modules[m.name]) problems.push(`module ${m.name} configured twice`);
          modules[m.name] = m;
        }
      }
  }

  const sender = senderConfig(problems, env);
  if (sender && sendUrls.size === 0) problems.push("KEEPER_KEYSTORES is set but KEEPER_RPC_SEND_URLS is empty: nothing could broadcast");

  if (problems.length) throw new ConfigError(problems);
  return { chainId, dbPath, logLevel: level, send, rpc: { endpoints, timeoutMs }, modules, sender };
}

/** The only answer to "may this module sign?". Both switches must be on. */
export function maySend(cfg: KeeperConfig, module: ModuleName): boolean {
  const m = cfg.modules[module];
  return cfg.send && m?.mode === "CRANK" && m.send === true;
}
