import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, maySend, ConfigError, ARC_MAINNET_CHAIN_ID } from "../src/core/config/index.ts";

const base = { KEEPER_DB_PATH: "/tmp/k.sqlite", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io,https://5042.rpc.thirdweb.com" };

function problems(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
}

function withModules(files: Record<string, string>, fn: (dir: string) => void) {
  const d = mkdtempSync(join(tmpdir(), "gk-cfg-"));
  for (const [n, t] of Object.entries(files)) writeFileSync(join(d, n), t);
  try {
    fn(d);
  } finally {
    rmSync(d, { recursive: true });
  }
}

describe("config: env", () => {
  test("defaults: chain 5042, SEND off, info level", () => {
    const c = loadConfig(base);
    assert.equal(c.chainId, ARC_MAINNET_CHAIN_ID);
    assert.equal(c.chainId, 5042);
    assert.equal(c.send, false);
    assert.equal(c.logLevel, "info");
    assert.deepEqual(c.rpc.endpoints.map((e) => [e.priority, e.canSend]), [[0, false], [1, false]]);
  });

  test("every problem is reported at once, and nothing is defaulted around a typo", () => {
    const p = problems({ KEEPER_RPC_URLS: "ftp://x, http://evil.example", KEEPER_SEND: "yes", KEEPER_CHAIN_ID: "50x2", KEEPER_SNED: "1" });
    assert.ok(p.some((x) => x.includes("KEEPER_DB_PATH is required")));
    assert.ok(p.some((x) => x.includes("KEEPER_SEND must be 0 or 1")));
    assert.ok(p.some((x) => x.includes("KEEPER_CHAIN_ID")));
    assert.ok(p.some((x) => x.includes("unknown env KEEPER_SNED")));
    assert.ok(p.some((x) => x.includes("must be https")));
    assert.ok(p.length >= 6);
  });

  test("no endpoints is an error", () => {
    assert.ok(problems({ KEEPER_DB_PATH: "x" }).some((p) => p.includes("at least one endpoint")));
  });

  test("send URLs must be read URLs; caps are keyed by host and can be parsed", () => {
    const c = loadConfig({ ...base, KEEPER_RPC_SEND_URLS: "https://rpc.mainnet.arc.io", KEEPER_RPC_CAPS: "5042.rpc.thirdweb.com=logs:1000/batch:3" });
    assert.equal(c.rpc.endpoints[0]!.canSend, true);
    assert.equal(c.rpc.endpoints[1]!.logsMaxRange, 1000);
    assert.equal(c.rpc.endpoints[1]!.batchMax, 3);
    assert.ok(problems({ ...base, KEEPER_RPC_SEND_URLS: "https://other.example" }).some((p) => p.includes("not in KEEPER_RPC_URLS")));
    assert.ok(problems({ ...base, KEEPER_RPC_CAPS: "nope.example=logs:1" }).some((p) => p.includes("not in KEEPER_RPC_URLS")));
    assert.ok(problems({ ...base, KEEPER_RPC_CAPS: "rpc.mainnet.arc.io=logs:x" }).some((p) => p.includes("bad value")));
  });

  test("an API key in an endpoint path never appears in a config error", () => {
    const p = problems({ KEEPER_DB_PATH: "x", KEEPER_RPC_URLS: "http://paid.example/v1/sk_live_abcdef123456" });
    assert.ok(p.length > 0);
    assert.ok(!p.join("\n").includes("sk_live_abcdef123456"));
  });
});

describe("config: module YAML", () => {
  test("a valid module file loads; send needs both switches", () => {
    withModules({ "p6p7.yaml": "mode: CRANK\nsend: true\nparams:\n  floorUsd: 0.01\n", "p8.yaml": "mode: MONITOR\n" }, (dir) => {
      let c = loadConfig({ ...base, KEEPER_MODULES_DIR: dir });
      assert.equal(c.modules.p6p7!.mode, "CRANK");
      assert.deepEqual(c.modules.p6p7!.params, { floorUsd: 0.01 });
      assert.equal(maySend(c, "p6p7"), false, "global KEEPER_SEND is off");
      c = loadConfig({ ...base, KEEPER_MODULES_DIR: dir, KEEPER_SEND: "1" });
      assert.equal(maySend(c, "p6p7"), true);
      assert.equal(maySend(c, "p8"), false, "MONITOR never sends");
      assert.equal(maySend(c, "p9"), false, "unconfigured never sends");
    });
  });

  test("unknown keys, bad mode, send without CRANK, unknown module: all refused", () => {
    withModules({ "p6p7.yaml": "mode: crank\nsned: true\n", "p9.yaml": "mode: MONITOR\nsend: true\n", "p10.yaml": "mode: OFF\n" }, (dir) => {
      const p = problems({ ...base, KEEPER_MODULES_DIR: dir });
      assert.ok(p.some((x) => x.includes('unknown key "sned"')));
      assert.ok(p.some((x) => x.includes("p6p7.yaml: mode must be")));
      assert.ok(p.some((x) => x.includes("send: true requires mode: CRANK")));
      assert.ok(p.some((x) => x.includes("p10.yaml: unknown module")));
    });
  });

  test("secret-shaped keys in YAML stop the process (R-SEC-2)", () => {
    withModules({ "p6p7.yaml": "mode: CRANK\nparams:\n  wallet:\n    keystorePassword: hunter2hunter2\n" }, (dir) => {
      const p = problems({ ...base, KEEPER_MODULES_DIR: dir });
      assert.ok(p.some((x) => x.includes("secret-shaped key p6p7.params.wallet.keystorePassword")));
      assert.ok(!p.join("\n").includes("hunter2hunter2"), "the value is never echoed");
    });
  });

  test("duplicate YAML keys and parse errors are refused", () => {
    withModules({ "p6p7.yaml": "mode: CRANK\nmode: OFF\n" }, (dir) => {
      assert.ok(problems({ ...base, KEEPER_MODULES_DIR: dir }).some((x) => x.includes("YAML parse error")));
    });
  });
});

describe("config: shipped examples", () => {
  test("config/keeper.env.example and config/modules/p6p7.yaml.example load clean", () => {
    const root = join(import.meta.dirname, "..");
    const env: Record<string, string> = {};
    for (const line of readFileSync(join(root, "config/keeper.env.example"), "utf8").split("\n")) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) env[m[1]!] = m[2]!;
    }
    withModules({ "p6p7.yaml": readFileSync(join(root, "config/modules/p6p7.yaml.example"), "utf8") }, (dir) => {
      const c = loadConfig({ ...env, KEEPER_MODULES_DIR: dir });
      assert.equal(c.chainId, 5042);
      assert.equal(c.send, false);
      assert.equal(c.rpc.endpoints.length, 1, "AF-26, AF-114 (R3): the official Arc endpoint only (drpc retired)");
      assert.equal(c.modules.p6p7!.mode, "MONITOR");
      assert.equal(maySend(c, "p6p7"), false);
    });
  });
});
