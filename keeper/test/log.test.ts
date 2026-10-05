import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { createLogger, Secret, registerSecret, safeUrl, _clearRegisteredSecrets } from "../src/core/log/index.ts";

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

  test("circular objects do not crash the logger", () => {
    const { lines, log } = capture();
    const a: Record<string, unknown> = {};
    a["self"] = a;
    log.info("c", { a });
    assert.equal(JSON.parse(lines[0]!).a.self, "[circular]");
  });
});
