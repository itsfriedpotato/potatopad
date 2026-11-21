/**
 * HH3 (owner ruling 2026-11-20): the checkpoint command's pure half, and the dEaD ruling in the shared credit code. No network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeFunctionResult, getAddress, keccak256, stringToBytes, toHex, type Address, type Hex } from "viem";
import { FIXTURE_PATH, FIXTURE_ROOT_INDEX, fixtureText, syntheticCheckpoint } from "../scripts/eligibility-fixture.js";
import { buildCheckpoint, configFile, ELIGIBILITY_LEAF_TYPES, ELIGIBILITY_TAG, eligibilityLeaf, FolderError, parseSnapshotFolder, type CheckpointInput, type SnapshotConfig } from "./checkpoint-lib.js";
import { accountPool, applyLpCredits, applyTransfers, DEAD, deadDirectPositions, DEFAULT_EXCLUSIONS, directPositionValue, KAIRO_V3_POOL, lpCredits, normaliseRaw, NPM_ABI, partition, POOL_DUST_RAW, ReplayError, SelfCheckError, valuePosition, ZERO, type LpPosition } from "./lib.js";

const A = getAddress("0x00000000000000000000000000000000000000a1");
const B = getAddress("0x00000000000000000000000000000000000000b2");
const C = getAddress("0x00000000000000000000000000000000000000c3");
const LP = getAddress("0x00000000000000000000000000000000000000d4");
const TOKEN = getAddress("0x387b9177cbd612d4727694D7bc0Fad6008e41Bbb");
const MIGRATION = getAddress("0x00000000000000000000000000000000000a1600");
let n = 0;
const log = (from: Address, to: Address, value: bigint) => ({ from, to, value, blockNumber: BigInt(++n), logIndex: 0, transactionHash: keccak256(toHex(`t:${n}`)) as Hex });
const noDeposits = (accounts: readonly Address[]) => new Map(accounts.map((a) => [a, { deposited: 0n, lateDeposited: 0n }]));
const input = (o: Partial<CheckpointInput> & Pick<CheckpointInput, "accounts" | "credited">): CheckpointInput => ({
  chainId: 31337,
  token: TOKEN,
  migration: MIGRATION,
  rootIndex: 0n,
  checkpointBlock: 120n,
  checkpointBlockHash: keccak256(toHex("block 120")),
  snapshotRoot: keccak256(toHex("root")),
  snapshotBlock: 90n,
  configFingerprint: null,
  deposits: noDeposits(o.accounts),
  snapshotAmounts: new Map(o.accounts.map((a) => [a, 10n ** 30n])),
  previous: [],
  window: { windowStart: 120n, saleTx: keccak256(toHex("sale")), saleFirstLogIndex: 0 },
  ...o,
});

test("HH3: the eligibility tag is keccak256 of the contract's string", () => {
  assert.equal(ELIGIBILITY_TAG, keccak256(stringToBytes("ArgusMigration.eligibility.v1")));
});

test("HH3: same inputs twice give byte-identical files", () => {
  const one = syntheticCheckpoint();
  const two = syntheticCheckpoint();
  assert.deepEqual(one.files, two.files);
  for (const name of ["checkpoint.csv", "root.txt", "proofs.json", "manifest.json"] as const) assert.equal(one.files[name], two.files[name], name);
  // And the order is snapshot.csv's, not the tree's.
  const csv = one.files["checkpoint.csv"].trim().split("\n");
  assert.equal(csv[0], "address,amount");
  assert.equal(csv.length, 25);
  const m = JSON.parse(one.files["manifest.json"]);
  assert.deepEqual(Object.keys(m), ["chainId", "token", "migration", "rootIndex", "checkpointBlock", "checkpointBlockHash", "snapshotRoot", "snapshotBlock", "windowStart", "saleTx", "saleFirstLogIndex", "eligibilityTag", "root", "accountCount", "zeroCount", "totalAmount", "lateTotal", "previousRoots", "cappedBySnapshot", "cappedByPrevious"]);
  assert.equal(one.files["root.txt"], `${one.root}\n`);
});

test("HH3: every snapshot account gets a leaf, zero ones too; an address outside the snapshot gets none and is counted", () => {
  const cp = buildCheckpoint(input({ accounts: [A, B, C], credited: new Map([[A, 5n], [LP, 9n]]) }));
  assert.deepEqual(cp.amounts, [[A, 5n], [B, 0n], [C, 0n]]);
  assert.equal(cp.zeroCount, 2);
  assert.equal(cp.ignored, 1);
  const proofs = JSON.parse(cp.files["proofs.json"]);
  assert.deepEqual(proofs.accounts.map((x: { address: string; amount: string }) => [x.address, x.amount]), [[A, "5"], [B, "0"], [C, "0"]]);
  for (const x of proofs.accounts) assert.ok(StandardMerkleTree.verify(cp.root, [...ELIGIBILITY_LEAF_TYPES], [ELIGIBILITY_TAG, "0", x.address, x.amount], x.proof), `${x.address}'s zero leaf proves`);
});

test("HH3: deposited + lateDeposited are added to the checkpoint credit", () => {
  const deposits = noDeposits([A, B, C]);
  deposits.set(A, { deposited: 100n, lateDeposited: 0n });
  deposits.set(B, { deposited: 0n, lateDeposited: 40n });
  deposits.set(C, { deposited: 7n, lateDeposited: 8n });
  const cp = buildCheckpoint(input({ accounts: [A, B, C], credited: new Map([[A, 1n]]), deposits }));
  assert.deepEqual(cp.amounts, [[A, 101n], [B, 40n], [C, 15n]]);
  assert.equal(cp.totalAmount, 156n);
  assert.throws(() => buildCheckpoint(input({ accounts: [A, B], credited: new Map(), deposits: new Map([[A, { deposited: 0n, lateDeposited: 0n }]]) })), /no deposited\/lateDeposited read for/);
});

test("HH3: an LP-held balance is credited through a valued position, by the snapshot's own functions", async () => {
  // LP sold its wallet into the pool and holds a manager position worth 30 at the checkpoint, valued by the manager's own collect.
  const ledger = new Map<Address, bigint>();
  applyTransfers(ledger, [log(ZERO, LP, 50n), log(ZERO, A, 20n), log(LP, KAIRO_V3_POOL, 50n)]);
  const collect = encodeFunctionResult({ abi: NPM_ABI, functionName: "collect", result: [30n, 999n] });
  const v = await valuePosition(4n, LP, 0, async () => encodeFunctionResult({ abi: NPM_ABI, functionName: "multicall", result: [collect] }));
  assert.equal(v.amount, 30n);
  const positions: LpPosition[] = [{ tokenId: 4n, owner: LP, amount: v.amount, ownerExcluded: false }];
  assert.equal(accountPool({ poolBalance: ledger.get(KAIRO_V3_POOL)!, positions, protocolFees: 20n }).unexplained, 0n);
  applyLpCredits(ledger, KAIRO_V3_POOL, lpCredits(positions));
  const parts = partition(ledger, new Set(DEFAULT_EXCLUSIONS.map(([a]) => a)));
  const cp = buildCheckpoint(input({ accounts: [LP, A], credited: new Map(parts.included) }));
  assert.deepEqual(cp.amounts, [[LP, 30n], [A, 20n]]);
});

test("owner ruling 2026-11-20: dEaD's balance and its LP positions get no leaf and no credit", () => {
  const ledger = new Map<Address, bigint>();
  applyTransfers(ledger, [log(ZERO, A, 10n), log(A, DEAD, 4n), log(ZERO, KAIRO_V3_POOL, 50n)]);
  const positions: LpPosition[] = [{ tokenId: 1n, owner: DEAD, amount: 50n, ownerExcluded: true }];
  assert.deepEqual(lpCredits(positions), [], "dEaD's manager position is an excluded owner's: no credit");
  const parts = partition(ledger, new Set(DEFAULT_EXCLUSIONS.map(([a]) => a)));
  assert.deepEqual(parts.excluded.find(([a]) => a === DEAD), [DEAD, 4n]);
  // Even if a snapshot.csv named dEaD (none does), it would get only what the rules credit it: nothing.
  const cp = buildCheckpoint(input({ accounts: [A, DEAD], credited: new Map(parts.included) }));
  assert.deepEqual(cp.amounts, [[A, 6n], [DEAD, 0n]]);
});

test("owner ruling 2026-11-20: dEaD's live direct position is skipped, not DIRECT_POSITION; anyone else's still stops the run", () => {
  const POOL = KAIRO_V3_POOL;
  const NPM = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
  const live = [5n, 0n, 0n, 0n, 0n] as const;
  const dead = deadDirectPositions([{ owner: getAddress(DEAD.toLowerCase()), tickLower: -10, tickUpper: 10 }], [live], POOL, NPM);
  assert.deepEqual(dead, [{ tickLower: -10, tickUpper: 10, p: live }]);
  assert.throws(() => deadDirectPositions([{ owner: A, tickLower: -10, tickUpper: 10 }], [live], POOL, NPM), (e: unknown) => e instanceof ReplayError && /DIRECT_POSITION/.test(String(e)));
  assert.deepEqual(deadDirectPositions([{ owner: A, tickLower: -10, tickUpper: 10 }], [[0n, 1n, 1n, 0n, 0n] as const], POOL, NPM), [], "a closed position isn't live");
});

test("owner ruling 2026-11-20: dEaD's direct KAIRO counts as excluded in the pool's account, never as unexplained", () => {
  const positions: LpPosition[] = [{ tokenId: 1n, owner: A, amount: 100n, ownerExcluded: false }];
  const big = 5n * POOL_DUST_RAW;
  // Without the ruling, dEaD's direct position would be unexplained KAIRO and stop the run.
  assert.throws(() => accountPool({ poolBalance: 110n + big, positions, protocolFees: 10n }), /POOL_UNEXPLAINED/);
  const account = accountPool({ poolBalance: 110n + big, positions, protocolFees: 10n, deadDirect: big });
  assert.deepEqual(account, { poolBalance: 110n + big, positionsTotal: 100n, protocolFees: 10n, deadDirect: big, unexplained: 0n });
  assert.throws(() => accountPool({ poolBalance: 110n, positions, protocolFees: 10n, deadDirect: 1n }), (e: unknown) => e instanceof SelfCheckError && /POOL_OVERCOUNTED/.test(String(e)));
});

test("owner ruling 2026-11-20: a direct position's value is tokensOwed + the fees its burn credits + the burn's principal (Uniswap V3 arithmetic)", () => {
  const Q128 = 1n << 128n;
  const U256 = 1n << 256n;
  const base = { liquidity: 2n * Q128, tickLower: -100, tickUpper: 100, feeGrowthGlobal: 10n, feeGrowthOutsideLower: 3n, feeGrowthOutsideUpper: 2n, feeGrowthInsideLast: 1n, tokensOwed: 7n, principal: 1000n };
  // In range: inside = 10 - 3 - 2 = 5; fees = (5 - 1) * 2 = 8.
  assert.equal(directPositionValue({ ...base, tickCurrent: 0 }), 7n + 8n + 1000n);
  // Below the range: below = 10 - 3 = 7, above = 2, inside = 1; fees = 0.
  assert.equal(directPositionValue({ ...base, tickCurrent: -200 }), 7n + 0n + 1000n);
  // Above the range: below = 3, above = 10 - 2 = 8, inside = -1 mod 2^256: fees = (inside - last) * L / 2^128 mod 2^128, wrapping.
  const inside = (10n - 3n - 8n + U256) % U256;
  const fees = ((((inside - 1n) % U256) + U256) % U256 * 2n * Q128 / Q128) % Q128;
  assert.equal(directPositionValue({ ...base, tickCurrent: 100 }), 7n + fees + 1000n);
  // Feegrowth that wrapped since the last touch still gives the small positive difference.
  assert.equal(directPositionValue({ ...base, tickCurrent: 0, feeGrowthGlobal: 2n, feeGrowthOutsideLower: 0n, feeGrowthOutsideUpper: 0n, feeGrowthInsideLast: U256 - 3n }), 7n + 10n + 1000n);
});

test("parity: a proof from proofs.json verifies against the root with the contract's exact leaf (viem encode + keccak, OZ verify)", () => {
  const cp = syntheticCheckpoint();
  const proofs = JSON.parse(cp.files["proofs.json"]) as { root: Hex; rootIndex: number; eligibilityTag: Hex; accounts: Array<{ address: Address; amount: string; proof: Hex[] }> };
  assert.equal(proofs.root, cp.root);
  assert.equal(proofs.eligibilityTag, ELIGIBILITY_TAG);
  for (const x of proofs.accounts) {
    const leaf = eligibilityLeaf(BigInt(proofs.rootIndex), x.address, BigInt(x.amount));
    assert.equal(StandardMerkleTree.verify(cp.root, [...ELIGIBILITY_LEAF_TYPES], [ELIGIBILITY_TAG, String(proofs.rootIndex), x.address, x.amount], x.proof), true);
    // The OZ library's leaf is the contract's, so the same proof verifies from the viem leaf by sorted-pair hashing.
    const tree = StandardMerkleTree.of([[ELIGIBILITY_TAG, String(proofs.rootIndex), x.address, x.amount]], [...ELIGIBILITY_LEAF_TYPES]);
    assert.equal(tree.leafHash([ELIGIBILITY_TAG, String(proofs.rootIndex), x.address, x.amount]), leaf);
    let h = leaf;
    for (const p of x.proof) h = keccak256((h.toLowerCase() < p.toLowerCase() ? `${h}${p.slice(2)}` : `${p}${h.slice(2)}`) as Hex);
    assert.equal(h, cp.root, `${x.address}: the proof folds to the root`);
  }
  // A leaf for another root index, or another amount, doesn't verify.
  const x = proofs.accounts[0];
  assert.equal(StandardMerkleTree.verify(cp.root, [...ELIGIBILITY_LEAF_TYPES], [ELIGIBILITY_TAG, "1", x.address, x.amount], x.proof), false);
  assert.equal(StandardMerkleTree.verify(cp.root, [...ELIGIBILITY_LEAF_TYPES], [ELIGIBILITY_TAG, "0", x.address, (BigInt(x.amount) + 1n).toString()], x.proof), false);
});

test("parity: the committed forge fixture is what scripts/eligibility-fixture.ts builds, with at least 20 holders and some zero", () => {
  assert.equal(readFileSync(FIXTURE_PATH, "utf8"), fixtureText());
  const f = JSON.parse(fixtureText()) as { holderCount: number; eligibilityTag: Hex; rootIndex: number; root: Hex; holders: Array<{ address: Address; amount: string; proof: Hex[] }> };
  assert.deepEqual(Object.keys(f), ["holderCount", "eligibilityTag", "rootIndex", "root", "holders"]);
  assert.equal(f.holderCount, f.holders.length);
  assert.ok(f.holderCount >= 20);
  assert.ok(f.holders.filter((h) => h.amount === "0").length >= 3);
  assert.equal(BigInt(f.rootIndex), FIXTURE_ROOT_INDEX);
  for (const h of f.holders) assert.deepEqual(Object.keys(h), ["address", "amount", "proof"]);
});

test("HH3: a checkpoint before the snapshot block is refused", () => {
  assert.throws(() => buildCheckpoint(input({ accounts: [A], credited: new Map(), checkpointBlock: 89n })), (e: unknown) => e instanceof FolderError && /before the snapshot block/.test(String(e)));
  assert.equal(buildCheckpoint(input({ accounts: [A], credited: new Map(), checkpointBlock: 90n, window: { windowStart: 90n, saleTx: keccak256(toHex("sale")), saleFirstLogIndex: 0 } })).amounts.length, 1, "the snapshot block itself is allowed");
});

// ---- the snapshot folder, read back

const folderFiles = (o: { csv?: string; config?: SnapshotConfig | null; proofs?: Record<string, unknown> } = {}) => {
  const rows: Array<[Address, bigint]> = [[A, 7n], [B, 5n]];
  const tree = StandardMerkleTree.of(rows.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
  const excluded = DEFAULT_EXCLUSIONS.map(([address, reason]) => ({ address, balance: "0", reason }));
  const proofs = { chainId: 31337, token: TOKEN, snapshotBlock: "90", creationBlock: "1", root: tree.root, excluded, otherLp: { decision: "include", pool: KAIRO_V3_POOL, positionManager: getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377"), skipped: null, poolAccount: { statedByHand: null } }, holders: rows.map(([a, b]) => ({ address: a, balance: b.toString(), proof: tree.getProof([a, b.toString()]) })), ...o.proofs };
  const config: SnapshotConfig = { chainId: 31337, token: TOKEN, snapshotBlock: 90n, creationBlock: 1n, lpPool: KAIRO_V3_POOL, positionManager: getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377"), otherLp: "include", ackPoolUnexplainedRaw: null, exclusions: new Map(DEFAULT_EXCLUSIONS as ReadonlyArray<[Address, string]>) };
  return { snapshotCsv: o.csv ?? `address,balance\n${A},7\n${B},5\n`, proofsJson: JSON.stringify(proofs), configJson: o.config === null ? null : configFile(o.config ?? config), root: tree.root };
};

test("HH3: the snapshot folder is read back, held to itself, and its config fingerprinted", () => {
  const f = folderFiles();
  const folder = parseSnapshotFolder(f);
  assert.equal(folder.snapshotRoot, f.root);
  assert.deepEqual(folder.accounts, [[A, 7n], [B, 5n]]);
  assert.equal(folder.config.otherLp, "include");
  assert.equal(folder.configFingerprint, keccak256(stringToBytes(f.configJson!)));
  assert.equal(parseSnapshotFolder({ ...f, configJson: null }).configFingerprint, null, "a folder from before HH3: config rebuilt from proofs.json");
  assert.throws(() => parseSnapshotFolder({ ...f, snapshotCsv: `address,balance\n${A},7\n${B},6\n` }), /isn't proofs.json's holders/);
  assert.throws(() => parseSnapshotFolder({ ...f, snapshotCsv: `address,balance\n${A},7\n` }), /aren't from one run/);
  assert.throws(() => parseSnapshotFolder({ ...f, snapshotCsv: `address,balance\n${A.toLowerCase()},7\n${B},5\n` }), /checksummed/);
  const other = folderFiles({ config: { ...parseSnapshotFolder(f).config, otherLp: "exclude" } });
  assert.throws(() => parseSnapshotFolder(other), /config.json doesn't match/);
  const noDead = folderFiles({ proofs: { excluded: [] } });
  assert.throws(() => parseSnapshotFolder({ ...noDead, configJson: null }), /built-in/);
});

test("R10-24: --ack-pool-unexplained-raw is normalised to one canonical decimal before it is written", () => {
  for (const [given, want] of [["0", "0"], ["000", "0"], ["007", "7"], [" 42 ", "42"], ["\t1000000000001\n", "1000000000001"]] as const) assert.equal(normaliseRaw(given), want, JSON.stringify(given));
  for (const bad of ["", " ", "+7", "-7", "7e3", "0x7", "1_000", "1 000", "7.0"]) assert.equal(normaliseRaw(bad), null, JSON.stringify(bad));
  // The written form is exactly what open-check accepts (its CANONICAL_DECIMAL).
  for (const given of ["007", " 42 ", "0"]) assert.match(normaliseRaw(given)!, /^(0|[1-9][0-9]*)$/);
});

test("R10-07: POOL_UNEXPLAINED names the unvaluable token ids and says what the figure is", () => {
  const unvaluable = [{ tokenId: 12n, owner: A, reason: "reverted" }, { tokenId: 3n, owner: B, reason: "reverted" }];
  const positions: LpPosition[] = [{ tokenId: 12n, owner: A, amount: 0n, ownerExcluded: false }, { tokenId: 3n, owner: B, amount: 0n, ownerExcluded: false }];
  assert.throws(() => accountPool({ poolBalance: 2n * POOL_DUST_RAW, positions, protocolFees: 0n, unvaluable }), (e: unknown) => {
    const m = String(e);
    return /unvaluable positions 3, 12/.test(m) && /the token sent straight to the pool plus the token in positions that couldn't be valued/.test(m) && /owner ruling on those positions comes before any acknowledgement/.test(m) && /credited 0/.test(m);
  });
  assert.throws(() => accountPool({ poolBalance: 2n * POOL_DUST_RAW, positions: [], protocolFees: 0n }), /No position was unvaluable/);
});

test("R10-23: the orphan-mint refusal cites AR-14's same-block rule", async () => {
  const { tokenIdsForMints } = await import("./lib.js");
  const hash = keccak256(toHex("orphan"));
  assert.throws(() => tokenIdsForMints([{ transactionHash: hash, logIndex: 3 }], new Map([[hash.toLowerCase(), []]])), (e: unknown) => /ORPHAN_MINT/.test(String(e)) && /AR-14/.test(String(e)) && /re-run at the same block; never fall back to an earlier block/.test(String(e)));
});

