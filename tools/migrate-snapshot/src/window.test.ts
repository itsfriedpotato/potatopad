/**
 * HH6 (owner ruling 2026-11-20): the checkpoint window, Andrew's lowest-balance rule. No network: these drive window.ts and
 * checkpoint-lib.ts with in-memory logs, the same functions checkpoint.ts runs on the chain's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { buildCheckpoint, FolderError, parsePreviousCheckpoint, type CheckpointInput } from "./checkpoint-lib.js";
import { applyTransfers, DEAD, KAIRO_V3_POOL, ReplayError, ZERO, type TransferLike } from "./lib.js";
import { lowestWalletBalances, lpByOwner, touchedBeforeSale, windowCredit, type ManagerLog, type SaleCut } from "./window.js";

const A = getAddress("0x00000000000000000000000000000000000000a1");
const B = getAddress("0x00000000000000000000000000000000000000b2");
const C = getAddress("0x00000000000000000000000000000000000000c3");
const OUTSIDE = getAddress("0x00000000000000000000000000000000000beef1");
const POOL = KAIRO_V3_POOL;
const E = 10n ** 18n;
const SALE_BLOCK = 200n;
// The sale transaction's first log is index 10 of block 200: logs 0..9 are earlier transactions in the block, 10+ the sale and after.
const CUT: SaleCut = { saleBlock: SALE_BLOCK, firstLogIndex: 10 };
const t = (from: Address, to: Address, value: bigint, blockNumber: bigint, logIndex: number): TransferLike => ({ from, to, value, blockNumber, logIndex, transactionHash: keccak256(toHex(`${blockNumber}:${logIndex}`)) as Hex });

/** The rule M1.11 shipped: the balance at the end of the sale's block. */
const endOfBlock = (start: ReadonlyMap<Address, bigint>, logs: readonly TransferLike[]) => {
  const m = new Map(start);
  applyTransfers(m, logs);
  return m;
};

const checkpoint = (o: { accounts: Address[]; credited: Map<Address, bigint>; snapshot: Map<Address, bigint>; deposits?: Map<Address, bigint>; previous?: Array<Map<Address, bigint>>; windowStart?: bigint }) => {
  const input: CheckpointInput = {
    chainId: 5042,
    token: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"),
    migration: getAddress("0x00000000000000000000000000000000000a1600"),
    rootIndex: BigInt(o.previous?.length ?? 0),
    checkpointBlock: SALE_BLOCK,
    checkpointBlockHash: keccak256(toHex("block 200")),
    snapshotRoot: keccak256(toHex("snapshot root")),
    snapshotBlock: 100n,
    configFingerprint: null,
    accounts: o.accounts,
    credited: o.credited,
    deposits: new Map(o.accounts.map((a) => [a, { deposited: o.deposits?.get(a) ?? 0n, lateDeposited: 0n }])),
    snapshotAmounts: o.snapshot,
    previous: o.previous ?? [],
    window: { windowStart: o.windowStart ?? SALE_BLOCK, saleTx: keccak256(toHex("the sale")), saleFirstLogIndex: CUT.firstLogIndex },
  };
  return buildCheckpoint(input);
};

test("HH6 (the M1.11 known gap): selling before the sale transaction and buying back after it, in the sale's block, is capped", () => {
  const start = new Map([[A, 1_000n * E]]);
  // In the sale's block: A sells 900 before the sale (log 3), the sale runs (logs 10..12), A buys 900 back after it (log 15).
  const logs = [t(A, POOL, 900n * E, SALE_BLOCK, 3), t(OUTSIDE, POOL, 5n * E, SALE_BLOCK, 11), t(POOL, A, 900n * E, SALE_BLOCK, 15)];
  // Fail before: the M1.11 rule (end of the sale's block) gives A its whole 1,000.
  assert.equal(endOfBlock(new Map([...start, [OUTSIDE, 5n * E], [POOL, 0n]]), logs).get(A), 1_000n * E, "the old rule credits the whole balance");
  // Pass after: the lowest balance up to the sale transaction is 100.
  const low = lowestWalletBalances({ accounts: [A], start, logs, windowStart: SALE_BLOCK, cut: CUT });
  assert.equal(low.get(A), 100n * E);
  const cp = checkpoint({ accounts: [A], credited: windowCredit({ accounts: [A], wallet: low, lpStart: new Map(), lpBeforeSale: new Map() }).credited, snapshot: new Map([[A, 1_000n * E]]) });
  assert.deepEqual(cp.amounts, [[A, 100n * E]]);
  assert.equal(cp.lateTotal, 100n * E);
});

test("HH6: the sale transaction and every log after it are not seen; a log earlier in the sale's block is", () => {
  const start = new Map([[A, 50n]]);
  const low = lowestWalletBalances({ accounts: [A], start, logs: [t(A, POOL, 20n, SALE_BLOCK, 9), t(A, POOL, 30n, SALE_BLOCK, 10)], windowStart: SALE_BLOCK, cut: CUT });
  assert.equal(low.get(A), 30n, "log 9 (before the sale) counts, log 10 (the sale's first) doesn't");
});

test("HH6: a dump and rebuy entirely before the window start is not penalised beyond the window rule", () => {
  // Window from block 150 (stated earlier start). A dumped everything at block 120 and bought it all back at block 130.
  const history = [t(ZERO, A, 1_000n * E, 90n, 0), t(A, POOL, 1_000n * E, 120n, 0), t(POOL, A, 1_000n * E, 130n, 0)];
  const start = endOfBlock(new Map(), history.concat([t(ZERO, POOL, 1_000n * E, 89n, 0)]));
  const low = lowestWalletBalances({ accounts: [A], start, logs: [], windowStart: 150n, cut: CUT });
  assert.equal(low.get(A), 1_000n * E, "the dump at 120 and the rebuy at 130 are before the window: A keeps its whole quota");
  // And a dump inside the window, at block 160, is caught however soon it is bought back.
  const inside = lowestWalletBalances({ accounts: [A], start, logs: [t(A, POOL, 1_000n * E, 160n, 0), t(POOL, A, 1_000n * E, 160n, 1)], windowStart: 150n, cut: CUT });
  assert.equal(inside.get(A), 0n);
});

test("HH6 (accepted by the owner): a holder moving KAIRO between its own wallets inside the window is capped for what it moved", () => {
  // A and B are one person's wallets, both in the snapshot at 600 and 400. A sends B 500 inside the window, B sends it back.
  const start = new Map([[A, 600n], [B, 400n]]);
  const logs = [t(A, B, 500n, 180n, 0), t(B, A, 500n, 190n, 0)];
  const low = lowestWalletBalances({ accounts: [A, B], start, logs, windowStart: 170n, cut: CUT });
  assert.equal(low.get(A), 100n);
  assert.equal(low.get(B), 400n, "B's balance only rose");
  const cp = checkpoint({ accounts: [A, B], credited: windowCredit({ accounts: [A, B], wallet: low, lpStart: new Map(), lpBeforeSale: new Map() }).credited, snapshot: new Map([[A, 600n], [B, 400n]]), windowStart: 170n });
  assert.deepEqual(cp.amounts, [[A, 100n], [B, 400n]], "A loses the 500 it moved; B is held at its snapshot amount");
});

test("HH6: an LP holder who removes liquidity and sells it before the sale transaction, in the sale's block, is capped", () => {
  // At the end of block 199 A's position 7 is worth 300 KAIRO, and A's wallet holds 50. In block 200, before the sale: the manager's
  // DecreaseLiquidity and Collect for 7 (logs 1, 2), the pool pays A 300 (log 3), A sells 300 into the pool (log 5). After the sale A
  // adds it all back (an IncreaseLiquidity, log 20): at the end of the block A looks exactly as it did.
  const manager: ManagerLog[] = [
    { blockNumber: SALE_BLOCK, logIndex: 1, kind: "decrease", tokenId: 7n },
    { blockNumber: SALE_BLOCK, logIndex: 2, kind: "collect", tokenId: 7n },
    { blockNumber: SALE_BLOCK, logIndex: 20, kind: "other", tokenId: null },
    // Position 8 is touched only after the sale: it keeps its credit.
    { blockNumber: SALE_BLOCK, logIndex: 21, kind: "decrease", tokenId: 8n },
  ];
  const touched = touchedBeforeSale(manager, CUT);
  assert.deepEqual([...touched], [7n]);
  const positions = [
    { tokenId: 7n, owner: A, amount: 300n, ownerExcluded: false },
    { tokenId: 8n, owner: B, amount: 40n, ownerExcluded: false },
  ];
  const lpBefore = lpByOwner(positions, touched);
  const lpStart = lpByOwner(positions);
  const low = lowestWalletBalances({ accounts: [A, B], start: new Map([[A, 50n]]), logs: [t(POOL, A, 300n, SALE_BLOCK, 3), t(A, POOL, 300n, SALE_BLOCK, 5)], windowStart: SALE_BLOCK, cut: CUT });
  const w = windowCredit({ accounts: [A, B], wallet: low, lpStart, lpBeforeSale: lpBefore });
  assert.equal(w.credited.get(A), 50n, "A: its wallet's 50, and its position is credited 0 immediately before the sale");
  assert.equal(w.credited.get(B), 40n, "B's position was touched after the sale only");
  // Fail before: M1.11 valued LP at the end of the sale's block, where A's re-added position is whole again.
  assert.equal(lpByOwner(positions).get(A), 300n);
});

test("HH6: the LP credit is the lower of the window start and immediately before the sale", () => {
  const w = windowCredit({ accounts: [A, B, C], wallet: new Map(), lpStart: new Map([[A, 10n], [B, 30n]]), lpBeforeSale: new Map([[A, 25n], [B, 5n], [C, 9n]]) });
  assert.deepEqual([...w.credited], [[A, 10n], [B, 5n], [C, 0n]], "C's position didn't exist at the window start");
});

test("HH6 and the dEaD ruling: dEaD's positions and dEaD itself never get a credit; a burn to dEaD inside the window lowers the burner", () => {
  const positions = [
    { tokenId: 1n, owner: DEAD, amount: 9n * E, ownerExcluded: true },
    { tokenId: 2n, owner: A, amount: 5n, ownerExcluded: false },
  ];
  assert.deepEqual([...lpByOwner(positions)], [[A, 5n]]);
  const low = lowestWalletBalances({ accounts: [A], start: new Map([[A, 100n]]), logs: [t(A, DEAD, 60n, 180n, 0)], windowStart: 170n, cut: CUT });
  assert.equal(low.get(A), 40n);
  const cp = checkpoint({ accounts: [A], credited: windowCredit({ accounts: [A], wallet: low, lpStart: lpByOwner(positions), lpBeforeSale: lpByOwner(positions) }).credited, snapshot: new Map([[A, 200n]]), windowStart: 170n });
  assert.deepEqual(cp.amounts, [[A, 45n]], "dEaD has no leaf: only snapshot accounts do");
});

test("HH6: no leaf rises above the snapshot amount or an earlier root's amount, and lateTotal is the sum of what is left to late-claim", () => {
  const credited = new Map([[A, 900n], [B, 50n], [C, 10n]]);
  const snapshot = new Map([[A, 500n], [B, 400n], [C, 300n]]);
  const prev = new Map([[A, 450n], [B, 400n], [C, 5n]]);
  // B deposited 200 on time: its leaf is 50 + 200 = 250, and 50 is left to late-claim.
  const cp = checkpoint({ accounts: [A, B, C], credited, snapshot, deposits: new Map([[B, 200n]]), previous: [prev] });
  assert.deepEqual(cp.amounts, [[A, 450n], [B, 250n], [C, 5n]]);
  assert.equal(cp.cappedBySnapshot, 1);
  assert.equal(cp.cappedByPrevious, 2);
  assert.equal(cp.lateTotal, 450n + 50n + 5n);
  const m = JSON.parse(cp.files["manifest.json"]);
  assert.equal(m.lateTotal, "505");
  assert.equal(m.previousRoots, 1);
  // A depositor who deposited everything adds nothing to L.
  assert.equal(checkpoint({ accounts: [A], credited: new Map(), snapshot: new Map([[A, 70n]]), deposits: new Map([[A, 70n]]) }).lateTotal, 0n);
});

test("HH6: an earlier root's folder is read back and held to its own root; a leaf outside the snapshot is refused", () => {
  const first = checkpoint({ accounts: [A, B], credited: new Map([[A, 5n]]), snapshot: new Map([[A, 9n], [B, 9n]]) });
  const back = parsePreviousCheckpoint(first.files["proofs.json"]);
  assert.equal(back.root, first.root);
  assert.equal(back.rootIndex, 0);
  assert.equal(back.saleTx, keccak256(toHex("the sale")));
  assert.deepEqual([...back.amounts], [[A, 5n], [B, 0n]]);
  const tampered = JSON.parse(first.files["proofs.json"]);
  tampered.accounts[0].amount = "6";
  assert.throws(() => parsePreviousCheckpoint(JSON.stringify(tampered)), (e: unknown) => e instanceof FolderError && /leaves have root/.test(String(e)));
  assert.throws(() => checkpoint({ accounts: [A], credited: new Map(), snapshot: new Map([[A, 9n]]), previous: [new Map([[A, 1n], [C, 1n]])] }), (e: unknown) => e instanceof FolderError && /isn't in snapshot.csv/.test(String(e)));
});

test("HH6: the same window replay twice gives byte-identical files", () => {
  const build = () => {
    const start = new Map([[A, 1_000n], [B, 7n]]);
    const logs = [t(A, B, 100n, 199n, 4), t(B, POOL, 50n, SALE_BLOCK, 2), t(A, POOL, 900n, SALE_BLOCK, 12)];
    const low = lowestWalletBalances({ accounts: [A, B, C], start, logs: [...logs].reverse(), windowStart: 190n, cut: CUT });
    return checkpoint({ accounts: [A, B, C], credited: windowCredit({ accounts: [A, B, C], wallet: low, lpStart: new Map([[C, 3n]]), lpBeforeSale: new Map([[C, 4n]]) }).credited, snapshot: new Map([[A, 1_000n], [B, 100n], [C, 100n]]), windowStart: 190n });
  };
  const one = build();
  const two = build();
  for (const name of ["checkpoint.csv", "root.txt", "proofs.json", "manifest.json"] as const) assert.equal(one.files[name], two.files[name], name);
  assert.deepEqual(one.amounts, [[A, 900n], [B, 7n], [C, 3n]]);
});

test("HH6: a log outside the window, a repeated log, or a balance going negative is refused", () => {
  const base = { accounts: [A], start: new Map([[A, 10n]]), windowStart: 150n, cut: CUT };
  assert.throws(() => lowestWalletBalances({ ...base, logs: [t(A, POOL, 1n, 149n, 0)] }), (e: unknown) => e instanceof ReplayError && /outside the window/.test(String(e)));
  assert.throws(() => lowestWalletBalances({ ...base, logs: [t(A, POOL, 1n, 201n, 0)] }), (e: unknown) => e instanceof ReplayError && /outside the window/.test(String(e)));
  assert.throws(() => lowestWalletBalances({ ...base, logs: [t(A, POOL, 1n, 160n, 0), t(A, POOL, 1n, 160n, 0)] }), (e: unknown) => e instanceof ReplayError && /two logs/.test(String(e)));
  assert.throws(() => lowestWalletBalances({ ...base, logs: [t(A, POOL, 11n, 160n, 0)] }), (e: unknown) => e instanceof ReplayError && /negative/.test(String(e)));
  assert.throws(() => touchedBeforeSale([{ blockNumber: 199n, logIndex: 0, kind: "decrease", tokenId: 1n }], CUT), (e: unknown) => e instanceof ReplayError);
  assert.throws(() => touchedBeforeSale([{ blockNumber: 149n, logIndex: 0, kind: "decrease", tokenId: 1n }], CUT, 150n), (e: unknown) => e instanceof ReplayError);
});

test("tools audit round 1, L-1: an LP holder who removes liquidity, sells, rebuys and re-adds inside a multi-block window loses it", () => {
  // A holds wallet 50 and position 9 worth 100 at the window start (block 150) and again at the end of block 199. At block 170 the
  // manager logs DecreaseLiquidity and Collect for 9; A sells the 100, buys it back, and re-adds at block 180.
  const positions = [{ tokenId: 9n, owner: A, amount: 100n, ownerExcluded: false }];
  const managerLogs: ManagerLog[] = [
    { blockNumber: 170n, logIndex: 0, kind: "decrease", tokenId: 9n },
    { blockNumber: 170n, logIndex: 1, kind: "collect", tokenId: 9n },
    { blockNumber: 180n, logIndex: 0, kind: "other", tokenId: null },
  ];
  // Fail before: only the sale's block was read, so the position kept its whole credit.
  const before = windowCredit({ accounts: [A], wallet: new Map([[A, 50n]]), lpStart: lpByOwner(positions), lpBeforeSale: lpByOwner(positions, touchedBeforeSale(managerLogs.filter((l) => l.blockNumber === SALE_BLOCK), CUT, 150n)) });
  assert.equal(before.credited.get(A), 150n);
  // Pass after: touched anywhere in the window, credited 0 before the sale. A held at least 50 throughout.
  const after = windowCredit({ accounts: [A], wallet: new Map([[A, 50n]]), lpStart: lpByOwner(positions), lpBeforeSale: lpByOwner(positions, touchedBeforeSale(managerLogs, CUT, 150n)) });
  assert.equal(after.credited.get(A), 50n);
});
