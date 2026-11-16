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

// Tools audit round 2, L-1: viem's getContractError turns a JSON-RPC -32603 ("internal error") with a message into a
// ContractFunctionRevertedError, so a timed-out upstream read as a revert, and the position as burned. Reproduced through a real
// viem client against a loopback endpoint that answers every eth_call with -32603.
import { createServer } from "node:http";
import { createPublicClient, http as viemHttp, parseAbi } from "viem";

test("a JSON-RPC -32603 from the endpoint is retried and stops the run; it is never a revert", async () => {
  let calls = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body) as { id: number; method: string };
      calls++;
      const answer = msg.method === "eth_chainId" ? { jsonrpc: "2.0", id: msg.id, result: "0x1" } : { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "upstream request timed out" } };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    const client = createPublicClient({ transport: viemHttp(`http://127.0.0.1:${port}`, { retryCount: 0 }) });
    const NPM = parseAbi(["function ownerOf(uint256) view returns (address)", "function positions(uint256) view returns (uint96)"]);
    const npm = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
    const read = (functionName: "ownerOf" | "positions") => () => client.readContract({ address: npm, abi: NPM, functionName, args: [7n] }) as Promise<never>;
    await assert.rejects(ownerOrBurned(7n, read("ownerOf"), read("positions")), ReplayError);
    assert.ok(calls >= 4, `ownerOf was retried (${calls} requests)`);
  } finally {
    server.close();
  }
});

test("a real revert (JSON-RPC code 3) through a viem client, on both reads, is still a burned position", async () => {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body) as { id: number; method: string };
      const answer = msg.method === "eth_chainId" ? { jsonrpc: "2.0", id: msg.id, result: "0x1" } : { jsonrpc: "2.0", id: msg.id, error: { code: 3, message: "execution reverted: ERC721: invalid token ID", data: "0x08c379a00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001b4552433732313a20696e76616c696420746f6b656e2049440000000000000000" } };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    const client = createPublicClient({ transport: viemHttp(`http://127.0.0.1:${port}`, { retryCount: 0 }) });
    const NPM = parseAbi(["function ownerOf(uint256) view returns (address)", "function positions(uint256) view returns (uint96)"]);
    const npm = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
    const read = (functionName: "ownerOf" | "positions") => () => client.readContract({ address: npm, abi: NPM, functionName, args: [7n] }) as Promise<never>;
    assert.equal(await ownerOrBurned(7n, read("ownerOf"), read("positions")), null);
  } finally {
    server.close();
  }
});
