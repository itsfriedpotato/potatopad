/**
 * HH3 (M, 2026-11-20; PRD v2.1), Review 10's C1: balance checkpoints ("eligibility roots") that cap a late claim.
 *
 * The contract (contracts-migrate/src/ArgusMigration.sol, addEligibilityRoot and _lateLimit) holds a late claim to
 *   limit = min(snapshot balance, the account's amount in every eligibility root)
 *   available = limit - (deposited + lateDeposited), floored at 0
 * Each root's leaf is keccak256(bytes.concat(keccak256(abi.encode(ELIGIBILITY_TAG, rootIndex, account, amount)))): its own domain, so a
 * snapshot proof can't be replayed as a checkpoint proof, and its own index, so one root's proofs don't verify against another's.
 * The tree is OpenZeppelin's StandardMerkleTree over ["bytes32","uint256","address","uint256"], rebuilt here with viem the way
 * open-check-lib.ts rebuilds the snapshot's.
 *
 * A checkpoint file is the proofs.json `tools/migrate-snapshot checkpoint` writes: every snapshot address, zero allowed, so absence
 * never needs proving. This module checks one against the chain's own facts, and builds and checks the Safe's addEligibilityRoot.
 * Browser-safe: viem only (migrate-web imports it for the late claim).
 */
import { concatHex, decodeFunctionData, toEventSelector, encodeAbiParameters, encodeFunctionData, getAddress, isAddress, keccak256, parseAbi, parseAbiParameters, toHex, type Address, type Hex } from "viem";
import { repeatedJsonKey } from "./safe-modules.js";
import { refundProblem, type SafeTx } from "./safe-tx.js";

/** The contract's ELIGIBILITY_TAG. */
export const ELIGIBILITY_TAG: Hex = keccak256(toHex("ArgusMigration.eligibility.v1"));
/** The contract's MAX_ELIGIBILITY_ROOTS. */
export const MAX_ELIGIBILITY_ROOTS = 8;

export type EligibilityCode =
  | "CHECKPOINT_FILE"
  | "CHECKPOINT_CHAIN"
  | "CHECKPOINT_MIGRATION"
  | "CHECKPOINT_TOKEN"
  | "CHECKPOINT_SNAPSHOT"
  | "CHECKPOINT_INDEX"
  | "CHECKPOINT_BLOCK"
  | "CHECKPOINT_ROOT"
  | "CHECKPOINT_PROOF"
  | "CHECKPOINT_ACCOUNTS"
  | "CHECKPOINT_DEPOSITS"
  | "NOT_THE_MIGRATION"
  | "DELEGATECALL"
  | "NONZERO_VALUE"
  | "REFUND_FIELDS"
  | "SAFE_TX_GAS"
  | "STALE_NONCE"
  | "NOT_ADD_ELIGIBILITY_ROOT"
  | "CALLDATA_ROOT"
  | "CALLDATA_BLOCK"
  | "CALLDATA_LATE_TOTAL"
  | "CHECKPOINT_LATE_TOTAL"
  | "QUOTA_RISES"
  | "LATE_TOTAL_RISES"
  | "NON_CANONICAL_CALLDATA";

export class EligibilityRefused extends Error {
  constructor(
    readonly code: EligibilityCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

const bad = (code: EligibilityCode, why: string): never => {
  throw new EligibilityRefused(code, why);
};

export const ELIGIBILITY_ABI = parseAbi([
  "function addEligibilityRoot(bytes32 root, uint64 checkpointBlock, uint256 lateTotal)",
  "function eligibilityRootCount() view returns (uint256)",
  "function eligibilityRoots(uint256) view returns (bytes32 root, uint64 checkpointBlock, uint256 lateTotal)",
  "function latestLateTotal() view returns (uint256)",
  "function lateClaimLimit(address holder, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility) view returns (uint256 limit, uint256 alreadyDeposited, uint256 available)",
  "event EligibilityRootAdded(uint256 indexed index, bytes32 root, uint64 checkpointBlock, uint256 lateTotal)",
]);

// ---- the tree

/** ArgusMigration's eligibility leaf. */
export function eligibilityLeaf(rootIndex: bigint, account: Address, amount: bigint): Hex {
  return keccak256(keccak256(encodeAbiParameters(parseAbiParameters("bytes32,uint256,address,uint256"), [ELIGIBILITY_TAG, rootIndex, account, amount])));
}

const byValue = (a: Hex, b: Hex) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
const hashPair = (a: Hex, b: Hex): Hex => keccak256(concatHex([a, b].sort(byValue)));

/** StandardMerkleTree.of(values, ["bytes32","uint256","address","uint256"]) with sortLeaves on: its root. */
export function eligibilityRootOf(entries: ReadonlyArray<{ address: Address; amount: bigint }>, rootIndex: bigint): Hex {
  if (entries.length === 0) bad("CHECKPOINT_ACCOUNTS", "the checkpoint has no accounts, so there is no tree");
  const leaves = entries.map((e) => eligibilityLeaf(rootIndex, e.address, e.amount)).sort(byValue);
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((leaf, i) => (tree[tree.length - 1 - i] = leaf));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  return tree[0];
}

export function eligibilityProofVerifies(root: Hex, leaf: Hex, proof: readonly Hex[]): boolean {
  return BigInt(proof.reduce((computed, sibling) => hashPair(computed, sibling), leaf)) === BigInt(root);
}

// ---- the limit, as the contract computes it

/** min(snapshot balance, every checkpoint amount). */
export function lateLimitOf(snapshotBalance: bigint, checkpointAmounts: readonly bigint[]): bigint {
  return checkpointAmounts.reduce((m, a) => (a < m ? a : m), snapshotBalance);
}

/** limit - already, floored at 0. */
export function lateAvailable(limit: bigint, alreadyDeposited: bigint): bigint {
  return alreadyDeposited >= limit ? 0n : limit - alreadyDeposited;
}

// ---- the checkpoint file

export interface CheckpointAccount {
  address: Address;
  amount: bigint;
  proof: Hex[];
}

export interface Checkpoint {
  chainId: number;
  token: Address;
  migration: Address;
  rootIndex: bigint;
  checkpointBlock: bigint;
  checkpointBlockHash: Hex;
  snapshotRoot: Hex;
  snapshotBlock: bigint;
  /** HH6: the window's first block and the Safe's sale transaction the replay stopped at (its first log index). */
  windowStart: bigint;
  saleTx: Hex;
  saleFirstLogIndex: number;
  root: Hex;
  accounts: CheckpointAccount[];
}

const HASH32 = /^0x[0-9a-fA-F]{64}$/;

function whole(v: unknown, what: string): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === "string" && /^(0|[1-9]\d*)$/.test(v)) return BigInt(v);
  return bad("CHECKPOINT_FILE", `${what} must be a whole number`);
}

function addr(v: unknown, what: string): Address {
  if (typeof v !== "string" || !isAddress(v, { strict: true })) return bad("CHECKPOINT_FILE", `${what} must be an address, with a valid checksum if it's mixed case`);
  return getAddress(v);
}

function hash(v: unknown, what: string): Hex {
  if (typeof v !== "string" || !HASH32.test(v)) return bad("CHECKPOINT_FILE", `${what} must be 32 bytes of hex`);
  return v.toLowerCase() as Hex;
}

/**
 * A checkpoint proofs.json, parsed and checked against itself: the tag is the contract's, every account appears once, every amount is
 * whole, and the root rebuilds from every leaf and every proof verifies against it. Nothing here trusts the file's root on its own.
 */
export function parseCheckpoint(text: string): Checkpoint {
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) bad("CHECKPOINT_FILE", `it states ${JSON.stringify(repeated)} more than once in one object`);
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text);
  } catch {
    return bad("CHECKPOINT_FILE", "it isn't JSON");
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) bad("CHECKPOINT_FILE", "it isn't a JSON object");
  if (typeof o.eligibilityTag !== "string" || o.eligibilityTag.toLowerCase() !== ELIGIBILITY_TAG) bad("CHECKPOINT_FILE", `its eligibilityTag isn't the contract's ${ELIGIBILITY_TAG}`);
  const chainId = Number(whole(o.chainId, "chainId"));
  const accountsRaw = o.accounts;
  if (!Array.isArray(accountsRaw)) return bad("CHECKPOINT_FILE", "accounts must be a list");
  const seen = new Set<Address>();
  const accounts = accountsRaw.map((a: unknown, i): CheckpointAccount => {
    if (typeof a !== "object" || a === null) return bad("CHECKPOINT_FILE", `accounts[${i}] isn't an object`);
    const e = a as Record<string, unknown>;
    const address = addr(e.address, `accounts[${i}].address`);
    if (seen.has(address)) bad("CHECKPOINT_ACCOUNTS", `${address} appears twice`);
    seen.add(address);
    if (!Array.isArray(e.proof)) return bad("CHECKPOINT_FILE", `accounts[${i}].proof must be a list`);
    return { address, amount: whole(e.amount, `accounts[${i}].amount`), proof: (e.proof as unknown[]).map((p, j) => hash(p, `accounts[${i}].proof[${j}]`)) };
  });
  const c: Checkpoint = {
    chainId,
    token: addr(o.token, "token"),
    migration: addr(o.migration, "migration"),
    rootIndex: whole(o.rootIndex, "rootIndex"),
    checkpointBlock: whole(o.checkpointBlock, "checkpointBlock"),
    checkpointBlockHash: hash(o.checkpointBlockHash, "checkpointBlockHash"),
    snapshotRoot: hash(o.snapshotRoot, "snapshotRoot"),
    snapshotBlock: whole(o.snapshotBlock, "snapshotBlock"),
    windowStart: o.windowStart === undefined ? bad("CHECKPOINT_FILE", "it has no windowStart: it was built before HH6 (the lowest-balance window). Rebuild it with tools/migrate-snapshot checkpoint --sale-tx") : whole(o.windowStart, "windowStart"),
    saleTx: hash(o.saleTx, "saleTx"),
    saleFirstLogIndex: Number(whole(o.saleFirstLogIndex, "saleFirstLogIndex")),
    root: hash(o.root, "root"),
    accounts,
  };
  if (c.rootIndex >= BigInt(MAX_ELIGIBILITY_ROOTS)) bad("CHECKPOINT_INDEX", `rootIndex ${c.rootIndex} is past the contract's cap of ${MAX_ELIGIBILITY_ROOTS} roots`);
  if (c.windowStart > c.checkpointBlock || c.windowStart <= c.snapshotBlock) bad("CHECKPOINT_BLOCK", `the window starts at block ${c.windowStart}, which isn't after the snapshot block ${c.snapshotBlock} and at or before the checkpoint block ${c.checkpointBlock}`);
  if (c.checkpointBlock < c.snapshotBlock) bad("CHECKPOINT_BLOCK", `the checkpoint block ${c.checkpointBlock} is before the snapshot block ${c.snapshotBlock}; the contract refuses it`);
  if (BigInt(eligibilityRootOf(accounts, c.rootIndex)) !== BigInt(c.root)) bad("CHECKPOINT_ROOT", "the file's accounts don't rebuild its root, so the file isn't whole");
  for (const a of accounts) if (!eligibilityProofVerifies(c.root, eligibilityLeaf(c.rootIndex, a.address, a.amount), a.proof)) bad("CHECKPOINT_PROOF", `${a.address}'s proof doesn't verify against the root, so it couldn't late-claim`);
  return c;
}

/** What the chain says, read by the caller at one block. `root`/`checkpointBlock` are the on-chain root at rootIndex, once uploaded. */
export interface CheckpointChainFacts {
  chainId: number;
  migration: Address;
  oldToken: Address;
  merkleRoot: Hex;
  snapshotBlock: bigint;
  onChain?: { root: Hex; checkpointBlock: bigint };
}

/** The checkpoint against the migration it is for. Once uploaded, its root and block must be the on-chain root's at its index. */
export function checkCheckpointAgainstChain(c: Checkpoint, f: CheckpointChainFacts): void {
  if (c.chainId !== f.chainId) bad("CHECKPOINT_CHAIN", `the file is for chain ${c.chainId}, not ${f.chainId}`);
  if (getAddress(c.migration) !== getAddress(f.migration)) bad("CHECKPOINT_MIGRATION", `the file is for migration ${c.migration}, not ${f.migration}`);
  if (getAddress(c.token) !== getAddress(f.oldToken)) bad("CHECKPOINT_TOKEN", `the file is for token ${c.token}, and the migration's old token is ${f.oldToken}`);
  if (BigInt(c.snapshotRoot) !== BigInt(f.merkleRoot) || c.snapshotBlock !== f.snapshotBlock) bad("CHECKPOINT_SNAPSHOT", `the file was built from snapshot root ${c.snapshotRoot} at block ${c.snapshotBlock}, and the migration's is ${f.merkleRoot} at block ${f.snapshotBlock}`);
  if (f.onChain && (BigInt(f.onChain.root) !== BigInt(c.root) || f.onChain.checkpointBlock !== c.checkpointBlock)) bad("CHECKPOINT_ROOT", `the migration's eligibility root ${c.rootIndex} is ${f.onChain.root} at block ${f.onChain.checkpointBlock}, and the file's is ${c.root} at block ${c.checkpointBlock}`);
}

/** Every snapshot address is in the checkpoint, and nothing else: absence never needs proving (HH3). */
export function checkCheckpointCoversSnapshot(c: Checkpoint, snapshotHolders: ReadonlyArray<{ address: Address; balance: bigint }>): { capped: number; zero: number; reduction: bigint } {
  const byAddress = new Map(c.accounts.map((a) => [getAddress(a.address), a.amount] as const));
  const missing = snapshotHolders.filter((h) => !byAddress.has(getAddress(h.address)));
  if (missing.length > 0) bad("CHECKPOINT_ACCOUNTS", `${missing.length} snapshot address${missing.length === 1 ? " is" : "es are"} not in the checkpoint (first: ${missing[0].address}). Every snapshot address must have a leaf, zero allowed`);
  if (c.accounts.length !== snapshotHolders.length) bad("CHECKPOINT_ACCOUNTS", `the checkpoint has ${c.accounts.length} accounts and the snapshot ${snapshotHolders.length}: it lists addresses the snapshot doesn't`);
  let capped = 0;
  let zero = 0;
  let reduction = 0n;
  for (const h of snapshotHolders) {
    const a = byAddress.get(getAddress(h.address))!;
    if (a === 0n) zero++;
    if (a < h.balance) {
      capped++;
      reduction += h.balance - a;
    }
  }
  return { capped, zero, reduction };
}

/** The connected wallet's leaf and proof in a checked checkpoint, or null if it has none. */
export function checkpointEntry(c: Checkpoint, wallet: Address): { amount: bigint; proof: Hex[] } | null {
  const me = getAddress(wallet);
  const e = c.accounts.find((a) => getAddress(a.address) === me);
  return e ? { amount: e.amount, proof: e.proof } : null;
}

/**
 * HH5: L, the sum over leaves of max(0, amount - what the address had deposited, on time and late, at the checkpoint block). Every
 * leaf's address must have a deposits read. It is what the contract's reserve is sized from, so it is recomputed, never trusted.
 */
export function lateTotalOf(c: Pick<Checkpoint, "accounts">, deposits: ReadonlyMap<Address, bigint>): bigint {
  let late = 0n;
  for (const a of c.accounts) {
    const d = deposits.get(getAddress(a.address));
    if (d === undefined) bad("CHECKPOINT_DEPOSITS", `no deposits read for ${a.address}`);
    if (a.amount > d!) late += a.amount - d!;
  }
  return late;
}

/** HH6: no leaf may rise above the address's snapshot balance or its amount in any earlier root of the same migration. */
export function checkNoQuotaRises(c: Checkpoint, snapshotHolders: ReadonlyArray<{ address: Address; balance: bigint }>, previous: readonly Checkpoint[]): void {
  const snap = new Map(snapshotHolders.map((h) => [getAddress(h.address), h.balance] as const));
  for (const a of c.accounts) {
    const s = snap.get(getAddress(a.address));
    if (s !== undefined && a.amount > s) bad("QUOTA_RISES", `${a.address}'s leaf ${a.amount} is above its snapshot balance ${s}`);
  }
  for (const p of previous) {
    const by = new Map(p.accounts.map((x) => [getAddress(x.address), x.amount] as const));
    for (const a of c.accounts) {
      const before = by.get(getAddress(a.address));
      if (before === undefined) bad("QUOTA_RISES", `earlier root ${p.rootIndex} has no leaf for ${a.address}`);
      if (a.amount > before!) bad("QUOTA_RISES", `${a.address}'s leaf ${a.amount} is above its amount ${before} in root ${p.rootIndex}`);
    }
  }
}

// ---- the Safe's addEligibilityRoot

export function addEligibilityRootData(root: Hex, checkpointBlock: bigint, lateTotal: bigint): Hex {
  return encodeFunctionData({ abi: ELIGIBILITY_ABI, functionName: "addEligibilityRoot", args: [root, checkpointBlock, lateTotal] });
}

/** The proposed Safe transaction must be exactly addEligibilityRoot(root, checkpointBlock, lateTotal) on the migration, a plain CALL, safeTxGas 0. */
export function checkAddRootCall(tx: SafeTx, expected: { migration: Address; root: Hex; checkpointBlock: bigint; lateTotal: bigint; safeNonce: bigint }): void {
  if (getAddress(tx.to) !== getAddress(expected.migration)) bad("NOT_THE_MIGRATION", `the transaction calls ${tx.to}, and the migration is ${expected.migration}`);
  if (tx.operation !== 0) bad("DELEGATECALL", `operation ${tx.operation}: only a CALL (0) runs addEligibilityRoot as the Safe`);
  if (tx.value !== 0n) bad("NONZERO_VALUE", `value ${tx.value}: on Arc native value is USDC, and addEligibilityRoot takes none`);
  const refund = refundProblem(tx);
  if (refund) bad("REFUND_FIELDS", refund);
  if (tx.safeTxGas !== 0n) bad("SAFE_TX_GAS", `safeTxGas ${tx.safeTxGas}: addEligibilityRoot is signed with safeTxGas 0, so a failed call reverts whole and the nonce isn't used`);
  if (tx.nonce !== null && tx.nonce !== expected.safeNonce) bad("STALE_NONCE", `the file's nonce is ${tx.nonce}, and the Safe's is ${expected.safeNonce}`);
  let args: readonly [Hex, bigint, bigint];
  try {
    const decoded = decodeFunctionData({ abi: ELIGIBILITY_ABI, data: tx.data });
    if (decoded.functionName !== "addEligibilityRoot") throw new Error("not addEligibilityRoot");
    args = decoded.args as readonly [Hex, bigint, bigint];
  } catch {
    return bad("NOT_ADD_ELIGIBILITY_ROOT", "the calldata isn't addEligibilityRoot(bytes32,uint64,uint256)");
  }
  if (BigInt(args[0]) !== BigInt(expected.root)) bad("CALLDATA_ROOT", `the calldata uploads root ${args[0]}, and the checkpoint's rebuilt root is ${expected.root}`);
  if (args[1] !== expected.checkpointBlock) bad("CALLDATA_BLOCK", `the calldata says checkpoint block ${args[1]}, and the checkpoint is at ${expected.checkpointBlock}`);
  if (args[2] !== expected.lateTotal) bad("CALLDATA_LATE_TOTAL", `the calldata states lateTotal ${args[2]}, and recomputed from the checkpoint's leaves and the migration's deposits it is ${expected.lateTotal}. The reserve is sized from it: a lower one shorts late claimers, a higher one dilutes everyone`);
  if (tx.data.toLowerCase() !== addEligibilityRootData(expected.root, expected.checkpointBlock, expected.lateTotal).toLowerCase()) bad("NON_CANONICAL_CALLDATA", "the calldata decodes to the right values but isn't their canonical encoding, so the bytes signed aren't the bytes checked");
}

// ---- the Safe's sale, as both tools identify it (Tools audit round 1, M-1)

const TRANSFER_TOPIC = toEventSelector("Transfer(address,address,uint256)");
const DEPOSITS_WITHDRAWN_TOPIC = toEventSelector("DepositsWithdrawn(address,uint256)");
const addrTopic = (t: Hex | undefined) => (t === undefined ? null : getAddress(`0x${t.slice(26)}`));

/**
 * Tools audit round 1, M-1: one predicate for "the Safe's sale", the same rule tools/migrate-snapshot checkpoint applies. A successful
 * transaction that moves the old token from the migration's owner to its sourcePool, in which the deposits were withdrawn (bundle-sell)
 * or before whose block they already were (the sell-floor fallback: the migration was Withdrawn at the end of the block before). Returns
 * why it isn't the sale, or null.
 */
export function saleProblem(r: { status: string; logs: ReadonlyArray<{ address: Address; topics: readonly Hex[] }> }, c: { migration: Address; owner: Address; sourcePool: Address; oldToken: Address; phaseBeforeSaleBlock: number; withdrawnEarlierInBlock?: boolean }): string | null {
  if (r.status !== "success") return "it reverted";
  const sold = r.logs.some((l) => getAddress(l.address) === getAddress(c.oldToken) && l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3 && addrTopic(l.topics[1]) === getAddress(c.owner) && addrTopic(l.topics[2]) === getAddress(c.sourcePool));
  if (!sold) return `it moves no ${c.oldToken} from the migration's owner ${c.owner} to its sourcePool ${c.sourcePool}`;
  const withdrewHere = r.logs.some((l) => getAddress(l.address) === getAddress(c.migration) && l.topics[0] === DEPOSITS_WITHDRAWN_TOPIC);
  // Tools audit round 2, L-1: or in an earlier transaction of the sale's own block (a DepositsWithdrawn log before the sale's first log).
  const withdrawnBefore = c.phaseBeforeSaleBlock === 2 || c.withdrawnEarlierInBlock === true;
  if (!withdrewHere && !withdrawnBefore) return `the migration's deposits weren't withdrawn in it or before its block (phase ${c.phaseBeforeSaleBlock} at the end of the block before)`;
  return null;
}
