import assert from "node:assert/strict";
import { test } from "node:test";
import { BaseError, ExecutionRevertedError, HttpRequestError, getAddress } from "viem";
import { ownerOrBurned, ReplayError } from "./lib.js";

// M1.8: the rehearsal's two snapshots at the same block disagreed on the pool by 52.8M KAIRO. A transient failure of ownerOf, then of
// positions, read as "burned", and the position was dropped without a word.
const OWNER = getAddress("0x00000000000000000000000000000000000000aa");
const revert = () => new BaseError("ownerOf reverted", { cause: new ExecutionRevertedError({ message: "execution reverted: ERC721: invalid token ID" }) });
const http = (status: number) => new HttpRequestError({ url: "http://127.0.0.1:1/x", status });
/** Fails `failures` times with `make()`, then answers `value`. */
const flaky = <T>(failures: number, make: () => Error, value: T) => {
  let calls = 0;
  return async () => {
    calls++;
    if (calls <= failures) throw make();
    return value;
  };
};

test("a 503 on ownerOf, with positions also failing, is retried, not read as burned", async () => {
  assert.equal(await ownerOrBurned(7n, flaky(1, () => http(503), OWNER), flaky(99, () => http(503), null)), OWNER);
});

test("a rate limit on ownerOf is waited out, not read as burned", async () => {
  assert.equal(await ownerOrBurned(7n, flaky(1, () => http(429), OWNER), flaky(99, () => http(429), null)), OWNER);
});

test("an endpoint that keeps failing stops the run, it never drops the position", async () => {
  await assert.rejects(ownerOrBurned(7n, flaky(99, () => http(503), OWNER), flaky(99, () => http(503), null)), ReplayError);
});

test("ownerOf and positions both reverting is a burned position", async () => {
  assert.equal(await ownerOrBurned(7n, flaky(99, revert, OWNER), flaky(99, revert, null)), null);
});

test("ownerOf reverting while the position exists stops the run", async () => {
  await assert.rejects(ownerOrBurned(7n, flaky(99, revert, OWNER), async () => [1n]), ReplayError);
});

test("ownerOf reverting, then positions failing on the endpoint, stops the run", async () => {
  await assert.rejects(ownerOrBurned(7n, flaky(99, revert, OWNER), flaky(99, () => http(503), null)), ReplayError);
});
