import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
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
  maxTxAgeMs: 1000, maxPassAgeMs: 2000, identityPollMs: 10000, identityHeadLookbackBlocks: "10", readers: {[a(60)]: {mode: "v3"}}, priceFactories: [{factory: a(80), kind: "v3", tiers: [3000]}]};
/** A SEND=0 host on which every one of disclosure D-1's five conditions holds (AF-24). */
function d1Host(dir: string) {
  const operations = join(dir, "operations.json"), token = join(dir, "api-token"), hook = join(dir, "webhook.json");
  const control = join(dir, "send.json"), modules = join(dir, "modules"), monitor = join(dir, "p9-monitor.json");
  writeFileSync(token, "a".repeat(32));
  writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false, p9: false, ops: false}}));
  writeFileSync(hook, JSON.stringify({kind: "telegram", url: "https://api.telegram.org/bot1:SECRET/sendMessage", chatId: "-100123"}));
  writeFileSync(monitor, JSON.stringify(MONITOR));
  const ops = {apiTokenFile: token, port: 8787, wallets: [{address: a(0x300), role: "crank", gasFloorWei: "0"}], sendControlFile: control, webhookFile: hook, p9MonitorFile: monitor};
  writeFileSync(operations, JSON.stringify(ops));
  mkdirSync(modules);
  writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
  writeFileSync(join(modules, "p9.yaml"), P9_YAML);
  writeFileSync(join(modules, "p8.yaml"), P8_YAML);
  const env: NodeJS.ProcessEnv = {KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: join(dir, "state.sqlite"),
    KEEPER_SEND: "0", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", KEEPER_MODULES_DIR: modules,
    KEEPER_OPERATIONS_FILE: operations};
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
    writeFileSync(control, JSON.stringify({send: false, modules: {unknown: false}}));
    assert.throws(() => checkHandoff(env), /switches must be false/);
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false}}));
    assert.throws(() => checkHandoff({...env, KEEPER_HOLDER_KEYSTORES: join(dir, "holder-key")}),
      /KEEPER_HOLDER_PASSWORD_FILE/);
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
    assert.throws(() => handoffMode(argv), /usage: node scripts\/handoff-check\.ts \[--pre-deploy\]/);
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
    // Every other check still applies in --pre-deploy (here: the SEND=0 gate).
    assert.throws(() => checkHandoff({...env, KEEPER_SEND: "1"}, "pre-deploy"), /KEEPER_SEND=0/);
    // The command line: --pre-deploy prints the JSON line and exits 0; anything else is a usage error.
    const cli = (args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/handoff-check.ts", import.meta.url)), ...args], {env: {PATH: process.env.PATH, ...env}, encoding: "utf8"});
    const ok = cli(["--pre-deploy"]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).d1["p9-deployment"], deferred);
    const full = cli([]);
    assert.equal(full.status, 1);
    assert.match(full.stderr, /OperatorConfigError: disclosure D-1 conditions missing \(3 of 5\)/);
    assert.match(cli(["--bogus"]).stderr, /usage: node scripts\/handoff-check\.ts \[--pre-deploy\]/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
