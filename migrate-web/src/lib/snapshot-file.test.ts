/**
 * The snapshot file checked without a wallet (check an address, the progress card, the start list). safety.test.ts holds every
 * checkEligibility verdict, unedited; this file holds the split: the file-level check, the entry lookup, their totals and the memo.
 */
import { expect, test } from "vitest";
import { getAddress, type Address, type Hex } from "viem";
import { buildTree, snapshotFile } from "../../e2e/merkle";
import { _snapshotFileChecks, checkEligibility, checkSnapshotFile, lookupEntry, type SnapshotFile } from "./safety";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const TOKEN = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const entries = [
  { address: a(0xa11ce), balance: 1_000n * 10n ** 18n },
  { address: a(0xb0b), balance: 5n },
  { address: a(0xca401), balance: 777n * 10n ** 17n },
];
const make = (block: bigint) => snapshotFile({ chainId: 5042, token: TOKEN, snapshotBlock: block, entries, totalSupply: 10n ** 30n, pool: a(0x900), positionManager: a(0x901) });
const tree = buildTree(entries);
const facts = (block: bigint) => ({ chainId: 5042, merkleRoot: tree.root, snapshotBlock: block, oldToken: TOKEN });
const ok = (f: SnapshotFile) => {
  if (f.kind !== "ok") throw new Error(`refused: ${f.reason}`);
  return f;
};

test("the file-level check needs no wallet and gives the eligible total and the holder count from the leaves", () => {
  const f = ok(checkSnapshotFile(make(200n), facts(200n)));
  expect(f.count).toBe(3);
  expect(f.total).toBe(entries.reduce((s, e) => s + e.balance, 0n));
  expect(f.holders.map((h) => h.address).sort()).toEqual(entries.map((e) => e.address).sort());
});

test("the total and count come from the leaves the root was rebuilt from, not from the file's own summary fields", () => {
  const o = JSON.parse(make(201n));
  o.includedTotal = "1";
  o.holderCount = 999;
  const r = checkSnapshotFile(JSON.stringify(o), facts(201n));
  // Whatever the parser makes of the edited summary, a total is never taken from it.
  if (r.kind === "ok") expect([r.total, r.count]).toEqual([entries.reduce((s, e) => s + e.balance, 0n), 3]);
  else expect(r.reason).toBeTruthy();
});

test("every file-level refusal is the same verdict checkEligibility gives, for any wallet", () => {
  const good = make(202n);
  const cases: Array<[string, ReturnType<typeof facts>]> = [
    [good, { ...facts(202n), merkleRoot: `0x${"0".repeat(64)}` as Hex }],
    ["not json", facts(202n)],
    [good, { ...facts(202n), chainId: 1 }],
    [good, { ...facts(202n), oldToken: a(1) }],
    [good, { ...facts(202n), snapshotBlock: 203n }],
    [good, { ...facts(202n), merkleRoot: `0x${"77".repeat(32)}` as Hex }],
  ];
  for (const [text, chain] of cases) {
    const file = checkSnapshotFile(text, chain);
    expect(file.kind).toBe("refused");
    expect(checkEligibility(text, chain, entries[0].address)).toEqual(file);
    expect(checkEligibility(text, chain, a(0x5555))).toEqual(file);
  }
  // A deleted entry: the root no longer rebuilds, so "not in the snapshot" is never said of it.
  const o = JSON.parse(good);
  o.holders = o.holders.filter((h: { address: Address }) => h.address !== entries[1].address);
  const cut = checkSnapshotFile(JSON.stringify(o), facts(202n));
  expect(cut.kind).toBe("refused");
  expect((cut as { reason: string }).reason).toMatch(/don't rebuild the migration's on-chain root/);
});

test("the lookup: eligible with the exact balance and proof, or not in the snapshot, only from a file that passed", () => {
  const f = ok(checkSnapshotFile(make(204n), facts(204n)));
  for (const e of entries) expect(lookupEntry(f, tree.root, e.address)).toEqual({ kind: "eligible", snapshotBalance: e.balance, proof: tree.proofOf(e.address) });
  expect(lookupEntry(f, tree.root, entries[0].address.toLowerCase() as Address).kind).toBe("eligible");
  expect(lookupEntry(f, tree.root, a(0x5555))).toEqual({ kind: "not-in-snapshot" });
  // The proof is held to the root read from the chain, whatever the file said.
  expect(lookupEntry(f, `0x${"99".repeat(32)}` as Hex, entries[0].address).kind).toBe("refused");
});

test("the whole-file rebuild runs once per file and set of on-chain facts, not once per tick or per typed address", () => {
  const text = make(205n);
  const before = _snapshotFileChecks();
  const first = checkSnapshotFile(text, facts(205n));
  for (let i = 0; i < 50; i++) expect(checkSnapshotFile(text, { ...facts(205n) })).toBe(first);
  for (const e of entries) checkEligibility(text, facts(205n), e.address);
  checkEligibility(text, facts(205n), a(0x5555));
  expect(_snapshotFileChecks() - before).toBe(1);
  // Another file, or the same file against other on-chain facts, is checked again: a verdict is never reused across them.
  checkSnapshotFile(`${text} `, facts(205n));
  checkSnapshotFile(text, { ...facts(205n), merkleRoot: `0x${"77".repeat(32)}` as Hex });
  expect(_snapshotFileChecks() - before).toBe(3);
  expect(checkSnapshotFile(text, { ...facts(205n), merkleRoot: `0x${"77".repeat(32)}` as Hex }).kind).toBe("refused");
  expect(checkSnapshotFile(text, facts(205n))).toBe(first);
});
