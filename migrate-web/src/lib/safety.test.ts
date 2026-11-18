import { describe, expect, test } from "vitest";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import artifactJson, { deployedBytecode } from "@contracts-out/ArgusMigration.sol/ArgusMigration.json";
import { ARC_OWNER_SAFE, ARC_PORTAL } from "@tools/migration-checks.js";
import { buildTree, snapshotFile } from "../../e2e/merkle";
import { BLOCK, DEPLOY_TX, MIGRATION, migrationWorld, type MigrationArtifact, type WorldOptions } from "@tools/test-support/migration-world.js";
import { chainProblem, checkEligibility, migrationPinProblem, verifyMigration } from "./safety";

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
    const wallet = { getChainId: async () => 5042, getAddresses: async () => [a(1)], writeContract: async () => hash };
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
    const wallet = { getChainId: async () => 5042, getAddresses: async () => [a(1)], writeContract: async () => hash };
    const r = await sendChecked({ read: read as never, wallet: wallet as never, chain: {} as never, account: a(1), address: a(2), abi: [], functionName: "claim", args: [] });
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).toMatch(/cancelled this transaction/);
  });
});

// R9-32 (page): verifyMigration on a fake chain over the real ArgusMigration artifact. Each wrong deployment gets its own verdict:
// a hard refusal, a transient read failure, or owner-only (the proof-free actions stay offered). Each one also fails if the refusal
// helper `no` says ok: true.
describe("verifyMigration: every verdict, against a deliberately wrong deployment", () => {
  const artifact = artifactJson as unknown as MigrationArtifact;
  const OTHER = a(0xb0b00);
  const verify = (o: WorldOptions = {}) => verifyMigration(migrationWorld(artifact, o).client, MIGRATION, DEPLOY_TX);
  test("the PRD's deployment on Arc is ok, and nothing else", async () => {
    expect(await verify()).toStrictEqual({ ok: true });
  });
  test("an RPC on another chain is a hard refusal", async () => {
    expect(await verify({ chainId: 1 })).toStrictEqual({ ok: false, reason: "the RPC answers chain 1, not Arc" });
  });
  test("code that isn't the pin, a wrong provenance, an immutable or a duration: hard refusals, not owner-only, not transient", async () => {
    const cases: Array<[WorldOptions, RegExp]> = [
      [{ code: "0x6000" }, /^MIGRATION_CODE: /],
      [{ deployTx: { to: OTHER } }, /^MIGRATION_PROVENANCE: /],
      [{ state: { latePenaltyBps: 0 } }, /^MIGRATION_IMMUTABLES: .*latePenaltyBps 0/],
      [{ state: { sourcePool: OTHER } }, /^MIGRATION_IMMUTABLES: .*sourcePool/],
      [{ state: { claimDuration: 29n * 86_400n } }, /^MIGRATION_IMMUTABLES: claimDuration/],
      [{ state: { portal: OTHER } }, /^PORTAL_NOT_PINNED: /],
    ];
    for (const [o, re] of cases) {
      const v = await verify(o);
      expect(v.ok).toBe(false);
      expect(Object.keys(v).sort()).toEqual(["ok", "reason"]);
      expect((v as { reason: string }).reason).toMatch(re);
    }
  });
  test("a deployment the RPC can't find yet is transient: a good verdict on screen stands (round 3, L-2)", { timeout: 20_000 }, async () => {
    const v = await verify({ deployTx: null });
    expect(v).toMatchObject({ ok: false, transient: true });
    expect((v as { reason: string }).reason).toMatch(/has no mined transaction/);
  });
  test("an initial owner other than the pinned Safe is a hard SAFE_NOT_PINNED, even when the Safe owns it now (round 4, L-2)", async () => {
    const v = await verify({ initialOwner: OTHER });
    expect(Object.keys(v).sort()).toEqual(["ok", "reason"]);
    expect((v as { reason: string }).reason).toMatch(/^SAFE_NOT_PINNED: this deployment's initial owner is 0x0+B0b00/i);
  });
  test("the owner, a pending owner and the line's Safe are owner-only: refused, with claim, refund and cancelStale still offered", async () => {
    const cases: Array<[WorldOptions, RegExp]> = [
      [{ state: { owner: OTHER }, initialOwner: ARC_OWNER_SAFE }, /^OWNER_NOT_SAFE: /],
      [{ state: { pendingOwner: OTHER } }, /^PENDING_OWNER: /],
      [{ atHead: { pendingOwner: OTHER } }, /at the head/],
      [{ lineSafe: OTHER }, /^LINE_SAFE_NOT_PINNED: /],
    ];
    for (const [o, re] of cases) {
      const v = await verify(o);
      expect(v).toMatchObject({ ok: false, ownerOnly: true });
      expect((v as { transient?: boolean }).transient).toBeUndefined();
      expect((v as { reason: string }).reason).toMatch(re);
    }
  });
  test("a read that fails is transient, never ok and never a verdict", async () => {
    const v = await verify({ failMethod: "eth_chainId" });
    expect(v).toMatchObject({ ok: false, transient: true });
    expect((v as { reason: string }).reason).toMatch(/^the migration couldn't be read: /);
  });
});

describe("checkEligibility's refusals, by reason", () => {
  test("no root on chain yet is named as such", () => {
    const r = checkEligibility(file, { ...chain, merkleRoot: `0x${"0".repeat(64)}` as Hex }, ALICE);
    expect((r as { reason: string }).reason).toMatch(/has no snapshot root yet/);
  });
  test("a zero-balance entry whose root is the chain's is refused for the zero, before the proof", () => {
    const zero = [...entries, { address: a(0xf), balance: 0n }];
    const t = buildTree(zero);
    const o = JSON.parse(file);
    o.holders.push({ address: a(0xf), balance: "0", proof: t.proofOf(a(0xf)) });
    o.root = t.root;
    for (const h of o.holders) h.proof = t.proofOf(h.address);
    const r = checkEligibility(JSON.stringify(o), { ...chain, merkleRoot: t.root }, ALICE);
    expect(r.kind).toBe("refused");
    expect((r as { reason: string }).reason).toMatch(/has a zero-balance entry/);
  });
  test("a wallet listed twice in a file whose root is the chain's is refused as listed twice", () => {
    const twice = [...entries, { address: ALICE, balance: 1n }];
    const t = buildTree(twice);
    const o = JSON.parse(file);
    o.root = t.root;
    o.holders = twice.map((e) => ({ address: e.address, balance: e.balance.toString(), proof: [] }));
    const r = checkEligibility(JSON.stringify(o), { ...chain, merkleRoot: t.root }, ALICE);
    expect(r.kind).toBe("refused");
    expect((r as { reason: string }).reason).toMatch(/lists this wallet twice/);
  });
});
