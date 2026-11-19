import assert from "node:assert/strict";
import { test } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { applyLpCredits, checkLogSet, checkLogsInRange, fetchTransferLogs, isRevert, lpCredits, ownerOrBurned, partition, ReplayError, SelfCheckError, ZERO, type LpPosition, type TransferLike } from "./lib.js";

// R9-35: the snapshot's -32603 rule, its log-range and duplicate-log checks, and LP credit application, each pinned.
const A = getAddress("0x00000000000000000000000000000000000000a1");
const B = getAddress("0x00000000000000000000000000000000000000b2");
const POOL = getAddress("0x00000000000000000000000000000000000000d4");
const LOCKER = getAddress("0x00000000000000000000000000000000000000e5");
const OWNER = getAddress("0x00000000000000000000000000000000000000aa");
const txOf = (b: bigint, i: number): Hex => keccak256(toHex(`${b}:${i}`));

// ---- -32603 (lib.ts isRevert)

/** What viem's getContractError builds from a JSON-RPC -32603 with a message: a "revert" whose cause is the endpoint's error. */
const internalAsRevert = () => Object.assign(new Error("The contract function reverted"), { name: "ContractFunctionRevertedError", cause: Object.assign(new Error("upstream request timed out"), { name: "InternalRpcError", code: -32603 }) });

test("R9-35: a revert that wraps a JSON-RPC -32603 is an endpoint failure, at any depth, by code or by name", () => {
  assert.equal(isRevert(Object.assign(new Error("x"), { name: "ExecutionRevertedError" })), true, "a plain revert is a revert");
  assert.equal(isRevert(internalAsRevert()), false);
  assert.equal(isRevert({ name: "ContractFunctionRevertedError", cause: { name: "CallExecutionError", cause: { code: -32603 } } }), false, "by code, two causes down");
  assert.equal(isRevert({ name: "RawContractError", cause: { name: "InternalRpcError" } }), false, "by name alone");
  assert.equal(isRevert({ name: "HttpRequestError", status: 503 }), false, "a 503 is not a revert");
});

test("R9-35: a 503 surfacing as -32603 on ownerOf and positions stops the run; it never drops the LP position as burned", async () => {
  await assert.rejects(ownerOrBurned(7n, async () => { throw internalAsRevert(); }, async () => { throw internalAsRevert(); }), ReplayError);
  // ownerOf reverts for real, positions fails on the endpoint: still not burned.
  const revert = Object.assign(new Error("ERC721: invalid token ID"), { name: "ExecutionRevertedError" });
  await assert.rejects(ownerOrBurned(7n, async () => { throw revert; }, async () => { throw internalAsRevert(); }), ReplayError);
  // A -32603 once, then the answer: the owner, not null.
  let n = 0;
  assert.equal(await ownerOrBurned(7n, async () => { if (n++ === 0) throw internalAsRevert(); return OWNER; }, async () => { throw revert; }), OWNER);
});

// ---- the log-range and duplicate-log checks, and their wiring into the replay's fetch

const log = (blockNumber: bigint, logIndex: number, transactionHash: Hex = txOf(blockNumber, logIndex)): TransferLike & { removed?: boolean } => ({ from: ZERO, to: A, value: 1n, blockNumber, logIndex, transactionHash });

test("R9-35: the range check takes both ends and nothing outside them", () => {
  assert.doesNotThrow(() => checkLogsInRange([{ blockNumber: 5n }, { blockNumber: 9n }], 5n, 9n));
  assert.throws(() => checkLogsInRange([{ blockNumber: 4n }], 5n, 9n), /block 4 for blocks 5..9/);
  assert.throws(() => checkLogsInRange([{ blockNumber: 10n }], 5n, 9n), /block 10 for blocks 5..9/);
  assert.doesNotThrow(() => checkLogsInRange([{ blockNumber: 6n, removed: false }], 5n, 9n));
});

test("R9-35: a repeated log is caught whatever the case of its transaction hash", () => {
  const one = log(5n, 3);
  assert.throws(() => checkLogSet([one, { ...one, transactionHash: one.transactionHash.toUpperCase().replace("0X", "0x") as Hex }]), /DUPLICATE_LOG: transaction/);
});

test("R9-35: the replay's fetch range-checks every chunk and refuses a log repeated across two chunks", async () => {
  const map = (l: TransferLike) => l;
  // An endpoint that answers block 3's chunk with a log from block 12.
  await assert.rejects(fetchTransferLogs(async (from) => (from === 1n ? [log(12n, 0)] : []), map, 1n, 20n, 10n, 2, { attempts: 1, baseDelayMs: 0 }), /block 12 for blocks/);
  // The same transfer, by transaction and log index, returned in two chunks (each copy inside its chunk's range).
  const twice = async (from: bigint, to: bigint) => [log(10n, 0, txOf(1n, 1)), log(11n, 0, txOf(1n, 1))].filter((l) => l.blockNumber >= from && l.blockNumber <= to);
  await assert.rejects(fetchTransferLogs(twice, (l) => ({ ...l, logIndex: 0 }), 1n, 20n, 10n, 2, { attempts: 1, baseDelayMs: 0 }), /DUPLICATE_LOG: transaction/);
  // A good endpoint: every log once, in block order.
  const good = async (from: bigint, to: bigint) => [log(2n, 0), log(10n, 1), log(11n, 0), log(20n, 4)].filter((l) => l.blockNumber >= from && l.blockNumber <= to);
  assert.deepEqual((await fetchTransferLogs(good, map, 1n, 20n, 10n, 2)).map((l) => l.blockNumber), [2n, 10n, 11n, 20n]);
});

// ---- LP credit application

const pos = (tokenId: bigint, owner: Address, amount: bigint, ownerExcluded = false): LpPosition => ({ tokenId, owner, amount, ownerExcluded });

test("R9-35: an LP credit lands on its owner's own leaf, as wallet plus position, and the leaf's proof verifies", () => {
  const ledger = new Map<Address, bigint>([[POOL, 1_000n], [A, 7n], [B, 3n]]);
  const credits = lpCredits([pos(1n, LOCKER, 800n, true), pos(2n, A, 90n), pos(3n, B, 10n)]);
  applyLpCredits(ledger, POOL, credits);
  const p = partition(ledger, new Set([POOL, LOCKER]));
  assert.deepEqual(p.included, [[A, 97n], [B, 13n]], "A is 7 + 90 and B is 3 + 10, each on its own leaf");
  assert.deepEqual(p.excluded, [[POOL, 900n]], "the pool keeps the locker's 800 and loses exactly the 100 credited");
  assert.equal(p.includedTotal + p.excludedTotal, 1_010n, "the whole ledger, so the supply check still holds");
  const tree = StandardMerkleTree.of(p.included.map(([a, v]) => [a, v.toString()]), ["address", "uint256"]);
  assert.ok(StandardMerkleTree.verify(tree.root, ["address", "uint256"], [A, "97"], tree.getProof([A, "97"])));
});

test("R9-35: an excluded owner's position is never credited; a credit to the pool or the zero address is refused; credits past the pool are refused", () => {
  assert.deepEqual(lpCredits([pos(1n, LOCKER, 800n, true)]), [], "the locker's position stays out with the pool");
  assert.throws(() => applyLpCredits(new Map([[POOL, 10n]]), POOL, [[POOL, 1n]]), /can't be/);
  assert.throws(() => applyLpCredits(new Map([[POOL, 10n]]), POOL, [[ZERO, 1n]]), /can't be/);
  assert.throws(() => applyLpCredits(new Map([[POOL, 10n]]), POOL, [[A, 11n]]), SelfCheckError);
  // Handled per the code: a credit handed to an excluded address directly moves to it and stays excluded, the total unchanged.
  const ledger = new Map<Address, bigint>([[POOL, 10n]]);
  applyLpCredits(ledger, POOL, [[LOCKER, 4n]]);
  const p = partition(ledger, new Set([POOL, LOCKER]));
  assert.deepEqual([p.included, p.excludedTotal], [[], 10n]);
});
