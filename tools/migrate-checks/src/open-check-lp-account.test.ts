/**
 * Tools audit round 3, M-1 (M1.8): under include, open-check held only the credited positions to the chain and never rebuilt the pool's
 * account. An LP's position dropped from proofs.json (or left uncredited), its leaf removed and its KAIRO put back on the pool's excluded
 * row, still balanced every total. These files are self-consistent, with a valid root, on Arc, for KAIRO, run through open-check's own
 * checks in its order against the chain's numbers.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Address, type Hex } from "viem";
import * as lib from "./open-check-lib.js";

const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const NPM = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
const BLOCK = 1_000n;
/** Whole tokens: the pool account allows 1e12 raw of rounding, so the amounts must be bigger than that to mean anything. */
const U = 10n ** 18n;
const A = getAddress("0x00000000000000000000000000000000000000a1"); // a wallet holder
const L = getAddress("0x00000000000000000000000000000000000000b2"); // an LP whose KAIRO is all in position 2
const M = getAddress("0x00000000000000000000000000000000000000c3"); // an LP in position 3
const E = getAddress("0x00000000000000000000000000000000000000e4"); // an excluded locker owning position 1
// The chain at the snapshot block: wallets, and the pool holding positions 1 (E, 90), 2 (L, 20) and 3 (M, 15) and no fees.
const WALLETS = new Map<Address, bigint>([[A, 100n * U], [L, 0n * U], [M, 5n * U], [E, 1n * U], [POOL, 125n * U]]);
const SUPPLY = 231n * U;
const POSITIONS = new Map<bigint, { owner: Address; value: bigint }>([[1n, { owner: E, value: 90n * U }], [2n, { owner: L, value: 20n * U }], [3n, { owner: M, value: 15n * U }]]);
const FEES = 0n;

const byValue = (a: Hex, b: Hex) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
function proofsJson(o: { leaves: Array<[Address, bigint]>; credits: Array<[Address, bigint]>; positions: Array<{ tokenId: bigint; owner: Address; kairo: bigint; credited: boolean }>; excludedOwnerPositions: Array<{ tokenId: bigint; owner: Address; kairo: bigint }>; poolRow: bigint; excludedRows?: Array<{ address: Address; balance: bigint; reason: string }>; supply?: bigint; unvaluable?: unknown[]; statedByHand?: bigint }): string {
  const leaves = o.leaves.map(([address, balance]) => ({ address, balance, leaf: lib.standardLeaf(address, balance) })).sort((a, b) => byValue(a.leaf, b.leaf));
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((l, i) => (tree[tree.length - 1 - i] = l.leaf));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = lib.hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  const proof = (i: number) => {
    const out: Hex[] = [];
    for (let k = tree.length - 1 - i; k > 0; k = Math.floor((k - 1) / 2)) out.push(tree[k % 2 === 1 ? k + 1 : k - 1]);
    return out;
  };
  const included = o.leaves.reduce((s, [, b]) => s + b, 0n);
  const excluded = o.excludedRows ?? [{ address: POOL, balance: o.poolRow, reason: "KAIRO v3 pool" }, { address: E, balance: 1n * U, reason: "a locker" }];
  return JSON.stringify({
    chainId: 5042,
    token: KAIRO,
    snapshotBlock: BLOCK.toString(),
    root: tree[0],
    holderCount: leaves.length,
    includedTotal: included.toString(),
    excludedTotal: excluded.reduce((t, e) => t + e.balance, 0n).toString(),
    totalSupply: (o.supply ?? SUPPLY).toString(),
    excluded: excluded.map((e) => ({ ...e, balance: e.balance.toString() })),
    reconciled: { addresses: 5, logs: 9 },
    otherLp: {
      decision: "include",
      pool: POOL,
      positionManager: NPM,
      kairoOutsideExcluded: o.positions.reduce((s, p) => s + p.kairo, 0n).toString(),
      positions: o.positions.map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.kairo.toString(), credited: p.credited })),
      credits: o.credits.map(([address, amount]) => ({ address, amount: amount.toString() })),
      excludedOwnerPositions: o.excludedOwnerPositions.map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.kairo.toString() })),
      poolAccount: o.statedByHand === undefined ? null : { statedByHand: o.statedByHand.toString() },
    },
    ...(o.unvaluable === undefined ? {} : { unvaluable: o.unvaluable }),
    holders: leaves.map((l, i) => ({ address: l.address, balance: l.balance.toString(), proof: proof(i) })),
  });
}

/** open-check's snapshot and LP checks, in its order, against the chain above. checkPoolAccount is called where the library has it. */
function openCheck(text: string, chain: { wallets: ReadonlyMap<Address, bigint>; supply: bigint; positions?: ReadonlyMap<bigint, { owner: Address; value: bigint | null }> } = { wallets: WALLETS, supply: SUPPLY }): void {
  const s = lib.parseSnapshot(text);
  lib.checkSnapshot(s, { chainId: 5042, oldToken: KAIRO, readBlock: BLOCK + 10n });
  lib.checkSupply(s.totalSupply, chain.supply, BLOCK);
  lib.checkBalances(s.holders, chain.wallets, s.otherLp.credits, BLOCK);
  lib.checkExcluded(s.excluded, chain.wallets, s.otherLp, BLOCK);
  const listed = [...s.otherLp.positions.map((p) => p.tokenId), ...((s.otherLp as { excludedOwnerPositions?: Array<{ tokenId: bigint }> }).excludedOwnerPositions ?? []).map((p) => p.tokenId)];
  const chainPositions = chain.positions ?? POSITIONS;
  const readings = new Map(listed.map((id) => [id, { owner: chainPositions.get(id)?.owner ?? null, inPool: chainPositions.has(id), value: chainPositions.get(id)?.value ?? null }]));
  lib.checkLpAgainstChain(s.otherLp, { chainId: 5042, sourcePool: POOL, readings, unvaluable: (s as { unvaluable?: Array<{ tokenId: bigint; owner: Address }> }).unvaluable });
  const checkPoolAccount = (lib as Record<string, unknown>).checkPoolAccount as ((...a: unknown[]) => unknown) | undefined;
  checkPoolAccount?.(s.otherLp, { poolBalance: chain.wallets.get(POOL)!, protocolFees: FEES });
}
const refused = (code: string) => (e: unknown) => e instanceof lib.OpenRefused && e.code === code;
const P1 = { tokenId: 1n, owner: E, kairo: 90n * U };
const P2 = { tokenId: 2n, owner: L, kairo: 20n * U, credited: true };
const P3 = { tokenId: 3n, owner: M, kairo: 15n * U, credited: true };

test("the honest file passes: both LPs credited, the locker's position listed, the pool's account whole", () => {
  openCheck(proofsJson({ leaves: [[A, 100n * U], [L, 20n * U], [M, 20n * U]], credits: [[L, 20n * U], [M, 15n * U]], positions: [P2, P3], excludedOwnerPositions: [P1], poolRow: 125n * U - 35n * U }));
});

test("an LP's position deleted from the file, its leaf gone and its KAIRO back on the pool's row: refused", () => {
  const text = proofsJson({ leaves: [[A, 100n * U], [M, 20n * U]], credits: [[M, 15n * U]], positions: [P3], excludedOwnerPositions: [P1], poolRow: 125n * U - 15n * U });
  assert.throws(() => openCheck(text), refused("SNAPSHOT_LP_CHAIN"));
});

test("an LP's position left in the file but not credited, its leaf gone: refused", () => {
  const text = proofsJson({ leaves: [[A, 100n * U], [M, 20n * U]], credits: [[M, 15n * U]], positions: [{ ...P2, credited: false }, P3], excludedOwnerPositions: [P1], poolRow: 125n * U - 15n * U });
  assert.throws(() => openCheck(text), (e: unknown) => refused("SNAPSHOT_LP")(e) || refused("SNAPSHOT_LP_CHAIN")(e));
});

test("a position listed as an excluded owner's whose owner isn't excluded: refused", () => {
  const text = proofsJson({ leaves: [[A, 100n * U], [M, 20n * U]], credits: [[M, 15n * U]], positions: [P3], excludedOwnerPositions: [P1, { tokenId: 2n, owner: L, kairo: 20n * U }], poolRow: 125n * U - 15n * U });
  assert.throws(() => openCheck(text), (e: unknown) => refused("SNAPSHOT_LP")(e));
});

test("tools audit round 4, M-1: under include the LP pool must be excluded. The pool as a full-balance leaf, and a holder worth the credits dropped: refused", () => {
  // A chain with one more holder, V, holding exactly the credited total (L's 20 + M's 15 = 35).
  const V = getAddress("0x00000000000000000000000000000000000000d5");
  const chain = { wallets: new Map<Address, bigint>([...WALLETS, [V, 35n * U]]), supply: SUPPLY + 35n * U };
  const common = { credits: [[L, 20n * U], [M, 15n * U]] as Array<[Address, bigint]>, positions: [P2, P3], excludedOwnerPositions: [P1], supply: chain.supply };
  openCheck(proofsJson({ ...common, leaves: [[A, 100n * U], [V, 35n * U], [L, 20n * U], [M, 20n * U]], poolRow: 125n * U - 35n * U }), chain);
  // The auditor's forgery: the pool's whole balance as a leaf (its credit 0 passes checkBalances), V dropped, the pool not excluded.
  const forged = proofsJson({ ...common, leaves: [[A, 100n * U], [L, 20n * U], [M, 20n * U], [POOL, 125n * U]], poolRow: 0n, excludedRows: [{ address: E, balance: 1n * U, reason: "a locker" }] });
  assert.throws(() => openCheck(forged, chain), refused("SNAPSHOT_LP"));
});

// ---- M1.10 R9-23: a position the manager can't value even with recipient 0 is credited 0, listed under "unvaluable", and accepted only
// when open-check's own read is unvaluable for exactly those positions. Here M's position 3 reverts on the chain.
const UNVALUABLE_CHAIN = { wallets: WALLETS, supply: SUPPLY, positions: new Map<bigint, { owner: Address; value: bigint | null }>([[1n, { owner: E, value: 90n * U }], [2n, { owner: L, value: 20n * U }], [3n, { owner: M, value: null }]]) };
/** M's leaf is its wallet only; the 15 in its position stays in the pool's row, and the pool's account shows it as unexplained, stated. */
const unvaluableFile = (o: { unvaluable?: unknown[]; p3kairo?: bigint; statedByHand?: bigint | null } = {}) =>
  proofsJson({
    leaves: [[A, 100n * U], [L, 20n * U], [M, 5n * U]],
    credits: [[L, 20n * U], ...(o.p3kairo ? ([[M, o.p3kairo]] as Array<[Address, bigint]>) : [])],
    positions: [P2, { ...P3, kairo: o.p3kairo ?? 0n }],
    excludedOwnerPositions: [P1],
    poolRow: 125n * U - 20n * U - (o.p3kairo ?? 0n),
    unvaluable: "unvaluable" in o ? o.unvaluable : [{ tokenId: "3", owner: M, reason: "execution reverted: the quote token refused the transfer" }],
    ...(o.statedByHand === null ? {} : { statedByHand: o.statedByHand ?? 15n * U }),
  });

test("R9-23: a position unvaluable on both reads is credited 0, listed, and passes; its KAIRO is the pool's stated unexplained", () => {
  openCheck(unvaluableFile(), UNVALUABLE_CHAIN);
  assert.deepEqual(lib.parseSnapshot(unvaluableFile()).unvaluable, [{ tokenId: 3n, owner: M, reason: "execution reverted: the quote token refused the transfer" }]);
  // Not stated, the 15 left in the pool is unexplained, exactly as migrate-snapshot's own pool account sees it.
  assert.throws(() => openCheck(unvaluableFile({ statedByHand: null }), UNVALUABLE_CHAIN), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /POOL_UNEXPLAINED/.test(String(e)));
});

test("R9-23: unvaluable on this read but not listed, or listed but valued on this read: refused", () => {
  assert.throws(() => openCheck(unvaluableFile({ unvaluable: [] }), UNVALUABLE_CHAIN), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /doesn't list it as unvaluable/.test(String(e)));
  assert.throws(() => openCheck(unvaluableFile({ unvaluable: undefined }), UNVALUABLE_CHAIN), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /doesn't list it as unvaluable/.test(String(e)));
  // The snapshot calls position 3 unvaluable, and this read values it at 15.
  assert.throws(() => openCheck(unvaluableFile()), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /listed as unvaluable in the snapshot, and this read values it/.test(String(e)));
  // An excluded owner's position the same way: position 1 listed as unvaluable while the chain values it.
  const p1 = proofsJson({ leaves: [[A, 100n * U], [L, 20n * U], [M, 20n * U]], credits: [[L, 20n * U], [M, 15n * U]], positions: [P2, P3], excludedOwnerPositions: [{ ...P1, kairo: 0n }], poolRow: 125n * U - 35n * U, unvaluable: [{ tokenId: "1", owner: E, reason: "x" }], statedByHand: 90n * U });
  assert.throws(() => openCheck(p1), (e: unknown) => refused("SNAPSHOT_LP_CHAIN")(e) && /an excluded owner's\) is listed as unvaluable/.test(String(e)));
});

test("R9-23: the unvaluable list is held to the file: a listed position, its owner, at 0, once, in a strict shape", () => {
  const listed = (u: unknown[], p3kairo?: bigint) => () => openCheck(unvaluableFile({ unvaluable: u, p3kairo }), UNVALUABLE_CHAIN);
  assert.throws(listed([{ tokenId: "9", owner: M, reason: "x" }]), (e: unknown) => refused("SNAPSHOT_LP")(e) && /isn't among the file's positions/.test(String(e)));
  assert.throws(listed([{ tokenId: "3", owner: L, reason: "x" }]), (e: unknown) => refused("SNAPSHOT_LP")(e) && /owns it/.test(String(e)));
  assert.throws(listed([{ tokenId: "3", owner: M, reason: "x" }], 15n * U), (e: unknown) => refused("SNAPSHOT_LP")(e) && /counted at/.test(String(e)));
  assert.throws(listed([{ tokenId: "3", owner: M, reason: "x" }, { tokenId: "3", owner: M, reason: "y" }]), (e: unknown) => refused("SNAPSHOT_LP")(e) && /twice/.test(String(e)));
  for (const bad of [[{ tokenId: 3, owner: M, reason: "x" }], [{ tokenId: "3", owner: M }], [{ tokenId: "3", owner: M, reason: "" }], [{ tokenId: "3", owner: M, reason: "x", kairo: "0" }], [{ tokenId: "3", owner: "0xnope", reason: "x" }], ["3"]]) {
    assert.throws(listed(bad), refused("SNAPSHOT_FILE"), JSON.stringify(bad));
  }
  assert.throws(() => lib.parseSnapshot(JSON.stringify({ ...JSON.parse(unvaluableFile()), unvaluable: {} })), refused("SNAPSHOT_FILE"));
});
