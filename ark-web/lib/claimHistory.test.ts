import test from "node:test";
import assert from "node:assert/strict";
import { readClaimedTo, CLAIMED_TOPIC } from "./payouts";
import { ARC, PORTAL_DEPLOY_BLOCKS } from "./arc";
test("claim history withholds failed incremental reads and resets sums on a reorg", async () => {
  const [portal, floor] = Object.entries(PORTAL_DEPLOY_BLOCKS)[0];
  const oldFetch = globalThis.fetch,
    old = process.env.FEE_HISTORY_CONFIRMATIONS;
  process.env.FEE_HISTORY_CONFIRMATIONS = "1";
  let head = floor + 2n,
    blockHash = "0x" + "1".repeat(64),
    amount = 7n,
    fail = false;
  const vault = "0x" + "7".repeat(40),
    who = "0x" + "8".repeat(40),
    token = "0x" + "9".repeat(40);
  const word = (s: string) => "0x" + s.replace(/^0x/, "").padStart(64, "0");
  globalThis.fetch = async (_url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    let result: unknown;
    if (method === "eth_blockNumber") result = "0x" + head.toString(16);
    else if (method === "eth_getCode")
      result = BigInt(params[1]) === floor ? "0x" : "0x01";
    else if (method === "eth_getBlockByNumber") result = { hash: blockHash };
    else if (method === "eth_getLogs") {
      if (fail) throw new Error("RPC unavailable");
      result = [
        {
          topics: [CLAIMED_TOPIC, word(who), word(ARC.USDC)],
          data: word(amount.toString(16)),
          transactionHash: "tx",
        },
      ];
    } else throw new Error("Unexpected " + method);
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  };
  try {
    const input = {
      vault,
      who,
      portal,
      quote: ARC.USDC,
      token,
      splitter: true,
    };
    assert.equal((await readClaimedTo(input))?.usdc6, 7n);
    head++;
    fail = true;
    assert.equal(
      await readClaimedTo(input),
      null,
      "old cached total is not shown as current",
    );
    fail = false;
    blockHash = "0x" + "2".repeat(64);
    amount = 3n;
    assert.equal(
      (await readClaimedTo(input))?.usdc6,
      3n,
      "orphaned withdrawals are removed",
    );
    delete process.env.FEE_HISTORY_CONFIRMATIONS;
    assert.equal(await readClaimedTo(input), null);
  } finally {
    globalThis.fetch = oldFetch;
    if (old === undefined) delete process.env.FEE_HISTORY_CONFIRMATIONS;
    else process.env.FEE_HISTORY_CONFIRMATIONS = old;
  }
});
