import { expect, test } from "vitest";
import { getAddress, keccak256, type Address, type Hex } from "viem";
import { ELIGIBILITY_TAG, eligibilityLeaf } from "@tools/eligibility.js";
import { checkpointUrl, KEEP_KAIRO_WARNING, lateLimit, limitSentence, NO_CHECKPOINT_YET } from "./eligibility";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const MIG = a(0x1111);
const TOKEN = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const SNAP_ROOT = `0x${"ab".repeat(32)}` as Hex;
const byValue = (x: Hex, y: Hex) => (BigInt(x) < BigInt(y) ? -1 : BigInt(x) > BigInt(y) ? 1 : 0);

/** A checkpoint file as tools/migrate-snapshot writes it, with proofs from the StandardMerkleTree layout. */
function checkpoint(entries: Array<[Address, bigint]>, rootIndex: number, block = 200) {
  const leaves = entries.map(([address, amount]) => eligibilityLeaf(BigInt(rootIndex), address, amount)).sort(byValue);
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((l, i) => (tree[tree.length - 1 - i] = l));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = keccak256(`0x${[tree[2 * i + 1], tree[2 * i + 2]].sort(byValue).map((h) => h.slice(2)).join("")}` as Hex);
  const proof = (leaf: Hex) => {
    let i = tree.indexOf(leaf);
    const out: Hex[] = [];
    while (i > 0) {
      out.push(tree[i % 2 === 1 ? i + 1 : i - 1]);
      i = Math.floor((i - 1) / 2);
    }
    return out;
  };
  const accounts = entries.map(([address, amount]) => ({ address, amount: amount.toString(), proof: proof(eligibilityLeaf(BigInt(rootIndex), address, amount)) }));
  const text = JSON.stringify({ chainId: 5042, token: TOKEN, migration: MIG, rootIndex, checkpointBlock: block, checkpointBlockHash: `0x${"cd".repeat(32)}`, snapshotRoot: SNAP_ROOT, snapshotBlock: 100, windowStart: block, saleTx: `0x${"ef".repeat(32)}`, saleFirstLogIndex: 0, eligibilityTag: ELIGIBILITY_TAG, root: tree[0], accounts });
  return { text, root: tree[0], block: BigInt(block) };
}

const HONEST = a(0xa1);
const DUMPER = a(0xa2);
const HALF = a(0xa3);
const facts = (roots: Array<{ root: Hex; checkpointBlock: bigint; lateTotal?: bigint }>) => ({ chainId: 5042, migration: MIG, oldToken: TOKEN, merkleRoot: SNAP_ROOT, snapshotBlock: 100n, roots });

test("HH3: before any root, late claims are closed with the exact sentence", () => {
  expect(lateLimit([], facts([]), HONEST, 1_000n, 0n)).toEqual({ kind: "no-checkpoint" });
  expect(NO_CHECKPOINT_YET).toBe("Late claims open after the team publishes the pre-sale balance check.");
  expect(KEEP_KAIRO_WARNING).toBe("Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim.");
});

test("HH3: the limit is min(snapshot, every checkpoint) less what's deposited, the dumper's is 0, the honest holder's is unchanged", () => {
  const c0 = checkpoint([[HONEST, 1_000n], [DUMPER, 0n], [HALF, 300n]], 0);
  const f = facts([{ root: c0.root, checkpointBlock: c0.block }]);
  const honest = lateLimit([c0.text], f, HONEST, 1_000n, 0n);
  expect(honest).toMatchObject({ kind: "ok", limit: 1_000n, available: 1_000n, capped: false });
  expect(lateLimit([c0.text], f, DUMPER, 500n, 0n)).toMatchObject({ kind: "ok", limit: 0n, available: 0n, capped: true });
  expect(lateLimit([c0.text], f, HALF, 600n, 100n)).toMatchObject({ kind: "ok", limit: 300n, available: 200n, capped: true });
  // Two roots: the lower wins, and the proofs go in index order.
  const c1 = checkpoint([[HONEST, 800n], [DUMPER, 0n], [HALF, 400n]], 1, 300);
  const two = lateLimit([c0.text, c1.text], facts([{ root: c0.root, checkpointBlock: c0.block }, { root: c1.root, checkpointBlock: c1.block }]), HONEST, 1_000n, 0n);
  expect(two).toMatchObject({ kind: "ok", limit: 800n });
  if (two.kind === "ok") expect(two.eligibility.map((e) => e.amount)).toEqual([1_000n, 800n]);
});

test("HH3: a checkpoint that isn't the on-chain one, or misses the wallet, or is missing, is refused, never trusted", () => {
  const c0 = checkpoint([[HONEST, 1_000n], [DUMPER, 0n]], 0);
  const other = checkpoint([[HONEST, 1_000n], [DUMPER, 9n]], 0);
  expect(lateLimit([other.text], facts([{ root: c0.root, checkpointBlock: c0.block }]), DUMPER, 500n, 0n)).toMatchObject({ kind: "refused" });
  expect(lateLimit([c0.text], facts([{ root: c0.root, checkpointBlock: 201n }]), DUMPER, 500n, 0n)).toMatchObject({ kind: "refused" });
  expect(lateLimit([c0.text], facts([{ root: c0.root, checkpointBlock: c0.block }]), HALF, 500n, 0n)).toMatchObject({ kind: "refused", reason: expect.stringMatching(/no entry for this wallet/) });
  expect(lateLimit([], facts([{ root: c0.root, checkpointBlock: c0.block }]), HONEST, 500n, 0n)).toMatchObject({ kind: "refused" });
  const tampered = JSON.parse(c0.text);
  tampered.accounts[1].amount = "500";
  expect(lateLimit([JSON.stringify(tampered)], facts([{ root: c0.root, checkpointBlock: c0.block }]), DUMPER, 500n, 0n)).toMatchObject({ kind: "refused" });
  // The file for root 1 given as root 0.
  const c1 = checkpoint([[HONEST, 1_000n], [DUMPER, 0n]], 1);
  expect(lateLimit([c1.text], facts([{ root: c1.root, checkpointBlock: c1.block }]), HONEST, 500n, 0n)).toMatchObject({ kind: "refused" });
});

test("HH3: checkpoint files sit beside the snapshot's proofs.json", () => {
  expect(checkpointUrl("/snapshot/proofs.json", 0)).toBe("/snapshot/checkpoint-0.json");
  expect(checkpointUrl("https://x.example/a/b/proofs.json", 2)).toBe("https://x.example/a/b/checkpoint-2.json");
  expect(checkpointUrl("proofs.json", 1)).toBe("checkpoint-1.json");
  expect(limitSentence(true, "KAIRO")).toMatch(/can't use KAIRO bought back after the sale/);
  expect(limitSentence(false, "KAIRO")).toMatch(/your snapshot balance/);
});
