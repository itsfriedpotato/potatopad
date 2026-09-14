import test from "node:test";
import assert from "node:assert/strict";
import { failureInfo } from "./failure.mjs";
import { RpcError } from "../lib/rpc.mjs";
import { Monitor } from "./monitoring.mjs";

test("failure classification traverses bounded causes without exporting credential-bearing error fields", () => {
  const rpc = new RpcError(
    "https://user:secret@example.test/private-key",
    -32603,
    { authorization: "secret" },
  );
  rpc.exhausted = true;
  const wrapped = new Error("Discovery unavailable", { cause: rpc });
  assert.deepEqual(failureInfo(wrapped), {
    failureKind: "rpc",
    rpcCode: -32603,
    retriesExhausted: true,
  });
  assert.ok(!JSON.stringify(failureInfo(wrapped)).includes("secret"));
  rpc.code = Infinity;
  assert.equal(failureInfo(wrapped).rpcCode, null);
  const cycle = new Error("secret");
  cycle.cause = cycle;
  assert.deepEqual(failureInfo(cycle), { failureKind: "worker" });
  let deep = rpc;
  for (let i = 0; i < 9; i++) deep = new Error("secret", { cause: deep });
  assert.deepEqual(failureInfo(deep), { failureKind: "worker" });
  assert.deepEqual(failureInfo("secret"), { failureKind: "worker" });
});

test("monitor records safe failure category for nested pass and health-probe errors", async () => {
  for (const health of [false, true]) {
    const records = [];
    const store = {
      pool: {
        query: async (_sql, args) => {
          records.push(args);
          return { rows: [] };
        },
      },
    };
    const rpc = new RpcError("https://secret@example.test/key", -32005, {
      key: "secret",
    });
    rpc.exhausted = true;
    const monitor = new Monitor(
      store,
      { chainId: 5042, buildId: "audit", endpointAlias: "fixture" },
      "planner",
    );
    await assert.rejects(
      monitor.run(
        async () => {
          throw new Error("Discovery unavailable", { cause: rpc });
        },
        undefined,
        health
          ? {
              send: async () => {
                throw rpc;
              },
            }
          : undefined,
      ),
    );
    const final = records.at(-1);
    assert.equal(final[4], health ? "rpc-unavailable" : "failed");
    assert.equal(final[5].failureKind, "rpc");
    assert.equal(final[5].rpcCode, -32005);
    assert.equal(final[5].retriesExhausted, true);
    assert.ok(!JSON.stringify(records).includes("secret"));
  }
});

test("actual observed keeper preserves discovery RPC cause without advancing completion", async () => {
  const { Rpc } = await import("../lib/rpc.mjs");
  const { runKeeper } = await import("../keeper.mjs");
  const original = Rpc.prototype.send,
    oldUrl = process.env.ARC_RPC_URL;
  const rpcError = new RpcError("https://secret@example.test", -32603, {
    secret: "hidden",
  });
  rpcError.exhausted = true;
  let completed = false;
  process.env.ARC_RPC_URL = "http://fixture.invalid";
  Rpc.prototype.send = async function (method) {
    if (method === "eth_call") throw rpcError;
    if (method === "eth_blockNumber") return "0xa";
    if (method === "eth_chainId") return "0x13b2";
    if (method === "eth_gasPrice") return "0x1";
    if (method === "eth_getCode") return "0x6000";
    if (method === "eth_getBlockByNumber")
      return {
        number: "0xa",
        timestamp: "0x1",
        gasLimit: "0xffffff",
        gasUsed: "0x0",
        baseFeePerGas: "0x1",
      };
    throw Error("Unexpected fixture request " + method);
  };
  try {
    await assert.rejects(
      runKeeper({
        argv: ["--at-block", "10"],
        initialState: {},
        observer: {
          complete: async () => {
            completed = true;
          },
        },
      }),
      (e) => {
        assert.match(e.message, /Discovery unavailable/);
        assert.equal(e.cause, rpcError);
        assert.deepEqual(failureInfo(e), {
          failureKind: "rpc",
          rpcCode: -32603,
          retriesExhausted: true,
        });
        return true;
      },
    );
    assert.equal(completed, false);
  } finally {
    Rpc.prototype.send = original;
    if (oldUrl === undefined) delete process.env.ARC_RPC_URL;
    else process.env.ARC_RPC_URL = oldUrl;
  }
});
