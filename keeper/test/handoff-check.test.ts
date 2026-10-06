import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkHandoff } from "../scripts/handoff-check.ts";

test("offline handoff validates a SEND=0 host without reading keys or calling RPC", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-handoff-"));
  try {
    const operations = join(dir, "operations.json"), token = join(dir, "api-token");
    const control = join(dir, "send.json"), modules = join(dir, "modules");
    writeFileSync(token, "a".repeat(32));
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false, p9: false, ops: false}}));
    writeFileSync(operations, JSON.stringify({apiTokenFile: token, port: 8787, wallets: [], sendControlFile: control}));
    mkdirSync(modules);
    writeFileSync(join(modules, "p6p7.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    const env: NodeJS.ProcessEnv = {KEEPER_CHAIN_ID: "5042", KEEPER_DB_PATH: join(dir, "state.sqlite"),
      KEEPER_SEND: "0", KEEPER_RPC_URLS: "https://example.com", KEEPER_MODULES_DIR: modules,
      KEEPER_OPERATIONS_FILE: operations};
    assert.deepEqual(checkHandoff(env), {chainId: 5042, endpoints: 1, modules: ["p6p7"],
      wallets: {crank: 0, holder: 0, hub: 0}, send: false});
    writeFileSync(token, "short");
    assert.throws(() => checkHandoff(env), /API token file is too short/);
    writeFileSync(token, "a".repeat(32));
    assert.throws(() => checkHandoff({...env, KEEPER_SEND: "1"}), /KEEPER_SEND=0/);
    writeFileSync(control, JSON.stringify({send: true, modules: {p6p7: false}}));
    assert.throws(() => checkHandoff(env), /switches must be false/);
    writeFileSync(control, JSON.stringify({send: false, modules: {unknown: false}}));
    assert.throws(() => checkHandoff(env), /switches must be false/);
    writeFileSync(control, JSON.stringify({send: false, modules: {p6p7: false}}));
    writeFileSync(join(modules, "p9.yaml"), "mode: MONITOR\nsend: false\nparams: {}\n");
    assert.throws(() => checkHandoff(env), /p9MonitorFile/);
    assert.throws(() => checkHandoff({...env, KEEPER_HOLDER_KEYSTORES: join(dir, "holder-key")}),
      /KEEPER_HOLDER_PASSWORD_FILE/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
