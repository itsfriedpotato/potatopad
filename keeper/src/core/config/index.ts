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
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { ARC_MAX_TX_GAS } from "../gas/cap.ts";
import { isIPv4 } from "node:net";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { safeUrl, registerSecret } from "../log/index.ts";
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
  /** Step 3b: topic0 and address list sizes per eth_getLogs filter (provider limits are unknown until measured). */
  logsMaxTopics?: number;
  logsMaxAddresses?: number;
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
  /** deadlineMs: hard cap on one call, failover included (step 3b, D-14). multicall: Multicall3 address, or null when disabled. */
  rpc: { endpoints: EndpointConfig[]; timeoutMs: number; deadlineMs: number; multicall: string | null };
  modules: Partial<Record<ModuleName, ModuleConfig>>;
  sender: SenderConfig | undefined;
  /** Step 3b (F-1/F-2): settled journal history older than this is pruned (archived first when archiveDir is set). */
  retentionDays: number;
  archiveDir: string | undefined;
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
  "KEEPER_RPC_DEADLINE_MS",
  "KEEPER_RPC_CAPS",
  "KEEPER_MULTICALL3",
  "KEEPER_RETENTION_DAYS",
  "KEEPER_ARCHIVE_DIR",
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
  // Volume bootstrap (2026-10-07): read by processes/service.ts only. Set, it runs nothing; here it is a refusal.
  "KEEPER_BOOTSTRAP",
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
  else problems.push(...sameKeystores(keystores));
  const passwordFile = env["KEEPER_PASSWORD_FILE"] ?? "";
  if (!passwordFile) problems.push("KEEPER_PASSWORD_FILE is required when KEEPER_KEYSTORES is set");
  const maxGasRaw = env["KEEPER_MAX_GAS"];
  let maxGas = wei(problems, "KEEPER_MAX_GAS", maxGasRaw);
  // Run B13 item 4: above Arc's per-transaction gas cap every Portal 9 send (signed at KEEPER_MAX_GAS, O-15) is refused.
  if (maxGas !== undefined && maxGas > ARC_MAX_TX_GAS) {
    problems.push(`KEEPER_MAX_GAS must be at most ${ARC_MAX_TX_GAS} (Arc's per-transaction gas cap), got ${maxGas}`);
    maxGas = undefined;
  }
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

/**
 * AF-116 (d) (R3): one keystore spelled two ways (./k.json and /abs/k.json, a/../k.json, a symlink) or two files
 * holding the same key would give two lanes on one key. Entries are compared
 * by resolved path (realpath when the file exists) and by the address the keystore JSON states (read, never
 * decrypted; a file that cannot be read or states none is left to openKeystore). Problems name entry indexes only.
 */
function sameKeystores(keystores: readonly string[]): string[] {
  const problems: string[] = [];
  const byPath = new Map<string, number>(), byAddress = new Map<string, number>();
  keystores.forEach((path, i) => {
    let real = resolve(path);
    try { real = realpathSync.native(path); } catch { /* missing: openKeystore refuses it */ }
    if (byPath.has(real)) {
      problems.push(`KEEPER_KEYSTORES entries [${byPath.get(real)}] and [${i}] are the same file: one key, one lane (R-SND-1)`);
      return;
    }
    byPath.set(real, i);
    let address: unknown;
    try { address = (JSON.parse(readFileSync(path, "utf8")) as { address?: unknown }).address; } catch { return; }
    if (typeof address !== "string" || !/^(0x)?[0-9a-fA-F]{40}$/.test(address)) return;
    const a = address.toLowerCase().replace(/^0x/, "");
    if (byAddress.has(a)) problems.push(`KEEPER_KEYSTORES entries [${byAddress.get(a)}] and [${i}] hold the same address: one key, one lane (R-SND-1)`);
    else byAddress.set(a, i);
  });
  return problems;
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

/**
 * AF-116 (a) (R3): one node, however it is spelled: scheme and host in lower case (the URL parser), no default port,
 * percent-encoded unreserved characters decoded and other escapes upper-cased, and no trailing slash on the path. Two
 * endpoints with the same form are one node, so it cannot count twice for the two-endpoint settle rule or the
 * multi-source gas price check.
 */
export function endpointIdentity(url: string): string {
  const u = new URL(url);
  const path = u.pathname.replace(/%[0-9a-f]{2}/gi, (e) => {
    const c = String.fromCharCode(parseInt(e.slice(1), 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : e.toUpperCase();
  }).replace(/\/+$/, "");
  return `${u.protocol}//${u.username}${u.password ? `:${u.password}` : ""}${u.username || u.password ? "@" : ""}${u.host}${path}${u.search}`;
}

function urls(problems: string[], name: string, raw: string | undefined): string[] {
  const out: string[] = [];
  const seen = new Map<string, number>();
  for (const [i, u] of String(raw ?? "").split(/[\s,]+/).filter(Boolean).entries()) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(u);
    } catch {
      problems.push(`${name}: not a URL: ${safeUrl(u)}`);
      continue;
    }
    const id = endpointIdentity(u);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname)))
      problems.push(`${name}: ${safeUrl(u)} must be https (http only for localhost)`);
    else if (seen.has(id)) problems.push(`${name}: duplicate ${safeUrl(u)}: endpoint[${i}] is endpoint[${seen.get(id)}] spelled another way (AF-116: one node counts once)`);
    else { seen.set(id, i); out.push(u); }
  }
  return out;
}

type CapEntry = { logsMaxRange?: number; batchMax?: number; logsMaxTopics?: number; logsMaxAddresses?: number };

/**
 * KEEPER_RPC_CAPS lowers measured caps per host: "host=logs:1000/batch:3/topics:4/addresses:10;host2=logs:100".
 * Keyed by host so the value never repeats a URL path that may carry an API key. Every limit is also
 * measured at startup; a configured value can only lower what the probe measured.
 */
/** A KEEPER_RPC_CAPS key: host[:port] (a name or a bracketed IPv6 literal), never a scheme, path or key. */
const CAPS_HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9-]+(\.[a-z0-9-]+)*)(:\d{1,5})?$/i;

function caps(problems: string[], raw: string | undefined): Map<string, CapEntry> {
  const m = new Map<string, CapEntry>();
  const fields = { logs: "logsMaxRange", batch: "batchMax", topics: "logsMaxTopics", addresses: "logsMaxAddresses" } as const;
  String(raw ?? "").split(";").map((s) => s.trim()).filter(Boolean).forEach((part, i) => {
    // AF-115 (e) (R3): a problem names the entry's index, and its host only once it is host-shaped: an entry keyed by a
    // pasted URL would otherwise be echoed (lower-cased, so the registered URL secret no longer matches it).
    const at = `KEEPER_RPC_CAPS entry[${i}]`;
    // AF-116 (b) (R3): a spec is parsed whole or refused, never half: exactly one "=", each cap exactly "name:n",
    // a cap named once per host and a host named once (host=logs:100=5, logs:1:2 and a repeated host are refused).
    const sides = part.split("=");
    const [host, spec] = sides;
    if (sides.length !== 2 || !host || !spec) {
      problems.push(`${at}: cannot parse (expected host=cap:n/cap:n, one "=")`);
      return;
    }
    if (!CAPS_HOST.test(host)) {
      problems.push(`${at}: the key must be a host name (host[:port] only, never a URL)`);
      return;
    }
    const key = host.toLowerCase();
    if (m.has(key)) {
      problems.push(`${at} ${key}: host listed twice`);
      return;
    }
    const entry: CapEntry = {};
    let bad = false;
    for (const kv of spec.split("/")) {
      const pair = kv.split(":");
      const [k, v] = pair;
      const name = /^[a-z]{1,16}$/.test(k ?? "") ? k! : "(unnamed)";
      const field = Object.hasOwn(fields, name) ? fields[name as keyof typeof fields] : undefined;
      let why: string | undefined;
      if (!field) why = `unknown cap ${name} (logs, batch, topics, addresses)`;
      else if (pair.length !== 2 || !v || !/^\d+$/.test(v) || Number(v) < 1) why = `bad value for ${name} (one whole number of at least 1)`;
      else if (entry[field] !== undefined) why = `cap ${name} given twice`;
      if (why) { problems.push(`${at} ${key}: ${why}`); bad = true; }
      else entry[field!] = Number(v);
    }
    if (!bad) m.set(key, entry);
  });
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

/**
 * Day-one D1 item 11: RPC URLs carry provider API keys (in the path or query). Register the full URL and its
 * token-bearing parts as secrets so scrub() removes them from EVERY log line and alert payload, not only the ones
 * that already pass through safeUrl. registerSecret ignores values under 8 chars (e.g. "v2"). AF-26: the read-only
 * probe scripts, which build their own pool, register theirs the same way. AF-26c (b): a bare official Arc endpoint
 * (https, an official host, no port, user, path, query or fragment) carries no key, so it is not registered and
 * prints as its host name (https://rpc.mainnet.arc.io) instead of [redacted]; every other URL is registered as before.
 */
export function registerUrlSecrets(urls: readonly string[]): void {
  for (const url of urls) {
    if (isBareOfficialRpcUrl(url)) continue;
    registerSecret(url);
    try {
      const u = new URL(url);
      // AF-115 (e) (R3): a percent-encoded path key in both forms (an error may quote either), and each query
      // value on its own (?apikey=K registers K, raw and decoded), besides the whole query string.
      for (const segment of u.pathname.split("/")) { registerSecret(segment); registerSecret(decoded(segment)); }
      if (u.search) registerSecret(u.search.slice(1));
      for (const pair of u.search.slice(1).split("&")) {
        const value = pair.slice(pair.indexOf("=") + 1);
        if (pair.includes("=")) { registerSecret(value); registerSecret(decoded(value.replace(/\+/g, " "))); }
      }
      for (const part of [u.username, u.password]) if (part) { registerSecret(part); registerSecret(decoded(part)); }
    } catch { /* an unparsable URL is refused by its caller; a parse failure here cannot leak a token */ }
  }
}

/** decodeURIComponent, or the text as given when it is not valid percent-encoding. */
function decoded(text: string): string {
  try { return decodeURIComponent(text); } catch { return text; }
}

/** Arc's official RPC hosts (spec v2.30 §0.21 item 2c), the deploy tooling's OFFICIAL_ENDPOINTS (AF-13). AF-114 (R3):
 * rpc.drpc.mainnet.arc.io is retired (M, 2026-10-16), so rpc.mainnet.arc.io is the only one. */
export const OFFICIAL_ARC_RPC_HOSTS = ["rpc.mainnet.arc.io"] as const;

/** AF-26c (b): an official Arc endpoint with nothing that could hold a key: no port, user, path, query or fragment. */
export function isBareOfficialRpcUrl(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === "https:" && (OFFICIAL_ARC_RPC_HOSTS as readonly string[]).includes(u.hostname.toLowerCase())
    && !u.port && !u.username && !u.password && (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash;
}

/** A loopback IP literal (127.0.0.0/8, ::1): a local anvil (rehearsal, soak, tests). Never a name (R2-T-4). */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "");
  if (h === "::1") return true;
  return isIPv4(h) && h.startsWith("127.");
}

/**
 * AF-26b (b), the deploy tooling's AF-13 rule for the keeper: every endpoint's host is an official Arc host, a
 * paid-node host pinned in operations.json `rpc.paidNodeHosts` (empty by default), or a loopback IP literal.
 * Matching is on the host name only, lower case, port ignored. Each problem names the host only, never the URL.
 */
export function rpcHostProblems(urls: readonly string[], paidNodeHosts: readonly string[] = []): string[] {
  const allowed = new Set<string>([...OFFICIAL_ARC_RPC_HOSTS, ...paidNodeHosts.map(h => h.trim().toLowerCase())]);
  const problems: string[] = [];
  urls.forEach((url, i) => {
    let host: string;
    try { host = new URL(url).hostname.toLowerCase(); } catch { problems.push(`KEEPER_RPC_URLS endpoint[${i}]: not a URL`); return; }
    if (!allowed.has(host) && !isLoopbackHost(host))
      problems.push(`KEEPER_RPC_URLS endpoint[${i}]: host ${host} is not an official Arc host (${OFFICIAL_ARC_RPC_HOSTS.join(", ")}) or a paid-node host pinned in operations.json rpc.paidNodeHosts`);
  });
  return problems;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): KeeperConfig {
  const problems: string[] = [];
  for (const k of Object.keys(env)) if (k.startsWith("KEEPER_") && !ENV_KEYS.has(k)) problems.push(`unknown env ${k}`);
  for (const b of rawKeyProblems(env)) problems.push(`raw private key in the environment is refused (R-SND-5, R-SEC-2): ${b}`);
  // Bootstrap mode: no keeper process (crank, holder, ledger) may start, whatever KEEPER_SEND says.
  if (env["KEEPER_BOOTSTRAP"] !== undefined) problems.push("KEEPER_BOOTSTRAP is set: bootstrap mode runs no keeper process; delete the variable to leave it");

  const chainId = intIn(problems, "KEEPER_CHAIN_ID", env["KEEPER_CHAIN_ID"], ARC_MAINNET_CHAIN_ID, 1, 2 ** 32);
  const dbPath = env["KEEPER_DB_PATH"] ?? "";
  if (!dbPath) problems.push("KEEPER_DB_PATH is required");
  const level = (env["KEEPER_LOG_LEVEL"] ?? "info") as Level;
  if (!["debug", "info", "warn", "error"].includes(level)) problems.push(`KEEPER_LOG_LEVEL must be debug|info|warn|error`);
  const send = bool01(problems, "KEEPER_SEND", env["KEEPER_SEND"]);
  const timeoutMs = intIn(problems, "KEEPER_RPC_TIMEOUT_MS", env["KEEPER_RPC_TIMEOUT_MS"], 15_000, 1_000, 120_000);
  // Step 3b (D-14): a hard cap on one call, failover included. Default 30 s, so the default 60 s lease TTL is 2× it (B-L3).
  const deadlineMs = intIn(problems, "KEEPER_RPC_DEADLINE_MS", env["KEEPER_RPC_DEADLINE_MS"], 30_000, 1_000, 300_000);
  if (deadlineMs < timeoutMs) problems.push(`KEEPER_RPC_DEADLINE_MS (${deadlineMs}) must be at least KEEPER_RPC_TIMEOUT_MS (${timeoutMs})`);
  // Step 3b (O-4): per-pass reads go through Multicall3 aggregate3 (deployed on Arc, measured 2026-10-06). "off" disables it;
  // the crank also checks for code at the address at startup and falls back to plain eth_call if there is none.
  const mcRaw = (env["KEEPER_MULTICALL3"] ?? "0xca11bde05977b3631167028862be2a173976ca11").trim();
  let multicall: string | null = null;
  if (mcRaw.toLowerCase() !== "off") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(mcRaw)) problems.push(`KEEPER_MULTICALL3 must be an address or "off", got ${JSON.stringify(mcRaw)}`);
    else multicall = mcRaw.toLowerCase();
  }

  const readUrls = urls(problems, "KEEPER_RPC_URLS", env["KEEPER_RPC_URLS"]);
  if (readUrls.length === 0) problems.push("KEEPER_RPC_URLS needs at least one endpoint");
  const sendUrls = urls(problems, "KEEPER_RPC_SEND_URLS", env["KEEPER_RPC_SEND_URLS"]);
  // AF-116 (a): matched by endpointIdentity, so a send URL spelled differently from its read URL still names it.
  const readIds = readUrls.map(endpointIdentity), sendIds = new Set(sendUrls.map(endpointIdentity));
  for (const u of sendUrls) if (!readIds.includes(endpointIdentity(u))) problems.push(`KEEPER_RPC_SEND_URLS: ${safeUrl(u)} is not in KEEPER_RPC_URLS`);
  const capMap = caps(problems, env["KEEPER_RPC_CAPS"]);
  const hosts = new Set(readUrls.map((u) => new URL(u).host.toLowerCase()));
  for (const h of capMap.keys()) if (!hosts.has(h)) problems.push(`KEEPER_RPC_CAPS: host ${h} is not in KEEPER_RPC_URLS`);

  registerUrlSecrets(readUrls);

  const endpoints: EndpointConfig[] = readUrls.map((url, i) => {
    const c = capMap.get(new URL(url).host.toLowerCase()) ?? {};
    return { url, priority: i, canSend: sendIds.has(readIds[i]!), ...c };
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

  // Step 3b (F-1/F-2, F-8): retention of settled history, in days (decimals allowed). Production floor 7 days; only the
  // anvil dev chain (31337, the soak harness) may go lower, so a soak can show disk flattening within hours.
  const retRaw = env["KEEPER_RETENTION_DAYS"] ?? "14";
  const retentionDays = Number(retRaw);
  const retFloor = chainId === 31337 ? 0.001 : 7;
  if (!/^\d+(\.\d+)?$/.test(retRaw) || !(retentionDays >= retFloor) || retentionDays > 3650)
    problems.push(`KEEPER_RETENTION_DAYS must be a number of days in [${retFloor}, 3650], got ${JSON.stringify(retRaw)}`);

  const sender = senderConfig(problems, env);
  if (sender && sendUrls.length === 0) problems.push("KEEPER_KEYSTORES is set but KEEPER_RPC_SEND_URLS is empty: nothing could broadcast");
  // Audit B-L3: the lease must outlive two full RPC deadlines, so one stalled call can never let it lapse.
  if (sender && sender.leaseTtlMs < 2 * deadlineMs)
    problems.push(`KEEPER_LEASE_TTL_MS (${sender.leaseTtlMs}) must be at least 2 × KEEPER_RPC_DEADLINE_MS (${deadlineMs})`);

  if (problems.length) throw new ConfigError(problems);
  return { chainId, dbPath, logLevel: level, send, rpc: { endpoints, timeoutMs, deadlineMs, multicall }, modules, sender, retentionDays, archiveDir: env["KEEPER_ARCHIVE_DIR"] || undefined };
}

/** The only answer to "may this module sign?". Both switches must be on. */
export function maySend(cfg: KeeperConfig, module: ModuleName): boolean {
  const m = cfg.modules[module];
  return cfg.send && m?.mode === "CRANK" && m.send === true;
}
