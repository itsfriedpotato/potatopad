import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, Secret, registerSecret, safeUrl, _clearRegisteredSecrets } from "../src/core/log/index.ts";
import { readPasswordFile, Signer } from "../src/core/signer/index.ts";
import { decryptKeystore } from "../src/core/signer/keystore.ts";
import { GasRefusal } from "../src/core/gas/index.ts";

const PASSWORD = "correct-horse-battery-staple";
const KEY = "0x" + "4f".repeat(32);

function capture() {
  const lines: string[] = [];
  return { lines, log: createLogger({ level: "debug", sink: (l) => lines.push(l), now: () => 0 }) };
}

describe("log: JSON lines that never print a secret", () => {
  afterEach(() => _clearRegisteredSecrets());

  test("one JSON object per line with ts, level, msg", () => {
    const { lines, log } = capture();
    log.info("hello", { n: 1n, block: 24_500_000 });
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]!), { ts: "1970-01-01T00:00:00.000Z", level: "info", msg: "hello", n: "1", block: 24_500_000 });
  });

  test("level filter", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "warn", sink: (l) => lines.push(l) });
    log.info("drop");
    log.warn("keep");
    assert.equal(lines.length, 1);
  });

  test("a Secret is redacted in JSON, template strings and inspect", () => {
    const s = new Secret(PASSWORD);
    const { lines, log } = capture();
    log.info("open", { pw: s, nested: { deeper: [s] } });
    assert.equal(`${s}`, "[redacted]");
    assert.equal(JSON.stringify({ s }), '{"s":"[redacted]"}');
    assert.equal(inspect(s), "[redacted]");
    assert.equal(s.reveal(), PASSWORD);
    assert.ok(!lines.join("").includes(PASSWORD));
  });

  test("secret-NAMED fields are redacted at any depth, even as raw strings", () => {
    const { lines, log } = capture();
    log.info("cfg", { privateKey: KEY, a: { keystorePassword: "x", mnemonic: "m", apiKey: "k", authorization: "Bearer z" } });
    const o = JSON.parse(lines[0]!);
    assert.equal(o.privateKey, "[redacted]");
    assert.deepEqual(o.a, { keystorePassword: "[redacted]", mnemonic: "[redacted]", apiKey: "[redacted]", authorization: "[redacted]" });
  });

  test("a registered secret VALUE is scrubbed from messages, error text and stacks", () => {
    new Secret(PASSWORD);
    registerSecret(KEY);
    const { lines, log } = capture();
    const err = new Error(`decrypt failed with ${PASSWORD} for ${KEY}`);
    log.error(`boom ${PASSWORD}`, { err, note: `key=${KEY}`, cause: new Error("x", { cause: PASSWORD }) });
    const all = lines.join("\n");
    assert.ok(!all.includes(PASSWORD));
    assert.ok(!all.includes(KEY));
    assert.ok(all.includes("[redacted]"));
  });

  test("tx hashes and topics are NOT redacted (no shape-based rule)", () => {
    const { lines, log } = capture();
    const hash = "0x" + "ab".repeat(32);
    log.info("sent", { hash });
    assert.equal(JSON.parse(lines[0]!).hash, hash);
  });

  test("safeUrl keeps scheme and host only", () => {
    assert.equal(safeUrl("https://arc.example/v2/sk_abc?key=zzz"), "https://arc.example/…");
    assert.equal(safeUrl("https://rpc.mainnet.arc.io"), "https://rpc.mainnet.arc.io");
    assert.equal(safeUrl("not a url"), "(unparseable url)");
  });

  // GK-2: the signer's secrets enter the same three mechanisms.

  test("GK-2: a password read from a file is registered: scrubbed from any line, error or nested cause it lands in", () => {
    const d = mkdtempSync(join(tmpdir(), "gk2-log-"));
    const f = join(d, "pw");
    const pw = "file-password-for-redaction-91";
    writeFileSync(f, pw + "\n");
    const s = readPasswordFile(f);
    rmSync(d, { recursive: true });
    const { lines, log } = capture();
    log.error(`opening with ${pw}`, { password: s, err: new Error(`x ${pw}`, { cause: new Error(pw) }), detail: { deeper: [`${pw}!`] } });
    const all = lines.join("\n");
    assert.ok(!all.includes(pw), all);
    assert.equal(JSON.parse(lines[0]!).password, "[redacted]");
  });

  test("GK-2: a keystore decryption failure, logged whole, carries no password and no key material", async () => {
    const pw = new Secret("another-wrong-password-55");
    const ks = JSON.stringify({ version: 3, crypto: { kdf: "scrypt", cipher: "aes-128-ctr", kdfparams: { n: 1024, r: 8, p: 1, dklen: 32, salt: "aa".repeat(32) }, cipherparams: { iv: "bb".repeat(16) }, ciphertext: "cc".repeat(32), mac: "dd".repeat(32) } });
    const { lines, log } = capture();
    try {
      await decryptKeystore(ks, pw);
      assert.fail("must refuse");
    } catch (e) {
      log.error("keystore", { err: e });
    }
    const all = lines.join("\n");
    assert.ok(all.includes("MAC mismatch"));
    assert.ok(!all.includes(pw.reveal()) && !all.includes("cc".repeat(32)), "neither the password nor the ciphertext");
  });

  test("GK-2: a signer's key, in either form, is scrubbed from text, errors and refusal messages", () => {
    const key = "0x" + "5a".repeat(31) + "01";
    const s = new Signer(new Secret(key), { chainId: 1, gate: () => true, chainIdOf: async () => 1 });
    const { lines, log } = capture();
    log.warn(`echo ${key} / ${key.slice(2)}`, { signer: s, err: new GasRefusal("underfunded", `key ${key.slice(2)}`) });
    const all = lines.join("\n");
    assert.ok(!all.includes(key.slice(2)));
    assert.ok(all.includes(s.address));
  });

  test("circular objects do not crash the logger", () => {
    const { lines, log } = capture();
    const a: Record<string, unknown> = {};
    a["self"] = a;
    log.info("c", { a });
    assert.equal(JSON.parse(lines[0]!).a.self, "[circular]");
  });
});
