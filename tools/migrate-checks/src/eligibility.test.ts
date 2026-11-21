/**
 * HH3 (C1): the eligibility tree, the checkpoint file's checks and the Safe's addEligibilityRoot call.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, keccak256, toEventSelector, type Address, type Hex } from "viem";
import { addEligibilityRootData, checkAddRootCall, checkCheckpointAgainstChain, checkCheckpointCoversSnapshot, checkNoQuotaRises, checkpointEntry, ELIGIBILITY_TAG, EligibilityRefused, eligibilityLeaf, eligibilityProofVerifies, eligibilityRootOf, lateAvailable, lateLimitOf, lateTotalOf, parseCheckpoint, saleProblem } from "./eligibility.js";
import type { SafeTx } from "./safe-tx.js";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const code = (c: string) => (e: unknown) => e instanceof EligibilityRefused && e.code === c;
const MIG = a(0x1111);
const TOKEN = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");

test("HH3: the tag and a leaf are the contract's, byte for byte (computed independently with cast)", () => {
  // cast keccak "ArgusMigration.eligibility.v1"
  assert.equal(ELIGIBILITY_TAG, "0x33224ded059dbc20dac4030a383bac790190e189e393af375a1554b4c1fdb7d3");
  // cast keccak $(cast keccak $(cast abi-encode "f(bytes32,uint256,address,uint256)" <tag> 2 0x50Cb...5c57 52556327410000000000000000))
  assert.equal(eligibilityLeaf(2n, getAddress("0x50Cb023F47433D4089949c44DB29cE5348585c57"), 52_556_327_410_000_000_000_000_000n), "0x44568a4ab8251de6aa74889692de83c854bfb73f1dec4d4298be926293c4c887");
});

/** A tree and its proofs, built the slow way (every sibling path from the array layout) so the test isn't the code under test. */
function build(entries: Array<{ address: Address; amount: bigint }>, rootIndex: bigint) {
  const byValue = (x: Hex, y: Hex) => (BigInt(x) < BigInt(y) ? -1 : BigInt(x) > BigInt(y) ? 1 : 0);
  const leaves = entries.map((e) => ({ e, leaf: eligibilityLeaf(rootIndex, e.address, e.amount) })).sort((x, y) => byValue(x.leaf, y.leaf));
  const n = leaves.length;
  const tree: Hex[] = new Array(2 * n - 1);
  leaves.forEach((l, i) => (tree[tree.length - 1 - i] = l.leaf));
  const pair = (x: Hex, y: Hex): Hex => {
    const [p, q] = [x, y].sort(byValue);
    return keccak256(`0x${p.slice(2)}${q.slice(2)}` as Hex);
  };
  for (let i = tree.length - 1 - n; i >= 0; i--) tree[i] = pair(tree[2 * i + 1], tree[2 * i + 2]);
  const proofOf = (leaf: Hex): Hex[] => {
    let i = tree.indexOf(leaf);
    const out: Hex[] = [];
    while (i > 0) {
      out.push(tree[i % 2 === 1 ? i + 1 : i - 1]);
      i = Math.floor((i - 1) / 2);
    }
    return out;
  };
  return { root: tree[0], accounts: entries.map((e) => ({ address: e.address, amount: e.amount.toString(), proof: proofOf(eligibilityLeaf(rootIndex, e.address, e.amount)) })) };
}

const ENTRIES = [
  { address: a(0xa1), amount: 1_000n },
  { address: a(0xa2), amount: 0n },
  { address: a(0xa3), amount: 250n },
  { address: a(0xa4), amount: 7n },
  { address: a(0xa5), amount: 0n },
];

function file(o: Record<string, unknown> = {}, rootIndex = 0n, entries = ENTRIES) {
  const t = build(entries, rootIndex);
  return JSON.stringify({ chainId: 5042, token: TOKEN, migration: MIG, rootIndex: Number(rootIndex), checkpointBlock: 200, checkpointBlockHash: `0x${"cd".repeat(32)}`, snapshotRoot: `0x${"ab".repeat(32)}`, snapshotBlock: 100, windowStart: "200", saleTx: `0x${"5e".repeat(32)}`, saleFirstLogIndex: 4, eligibilityTag: ELIGIBILITY_TAG, root: t.root, accounts: t.accounts, ...o });
}

test("HH3: a whole checkpoint parses, its root rebuilds, and zero leaves are kept", () => {
  const c = parseCheckpoint(file());
  assert.equal(c.accounts.length, 5);
  assert.equal(c.accounts.filter((x) => x.amount === 0n).length, 2);
  assert.equal(BigInt(eligibilityRootOf(c.accounts, 0n)), BigInt(c.root));
  for (const x of c.accounts) assert.ok(eligibilityProofVerifies(c.root, eligibilityLeaf(0n, x.address, x.amount), x.proof));
  assert.deepEqual(checkpointEntry(c, a(0xa3)), { amount: 250n, proof: c.accounts[2].proof });
  assert.equal(checkpointEntry(c, a(0xbeef)), null);
  // A single-account tree is its leaf, as OpenZeppelin's.
  assert.equal(eligibilityRootOf([{ address: a(1), amount: 5n }], 3n), eligibilityLeaf(3n, a(1), 5n));
});

test("HH3: a tampered checkpoint is refused by name", () => {
  const good = JSON.parse(file());
  const edit = (f: (o: Record<string, any>) => void) => {
    const o = JSON.parse(JSON.stringify(good));
    f(o);
    return JSON.stringify(o);
  };
  assert.throws(() => parseCheckpoint(edit((o) => (o.accounts[0].amount = "999"))), code("CHECKPOINT_ROOT"), "an amount raised");
  assert.throws(() => parseCheckpoint(edit((o) => o.accounts.splice(1, 1))), code("CHECKPOINT_ROOT"), "a leaf deleted");
  assert.throws(() => parseCheckpoint(edit((o) => (o.accounts[0].proof = o.accounts[1].proof))), code("CHECKPOINT_PROOF"), "a wrong proof");
  assert.throws(() => parseCheckpoint(edit((o) => o.accounts.push(o.accounts[0]))), code("CHECKPOINT_ACCOUNTS"), "an account twice");
  assert.throws(() => parseCheckpoint(edit((o) => (o.eligibilityTag = `0x${"00".repeat(32)}`))), code("CHECKPOINT_FILE"), "another tag");
  assert.throws(() => parseCheckpoint(edit((o) => (o.rootIndex = 1))), code("CHECKPOINT_ROOT"), "the index changed: the leaves hash index 0");
  assert.throws(() => parseCheckpoint(edit((o) => (o.rootIndex = 8))), code("CHECKPOINT_INDEX"));
  assert.throws(() => parseCheckpoint(edit((o) => (o.checkpointBlock = 99))), code("CHECKPOINT_BLOCK"));
  assert.throws(() => parseCheckpoint(edit((o) => (o.accounts[0].amount = "-1"))), code("CHECKPOINT_FILE"));
  assert.throws(() => parseCheckpoint(edit((o) => (o.accounts[0].amount = 1.5))), code("CHECKPOINT_FILE"));
  assert.throws(() => parseCheckpoint(`{"root":"0x${"11".repeat(32)}","root":"0x${"22".repeat(32)}"}`), code("CHECKPOINT_FILE"), "a repeated key");
  assert.throws(() => parseCheckpoint("nope"), code("CHECKPOINT_FILE"));
});

test("HH3: the checkpoint is held to the migration's chain, address, token, snapshot and (once uploaded) on-chain root", () => {
  const c = parseCheckpoint(file());
  const facts = { chainId: 5042, migration: MIG, oldToken: TOKEN, merkleRoot: `0x${"ab".repeat(32)}` as Hex, snapshotBlock: 100n };
  assert.doesNotThrow(() => checkCheckpointAgainstChain(c, facts));
  assert.doesNotThrow(() => checkCheckpointAgainstChain(c, { ...facts, onChain: { root: c.root, checkpointBlock: 200n } }));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, chainId: 1 }), code("CHECKPOINT_CHAIN"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, migration: a(2) }), code("CHECKPOINT_MIGRATION"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, oldToken: a(3) }), code("CHECKPOINT_TOKEN"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, merkleRoot: `0x${"ac".repeat(32)}` }), code("CHECKPOINT_SNAPSHOT"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, snapshotBlock: 101n }), code("CHECKPOINT_SNAPSHOT"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, onChain: { root: `0x${"11".repeat(32)}`, checkpointBlock: 200n } }), code("CHECKPOINT_ROOT"));
  assert.throws(() => checkCheckpointAgainstChain(c, { ...facts, onChain: { root: c.root, checkpointBlock: 201n } }), code("CHECKPOINT_ROOT"));
});

test("HH3: every snapshot address has a leaf, and nothing else does; the caps are counted", () => {
  const c = parseCheckpoint(file());
  const snap = [
    { address: a(0xa1), balance: 1_000n },
    { address: a(0xa2), balance: 50n },
    { address: a(0xa3), balance: 300n },
    { address: a(0xa4), balance: 7n },
    { address: a(0xa5), balance: 1n },
  ];
  assert.deepEqual(checkCheckpointCoversSnapshot(c, snap), { capped: 3, zero: 2, reduction: 50n + 50n + 1n });
  assert.throws(() => checkCheckpointCoversSnapshot(c, [...snap, { address: a(0xa6), balance: 1n }]), code("CHECKPOINT_ACCOUNTS"), "a snapshot address missing");
  assert.throws(() => checkCheckpointCoversSnapshot(c, snap.slice(1)), code("CHECKPOINT_ACCOUNTS"), "an address the snapshot doesn't have");
});

test("HH3: the limit is the minimum, and what's left is floored at 0", () => {
  assert.equal(lateLimitOf(1_000n, []), 1_000n);
  assert.equal(lateLimitOf(1_000n, [700n]), 700n);
  assert.equal(lateLimitOf(1_000n, [700n, 1_200n, 90n]), 90n);
  assert.equal(lateLimitOf(1_000n, [0n]), 0n);
  assert.equal(lateLimitOf(100n, [400n]), 100n, "a checkpoint can't raise it");
  assert.equal(lateAvailable(700n, 400n), 300n);
  assert.equal(lateAvailable(700n, 700n), 0n);
  assert.equal(lateAvailable(50n, 100n), 0n);
});

test("HH3: the Safe's addEligibilityRoot is held byte for byte", () => {
  const root = `0x${"5a".repeat(32)}` as Hex;
  const data = addEligibilityRootData(root, 200n, 1_257n);
  const tx = (o: Partial<SafeTx> = {}): SafeTx => ({ to: MIG, value: 0n, data, operation: 0, nonce: 7n, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: a(0), refundReceiver: a(0), form: "flat", ...o }) as SafeTx;
  const want = { migration: MIG, root, checkpointBlock: 200n, lateTotal: 1_257n, safeNonce: 7n };
  assert.doesNotThrow(() => checkAddRootCall(tx(), want));
  assert.doesNotThrow(() => checkAddRootCall(tx({ nonce: null }), want));
  assert.throws(() => checkAddRootCall(tx({ to: a(9) }), want), code("NOT_THE_MIGRATION"));
  assert.throws(() => checkAddRootCall(tx({ operation: 1 }), want), code("DELEGATECALL"));
  assert.throws(() => checkAddRootCall(tx({ value: 1n }), want), code("NONZERO_VALUE"));
  assert.throws(() => checkAddRootCall(tx({ safeTxGas: 1n }), want), code("SAFE_TX_GAS"));
  assert.throws(() => checkAddRootCall(tx({ nonce: 8n }), want), code("STALE_NONCE"));
  assert.throws(() => checkAddRootCall(tx({ gasPrice: 1n }), want), code("REFUND_FIELDS"));
  assert.throws(() => checkAddRootCall(tx({ data: addEligibilityRootData(`0x${"5b".repeat(32)}`, 200n, 1_257n) }), want), code("CALLDATA_ROOT"));
  assert.throws(() => checkAddRootCall(tx({ data: addEligibilityRootData(root, 201n, 1_257n) }), want), code("CALLDATA_BLOCK"));
  // HH5: one raw unit off the recomputed L, either way, is refused.
  assert.throws(() => checkAddRootCall(tx({ data: addEligibilityRootData(root, 200n, 1_256n) }), want), code("CALLDATA_LATE_TOTAL"));
  assert.throws(() => checkAddRootCall(tx({ data: addEligibilityRootData(root, 200n, 1_258n) }), want), code("CALLDATA_LATE_TOTAL"));
  assert.throws(() => checkAddRootCall(tx({ data: "0x12345678" }), want), code("NOT_ADD_ELIGIBILITY_ROOT"));
  // The same values with a dirty high word in the uint64: decodes, isn't canonical.
  const dirty = `${data.slice(0, 10 + 64)}${"ff".repeat(24)}${data.slice(10 + 64 + 48)}` as Hex;
  assert.throws(() => checkAddRootCall(tx({ data: dirty }), want), (e: unknown) => e instanceof EligibilityRefused && ["NON_CANONICAL_CALLDATA", "NOT_ADD_ELIGIBILITY_ROOT", "CALLDATA_BLOCK"].includes(e.code));
});

test("HH5: lateTotal is the sum of max(0, leaf - deposits), recomputed from the leaves; a missing deposits read refuses", () => {
  const c = parseCheckpoint(file());
  // 0xa1 deposited 400 of its 1,000 leaf, 0xa3 deposited all 250, 0xa4 deposited more than its leaf (a leaf is never below the deposit
  // in a real checkpoint; here it floors at 0).
  const deposits = new Map<Address, bigint>([[a(0xa1), 400n], [a(0xa2), 0n], [a(0xa3), 250n], [a(0xa4), 9n], [a(0xa5), 0n]]);
  assert.equal(lateTotalOf(c, deposits), 600n);
  assert.equal(lateTotalOf(c, new Map(ENTRIES.map((e) => [e.address, 0n]))), 1_257n);
  deposits.delete(a(0xa5));
  assert.throws(() => lateTotalOf(c, deposits), code("CHECKPOINT_DEPOSITS"));
});

test("HH6: a file without windowStart (built before HH6) is refused; a window outside snapshot..checkpoint is refused", () => {
  const o = JSON.parse(file());
  delete o.windowStart;
  assert.throws(() => parseCheckpoint(JSON.stringify(o)), code("CHECKPOINT_FILE"));
  assert.throws(() => parseCheckpoint(file({ windowStart: "201" })), code("CHECKPOINT_BLOCK"));
  assert.throws(() => parseCheckpoint(file({ windowStart: "100" })), code("CHECKPOINT_BLOCK"));
  assert.equal(parseCheckpoint(file({ windowStart: "101" })).windowStart, 101n);
});

test("HH6: no quota rises above the snapshot or an earlier root", () => {
  const c = parseCheckpoint(file());
  const snap = ENTRIES.map((e) => ({ address: e.address, balance: 1_000n }));
  assert.doesNotThrow(() => checkNoQuotaRises(c, snap, []));
  assert.throws(() => checkNoQuotaRises(c, snap.map((h) => (h.address === a(0xa1) ? { ...h, balance: 999n } : h)), []), code("QUOTA_RISES"));
  const lower = parseCheckpoint(file({}, 0n, ENTRIES.map((e) => (e.address === a(0xa3) ? { ...e, amount: 249n } : e))));
  assert.throws(() => checkNoQuotaRises(c, snap, [lower]), code("QUOTA_RISES"));
  assert.doesNotThrow(() => checkNoQuotaRises(lower, snap, [c]));
});

test("tools audit round 1, M-1: the sell-floor fallback's sale (withdrawn alone, earlier) is the Safe's sale; the old rule refused it", () => {
  const SAFE = a(0x5afe);
  const POOL = a(0x9001);
  const word = (x: Address) => `0x${x.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const transfer = (from: Address, to: Address) => ({ address: TOKEN, topics: [toEventSelector("Transfer(address,address,uint256)"), word(from), word(to)] as Hex[] });
  const withdrawn = { address: MIG, topics: [toEventSelector("DepositsWithdrawn(address,uint256)"), word(SAFE)] as Hex[] };
  const facts = (phaseBeforeSaleBlock: number) => ({ migration: MIG, owner: SAFE, sourcePool: POOL, oldToken: TOKEN, phaseBeforeSaleBlock });
  const fallback = { status: "success", logs: [transfer(SAFE, POOL)] };
  // M1.12 before the fix: eligibility-root wanted DepositsWithdrawn inside the sale's own receipt, so this real sale was refused.
  const oldRule = (r: typeof fallback) => r.logs.some((l) => getAddress(l.address) === MIG && l.topics[0] === toEventSelector("DepositsWithdrawn(address,uint256)"));
  assert.equal(oldRule(fallback), false, "fail before: the old rule refuses the fallback sale");
  assert.equal(saleProblem(fallback, facts(2)), null, "pass after: Withdrawn at the end of the block before, and the owner's KAIRO went to the pool");
  // The bundled sale still passes; Open before it is right there, since it withdraws itself.
  assert.equal(saleProblem({ status: "success", logs: [withdrawn, transfer(SAFE, POOL)] }, facts(1)), null);
  // Not the sale: the withdraw alone (no sale), a transfer from someone else, a revert, or a sale while still Open with no withdraw in it.
  assert.match(saleProblem({ status: "success", logs: [withdrawn] }, facts(1)) ?? "", /moves no/);
  assert.match(saleProblem({ status: "success", logs: [transfer(a(0xbad), POOL)] }, facts(2)) ?? "", /moves no/);
  assert.match(saleProblem({ status: "reverted", logs: [transfer(SAFE, POOL)] }, facts(2)) ?? "", /reverted/);
  assert.match(saleProblem(fallback, facts(1)) ?? "", /weren't withdrawn/);
  // Tools audit round 2, L-1: withdrawn alone in an earlier transaction of the sale's own block (the phase was still Open at the end of
  // the block before) is the fallback too.
  assert.equal(saleProblem(fallback, { ...facts(1), withdrawnEarlierInBlock: true }), null);
});
