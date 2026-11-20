import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, keccak256, toHex, type Hex } from "viem";
import { decodeMultiSendLegs } from "./own-launch.js";
import { ARC_TX_GAS_CAP, callOnlyForVersion, encodeMultiSend, EXECUTION_FAILURE_TOPIC, EXECUTION_SUCCESS_TOPIC, MULTI_SEND_CODE, parseSafeTxFile, plainCall, refundProblem, MAX_SAFE_TX_GAS, SAFE_EXEC_OVERHEAD, SAFE_GAS_CHECK_EXTRA, safeExecGasNeeded, safeExecutionOutcome, safeTxGasFromMeasured, safeTxGasProblem, SafeTxGasRefused, TxFileRefused, txBuilderJson } from "./safe-tx.js";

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

// ---- M1.10 R9-35: the zero gas and refund fields every Safe call here is signed with
test("R9-35: plainCall signs no value, no refund and, unless stated, no safeTxGas", () => {
  const z = "0x0000000000000000000000000000000000000000";
  const c = plainCall(TO, "0x12", 0);
  assert.deepEqual(c, { to: TO, value: 0n, data: "0x12", operation: 0, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: z, refundReceiver: z });
  assert.equal(refundProblem(c), null);
  const d = plainCall(TO, "0x", 1, 123_456n);
  assert.equal(d.safeTxGas, 123_456n);
  assert.deepEqual([d.value, d.baseGas, d.gasPrice, d.gasToken, d.refundReceiver], [0n, 0n, 0n, z, z]);
  assert.match(refundProblem({ ...c, gasPrice: 1n }) ?? "", /all four must be zero/, "a gasPrice of 1 is refused");
});

// ---- M1.10 R9-09 and R9-35: the lead's safeTxGas helpers, pinned
test("R9-09: safeTxGasFromMeasured is ceil(1.2x), and refuses nothing measured", () => {
  for (const [g, s] of [[1n, 2n], [5n, 6n], [10n, 12n], [11n, 14n], [100_000n, 120_000n], [100_001n, 120_002n], [1_234_567n, 1_481_481n]] as const) assert.equal(safeTxGasFromMeasured(g), s, `${g}`);
  for (const g of [0n, -1n]) assert.throws(() => safeTxGasFromMeasured(g), SafeTxGasRefused, `${g}`);
});

test("R10-10: the bound is floor(S*64/63) + 500 + 300,000 <= 16,777,216, and the largest safeTxGas under it is 16,219,268", () => {
  assert.equal(ARC_TX_GAS_CAP, 16_777_216n);
  assert.equal(SAFE_GAS_CHECK_EXTRA, 500n);
  assert.equal(SAFE_EXEC_OVERHEAD, 300_000n);
  // floor(16,219,268 * 64 / 63) = 16,476,716, + 500 + 300,000 = 16,777,216: exactly the cap. One more gas of safeTxGas is 16,777,217.
  assert.equal(safeExecGasNeeded(16_219_268n), 16_777_216n);
  assert.equal(safeExecGasNeeded(16_219_269n), 16_777_217n);
  assert.equal(MAX_SAFE_TX_GAS, 16_219_268n);
  // Small S: the Safe's S + 2,500 term is the larger one.
  assert.equal(safeExecGasNeeded(63n), 63n + 2_500n + 500n + 300_000n);
});

test("R10-10: safeTxGasFromMeasured refuses what wouldn't fit Arc's cap: 13,516,056 measured is ceil(1.2x) 16,219,268, one more is refused", () => {
  assert.equal(safeTxGasFromMeasured(13_516_056n), 16_219_268n);
  assert.throws(() => safeTxGasFromMeasured(13_516_057n), SafeTxGasRefused);
  // The old 400,000-headroom bound accepted this one, and its execTransaction can't fit the cap.
  assert.throws(() => safeTxGasFromMeasured(13_647_680n), SafeTxGasRefused);
  assert.throws(() => safeTxGasFromMeasured(16_777_216n), SafeTxGasRefused);
});

test("R9-09: safeTxGasProblem's three refusals: zero, under 1.1x what this signer measured, over the cap", () => {
  assert.match(safeTxGasProblem(0n, 100n) ?? "", /safeTxGas is 0/);
  assert.match(safeTxGasProblem(0n, 0n) ?? "", /safeTxGas is 0/);
  assert.equal(safeTxGasProblem(110n, 100n), null, "exactly 1.1x");
  assert.equal(safeTxGasProblem(120n, 100n), null, "the proposer's 1.2x");
  assert.match(safeTxGasProblem(109n, 100n) ?? "", /under 1\.1x/);
  assert.match(safeTxGasProblem(1_099_999n, 1_000_000n) ?? "", /under 1\.1x/);
  assert.equal(safeTxGasProblem(16_219_268n, 1n), null, "R10-10: exactly at the bound");
  assert.match(safeTxGasProblem(16_219_269n, 1n) ?? "", /gas cap/, "R10-10: one over the bound");
  assert.match(safeTxGasProblem(16_377_216n, 1n) ?? "", /gas cap/, "R10-10: the old 400,000-headroom limit is over the bound");
  assert.equal(safeTxGasProblem(safeTxGasFromMeasured(13_516_056n), 13_516_056n), null, "what the proposer computes passes the verifier's own measurement");
});

test("R9-09: safeExecutionOutcome: success, failed-inside (re-sign), reverted; another address's ExecutionFailure doesn't count", () => {
  assert.equal(EXECUTION_FAILURE_TOPIC, keccak256(toHex("ExecutionFailure(bytes32,uint256)")));
  assert.equal(EXECUTION_SUCCESS_TOPIC, keccak256(toHex("ExecutionSuccess(bytes32,uint256)")));
  const log = (address: string, topic: string) => ({ address, topics: [topic] });
  const ok = (logs: ReturnType<typeof log>[]) => safeExecutionOutcome({ status: "success", logs }, SAFE);
  assert.equal(ok([log(SAFE, EXECUTION_SUCCESS_TOPIC)]), "success");
  assert.equal(ok([log(SAFE.toLowerCase(), EXECUTION_SUCCESS_TOPIC.toUpperCase().replace("0X", "0x"))]), "success", "address and topic case don't matter");
  assert.equal(ok([log(SAFE, EXECUTION_FAILURE_TOPIC)]), "failed-inside");
  assert.equal(ok([log(TO, "0x01"), log(SAFE, EXECUTION_FAILURE_TOPIC)]), "failed-inside");
  assert.equal(safeExecutionOutcome({ status: "reverted", logs: [log(SAFE, EXECUTION_FAILURE_TOPIC)] }, SAFE), "reverted", "a reverted outer transaction: the nonce is unused");
  assert.equal(ok([log(TO, EXECUTION_FAILURE_TOPIC), log(SAFE, EXECUTION_SUCCESS_TOPIC)]), "success", "an inner Safe's ExecutionFailure isn't this Safe's");
  assert.equal(ok([log(TO, EXECUTION_FAILURE_TOPIC)]), "reverted", "another Safe's ExecutionFailure alone says nothing about this one");
  assert.equal(ok([]), "reverted");
});
