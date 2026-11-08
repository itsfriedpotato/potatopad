import assert from "node:assert/strict";
import { test } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { accountPool, applyLpCredits, applyTransfers, checkLogSet, checkLogsInRange, DEAD, fetchInChunks, isRateLimit, lpCredits, parseExclusions, partition, POOL_DUST_RAW, reconcileWithChain, ReplayError, safeMessage, SelfCheckError, tokenIdsForMints, touchedAddresses, withRetry, ZERO, type LpPosition } from "./lib.js";

const A = getAddress("0x00000000000000000000000000000000000000a1");
const B = getAddress("0x00000000000000000000000000000000000000b2");
const txOf = (blockNumber: bigint, logIndex: number): Hex => keccak256(toHex(`${blockNumber}:${logIndex}`));
const log = (from: Address, to: Address, value: bigint, blockNumber = 1n, logIndex = 0, transactionHash: Hex = txOf(blockNumber, logIndex)) => ({ from, to, value, blockNumber, logIndex, transactionHash });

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

test("a rate limit is waited out and never halves the chunk or uses up an attempt", async () => {
  const sizes: bigint[] = [];
  let limited = 0;
  const out = await fetchInChunks(
    1n,
    8n,
    8n,
    async (from, to) => {
      sizes.push(to - from + 1n);
      if (limited < 1) {
        limited++;
        throw Object.assign(new Error("Request exceeds defined limit."), { details: "rate limit exceeded" });
      }
      return [from];
    },
    undefined,
    { attempts: 1, baseDelayMs: 0 },
  );
  assert.deepEqual(out, [1n]);
  assert.deepEqual(sizes, [8n, 8n], "same range retried, not halved");
});

test("a provider using -32005 for an oversized range still halves", async () => {
  const oversized = Object.assign(new Error("Request exceeds defined limit."), { details: "query returned more than 10000 results" });
  assert.equal(isRateLimit(oversized), false);
  const sizes: bigint[] = [];
  await fetchInChunks(1n, 2n, 2n, async (from, to) => {
    sizes.push(to - from + 1n);
    if (to - from + 1n > 1n) throw oversized;
    return [];
  }, undefined, { attempts: 1, baseDelayMs: 0 });
  assert.deepEqual(sizes, [2n, 1n, 1n]);
});

test("a rate limit nested in an error's cause is recognised, and any other error is not", async () => {
  assert.equal(isRateLimit(Object.assign(new Error("HTTP request failed"), { cause: { status: 429 } })), true);
  assert.equal(isRateLimit(new Error("connection reset")), false);
  await assert.rejects(withRetry("x", async () => { throw new Error("connection reset"); }, 1, 0), ReplayError);
});

test("an RPC URL with a key never survives into a printed message", () => {
  process.env.ARC_RPC_URL = "https://rpc.example/secretkey";
  const message = safeMessage(new Error("HTTP request failed. URL: https://rpc.example/secretkey body: https://other.example/k2"));
  assert.ok(!message.includes("secretkey") && !message.includes("k2"), message);
  delete process.env.ARC_RPC_URL;
});

// ---- round 8 T15

const C = getAddress("0x00000000000000000000000000000000000000c3");
const POOL = getAddress("0x00000000000000000000000000000000000000d4");

test("T15: a dropped transfer between two holders passes the supply total but not the reconciliation", () => {
  const all = [log(ZERO, A, 100n, 1n), log(ZERO, B, 50n, 1n, 1), log(A, B, 30n, 2n)];
  const chain = new Map<Address, bigint>();
  applyTransfers(chain, all);
  const dropped = new Map<Address, bigint>();
  applyTransfers(dropped, [all[0], all[1]]);
  const total = (m: Map<Address, bigint>) => [...m.values()].reduce((s, v) => s + v, 0n);
  assert.equal(total(dropped), total(chain), "the old check: the supply total can't see it");
  const mismatches = reconcileWithChain(dropped, chain, touchedAddresses(all));
  assert.deepEqual(mismatches.map((m) => m.address).sort(), [A, B].sort());
});

test("T15: a repeated log is refused by transaction and log index, and so is a second log at the same place", () => {
  const once = log(A, B, 1n, 5n, 3);
  assert.doesNotThrow(() => checkLogSet([once, log(A, B, 1n, 5n, 4)]));
  assert.throws(() => checkLogSet([once, { ...once }]), /DUPLICATE_LOG/);
  assert.throws(() => checkLogSet([once, { ...once, transactionHash: txOf(9n, 9) }]), /DUPLICATE_LOG: two different logs/);
  assert.throws(() => checkLogSet([{ ...once, transactionHash: "0x" as Hex }]), /no transaction hash/);
});

test("T15: a repeated mint passes the replay's own checks, and the reconciliation catches it", () => {
  const mint = log(ZERO, A, 10n, 1n);
  const replay = new Map<Address, bigint>();
  applyTransfers(replay, [mint, { ...mint, logIndex: 1, transactionHash: txOf(1n, 1) }]);
  assert.deepEqual(reconcileWithChain(replay, new Map([[A, 10n]]), [A]), [{ address: A, replayed: 20n, onChain: 10n }]);
  assert.throws(() => reconcileWithChain(replay, new Map(), [A]), ReplayError);
});

test("T15: a log outside the range asked for, or a removed one, is refused", () => {
  assert.doesNotThrow(() => checkLogsInRange([{ blockNumber: 5n }], 5n, 9n));
  assert.throws(() => checkLogsInRange([{ blockNumber: 10n }], 5n, 9n), ReplayError);
  assert.throws(() => checkLogsInRange([{ blockNumber: null }], 5n, 9n), ReplayError);
  assert.throws(() => checkLogsInRange([{ blockNumber: 6n, removed: true }], 5n, 9n), ReplayError);
});

test("T15: touchedAddresses keeps addresses the replay leaves at zero, and never the zero address", () => {
  assert.deepEqual(touchedAddresses([log(ZERO, A, 5n), log(A, B, 5n, 2n)]), [A, B].sort());
});

const pos = (tokenId: bigint, owner: Address, amount: bigint, ownerExcluded = false): LpPosition => ({ tokenId, owner, amount, ownerExcluded });

test("T15: the pool's balance must be its positions, its protocol fees and dust, or a stated amount", () => {
  const positions = [pos(1n, C, 900n, true), pos(2n, A, 80n), pos(3n, B, 15n)];
  assert.equal(accountPool({ poolBalance: 1_000n, positions, protocolFees: 5n }).unexplained, 0n);
  assert.equal(accountPool({ poolBalance: 1_000n + POOL_DUST_RAW, positions, protocolFees: 5n }).unexplained, POOL_DUST_RAW);
  assert.throws(() => accountPool({ poolBalance: 1_001n + POOL_DUST_RAW, positions, protocolFees: 5n }), /POOL_UNEXPLAINED/);
  assert.equal(accountPool({ poolBalance: 1_001n + POOL_DUST_RAW, positions, protocolFees: 5n, ackUnexplained: 1n + POOL_DUST_RAW }).unexplained, 1n + POOL_DUST_RAW);
  assert.throws(() => accountPool({ poolBalance: 1_001n + POOL_DUST_RAW, positions, protocolFees: 5n, ackUnexplained: 1n }), /POOL_UNEXPLAINED/);
  assert.throws(() => accountPool({ poolBalance: 999n, positions, protocolFees: 5n }), SelfCheckError);
});

test("T15: credits go only to owners that aren't excluded, summed per owner, and move out of the pool's balance", () => {
  const credits = lpCredits([pos(1n, C, 900n, true), pos(2n, A, 80n), pos(4n, A, 20n), pos(3n, B, 15n), pos(5n, B, 0n)]);
  assert.deepEqual(credits, [[A, 100n], [B, 15n]]);
  const ledger = new Map<Address, bigint>([[POOL, 1_000n], [A, 7n]]);
  assert.equal(applyLpCredits(ledger, POOL, credits), 115n);
  assert.deepEqual([ledger.get(POOL), ledger.get(A), ledger.get(B)], [885n, 107n, 15n]);
  const sum = [...ledger.values()].reduce((s, v) => s + v, 0n);
  assert.equal(sum, 1_007n, "moving credits keeps the ledger's total, so the supply check still holds");
  assert.throws(() => applyLpCredits(new Map([[POOL, 10n]]), POOL, credits), SelfCheckError);
});

test("T15: each manager Mint is matched to the IncreaseLiquidity after it in its transaction, and an unmatched one is refused", () => {
  const T1 = txOf(1n, 0);
  const T2 = txOf(2n, 0);
  const NPM = getAddress("0x00000000000000000000000000000000000000e5");
  const receipts = new Map([
    [T1.toLowerCase(), [{ address: NPM, logIndex: 4, tokenId: 7n }, { address: NPM, logIndex: 9, tokenId: 8n }]],
    [T2.toLowerCase(), [{ address: NPM, logIndex: 1, tokenId: 9n }]],
  ]);
  assert.deepEqual(tokenIdsForMints([{ transactionHash: T1, logIndex: 2 }, { transactionHash: T1, logIndex: 6 }, { transactionHash: T2, logIndex: 0 }], receipts), [7n, 8n, 9n]);
  assert.deepEqual(tokenIdsForMints([{ transactionHash: T1, logIndex: 2 }, { transactionHash: T1, logIndex: 3 }], receipts), [7n], "an increase on an existing position names it once");
  assert.throws(() => tokenIdsForMints([{ transactionHash: T1, logIndex: 10 }], receipts), /no IncreaseLiquidity/);
  assert.throws(() => tokenIdsForMints([{ transactionHash: txOf(3n, 0), logIndex: 0 }], receipts), /no receipt/);
});