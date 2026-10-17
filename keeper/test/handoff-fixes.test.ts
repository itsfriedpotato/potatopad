/**
 * Hand-off fixes (2026-10-07, HANDOFF §B): H-1 webhook validation, H-2 reorg-loop alert resolution
 * and operator clear, volume bootstrap mode, --help on every operator script, F-5 backup/restore.
 * Local files and child processes only; no RPC endpoint is contacted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { Store } from "../src/core/store/index.ts";
import { OperatorConfigError, validateWebhook, webhook } from "../src/core/supervisor/config.ts";
import { loadConfig } from "../src/core/config/index.ts";
import { bootstrapReport, bootstrapRequested } from "../src/core/supervisor/bootstrap.ts";
import { checkHandoff } from "../scripts/handoff-check.ts";
import { admitReorgRecovery, clearReorgLoopAlert, operatorAudit, recoverWithLimit, reorgLoopGuard, REORG_ALERT_MIN_MS, REORG_RECOVERY_WINDOW_MS, settleReorgAlert } from "../src/modules/p9/reorg.ts";
import { reorgAlertClear } from "../scripts/reorg-alert-clear.ts";
import { backupStore, inspectStore, restoreStore } from "../src/core/store/backup.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = () => mkdtempSync(join(tmpdir(), "gk-handoff-fix-"));
const BOT = "https://api.telegram.org/bot123456:SECRET-bot-token-value/sendMessage";

// ---------------------------------------------------------------- H-1

test("H-1: a Telegram webhook without a well-formed chatId is refused; the message never carries the URL", () => {
  const ok = validateWebhook({ kind: "telegram", url: BOT, chatId: "-1001234567890" });
  assert.equal(ok.chatId, "-1001234567890");
  assert.equal(validateWebhook({ kind: "telegram", url: BOT, chatId: -1001234567890 }).chatId, "-1001234567890");
  assert.equal(validateWebhook({ kind: "telegram", url: BOT, chatId: "@argus_alerts" }).chatId, "@argus_alerts");
  for (const chatId of [undefined, null, "", " ", "abc", "12a", " 123", "123 ", "0", "-0", "@ab", 1.5, true, {}, ["1"]]) {
    const hook: Record<string, unknown> = { kind: "telegram", url: BOT };
    if (chatId !== undefined) hook.chatId = chatId;
    assert.throws(() => validateWebhook(hook), (e: unknown) => e instanceof OperatorConfigError && /chatId/.test(e.message) && !e.message.includes("SECRET"), `chatId ${JSON.stringify(chatId)}`);
  }
  for (const [hook, why] of [
    [{ kind: "telegram", url: "http://api.telegram.org/botX/sendMessage", chatId: "1" }, /https/],
    [{ kind: "telegram", url: "https://api.telegram.org/botX", chatId: "1" }, /sendMessage/],
    [{ kind: "telegram", url: "not a url", chatId: "1" }, /valid URL/],
    [{ kind: "telegram", url: BOT, chatId: "1", chat_id: "1" }, /unknown field/],
    [{ kind: "slack", url: BOT }, /kind/],
    [[], /object/],
    [null, /object/],
  ] as const) assert.throws(() => validateWebhook(hook), (e: unknown) => e instanceof OperatorConfigError && why.test(e.message) && !e.message.includes("SECRET"));
});

test("H-1: Discord gets the same treatment (full webhook URL, no Telegram fields)", () => {
  const url = "https://discord.com/api/webhooks/123456789/SECRET_token-value";
  assert.deepEqual(validateWebhook({ kind: "discord", url }), { kind: "discord", url });
  assert.throws(() => validateWebhook({ kind: "discord", url, chatId: "1" }), /Telegram only/);
  assert.throws(() => validateWebhook({ kind: "discord", url: "https://discord.com/api/webhooks/123" }), /discord url/);
  assert.throws(() => validateWebhook({ kind: "discord", url: url.replace("https", "http") }), /https/);
  assert.throws(() => validateWebhook({ kind: "discord" }), /url is required/);
});

test("H-1: the webhook file is refused by webhook() (crank startup) and by handoff-check, with a clear message", () => {
  const d = dir();
  try {
    const hook = join(d, "webhook.json"), operations = join(d, "operations.json"), token = join(d, "api-token");
    const control = join(d, "send.json"), modules = join(d, "modules");
    writeFileSync(token, "a".repeat(32));
    writeFileSync(control, JSON.stringify({ send: false, modules: { p6p7: false } }));
    writeFileSync(operations, JSON.stringify({ apiTokenFile: token, port: 8787, wallets: [], sendControlFile: control, webhookFile: hook }));
    mkdirSync(modules);
    writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    const env: NodeJS.ProcessEnv = { KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: join(d, "state.sqlite"), KEEPER_SEND: "0",
      KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_MODULES_DIR: modules, KEEPER_OPERATIONS_FILE: operations };
    writeFileSync(hook, JSON.stringify({ kind: "telegram", url: BOT }));
    assert.throws(() => webhook({ apiTokenFile: token, port: 1, wallets: [], webhookFile: hook }), /telegram requires chatId/);
    assert.throws(() => checkHandoff(env), /telegram requires chatId/);
    // The CLI prints this message (it names no path, URL or secret) and still hides other errors.
    const cli = spawnSync(process.execPath, [join(root, "scripts/handoff-check.ts")], { env: { ...env, PATH: process.env.PATH }, encoding: "utf8" });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /^handoff check failed: OperatorConfigError: webhook file: telegram requires chatId/);
    assert.ok(!cli.stderr.includes("SECRET") && !cli.stderr.includes(d), cli.stderr);
    writeFileSync(hook, `{"kind":"telegram","url":"${BOT}",`);
    const bad = spawnSync(process.execPath, [join(root, "scripts/handoff-check.ts")], { env: { ...env, PATH: process.env.PATH }, encoding: "utf8" });
    assert.match(bad.stderr, /webhook file is not valid JSON/);
    assert.ok(!bad.stderr.includes("SECRET"), "a JSON syntax error must not quote the bot token");
    writeFileSync(hook, JSON.stringify({ kind: "telegram", url: BOT, chatId: "-100123" }));
    // The webhook now passes; this layout lacks the rest of disclosure D-1's conditions (AF-24, handoff-check.test.ts).
    assert.throws(() => checkHandoff(env), (e: Error) => /disclosure D-1 conditions missing/.test(e.message) && !/webhook:/.test(e.message));
    // The crank itself: same refusal at startup, before any RPC call.
    writeFileSync(hook, JSON.stringify({ kind: "telegram", url: BOT, chatId: "" }));
    const refused = spawnSync(process.execPath, [join(root, "src/processes/crank.ts")], { env: { ...env, PATH: process.env.PATH }, encoding: "utf8", timeout: 30_000 });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /OperatorConfigError: webhook file: telegram requires chatId/);
    assert.ok(!refused.stderr.includes("SECRET") && !refused.stdout.includes("SECRET"));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- H-2

const LOOP = "p9-reorg-loop:discovery:0xportal";
function loopStore() {
  const d = dir(), store = Store.open(join(d, "keeper.sqlite"));
  const t0 = 1_000_000_000_000;
  for (const [i, t] of [t0, t0 + 60_000, t0 + 120_000].entries()) admitReorgRecovery(store, "discovery", "0xPortal", { i }, t);
  // The 4th within the hour is refused and raises the critical loop alert.
  assert.throws(() => recoverWithLimit(store, () => admitReorgRecovery(store, "discovery", "0xPortal", {}, t0 + 180_000)), /rate limit/);
  const alert = (key = LOOP) => store.db.get<{ state: string; sent_at: number | null; resolved_at: number | null }>("SELECT state,sent_at,resolved_at FROM alerts WHERE key=?", key);
  const guard = () => store.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key='p9:reorg:discovery:0xportal'")?.value;
  return { d, store, t0, alert, guard, close: () => { store.close(); rmSync(d, { recursive: true, force: true }); } };
}

test("H-2: the loop alert resolves after a canonical scan once the guard admits again, and not before", () => {
  const { store, t0, alert, guard, close } = loopStore();
  try {
    assert.equal(alert()!.state, "firing");
    const before = guard();
    // Cause removed at once (the divergent endpoint is gone; scans read canonical), but the guard still
    // holds 3 recoveries in its window: the alert stays, so a flapping pair cannot re-announce it every pass.
    settleReorgAlert(store, "discovery", "0xPortal", t0 + 30 * 60_000);
    assert.equal(alert()!.state, "firing");
    assert.deepEqual(reorgLoopGuard(store, LOOP, t0 + 30 * 60_000), { kind: "discovery", subject: "0xportal", recoveriesInWindow: 3, refusing: true, admitsAgainAt: t0 + REORG_RECOVERY_WINDOW_MS });
    // One ms before the oldest recovery leaves the window: still refusing.
    settleReorgAlert(store, "discovery", "0xPortal", t0 + REORG_RECOVERY_WINDOW_MS - 1);
    assert.equal(alert()!.state, "firing");
    // The oldest left the window: the guard would admit a recovery, the scan was canonical: resolved.
    settleReorgAlert(store, "discovery", "0xPortal", t0 + REORG_RECOVERY_WINDOW_MS);
    assert.equal(alert()!.state, "resolved");
    assert.equal(alert()!.resolved_at, t0 + REORG_RECOVERY_WINDOW_MS);
    assert.equal(guard(), before, "settling never touches the guard's own state");
    // Other subjects are not affected.
    assert.equal(store.db.get<{ n: number }>("SELECT count(*) n FROM alerts WHERE key LIKE 'p9-reorg-loop:%' AND state='firing'")!.n, 0);
  } finally { close(); }
});

test("H-2: a loop alert nobody could have seen yet is not resolved (delivered-or-visible rule)", () => {
  const { store, t0, alert, close } = loopStore();
  try {
    // Re-refused just before the window opens again: last_at moves, nothing delivered since.
    store.db.run("UPDATE alerts SET last_at=? WHERE key=?", t0 + REORG_RECOVERY_WINDOW_MS - 1, LOOP);
    settleReorgAlert(store, "discovery", "0xPortal", t0 + REORG_RECOVERY_WINDOW_MS);
    assert.equal(alert()!.state, "firing");
    settleReorgAlert(store, "discovery", "0xPortal", t0 + REORG_RECOVERY_WINDOW_MS - 1 + REORG_ALERT_MIN_MS);
    assert.equal(alert()!.state, "resolved");
  } finally { close(); }
});

test("H-2: the operator clear resolves one loop alert, appends an audit line, and leaves the guard armed", () => {
  const { d, store, t0, alert, guard, close } = loopStore();
  try {
    const before = guard();
    assert.throws(() => clearReorgLoopAlert(store, { key: LOOP, operator: "", reason: "reviewed endpoints" }, t0 + 200_000), /--operator/);
    assert.throws(() => clearReorgLoopAlert(store, { key: LOOP, operator: "potato", reason: "short" }, t0 + 200_000), /8 characters/);
    assert.throws(() => clearReorgLoopAlert(store, { key: "p9-reorg:discovery:0xportal", operator: "potato", reason: "reviewed endpoints" }), /not a p9-reorg-loop/);
    assert.throws(() => clearReorgLoopAlert(store, { key: "p9-reorg-loop:discovery:0xother", operator: "potato", reason: "reviewed endpoints" }), /not firing/);
    assert.equal(operatorAudit(store).length, 0, "a refusal writes no audit line");
    const out = clearReorgLoopAlert(store, { key: LOOP, operator: "potato", reason: "removed the divergent endpoint; hashes match" }, t0 + 200_000);
    assert.equal(out.refusing, true);
    assert.match(out.note, /re-raises the alert as a new episode/);
    assert.equal(alert()!.state, "resolved");
    const [line] = operatorAudit(store, LOOP);
    assert.equal(line!.action, "reorg-loop-alert-clear");
    assert.equal(line!.operator, "potato");
    assert.equal(line!.at, t0 + 200_000);
    assert.equal(JSON.parse(line!.detail).guard.recoveriesInWindow, 3);
    assert.equal(guard(), before, "the clear never touches the guard's window");
    assert.throws(() => store.db.run("UPDATE operator_audit SET reason='edited after the fact'"), /append-only/);
    assert.throws(() => store.db.run("DELETE FROM operator_audit"), /append-only/);
    // The cause persists: the next refusal re-raises it as a new episode, announced at once.
    assert.throws(() => recoverWithLimit(store, () => admitReorgRecovery(store, "discovery", "0xPortal", {}, t0 + 240_000)), /rate limit/);
    assert.equal(alert()!.state, "firing");
    assert.equal(alert()!.sent_at, null);
    // The CLI wrapper: --list, --audit, refusal without KEEPER_DB_PATH.
    const env = { KEEPER_DB_PATH: join(d, "keeper.sqlite") };
    assert.equal((reorgAlertClear(["--list"], env) as unknown[]).length, 1);
    assert.equal((reorgAlertClear(["--audit", "--key", LOOP], env) as unknown[]).length, 1);
    assert.throws(() => reorgAlertClear(["--list"], {}), /KEEPER_DB_PATH/);
    assert.throws(() => reorgAlertClear([], env), /--list, --audit or --key/);
  } finally { close(); }
});

// ---------------------------------------------------------------- bootstrap

test("bootstrap: only an absent KEEPER_BOOTSTRAP leaves the mode; while present no keeper config loads", () => {
  assert.equal(bootstrapRequested({}), false);
  for (const v of ["1", "0", "", "false", "no"]) assert.equal(bootstrapRequested({ KEEPER_BOOTSTRAP: v }), true, JSON.stringify(v));
  const base = { KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: "/tmp/x.sqlite", KEEPER_RPC_URLS: "https://example.invalid", KEEPER_SEND: "0" };
  assert.doesNotThrow(() => loadConfig(base));
  for (const v of ["1", "0", ""]) assert.throws(() => loadConfig({ ...base, KEEPER_SEND: "1", KEEPER_BOOTSTRAP: v }), /KEEPER_BOOTSTRAP is set/);
});

test("bootstrap: refuses to sign. A crank started in bootstrap exits before its store, keystores or password exist to it", () => {
  const d = dir();
  try {
    const key = join(d, "crank01"), pass = join(d, "pass");
    writeFileSync(key, "KEYSTORE-SENTINEL-CONTENT");
    writeFileSync(pass, "PASSWORD-SENTINEL-CONTENT");
    writeFileSync(join(d, "token"), "t".repeat(32));
    writeFileSync(join(d, "operations.json"), JSON.stringify({ apiTokenFile: join(d, "token"), port: 8787, wallets: [] }));
    const env = { PATH: process.env.PATH, KEEPER_BOOTSTRAP: "1", KEEPER_SEND: "1", KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: join(d, "keeper.sqlite"),
      KEEPER_RPC_URLS: "https://example.invalid", KEEPER_RPC_SEND_URLS: "https://example.invalid", KEEPER_KEYSTORES: key, KEEPER_PASSWORD_FILE: pass,
      KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "100000000000", KEEPER_OPERATIONS_FILE: join(d, "operations.json") };
    // The two processes that can sign. (The ledger child never opens a key and runs with KEEPER_SEND=0;
    // it reaches the same loadConfig refusal after reading its policy file.)
    for (const entry of ["crank", "holder"]) {
      const r = spawnSync(process.execPath, [join(root, `src/processes/${entry}.ts`)], { env, encoding: "utf8", timeout: 30_000 });
      assert.notEqual(r.status, 0, entry);
      assert.match(r.stderr, /KEEPER_BOOTSTRAP is set/, entry);
      assert.ok(!(r.stdout + r.stderr).includes("SENTINEL"), entry);
    }
    assert.equal(existsSync(join(d, "keeper.sqlite")), false, "no store was opened");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("bootstrap: the service stays up with nothing running, reports what is missing, never reads key material, exits on SIGTERM", async () => {
  const d = dir();
  try {
    const cfg = join(d, "config"), secrets = join(d, "secrets"), keys = join(d, "keys");
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, KEEPER_BOOTSTRAP: "1", KEEPER_SEND: "1", KEEPER_CHAIN_ID: "5042",
      KEEPER_RPC_URLS: "https://rpc.example/SECRET-RPC-TOKEN,https://b.example", KEEPER_MODULES_DIR: join(cfg, "modules"),
      KEEPER_OPERATIONS_FILE: join(cfg, "operations.json"), KEEPER_KEYSTORES: join(keys, "crank01"), KEEPER_PASSWORD_FILE: join(secrets, "keystore-password") };
    const harness = join(d, "harness.mjs");
    writeFileSync(harness, `import { runBootstrap } from ${JSON.stringify(pathToFileURL(join(root, "src/core/supervisor/bootstrap.ts")).href)};
import { createLogger } from ${JSON.stringify(pathToFileURL(join(root, "src/core/log/index.ts")).href)};
const stop = new AbortController();
process.on("SIGTERM", () => stop.abort());
await runBootstrap(process.env, { signal: stop.signal, log: createLogger({}), intervalMs: 100 });
process.stdout.write("bootstrap-exit\\n");
`);
    const child = spawn(process.execPath, [harness], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", b => { out += b; });
    child.stderr.on("data", b => { out += b; });
    const exited = new Promise<number | null>(resolve => child.once("exit", code => resolve(code)));
    const until = async (cond: () => boolean, ms = 10_000) => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) assert.fail(`timed out; output:\n${out}`); await new Promise(r => setTimeout(r, 50)); } };
    await until(() => out.includes("still missing"));
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(child.exitCode, null, "stays up");
    const first = out.split("\n").filter(Boolean).map(l => JSON.parse(l) as Record<string, unknown>);
    assert.ok(first.some(l => l.msg === "keeper bootstrap mode" && /no effect/.test(String(l.ignored))));
    const missing = (first.find(l => l.msg === "bootstrap: still missing")!.missing as { item: string; state: string }[]).map(i => `${i.item}:${i.state}`);
    assert.deepEqual(missing.sort(), ["KEEPER_MODULES_DIR:missing", "KEEPER_OPERATIONS_FILE:missing", "KEEPER_KEYSTORES:missing", "KEEPER_PASSWORD_FILE:missing"].sort());
    // Place the files as the operator would.
    mkdirSync(join(cfg, "modules"), { recursive: true }); mkdirSync(secrets); mkdirSync(keys);
    writeFileSync(join(cfg, "modules", "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    writeFileSync(join(secrets, "api-token"), "t".repeat(32));
    writeFileSync(join(secrets, "webhook.json"), JSON.stringify({ kind: "telegram", url: BOT, chatId: "-100123" }));
    writeFileSync(join(cfg, "send.json"), JSON.stringify({ send: false, modules: {} }));
    writeFileSync(join(keys, "crank01"), "KEYSTORE-SENTINEL-CONTENT");
    writeFileSync(join(secrets, "keystore-password"), "PASSWORD-SENTINEL-CONTENT");
    writeFileSync(join(cfg, "operations.json"), JSON.stringify({ apiTokenFile: join(secrets, "api-token"), port: 8787, wallets: [],
      webhookFile: join(secrets, "webhook.json"), sendControlFile: join(cfg, "send.json") }));
    await until(() => out.includes("every configured file is in place"));
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
    assert.match(out, /bootstrap-exit/);
    for (const secret of ["SENTINEL", "SECRET-RPC-TOKEN", "SECRET-bot-token"]) assert.ok(!out.includes(secret), `${secret} leaked:\n${out}`);
    assert.deepEqual(readdirSync(d).sort(), ["config", "harness.mjs", "keys", "secrets"], "bootstrap wrote nothing (no store)");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("bootstrap: the report flags files the keeper's own user cannot read, and a webhook the crank would refuse", { skip: process.getuid?.() === 0 ? "root reads everything" : false }, () => {
  const d = dir();
  try {
    const key = join(d, "crank01"), pass = join(d, "pass"), ops = join(d, "operations.json"), token = join(d, "token"), hook = join(d, "hook.json");
    writeFileSync(key, "{}"); writeFileSync(pass, "x"); writeFileSync(token, "t".repeat(10));
    writeFileSync(hook, JSON.stringify({ kind: "telegram", url: BOT }));
    writeFileSync(ops, JSON.stringify({ apiTokenFile: token, port: 8787, wallets: [], webhookFile: hook }));
    chmodSync(key, 0o000);
    const r = bootstrapReport({ KEEPER_CHAIN_ID: "5042", KEEPER_OPERATIONS_FILE: ops, KEEPER_KEYSTORES: key, KEEPER_PASSWORD_FILE: pass, PORT: "9999" });
    const by = Object.fromEntries(r.items.map(i => [i.item, i]));
    assert.equal(r.ready, false);
    assert.equal(by.KEEPER_KEYSTORES!.state, "unreadable");
    assert.match(by.KEEPER_KEYSTORES!.note!, /chown 1000:1000/);
    assert.equal(by.apiTokenFile!.state, "invalid");
    assert.equal(by.webhookFile!.state, "invalid");
    assert.match(by.webhookFile!.note!, /chatId/);
    assert.equal(by.PORT!.state, "invalid");
    assert.equal(by.KEEPER_RPC_URLS!.state, "unset");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("bootstrap: service.ts enters it after the UID drop and before any config or child, forces SEND off, and exits", () => {
  const entry = join(root, "src/processes/service.ts");
  const source = ts.createSourceFile(entry, readFileSync(entry, "utf8"), ts.ScriptTarget.Latest, true);
  const top = source.statements;
  const at = (pred: (s: ts.Statement) => boolean) => top.findIndex(pred);
  const branch = at(s => ts.isIfStatement(s) && s.expression.getText(source) === "bootstrapRequested(process.env)");
  const drop = at(s => ts.isIfStatement(s) && s.getText(source).includes("process.setuid!(1000)"));
  const ops = at(s => s.getText(source).includes("operationsConfig("));
  const supervise = at(s => s.getText(source).includes("superviseServices("));
  assert.ok(drop >= 0 && branch > drop && ops > branch && supervise > ops, `order drop ${drop} < bootstrap ${branch} < config ${ops} < supervise ${supervise}`);
  const body = (top[branch] as ts.IfStatement).thenStatement as ts.Block;
  const text = body.getText(source);
  assert.equal(body.statements[0]!.getText(source), 'process.env.KEEPER_SEND = "0";');
  assert.equal(body.statements.at(-1)!.getText(source), "process.exit(0);");
  assert.match(text, /await runBootstrap\(process\.env,/);
  assert.doesNotMatch(text, /superviseServices|childEnvironment|spawn|Store|openKeystore/);
});

// ---------------------------------------------------------------- --help

const SCRIPTS = ["lane-resume", "registry-quarantine", "handoff-check", "probe", "finality-probe", "reorg-alert-clear", "store-backup", "store-restore", "cutover-compare"];

test("--help: every operator script the checklist names prints usage, environment, examples and exit codes, exits 0, writes nothing", () => {
  for (const name of SCRIPTS) for (const flag of ["--help", "-h"]) {
    const d = dir();
    try {
      const r = spawnSync(process.execPath, [join(root, "scripts", `${name}.ts`), flag], { cwd: d, encoding: "utf8", timeout: 30_000,
        env: { PATH: process.env.PATH, KEEPER_DB_PATH: join(d, "keeper.sqlite"), KEEPER_RPC_URLS: "http://127.0.0.1:9", KEEPER_CHAIN_ID: "5042", NODE_NO_WARNINGS: "1" } });
      assert.equal(r.status, 0, `${name} ${flag}: ${r.stderr}`);
      assert.equal(r.stderr, "", name); // AF-86: NODE_NO_WARNINGS, so Node 24.11's SQLite ExperimentalWarning is not stderr
      for (const part of ["Usage:", "Environment", "Examples:", "Exit codes:", `scripts/${name}.ts`]) assert.ok(r.stdout.includes(part), `${name} help lacks ${part}`);
      assert.deepEqual(readdirSync(d), [], `${name} ${flag} wrote a file`);
    } finally { rmSync(d, { recursive: true, force: true }); }
  }
});

test("--help: every script copied into the images exists, and every one importing help.ts is copied with it", () => {
  for (const file of ["deploy/Dockerfile", "deploy/Dockerfile.railway"]) {
    const line = readFileSync(join(root, file), "utf8").split("\n").find(l => l.startsWith("COPY scripts/"))!;
    const copied = line.split(/\s+/).slice(1, -1);
    for (const path of copied) assert.ok(existsSync(join(root, path)), `${file}: ${path}`);
    assert.ok(copied.includes("scripts/help.ts"), file);
    for (const name of SCRIPTS) assert.ok(copied.includes(`scripts/${name}.ts`), `${file} lacks ${name}`);
  }
});

// ---------------------------------------------------------------- F-5

test("F-5: online backup while another process writes continuously; every backup is complete and passes integrity_check", async () => {
  const d = dir();
  try {
    const db = join(d, "keeper.sqlite");
    Store.open(db).close();
    const writer = join(d, "writer.mjs");
    writeFileSync(writer, `import { Store } from ${JSON.stringify(pathToFileURL(join(root, "src/core/store/index.ts")).href)};
const s = Store.open(process.argv[2]);
let n = 0; const end = Date.now() + Number(process.argv[3]);
while (Date.now() < end) { s.tx(db => { for (let i = 0; i < 20; i++) db.run("INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?)", "w:" + (n++), "x".repeat(200), n); }); }
s.close(); process.stdout.write(String(n));
`);
    const child = spawn(process.execPath, [writer, db, "3000"], { stdio: ["ignore", "pipe", "pipe"] });
    let written = "", errors = "";
    child.stdout.on("data", b => { written += b; });
    child.stderr.on("data", b => { errors += b; });
    const done = new Promise<number | null>(resolve => child.once("exit", resolve));
    const count = (path: string) => { const s = new DatabaseSync(path); try { return (s.prepare("SELECT count(*) n FROM keeper_runtime WHERE key LIKE 'w:%'").get() as { n: number }).n; } finally { s.close(); } };
    await new Promise(r => setTimeout(r, 300));
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const b = backupStore(db, join(d, "backups", `b${i}.sqlite`));
      assert.equal(b.integrity, "ok");
      assert.equal(b.migrations, 20);
      assert.equal(inspectStore(b.path).integrity, "ok");
      counts.push(count(b.path));
      assert.equal(counts[i]! % 20, 0, "a backup holds whole transactions only");
      await new Promise(r => setTimeout(r, 300));
    }
    assert.equal(await done, 0, errors);
    const total = Number(written);
    assert.ok(counts[0]! > 0 && counts[0]! <= counts[1]! && counts[1]! <= counts[2]! && counts[2]! < total, `counts ${counts} total ${total}`);
    assert.equal(count(db), total, "the writer lost nothing to the backups");
    assert.deepEqual(readdirSync(join(d, "backups")).sort(), ["b0.sqlite", "b1.sqlite", "b2.sqlite"], "no .partial left behind");
    assert.throws(() => backupStore(db, join(d, "backups", "b0.sqlite")), /already exists/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("F-5: restore refuses a live keeper and a foreign or damaged backup; then restores, moves the old store aside, and verifies", () => {
  const d = dir();
  try {
    const db = join(d, "keeper.sqlite");
    const now = 2_000_000_000_000;
    let s = Store.open(db);
    s.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES('marker','\"before\"',1)");
    s.close();
    const b = backupStore(db, join(d, "b.sqlite"), now);
    s = Store.open(db);
    s.db.run("UPDATE keeper_runtime SET value='\"after\"' WHERE key='marker'");
    s.heartbeat("keeper-crank", 1, now - 10_000);
    s.close();
    assert.throws(() => restoreStore(b.path, db, now), /keeper-crank heartbeated 10 s ago: stop the service first/);
    s = Store.open(db);
    s.db.run("UPDATE heartbeats SET at=?", now - 200_000);
    s.db.run("INSERT INTO wallet_leases(chain_id,wallet,owner,pid,host,acquired_at,heartbeat_at) VALUES(5042,'0xabc','o',1,'h',?,?)", now - 300_000, now - 5_000);
    s.close();
    assert.throws(() => restoreStore(b.path, db, now), /lease of 0xabc was renewed/);
    s = Store.open(db);
    s.db.run("UPDATE wallet_leases SET heartbeat_at=?", now - 200_000);
    s.close();
    // A backup from another build (changed migration) is refused before anything moves.
    const foreign = join(d, "foreign.sqlite");
    writeFileSync(foreign, readFileSync(b.path));
    const f = new DatabaseSync(foreign); f.exec("UPDATE schema_migrations SET sha256='00' WHERE version=19"); f.close();
    assert.throws(() => restoreStore(foreign, db, now), /not this build's/);
    // Damage one index page only: schema_migrations still reads, so only the full integrity_check catches it.
    const damaged = join(d, "damaged.sqlite");
    const probe = new DatabaseSync(b.path);
    const pageSize = (probe.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
    const { rootpage } = probe.prepare("SELECT rootpage FROM sqlite_master WHERE type='index' AND tbl_name='keeper_runtime' ORDER BY name LIMIT 1").get() as { rootpage: number };
    probe.close();
    const bytes = readFileSync(b.path); bytes.fill(0x00, (rootpage - 1) * pageSize, rootpage * pageSize); writeFileSync(damaged, bytes);
    assert.notEqual(inspectStore(damaged).integrity, "ok");
    const raw = new DatabaseSync(damaged);
    assert.equal((raw.prepare("SELECT count(*) n FROM schema_migrations").get() as { n: number }).n, 20, "the damage leaves schema_migrations readable");
    raw.close();
    assert.throws(() => restoreStore(damaged, db, now), /backup failed integrity_check/);
    assert.ok(!readdirSync(d).some(n => n.includes("pre-restore") || n.includes("restore-tmp")), "a refusal moved nothing");
    const r = restoreStore(b.path, db, now);
    assert.equal(r.integrity, "ok");
    assert.equal(inspectStore(db).migrations.length, 20);
    assert.ok(r.movedAside.length >= 1 && r.movedAside.every(p => existsSync(p)));
    assert.match(r.note, /KEEPER_SEND=0/);
    s = Store.open(db);
    assert.equal(s.db.get<{ value: string }>("SELECT value FROM keeper_runtime WHERE key='marker'")!.value, '"before"');
    assert.equal(s.db.get<{ quick_check: string }>("PRAGMA quick_check")!.quick_check, "ok");
    s.close();
    const old = new DatabaseSync(r.movedAside[0]!);
    assert.equal((old.prepare("SELECT value FROM keeper_runtime WHERE key='marker'").get() as { value: string }).value, '"after"', "the replaced store is kept intact");
    old.close();
  } finally { rmSync(d, { recursive: true, force: true }); }
});


// ---------------------------------------------------------------- review round 1 fixes

test("review R1-H1: a secret pasted into a path variable is withheld from the bootstrap report", () => {
  const hex = "ab".repeat(32), json = '{"crypto":{"ciphertext":"CIPHERTEXT-SENTINEL-0123456789abcdef0123456789abcdef","kdf":"scrypt"}}';
  const r = bootstrapReport({ KEEPER_CHAIN_ID: "5042", KEEPER_PASSWORD_FILE: "correct horse battery staple", KEEPER_KEYSTORES: `0x${hex}`,
    KEEPER_HOLDER_KEYSTORES: json, KEEPER_HOLDER_PASSWORD_FILE: "/state/secrets/../hunter2-SENTINEL", KEEPER_OPERATIONS_FILE: "relative/ops.json" });
  const text = JSON.stringify(r);
  for (const secret of ["correct horse", hex, "CIPHERTEXT-SENTINEL", "scrypt", "relative/ops.json"]) assert.ok(!text.includes(secret), `${secret} leaked: ${text}`);
  assert.equal(r.ready, false);
  assert.ok(r.items.some(i => i.item === "KEEPER_KEYSTORES" && /raw private key/.test(i.note ?? "")));
  assert.ok(r.items.filter(i => i.item === "KEEPER_HOLDER_KEYSTORES").every(i => i.state === "invalid" && i.path === undefined));
  // A plain absolute path is still reported, so the operator knows where to put the file.
  assert.deepEqual(bootstrapReport({ KEEPER_OPERATIONS_FILE: "/nonexistent/ops.json" }).items.find(i => i.item === "KEEPER_OPERATIONS_FILE"),
    { item: "KEEPER_OPERATIONS_FILE", path: "/nonexistent/ops.json", state: "missing" });
});

test("review R1-M1/M2/M3/L1: a failed backup leaves nothing; foreign stores, other chains and a destroyed target are handled", () => {
  const d = dir();
  try {
    // M1: VACUUM INTO fails part-way through (a damaged table page in the source, read after the copy has
    // started); no partial file stays on the volume.
    const src = join(d, "src.sqlite");
    const w = new DatabaseSync(src);
    w.exec("CREATE TABLE a(x TEXT); CREATE TABLE b(x TEXT)");
    for (let i = 0; i < 400; i++) { w.prepare("INSERT INTO a VALUES(?)").run("a".repeat(500)); w.prepare("INSERT INTO b VALUES(?)").run("b".repeat(500)); }
    const pageSize = (w.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
    const { rootpage } = w.prepare("SELECT rootpage FROM sqlite_master WHERE name='b'").get() as { rootpage: number };
    w.close();
    const raw = readFileSync(src); raw.fill(0x00, (rootpage - 1) * pageSize, rootpage * pageSize); writeFileSync(src, raw);
    mkdirSync(join(d, "out"));
    assert.throws(() => backupStore(src, join(d, "out", "b.sqlite")));
    assert.deepEqual(readdirSync(join(d, "out")), []);
    // M2: an intact SQLite file that is not a keeper store is refused.
    const foreign = join(d, "foreign.sqlite");
    const f = new DatabaseSync(foreign); f.exec("CREATE TABLE notes(x TEXT)"); f.close();
    assert.equal(inspectStore(foreign).keeperStore, false);
    const db = join(d, "keeper.sqlite");
    let s = Store.open(db);
    s.db.run("INSERT INTO wallet_leases(chain_id,wallet,owner,pid,host,acquired_at,heartbeat_at) VALUES(1,'0xabc','o',1,'h',1,1)");
    s.close();
    assert.throws(() => restoreStore(foreign, db), /not a keeper store/);
    // M2: a keeper store from another chain is refused when the chain id is given.
    const other = backupStore(db, join(d, "other.sqlite"));
    assert.deepEqual(inspectStore(other.path).chainIds, [1]);
    assert.throws(() => restoreStore(other.path, db, Date.now(), { chainId: 5042 }), /chain 1, not 5042/);
    s = Store.open(db); s.db.run("DELETE FROM wallet_leases"); s.close();
    const good = backupStore(db, join(d, "good.sqlite"));
    // M3: a destroyed current store: refused with a clear way out, restored with targetUnreadable.
    writeFileSync(db, Buffer.alloc(8192, 0x41));
    rmSync(`${db}-wal`, { force: true }); rmSync(`${db}-shm`, { force: true });
    assert.throws(() => restoreStore(good.path, db), /cannot be read.*--target-unreadable/);
    const cli = spawnSync(process.execPath, [join(root, "scripts/store-restore.ts"), "--from", good.path, "--target-unreadable"], { encoding: "utf8", env: { PATH: process.env.PATH, KEEPER_DB_PATH: db } });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /only in bootstrap mode/);
    const now = Date.now();
    const r = restoreStore(good.path, db, now, { targetUnreadable: true });
    assert.equal(r.integrity, "ok");
    // L1: a second restore within the same second never overwrites the first one's moved-aside store.
    assert.throws(() => restoreStore(good.path, db, now, { targetUnreadable: true }), /already exists/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("review R1-L5: versioned Discord paths and a trailing slash are accepted", () => {
  assert.equal(validateWebhook({ kind: "discord", url: "https://discord.com/api/v10/webhooks/1/tok-en_X" }).kind, "discord");
  assert.equal(validateWebhook({ kind: "telegram", url: "https://api.telegram.org/bot1:A/sendMessage/", chatId: "5" }).chatId, "5");
});

test("review R2-M-A/M-B/L-2: a backup with its own WAL restores whole; rollback from the aside copy works; a corrupt but openable target points to --target-unreadable", () => {
  const d = dir();
  try {
    // A store whose data sits in its -wal (a killed keeper's store, or its moved-aside copy).
    const walStore = join(d, "killed.sqlite");
    const harness = join(d, "kill.mjs");
    writeFileSync(harness, `import { Store } from ${JSON.stringify(pathToFileURL(join(root, "src/core/store/index.ts")).href)};
const s = Store.open(process.argv[2]);
s.db.exec("PRAGMA wal_autocheckpoint = 0");
for (let i = 0; i < 200; i++) s.db.run("INSERT INTO keeper_runtime(key,value,at) VALUES(?,?,?)", "k" + i, "\\"" + "v".repeat(300) + "\\"", i);
process.kill(process.pid, "SIGKILL");
`);
    spawnSync(process.execPath, [harness, walStore]);
    assert.ok(readFileSync(`${walStore}-wal`).length > 0, "the data is in the WAL");
    const target = join(d, "keeper.sqlite");
    Store.open(target).close();
    const r = restoreStore(walStore, target);
    let s = Store.open(target);
    assert.equal(s.db.get<{ n: number }>("SELECT count(*) n FROM keeper_runtime WHERE key LIKE 'k%'")!.n, 200, "the WAL's rows were restored");
    s.close();
    // Roll back from the moved-aside copy (a WAL-less store here), the documented safety net, and forward again.
    Store.open(target).close();
    const back = restoreStore(r.movedAside[0]!, target, Date.now() + 1000);
    assert.equal(back.integrity, "ok");
    // M-B: a store that opens but has a corrupt heartbeats page.
    s = Store.open(target); s.heartbeat("keeper-crank", 1, 1); s.close();
    const raw = new DatabaseSync(target);
    const pageSize = (raw.prepare("PRAGMA page_size").get() as { page_size: number }).page_size;
    const { rootpage } = raw.prepare("SELECT rootpage FROM sqlite_master WHERE name='heartbeats'").get() as { rootpage: number };
    raw.exec("PRAGMA wal_checkpoint(TRUNCATE)"); raw.close();
    const bytes = readFileSync(target); bytes.fill(0x00, (rootpage - 1) * pageSize, rootpage * pageSize); writeFileSync(target, bytes);
    const good = backupStore(walStore, join(d, "good.sqlite"));
    assert.throws(() => restoreStore(good.path, target, Date.now() + 2000), /cannot be read.*--target-unreadable/);
    assert.equal(restoreStore(good.path, target, Date.now() + 2000, { targetUnreadable: true }).integrity, "ok");
    // L-2: an address-named keystore path is a path; a 64-hex run is not.
    const addr = "ab".repeat(20);
    assert.equal(bootstrapReport({ KEEPER_KEYSTORES: `/state/keys/UTC--2026-10-07T00-00-00.000Z--${addr}`, KEEPER_PASSWORD_FILE: "/state/p" }).items.find(i => i.item === "KEEPER_KEYSTORES")!.state, "missing");
    assert.equal(bootstrapReport({ KEEPER_KEYSTORES: `/state/keys/${"ab".repeat(32)}`, KEEPER_PASSWORD_FILE: "/state/p" }).items.find(i => i.item === "KEEPER_KEYSTORES")!.state, "invalid");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
