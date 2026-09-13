import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { toEventSelector } from "viem";
import { receiptAttribution } from "./attribution.mjs";
const base = new URL(
  "../../../../docs/fee-processing/fixtures/",
  import.meta.url,
);
const receipt = JSON.parse(
  await readFile(new URL("index10-receipt.json", base), "utf8"),
);
const saved = JSON.parse(
  await readFile(new URL("index10-context.json", base), "utf8"),
);
const ctx = {
  splitter: saved.splitter,
  token: saved.token,
  poolManager: "0x" + saved.fields["poolManager()"].slice(-40),
  poolId: saved.fields["poolId()"],
};
test("real INDEX10 receipt binds fee netting to splitter-funded tokens, not the outer creator", () => {
  const result = receiptAttribution(receipt, ctx);
  assert.equal(result.swaps.length, 1);
  assert.equal(result.swaps[0].kind, "fee-netting");
  assert.equal(result.swaps[0].source, ctx.splitter);
  assert.equal(result.withdrawals.length, 0);
});
test("lookalike emitter, wrong pool and missing token-source evidence cannot earn fee classification", () => {
  for (const index of [0, 4, 7]) {
    const changed = structuredClone(receipt);
    changed.logs[index].address = "0x" + "9".repeat(40);
    assert.equal(
      receiptAttribution(changed, ctx).swaps.some(
        (x) => x.kind === "fee-netting",
      ),
      false,
    );
  }
  const wrong = structuredClone(receipt);
  wrong.logs[0].topics[1] = "0x" + "8".repeat(64);
  assert.equal(receiptAttribution(wrong, ctx).swaps.length, 0);
});
test("a mixed transaction retains an unclassified personal swap; creator funding cannot reuse fee evidence", () => {
  const mixed = structuredClone(receipt),
    second = structuredClone(receipt.logs[0]);
  second.logIndex = "0xd";
  second.topics[2] = "0x" + "7".repeat(40).padStart(64, "0");
  mixed.logs.push(second);
  const result = receiptAttribution(mixed, ctx);
  assert.deepEqual(
    result.swaps.map((x) => x.kind),
    ["fee-netting", "unclassified-swap"],
  );
  assert.equal(result.complete, false);
  const personal = structuredClone(receipt);
  personal.logs[4].topics[1] = "0x" + "7".repeat(40).padStart(64, "0");
  assert.equal(
    receiptAttribution(personal, ctx).swaps[0].kind,
    "unclassified-swap",
  );
});

test("a withdrawal is not a swap or a sale", () => {
  const log = structuredClone(receipt.logs[10]);
  log.topics[0] = toEventSelector("Claimed(address,address,uint256)");
  const result = receiptAttribution({ ...receipt, logs: [log] }, ctx);
  assert.equal(result.swaps.length, 0);
  assert.equal(result.withdrawals.length, 1);
  assert.equal(result.withdrawals[0].kind, "fee-withdrawal");
});
