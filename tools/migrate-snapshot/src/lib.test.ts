import assert from "node:assert/strict";
import { test } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, getAddress, keccak256, type Address } from "viem";
import { applyTransfers, DEAD, fetchInChunks, parseExclusions, partition, ReplayError, safeMessage, ZERO } from "./lib.js";

const A = getAddress("0x00000000000000000000000000000000000000a1");
const B = getAddress("0x00000000000000000000000000000000000000b2");
const log = (from: Address, to: Address, value: bigint, blockNumber = 1n, logIndex = 0) => ({ from, to, value, blockNumber, logIndex });

test("mints credit, transfers move, burns to zero leave the ledger", () => {
  const ledger = new Map<Address, bigint>();
  applyTransfers(ledger, [log(ZERO, A, 100n, 1n), log(A, B, 30n, 2n), log(B, ZERO, 10n, 3n)]);
  assert.equal(ledger.get(A), 70n);
  assert.equal(ledger.get(B), 20n);
  assert.equal(ledger.get(ZERO), undefined);
});

test("out-of-order input is replayed in chain order", () => {
  const ledger = new Map<Address, bigint>();
  applyTransfers(ledger, [log(A, B, 30n, 2n, 0), log(ZERO, A, 100n, 1n, 5)]);
  assert.equal(ledger.get(B), 30n);
});

test("a negative balance is fatal", () => {
  assert.throws(() => applyTransfers(new Map(), [log(A, B, 1n)]), ReplayError);
});

test("partition splits, totals, drops zero balances and orders deterministically", () => {
  const ledger = new Map<Address, bigint>([[A, 5n], [B, 9n], [DEAD, 3n], [getAddress("0x00000000000000000000000000000000000000c3"), 0n]]);
  const p = partition(ledger, new Set([DEAD]));
  assert.deepEqual(p.included, [[B, 9n], [A, 5n]]);
  assert.deepEqual(p.excluded, [[DEAD, 3n]]);
  assert.equal(p.includedTotal, 14n);
  assert.equal(p.excludedTotal, 3n);
});

test("a malformed exclusion line is fatal and comments are kept", () => {
  assert.deepEqual(parseExclusions(`# header\n\n${A} # Tolly FeeLocker\n`), [[A, "Tolly FeeLocker"]]);
  assert.throws(() => parseExclusions("0x1234\n"), ReplayError);
});

test("the library's leaf is exactly R-2's double-hashed abi.encode", () => {
  const tree = StandardMerkleTree.of([[A, "7"], [B, "9"]], ["address", "uint256"]);
  const inner = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [A, 7n]));
  assert.equal(tree.leafHash([A, "7"]), keccak256(inner));
});

test("chunking covers every block once and halves a failing chunk until it fits", async () => {
  const seen: bigint[] = [];
  const out = await fetchInChunks(
    1n,
    20n,
    8n,
    async (from, to) => {
      if (to - from + 1n > 2n) throw new Error("range too large");
      const blocks: bigint[] = [];
      for (let b = from; b <= to; b++) {
        blocks.push(b);
        seen.push(b);
      }
      return blocks;
    },
    undefined,
    { attempts: 1, baseDelayMs: 0 },
  );
  assert.deepEqual(out, Array.from({ length: 20 }, (_, i) => BigInt(i + 1)));
  assert.equal(new Set(seen).size, 20);
});

test("a block that can never be fetched aborts instead of leaving a gap", async () => {
  await assert.rejects(
    fetchInChunks(1n, 4n, 2n, async () => { throw new Error("nope"); }, undefined, { attempts: 1, baseDelayMs: 0 }),
    ReplayError,
  );
});

test("an RPC URL with a key never survives into a printed message", () => {
  process.env.ARC_RPC_URL = "https://rpc.example/secretkey";
  const message = safeMessage(new Error("HTTP request failed. URL: https://rpc.example/secretkey body: https://other.example/k2"));
  assert.ok(!message.includes("secretkey") && !message.includes("k2"), message);
  delete process.env.ARC_RPC_URL;
});
