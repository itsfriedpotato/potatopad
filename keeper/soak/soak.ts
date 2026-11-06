/**
 * SOAK HARNESS ONLY: simulated-Railway soak and chaos pass for the Argus keeper (keeper audit step 1).
 * Nothing here is wired into production config. KEEPER_SEND=1 is used ONLY against a local anvil this
 * process starts, through a loopback proxy; lib/guard.ts refuses anything else, with no override.
 *
 *   node soak/soak.ts --mode soak  --duration 2h  [options]     steady load + burst + reorg/quarantine traffic
 *   node soak/soak.ts --mode chaos                [options]     every chaos scenario once, in order
 *
 * Options (defaults in brackets):
 *   --runtime local|docker [local]   --cpus 1 [1]   --memory 1g [1g]   --volume-size 1g [1g]
 *   --block-time S [1]               --lanes N [3]  --drop-ms MS [10000]
 *   --rates k=v,...                  per-minute rates: launch 0.1, fund 6, dividend 6, creator 1, treasury 1, router 0.5, desk 0.5, trade 6
 *   --burst-at 30m --burst-size 300  one burst of queued work (soak mode)
 *   --reorgs-per-hour 2              registry reorgs in soak mode, alternating replace / same-token record change (max 3: the H22 rate limit)
 *   --drain-timeout 15m              --sample-s 10   --out DIR [soak/runs/<stamp>-<mode>]
 *   --only a,b                       chaos mode: run only these scenarios
 * Writes DIR/report.json (and DIR/keeper.log, DIR/samples.jsonl).
 */
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, openSync, readFileSync, statSync, writeFileSync, appendFileSync, writeSync, closeSync, unlinkSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { decodeFunctionData, toEventSelector, toFunctionSelector } from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { abiOf, freePort, jsonRpc, ROLES, SoakAnvil, Workload } from "./lib/chain.ts";
import type { ChainHandle } from "./lib/chain.ts";
import type { LaunchInfo } from "./lib/chain.ts";
import { fidelity } from "./lib/fidelity.ts";
import { applyRegistryReorg } from "./lib/reorg.ts";
import type { ReorgRead } from "./lib/reorg.ts";
import { owedJson, owedReport } from "./lib/accounting.ts";
import { ANVIL_ADDRESSES, ANVIL_KEYS, assertSoakTarget } from "./lib/guard.ts";
import { writeKeystore } from "./lib/keystore.ts";
import { startAlertSink } from "./lib/alert-sink.ts";
import { DockerRuntime, LocalRuntime } from "./lib/runtime.ts";
import type { Runtime, Sample } from "./lib/runtime.ts";
import type { Faults } from "./lib/proxy.ts";

const here = dirname(fileURLToPath(import.meta.url));
const keeperRoot = join(here, "..");
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const now = () => Date.now();

// ---------------------------------------------------------------- arguments
const { values: a } = parseArgs({ options: {
  mode: { type: "string", default: "soak" }, duration: { type: "string", default: "2h" }, runtime: { type: "string", default: "local" },
  cpus: { type: "string", default: "1" }, memory: { type: "string", default: "1g" }, "volume-size": { type: "string", default: "1g" },
  "block-time": { type: "string", default: "1" }, lanes: { type: "string", default: "3" }, "drop-ms": { type: "string", default: "10000" },
  rates: { type: "string", default: "" }, "burst-at": { type: "string", default: "30m" }, "burst-size": { type: "string", default: "300" },
  "reorgs-per-hour": { type: "string", default: "2" }, "drain-timeout": { type: "string", default: "15m" }, "sample-s": { type: "string", default: "10" },
  out: { type: "string" }, only: { type: "string" }, image: { type: "string", default: "argus-keeper-soak:local" }, "no-build": { type: "boolean" }, "initial-launches": { type: "string", default: "5" }, "latency-ms": { type: "string", default: "0" }, endpoints: { type: "string", default: "1" },
  // Audit step 3a (A-1): blocks before an inclusion settles. Above the depth-5 reorgs the chaos run injects.
  "confirm-depth": { type: "string", default: "6" },
  // Step 3b (F-1/F-2): KEEPER_RETENTION_DAYS for the keeper (the anvil chain may go below the 7-day production floor).
  "retention-days": { type: "string", default: "" },
} });
const dur = (s: string): number => { const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(s); if (!m) throw new Error(`bad duration ${s}`); return Number(m[1]) * ({ ms: 1, s: 1e3, m: 6e4, h: 36e5 }[m[2] ?? "s"]!); };
const bytes = (s: string): number => { const m = /^(\d+)([kmg])?$/i.exec(s); if (!m) throw new Error(`bad size ${s}`); return Number(m[1]) * ({ k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[(m[2] ?? "").toLowerCase()] ?? 1); };
const MODE = a.mode!;
const DOCKER = a.runtime === "docker";
if (!["local", "docker"].includes(a.runtime!)) throw new Error("--runtime local|docker");
if (!["soak", "chaos"].includes(MODE)) throw new Error("--mode soak|chaos");
const RATES: Record<string, number> = { launch: 0.1, fund: 6, dividend: 6, creator: 1, treasury: 1, router: 0.5, desk: 0.5, trade: 6 };
for (const kv of a.rates!.split(",").filter(Boolean)) { const [k, v] = kv.split("="); if (!(k! in RATES) || !Number.isFinite(Number(v))) throw new Error(`bad rate ${kv}`); RATES[k!] = Number(v); }
const LANES = Number(a.lanes);
if (!(LANES >= 1 && LANES <= 3)) throw new Error("--lanes 1..3");
const REORGS_PER_HOUR = Math.min(3, Number(a["reorgs-per-hour"]));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = a.out ?? join(here, "runs", `${stamp}-${MODE}`);
mkdirSync(OUT, { recursive: true });
const logEvent = (event: string, detail: Record<string, unknown> = {}) => { const line = JSON.stringify({ at: now(), event, ...detail }); appendFileSync(join(OUT, "events.jsonl"), line + "\n"); console.log(line); };

// ---------------------------------------------------------------- state volume
/** Local runtime: the state dir is a size-limited APFS-less HFS+ disk image, so volume-full is real ENOSPC. */
const mountPoint = join(OUT, "state");
let dmg: string | undefined;
function mountVolume(): void {
  if (DOCKER) return;
  mkdirSync(mountPoint, { recursive: true });
  dmg = join(OUT, "state.dmg");
  execFileSync("hdiutil", ["create", "-size", a["volume-size"]!, "-fs", "HFS+", "-volname", "soakstate", "-ov", dmg], { stdio: "ignore" });
  execFileSync("hdiutil", ["attach", "-nobrowse", "-mountpoint", mountPoint, dmg], { stdio: "ignore" });
}
function unmountVolume(): void { if (dmg) { try { execFileSync("hdiutil", ["detach", mountPoint, "-force"], { stdio: "ignore" }); } catch { /* already */ } } }

// ---------------------------------------------------------------- report
const report: Record<string, unknown> & { failures: { severity: "H" | "M" | "L"; what: string; evidence?: unknown }[]; harnessErrors: { what: string; evidence?: unknown }[] } = {
  harness: "keeper/soak (audit step 1)", mode: MODE, startedAt: new Date().toISOString(), runtime: a.runtime,
  limits: { cpus: Number(a.cpus), memoryBytes: bytes(a.memory!), volumeBytes: bytes(a["volume-size"]!), cpuEnforced: a.runtime === "docker", memoryEnforcedBy: a.runtime === "docker" ? "cgroup" : "RSS watchdog (SIGKILL group)" },
  rates: RATES, failures: [], harnessErrors: [], endpoints: Number(a.endpoints), baseLatencyMs: Number(a["latency-ms"]), initialLaunches: Number(a["initial-launches"]),
};
const fail = (severity: "H" | "M" | "L", what: string, evidence?: unknown) => { report.failures.push({ severity, what, evidence }); logEvent("finding", { severity, what, evidence }); };
/** The harness itself did not do what a scenario needed (e.g. a reorg that did not apply). Never a keeper finding. */
const harnessError = (what: string, evidence?: unknown) => { report.harnessErrors.push({ what, evidence }); logEvent("harness-error", { what, evidence }); };

// ---------------------------------------------------------------- next to the keeper's state
// Local: the host opens the keeper's SQLite read-only. Docker: everything runs inside the keeper
// container with `docker exec` (the operator scripts ship in the image, Q2), because a host reader
// cannot share the WAL index with a writer inside the Docker VM.
let DB_PATH = "";
const KEEPER_CONTAINER = `soak-keeper-${stamp}`, CHAIN_CONTAINER = `soak-chain-${stamp}`, VOLUME = `soak-state-${stamp}`;
function inKeeper(script: string, args: string[], env: Record<string, string> = {}): string {
  const e = { KEEPER_DB_PATH: DB_PATH, ...env };
  if (DOCKER) return execFileSync("docker", ["exec", ...Object.entries(e).flatMap(([k, v]) => ["-e", `${k}=${v}`]), KEEPER_CONTAINER, "node", script, ...args], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  return execFileSync(process.execPath, [join(keeperRoot, script), ...args], { env: { PATH: process.env.PATH, ...e }, stdio: ["ignore", "pipe", "pipe"] }).toString();
}
function inKeeperAsync(script: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = DOCKER ? spawn("docker", ["exec", "-e", `KEEPER_DB_PATH=${DB_PATH}`, KEEPER_CONTAINER, "node", script, ...args], { stdio: "ignore" })
      : spawn(process.execPath, [join(keeperRoot, script), ...args], { env: { PATH: process.env.PATH, KEEPER_DB_PATH: DB_PATH }, stdio: "ignore" });
    p.once("exit", c => c === 0 ? resolve() : reject(new Error(`${script} ${args[0]} exited ${c}`)));
  });
}
function q<T>(sql: string, ...p: (string | number)[]): T[] {
  if (DOCKER) { try { return JSON.parse(inKeeper("soak/tools.ts", ["query", sql, ...p.map(String)])) as T[]; } catch { return []; } }
  if (!existsSync(DB_PATH)) return [];
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try { db.exec("PRAGMA busy_timeout = 2000"); return db.prepare(sql).all(...p) as T[]; } finally { db.close(); }
}
const q1 = <T>(sql: string, ...p: (string | number)[]) => q<T>(sql, ...p)[0];

// ---------------------------------------------------------------- main
const fid = fidelity();
if (fid.mismatches.length) throw new Error(`mock/ABI drift: ${fid.mismatches.join("; ")}`);
report.mockFidelity = { checked: fid.checked, implemented: fid.implemented };

const docker = (...args: string[]) => execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
/** Docker: build the Railway image and the soak image, then start the chain container (anvil + proxy). */
async function dockerChain(): Promise<{ chain: ChainHandle; proxyInContainer: string; control: string; api: string }> {
  if (!a["no-build"]) {
    const ctx = () => spawn("tar", ["--exclude", "./soak/runs", "--exclude", "./node_modules", "-C", keeperRoot, "-c", "."], { stdio: ["ignore", "pipe", "inherit"] });
    for (const [file, tag, extra] of [["deploy/Dockerfile.railway", "argus-keeper-railway:soak", []], ["soak/Dockerfile.soak", a.image!, ["--build-arg", "BASE=argus-keeper-railway:soak"]]] as const) {
      await new Promise<void>((resolve, reject) => {
        const t = ctx(), b = spawn("docker", ["build", "-f", file, "-t", tag, ...extra, "-"], { stdio: ["pipe", "inherit", "inherit"] });
        t.stdout!.pipe(b.stdin!);
        b.once("exit", c => c === 0 ? resolve() : reject(new Error(`docker build ${file} exited ${c}`)));
      });
    }
  }
  const bt = a["block-time"]!;
  docker("run", "-d", "--name", CHAIN_CONTAINER, "-p", "127.0.0.1::8545", "-p", "127.0.0.1::8547", "-p", "127.0.0.1::8787", a.image!, "sh", "-c",
    `anvil --host 0.0.0.0 --port 8545 --silent --block-time ${bt} --chain-id 31337 & exec node soak/proxy-main.ts --upstream http://127.0.0.1:8545 --port 8546 --control-port 8547 --host 0.0.0.0`);
  const port = (p: number) => docker("port", CHAIN_CONTAINER, `${p}/tcp`).split("\n")[0]!.split(":").pop()!;
  const url = `http://127.0.0.1:${port(8545)}`;
  const chain: ChainHandle = { url, rpc: (m, p) => jsonRpc(url, m, p ?? []), stop: () => { try { docker("rm", "-f", CHAIN_CONTAINER); } catch { /* gone */ } } };
  for (let i = 0; i < 200; i++) { try { await chain.rpc("eth_chainId"); break; } catch { await sleep(100); } }
  return { chain, proxyInContainer: "http://127.0.0.1:8546", control: `http://127.0.0.1:${port(8547)}`, api: `http://127.0.0.1:${port(8787)}` };
}

let dockerParts: Awaited<ReturnType<typeof dockerChain>> | undefined;
const anvil: ChainHandle = DOCKER ? (dockerParts = await dockerChain()).chain : await SoakAnvil.start(Number(a["block-time"]));
logEvent("anvil", { url: anvil.url, runtime: a.runtime });
let proxyProc: ChildProcess | undefined;
const extraProxies: ChildProcess[] = [];
let runtime: Runtime | undefined;
let alertSink: Awaited<ReturnType<typeof startAlertSink>> | undefined;
const cleanup = async () => {
  try { await runtime?.stop(); } catch { /* best effort */ }
  try { await alertSink?.close(); } catch { /* best effort */ }
  if (DOCKER) { for (const c of [KEEPER_CONTAINER]) { try { docker("rm", "-f", c); } catch { /* gone */ } } }
  proxyProc?.kill("SIGTERM");
  for (const pp of extraProxies) pp.kill("SIGTERM");
  anvil.stop();
  if (DOCKER) { try { docker("volume", "rm", VOLUME); } catch { /* in use or gone */ } }
  unmountVolume();
};
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => { void cleanup().then(() => process.exit(130)); });

try {
  // proxies (local: one process per keeper endpoint; Docker: one, already running in the chain container).
  // --endpoints 2 gives the keeper two read+send endpoints (both to the same anvil) so a fault on ONE exercises the pool's failover.
  const ENDPOINTS = DOCKER ? 1 : Math.max(1, Math.min(2, Number(a.endpoints)));
  const PROXIES: string[] = [], CONTROLS: string[] = [];
  const proxyProcs: ChildProcess[] = [];
  if (dockerParts) { PROXIES.push(dockerParts.proxyInContainer); CONTROLS.push(dockerParts.control); }
  else for (let i = 0; i < ENDPOINTS; i++) {
    const ports = await new Promise<{ proxy: number; control: number }>((resolve, reject) => {
      const pp = spawn(process.execPath, [join(here, "proxy-main.ts"), "--upstream", anvil.url], { stdio: ["ignore", "pipe", "inherit"] });
      proxyProcs.push(pp);
      pp.stdout!.once("data", (c: Buffer) => { try { resolve(JSON.parse(c.toString().split("\n")[0]!)); } catch (e) { reject(e); } });
      pp.once("exit", c => reject(new Error(`proxy exited ${c}`)));
    });
    PROXIES.push(`http://127.0.0.1:${ports.proxy}`); CONTROLS.push(`http://127.0.0.1:${ports.control}`);
  }
  proxyProc = proxyProcs[0];
  extraProxies.push(...proxyProcs.slice(1));
  const stopProxies = () => { for (const pp of proxyProcs) pp.kill("SIGTERM"); };
  process.once("exit", stopProxies);
  const PROXY = PROXIES.join(","), CONTROL = CONTROLS[0]!;
  const faults = async (f: Partial<Faults>, which?: number) => {
    for (const [i, c] of CONTROLS.entries()) if (which === undefined || which === i) await fetch(`${c}/faults`, { method: "POST", body: JSON.stringify(f) });
    logEvent("faults", { ...f, endpoint: which ?? "all" });
  };
  type Stats = { hours: Record<string, Record<string, number>>; totals: Record<string, number>; injected: Record<string, number>; bySelector?: Record<string, number>; sends: number; held: number };
  const proxyStats = async (): Promise<Stats> => {
    const all = await Promise.all(CONTROLS.map(async c => (await (await fetch(`${c}/stats`)).json()) as Stats));
    const merge = (xs: Record<string, number>[]) => xs.reduce<Record<string, number>>((acc, x) => { for (const [k, v] of Object.entries(x ?? {})) acc[k] = (acc[k] ?? 0) + v; return acc; }, {});
    const hours: Record<string, Record<string, number>> = {};
    for (const st of all) for (const [h, m] of Object.entries(st.hours)) hours[h] = merge([hours[h] ?? {}, m]);
    return { hours, totals: merge(all.map(x => x.totals)), injected: merge(all.map(x => x.injected)), bySelector: merge(all.map(x => x.bySelector ?? {})), sends: all.reduce((x, y) => x + y.sends, 0), held: all.reduce((x, y) => x + y.held, 0) };
  };
  if (Number(a["latency-ms"]) > 0) await faults({ latencyMs: Number(a["latency-ms"]) });
  const baseLatency = Number(a["latency-ms"]);

  // chain + workload
  const w = new Workload(anvil);
  const d = await w.deploy();
  logEvent("deployed", { ...d });
  // Step 3b: the keeper batches per-pass reads through Multicall3, which Arc has; the soak chain carries Arc's exact code.
  report.multicall3 = d.multicall3 ?? null;
  if (!d.multicall3?.matchesArc) throw new Error(`soak Multicall3 does not match the code measured on Arc: ${JSON.stringify(d.multicall3)}`);
  const INITIAL = Number(a["initial-launches"]);
  for (let i = 0; i < INITIAL; i++) await w.launch();
  if (w.launches.length !== INITIAL) throw new Error(`only ${w.launches.length} of ${INITIAL} initial launches succeeded`);

  // keeper configuration (production formats; only the values are soak-local)
  mountVolume();
  const cfgDir = join(OUT, "config");
  /** The path the KEEPER sees: the host path locally, the read-only /soak-config mount in Docker. */
  const kp = (rel: string) => DOCKER ? `/soak-config/${rel}` : join(cfgDir, rel);
  const fileMode = DOCKER ? 0o644 : 0o600; // Docker: readable by UID 1000 through the bind mount (anvil dev keys only)
  mkdirSync(join(cfgDir, "modules"), { recursive: true });
  mkdirSync(join(cfgDir, "keys"), { recursive: true });
  const password = `soak-${crypto.randomUUID()}`;
  writeFileSync(join(cfgDir, "keystore-password"), password + "\n", { mode: fileMode });
  const keeperAddrs: string[] = [], keystores: string[] = [];
  for (const i of ROLES.keeper.slice(0, LANES)) { const p = join(cfgDir, "keys", `crank${i}`); keeperAddrs.push(writeKeystore(p, ANVIL_KEYS[i]!, password, fileMode)); keystores.push(kp(`keys/crank${i}`)); }
  const apiToken = crypto.randomUUID() + crypto.randomUUID();
  writeFileSync(join(cfgDir, "api-token"), apiToken, { mode: fileMode });
  writeFileSync(join(cfgDir, "send.json"), JSON.stringify({ send: true, modules: { p9: true } }));
  const apiPort = DOCKER ? 8787 : await freePort();
  const API = dockerParts?.api ?? `http://127.0.0.1:${apiPort}`;
  // Audit step 3a (G-8, G-7): a sending crank needs a working alert channel. Loopback HTTPS stand-in, local runtime only.
  if (DOCKER) throw new Error("docker runtime: the loopback alert-channel stand-in (soak/lib/alert-sink.ts) is local-only; a sending crank refuses to start without one (audit G-8)");
  const sink = await startAlertSink(cfgDir);
  alertSink = sink;
  writeFileSync(join(cfgDir, "webhook.json"), JSON.stringify({ kind: "telegram", url: sink.url, chatId: "1" }), { mode: fileMode });
  writeFileSync(join(cfgDir, "operations.json"), JSON.stringify({ apiTokenFile: kp("api-token"), port: apiPort, wallets: keeperAddrs.map(address => ({ address, role: "crank", gasFloorWei: "0" })),
    sendControlFile: kp("send.json"), p9MonitorFile: kp("p9-monitor.json"), webhookFile: kp("webhook.json") }, null, 1));
  writeFileSync(join(cfgDir, "p9-monitor.json"), JSON.stringify({ identityClaims: d.identity, deploymentBlock: String(d.deploymentBlock), identityLargeRaw: { [d.quote]: "1000000" }, routerPendingRaw: { [d.quote]: "1000000000" },
    maxTxAgeMs: 600000, maxPassAgeMs: 600000, identityPollMs: 5000, identityHeadLookbackBlocks: "100", readers: {}, priceFactories: [] }, null, 1));
  writeFileSync(join(cfgDir, "modules", "p9.yaml"), [
    "mode: CRANK", "send: true", "params:",
    ...Object.entries({ portal: d.portal, executor: d.executor, router: d.router, creatorRegistry: d.registry, desk: d.desk, lineControl: d.registry, quoteRegistry: d.registry }).map(([k, v]) => `  ${k}: "${v}"`),
    `  deploymentBlock: "${d.deploymentBlock}"`, "  floorRaw:", `    "${d.quote}": "1"`, "",
  ].join("\n"));
  DB_PATH = DOCKER ? "/state/keeper.sqlite" : join(mountPoint, "keeper.sqlite");
  const keeperEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", PORT: String(apiPort),
    KEEPER_CHAIN_ID: "31337", KEEPER_DB_PATH: DB_PATH, KEEPER_LOG_LEVEL: "info", KEEPER_SEND: "1",
    KEEPER_RPC_URLS: PROXY, KEEPER_RPC_SEND_URLS: PROXY, KEEPER_RPC_TIMEOUT_MS: "5000", KEEPER_MODULES_DIR: kp("modules"),
    KEEPER_KEYSTORES: keystores.join(","), KEEPER_PASSWORD_FILE: kp("keystore-password"),
    KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "200000000000", KEEPER_TX_DROP_MS: a["drop-ms"], KEEPER_OPERATIONS_FILE: kp("operations.json"),
    KEEPER_CONFIRM_DEPTH: a["confirm-depth"], NODE_EXTRA_CA_CERTS: sink.caFile,
    ...(a["retention-days"] ? { KEEPER_RETENTION_DAYS: a["retention-days"] } : {}),
  };
  if (DOCKER) {
    const { PATH: _p, ...rest } = keeperEnv;
    writeFileSync(join(cfgDir, "keeper.env"), Object.entries(rest).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
    docker("volume", "create", "--driver", "local", "--opt", "type=tmpfs", "--opt", "device=tmpfs", "--opt", `o=size=${bytes(a["volume-size"]!)},uid=1000,gid=1000`, VOLUME);
  }
  // THE GATE: nothing with KEEPER_SEND=1 starts unless every check passes.
  const target = await assertSoakTarget({ upstream: anvil.url, keeperUrls: PROXIES, signers: keeperAddrs, env: process.env, rpc: (m, p) => anvil.rpc(m, p) });
  report.guard = { ...target, upstream: anvil.url, keeperRpc: PROXY, signers: keeperAddrs, passed: true };
  logEvent("guard-passed", report.guard as Record<string, unknown>);

  runtime = a.runtime === "docker"
    ? new DockerRuntime({ image: a.image!, name: KEEPER_CONTAINER, chain: CHAIN_CONTAINER, volume: VOLUME, cpus: a.cpus!, memory: a.memory!, envFile: join(cfgDir, "keeper.env"), configDir: cfgDir })
    : new LocalRuntime({ env: keeperEnv, stateDir: mountPoint, memoryBytes: bytes(a.memory!), logFile: join(OUT, "keeper.log") });
  const rt = runtime;

  // ------------------------------------------------------------ observation helpers
  const keeperSet = new Set(keeperAddrs);
  const health = async (): Promise<boolean> => { try { return (await fetch(`${API}/healthz`, { headers: { authorization: `Bearer ${apiToken}` } })).status === 200; } catch { return false; } };
  const crankBeat = () => q1<{ pid: number; at: number }>("SELECT pid, at FROM heartbeats WHERE process='keeper-crank'");
  const runtimeAt = (key: string) => { const r = q1<{ value: string }>("SELECT value FROM keeper_runtime WHERE key=?", key); return r ? Number(JSON.parse(r.value)) : 0; };
  /** Time until predicate is true, polling every 250 ms; undefined on timeout. */
  const until = async (pred: () => Promise<boolean> | boolean, timeoutMs: number): Promise<number | undefined> => {
    const t0 = now();
    while (now() - t0 < timeoutMs) { try { if (await pred()) return now() - t0; } catch { /* keep polling */ } await sleep(250); }
    return undefined;
  };
  /** After a fault ends at `t0`: ms until the crank heartbeats from a live pid AND P9 discovery completed a pass after t0. */
  const recovery = async (t0: number, timeoutMs = 300_000) => {
    const [beat, work, healthy] = await Promise.all([
      until(() => { const b = crankBeat(); return !!b && b.at > t0; }, timeoutMs),
      until(() => runtimeAt("p9:discovered-at") > t0, timeoutMs),
      until(() => health(), timeoutMs),
    ]);
    return { heartbeatMs: beat ?? null, crankWorkingMs: work ?? null, healthzOkMs: healthy ?? null };
  };

  /** Per keeper wallet: chain `latest` nonce vs the journal's next nonce after its highest `included` row.
   * chain < journal means an `included` transaction is no longer on the canonical chain (orphaned and dropped). */
  const laneHealth = async () => Promise.all(keeperAddrs.map(async wallet => {
    const chain = Number(await anvil.rpc<string>("eth_getTransactionCount", [wallet, "latest"]));
    const next = (q1<{ n: number | null }>("SELECT max(nonce) + 1 n FROM tx_journal WHERE wallet=? AND state='included'", wallet)?.n) ?? 0;
    const pending = q<{ nonce: number }>("SELECT DISTINCT nonce FROM tx_journal WHERE wallet=? AND state='pending'", wallet).map(r => r.nonce);
    return { wallet, chainNonce: chain, journalNext: next, pending, orphanedGap: chain < next };
  }));

  // samples
  const samples: (Sample & { phase: string })[] = [];
  let phase = "startup";
  const sampleTimer = setInterval(() => { void rt.sample().then(s => { samples.push({ ...s, phase }); appendFileSync(join(OUT, "samples.jsonl"), JSON.stringify({ ...s, phase }) + "\n"); }).catch(() => {}); }, Number(a["sample-s"]) * 1000);

  // ------------------------------------------------------------ start keeper
  const t0 = now();
  await rt.start();
  const healthyIn = await until(async () => (await health()) && runtimeAt("p9:discovered-at") > 0, 180_000);
  if (healthyIn === undefined) { fail("H", "keeper did not become healthy and discover P9 within 180 s of start", { tail: tail(join(OUT, "keeper.log"), 40) }); throw new Error("keeper never became healthy"); }
  report.startup = { healthyAndDiscoveredMs: healthyIn, since: t0 };
  logEvent("keeper-healthy", { ms: healthyIn });

  // ------------------------------------------------------------ workload loop
  let workloadOn = true;
  const workloadLoop = async () => {
    const tickMs = 1000;
    const acc: Record<string, number> = {};
    while (true) {
      await sleep(tickMs);
      if (!workloadOn) continue;
      for (const [k, perMin] of Object.entries(RATES)) {
        acc[k] = (acc[k] ?? 0) + perMin * tickMs / 60_000;
        while (acc[k]! >= 1) {
          acc[k]! -= 1;
          const l = w.pick();
          if (k === "launch") void w.launch();
          else if (!l) continue;
          else if (k === "fund") void w.fundCrank(l);
          else if (k === "dividend") void w.dividend(l);
          else if (k === "creator") void w.creator(l);
          else if (k === "treasury") void w.treasury(l);
          else if (k === "router") void w.router();
          else if (k === "desk") void w.desk(l);
          else if (k === "trade") void w.trade(l);
        }
      }
    }
  };
  void workloadLoop();

  /** Queue `size` work items and return once all of them are mined (so the drain clock starts on real backlog). */
  const burst = async (size: number) => {
    const t = now(), hashes: Hex[] = [];
    for (let i = 0; i < size; i++) {
      const l = w.pick();
      if (!l) break;
      const k = i % 4;
      const h = k === 0 ? await w.fundCrank(l) : k === 1 ? await w.dividend(l) : k === 2 ? await w.creator(l) : await w.treasury(l);
      if (h) hashes.push(h);
    }
    await Promise.all(hashes.map(hash => w.pub.waitForTransactionReceipt({ hash, pollingInterval: 250, timeout: 120_000 }).catch(() => undefined)));
    const owed = (await w.ledger()).owedNow;
    logEvent("burst", { size, mined: hashes.length, ms: now() - t, owedAfterBurst: String(owed) });
    return now();
  };
  const quarantinedNow = () => new Set(q<{ token: string }>("SELECT DISTINCT token FROM p9_quarantine WHERE cleared_at IS NULL").map(r => r.token));
  /** Owed work the keeper is expected to settle: excludes launches quarantined now (parked by design) and
   * dividends owed to holders with no canonical balance (harness-orphaned; see lib/accounting.ts). */
  const owedActive = async (): Promise<bigint> => {
    if ((await w.ledger()).owedNow === 0n) return 0n;
    return (await owedReport(w, quarantinedNow())).active;
  };
  const drain = async (label: string, timeoutMs = dur(a["drain-timeout"]!)) => {
    const ms = await until(async () => (await owedActive()) === 0n, timeoutMs);
    logEvent("drain", { label, ms: ms ?? null });
    return ms === undefined ? null : ms;
  };

  // ------------------------------------------------------------ registry reorgs (quarantine traffic)
  const blockOf = async (hash: Hex) => Number((await w.pub.getTransactionReceipt({ hash })).blockNumber);
  /** Launch, wait until the keeper records it, then reorg it away: replaced (new token) or same token with a changed record (Q1).
   * The workload is paused and quiesced first, so the orphaned blocks hold only the launch and keeper transactions
   * (anvil DROPS orphaned transactions: a dropped workload transaction would be work that silently never existed,
   * or the mint half of a dividend; both happened overnight 2026-10-06/07). The reorg is verified on chain and
   * retried; one that still does not apply is a harness error, and the keeper is not judged on it. */
  const registryReorg = async (kind: "replace" | "record") => {
    const resume = workloadOn;
    workloadOn = false;
    try { return await registryReorgQuiet(kind); } finally { workloadOn = resume; }
  };
  const reorgRead: ReorgRead = {
    positionIdOf: async token => (await w.read<{ positionId: bigint }>(d.portal, "SoakPortal", "launches", [token])).positionId,
    launchCount: () => w.read<bigint>(d.portal, "SoakPortal", "launchCount"),
    tokenAt: i => w.read<Address>(d.portal, "SoakPortal", "tokenAt", [i]),
  };
  const registryReorgQuiet = async (kind: "replace" | "record") => {
    const quiesceMs = await w.quiesce();
    const salt = w.nextSalt();
    const before = w.launches.length;
    const l = await w.launch(salt, 1000n + BigInt(before));
    if (!l) { fail("M", `registry reorg (${kind}): workload launch failed`); return; }
    const recorded = await until(() => !!q1("SELECT 1 FROM p9_launches WHERE token=?", l.token), 120_000);
    if (recorded === undefined) { fail("M", `registry reorg (${kind}): keeper never recorded the launch`, { token: l.token }); return; }
    const launchBlock = Number((await w.pub.getTransactionReceipt({ hash: (await findLaunchTx(l.token))! })).blockNumber);
    const newPosition = kind === "replace" ? 2000n + BigInt(before) : 3000n + BigInt(before);
    const replacement = kind === "replace" ? w.launchTx(w.nextSalt(), newPosition) : w.launchTx(salt, newPosition);
    const noops0 = (await w.ledger()).noops;
    // Stop mining so the head cannot move between reading it and the reorg; the head is read raw (lib/reorg.ts).
    await anvil.rpc("evm_setIntervalMining", [0]);
    const t = now();
    let outcome;
    try { outcome = await applyRegistryReorg(anvil, reorgRead, { kind, token: l.token, launchBlock, replacement, newPosition }); }
    finally { await anvil.rpc("evm_setIntervalMining", [Number(a["block-time"])]); }
    w.resyncNonces();
    const last = outcome.attempts.at(-1);
    logEvent("reorg-chain-state", { kind, token: l.token, launchBlock, applied: outcome.applied, attempts: outcome.attempts });
    const out: Record<string, unknown> = { kind, token: l.token, launchBlock, depth: last?.depth ?? null, applied: outcome.applied, attempts: outcome.attempts.length, quiesceMs };
    if (!outcome.applied) {
      // Not a keeper finding: the chain never showed the keeper a reorg of this launch. The launch is live with its
      // original record (or a stray replacement launch exists); leave it out of the workload and say so.
      w.launches.splice(w.launches.indexOf(l), 1);
      harnessError(`registry reorg (${kind}) did not apply after ${outcome.attempts.length} attempts; the keeper is not judged on it`, { ...out, attemptsDetail: outcome.attempts });
      return out;
    }
    w.launches.splice(w.launches.indexOf(l), 1);
    logEvent("reorg", { kind, depth: last!.depth, token: l.token, attempts: outcome.attempts.length });
    const quarantined = await until(() => !!q1("SELECT 1 FROM p9_quarantine WHERE token=? AND cleared_at IS NULL", l.token), 180_000);
    out.quarantinedMs = quarantined ?? null;
    if (quarantined === undefined) { fail("H", `registry reorg (${kind}): the reorged launch was not quarantined within 180 s`, out); return out; }
    const alert = q1<{ severity: string; state: string }>("SELECT severity, state FROM alerts WHERE key=?", `registry-quarantine:p9:${l.token}`);
    out.alert = alert ?? null;
    if (alert?.severity !== "critical") fail("M", `registry reorg (${kind}): no critical registry-quarantine alert`, out);
    const cli = (...args: string[]) => { try { return { code: 0, out: inKeeper("scripts/registry-quarantine.ts", ["--module", "p9", ...args]) }; } catch (e) { const x = e as { status: number; stderr: Buffer }; return { code: x.status, out: x.stderr.toString() }; } };
    if (kind === "record") {
      const refused = cli("--token", l.token, "--operator", "soak", "--reason", "soak: same token, record changed by reorg");
      out.withoutAck = { exit: refused.code, printsBothRecords: /oldRecord/.test(refused.out) && /newRecord/.test(refused.out) };
      if (refused.code === 0 || !/oldRecord/.test(refused.out)) fail("H", "Q1: a record-changed launch was filed without --ack-record-change, or the refusal did not print both records", out);
      const filed = cli("--token", l.token, "--operator", "soak", "--reason", "soak: record change acknowledged", "--ack-record-change");
      out.withAck = { exit: filed.code };
      const cleared = await until(() => !q1("SELECT 1 FROM p9_quarantine WHERE token=? AND cleared_at IS NULL", l.token), 180_000);
      out.clearedMs = cleared ?? null;
      if (cleared === undefined) fail("H", "Q1: an acknowledged same-token record change was not cleared within 180 s", { ...out, requests: q("SELECT state, detail FROM registry_quarantine_clears WHERE token=?", l.token) });
      // The same token is live again with its new record: the workload keeps feeding it.
      w.launches.push({ ...l, positionId: 3000n + BigInt(before) });
    } else {
      const fresh = outcome.fresh!;
      const rec = await w.read<{ escrow: Address; poolId: Hex }>(d.portal, "SoakPortal", "launches", [fresh]);
      // The replacement transaction is the deployer's (Workload.launchTx): creator of record and launcher both.
      const by = ANVIL_ADDRESSES[ROLES.deployer]!.toLowerCase() as Address;
      w.launches.push({ token: fresh, escrow: rec.escrow.toLowerCase() as Address, poolId: rec.poolId, salt: "0x", positionId: 0n, holders: [], creator: by, launcher: by });
      const refused = cli("--token", l.token, "--operator", "soak", "--reason", "soak: replaced launch, expect refusal on next pass");
      out.clearFiled = refused.code === 0;
      await sleep(15_000);
      const req = q1<{ state: string; detail: string }>("SELECT state, detail FROM registry_quarantine_clears WHERE token=? ORDER BY id DESC LIMIT 1", l.token);
      out.clearOutcome = req ?? null;
      if (req?.state === "applied") fail("H", "a replaced launch's clear was applied although it is not live at its index", out);
    }
    out.totalMs = now() - t;
    // Keeper no-ops on chain while this reorg was handled (the run-wide count is checked at the end).
    out.noopsDuringReorg = String((await w.ledger()).noops - noops0);
    return out;
  };
  const findLaunchTx = async (token: string): Promise<Hex | undefined> => {
    const logs = await w.pub.getLogs({ address: d.portal, fromBlock: BigInt(d.deploymentBlock), toBlock: "latest" });
    for (const log of logs) if (log.topics[1] && `0x${log.topics[1].slice(26)}`.toLowerCase() === token) return log.transactionHash!;
    return undefined;
  };

  // ------------------------------------------------------------ phases
  const results: Record<string, unknown> = {};
  if (MODE === "soak") {
    phase = "soak";
    const total = dur(a.duration!), burstAt = dur(a["burst-at"]!);
    const reorgEvery = REORGS_PER_HOUR > 0 ? 3_600_000 / REORGS_PER_HOUR : Infinity;
    const soakStart = now();
    let nextReorg = soakStart + reorgEvery / 2, reorgKind: "replace" | "record" = "replace", burstDone = false;
    const reorgs: unknown[] = [];
    let burstResult: unknown = null;
    while (now() - soakStart < total) {
      await sleep(5_000);
      if (!burstDone && now() - soakStart >= burstAt) {
        burstDone = true;
        const tb = now();
        const end = await burst(Number(a["burst-size"]));
        const ms = await until(async () => (await owedActive()) === 0n, Math.max(60_000, total - (now() - soakStart)));
        burstResult = { size: Number(a["burst-size"]), queuedAndMinedInMs: end - tb, drainMs: ms ?? null, note: "drain = from the last burst transaction mined until no work is owed on the canonical chain, with the steady workload still running (so owed must reach exactly 0 between steady arrivals)" };
        logEvent("burst-drained", burstResult as Record<string, unknown>);
      }
      if (now() >= nextReorg) {
        nextReorg += reorgEvery;
        reorgs.push(await registryReorg(reorgKind));
        reorgKind = reorgKind === "replace" ? "record" : "replace";
      }
    }
    results.burst = burstResult;
    results.reorgs = reorgs;
    workloadOn = false;
    phase = "drain";
    results.finalDrainMs = await drain("final");
  } else {
    phase = "chaos";
    const scenarios: Record<string, () => Promise<Record<string, unknown>>> = {
      "kill9-crank-mid-send": async () => {
        await faults({ holdSends: true });
        const s0 = (await proxyStats()).held;
        const held = await until(async () => (await proxyStats()).held > s0, 180_000);
        const pid = await rt.killCrank();
        const t = now();
        await sleep(500);
        await fetch(`${CONTROL}/release`, { method: "POST" });
        await faults({ holdSends: false });
        return { heldAfterMs: held ?? null, killedPid: pid ?? null, ...(await recovery(t)) };
      },
      "kill9-service-mid-send": async () => {
        await faults({ holdSends: true });
        const s0 = (await proxyStats()).held;
        const held = await until(async () => (await proxyStats()).held > s0, 180_000);
        await rt.killAll();
        const t = now();
        await sleep(500);
        await fetch(`${CONTROL}/release`, { method: "POST" });
        await faults({ holdSends: false });
        return { heldAfterMs: held ?? null, ...(await recovery(t)) };
      },
      "rpc-outage-60s": async () => { await faults({ outage: true }); await sleep(60_000); await faults({ outage: false }); const t = now(); return await recovery(t); },
      "rpc-slow-120s": async () => {
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ latencyMs: 1500, jitterMs: 1500 }); await sleep(120_000); await faults({ latencyMs: baseLatency, jitterMs: 0 });
        const during = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before;
        return { includedDuring: during, ...(await recovery(now())) };
      },
      "rpc-flaky-120s": async () => {
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ flaky: 0.2 }); await sleep(120_000); await faults({ flaky: 0 });
        const during = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before;
        return { includedDuring: during, injected: (await proxyStats()).injected, ...(await recovery(now())) };
      },
      "rpc-one-of-two-endpoints-out-120s": async () => {
        if (CONTROLS.length < 2) return { skipped: "needs --endpoints 2" };
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ outage: true }, 0); await sleep(120_000); await faults({ outage: false }, 0);
        return { includedDuring: q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before, ...(await recovery(now())) };
      },
      "rpc-one-of-two-endpoints-flaky-120s": async () => {
        if (CONTROLS.length < 2) return { skipped: "needs --endpoints 2" };
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ flaky: 0.5 }, 0); await sleep(120_000); await faults({ flaky: 0 }, 0);
        return { includedDuring: q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before, ...(await recovery(now())) };
      },
      "reorg-plain-depth5": async () => {
        // anvil DROPS orphaned transactions (a real chain would usually re-include them), so keep launches
        // out of the orphaned range: this scenario is about keeper transactions and cursors, not the registry.
        const lastLaunch = Number((await w.pub.getLogs({ address: d.portal, fromBlock: BigInt(d.deploymentBlock), toBlock: "latest" })).at(-1)?.blockNumber ?? 0n);
        await until(async () => Number(await w.pub.getBlockNumber()) > lastLaunch + 8, 60_000);
        const included = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        const keeperTxsOrphaned = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included' AND updated_at > ?", now() - 6_000)!.n;
        await anvil.rpc("anvil_reorg", [5, []]);
        w.resyncNonces();
        const t = now();
        return { includedBefore: included, keeperTxsIncludedInLast6s: keeperTxsOrphaned, ...(await recovery(t)), reorgAlerts: q("SELECT key, severity, state FROM alerts WHERE key LIKE 'p9-reorg%'") };
      },
      "reorg-registry-replace": async () => (await registryReorg("replace")) ?? {},
      "reorg-registry-record-change-q1": async () => (await registryReorg("record")) ?? {},
      "stuck-tx-fee-bump": async () => {
        const rows0 = q1<{ n: number }>("SELECT count(*) n FROM tx_journal")!.n;
        await anvil.rpc("evm_setIntervalMining", [0]);
        await sleep(4 * Number(a["drop-ms"]));
        const replacements = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE nonce IN (SELECT nonce FROM tx_journal GROUP BY wallet, nonce HAVING count(*) > 1)")!.n;
        await anvil.rpc("evm_setIntervalMining", [Number(a["block-time"])]);
        const t = now();
        const stuck = q("SELECT key FROM alerts WHERE key LIKE 'stuck:%'");
        const r = await recovery(t);
        return { journalRowsAdded: q1<{ n: number }>("SELECT count(*) n FROM tx_journal")!.n - rows0, sameNonceRows: replacements, stuckAlerts: stuck, ...r };
      },
      "dropped-tx-rebroadcast": async () => {
        const s0 = (await proxyStats()).sends;
        await faults({ dropSends: true });
        await until(async () => (await proxyStats()).sends > s0, 180_000);
        await faults({ dropSends: false });
        const t = now();
        return { injected: (await proxyStats()).injected, ...(await recovery(t)) };
      },
      "nonce-gap-foreign-send": async () => {
        // A foreign transaction from a keeper wallet consumes a nonce behind the keeper's back (R-SND-1 second sender).
        const healthy = (await laneHealth()).findIndex(l => !l.orphanedGap && l.pending.length === 0);
        if (healthy < 0) return { skipped: "no healthy lane to use as the victim" };
        const victim = keeperAddrs[healthy]!, key = ANVIL_KEYS[ROLES.keeper[healthy]!]!;
        const { createWalletClient, http } = await import("viem");
        const wc = createWalletClient({ transport: http(anvil.url), account: privateKeyToAccount(key as Hex), chain: { id: 31337, name: "a", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [anvil.url] } } } });
        const foreign = await wc.sendTransaction({ to: ANVIL_ADDRESSES[7] as Address, value: 1n });
        const foreignReceipt = await w.pub.waitForTransactionReceipt({ hash: foreign, pollingInterval: 250, timeout: 30_000 }).then(r => ({ block: Number(r.blockNumber), status: r.status })).catch(e => ({ error: String(e).slice(0, 120) }));
        const t = now();
        const halted = await until(() => !!q1("SELECT 1 FROM alerts WHERE key LIKE 'second-sender:%' AND state='firing'"), 180_000);
        const out: Record<string, unknown> = { victim, foreign, foreignReceipt, haltedAfterMs: halted ?? null };
        if (halted === undefined) { fail("M", "a foreign nonce on a keeper wallet raised no second-sender alert within 180 s"); return out; }
        const latest = Number(await anvil.rpc<string>("eth_getTransactionCount", [victim, "latest"]));
        try {
          inKeeper("scripts/lane-resume.ts", ["--wallet", victim, "--ack-nonce", String(latest), "--operator", "soak", "--reason", "soak: foreign send was the harness"], { KEEPER_CHAIN_ID: "31337" });
          out.resumeFiled = true;
        } catch (e) { out.resumeFiled = false; out.resumeError = String((e as { stderr: Buffer }).stderr); }
        out.resumedAfterMs = await until(() => !q1("SELECT 1 FROM alerts WHERE key LIKE 'second-sender:%' AND state='firing'"), 180_000) ?? null;
        out.totalMs = now() - t;
        return out;
      },
      "volume-full": async () => {
        // SQLite reuses its existing WAL (up to the 1000-page auto-checkpoint), so a short full window may need no
        // new block at all (measured: 90 s at ~1 tx/s wrote nothing new). Hold it 240 s so checkpoints must grow the DB.
        const stateDir = DOCKER ? "/state" : mountPoint;
        const restarts0 = rt.restarts, log0 = DOCKER ? 0 : logBytes();
        const wrote = Number(inKeeper("soak/tools.ts", ["fill", stateDir]));
        const tFull = now();
        const included0 = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await sleep(240_000);
        const includedWhileFull = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - included0;
        inKeeper("soak/tools.ts", ["unfill", stateDir]);
        const t = now();
        const r = await recovery(t);
        let quickCheck: string;
        try { quickCheck = inKeeper("soak/tools.ts", ["quick-check"]); } catch (e) { quickCheck = `error: ${String((e as { stderr?: Buffer }).stderr ?? e)}`; }
        if (quickCheck !== "ok") fail("H", "the keeper database failed PRAGMA quick_check after the volume filled", quickCheck);
        const errs = DOCKER ? null : logSince(log0).filter(l => /SQLITE_FULL|disk is full|ENOSPC/i.test(l)).length;
        return { filledBytes: wrote, fullForMs: t - tFull, serviceRestartsDuring: rt.restarts - restarts0, includedWhileFull, diskFullErrorLines: errs, quickCheck, ...r };
      },
      "db-locked-20s": async () => {
        const t0l = now();
        await inKeeperAsync("soak/tools.ts", ["lock", "20000"]);
        const t = now();
        return { lockedMs: t - t0l, ...(await recovery(t)) };
      },
      // ---------------------------------------------------------------- audit step 2 scenarios (keeper/AUDIT_STEP2_2026-10-06.md)
      // Each names the finding it reproduces. They record a verdict field `auditPass` against the step-3 target and
      // never call fail() for a finding that is already known: a red result here is the expected pre-fix state.
      "audit-a3-stale-nonce-120s": async () => {
        // A-3 / D-13: endpoint 0 serves `latest` nonces 3 behind (a lagging backend). Target: no second-sender halt.
        const ss0 = q1<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'second-sender:%'")!.n;
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ staleNonceBy: 3 }, 0); await sleep(120_000); await faults({ staleNonceBy: 0 }, 0);
        const falseHalts = q1<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'second-sender:%'")!.n - ss0;
        return { falseHalts, includedDuring: q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before, auditPass: falseHalts === 0, ...(await recovery(now())) };
      },
      "audit-a4-receipt-lag-60s": async () => {
        // A-4: receipts hidden for 60 s (> foreignGraceMs 10 s) while nonces advance. Target: 0 rows journaled replaced
        // for a transaction that has a canonical receipt, 0 second-sender halts.
        const t = now(), ss0 = q1<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'second-sender:%'")!.n;
        await faults({ hideReceipts: true }); await sleep(60_000); await faults({ hideReceipts: false });
        const replaced = q<{ hash: string }>("SELECT hash FROM tx_journal WHERE state='replaced' AND updated_at >= ?", t);
        let replacedButMined = 0;
        for (const r of replaced) if (await anvil.rpc<unknown>("eth_getTransactionReceipt", [r.hash])) replacedButMined++;
        const halts = q1<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'second-sender:%'")!.n - ss0;
        return { replacedRows: replaced.length, replacedButMined, secondSenderAlerts: halts, auditPass: replacedButMined === 0 && halts === 0, ...(await recovery(now())) };
      },
      "audit-d3-simulate-unsupported-120s": async () => {
        // D-3: every endpoint answers eth_simulateV1 with -32601. P9 failing closed (0 sends) is correct. Targets: no
        // endpoint benched, a specific P9 alert (not only the generic targets-stale warn), working within 5 s of the heal.
        // Smoke 2026-10-06 (1 endpoint): 0 bench lines, 0 sends, only targets-stale warns, working 56.6 s after (L2).
        const log0 = DOCKER ? 0 : logBytes(), t0 = now(), before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ errorMethods: { eth_simulateV1: -32601 } }); await sleep(120_000); await faults({ errorMethods: {} });
        const benched = DOCKER ? null : logSince(log0).filter(l => /rpc endpoint benched/.test(l)).length;
        const includedDuring = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before;
        const specificAlerts = q<{ key: string }>("SELECT key FROM alerts WHERE first_at >= ? AND key NOT LIKE '%-stale:%'", t0).map(r => r.key);
        const r = await recovery(now());
        return { benchedLines: benched, includedDuring, specificAlerts, auditPass: benched === 0 && specificAlerts.length > 0 && (r.crankWorkingMs ?? Infinity) <= 5_000, ...r };
      },
      "audit-d2-send-hang-endpoint0-120s": async () => {
        // D-2: endpoint 0 never answers eth_sendRawTransaction (endpoint 1 healthy). Target: included within 10 % of baseline.
        if (CONTROLS.length < 2) return { skipped: "needs --endpoints 2" };
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ hangMethods: ["eth_sendRawTransaction"] }, 0); await sleep(120_000); await faults({ hangMethods: [] }, 0);
        return { includedDuring: q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before, ...(await recovery(now())) };
      },
      "audit-d8-send-forward-then-error-120s": async () => {
        // D-8: sends reach the chain but every endpoint answers -32603. Target: 0 rows written off `dropped` whose hash mined.
        const t = now();
        await faults({ sendForwardThenError: -32603 }); await sleep(120_000); await faults({ sendForwardThenError: 0 });
        await sleep(15_000);
        const dropped = q<{ hash: string }>("SELECT hash FROM tx_journal WHERE state='dropped' AND updated_at >= ?", t);
        let droppedButMined = 0;
        for (const r of dropped) if (await anvil.rpc<unknown>("eth_getTransactionReceipt", [r.hash])) droppedButMined++;
        const halts = q("SELECT key FROM alerts WHERE key LIKE 'second-sender:%' AND state='firing'");
        return { droppedRows: dropped.length, droppedButMined, secondSenderFiring: halts, auditPass: droppedButMined === 0, ...(await recovery(now())) };
      },
      "audit-c1-one-launch-read-reverts-120s": async () => {
        // C-1: creatorOfRecord(<one token>) reverts. Target: sends for every OTHER launch continue (>= 80 % of baseline).
        const victim = w.launches[0]!.token.toLowerCase().slice(2);
        const before = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n;
        await faults({ revertCalls: [{ selector: toFunctionSelector("creatorOfRecord(address)"), contains: victim }] });
        await sleep(120_000); await faults({ revertCalls: [] });
        const includedDuring = q1<{ n: number }>("SELECT count(*) n FROM tx_journal WHERE state='included'")!.n - before;
        return { victim: `0x${victim}`, includedDuring, injected: (await proxyStats()).injected, auditPass: includedDuring > 0, ...(await recovery(now())) };
      },
      "audit-f3-db-lock-6s-repeat-5min": async () => {
        // F-3: a 6 s write lock every 40 s for 5 min (busy_timeout 5 s). Target: 0 crank restarts, 0 LeaseHeld.
        const r0 = rt.restarts;
        for (let i = 0; i < 7; i++) { await inKeeperAsync("soak/tools.ts", ["lock", "6000"]); await sleep(34_000); }
        return { serviceRestarts: rt.restarts - r0, ...(await recovery(now())) };
      },
      "audit-b1-crank-sigstop-70s": async () => {
        // B-1: the crank is frozen past the 60 s lease TTL with no competing owner. Target: no lane left halted with
        // "lease lost"; every lane sends again within 5 s of SIGCONT.
        const log0 = DOCKER ? 0 : logBytes();
        const pid = await rt.signalCrank("SIGSTOP");
        if (!pid) return { skipped: "no crank pid" };
        await sleep(70_000);
        await rt.signalCrank("SIGCONT");
        const t = now();
        const r = await recovery(t);
        await sleep(60_000);
        const leaseLost = DOCKER ? null : logSince(log0).filter(l => /lease .*lost|LeaseLost/i.test(l)).length;
        const sendersAfter = q<{ wallet: string; n: number }>("SELECT wallet, count(*) n FROM tx_journal WHERE created_at > ? GROUP BY wallet", t);
        return { pid, leaseLostLines: leaseLost, sendersAfter, auditPass: leaseLost === 0, ...r };
      },
      "audit-b4-crank-crashloop-healthz": async () => {
        // B-4 / G-3 / G-4 (soak L1): kill the crank and hold one lane's lease as a live foreign owner for 3 min, so the
        // crank crash-loops on LeaseHeld. Target: /healthz non-200 within 30 s; an alert row while it is down.
        const wallet = keeperAddrs[0]!, alerts0 = q1<{ n: number }>("SELECT count(*) n FROM alerts")!.n;
        await rt.killCrank();
        const hold = inKeeperAsync("soak/tools.ts", ["hold-lease", "31337", wallet, "180000"]);
        const t = now();
        const unhealthyAfterMs = await until(async () => !(await health()), 150_000);
        await hold;
        const r = await recovery(now());
        const newAlerts = q1<{ n: number }>("SELECT count(*) n FROM alerts")!.n - alerts0;
        return { heldWallet: wallet, unhealthyAfterMs: unhealthyAfterMs ?? null, newAlertRows: newAlerts, auditPass: unhealthyAfterMs !== undefined && unhealthyAfterMs <= 30_000, sinceKillMs: now() - t, ...r };
      },
      "reorg-audit-a1-reinclude-depth5": async () => {
        // A-1 (soak H1) on a chain that RE-INCLUDES orphaned transactions (anvil drops them; this re-sends their raw).
        // Target: no wedged lane, 0 duplicate executions (mock noops), work drains.
        const lastLaunch = Number((await w.pub.getLogs({ address: d.portal, fromBlock: BigInt(d.deploymentBlock), toBlock: "latest" })).at(-1)?.blockNumber ?? 0n);
        await until(async () => Number(await w.pub.getBlockNumber()) > lastLaunch + 8, 60_000);
        await anvil.rpc("evm_setIntervalMining", [0]);
        const head = Number(await w.pub.getBlockNumber());
        const orphans = q<{ raw: string; hash: string }>("SELECT raw, hash FROM tx_journal WHERE state='included' AND block > ?", head - 5);
        await anvil.rpc("anvil_reorg", [5, []]);
        w.resyncNonces();
        let resent = 0;
        for (const o of orphans) { try { await anvil.rpc("eth_sendRawTransaction", [o.raw]); resent++; } catch { /* nonce already reused */ } }
        await anvil.rpc("evm_setIntervalMining", [Number(a["block-time"])]);
        const t = now();
        const r = await recovery(t);
        await sleep(60_000);
        const lanes = await laneHealth();
        return { orphanedKeeperTxs: orphans.length, resent, wedgedLanes: lanes.filter(l => l.orphanedGap).map(l => l.wallet), auditPass: !lanes.some(l => l.orphanedGap), ...r };
      },
      "restart-with-backlog": async () => {
        await rt.pause();
        workloadOn = false;
        await burst(200);
        await sleep(30_000);
        const t = now();
        await rt.start();
        const r = await recovery(t);
        const ms = await until(async () => (await owedActive()) === 0n, dur(a["drain-timeout"]!));
        workloadOn = true;
        return { backlog: 200, ...r, drainMs: ms ?? null };
      },
    };
    const only = a.only ? new Set(a.only.split(",")) : undefined;
    const wedged = new Set<string>();
    // Reorgs last: anvil drops orphaned transactions, and a dropped included keeper transaction wedges its lane
    // permanently (finding H1), which would confound every later scenario's throughput.
    const order = Object.keys(scenarios).sort((x, y) => Number(x.startsWith("reorg-")) - Number(y.startsWith("reorg-")));
    for (const name of order) {
      const run = scenarios[name]!;
      if (only && !only.has(name)) continue;
      phase = `chaos:${name}`;
      const noops0 = (await w.ledger()).noops, logAt = DOCKER ? 0 : logBytes();
      logEvent("scenario-start", { name });
      const t = now();
      try { results[name] = { ...(await run()), ms: now() - t }; } catch (e) { results[name] = { error: String(e) }; fail("M", `chaos scenario ${name} threw in the harness`, String(e)); }
      const noops = (await w.ledger()).noops - noops0;
      (results[name] as Record<string, unknown>).newNoopsDuringScenario = Number(noops);
      if (!DOCKER) {
        const lines = logSince(logAt);
        (results[name] as Record<string, unknown>).crankChildRestarts = lines.filter(l => l.includes("keeper child crank: closed")).length;
        (results[name] as Record<string, unknown>).leaseHeldExits = lines.filter(l => l.startsWith("LeaseHeld:")).length;
      }
      await sleep(15_000);
      const lanes = await laneHealth();
      (results[name] as Record<string, unknown>).lanesAfter = lanes;
      for (const l of lanes) if (l.orphanedGap && !wedged.has(l.wallet)) {
        wedged.add(l.wallet);
        fail("H", `lane ${l.wallet} is wedged after ${name}: an included transaction is no longer on chain (chain nonce ${l.chainNonce} < journal next ${l.journalNext}); its next nonce can never mine`, l);
      }
      logEvent("scenario-end", { name, result: results[name] });
      await sleep(30_000); // settle between scenarios with the workload running
    }
    workloadOn = false;
    phase = "drain";
    results.finalDrainMs = await drain("final");
  }
  report.results = results;
  if (Array.isArray(results.reorgs)) {
    const rs = results.reorgs as { applied?: boolean; attempts?: number }[];
    results.reorgSummary = { injected: rs.length, applied: rs.filter(r => r?.applied).length, notApplied: rs.filter(r => r && r.applied === false).length, retried: rs.filter(r => (r?.attempts ?? 1) > 1).length };
  }

  // ------------------------------------------------------------ final accounting
  clearInterval(sampleTimer);
  const ledger = await w.ledger();
  const parked = q<{ token: string }>("SELECT DISTINCT token FROM p9_quarantine WHERE cleared_at IS NULL");
  report.ledger = { ...ledger, created: String(ledger.created), settled: String(ledger.settled), noops: String(ledger.noops), owedNow: String(ledger.owedNow), quarantinedAtEnd: parked.map(p => p.token) };
  report.workload = { sent: w.sent, failures: w.failures, launches: w.launches.length };
  report.duplicateActions = { onChainNoops: Number(ledger.noops), journalDuplicateIncluded: q<{ action_id: string; n: number }>("SELECT action_id, count(*) n FROM tx_journal WHERE state='included' GROUP BY action_id HAVING n > 1 LIMIT 50") };
  // Owed work after the drain, by escrow and leg, split into active (keeper-reachable), quarantined by design
  // (an uncleared p9_quarantine row: waiting for an operator) and harness-orphaned (see lib/accounting.ts).
  const owed = await owedReport(w, new Set(parked.map(p => p.token)));
  const inFlight = q<{ wallet: string; nonce: number; kind: string; state: string; targets: string; created_at: number }>(
    "SELECT wallet, nonce, kind, state, targets, created_at FROM tx_journal WHERE state='pending' OR (state='included' AND settled=0) ORDER BY id LIMIT 50");
  report.lostActions = { owedAfterDrain: String(ledger.owedNow), ...owedJson(owed), keeperInFlightAtEnd: inFlight };
  report.lanesAtEnd = await laneHealth();
  for (const l of report.lanesAtEnd as Awaited<ReturnType<typeof laneHealth>>) if (l.orphanedGap && !report.failures.some(f => f.what.includes(l.wallet)))
    fail("H", `lane ${l.wallet} is wedged at the end: an included transaction is no longer on chain (chain nonce ${l.chainNonce} < journal next ${l.journalNext})`, l);
  if (ledger.noops !== 0n) fail("H", `${ledger.noops} keeper transaction(s) found nothing owed on chain (duplicate actions)`, ledger.byContract);
  if (owed.active !== 0n) fail("H", `${owed.active} raw units of keeper-reachable work still owed after the drain (lost or stuck actions)`, { byLaunch: owed.byLaunch.filter(x => x.class === "active"), router: String(owed.router), desk: String(owed.desk), keeperInFlightAtEnd: inFlight });
  if (owed.harness !== 0n) harnessError(`${owed.harness} raw units of dividends owed to holders with no canonical balance (a workload mint was dropped; no keeper can learn of these holders)`, owed.byLaunch.filter(x => x.orphanedDividends.length));
  for (const x of owed.byLaunch) if (!x.legsMatch) harnessError(`escrow ${x.escrow}: owed legs do not sum to created - settled`, x);

  // gas per action type, from canonical receipts of keeper-wallet transactions
  const head = Number(await w.pub.getBlockNumber());
  const gas: Record<string, { n: number; total: number; min: number; max: number; reverted: number; noProofLogs: number }> = {};
  const abis = ["SoakExecutor", "SoakEscrow", "SoakRouter", "SoakDesk", "SoakToken"].map(abiOf);
  for (let b = d.deploymentBlock; b <= head; b++) {
    const block = await w.pub.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
    for (const tx of block.transactions) {
      if (typeof tx === "string" || !keeperSet.has(tx.from.toLowerCase())) continue;
      let name = tx.input === "0x" ? "cancel(self-send)" : "unknown";
      for (const abi of abis) { try { name = decodeFunctionData({ abi, data: tx.input }).functionName; break; } catch { /* next */ } }
      const r = await w.pub.getTransactionReceipt({ hash: tx.hash });
      const g = Number(r.gasUsed), e = (gas[name] ??= { n: 0, total: 0, min: Infinity, max: 0, reverted: 0, noProofLogs: 0 });
      e.n++; e.total += g; e.min = Math.min(e.min, g); e.max = Math.max(e.max, g);
      if (r.status !== "success") e.reverted++;
      if (r.logs.length === 0) e.noProofLogs++;
    }
  }
  report.gasByAction = Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, { ...v, mean: Math.round(v.total / v.n) }]));

  // RPC
  const ps = await proxyStats();
  const elapsedH = (now() - t0) / 3_600_000;
  report.rpc = { totals: ps.totals, perHourAverage: Object.fromEntries(Object.entries(ps.totals).map(([k, v]) => [k, Math.round(v / elapsedH)])), totalPerHour: Math.round(Object.values(ps.totals).reduce((x, y) => x + y, 0) / elapsedH), byHour: ps.hours, injected: ps.injected, elapsedHours: elapsedH,
    bySelectorPerHour: Object.fromEntries(Object.entries(ps.bySelector ?? {}).sort(([, x], [, y]) => y - x).map(([k, v]) => [selectorName(k), Math.round(v / elapsedH)])) };

  // resources
  const s = samples.filter(x => x.procs > 0);
  const cpuPct: number[] = [];
  for (let i = 1; i < s.length; i++) cpuPct.push(100 * (s[i]!.cpuSeconds - s[i - 1]!.cpuSeconds) / ((s[i]!.at - s[i - 1]!.at) / 1000));
  const steady = s.filter(x => x.phase === "soak" || x.phase.startsWith("chaos"));
  const steadyRss = steady.slice(Math.floor(steady.length / 2)).map(x => x.rssBytes).sort((x, y) => x - y);
  const firstDisk = s[0]?.diskBytes ?? 0, lastDisk = s.at(-1)?.diskBytes ?? 0;
  const sorted = [...cpuPct].sort((x, y) => x - y);
  report.resources = {
    samples: s.length, peakRssBytes: Math.max(0, ...s.map(x => x.rssBytes)), steadyRssMedianBytes: steadyRss[Math.floor(steadyRss.length / 2)] ?? null,
    rssFirstHalfMedian: median(steady.slice(0, Math.floor(steady.length / 2)).map(x => x.rssBytes)), rssSecondHalfMedian: median(steady.slice(Math.floor(steady.length / 2)).map(x => x.rssBytes)),
    cpuPctMean: cpuPct.length ? cpuPct.reduce((x, y) => x + y, 0) / cpuPct.length : null, cpuPctP95: sorted[Math.floor(sorted.length * 0.95)] ?? null, cpuPctPeak: sorted.at(-1) ?? null,
    cpuOverBudgetSamples: cpuPct.filter(x => x > 100 * Number(a.cpus)).length,
    diskFirstBytes: firstDisk, diskLastBytes: lastDisk, diskGrowthBytesPerHour: s.length > 1 ? Math.round((lastDisk - firstDisk) / ((s.at(-1)!.at - s[0]!.at) / 3_600_000)) : null,
    restarts: rt.restarts, oomKills: rt.oomKills,
  };
  // Step 3b: disk past the retention window. The slope of the state volume's size over samples taken at least
  // 5 min after the window has passed (the WAL fluctuates by up to its checkpoint size, so a fit, not first/last).
  if (a["retention-days"]) {
    const windowMs = Number(a["retention-days"]) * 86_400_000, t0 = s[0]?.at ?? 0;
    const late = s.filter(x => x.at >= t0 + windowMs + 300_000);
    const n = late.length, mx = late.reduce((acc, x) => acc + x.at, 0) / Math.max(n, 1), my = late.reduce((acc, x) => acc + x.diskBytes, 0) / Math.max(n, 1);
    const slope = n > 2 ? late.reduce((acc, x) => acc + (x.at - mx) * (x.diskBytes - my), 0) / late.reduce((acc, x) => acc + (x.at - mx) ** 2, 0) : null;
    const pages = q1<{ page_count: number }>("PRAGMA page_count"), free = q1<{ freelist_count: number }>("PRAGMA freelist_count");
    (report.resources as Record<string, unknown>).retention = { windowMs, samplesAfterWindow: n, diskBytesPerHourAfterWindow: slope === null ? null : Math.round(slope * 3_600_000),
      diskBytesPerDayAfterWindow: slope === null ? null : Math.round(slope * 86_400_000), dbPages: pages?.page_count ?? null, freePages: free?.freelist_count ?? null,
      journalRows: q1<{ n: number }>("SELECT count(*) n FROM tx_journal")!.n, last: q1<{ value: string }>("SELECT value FROM keeper_runtime WHERE key='retention:last'")?.value ?? null };
  }
  report.keeperAlerts = q("SELECT key, severity, state, count(*) n FROM alerts GROUP BY key, severity, state ORDER BY severity, key LIMIT 200");
  // G-1: what the channel actually received (the loopback stand-in counts every message).
  report.alertsDelivered = { ...sink.stats(), alertRows: q1<{ n: number }>("SELECT count(*) n FROM alerts WHERE key NOT LIKE 'condition:%'")!.n,
    perHour: Math.round(sink.stats().messages / Math.max(elapsedH, 1 / 60)) };
  report.journal = q("SELECT module, kind, state, count(*) n FROM tx_journal GROUP BY module, kind, state ORDER BY n DESC");
  report.loopFailures = countLoopFailures(join(OUT, "keeper.log"));
  report.runtimeEvents = rt.events;
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, (_k, v) => typeof v === "bigint" ? String(v) : v, 1));
  logEvent("report", { path: join(OUT, "report.json"), failures: report.failures.length });
} catch (e) {
  report.fatal = String((e as Error).stack ?? e);
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, (_k, v) => typeof v === "bigint" ? String(v) : v, 1));
  console.error(e);
  process.exitCode = 1;
} finally {
  await cleanup();
  // The workload loop never returns on its own; the report is written, so end the process explicitly.
  setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
}

/** "eth_call:0x12345678" -> "eth_call:Contract.function" using the committed ArgusV6 ABIs and the soak ABIs. */
function selectorName(key: string): string {
  const [method, sel] = key.split(":");
  if (method === "eth_getLogs" && sel?.startsWith("0x")) {
    for (const name of ["SoakPortal", "SoakExecutor", "SoakEscrow", "SoakToken", "SoakRouter", "SoakDesk", "SoakHook"])
      for (const item of abiOf(name)) if (item.type === "event" && toEventSelector(item).slice(0, 10) === sel) return key.replace(sel, `${name.replace("Soak", "")}.${item.name}`);
    if (sel === toEventSelector("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)").slice(0, 10)) return key.replace(sel, "PoolManager.Swap");
    return key;
  }
  if (!sel || !sel.startsWith("0x")) return key;
  for (const name of ["SoakPortal", "SoakExecutor", "SoakEscrow", "SoakToken", "SoakRouter", "SoakDesk", "SoakRegistry", "SoakHook", "SoakPoolManager", "SoakQuote"]) {
    for (const item of abiOf(name)) if (item.type === "function" && toFunctionSelector(item) === sel) return `${method}:${name.replace("Soak", "")}.${item.name}`;
  }
  return key;
}
function logBytes(): number { try { return statSync(join(OUT, "keeper.log")).size; } catch { return 0; } }
function logSince(offset: number): string[] { try { return readFileSync(join(OUT, "keeper.log")).subarray(offset).toString().split("\n"); } catch { return []; } }
function median(xs: number[]): number | null { const s = [...xs].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)]! : null; }
function tail(file: string, n: number): string[] { try { return readFileSync(file, "utf8").trim().split("\n").slice(-n); } catch { return []; } }
function countLoopFailures(file: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.includes("loop-failed")) continue;
      const m = /"process":"([^"]+)"/.exec(line), e = /"(?:message|error)":"([^"]{0,80})/.exec(line);
      const k = `${m?.[1] ?? "?"}: ${e?.[1] ?? "?"}`;
      out[k] = (out[k] ?? 0) + 1;
    }
  } catch { /* no log */ }
  return out;
}
