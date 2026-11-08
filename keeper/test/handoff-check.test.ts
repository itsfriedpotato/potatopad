import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkHandoff, D1_CONDITIONS, D1_DEFERRED_UNTIL_DEPLOY, D1_PRE_DEPLOY, handoffMode } from "../scripts/handoff-check.ts";

const a = (n: number) => "0x" + n.toString(16).padStart(40, "0");
/** Synthetic addresses only (no deploy values): the P9 line, its monitor policy and a Portal 8 source. */
const P9_YAML = `mode: MONITOR\nsend: false\nparams:\n${["portal", "executor", "router", "creatorRegistry", "desk", "lineControl", "quoteRegistry"]
  .map((k, i) => `  ${k}: "${a(0x100 + i)}"\n`).join("")}  deploymentBlock: "10"\n  floorRaw:\n    "${a(5)}": "1"\n`;
const P8_YAML = `mode: OFF\nsend: false\nparams:\n  portal: "${a(0x200)}"\n  fromBlock: 1\n`;
const MONITOR = {identityClaims: a(20), deploymentBlock: "10", identityLargeRaw: {[a(5)]: "100"}, routerPendingRaw: {[a(5)]: "50"},
  maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: "10", readers: {[a(60)]: {mode: "v3"}}, priceFactories: [{factory: a(80), kind: "v3", tiers: [3000]}],
  // Run B14 item 1: --post-deploy requires the TWAP guard band once Portal 9 is on (a deploy-day measurement, AF-29).
  twapGuard: {band: {warnBps: 200, criticalBps: 500}}};
/** Run B14 item 2: handoff-check validates holderFile through holderPolicy, so the fixtures write a valid one (census only). */
const HOLDERS = JSON.stringify({p6p7FromBlock: {}, p9: false, p8: "census", intervalMs: 1000, scanSpan: 1000});
/** A SEND=0 host on which every one of disclosure D-1's five conditions holds (AF-24). */
function d1Host(dir: string, write = true) {
  const operations = join(dir, "operations.json"), token = join(dir, "api-token"), hook = join(dir, "webhook.json");
  const control = join(dir, "send.json"), modules = join(dir, "modules"), monitor = join(dir, "p9-monitor.json");
  const ops = {apiTokenFile: token, port: 8787, wallets: [{address: a(0x300), role: "crank", gasFloorWei: "0"}], sendControlFile: control, webhookFile: hook, p9MonitorFile: monitor};
  const env: NodeJS.ProcessEnv = {KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: join(dir, "state.sqlite"),
    KEEPER_SEND: "0", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_MODULES_DIR: modules,
    KEEPER_OPERATIONS_FILE: operations};
  if (!write) return {env, operations, ops, token, control, modules, monitor, hook};
  writeFileSync(token, "a".repeat(32));
  writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false, p9: false, ops: false}}));
  writeFileSync(hook, JSON.stringify({kind: "telegram", url: "https://api.telegram.org/bot1:SECRET/sendMessage", chatId: "-100123"}));
  writeFileSync(monitor, JSON.stringify(MONITOR));
  writeFileSync(operations, JSON.stringify(ops));
  mkdirSync(modules);
  writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
  writeFileSync(join(modules, "p9.yaml"), P9_YAML);
  writeFileSync(join(modules, "p8.yaml"), P8_YAML);
  return {env, operations, ops, token, control, modules, monitor, hook};
}

test("offline handoff validates a SEND=0 host without reading keys or calling RPC", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-"));
  try {
    const {env, token, control, modules} = d1Host(dir);
    assert.deepEqual(checkHandoff(env), {chainId: 5042, endpoints: 1, modules: ["p6p7", "p9"],
      wallets: {crank: 1, holder: 0, hub: 0}, send: false});
    writeFileSync(token, "short");
    assert.throws(() => checkHandoff(env), /API token file is too short/);
    writeFileSync(token, "a".repeat(32));
    assert.throws(() => checkHandoff({...env, KEEPER_SEND: "1"}), /KEEPER_SEND=0/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: false}}));
    assert.throws(() => checkHandoff(env), /switches must be false/);
    // Run B9 item 1: an unknown switch is a malformed send.json (SendControlFileError), not a switch left on.
    writeFileSync(control, JSON.stringify({send: false, modules: {unknown: false}}));
    assert.throws(() => checkHandoff(env), /SendControlFileError: invalid send control file: .*modules may name only p6p7, p8, p9, ops, holders/);
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false}}));
    // Run B8 item 1: the holder environment is checked only when operations.json sets holderFile (as the service).
    writeFileSync(join(dir, "holders.json"), HOLDERS);
    writeFileSync(env.KEEPER_OPERATIONS_FILE!, JSON.stringify({...d1Host(dir, false).ops, holderFile: join(dir, "holders.json")}));
    assert.throws(() => checkHandoff({...env, KEEPER_HOLDER_KEYSTORES: join(dir, "holder-key")}),
      /HolderEnvironmentError: Holder keystores require KEEPER_HOLDER_PASSWORD_FILE/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("AF-24: handoff-check fails naming each of disclosure D-1's five operating conditions that is missing", () => {
  assert.deepEqual([...D1_CONDITIONS], ["webhook", "p9-module-on", "p9-deployment", "p9-monitor", "p8-source"]);
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-d1-"));
  try {
    const {env, operations, ops, modules, monitor, hook} = d1Host(dir);
    checkHandoff(env);
    const fails = (condition: string) => {
      let message = "";
      assert.throws(() => checkHandoff(env), (e: Error) => { message = e.message; return e.name === "OperatorConfigError"; });
      assert.match(message, /^disclosure D-1 conditions missing \(1 of 5\)/);
      assert.match(message, new RegExp(`${condition}: `));
      assert.ok(!message.includes(dir) && !message.includes("SECRET"), "names no path or secret");
    };
    // 1. webhook: absent, then invalid.
    writeFileSync(operations, JSON.stringify({...ops, webhookFile: undefined}));
    fails("webhook");
    writeFileSync(operations, JSON.stringify(ops));
    writeFileSync(hook, JSON.stringify({kind: "telegram", url: "https://api.telegram.org/bot1:SECRET/sendMessage"}));
    assert.throws(() => checkHandoff(env), /telegram requires chatId/);
    writeFileSync(hook, JSON.stringify({kind: "telegram", url: "https://api.telegram.org/bot1:SECRET/sendMessage", chatId: "-100123"}));
    // 2. the P9 module on (OFF and absent both fail; its deployment then cannot be read either).
    writeFileSync(join(modules, "p9.yaml"), "mode: OFF\nsend: false\nparams: {}\n");
    assert.throws(() => checkHandoff(env), /p9-module-on: .*p9-deployment: /);
    rmSync(join(modules, "p9.yaml"));
    assert.throws(() => checkHandoff(env), /\(2 of 5\): p9-module-on: .*p9-deployment: no p9\.yaml/);
    // 3. the P9 deployment: a zero address is not a deployment.
    writeFileSync(join(modules, "p9.yaml"), P9_YAML.replace(a(0x100), "0x" + "0".repeat(40)));
    fails("p9-deployment");
    writeFileSync(join(modules, "p9.yaml"), P9_YAML);
    // 4. the P9 monitor policy: absent, then invalid (the existing p9MonitorFile rule refuses absence first).
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined}));
    assert.throws(() => checkHandoff(env), /Portal 9 requires p9MonitorFile/);
    writeFileSync(operations, JSON.stringify(ops));
    writeFileSync(monitor, JSON.stringify({...MONITOR, unknown: true}));
    fails("p9-monitor");
    writeFileSync(monitor, "{");
    fails("p9-monitor");
    writeFileSync(monitor, JSON.stringify(MONITOR));
    // 5. the Portal 8 source: absent, then without params.portal.
    rmSync(join(modules, "p8.yaml"));
    fails("p8-source");
    writeFileSync(join(modules, "p8.yaml"), "mode: OFF\nsend: false\nparams:\n  fromBlock: 1\n");
    fails("p8-source");
    writeFileSync(join(modules, "p8.yaml"), P8_YAML);
    checkHandoff(env);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("AF-24b: --pre-deploy checks webhook and p8-source, names the P9 conditions deferred until deploy; the full mode is unchanged", () => {
  assert.deepEqual([...D1_PRE_DEPLOY], ["webhook", "p8-source"]);
  assert.deepEqual([...D1_DEFERRED_UNTIL_DEPLOY], ["p9-module-on", "p9-deployment", "p9-monitor"]);
  assert.equal(handoffMode([]), "full");
  assert.equal(handoffMode(["--pre-deploy"]), "pre-deploy");
  for (const argv of [["--predeploy"], ["--pre-deploy", "--pre-deploy"], ["https://rpc.mainnet.arc.io"]])
    assert.throws(() => handoffMode(argv), /usage: node scripts\/handoff-check\.ts \[--pre-deploy \| --post-deploy\]/);
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-pre-"));
  try {
    // A host as it stands before Portal 9 deploys (HANDOFF step 1): no p9.yaml, no p9MonitorFile.
    const {env, operations, ops, modules} = d1Host(dir);
    rmSync(join(modules, "p9.yaml"));
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined}));
    const deferred = "deferred until deploy";
    assert.deepEqual(checkHandoff(env, "pre-deploy"), {chainId: 5042, endpoints: 1, modules: ["p6p7"], wallets: {crank: 1, holder: 0, hub: 0},
      send: false, mode: "pre-deploy", d1: {webhook: "ok", "p9-module-on": deferred, "p9-deployment": deferred, "p9-monitor": deferred, "p8-source": "ok"}});
    // The full mode still requires all five: here it fails on the three P9 conditions.
    assert.throws(() => checkHandoff(env), /disclosure D-1 conditions missing \(3 of 5\): p9-module-on: .*p9-deployment: .*p9-monitor: /);
    // --pre-deploy still fails on its own two conditions, naming the deferred ones.
    const fails = (condition: string) => assert.throws(() => checkHandoff(env, "pre-deploy"), (e: Error) => e.name === "OperatorConfigError"
      && new RegExp(`^disclosure D-1 conditions missing \\(1 of 2, pre-deploy; deferred until deploy: p9-module-on, p9-deployment, p9-monitor\\): ${condition}: `).test(e.message));
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined, webhookFile: undefined}));
    fails("webhook");
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined}));
    rmSync(join(modules, "p8.yaml"));
    fails("p8-source");
    writeFileSync(join(modules, "p8.yaml"), P8_YAML);
    // AF-86 (run B4): --pre-deploy no longer applies the SEND=0 gate (the sending-host test below); the full mode does.
    assert.throws(() => checkHandoff({...env, KEEPER_SEND: "1"}), /KEEPER_SEND=0/);
    // The command line: --pre-deploy prints the JSON line and exits 0; anything else is a usage error.
    const cli = (args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url)), ...args], {env: {PATH: process.env.PATH, ...env}, encoding: "utf8"});
    const ok = cli(["--pre-deploy"]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).d1["p9-deployment"], deferred);
    const full = cli([]);
    assert.equal(full.status, 1);
    assert.match(full.stderr, /OperatorConfigError: disclosure D-1 conditions missing \(3 of 5\)/);
    assert.match(cli(["--bogus"]).stderr, /usage: node scripts\/handoff-check\.ts \[--pre-deploy \| --post-deploy\]/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("AF-24c: --pre-deploy refuses once p9.yaml is MONITOR or CRANK, naming --post-deploy", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-pre-on-"));
  try {
    const {env, modules} = d1Host(dir);
    // d1Host has p9.yaml MONITOR: every condition holds, but --pre-deploy must not stand in for the post-deploy gate.
    const refused = (p9Mode: string) => assert.throws(() => checkHandoff(env, "pre-deploy"), (e: Error) => e.name === "OperatorConfigError"
      && e.message === `--pre-deploy refused: p9.yaml mode is ${p9Mode}, so the P9 module is on and disclosure D-1's deferred conditions (p9-module-on, p9-deployment, p9-monitor) must be checked; run handoff-check --post-deploy (AF-24c)`);
    refused("MONITOR");
    writeFileSync(join(modules, "p9.yaml"), P9_YAML.replace("mode: MONITOR", "mode: CRANK"));
    refused("CRANK");
    // OFF (and absent, AF-24b's test) still passes --pre-deploy.
    writeFileSync(join(modules, "p9.yaml"), "mode: OFF\nsend: false\nparams: {}\n");
    assert.equal(checkHandoff(env, "pre-deploy").mode, "pre-deploy");
    // The command line: exit 1 with the message.
    writeFileSync(join(modules, "p9.yaml"), P9_YAML);
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url)), "--pre-deploy"], {env: {PATH: process.env.PATH, ...env, NODE_NO_WARNINGS: "1"}, encoding: "utf8"});
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^handoff check failed: OperatorConfigError: --pre-deploy refused: p9\.yaml mode is MONITOR, .*run handoff-check --post-deploy \(AF-24c\); inspect host config locally\n$/);
    assert.equal(r.stdout, "");
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("AF-24c: --post-deploy runs every full-mode check on a sending host and skips only the sending-off refusals", () => {
  assert.equal(handoffMode(["--post-deploy"]), "post-deploy");
  for (const argv of [["--post-deploy", "--pre-deploy"], ["--postdeploy"]])
    assert.throws(() => handoffMode(argv), /usage: node scripts\/handoff-check\.ts \[--pre-deploy \| --post-deploy\]/);
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-post-"));
  try {
    const {env, operations, ops, control, modules, monitor} = d1Host(dir);
    const ok = {webhook: "ok", "p9-module-on": "ok", "p9-deployment": "ok", "p9-monitor": "ok", "p8-source": "ok"};
    assert.deepEqual(checkHandoff(env, "post-deploy"), {chainId: 5042, endpoints: 1, modules: ["p6p7", "p9"],
      wallets: {crank: 1, holder: 0, hub: 0}, send: false, mode: "post-deploy", d1: ok});
    // A host already sending (P6/P7 after the 72 h run, P8 failover on at cutover, AF-25). Synthetic key files: the
    // check stats them and opens none.
    const key = join(dir, "crank.json"), pass = join(dir, "password"), holderKey = join(dir, "holder.json"), holderPass = join(dir, "holder-password");
    for (const f of [key, holderKey]) writeFileSync(f, "{}");
    for (const f of [pass, holderPass]) writeFileSync(f, "synthetic-password");
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p8: true, p9: false, ops: false}}));
    writeFileSync(join(modules, "p6p7.yaml"), "mode: CRANK\nsend: true\nparams: {}\n");
    writeFileSync(join(modules, "p8.yaml"), P8_YAML.replace("mode: OFF\nsend: false", "mode: CRANK\nsend: true"));
    const sending = {...env, KEEPER_SEND: "1", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io", KEEPER_KEYSTORES: key,
      KEEPER_PASSWORD_FILE: pass, KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "1000000000000",
      // Synthetic holder keystores: unused here (no holderFile, so no holder runs; run B8 item 1), checked if present.
      KEEPER_HOLDER_KEYSTORES: holderKey, KEEPER_HOLDER_PASSWORD_FILE: holderPass};
    let line: ReturnType<typeof checkHandoff> | undefined;
    try { line = checkHandoff(sending, "post-deploy"); }
    catch (e) { assert.fail(`--post-deploy refused a sending host: ${(e as Error).message}`); }
    assert.deepEqual(line, {chainId: 5042, endpoints: 1, modules: ["p6p7", "p8", "p9"], wallets: {crank: 1, holder: 0, hub: 0},
      send: true, mode: "post-deploy", d1: ok});
    // The full mode still refuses the same host (the sending-off gate).
    assert.throws(() => checkHandoff(sending), /KEEPER_SEND=0/);
    // Run B13 item 4: KEEPER_MAX_GAS above Arc's per-transaction cap is refused by name, in every mode.
    assert.throws(() => checkHandoff({...sending, KEEPER_MAX_GAS: "16777217"}, "post-deploy"), (e: Error) => e.name === "KeeperConfigError"
      && /KEEPER_MAX_GAS must be at most 16777216 \(Arc's per-transaction gas cap\), got 16777217/.test(e.message));
    assert.equal(checkHandoff({...sending, KEEPER_MAX_GAS: "16777216"}, "post-deploy").send, true);
    // Every other check stands: all five D-1 conditions ...
    writeFileSync(monitor, JSON.stringify({...MONITOR, unknown: true}));
    assert.throws(() => checkHandoff(sending, "post-deploy"), (e: Error) => e.name === "OperatorConfigError"
      && /^disclosure D-1 conditions missing \(1 of 5\): p9-monitor: /.test(e.message));
    writeFileSync(monitor, JSON.stringify(MONITOR));
    writeFileSync(operations, JSON.stringify({...ops, webhookFile: undefined}));
    assert.throws(() => checkHandoff(sending, "post-deploy"), /\(1 of 5\): webhook: /);
    writeFileSync(operations, JSON.stringify(ops));
    writeFileSync(join(modules, "p9.yaml"), "mode: OFF\nsend: false\nparams: {}\n");
    assert.throws(() => checkHandoff(sending, "post-deploy"), /p9-module-on: /);
    writeFileSync(join(modules, "p9.yaml"), P9_YAML);
    // ... the RPC host allowlist (AF-26b), the key files existing, and a well-formed send.json.
    assert.throws(() => checkHandoff({...sending, KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io,https://paid-node.example.com/KEY",
      KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io"}, "post-deploy"), /RPC endpoints refused \(AF-26b\)/);
    assert.throws(() => checkHandoff({...sending, KEEPER_KEYSTORES: join(dir, "missing.json")}, "post-deploy"), /ENOENT/);
    writeFileSync(control, JSON.stringify({send: "yes", modules: {p6p7: true}}));
    assert.throws(() => checkHandoff(sending, "post-deploy"), /every switch must be true or false/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, bogus: true}}));
    assert.throws(() => checkHandoff(sending, "post-deploy"), /every switch must be true or false/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p8: true}}));
    // The command line.
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url)), "--post-deploy"], {env: {PATH: process.env.PATH, ...sending}, encoding: "utf8"});
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), line);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("AF-86 (B3 #1): --pre-deploy accepts a sending host between step 3.5 and Portal 9's deploy, and still refuses p9.yaml on", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-pre-send-"));
  try {
    const {env, operations, ops, control, modules} = d1Host(dir);
    rmSync(join(modules, "p9.yaml"));
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined}));
    // Sending on (P6/P7 after the 72 h run, the P8 failover, AF-25). Synthetic key files: the check stats them and opens none.
    const key = join(dir, "crank.json"), pass = join(dir, "password"), holderKey = join(dir, "holder.json"), holderPass = join(dir, "holder-password");
    for (const f of [key, holderKey]) writeFileSync(f, "{}");
    for (const f of [pass, holderPass]) writeFileSync(f, "synthetic-password");
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p8: true, ops: false}}));
    writeFileSync(join(modules, "p6p7.yaml"), "mode: CRANK\nsend: true\nparams: {}\n");
    writeFileSync(join(modules, "p8.yaml"), P8_YAML.replace("mode: OFF\nsend: false", "mode: CRANK\nsend: true"));
    const sending = {...env, KEEPER_SEND: "1", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io", KEEPER_KEYSTORES: key,
      KEEPER_PASSWORD_FILE: pass, KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "1000000000000",
      KEEPER_HOLDER_KEYSTORES: holderKey, KEEPER_HOLDER_PASSWORD_FILE: holderPass};
    const deferred = "deferred until deploy";
    assert.deepEqual(checkHandoff(sending, "pre-deploy"), {chainId: 5042, endpoints: 1, modules: ["p6p7", "p8"], wallets: {crank: 1, holder: 0, hub: 0},
      send: true, mode: "pre-deploy", d1: {webhook: "ok", "p9-module-on": deferred, "p9-deployment": deferred, "p9-monitor": deferred, "p8-source": "ok"}});
    // The full mode still refuses it; send.json must still be well formed.
    assert.throws(() => checkHandoff(sending), /KEEPER_SEND=0/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: "yes"}}));
    assert.throws(() => checkHandoff(sending, "pre-deploy"), /invalid send control file: every switch must be true or false/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p8: true, ops: false}}));
    // Its own conditions still stand, and the P9 module on is still refused (AF-24c).
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined, webhookFile: undefined}));
    assert.throws(() => checkHandoff(sending, "pre-deploy"), /\(1 of 2, pre-deploy; .*\): webhook: /);
    writeFileSync(operations, JSON.stringify(ops));
    writeFileSync(join(modules, "p9.yaml"), P9_YAML);
    assert.throws(() => checkHandoff(sending, "pre-deploy"), /--pre-deploy refused: p9\.yaml mode is MONITOR, .*--post-deploy \(AF-24c\)/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("Run B8 item 1: the holder environment is checked only when holderFile is set, as the service starts the holder", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-holder-"));
  try {
    const {env, operations, ops, control, modules} = d1Host(dir);
    const key = join(dir, "crank.json"), pass = join(dir, "password"), holders = join(dir, "holders.json");
    writeFileSync(key, "{}"); writeFileSync(pass, "synthetic-password"); writeFileSync(holders, HOLDERS);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p9: false, ops: false}}));
    writeFileSync(join(modules, "p6p7.yaml"), "mode: CRANK\nsend: true\nparams: {}\n");
    // A sending host with no holder keystores at all.
    const sending = {...env, KEEPER_SEND: "1", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io", KEEPER_KEYSTORES: key,
      KEEPER_PASSWORD_FILE: pass, KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "1000000000000"};
    // No holderFile: the service starts no holder, so the check passes (it threw a bare "Error" before run B8).
    assert.equal(checkHandoff(sending, "post-deploy").send, true);
    // holderFile set: the holder runs and refuses KEEPER_SEND=1 without its own keystores; handoff-check refuses by name.
    writeFileSync(operations, JSON.stringify({...ops, holderFile: holders}));
    let error: Error | undefined;
    try { checkHandoff(sending, "post-deploy"); } catch (e) { error = e as Error; }
    assert.equal(error?.name, "OperatorConfigError");
    assert.match(error!.message, /holderFile is set, so the service starts the holder, which refuses: HolderEnvironmentError: Sending holder service requires KEEPER_HOLDER_KEYSTORES/);
    assert.ok(!error!.message.includes(dir), "names no path");
    // The command line shows the name and the reason, never a bare "Error".
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url)), "--post-deploy"], {env: {PATH: process.env.PATH, NODE_NO_WARNINGS: "1", ...sending}, encoding: "utf8"});
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^handoff check failed: OperatorConfigError: holderFile is set, .*HolderEnvironmentError: Sending holder service requires KEEPER_HOLDER_KEYSTORES; inspect host config locally\n$/);
    // With the holder's keystores and password the same host passes.
    const holderKey = join(dir, "holder.json"), holderPass = join(dir, "holder-password");
    writeFileSync(holderKey, "{}"); writeFileSync(holderPass, "synthetic-password");
    assert.equal(checkHandoff({...sending, KEEPER_HOLDER_KEYSTORES: holderKey, KEEPER_HOLDER_PASSWORD_FILE: holderPass}, "post-deploy").send, true);
    // SEND=0 with a holderFile and no holder keystores: a dry holder, accepted (the service runs it the same way).
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false, p9: false, ops: false}}));
    writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    assert.equal(checkHandoff(env).send, false);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("Run B9 item 1 (AF-160): every refusal prints its name and reason, never a URL, key or path", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-named-"));
  try {
    const {env, operations, ops, token, control, modules} = d1Host(dir);
    const script = fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url));
    const cli = (e: NodeJS.ProcessEnv, args: string[] = []) =>
      spawnSync(process.execPath, [script, ...args], {env: {PATH: process.env.PATH, NODE_NO_WARNINGS: "1", ...e}, encoding: "utf8"});
    const seen = new Set<string>();
    const refused = (name: string, reason: RegExp, e: NodeJS.ProcessEnv = env, args: string[] = []) => {
      const r = cli(e, args);
      assert.equal(r.status, 1, `${name}: ${r.stdout}`);
      assert.equal(r.stdout, "");
      const m = /^handoff check failed: (\w+): (.+); inspect host config locally\n$/.exec(r.stderr);
      assert.ok(m, `named refusal line: ${r.stderr}`);
      assert.equal(m[1], name, r.stderr);
      assert.match(m[2]!, reason);
      for (const leak of [dir, tmpdir(), "://", "SECRET", "PATHKEY", "a".repeat(32)]) assert.ok(!r.stderr.includes(leak), `${name} prints ${leak}: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /(^|\s)\/\w/, `${name} prints a path: ${r.stderr}`);
      seen.add(name);
    };
    const reset = () => {
      writeFileSync(operations, JSON.stringify(ops)); writeFileSync(token, "a".repeat(32));
      writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false, p9: false, ops: false}}));
      writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    };
    assert.equal(cli(env).status, 0);

    refused("UsageError", /^usage: node scripts\/handoff-check\.ts/, env, ["--bogus"]);
    refused("WrongChainError", /^handoff requires Arc chain 5042: KEEPER_CHAIN_ID is 31337, set KEEPER_CHAIN_ID=5042$/,
      {...env, KEEPER_CHAIN_ID: "31337", KEEPER_RETENTION_DAYS: "7"});
    // The sending-off gate: KEEPER_SEND=1, a module's send: true, a send.json switch that is true.
    refused("SendNotOffError", /^first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 \(.*--post-deploy\)$/, {...env, KEEPER_SEND: "1"});
    writeFileSync(join(modules, "p6p7.yaml"), "mode: CRANK\nsend: true\nparams: {}\n");
    refused("SendNotOffError", /^p6p7 must have send: false for the first host run: p6p7\.yaml has send: true/);
    reset();
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: true, p9: false}}));
    refused("SendNotOffError", /^all send control switches must be false for the first host run: true in send\.json: send, modules\.p6p7 /);
    reset();
    // Settings the hand-off needs.
    refused("MissingSettingError", /^KEEPER_OPERATIONS_FILE is required: set it to the path of operations\.json$/, {...env, KEEPER_OPERATIONS_FILE: undefined});
    writeFileSync(operations, JSON.stringify({...ops, sendControlFile: undefined}));
    refused("MissingSettingError", /^sendControlFile is required for host handoff: operations\.json has none$/);
    writeFileSync(operations, JSON.stringify({...ops, p9MonitorFile: undefined}));
    refused("MissingSettingError", /^Portal 9 requires p9MonitorFile: p9\.yaml mode is MONITOR and operations\.json has no p9MonitorFile$/);
    reset();
    // Files: missing, not regular, by setting and code.
    refused("HostFileError", /^KEEPER_OPERATIONS_FILE names a file that cannot be read \(ENOENT\)$/, {...env, KEEPER_OPERATIONS_FILE: join(dir, "missing.json")});
    writeFileSync(operations, JSON.stringify({...ops, apiTokenFile: join(dir, "missing-token")}));
    refused("HostFileError", /^operations\.json apiTokenFile names a file that cannot be read \(ENOENT\)$/);
    writeFileSync(operations, JSON.stringify({...ops, apiTokenFile: modules}));
    refused("HostFileError", /^operations\.json apiTokenFile is not a regular file$/);
    writeFileSync(operations, JSON.stringify({...ops, holderFile: join(dir, "missing-holders.json")}));
    refused("HostFileError", /^operations\.json holderFile names a file that cannot be read \(ENOENT\)$/);
    reset();
    const key = join(dir, "crank.json"), pass = join(dir, "password");
    writeFileSync(key, "{}"); writeFileSync(pass, "synthetic-password");
    const sending = {...env, KEEPER_SEND: "1", KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io", KEEPER_KEYSTORES: `${key},${join(dir, "missing-key.json")}`,
      KEEPER_PASSWORD_FILE: pass, KEEPER_MAX_GAS: "3000000", KEEPER_MAX_GAS_PRICE_WEI: "1000000000000"};
    refused("HostFileError", /^KEEPER_KEYSTORES\[1\] names a file that cannot be read \(ENOENT\)$/, sending, ["--post-deploy"]);
    // operations.json itself.
    writeFileSync(operations, "{\"apiTokenFile\": SECRET");
    refused("OperationsFileError", /^KEEPER_OPERATIONS_FILE is not valid JSON$/);
    writeFileSync(operations, JSON.stringify({...ops, bogus: true}));
    refused("OperationsFileError", /^operations\.json: unknown operations field$/);
    writeFileSync(operations, JSON.stringify({...ops, wallets: [{address: "0x" + "0".repeat(40), role: "crank", gasFloorWei: "0"}]}));
    refused("OperationsFileError", /^operations\.json: invalid gas wallet: the zero address is not an inventory wallet$/);
    reset();
    // The API token, never read: its size only.
    writeFileSync(token, "SECRET-short");
    refused("ApiTokenTooShortError", /^API token file is too short: operations\.json apiTokenFile holds fewer than 24 bytes/);
    reset();
    // send.json.
    writeFileSync(control, "{\"send\": fals");
    refused("SendControlFileError", /^operations\.json sendControlFile is not valid JSON$/);
    writeFileSync(control, "[]");
    refused("SendControlFileError", /^invalid send control file: it must be an object with only "send" and "modules"$/);
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: "no"}}));
    refused("SendControlFileError", /^invalid send control file: every switch must be true or false, and modules may name only p6p7, p8, p9, ops, holders, addon$/);
    refused("SendControlFileError", /every switch must be true or false/, env, ["--post-deploy"]);
    reset();
    // The ledger policy (read only by the crank's module checks).
    const ledger = join(dir, "ledger.json");
    writeFileSync(operations, JSON.stringify({...ops, ledgerFile: ledger}));
    writeFileSync(ledger, "{\"output\": \"SECRET");
    refused("LedgerPolicyError", /^operations\.json ledgerFile is not valid JSON$/);
    writeFileSync(ledger, JSON.stringify({output: join(dir, "SECRET.js")}));
    refused("LedgerPolicyError", /^operations\.json ledgerFile: invalid ledger policy$/);
    reset();
    // loadConfig's problems, with every URL and path reduced.
    refused("KeeperConfigError", /^invalid config \(2\): KEEPER_RPC_URLS: <url> must be https \(http only for localhost\); KEEPER_RPC_URLS needs at least one endpoint$/,
      {...env, KEEPER_RPC_URLS: "http://paid-node.example.com/PATHKEY"});
    refused("KeeperConfigError", /^invalid config \(1\): KEEPER_MODULES_DIR <path> does not exist$/, {...env, KEEPER_MODULES_DIR: join(dir, "nope")});
    assert.deepEqual([...seen].sort(), ["ApiTokenTooShortError", "HostFileError", "KeeperConfigError", "LedgerPolicyError", "MissingSettingError",
      "OperationsFileError", "SendControlFileError", "SendNotOffError", "UsageError", "WrongChainError"]);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test("Run B9 item 1 (AF-160): the CI image job expects the SEND=1 run's named refusal, and the check prints it", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-ci-"));
  try {
    const ci = readFileSync(fileURLToPath(new URL("../../.github/workflows/keeper.yml", import.meta.url)), "utf8");
    const pattern = /case "\$refused" in \*"(handoff check failed: [^"]+)"\*\) ;; \*\) echo "SEND=1 failed for another reason"/.exec(ci)?.[1];
    assert.equal(pattern, "handoff check failed: SendNotOffError: first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 ");
    const {env} = d1Host(dir);
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url))],
      {env: {PATH: process.env.PATH, ...env, KEEPER_SEND: "1"}, encoding: "utf8"});
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(pattern!), r.stderr);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
