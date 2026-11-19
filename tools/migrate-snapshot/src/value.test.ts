import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, getAddress, type Hex } from "viem";
import { accountPool, NPM_ABI, positionValueCalldata, ReplayError, valuePosition, ZERO } from "./lib.js";

// R9-23: a position is valued by the manager's own collect with recipient = the zero address, and one that can't be valued is
// credited 0 and listed, not fatal.
const OWNER = getAddress("0x00000000000000000000000000000000000000aa");
const collectAnswer = (a0: bigint, a1: bigint, withDecrease: boolean): Hex => {
  const collect = encodeFunctionResult({ abi: NPM_ABI, functionName: "collect", result: [a0, a1] });
  const decrease = encodeFunctionResult({ abi: NPM_ABI, functionName: "decreaseLiquidity", result: [a0, a1] });
  return encodeFunctionResult({ abi: NPM_ABI, functionName: "multicall", result: withDecrease ? [decrease, collect] : [collect] });
};

test("R9-23: the valuation's collect pays the zero address, never the owner, with and without liquidity", () => {
  for (const liquidity of [0n, 5n]) {
    const { functionName, args } = decodeFunctionData({ abi: NPM_ABI, data: positionValueCalldata(7n, liquidity) });
    assert.equal(functionName, "multicall");
    const inner = (args![0] as readonly Hex[]).map((d) => decodeFunctionData({ abi: NPM_ABI, data: d }));
    assert.deepEqual(inner.map((c) => c.functionName), liquidity > 0n ? ["decreaseLiquidity", "collect"] : ["collect"]);
    const collect = inner[inner.length - 1].args![0] as { tokenId: bigint; recipient: string; amount0Max: bigint; amount1Max: bigint };
    assert.equal(collect.recipient, ZERO);
    assert.equal(collect.tokenId, 7n);
    assert.equal(collect.amount0Max, 2n ** 128n - 1n);
    assert.equal(collect.amount1Max, 2n ** 128n - 1n);
    if (liquidity > 0n) {
      const d = inner[0].args![0] as { liquidity: bigint; amount0Min: bigint; amount1Min: bigint; deadline: bigint };
      assert.deepEqual([d.liquidity, d.amount0Min, d.amount1Min, d.deadline], [5n, 0n, 0n, 2n ** 256n - 1n]);
    }
  }
});

test("R9-23: a valued position gives the token's side of collect", async () => {
  assert.deepEqual(await valuePosition(7n, OWNER, 0, async () => collectAnswer(11n, 22n, true)), { amount: 11n, unvaluable: null });
  assert.deepEqual(await valuePosition(7n, OWNER, 1, async () => collectAnswer(11n, 22n, false)), { amount: 22n, unvaluable: null });
});

test("R9-23: a position whose valuation reverts is credited 0 and listed with its reason, and the run goes on", async () => {
  const revert = Object.assign(new Error("execution reverted: blocklisted"), { name: "ExecutionRevertedError", shortMessage: "execution reverted: blocklisted" });
  const r = await valuePosition(9n, OWNER, 1, async () => { throw revert; });
  assert.equal(r.amount, 0n);
  assert.deepEqual(r.unvaluable, { tokenId: 9n, owner: OWNER, reason: "execution reverted: blocklisted" });
  // Its KAIRO is then unexplained in the pool's account: dust passes, more stops the run unless stated.
  assert.equal(accountPool({ poolBalance: 100n, positions: [{ tokenId: 9n, owner: OWNER, amount: r.amount, ownerExcluded: false }], protocolFees: 0n }).unexplained, 100n);
});

test("R9-23 with R9-35: an endpoint failure (-32603, a 503) while valuing is retried and stops the run; it is never read as unvaluable", async () => {
  let n = 0;
  const flaky = async () => {
    n++;
    if (n === 1) throw Object.assign(new Error("internal error"), { name: "ContractFunctionRevertedError", cause: { code: -32603, name: "InternalRpcError" } });
    return collectAnswer(4n, 0n, false);
  };
  assert.deepEqual(await valuePosition(7n, OWNER, 0, flaky), { amount: 4n, unvaluable: null });
  await assert.rejects(valuePosition(7n, OWNER, 0, async () => { throw Object.assign(new Error("HTTP request failed"), { status: 503 }); }), ReplayError);
  await assert.rejects(valuePosition(7n, OWNER, 0, async () => "0x1234"), /doesn't decode/);
});

test("R9-23: proofs.json's format: an unvaluable position stays listed at 0 with no credit; the field is exact, and absent when empty", async () => {
  const { listedOtherPositions, lpCredits, unvaluableField } = await import("./lib.js");
  const B = getAddress("0x00000000000000000000000000000000000000bb");
  const LOCKER = getAddress("0x00000000000000000000000000000000000000cc");
  const positions = [
    { tokenId: 1n, owner: OWNER, amount: 50n, ownerExcluded: false },
    { tokenId: 2n, owner: B, amount: 0n, ownerExcluded: false }, // closed: not listed
    { tokenId: 3n, owner: B, amount: 0n, ownerExcluded: false }, // unvaluable: listed at 0
    { tokenId: 4n, owner: LOCKER, amount: 0n, ownerExcluded: true },
  ];
  const unvaluable = [{ tokenId: 3n, owner: B, reason: "execution reverted" }];
  assert.deepEqual(listedOtherPositions(positions, unvaluable).map((p) => [p.tokenId, p.amount]), [[1n, 50n], [3n, 0n]]);
  assert.deepEqual(lpCredits(positions), [[OWNER, 50n]], "no credit row for the unvaluable position");
  assert.deepEqual(unvaluableField([]), {}, "left out when none");
  assert.equal(JSON.stringify({ a: 1, ...unvaluableField([]) }), '{"a":1}');
  const f = unvaluableField([{ tokenId: 12n, owner: B, reason: "" }, ...unvaluable]);
  assert.deepEqual(f, { unvaluable: [{ tokenId: "3", owner: B, reason: "execution reverted" }, { tokenId: "12", owner: B, reason: "reverted" }] });
  for (const u of f.unvaluable!) {
    assert.deepEqual(Object.keys(u), ["tokenId", "owner", "reason"]);
    assert.match(u.tokenId, /^\d+$/);
    assert.ok(u.reason.length > 0);
  }
});
