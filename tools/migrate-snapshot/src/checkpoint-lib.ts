/**
 * HH3 (owner ruling 2026-11-20): the pure half of the checkpoint command. HH6 (same day): the leaf is the window credit plus deposits,
 * capped at the snapshot amount and every earlier root, and the manifest carries lateTotal (HH5's L). Reads a snapshot folder back, and builds an eligibility
 * tree whose leaves match ArgusMigration._lateLimit byte for byte:
 *
 *   leaf = keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex, account, amount))))
 *
 * which is OpenZeppelin's StandardMerkleTree with leaf encoding ["bytes32","uint256","address","uint256"], verified with OZ
 * MerkleProof (sorted pairs). No network here: checkpoint.ts does the reads, and the tests drive this with in-memory data.
 */
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, getAddress, isAddress, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { DEFAULT_EXCLUSIONS, type DeadDirectPosition } from "./lib.js";

/** keccak256("ArgusMigration.eligibility.v1"), ArgusMigration.ELIGIBILITY_TAG. */
export const ELIGIBILITY_TAG: Hex = keccak256(stringToBytes("ArgusMigration.eligibility.v1"));
export const ELIGIBILITY_LEAF_TYPES = ["bytes32", "uint256", "address", "uint256"] as const;

export class FolderError extends Error {}

/** The contract's exact leaf, computed with viem alone (no OZ library), for parity checks. */
export function eligibilityLeaf(rootIndex: bigint, account: Address, amount: bigint): Hex {
  const inner = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "uint256" }], [ELIGIBILITY_TAG, rootIndex, account, amount]));
  return keccak256(inner);
}

// ---- the snapshot run's configuration (config.json), written by snapshot.ts and read back here

export interface SnapshotConfig {
  chainId: number;
  token: Address;
  snapshotBlock: bigint;
  creationBlock: bigint;
  lpPool: Address | "none";
  positionManager: Address;
  /** The other-LP decision the run recorded: none when no owner outside the exclusions held any. */
  otherLp: "none" | "include" | "exclude";
  ackPoolUnexplainedRaw: string | null;
  exclusions: ReadonlyMap<Address, string>;
}

const json = (o: unknown) => JSON.stringify(o, null, 2) + "\n";
const byAddress = <T>(m: ReadonlyMap<Address, T>) => [...m.entries()].sort((x, y) => (x[0].toLowerCase() < y[0].toLowerCase() ? -1 : 1));

/** config.json's exact bytes: fixed key order, exclusions sorted by address. Its keccak256 is the config fingerprint. */
export function configFile(c: SnapshotConfig): string {
  return json({
    chainId: c.chainId,
    token: c.token,
    snapshotBlock: c.snapshotBlock.toString(),
    creationBlock: c.creationBlock.toString(),
    lpPool: c.lpPool,
    positionManager: c.positionManager,
    otherLp: c.otherLp,
    ackPoolUnexplainedRaw: c.ackPoolUnexplainedRaw,
    exclusions: byAddress(c.exclusions).map(([address, reason]) => ({ address, reason })),
  });
}

/** Owner ruling 2026-11-20: proofs.json's otherLp.deadDirectPositions, left out when there are none. */
export function deadDirectField(list: readonly DeadDirectPosition[]): { deadDirectPositions?: Array<{ owner: Address; tickLower: number; tickUpper: number; kairo: string }> } {
  if (list.length === 0) return {};
  return { deadDirectPositions: list.map((d) => ({ owner: d.owner, tickLower: d.tickLower, tickUpper: d.tickUpper, kairo: d.amount.toString() })) };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const need = (cond: unknown, why: string): void => {
  if (!cond) throw new FolderError(why);
};
const digits = (name: string, v: unknown): bigint => {
  need(typeof v === "string" && /^(0|[1-9][0-9]*)$/.test(v), `${name} must be canonical decimal digits in a string: got ${JSON.stringify(v)}`);
  return BigInt(v as string);
};
const address = (name: string, v: unknown): Address => {
  need(typeof v === "string" && isAddress(v, { strict: false }), `${name} must be an address: got ${JSON.stringify(v)}`);
  return getAddress(v as string);
};

export interface SnapshotFolder {
  chainId: number;
  token: Address;
  snapshotBlock: bigint;
  creationBlock: bigint;
  /** proofs.json's root, recomputed from snapshot.csv. */
  snapshotRoot: Hex;
  /** snapshot.csv, in its order. */
  accounts: Array<[Address, bigint]>;
  config: SnapshotConfig;
  /** keccak256 of config.json's bytes, or null for a folder written before HH3 (the config is then rebuilt from proofs.json). */
  configFingerprint: Hex | null;
}

/** snapshot.csv: the exact header, then address,balance per line, each address once, checksummed, balances canonical. */
export function parseSnapshotCsv(text: string): Array<[Address, bigint]> {
  const lines = text.split("\n");
  need(lines[lines.length - 1] === "", "snapshot.csv must end with a newline");
  lines.pop();
  need(lines[0] === "address,balance", `snapshot.csv's header must be "address,balance": got ${JSON.stringify(lines[0])}`);
  const seen = new Set<Address>();
  return lines.slice(1).map((line, i) => {
    const m = /^(0x[0-9a-fA-F]{40}),(0|[1-9][0-9]*)$/.exec(line);
    need(m && isAddress(m[1], { strict: true }) && m[1] === getAddress(m[1]), `snapshot.csv line ${i + 2} isn't a checksummed address and a raw balance: ${JSON.stringify(line)}`);
    const a = getAddress(m![1]);
    need(!seen.has(a), `snapshot.csv names ${a} twice`);
    seen.add(a);
    return [a, BigInt(m![2])];
  });
}

/**
 * The snapshot folder, read back and held to itself: snapshot.csv must be exactly proofs.json's holders, and its tree's root
 * proofs.json's root. The run's config is config.json's, held to proofs.json; a folder from before HH3 has no config.json, and its
 * config is rebuilt from proofs.json alone (the exclusions, the LP pool, the manager, the decision, the stated figure).
 */
export function parseSnapshotFolder(files: { snapshotCsv: string; proofsJson: string; configJson: string | null }): SnapshotFolder {
  const accounts = parseSnapshotCsv(files.snapshotCsv);
  let p: unknown;
  try {
    p = JSON.parse(files.proofsJson);
  } catch {
    throw new FolderError("proofs.json isn't JSON");
  }
  need(isObject(p), "proofs.json isn't an object");
  const o = p as Record<string, unknown>;
  need(typeof o.chainId === "number" && Number.isSafeInteger(o.chainId), "proofs.json's chainId must be a whole number");
  const chainId = o.chainId as number;
  const token = address("proofs.json token", o.token);
  const snapshotBlock = digits("proofs.json snapshotBlock", o.snapshotBlock);
  const creationBlock = digits("proofs.json creationBlock", o.creationBlock);
  need(typeof o.root === "string" && /^0x[0-9a-f]{64}$/.test(o.root), "proofs.json's root must be 32 bytes of lower-case hex");
  need(Array.isArray(o.holders), "proofs.json's holders must be an array");
  const holders = o.holders as Array<Record<string, unknown>>;
  need(holders.length === accounts.length, `snapshot.csv has ${accounts.length} rows and proofs.json ${holders.length} holders: they aren't from one run`);
  holders.forEach((h, i) => {
    need(isObject(h) && h.address === accounts[i][0] && h.balance === accounts[i][1].toString(), `snapshot.csv row ${i + 2} (${accounts[i][0]},${accounts[i][1]}) isn't proofs.json's holders[${i}]: they aren't from one run`);
  });
  const tree = StandardMerkleTree.of(accounts.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
  need(tree.root === o.root, `snapshot.csv's tree has root ${tree.root}, and proofs.json says ${String(o.root)}`);

  // The config as proofs.json records it.
  need(Array.isArray(o.excluded), "proofs.json has no excluded list (a snapshot from before M1.8): re-run the snapshot");
  const exclusions = new Map<Address, string>();
  for (const [i, e] of (o.excluded as unknown[]).entries()) {
    need(isObject(e) && typeof (e as Record<string, unknown>).reason === "string", `proofs.json excluded[${i}] must have an address and a reason`);
    const a = address(`proofs.json excluded[${i}].address`, (e as Record<string, unknown>).address);
    need(!exclusions.has(a), `proofs.json excludes ${a} twice`);
    exclusions.set(a, (e as Record<string, unknown>).reason as string);
  }
  for (const [a] of DEFAULT_EXCLUSIONS) need(exclusions.has(a), `proofs.json's exclusions don't include the built-in ${a}`);
  const lp = o.otherLp;
  need(isObject(lp), "proofs.json has no otherLp record (a snapshot from before round 8): re-run the snapshot");
  const l = lp as Record<string, unknown>;
  need(l.decision === "none" || l.decision === "include" || l.decision === "exclude", `proofs.json otherLp.decision must be none, include or exclude: got ${JSON.stringify(l.decision)}`);
  const lpPool: Address | "none" = l.skipped === "--lp-pool none" ? "none" : address("proofs.json otherLp.pool", l.pool);
  const positionManager = address("proofs.json otherLp.positionManager", l.positionManager);
  const account = l.poolAccount;
  const stated = isObject(account) && account.statedByHand !== null && account.statedByHand !== undefined ? digits("proofs.json otherLp.poolAccount.statedByHand", account.statedByHand).toString() : null;
  const derived: SnapshotConfig = { chainId, token, snapshotBlock, creationBlock, lpPool, positionManager, otherLp: l.decision as SnapshotConfig["otherLp"], ackPoolUnexplainedRaw: stated, exclusions };

  if (files.configJson === null) return { chainId, token, snapshotBlock, creationBlock, snapshotRoot: tree.root as Hex, accounts, config: derived, configFingerprint: null };
  // config.json must be exactly what this run would have written: the bytes, so a hand-edited file is refused, not reinterpreted.
  const expected = configFile(derived);
  need(files.configJson === expected, `config.json doesn't match proofs.json's own record of the run (the exclusions, the LP pool, the manager, the decision or the stated figure differ): it isn't from this run`);
  return { chainId, token, snapshotBlock, creationBlock, snapshotRoot: tree.root as Hex, accounts, config: derived, configFingerprint: keccak256(stringToBytes(files.configJson)) };
}

// ---- the checkpoint itself

export interface CheckpointInput {
  chainId: number;
  token: Address;
  migration: Address;
  rootIndex: bigint;
  checkpointBlock: bigint;
  checkpointBlockHash: Hex;
  snapshotRoot: Hex;
  snapshotBlock: bigint;
  configFingerprint: Hex | null;
  /** snapshot.csv's addresses, in its order. Every one gets a leaf, a zero one too. */
  accounts: readonly Address[];
  /** HH6: the window credit (lowest wallet balance plus lowest credited LP, window.ts windowCredit), by the snapshot's rules. Absent is 0. */
  credited: ReadonlyMap<Address, bigint>;
  /** deposited(a) + lateDeposited(a) at the checkpoint block, per account. Every account must have an entry. */
  deposits: ReadonlyMap<Address, { deposited: bigint; lateDeposited: bigint }>;
  /** HH6: snapshot.csv's amount per account. No leaf may exceed it. */
  snapshotAmounts: ReadonlyMap<Address, bigint>;
  /** HH6: every earlier eligibility root of this migration, index 0 first, as account -> amount. No leaf may exceed any of them. */
  previous: ReadonlyArray<ReadonlyMap<Address, bigint>>;
  /** HH6: where the window started and the sale transaction it stopped at. */
  window: { windowStart: bigint; saleTx: Hex; saleFirstLogIndex: number };
}

export interface Checkpoint {
  root: Hex;
  amounts: Array<[Address, bigint]>;
  zeroCount: number;
  totalAmount: bigint;
  /** Addresses the checkpoint run credits that aren't in snapshot.csv: they can't late-claim, so they get no leaf. */
  ignored: number;
  /** HH5: L, the sum over accounts of max(0, amount - deposited - lateDeposited). addEligibilityRoot commits it on chain. */
  lateTotal: bigint;
  /** HH6: leaves lowered to the snapshot amount, and to an earlier root's amount. */
  cappedBySnapshot: number;
  cappedByPrevious: number;
  files: { "checkpoint.csv": string; "root.txt": string; "proofs.json": string; "manifest.json": string };
}

/** Builds the eligibility tree and its four files. The same input gives the same bytes: snapshot.csv's order, no timestamp. */
export function buildCheckpoint(c: CheckpointInput): Checkpoint {
  if (c.checkpointBlock < c.snapshotBlock) throw new FolderError(`the checkpoint block ${c.checkpointBlock} is before the snapshot block ${c.snapshotBlock}`);
  if (c.accounts.length === 0) throw new FolderError("snapshot.csv has no accounts: refusing to build an empty tree");
  const inSnapshot = new Set(c.accounts);
  if (inSnapshot.size !== c.accounts.length) throw new FolderError("snapshot.csv names an address twice");
  if (c.window.windowStart > c.checkpointBlock) throw new FolderError(`the window starts at block ${c.window.windowStart}, after the checkpoint block ${c.checkpointBlock}`);
  for (const [i, prev] of c.previous.entries()) for (const a of prev.keys()) if (!inSnapshot.has(a)) throw new FolderError(`earlier root ${i} has a leaf for ${a}, which isn't in snapshot.csv: it isn't this migration's`);
  // HH6: amount = min(window credit + deposits, snapshot amount, every earlier root's amount). The contract holds a late claim to the same
  // minimum anyway; writing it into the leaf keeps lateTotal exact (an uncapped leaf would overstate the reserve).
  let cappedBySnapshot = 0;
  let cappedByPrevious = 0;
  let lateTotal = 0n;
  const amounts: Array<[Address, bigint]> = c.accounts.map((a) => {
    const d = c.deposits.get(a);
    if (!d) throw new FolderError(`no deposited/lateDeposited read for ${a}`);
    const snap = c.snapshotAmounts.get(a);
    if (snap === undefined) throw new FolderError(`no snapshot amount for ${a}`);
    let v = (c.credited.get(a) ?? 0n) + d.deposited + d.lateDeposited;
    if (v > snap) {
      v = snap;
      cappedBySnapshot++;
    }
    for (const prev of c.previous) {
      const p = prev.get(a);
      if (p === undefined) throw new FolderError(`an earlier root has no leaf for ${a}: every snapshot account has one`);
      if (v > p) {
        v = p;
        cappedByPrevious++;
      }
    }
    const used = d.deposited + d.lateDeposited;
    if (v > used) lateTotal += v - used;
    return [a, v];
  });
  // The refusal the ruling asks for, held after the cap: it can only fire on a bug above.
  for (const [a, v] of amounts) {
    if (v > c.snapshotAmounts.get(a)!) throw new FolderError(`QUOTA_RISES: ${a}'s amount ${v} is above its snapshot amount`);
    for (const [i, prev] of c.previous.entries()) if (v > prev.get(a)!) throw new FolderError(`QUOTA_RISES: ${a}'s amount ${v} is above its amount in root ${i}`);
  }
  const ignored = [...c.credited.entries()].filter(([a, v]) => v > 0n && !inSnapshot.has(a)).length;
  const values = amounts.map(([a, v]) => [ELIGIBILITY_TAG, c.rootIndex.toString(), a, v.toString()]);
  const tree = StandardMerkleTree.of(values, [...ELIGIBILITY_LEAF_TYPES]);
  const proofs = new Map<string, Hex[]>();
  for (const [i, v] of tree.entries()) proofs.set(v[2] as string, tree.getProof(i) as Hex[]);
  const zeroCount = amounts.filter(([, v]) => v === 0n).length;
  const totalAmount = amounts.reduce((s, [, v]) => s + v, 0n);
  const root = tree.root as Hex;
  const head = {
    chainId: c.chainId,
    token: c.token,
    migration: c.migration,
    rootIndex: Number(c.rootIndex),
    checkpointBlock: c.checkpointBlock.toString(),
    checkpointBlockHash: c.checkpointBlockHash,
    snapshotRoot: c.snapshotRoot,
    snapshotBlock: c.snapshotBlock.toString(),
    windowStart: c.window.windowStart.toString(),
    saleTx: c.window.saleTx,
    saleFirstLogIndex: c.window.saleFirstLogIndex,
    eligibilityTag: ELIGIBILITY_TAG,
    root,
  };
  return {
    root,
    amounts,
    zeroCount,
    totalAmount,
    ignored,
    lateTotal,
    cappedBySnapshot,
    cappedByPrevious,
    files: {
      "checkpoint.csv": ["address,amount", ...amounts.map(([a, v]) => `${a},${v}`)].join("\n") + "\n",
      "root.txt": `${root}\n`,
      "proofs.json": json({ ...head, accounts: amounts.map(([a, v]) => ({ address: a, amount: v.toString(), proof: proofs.get(a)! })) }),
      "manifest.json": json({ ...head, accountCount: amounts.length, zeroCount, totalAmount: totalAmount.toString(), lateTotal: lateTotal.toString(), previousRoots: c.previous.length, cappedBySnapshot, cappedByPrevious, ...(c.configFingerprint === null ? {} : { snapshotConfigFingerprint: c.configFingerprint }) }),
    },
  };
}

/** The forge-readable parity fixture (contracts-migrate/test/fixtures/eligibility-parity.json), from any checkpoint. */
export function parityFixture(cp: Checkpoint, rootIndex: bigint): string {
  const proofs = JSON.parse(cp.files["proofs.json"]) as { accounts: Array<{ address: Address; amount: string; proof: Hex[] }> };
  return json({ holderCount: proofs.accounts.length, eligibilityTag: ELIGIBILITY_TAG, rootIndex: Number(rootIndex), root: cp.root, holders: proofs.accounts });
}

/** HH6: an earlier checkpoint folder's proofs.json, read back: its root, index, migration and every leaf, held to its own root. */
export function parsePreviousCheckpoint(text: string): { root: Hex; rootIndex: number; migration: Address; saleTx: Hex | null; amounts: Map<Address, bigint> } {
  let p: unknown;
  try {
    p = JSON.parse(text);
  } catch {
    throw new FolderError("an earlier checkpoint's proofs.json isn't JSON");
  }
  need(isObject(p) && Array.isArray((p as Record<string, unknown>).accounts), "an earlier checkpoint's proofs.json has no accounts");
  const o = p as Record<string, unknown>;
  need(typeof o.rootIndex === "number" && Number.isSafeInteger(o.rootIndex), "an earlier checkpoint's rootIndex must be a whole number");
  const migration = address("an earlier checkpoint's migration", o.migration);
  const amounts = new Map<Address, bigint>();
  for (const [i, e] of (o.accounts as unknown[]).entries()) {
    need(isObject(e), `an earlier checkpoint's accounts[${i}] isn't an object`);
    const a = address(`an earlier checkpoint's accounts[${i}].address`, (e as Record<string, unknown>).address);
    need(!amounts.has(a), `an earlier checkpoint names ${a} twice`);
    amounts.set(a, digits(`an earlier checkpoint's accounts[${i}].amount`, (e as Record<string, unknown>).amount));
  }
  const tree = StandardMerkleTree.of([...amounts.entries()].map(([a, v]) => [ELIGIBILITY_TAG, String(o.rootIndex), a, v.toString()]), [...ELIGIBILITY_LEAF_TYPES]);
  need(tree.root === o.root, `an earlier checkpoint's leaves have root ${tree.root}, and its proofs.json says ${String(o.root)}`);
  const saleTx = typeof o.saleTx === "string" && /^0x[0-9a-f]{64}$/i.test(o.saleTx) ? (o.saleTx.toLowerCase() as Hex) : null;
  return { root: tree.root as Hex, rootIndex: o.rootIndex as number, migration, saleTx, amounts };
}
