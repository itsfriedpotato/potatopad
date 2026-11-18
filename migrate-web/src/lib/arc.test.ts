import { afterEach, expect, test, vi } from "vitest";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, multicall3Abi, parseAbi, type Hex } from "viem";
import * as arc from "./arc";

const RPC = "http://127.0.0.1:1/rpc";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A fake RPC: records every JSON-RPC call; eth_call to Multicall3 answers each aggregate3 entry with uint256 7. */
function fakeRpc(status = 200) {
  const calls: Array<{ method: string; to?: string; subcalls?: number }> = [];
  globalThis.fetch = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    if (status !== 200) return new Response("Too Many Requests", { status });
    const body = JSON.parse(String(init?.body));
    const one = (r: { id: number; method: string; params: Array<{ to?: string; data?: Hex }> }) => {
      if (r.method === "eth_chainId") return (calls.push({ method: r.method }), { jsonrpc: "2.0", id: r.id, result: "0x13b2" });
      if (r.method === "eth_call") {
        const { to, data } = r.params[0];
        const d = decodeFunctionData({ abi: multicall3Abi, data: data! });
        const entries = d.args[0] as readonly unknown[];
        calls.push({ method: r.method, to: to?.toLowerCase(), subcalls: entries.length });
        const result = encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: entries.map(() => ({ success: true, returnData: encodeAbiParameters([{ type: "uint256" }], [7n]) })) } as never);
        return { jsonrpc: "2.0", id: r.id, result };
      }
      calls.push({ method: r.method });
      return { jsonrpc: "2.0", id: r.id, result: "0x1" };
    };
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

test("R9-18: the read client batches concurrent reads into one Multicall3 call at the canonical address", async () => {
  expect(arc.MULTICALL3).toBe("0xcA11bde05977b3631167028862bE2a173976CA11");
  expect(arc.arcChain(RPC).contracts?.multicall3?.address).toBe(arc.MULTICALL3);
  const calls = fakeRpc();
  const client = arc.readClient(RPC);
  const abi = parseAbi(["function a() view returns (uint256)", "function b() view returns (uint256)", "function c() view returns (uint256)"]);
  const target = "0x3333333333333333333333333333333333333333";
  const out = await Promise.all((["a", "b", "c"] as const).map((functionName) => client.readContract({ address: target, abi, functionName })));
  expect(out).toEqual([7n, 7n, 7n]);
  const ethCalls = calls.filter((c) => c.method === "eth_call");
  expect(ethCalls).toEqual([{ method: "eth_call", to: arc.MULTICALL3.toLowerCase(), subcalls: 3 }]);
});

test("R9-18: an HTTP 429 is recorded, so the page can back off, and is taken once", async () => {
  fakeRpc(429);
  arc.takeRateLimited();
  const client = arc.readClient(RPC);
  await expect(client.getBlockNumber({ cacheTime: 0 })).rejects.toThrow();
  expect(arc.takeRateLimited()).toBe(true);
  expect(arc.takeRateLimited()).toBe(false);
}, 20_000);

test("R9-18: Multicall3 must have code on the RPC's chain, checked at load", async () => {
  const withCode = { getCode: async () => "0x6080" } as never;
  const without = { getCode: async () => undefined } as never;
  expect(await arc.multicallProblem(withCode)).toBeNull();
  expect(await arc.multicallProblem(without)).toMatch(/Multicall3 has no code at 0xcA11bde05977b3631167028862bE2a173976CA11/);
});
