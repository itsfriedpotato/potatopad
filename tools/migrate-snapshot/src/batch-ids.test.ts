import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicClient, http, type PublicClient } from "viem";
import { checkedBatchFetch, isRateLimit } from "./lib.js";

/** A fake endpoint answering eth_chainId batches, with `mangle` applied to the answer array. */
const fake = (mangle: (a: Array<{ jsonrpc: string; id: unknown; result: string }>) => unknown) =>
  async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const reqs = JSON.parse(String(init!.body)) as Array<{ id: number; params: [{ data: string }] }>;
    const answers = reqs.map((r) => ({ jsonrpc: "2.0", id: r.id as unknown, result: r.params[0].data }));
    return new Response(JSON.stringify(mangle(answers)), { status: 200, headers: { "content-type": "application/json" } });
  };

async function three(fetchFn: (i: string | URL | Request, init?: RequestInit) => Promise<Response>) {
  const c = createPublicClient({ transport: http("http://batch.test", { retryCount: 0, batch: { batchSize: 50, wait: 0 }, fetchFn }) }) as PublicClient;
  const to = "0x0000000000000000000000000000000000000001" as const;
  return Promise.all(["0x01", "0x02", "0x03"].map((data) => c.call({ to, data: data as `0x${string}` }).then((r) => r.data)));
}

test("M1.10 audit (R9-25): honest batches, in any order, resolve each caller to its own answer", async () => {
  assert.deepEqual(await three(checkedBatchFetch(fake((a) => [...a].reverse()))), ["0x01", "0x02", "0x03"]);
});

test("M1.10 audit (R9-25): a batch answer with shifted, repeated, missing or null ids is refused; unchecked, viem misassigns or loses them", async () => {
  const cases = {
    shifted: fake((a) => a.map((x) => ({ ...x, id: (x.id as number) + 1000 }))),
    repeated: fake((a) => [a[0], a[0], a[2]]),
    missing: fake((a) => a.slice(0, 2)),
    null: fake((a) => [a[2], a[1], { ...a[0], id: null }]),
  };
  let misassigned = 0;
  for (const [name, f] of Object.entries(cases)) {
    await assert.rejects(three(checkedBatchFetch(f)), /BATCH_IDS/, name);
    // The same answers through the plain transport: wrong values, or a failure, but never refused for what it is.
    const plain = await three(f).catch((e: Error) => e);
    if (!(plain instanceof Error)) {
      if (JSON.stringify(plain) !== JSON.stringify(["0x01", "0x02", "0x03"])) misassigned++;
    } else assert.doesNotMatch(plain.message, /BATCH_IDS/, name);
  }
  assert.ok(misassigned >= 1, `the unchecked transport handed out ${misassigned} batches by position`);
});

test("M1.10 audit round 2 (L-2): a whole-batch rate-limit error still reads as a rate limit through the id check, so withRetry waits it out", async () => {
  const limited = async (): Promise<Response> =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "rate limit exceeded" } }), { status: 200, headers: { "content-type": "application/json" } });
  const e = await three(checkedBatchFetch(limited)).then(() => null, (x: unknown) => x);
  assert.ok(e !== null, "it must not resolve");
  assert.equal(isRateLimit(e), true);
});
