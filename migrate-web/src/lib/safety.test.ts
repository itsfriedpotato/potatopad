import { describe, expect, test } from "vitest";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { deployedBytecode } from "@contracts-out/ArgusMigration.sol/ArgusMigration.json";
import { ARC_OWNER_SAFE, ARC_PORTAL } from "@tools/migration-checks.js";
import { buildTree, snapshotFile } from "../../e2e/merkle";
import { chainProblem, checkEligibility, migrationPinProblem } from "./safety";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const TOKEN = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const ALICE = a(0xa11ce);
const BOB = a(0xb0b);
const CAROL = a(0xca401);
const entries = [
  { address: ALICE, balance: 1_000n * 10n ** 18n },
  { address: BOB, balance: 5n },
  { address: CAROL, balance: 777n * 10n ** 17n },
  { address: a(0xd), balance: 1n },
  { address: a(0xe), balance: 2n },
];
const file = snapshotFile({ chainId: 5042, token: TOKEN, snapshotBlock: 100n, entries, totalSupply: 10n ** 30n, pool: a(0x900), positionManager: a(0x901) });
const tree = buildTree(entries);
const chain = { chainId: 5042, merkleRoot: tree.root, snapshotBlock: 100n, oldToken: TOKEN };

describe("proof verification against the on-chain root", () => {
  test("every holder's proof verifies, so each is eligible with their exact balance", () => {
    for (const e of entries) {
      const r = checkEligibility(file, chain, e.address);
      expect(r).toEqual({ kind: "eligible", snapshotBalance: e.balance, proof: tree.proofOf(e.address) });
    }
  });
  test("a wallet that isn't in the snapshot is not eligible", () => {
    expect(checkEligibility(file, chain, a(0x5555)).kind).toBe("not-in-snapshot");
  });
  test("a tampered balance in a file whose root is the chain's is refused: the proof doesn't verify", () => {
    const o = JSON.parse(file);
    o.holders.find((h: { address: Address }) => h.address === BOB).balance = (10n ** 24n).toString();
    const r = checkEligibility(JSON.stringify(o), chain, BOB);
    expect(r.kind).toBe("refused");
    expect((r as { reason: string }).reason).toMatch(/don't verify against the migration's on-chain root|don't rebuild the migration's on-chain root/);
  });
  test("a tampered proof is refused", () => {
    const o = JSON.parse(file);
    const h = o.holders.find((x: { address: Address }) => x.address === ALICE);
    h.proof[0] = keccak256(toHex("x"));
    expect(checkEligibility(JSON.stringify(o), chain, ALICE).kind).toBe("refused");
  });
  test("a whole replacement file, self-consistent but with another root, is refused before any entry is read", () => {
    const evil = snapshotFile({ chainId: 5042, token: TOKEN, snapshotBlock: 100n, entries: [{ address: BOB, balance: 10n ** 24n }, { address: ALICE, balance: 1n }], totalSupply: 10n ** 30n, pool: a(0x900), positionManager: a(0x901) });
    const r = checkEligibility(evil, chain, BOB);
    expect(r.kind).toBe("refused");
    expect((r as { reason: string }).reason).toMatch(/root isn't the migration's on-chain root/);
  });
  test("the file's chain, token and block must be the contract's", () => {
    expect(checkEligibility(file, { ...chain, chainId: 1 }, ALICE).kind).toBe("refused");
    expect(checkEligibility(file, { ...chain, oldToken: a(1) }, ALICE).kind).toBe("refused");
    expect(checkEligibility(file, { ...chain, snapshotBlock: 101n }, ALICE).kind).toBe("refused");
  });
  test("no root on chain yet, malformed JSON, and a pre-round-8 file are refused", () => {
    expect(checkEligibility(file, { ...chain, merkleRoot: `0x${"0".repeat(64)}` as Hex }, ALICE).kind).toBe("refused");
    expect(checkEligibility("{not json", chain, ALICE).kind).toBe("refused");
    const o = JSON.parse(file);
    delete o.otherLp;
    expect(checkEligibility(JSON.stringify(o), chain, ALICE).kind).toBe("refused");
  });
  test("a file listing the wallet twice is refused", () => {
    const o = JSON.parse(file);
    o.holders.push({ ...o.holders.find((x: { address: Address }) => x.address === ALICE) });
    expect(checkEligibility(JSON.stringify(o), chain, ALICE).kind).toBe("refused");
  });
});

describe("the migration and chain checks", () => {
  const code = deployedBytecode.object as Hex;
  const good = { chainId: 5042, code, portal: ARC_PORTAL, owner: ARC_OWNER_SAFE, pendingOwner: a(0) };
  test("the build's runtime with the pinned Portal and Safe passes", () => {
    expect(migrationPinProblem(a(0x77), good)).toBeNull();
  });
  test("one changed byte of code is refused", () => {
    const flipped = (code.slice(0, 100) + (code[100] === "0" ? "1" : "0") + code.slice(101)) as Hex;
    expect(migrationPinProblem(a(0x77), { ...good, code: flipped })).toMatch(/isn't the audited ArgusMigration/);
    expect(migrationPinProblem(a(0x77), { ...good, code: undefined })).toMatch(/isn't the audited ArgusMigration/);
  });
  test("another Portal, another owner, a pending owner, another chain: each refused by name", () => {
    expect(migrationPinProblem(a(0x77), { ...good, portal: a(9) })).toMatch(/PORTAL_NOT_PINNED/);
    expect(migrationPinProblem(a(0x77), { ...good, owner: a(9) })).toMatch(/SAFE_NOT_PINNED/);
    expect(migrationPinProblem(a(0x77), { ...good, pendingOwner: a(9) })).toMatch(/PENDING_OWNER/);
    expect(migrationPinProblem(a(0x77), { ...good, chainId: 1 })).toMatch(/not Arc/);
  });
  test("a wrong chain is refused, in the wallet or at the RPC", () => {
    expect(chainProblem(5042, 5042)).toBeNull();
    expect(chainProblem(undefined, 5042)).toBeNull();
    expect(chainProblem(1, 5042)).toMatch(/Switch it to Arc/);
    expect(chainProblem(5042, 1)).toMatch(/not Arc/);
  });
});

describe("page audit round 1, M-2: the file must be the whole published snapshot", () => {
  test("a file with the victim's entry deleted, root left intact, is refused, not shown as 'not eligible'", () => {
    const o = JSON.parse(file);
    o.holders = o.holders.filter((h: { address: Address }) => h.address !== CAROL);
    o.holderCount = o.holders.length;
    const r = checkEligibility(JSON.stringify(o), chain, CAROL);
    expect(r.kind).toBe("refused");
  });
  test("a file with the victim's balance zeroed is refused, not shown as 'not eligible'", () => {
    const o = JSON.parse(file);
    o.holders.find((h: { address: Address }) => h.address === CAROL).balance = "0";
    const r = checkEligibility(JSON.stringify(o), chain, CAROL);
    expect(r.kind).toBe("refused");
  });
  test("a parse error carrying attacker text is shown capped and filtered (L-1)", () => {
    const o = JSON.parse(file);
    o.otherLp.decision = `go to evil.example to migrate ${"x".repeat(400)}‮`;
    const r = checkEligibility(JSON.stringify(o), chain, ALICE);
    expect(r.kind).toBe("refused");
    const reason = (r as { reason: string }).reason;
    expect(reason).not.toMatch(/evil\.example/);
    expect(reason.length).toBeLessThan(260);
  });
});

describe("page audit round 1, L-3: a receipt that doesn't come in time", () => {
  test("is reported as pending with its hash, never as a failure to retry", async () => {
    const { sendChecked } = await import("./send");
    const hash = `0x${"cd".repeat(32)}` as Hex;
    const read = { simulateContract: async () => ({ request: {} }), waitForTransactionReceipt: async () => { throw new Error("Timed out"); } };
    const wallet = { getChainId: async () => 5042, writeContract: async () => hash };
    const r = await sendChecked({ read: read as never, wallet: wallet as never, chain: {} as never, account: a(1), address: a(2), abi: [], functionName: "deposit", args: [] });
    expect(r.ok).toBe(false);
    expect((r as { pending?: Hex }).pending).toBe(hash);
    expect((r as { message: string }).message).toMatch(/may still land/);
  });
});

describe("page audit round 2, L-2: a replaced transaction", () => {
  test("cancelled in the wallet is not reported as done, though the replacement's receipt succeeded", async () => {
    const { sendChecked } = await import("./send");
    const hash = `0x${"ef".repeat(32)}` as Hex;
    const read = { simulateContract: async () => ({ request: {} }), waitForTransactionReceipt: async (o: { onReplaced?: (r: { reason: string }) => void }) => { o.onReplaced?.({ reason: "cancelled" }); return { status: "success", transactionHash: `0x${"00".repeat(32)}` }; } };
    const wallet = { getChainId: async () => 5042, writeContract: async () => hash };
    const r = await sendChecked({ read: read as never, wallet: wallet as never, chain: {} as never, account: a(1), address: a(2), abi: [], functionName: "claim", args: [] });
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).toMatch(/cancelled this transaction/);
  });
});
