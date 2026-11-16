/**
 * Test-only: OpenZeppelin's StandardMerkleTree with proofs, built from the tools' own leaf and pair hash, so the fixtures' snapshot
 * files are what tools/migrate-snapshot writes. The page never builds a tree; it only verifies one (src/lib/safety.ts).
 */
import { getAddress, type Address, type Hex } from "viem";
import { hashPair, standardLeaf } from "../../tools/migrate-checks/src/open-check-lib.js";

export interface Entry {
  address: Address;
  balance: bigint;
}

export function buildTree(entries: readonly Entry[]) {
  const leaves = entries.map((e) => ({ ...e, address: getAddress(e.address), leaf: standardLeaf(getAddress(e.address), e.balance) })).sort((a, b) => (BigInt(a.leaf) < BigInt(b.leaf) ? -1 : BigInt(a.leaf) > BigInt(b.leaf) ? 1 : 0));
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((l, i) => (tree[tree.length - 1 - i] = l.leaf));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  const proofOf = (address: Address): Hex[] => {
    const i = leaves.findIndex((l) => l.address === getAddress(address));
    if (i < 0) throw new Error(`${address} isn't in the tree`);
    const proof: Hex[] = [];
    for (let idx = tree.length - 1 - i; idx > 0; idx = Math.floor((idx - 1) / 2)) proof.push(tree[idx % 2 === 1 ? idx + 1 : idx - 1]);
    return proof;
  };
  return { root: tree[0], proofOf, leaves };
}

/** A proofs.json in migrate-snapshot's shape (parseSnapshot's, M1.8: with its excluded list), with decision "none" and no LP credits. */
export function snapshotFile(a: { chainId: number; token: Address; snapshotBlock: bigint; entries: readonly Entry[]; totalSupply: bigint; pool: Address; positionManager: Address }): string {
  const t = buildTree(a.entries);
  const included = a.entries.reduce((s, e) => s + e.balance, 0n);
  return JSON.stringify(
    {
      chainId: a.chainId,
      token: a.token,
      snapshotBlock: a.snapshotBlock.toString(),
      root: t.root,
      holderCount: a.entries.length,
      includedTotal: included.toString(),
      excludedTotal: (a.totalSupply - included).toString(),
      totalSupply: a.totalSupply.toString(),
      // M1.8: proofs.json lists its exclusions (parseSnapshot requires the field). This fixture's four leaves are a sample, so the rest of
      // the supply sits on one stated row; the page doesn't check exclusions against the chain, open-check does.
      excluded: [{ address: getAddress(a.pool), balance: (a.totalSupply - included).toString(), reason: "e2e fixture: everyone outside these leaves" }],
      holders: a.entries.map((e) => ({ address: getAddress(e.address), balance: e.balance.toString(), proof: t.proofOf(e.address) })),
      otherLp: { decision: "none", pool: a.pool, positionManager: a.positionManager, kairoOutsideExcluded: "0", positions: [], credits: [] },
      reconciled: { addresses: a.entries.length, logs: 0 },
    },
    null,
    2,
  );
}
