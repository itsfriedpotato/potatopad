/**
 * Tools audit round 2, M-1 (M1.8): open-check couldn't tell that a holder was missing from proofs.json. It checked every leaf that was
 * there against balanceOf, and the totals against each other, but excludedTotal was a bare number. These files are rebuilt with a
 * valid root and proofs, as anyone with the OpenZeppelin library can, and run through open-check's own checks with the chain's numbers.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getAddress, type Address, type Hex } from "viem";
import * as lib from "./open-check-lib.js";

const fixture = JSON.parse(readFileSync(new URL("../../../contracts-migrate/test/fixtures/merkle-parity.json", import.meta.url), "utf8")) as { chainId: number; token: string; snapshotBlock: string; holders: Array<{ address: string; balance: string }>; excludedTotal: string; totalSupply: string };
const BLOCK = BigInt(fixture.snapshotBlock);
const DEAD = getAddress("0x000000000000000000000000000000000000dEaD");
const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const SUPPLY = BigInt(fixture.totalSupply);
const HOLDERS = fixture.holders.map((h) => ({ address: getAddress(h.address), balance: BigInt(h.balance) }));
const VICTIM = HOLDERS[2];
/** The chain at the snapshot block: every holder's balance, and the burn address's. */
const CHAIN = new Map<Address, bigint>([...HOLDERS.map((h) => [h.address, h.balance] as [Address, bigint]), [DEAD, BigInt(fixture.excludedTotal)]]);

const byValue = (a: Hex, b: Hex) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
/** A whole proofs.json for these leaves, laid out as standardRoot (and OpenZeppelin's StandardMerkleTree) lays it out. */
function proofsJson(o: { chainId?: number; token?: string; holders: Array<{ address: Address; balance: bigint }>; excluded: Array<{ address: Address; balance: bigint }>; excludedTotal: bigint; decision?: string }): string {
  const leaves = o.holders.map((h) => ({ ...h, leaf: lib.standardLeaf(h.address, h.balance) })).sort((a, b) => byValue(a.leaf, b.leaf));
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((l, i) => (tree[tree.length - 1 - i] = l.leaf));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = lib.hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  const proof = (i: number) => {
    const out: Hex[] = [];
    for (let k = tree.length - 1 - i; k > 0; k = Math.floor((k - 1) / 2)) out.push(tree[k % 2 === 1 ? k + 1 : k - 1]);
    return out;
  };
  const includedTotal = o.holders.reduce((s, h) => s + h.balance, 0n);
  return JSON.stringify({
    chainId: o.chainId ?? fixture.chainId,
    token: o.token ?? fixture.token,
    snapshotBlock: fixture.snapshotBlock,
    root: tree[0],
    holderCount: o.holders.length,
    includedTotal: includedTotal.toString(),
    excludedTotal: o.excludedTotal.toString(),
    totalSupply: SUPPLY.toString(),
    excluded: o.excluded.map((e) => ({ address: e.address, balance: e.balance.toString(), reason: "burn address" })),
    reconciled: { addresses: 30, logs: 90 },
    otherLp: { decision: o.decision ?? "none", pool: POOL, positionManager: "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377", kairoOutsideExcluded: "0", positions: [], credits: [] },
    holders: leaves.map((l, i) => ({ address: l.address, balance: l.balance.toString(), proof: proof(i) })),
  });
}

/** open-check's snapshot checks, in its order, against CHAIN. checkExcluded is called where the library has it. */
function openCheck(text: string, chainId = fixture.chainId, token = fixture.token): void {
  const s = lib.parseSnapshot(text);
  lib.checkSnapshot(s, { chainId, oldToken: getAddress(token), readBlock: BLOCK + 10n });
  lib.checkSupply(s.totalSupply, SUPPLY, BLOCK);
  lib.checkBalances(s.holders, CHAIN, s.otherLp.credits, BLOCK);
  const checkExcluded = (lib as Record<string, unknown>).checkExcluded as ((...a: unknown[]) => void) | undefined;
  checkExcluded?.(s.excluded, CHAIN, s.otherLp, BLOCK);
}
const refused = (code: string) => (e: unknown) => e instanceof lib.OpenRefused && e.code === code;
const HONEST = { holders: HOLDERS, excluded: [{ address: DEAD, balance: BigInt(fixture.excludedTotal) }], excludedTotal: BigInt(fixture.excludedTotal) };
const others = HOLDERS.filter((h) => h.address !== VICTIM.address);

test("the honest file, rebuilt here, passes open-check's snapshot checks", () => {
  openCheck(proofsJson(HONEST));
});

test("a holder dropped, its balance added to excludedTotal: refused", () => {
  const text = proofsJson({ ...HONEST, holders: others, excludedTotal: HONEST.excludedTotal + VICTIM.balance });
  assert.throws(() => openCheck(text), refused("SNAPSHOT_TOTALS"));
});

test("a holder dropped, its balance hidden in another exclusion's row: refused against balanceOf", () => {
  const text = proofsJson({ ...HONEST, holders: others, excluded: [{ address: DEAD, balance: HONEST.excludedTotal + VICTIM.balance }], excludedTotal: HONEST.excludedTotal + VICTIM.balance });
  assert.throws(() => openCheck(text), refused("SNAPSHOT_EXCLUDED"));
});

test("on Arc, an other-LP decision of none (what a scan that missed every position writes) is refused: O13 rules include", () => {
  const KAIRO = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA";
  assert.throws(() => openCheck(proofsJson({ ...HONEST, chainId: 5042, token: KAIRO }), 5042, KAIRO), refused("SNAPSHOT_LP"));
  openCheck(proofsJson({ ...HONEST, chainId: 5042 }), 5042); // another token on Arc: O13 isn't about it
});

test("the LP pool's exclusion is its balanceOf less the LP credits, not its balanceOf", () => {
  const credits = new Map<Address, bigint>([[getAddress("0x00000000000000000000000000000000000000c1"), 7n]]);
  const chain = new Map<Address, bigint>([[POOL, 100n]]);
  lib.checkExcluded([{ address: POOL, balance: 93n, reason: "KAIRO v3 pool" }], chain, { pool: POOL, credits }, BLOCK);
  assert.throws(() => lib.checkExcluded([{ address: POOL, balance: 100n, reason: "KAIRO v3 pool" }], chain, { pool: POOL, credits }, BLOCK), refused("SNAPSHOT_EXCLUDED"));
});
