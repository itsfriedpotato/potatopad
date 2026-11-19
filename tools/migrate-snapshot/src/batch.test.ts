import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, getAddress, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { BatchFailed, CallReverted, checkMulticall3, createBatcher, fetchRangesBatched, isRevert, MULTICALL3, MULTICALL3_ABI, MULTICALL3_CODEHASH, multicall3Send, ownerOrBurned, ReplayError, withRetry, type McCall } from "./lib.js";

// R9-25: eth_call reads go through Multicall3's aggregate3, at the snapshot block, with every call's failure surfaced.
const T = getAddress("0x00000000000000000000000000000000000000a1");
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const word = (n: bigint) => toHex(n, { size: 32 });

/** A fake eth_call to Multicall3: decodes aggregate3 and answers each call with `answer(call)`. */
const fakeEthCall = (answer: (c: McCall, i: number) => { success: boolean; returnData: Hex }, seen?: McCall[][]) => async (data: Hex): Promise<Hex> => {
  const { args } = decodeFunctionData({ abi: MULTICALL3_ABI, data });
  const calls = (args[0] as ReadonlyArray<{ target: Address; allowFailure: boolean; callData: Hex }>).map((c) => {
    assert.equal(c.allowFailure, true, "every call may fail on its own, so one failure is reported, not the whole batch");
    return { target: c.target, callData: c.callData };
  });
  seen?.push(calls);
  return encodeFunctionResult({ abi: MULTICALL3_ABI, functionName: "aggregate3", result: calls.map(answer) });
};

test("R9-25: Multicall3 is pinned by address and code hash, and refused when it has no code or other code", () => {
  assert.equal(MULTICALL3, "0xcA11bde05977b3631167028862bE2a173976CA11");
  assert.throws(() => checkMulticall3(undefined, 5n), /MULTICALL3_MISSING/);
  assert.throws(() => checkMulticall3("0x", 5n), /MULTICALL3_MISSING/);
  assert.throws(() => checkMulticall3("0x6080", 5n), /MULTICALL3_CODE/);
  assert.equal(MULTICALL3_CODEHASH, "0xd5c15df687b16f2ff992fc8d767b4216323184a2bbc6ee2f9c398c318e770891");
  assert.ok(keccak256("0x6080") !== MULTICALL3_CODEHASH);
});

test("R9-25: calls made together go out as one aggregate3, at most maxBatch per request, one request at a time, in order", async () => {
  const seen: McCall[][] = [];
  let inFlight = 0;
  let most = 0;
  const send = multicall3Send(async (data) => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 2));
    inFlight--;
    return fakeEthCall((c) => ({ success: true, returnData: word(BigInt(decodeFunctionData({ abi: ERC20, data: c.callData }).args[0] as Address)) }), seen)(data);
  });
  const b = createBatcher(send, 4);
  const holders = Array.from({ length: 10 }, (_, i) => getAddress(toHex(i + 1, { size: 20 })));
  const out = await Promise.all(holders.map((h) => b.call({ target: T, callData: `0x70a08231${h.slice(2).padStart(64, "0")}` as Hex })));
  assert.deepEqual(out.map((h) => BigInt(h)), holders.map((h) => BigInt(h)), "each answer goes back to its own caller");
  assert.deepEqual(seen.map((s) => s.length), [4, 4, 2]);
  assert.equal(most, 1, "one aggregate3 in flight at a time");
  assert.deepEqual(b.stats, { requests: 3, calls: 10 });
});

test("R9-25: a call that fails inside the batch is reported for that call alone, never read as zero", async () => {
  const b = createBatcher(multicall3Send(fakeEthCall((_, i) => (i === 1 ? { success: false, returnData: "0x08c379a0" } : i === 2 ? { success: false, returnData: "0x" } : { success: true, returnData: word(7n) }))), 10);
  const results = await Promise.allSettled([0, 1, 2].map(() => b.call({ target: T, callData: "0x18160ddd" })));
  assert.equal(results[0].status, "fulfilled");
  assert.equal(BigInt((results[0] as PromiseFulfilledResult<Hex>).value), 7n);
  const r1 = (results[1] as PromiseRejectedResult).reason;
  assert.ok(r1 instanceof CallReverted && r1.data === "0x08c379a0", "a revert with data is a revert, with its data");
  assert.equal(isRevert(r1), true);
  const r2 = (results[2] as PromiseRejectedResult).reason;
  assert.ok(r2 instanceof Error && !(r2 instanceof CallReverted) && /no revert data/.test(r2.message), "a failure with no data (out of gas, say) is not a revert");
  assert.equal(isRevert(r2), false);
});

test("R9-25: an aggregate3 the endpoint fails, even with a revert, is an endpoint failure for every call in it: never an inner revert", async () => {
  const reverted = Object.assign(new Error("execution reverted"), { name: "ExecutionRevertedError" });
  const b = createBatcher(multicall3Send(async () => { throw Object.assign(new Error("call failed"), { name: "CallExecutionError", cause: reverted }); }), 10);
  const r = await Promise.allSettled([b.call({ target: T, callData: "0x" }), b.call({ target: T, callData: "0x" })]);
  for (const x of r) {
    const e = (x as PromiseRejectedResult).reason;
    assert.ok(e instanceof BatchFailed);
    assert.equal(isRevert(e), false, "so ownerOrBurned can't read it as burned");
  }
  // A result that doesn't decode, or the wrong number of results, is also the endpoint's failure.
  const short = createBatcher(multicall3Send(async () => encodeFunctionResult({ abi: MULTICALL3_ABI, functionName: "aggregate3", result: [] })), 10);
  await assert.rejects(short.call({ target: T, callData: "0x" }), BatchFailed);
  const garbage = createBatcher(multicall3Send(async () => "0x1234"), 10);
  await assert.rejects(garbage.call({ target: T, callData: "0x" }), BatchFailed);
});

test("R9-25: a rate-limited aggregate3 is still recognised as a rate limit, and a retried call is sent again", async () => {
  let n = 0;
  const b = createBatcher(multicall3Send(async (data) => {
    n++;
    if (n === 1) throw Object.assign(new Error("HTTP request failed"), { status: 429 });
    return fakeEthCall(() => ({ success: true, returnData: word(3n) }))(data);
  }), 10);
  assert.equal(BigInt(await withRetry("x", () => b.call({ target: T, callData: "0x" }), 2, 0)), 3n);
  assert.equal(n, 2);
});

test("R9-25 with R9-35: ownerOrBurned through the batcher: a burned position (both revert) is null, a batch failure is retried and never burned", async () => {
  const revertData = "0x08c379a0" as Hex;
  const burned = createBatcher(multicall3Send(fakeEthCall(() => ({ success: false, returnData: revertData }))), 10);
  assert.equal(await ownerOrBurned(7n, () => burned.call({ target: T, callData: "0x01" }), () => burned.call({ target: T, callData: "0x02" })), null);
  let n = 0;
  const owner = getAddress("0x00000000000000000000000000000000000000aa");
  const flaky = createBatcher(multicall3Send(async (data) => {
    n++;
    if (n === 1) throw Object.assign(new Error("upstream"), { code: -32603 });
    return fakeEthCall(() => ({ success: true, returnData: encodeFunctionResult({ abi: parseAbi(["function ownerOf(uint256) view returns (address)"]), functionName: "ownerOf", result: owner }) }))(data);
  }), 10);
  const read = async () => (`0x${(await flaky.call({ target: T, callData: "0x01" })).slice(26)}`) as Address;
  assert.equal(await ownerOrBurned(7n, read, async () => { throw new Error("must not be asked"); }), owner);
  const down = createBatcher(multicall3Send(async () => { throw Object.assign(new Error("503"), { status: 503 }); }), 10);
  await assert.rejects(ownerOrBurned(7n, () => down.call({ target: T, callData: "0x01" }), () => down.call({ target: T, callData: "0x02" })), ReplayError);
});

test("R9-25: log ranges fetched several at once cover every block once, in order, and a failing range is still halved alone", async () => {
  const asked: Array<[bigint, bigint]> = [];
  const out = await fetchRangesBatched(1n, 25n, 4n, 3, async (from, to) => {
    asked.push([from, to]);
    if (from === 9n && to === 12n) throw new Error("range too large");
    const blocks: bigint[] = [];
    for (let b = from; b <= to; b++) blocks.push(b);
    return blocks;
  }, { attempts: 1, baseDelayMs: 0 });
  assert.deepEqual(out, Array.from({ length: 25 }, (_, i) => BigInt(i + 1)));
  assert.ok(asked.some(([f, t]) => f === 9n && t === 10n) && asked.some(([f, t]) => f === 11n && t === 12n), "the failing range was halved");
  await assert.rejects(fetchRangesBatched(1n, 4n, 2n, 2, async () => { throw new Error("nope"); }, { attempts: 1, baseDelayMs: 0 }), ReplayError);
});
