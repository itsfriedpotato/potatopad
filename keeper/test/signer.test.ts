/**
 * Keystore decryption, password handling and key hygiene (R-SND-5, R-SEC-2).
 *
 * The keystore is made by `cast wallet new` with a throwaway password passed in
 * CAST_PASSWORD (the environment, so it is not in cast's argv either). The
 * address cast prints is the independent check on the decryption.
 */
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { decryptKeystore, KeystoreError } from "../src/core/signer/keystore.ts";
import { openKeystore, readPasswordFile, refuseRawKeys, Signer, SignerError } from "../src/core/signer/index.ts";
import { Secret, createLogger, _clearRegisteredSecrets } from "../src/core/log/index.ts";
import { loadConfig, ConfigError } from "../src/core/config/index.ts";
import { ANVIL_KEYS } from "./fakes/rig.ts";

const here = dirname(fileURLToPath(import.meta.url));
const PASSWORD = "throwaway-gk2-test-pw-7c1e";
let dir: string;
let keystore: string;
let expected: string;
let pwFile: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "gk2-ks-"));
  // cast >=1.8 prints the bare address to stdout and the "Address:" line to stderr when writing a keystore
  // file; older cast put "Address:" on stdout. Read both and accept either form so the harness is version-proof.
  const r = spawnSync("cast", ["wallet", "new", dir, "lane0"], { env: { ...process.env, CAST_PASSWORD: PASSWORD }, encoding: "utf8" });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const m = /(?:Address:\s+)?(0x[0-9a-fA-F]{40})/.exec(out);
  assert.ok(m, "cast printed an address");
  expected = m[1]!.toLowerCase();
  keystore = join(dir, readdirSync(dir).find((f) => f === "lane0")!);
  pwFile = join(dir, "password");
  writeFileSync(pwFile, PASSWORD + "\n", { mode: 0o600 });
});
after(() => {
  rmSync(dir, { recursive: true });
  _clearRegisteredSecrets();
});

const gate = { chainId: 31337, gate: () => true, chainIdOf: async () => 31337 };

describe("signer: Foundry keystore", () => {
  test("a keystore made by `cast wallet new` decrypts in process to the address cast printed", async () => {
    const s = await openKeystore(keystore, { file: pwFile }, gate);
    assert.equal(s.address, expected);
    const doc = JSON.parse(readFileSync(keystore, "utf8"));
    assert.deepEqual([doc.version, doc.crypto.kdf, doc.crypto.cipher, doc.crypto.kdfparams.n], [3, "scrypt", "aes-128-ctr", 8192], "the measured Foundry format");
  });

  test("the password can come as an in-process Secret instead of a file", async () => {
    const s = await openKeystore(keystore, new Secret(PASSWORD), gate);
    assert.equal(s.address, expected);
  });

  test("wrong password: refused by the MAC, and the error carries neither password", async () => {
    const wrong = "wrong-password-0123456789";
    await assert.rejects(decryptKeystore(readFileSync(keystore, "utf8"), new Secret(wrong)), (e: unknown) => {
      assert.ok(e instanceof KeystoreError);
      assert.match(e.message, /MAC mismatch/);
      assert.ok(!e.message.includes(wrong) && !e.message.includes(PASSWORD) && !(e.stack ?? "").includes(wrong));
      return true;
    });
  });

  test("a tampered ciphertext is refused, never decrypted to a different key", async () => {
    const doc = JSON.parse(readFileSync(keystore, "utf8"));
    const c = doc.crypto.ciphertext as string;
    doc.crypto.ciphertext = (c[0] === "0" ? "1" : "0") + c.slice(1);
    await assert.rejects(decryptKeystore(JSON.stringify(doc), new Secret(PASSWORD)), /MAC mismatch/);
  });

  test("only scrypt + aes-128-ctr, with bounded parameters, before any key derivation", async () => {
    const base = JSON.parse(readFileSync(keystore, "utf8"));
    const variant = (f: (d: typeof base) => void) => {
      const d = structuredClone(base);
      f(d);
      return JSON.stringify(d);
    };
    const pw = new Secret(PASSWORD);
    await assert.rejects(decryptKeystore(variant((d) => (d.crypto.kdf = "pbkdf2")), pw), /kdf "pbkdf2" is not supported/);
    await assert.rejects(decryptKeystore(variant((d) => (d.crypto.cipher = "aes-128-cbc")), pw), /cipher/);
    await assert.rejects(decryptKeystore(variant((d) => (d.crypto.kdfparams.n = 2 ** 22)), pw), /power of two/);
    await assert.rejects(decryptKeystore(variant((d) => (d.crypto.kdfparams.n = 1000)), pw), /power of two/);
    await assert.rejects(decryptKeystore(variant((d) => (d.version = 1)), pw), /version/);
    await assert.rejects(decryptKeystore("not json", pw), /not JSON/);
  });

  test("password file: one trailing newline stripped, an empty file refused, a missing file named by code only", () => {
    assert.equal(readPasswordFile(pwFile).reveal(), PASSWORD);
    const crlf = join(dir, "crlf");
    writeFileSync(crlf, "abcdefgh12\r\n");
    assert.equal(readPasswordFile(crlf).reveal(), "abcdefgh12");
    const empty = join(dir, "empty");
    writeFileSync(empty, "\n");
    assert.throws(() => readPasswordFile(empty), /empty/);
    assert.throws(() => readPasswordFile(join(dir, "nope")), (e: unknown) => e instanceof SignerError && /ENOENT/.test(e.message) && !e.message.includes(dir));
  });
});

describe("signer: raw keys and key hygiene", () => {
  test("raw private keys in the environment are refused, by name or by 32-byte hex value; the value is never printed", () => {
    const key = ANVIL_KEYS[1];
    for (const env of [{ PRIVATE_KEY: "x" }, { ARK_KEEPER_KEY: "x" }, { FEE_DURABLE_KEY: "x" }, { MNEMONIC: "x" }, { SOMETHING: key }, { OTHER: key.slice(2) }]) {
      assert.throws(() => refuseRawKeys(env), (e: unknown) => {
        assert.ok(e instanceof Error && /raw private keys in the environment are refused/.test(e.message));
        assert.ok(!e.message.includes(key.slice(2)), "never the value");
        return true;
      });
    }
    refuseRawKeys({ KEEPER_DB_PATH: "/x", GIT_SHA: "a".repeat(40), HASHISH: "0x" + "b".repeat(63) });
  });

  test("config refuses to start with a raw key in the environment, and names only the variable", () => {
    const key = ANVIL_KEYS[2];
    try {
      loadConfig({ KEEPER_DB_PATH: "/tmp/x", KEEPER_RPC_URLS: "https://rpc.mainnet.arc.io", FEE_DURABLE_KEY: key, LEFTOVER: key });
      assert.fail("should refuse");
    } catch (e) {
      assert.ok(e instanceof ConfigError);
      const p = e.problems.filter((x) => x.includes("raw private key"));
      assert.equal(p.length, 2);
      assert.ok(!e.message.includes(key.slice(2)));
    }
  });

  test("a signer renders as its address: JSON, template strings, inspect, and a logged object never show the key", () => {
    const s = new Signer(new Secret(ANVIL_KEYS[0]), gate);
    const lines: string[] = [];
    const log = createLogger({ sink: (l) => lines.push(l) });
    log.info("lane", { signer: s, wrapped: { s } });
    const views = [JSON.stringify(s), `${s}`, inspect(s), inspect({ s }, { showHidden: true, depth: 5 }), lines.join("\n")];
    for (const v of views) {
      assert.ok(!v.includes(ANVIL_KEYS[0].slice(2)), `key leaked in: ${v.slice(0, 80)}`);
      assert.ok(v.includes("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"), "it does show the address");
    }
  });

  test("the key is scrubbed from any log line it lands in, with or without 0x", () => {
    new Signer(new Secret(ANVIL_KEYS[3]), gate);
    const lines: string[] = [];
    const log = createLogger({ sink: (l) => lines.push(l) });
    log.error(`library echoed ${ANVIL_KEYS[3]} and ${ANVIL_KEYS[3].slice(2)}`, { err: new Error(`bad key ${ANVIL_KEYS[3].slice(2)}`) });
    assert.ok(!lines.join("").includes(ANVIL_KEYS[3].slice(2)));
    assert.ok(lines.join("").includes("[redacted]"));
  });

  test("kill switch: the signer itself refuses while the gate is off, and asserts eth_chainId before its first signature", async () => {
    let on = false;
    let checks = 0;
    const s = new Signer(new Secret(ANVIL_KEYS[0]), { chainId: 5042, gate: () => on, chainIdOf: async () => (checks++, 31337) });
    const tx = { nonce: 0, to: s.address, data: "0x" as const, gas: 21_000n, gasPrice: 1n };
    await assert.rejects(s.sign(tx), /kill switch/);
    assert.equal(checks, 0);
    on = true;
    await assert.rejects(s.sign(tx), /chain mismatch before first signature: eth_chainId 31337 ≠ 5042/);
    assert.equal(s.signatures, 0);
    const ok = new Signer(new Secret(ANVIL_KEYS[0]), { chainId: 31337, gate: () => true, chainIdOf: async () => (checks++, 31337) });
    await ok.sign(tx);
    await ok.sign({ ...tx, nonce: 1 });
    assert.equal(checks, 2, "one check per signer, before the first signature only");
  });
});

describe("signer: the password never reaches argv, logs or errors of a running process", () => {
  test("a child that opens the keystore and signs: its argv (ps) and all its output are free of the password", async () => {
    const child = spawn(process.execPath, ["--no-warnings", join(here, "fakes/signer-child.ts"), keystore, pwFile], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (b: Buffer) => (out += String(b)));
    child.stderr.on("data", (b: Buffer) => (out += String(b)));
    await new Promise<void>((resolve) => {
      const t = setInterval(() => {
        if (out.includes('"msg":"ready"')) {
          clearInterval(t);
          resolve();
        }
      }, 20);
    });
    // While it holds the decrypted key: what does the OS show as its command line and environment?
    const ps = spawnSync("ps", ["-ww", "-o", "args=", "-p", String(child.pid)], { encoding: "utf8" }).stdout;
    const psEnv = spawnSync("ps", ["-ww", "-E", "-o", "args=", "-p", String(child.pid)], { encoding: "utf8" }).stdout;
    child.stdin.end("go\n");
    await new Promise((r) => child.on("exit", r));
    assert.ok(ps.includes("signer-child.ts"), "ps saw the child");
    assert.ok(!ps.includes(PASSWORD) && !psEnv.includes(PASSWORD), "password not in argv or environment");
    assert.ok(out.includes(expected), "the child logged its address");
    assert.ok(out.includes('"msg":"signed"'), "and signed");
    assert.ok(out.includes('"msg":"refused"'), "and logged a decrypt failure with the wrong password");
    assert.ok(!out.includes(PASSWORD), "password not in any output");
  });

  test("only the reviewed fixed-entrypoint supervisor may start child processes", () => {
    const src = join(here, "../src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d, { withFileTypes: true })) {
        if (f.isDirectory()) walk(join(d, f.name));
        else if (f.name.endsWith(".ts")) files.push(join(d, f.name));
      }
    };
    walk(src);
    assert.ok(files.length > 10, `scanned ${files.length} files`);
    const allowed = join(src, "core/supervisor/service.ts");
    assert.equal(files.filter(f => f === allowed).length, 1, "exactly one reviewed exception exists");
    console.log(`process-spawn security census: ${files.length} real source files; one exact supervisor exception`);
    for (const f of files) {
      if (f === allowed) continue;
      const source = readFileSync(f, "utf8");
      assert.ok(!/child_process|\bexecSync\b|\bspawn\(/.test(source), `${f} must not start processes`);
      if (f !== join(src, "processes/service.ts")) {
        assert.ok(!/superviseServices|supervisor\/service/.test(source), `${f} must not introduce another supervisor caller`);
      }
    }
  });
});
