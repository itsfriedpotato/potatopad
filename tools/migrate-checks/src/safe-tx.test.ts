import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Hex } from "viem";
import { decodeMultiSendLegs } from "./own-launch.js";
import { callOnlyForVersion, encodeMultiSend, MULTI_SEND_CODE, parseSafeTxFile, refundProblem, TxFileRefused, txBuilderJson } from "./safe-tx.js";

const SAFE = getAddress("0x0000000000000000000000000000000000000200");
const TO = getAddress("0x0000000000000000000000000000000000000100");
const ctx = { chainId: 5042, safe: SAFE };
const parse = (o: unknown) => parseSafeTxFile(typeof o === "string" ? o : JSON.stringify(o), ctx);
const refused = (o: unknown, what?: string) => assert.throws(() => parse(o), (e: unknown) => e instanceof TxFileRefused && e.code === "TX_FILE", what ?? JSON.stringify(o));
const flat = { to: TO, value: "0", data: "0x1234", operation: 0 };
const builder = (t: Record<string, unknown> = {}, top: Record<string, unknown> = {}) => ({ version: "1.0", chainId: "5042", createdAt: 1, meta: { createdFromSafeAddress: SAFE }, transactions: [{ to: TO, value: "0", data: "0x1234", contractMethod: null, contractInputsValues: null, ...t }], ...top });

test("the flat form", () => {
  const t = parse({ ...flat, nonce: "7", safeTxGas: 5 });
  assert.equal(t.to, TO);
  assert.equal(t.nonce, 7n);
  assert.equal(t.safeTxGas, 5n);
  assert.equal(parse(flat).nonce, null);
  assert.equal(parse({ ...flat, value: "0x0" }).value, 0n);
});

test("the builder form, with one transaction and raw data only", () => {
  const t = parse(builder());
  assert.equal(t.form, "tx-builder");
  assert.equal(t.operation, 0);
  assert.equal(t.nonce, null);
  refused(builder({}, { chainId: "1" }), "another chain");
  refused(builder({}, { meta: { createdFromSafeAddress: TO } }), "another Safe");
  refused(builder({ contractMethod: { name: "x" } }), "contractMethod");
  refused(builder({ contractInputsValues: { a: "1" } }), "contractInputsValues");
  refused(builder({ data: null }), "no raw data");
  refused(builder({ extra: 1 }), "a stray field on the transaction");
  refused(builder({}, { extra: 1 }), "a stray field on the file");
  refused({ ...builder(), transactions: [] }, "none");
  refused({ ...builder(), transactions: [builder().transactions[0], builder().transactions[0]] }, "two");
});

test("anything that could mean two things", () => {
  refused("not json");
  refused("[]");
  refused({ ...flat, hidden: 1 });
  refused({ to: TO, value: "0", data: "0x1234" }, "no operation");
  refused({ to: TO, data: "0x1234", operation: 0 }, "no value");
  refused({ ...flat, to: TO.toLowerCase().replace("0x0000", "0xABCD") }, "a bad checksum");
  refused({ ...flat, value: "-1" });
  refused({ ...flat, value: 1.5 });
  refused({ ...flat, data: "0x123" }, "half a byte");
  refused({ ...flat, data: "1234" }, "no prefix");
  refused({ ...flat, data: "0xzz" });
});

test("refunds are off", () => {
  const z = "0x0000000000000000000000000000000000000000" as const;
  assert.equal(refundProblem({ baseGas: 0n, gasPrice: 0n, gasToken: z, refundReceiver: z }), null);
  for (const o of [{ baseGas: 1n }, { gasPrice: 1n }, { gasToken: TO }, { refundReceiver: TO }]) assert.ok(refundProblem({ baseGas: 0n, gasPrice: 0n, gasToken: z, refundReceiver: z, ...o }));
});

test("the MultiSend bytes read back as their legs, as CALLs of no value", () => {
  const legs: Array<{ to: `0x${string}`; data: Hex }> = [{ to: TO, data: "0x1234" }, { to: SAFE, data: "0x" }];
  const back = decodeMultiSendLegs(encodeMultiSend(legs))!;
  assert.equal(back.length, 2);
  assert.deepEqual(back.map((l) => [l.operation, l.to, l.value, l.data]), [[0, TO, 0n, "0x1234"], [0, SAFE, 0n, "0x"]]);
});

test("each Safe version maps to its canonical CallOnly", () => {
  for (const v of ["1.3.0", "1.3.0+L2", "1.4.1", "1.4.1+L2", "1.5.0"]) {
    const m = callOnlyForVersion(v);
    assert.ok(m && MULTI_SEND_CODE[m]?.callOnly, v);
  }
  assert.equal(callOnlyForVersion("1.1.1"), null);
  assert.equal(Object.keys(MULTI_SEND_CODE).length, 8);
});

test("the builder JSON a batch produces", () => {
  const j = JSON.parse(txBuilderJson({ chainId: 5042, safe: SAFE, name: "n", description: "d", legs: [{ to: TO, data: "0x12" }], createdAt: 1 }));
  assert.equal(j.chainId, "5042");
  assert.equal(j.meta.createdFromSafeAddress, SAFE);
  assert.deepEqual(j.transactions, [{ to: TO, value: "0", data: "0x12", contractMethod: null, contractInputsValues: null }]);
});

test("tools audit round 3, L-1: a transaction file with a repeated key, plain or \\u-escaped, is refused", () => {
  const A = "0x00000000000000000000000000000000000000a1";
  const B = "0x00000000000000000000000000000000000000b2";
  assert.throws(() => parse(`{"to":"${A}","value":"0","data":"0x","operation":0,"to":"${B}"}`), TxFileRefused);
  assert.throws(() => parse(`{"to":"${A}","value":"0","data":"0x","operation":0,"\\u0074o":"${B}"}`), TxFileRefused);
});
