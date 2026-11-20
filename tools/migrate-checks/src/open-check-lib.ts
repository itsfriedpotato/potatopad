/**
 * Round 8 T14: what open-check refuses, with no I/O, so every rule can be unit tested. open-check.ts reads the chain and calls this.
 *
 * openDeposits(root, snapshotBlock, uri) can be called once, by the owner only, and fixes all three for good
 * (contracts-migrate/src/ArgusMigration.sol:251-263). The owner is the Portal 9 admin Safe, so the Safe is the caller. A wrong root
 * can't be corrected: the only way out is cancel(), which ends the migration. So nothing here is a warning, everything is a refusal.
 *
 * The root is rebuilt here from the snapshot's own leaves, the way @openzeppelin/merkle-tree's StandardMerkleTree builds it, with viem
 * only: a different library reaching the same root is the point. The leaf is the contract's (ArgusMigration.sol:574).
 */
import { concatHex, decodeFunctionData, encodeAbiParameters, encodeFunctionData, getAddress, isAddress, keccak256, maxUint128, maxUint256, parseAbi, parseAbiParameters, toBytes, type Address, type Hex } from "viem";
import { repeatedJsonKey } from "./safe-modules.js";
import { refundProblem, type SafeTx } from "./safe-tx.js";

export type OpenCode =
  | "SNAPSHOT_FILE"
  | "SNAPSHOT_OLD"
  | "SNAPSHOT_CHAIN"
  | "SNAPSHOT_TOKEN"
  | "SNAPSHOT_BLOCK"
  | "SNAPSHOT_DUPLICATE"
  | "SNAPSHOT_TOTALS"
  | "SNAPSHOT_ROOT"
  | "SNAPSHOT_PROOF"
  | "SNAPSHOT_SUPPLY"
  | "SNAPSHOT_BALANCE"
  | "SNAPSHOT_EXCLUDED"
  | "SNAPSHOT_LP"
  | "SNAPSHOT_LP_CHAIN"
  | "URI"
  | "MIGRATION"
  | "WRONG_PHASE"
  | "NOT_A_SAFE"
  | "NOT_THE_MIGRATION"
  | "DELEGATECALL"
  | "NONZERO_VALUE"
  | "REFUND_FIELDS"
  | "SAFE_TX_GAS"
  | "STALE_NONCE"
  | "NOT_OPEN_DEPOSITS"
  | "CALLDATA_ROOT"
  | "CALLDATA_BLOCK"
  | "CALLDATA_URI"
  | "NON_CANONICAL_CALLDATA";

export class OpenRefused extends Error {
  constructor(
    readonly code: OpenCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export type OpenSimCode = "SIM_REVERTED" | "SIM_SAFE_FAILED" | "SIM_EVENT" | "SIM_STATE";
export class OpenSimFailed extends Error {
  constructor(
    readonly code: OpenSimCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

export const OPEN_ABI = parseAbi([
  "function openDeposits(bytes32 root, uint64 snapshotBlock_, string uri)",
  "event DepositsOpened(bytes32 root, uint64 snapshotBlock, string uri, uint256 depositEnd)",
]);

// ---- the OpenZeppelin StandardMerkleTree, rebuilt

/** ArgusMigration._verify's leaf: keccak256(bytes.concat(keccak256(abi.encode(holder, snapshotBalance)))). */
export function standardLeaf(address: Address, balance: bigint): Hex {
  return keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [address, balance])));
}

const byValue = (a: Hex, b: Hex) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
/** OpenZeppelin's commutative pair hash, as MerkleProof uses it. */
export const hashPair = (a: Hex, b: Hex): Hex => keccak256(concatHex([a, b].sort(byValue)));

/**
 * StandardMerkleTree.of(values, ["address","uint256"]) with sortLeaves on, its default: leaves sorted by hash, laid out at the end of
 * an array of 2n - 1 nodes in reverse, each parent the pair hash of its children at 2i + 1 and 2i + 2. The root is node 0.
 */
export function standardRoot(entries: ReadonlyArray<{ address: Address; balance: bigint }>): Hex {
  if (entries.length === 0) throw new OpenRefused("SNAPSHOT_TOTALS", "the snapshot has no holders, so there is no tree");
  const leaves = entries.map((e) => standardLeaf(e.address, e.balance)).sort(byValue);
  const tree: Hex[] = new Array(2 * leaves.length - 1);
  leaves.forEach((leaf, i) => (tree[tree.length - 1 - i] = leaf));
  for (let i = tree.length - 1 - leaves.length; i >= 0; i--) tree[i] = hashPair(tree[2 * i + 1], tree[2 * i + 2]);
  return tree[0];
}

/** MerkleProof.processProof, then compared to the root. */
export function proofVerifies(root: Hex, leaf: Hex, proof: readonly Hex[]): boolean {
  return BigInt(proof.reduce((computed, sibling) => hashPair(computed, sibling), leaf)) === BigInt(root);
}

// ---- the snapshot file

export interface LpPosition {
  tokenId: bigint;
  owner: Address;
  kairo: bigint;
  credited: boolean;
}
export interface OtherLp {
  decision: "none" | "include" | "exclude";
  pool: Address;
  positionManager: Address;
  kairoOutsideExcluded: bigint;
  positions: LpPosition[];
  /** Per address, what the snapshot added to its leaf above its wallet balance. Empty unless the decision is include. */
  credits: Map<Address, bigint>;
  /** Round 3, M-1: the positions whose owner is excluded. With the credited ones they must account for the pool's whole balance. */
  excludedOwnerPositions: Array<{ tokenId: bigint; owner: Address; kairo: bigint }>;
  /** What the snapshot's operator stated by hand as unexplained in the pool (--ack-pool-unexplained-raw), or null. */
  statedByHand: bigint | null;
  /**
   * The dead-address ruling (owner, 2026-11-20): KAIRO in the pool's direct positions owned by 0x...dEaD. It gets no credit and counts as
   * excluded in the pool's account. The figure is the snapshot's (valued by the pool's own burn, read from dEaD); this check holds the
   * account's sum, not each position.
   */
  deadDirect?: bigint;
}
export interface Snapshot {
  chainId: number;
  token: Address;
  snapshotBlock: bigint;
  root: Hex;
  holderCount: number;
  includedTotal: bigint;
  excludedTotal: bigint;
  totalSupply: bigint;
  holders: Array<{ address: Address; balance: bigint; proof: Hex[] }>;
  /** Tools audit round 2, M-1 (M1.8): who the snapshot leaves out, with the balance it counted for each and the operator's reason. */
  excluded: Array<{ address: Address; balance: bigint; reason: string }>;
  otherLp: OtherLp;
  reconciled: { addresses: number; logs: number };
  /**
   * M1.10 R9-23 (the format agreed with tools/migrate-snapshot): positions the manager's own exit couldn't value even with recipient 0.
   * Each is still listed, with 0 KAIRO, and credited nothing. open-check re-reads every listed position and accepts only when exactly
   * these are unvaluable on its own read too. Absent in a file from before M1.10, where an unvaluable position stopped the snapshot.
   */
  unvaluable: Array<{ tokenId: bigint; owner: Address; reason: string }>;
}

/** R10-24: a whole number as migrate-snapshot writes a stated figure: "0", or digits with no leading zero. */
export const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (code: OpenCode, why: string): never => {
  throw new OpenRefused(code, why);
};
const raw = (name: string, v: unknown): bigint => (typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : bad("SNAPSHOT_FILE", `${name} must be a whole number written as digits in a string: got ${JSON.stringify(v)}`));
const addr = (name: string, v: unknown): Address => (typeof v === "string" && isAddress(v, { strict: false }) ? getAddress(v) : bad("SNAPSHOT_FILE", `${name} must be an address: got ${JSON.stringify(v)}`));
const word = (name: string, v: unknown): Hex => (typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v) ? (v.toLowerCase() as Hex) : bad("SNAPSHOT_FILE", `${name} must be 32 bytes of hex: got ${JSON.stringify(v)}`));
const count = (name: string, v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : bad("SNAPSHOT_FILE", `${name} must be a whole number: got ${JSON.stringify(v)}`));

/** Reads migrate-snapshot's proofs.json strictly. A snapshot from before round 8 has no LP decision and no reconciliation, and is refused. */
export function parseSnapshot(text: string): Snapshot {
  // Round 3, L-1: a repeated key would be read one way by a person and the other by JSON.parse.
  const repeated = repeatedJsonKey(text);
  if (repeated !== null) bad("SNAPSHOT_FILE", `it states ${JSON.stringify(repeated)} more than once in one object`);
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return bad("SNAPSHOT_FILE", "it isn't JSON");
  }
  if (!isObject(o)) return bad("SNAPSHOT_FILE", "it isn't a JSON object");
  if (o.otherLp === undefined || o.reconciled === undefined) bad("SNAPSHOT_OLD", "the snapshot has no otherLp or no reconciled field, so it was built before round 8: the tool then didn't check each balance against balanceOf, or decide about KAIRO in other LP ranges. Re-run tools/migrate-snapshot at the snapshot block");
  if (!Array.isArray(o.holders)) return bad("SNAPSHOT_FILE", "holders must be an array");
  const holders = o.holders.map((h: unknown, i: number) => {
    if (!isObject(h)) return bad("SNAPSHOT_FILE", `holders[${i}] isn't an object`);
    const stray = Object.keys(h).filter((k) => !["address", "balance", "proof"].includes(k));
    if (stray.length > 0) bad("SNAPSHOT_FILE", `holders[${i}] has fields this tool doesn't know: ${stray.join(", ")}`);
    if (!Array.isArray(h.proof)) return bad("SNAPSHOT_FILE", `holders[${i}].proof must be an array`);
    return { address: addr(`holders[${i}].address`, h.address), balance: raw(`holders[${i}].balance`, h.balance), proof: h.proof.map((p: unknown, j: number) => word(`holders[${i}].proof[${j}]`, p)) };
  });
  if (o.excluded === undefined) bad("SNAPSHOT_OLD", "the snapshot has no excluded list, so it was built before M1.8: nothing could prove that its leaves and exclusions are the whole supply, or show signers who is left out. Re-run tools/migrate-snapshot at the snapshot block");
  if (!Array.isArray(o.excluded)) return bad("SNAPSHOT_FILE", "excluded must be an array");
  const excluded = o.excluded.map((e: unknown, i: number) => {
    if (!isObject(e)) return bad("SNAPSHOT_FILE", `excluded[${i}] isn't an object`);
    const stray = Object.keys(e).filter((k) => !["address", "balance", "reason"].includes(k));
    if (stray.length > 0) bad("SNAPSHOT_FILE", `excluded[${i}] has fields this tool doesn't know: ${stray.join(", ")}`);
    if (typeof e.reason !== "string") bad("SNAPSHOT_FILE", `excluded[${i}].reason must be a string`);
    return { address: addr(`excluded[${i}].address`, e.address), balance: raw(`excluded[${i}].balance`, e.balance), reason: e.reason as string };
  });
  const lp = o.otherLp;
  if (!isObject(lp)) return bad("SNAPSHOT_FILE", "otherLp must be an object");
  if (lp.decision !== "none" && lp.decision !== "include" && lp.decision !== "exclude") bad("SNAPSHOT_FILE", `otherLp.decision must be none, include or exclude: got ${JSON.stringify(lp.decision)}`);
  if (!Array.isArray(lp.positions) || !Array.isArray(lp.credits)) return bad("SNAPSHOT_FILE", "otherLp.positions and otherLp.credits must be arrays");
  const positions = lp.positions.map((p: unknown, i: number) => {
    if (!isObject(p)) return bad("SNAPSHOT_FILE", `otherLp.positions[${i}] isn't an object`);
    if (typeof p.credited !== "boolean") bad("SNAPSHOT_FILE", `otherLp.positions[${i}].credited must be true or false`);
    return { tokenId: raw(`otherLp.positions[${i}].tokenId`, p.tokenId), owner: addr(`otherLp.positions[${i}].owner`, p.owner), kairo: raw(`otherLp.positions[${i}].kairo`, p.kairo), credited: p.credited as boolean };
  });
  const credits = new Map<Address, bigint>();
  lp.credits.forEach((c: unknown, i: number) => {
    if (!isObject(c)) return bad("SNAPSHOT_FILE", `otherLp.credits[${i}] isn't an object`);
    const a = addr(`otherLp.credits[${i}].address`, c.address);
    if (credits.has(a)) bad("SNAPSHOT_LP", `otherLp.credits names ${a} twice`);
    credits.set(a, raw(`otherLp.credits[${i}].amount`, c.amount));
  });
  const eop = lp.excludedOwnerPositions ?? [];
  if (!Array.isArray(eop)) return bad("SNAPSHOT_FILE", "otherLp.excludedOwnerPositions must be an array");
  const excludedOwnerPositions = eop.map((p: unknown, i: number) => {
    if (!isObject(p)) return bad("SNAPSHOT_FILE", `otherLp.excludedOwnerPositions[${i}] isn't an object`);
    return { tokenId: raw(`otherLp.excludedOwnerPositions[${i}].tokenId`, p.tokenId), owner: addr(`otherLp.excludedOwnerPositions[${i}].owner`, p.owner), kairo: raw(`otherLp.excludedOwnerPositions[${i}].kairo`, p.kairo) };
  });
  if (lp.decision === "include" && lp.excludedOwnerPositions === undefined) bad("SNAPSHOT_OLD", "the snapshot's other-LP record has no excludedOwnerPositions, so the pool's account can't be rebuilt. Re-run tools/migrate-snapshot at the snapshot block");
  const account = lp.poolAccount;
  if (account !== undefined && account !== null && !isObject(account)) bad("SNAPSHOT_FILE", "otherLp.poolAccount must be an object or null");
  const statedText = isObject(account) ? account.statedByHand : null;
  // R10-24: migrate-snapshot normalises --ack-pool-unexplained-raw before writing it, so the figure is canonical decimal digits:
  // "0", or digits with no leading zero, no sign, no space. Exactly that form is accepted; " 007" or "7 " is a file nobody wrote.
  if (statedText !== null && statedText !== undefined && (typeof statedText !== "string" || !CANONICAL_DECIMAL.test(statedText))) bad("SNAPSHOT_FILE", `otherLp.poolAccount.statedByHand must be canonical decimal digits in a string (no leading zero, sign or space), as migrate-snapshot writes it: got ${JSON.stringify(statedText)}`);
  const statedByHand = statedText === null || statedText === undefined ? null : raw("otherLp.poolAccount.statedByHand", statedText);
  const ddp = lp.deadDirectPositions ?? [];
  if (!Array.isArray(ddp)) bad("SNAPSHOT_FILE", "otherLp.deadDirectPositions must be an array");
  const deadDirect = (ddp as unknown[]).reduce<bigint>((sum, d, i) => {
    if (!isObject(d)) return bad("SNAPSHOT_FILE", `otherLp.deadDirectPositions[${i}] isn't an object`);
    if (typeof d.owner !== "string" || d.owner.toLowerCase() !== "0x000000000000000000000000000000000000dead") return bad("SNAPSHOT_FILE", `otherLp.deadDirectPositions[${i}] isn't owned by the dead address: only dEaD's direct positions are skipped by ruling`);
    return sum + raw(`otherLp.deadDirectPositions[${i}].kairo`, d.kairo);
  }, 0n);
  const rec = o.reconciled;
  if (!isObject(rec)) return bad("SNAPSHOT_FILE", "reconciled must be an object");
  const uv = o.unvaluable ?? [];
  if (!Array.isArray(uv)) return bad("SNAPSHOT_FILE", "unvaluable must be an array");
  const unvaluable = uv.map((u: unknown, i: number) => {
    if (!isObject(u)) return bad("SNAPSHOT_FILE", `unvaluable[${i}] isn't an object`);
    const stray = Object.keys(u).filter((k) => !["tokenId", "owner", "reason"].includes(k));
    if (stray.length > 0) bad("SNAPSHOT_FILE", `unvaluable[${i}] has fields this tool doesn't know: ${stray.join(", ")}`);
    if (typeof u.reason !== "string" || u.reason.length === 0) bad("SNAPSHOT_FILE", `unvaluable[${i}].reason must be a non-empty string`);
    return { tokenId: raw(`unvaluable[${i}].tokenId`, u.tokenId), owner: addr(`unvaluable[${i}].owner`, u.owner), reason: u.reason as string };
  });
  return {
    chainId: count("chainId", o.chainId),
    token: addr("token", o.token),
    snapshotBlock: raw("snapshotBlock", o.snapshotBlock),
    root: word("root", o.root),
    holderCount: count("holderCount", o.holderCount),
    includedTotal: raw("includedTotal", o.includedTotal),
    excludedTotal: raw("excludedTotal", o.excludedTotal),
    totalSupply: raw("totalSupply", o.totalSupply),
    holders,
    excluded,
    otherLp: { decision: lp.decision as OtherLp["decision"], pool: addr("otherLp.pool", lp.pool), positionManager: addr("otherLp.positionManager", lp.positionManager), kairoOutsideExcluded: raw("otherLp.kairoOutsideExcluded", lp.kairoOutsideExcluded), positions, credits, excludedOwnerPositions, statedByHand, deadDirect },
    reconciled: { addresses: count("reconciled.addresses", rec.addresses), logs: count("reconciled.logs", rec.logs) },
    unvaluable,
  };
}

/** The LP decision must say one thing. Only "include" credits anyone, and the credits must be exactly the credited positions. */
export function checkOtherLp(lp: OtherLp, holders: ReadonlySet<Address>): void {
  const total = lp.positions.reduce((s, p) => s + p.kairo, 0n);
  if (total !== lp.kairoOutsideExcluded) bad("SNAPSHOT_LP", `the positions hold ${total} raw KAIRO, and kairoOutsideExcluded says ${lp.kairoOutsideExcluded}`);
  if (lp.decision === "none" && (lp.positions.length > 0 || lp.kairoOutsideExcluded !== 0n)) bad("SNAPSHOT_LP", `the decision is none, but ${lp.positions.length} positions hold ${lp.kairoOutsideExcluded} raw KAIRO`);
  if (lp.decision !== "include") {
    if (lp.credits.size > 0 || lp.positions.some((p) => p.credited)) bad("SNAPSHOT_LP", `the decision is ${lp.decision}, and yet the snapshot credits LP KAIRO to leaves`);
    return;
  }
  if (lp.credits.size === 0) bad("SNAPSHOT_LP", "the decision is include, and no leaf was credited");
  // Round 3, M-1: under include every position of an owner who isn't excluded is credited. One left uncredited is an LP left out.
  const uncredited = lp.positions.filter((p) => !p.credited);
  if (uncredited.length > 0) bad("SNAPSHOT_LP", `the decision is include, and ${uncredited.length} positions aren't credited (${uncredited.slice(0, 3).map((p) => `${p.tokenId} of ${p.owner}`).join(", ")}): their owners would be left out`);
  const byOwner = new Map<Address, bigint>();
  // A position worth 0 (closed, or unvaluable under R9-23) credits nothing, and migrate-snapshot's lpCredits writes no credit for it.
  for (const p of lp.positions) if (p.credited && p.kairo > 0n) byOwner.set(p.owner, (byOwner.get(p.owner) ?? 0n) + p.kairo);
  for (const [a, amount] of lp.credits) {
    if ((byOwner.get(a) ?? 0n) !== amount) bad("SNAPSHOT_LP", `${a} is credited ${amount} raw KAIRO, and its credited positions hold ${byOwner.get(a) ?? 0n}`);
    if (!holders.has(a)) bad("SNAPSHOT_LP", `${a} is credited ${amount} raw KAIRO but has no leaf, so the credit never reached the tree`);
  }
  for (const [a, amount] of byOwner) if (!lp.credits.has(a)) bad("SNAPSHOT_LP", `${a}'s credited positions hold ${amount} raw KAIRO, and it has no credit`);
}

/**
 * Everything about the file that needs no chain read beyond the context: the chain, the token, the block, the totals, the root rebuilt
 * from the leaves, every proof, and the LP decision. Returns the rebuilt root.
 */
export function checkSnapshot(s: Snapshot, ctx: { chainId: number; oldToken: Address; readBlock: bigint }): Hex {
  if (s.chainId !== ctx.chainId) bad("SNAPSHOT_CHAIN", `the snapshot is for chain ${s.chainId}, and this is chain ${ctx.chainId}`);
  if (s.token !== getAddress(ctx.oldToken)) bad("SNAPSHOT_TOKEN", `the snapshot is of ${s.token}, and the migration's oldToken() is ${ctx.oldToken}`);
  if (s.snapshotBlock === 0n || s.snapshotBlock > ctx.readBlock) bad("SNAPSHOT_BLOCK", `the snapshot block ${s.snapshotBlock} must be from 1 to the read block ${ctx.readBlock}`);
  const seen = new Set<Address>();
  let sum = 0n;
  for (const h of s.holders) {
    if (seen.has(h.address)) bad("SNAPSHOT_DUPLICATE", `${h.address} has two leaves. The contract tracks deposits per address, so the larger leaf would win`);
    seen.add(h.address);
    if (h.balance === 0n) bad("SNAPSHOT_TOTALS", `${h.address} has a leaf of 0, which the snapshot tool never writes`);
    sum += h.balance;
  }
  if (s.holderCount !== s.holders.length) bad("SNAPSHOT_TOTALS", `holderCount is ${s.holderCount}, and the file lists ${s.holders.length} holders`);
  if (sum !== s.includedTotal) bad("SNAPSHOT_TOTALS", `the leaves add up to ${sum}, and includedTotal says ${s.includedTotal}`);
  // Tools audit round 2, M-1: the exclusions are listed, each once, none also a leaf, and they add up to excludedTotal. With every leaf
  // checked against balanceOf (checkBalances) and every exclusion too (checkExcluded), and the total against the chain's totalSupply
  // (checkSupply), this proves no holder is missing: listed balances that add up to the whole supply leave nothing for anyone else.
  const excludedSeen = new Set<Address>();
  let excludedSum = 0n;
  for (const e of s.excluded) {
    if (excludedSeen.has(e.address)) bad("SNAPSHOT_EXCLUDED", `${e.address} is excluded twice`);
    if (seen.has(e.address)) bad("SNAPSHOT_EXCLUDED", `${e.address} is both excluded and a leaf`);
    excludedSeen.add(e.address);
    excludedSum += e.balance;
  }
  if (excludedSum !== s.excludedTotal) bad("SNAPSHOT_TOTALS", `the excluded list adds up to ${excludedSum}, and excludedTotal says ${s.excludedTotal}`);
  // Round 3, M-1: a position may sit outside the credits only because its owner is excluded, and that owner must be on the list.
  const tokenIds = new Set<bigint>();
  for (const p of [...s.otherLp.positions, ...s.otherLp.excludedOwnerPositions]) {
    if (tokenIds.has(p.tokenId)) bad("SNAPSHOT_LP", `position ${p.tokenId} is listed twice`);
    tokenIds.add(p.tokenId);
  }
  // Tools audit round 4, M-1: the LP pool is never a leaf, and under include it is excluded. Otherwise its full balanceOf passes as a leaf
  // (credit 0), the credits count twice, and holders worth exactly the credits can be dropped with every total still right.
  if (seen.has(s.otherLp.pool) && s.otherLp.pool !== ZERO_ADDRESS) bad("SNAPSHOT_LP", `the LP pool ${s.otherLp.pool} has a leaf. A pool is never a holder, and under include its KAIRO is the LPs' and the pool's excluded row`);
  if (s.otherLp.decision === "include" && !excludedSeen.has(s.otherLp.pool)) bad("SNAPSHOT_LP", `the decision is include, and the LP pool ${s.otherLp.pool} isn't on the excluded list, so nothing holds its row to its balance less the credits`);
  // R9-23: each unvaluable position is one the file lists, its owner's, at 0 KAIRO, and named once.
  const listed = new Map([...s.otherLp.positions, ...s.otherLp.excludedOwnerPositions].map((p) => [p.tokenId, p] as const));
  const unvaluableSeen = new Set<bigint>();
  for (const u of s.unvaluable) {
    if (unvaluableSeen.has(u.tokenId)) bad("SNAPSHOT_LP", `position ${u.tokenId} is listed as unvaluable twice`);
    unvaluableSeen.add(u.tokenId);
    const p = listed.get(u.tokenId);
    if (!p) bad("SNAPSHOT_LP", `position ${u.tokenId} is listed as unvaluable, and isn't among the file's positions`);
    if (p!.owner !== u.owner) bad("SNAPSHOT_LP", `position ${u.tokenId} is listed as unvaluable for ${u.owner}, and the file's positions say ${p!.owner} owns it`);
    if (p!.kairo !== 0n) bad("SNAPSHOT_LP", `position ${u.tokenId} is listed as unvaluable, and yet counted at ${p!.kairo} raw. An unvaluable position counts 0`);
  }
  for (const p of s.otherLp.excludedOwnerPositions) if (!excludedSeen.has(p.owner)) bad("SNAPSHOT_LP", `position ${p.tokenId} is listed as an excluded owner's, and ${p.owner} isn't excluded: its KAIRO would be left out`);
  // O13 (owner, 2026-11-08): on Arc the other LPs' KAIRO is included (a ruling on KAIRO, so only for KAIRO). A file that decided otherwise, or found none to decide, is refused:
  // "none" with no positions is exactly what a scan that missed every position writes.
  if (ctx.chainId === 5042 && s.token === KAIRO && s.otherLp.decision !== "include") bad("SNAPSHOT_LP", `the snapshot's other-LP decision is ${s.otherLp.decision}, and O13 rules include on Arc (KAIRO in other LPs' positions in the excluded pool belongs to those LPs). Re-run tools/migrate-snapshot with --other-lp include`);
  if (s.includedTotal + s.excludedTotal !== s.totalSupply) bad("SNAPSHOT_TOTALS", `includedTotal ${s.includedTotal} + excludedTotal ${s.excludedTotal} is not the recorded totalSupply ${s.totalSupply}`);
  const root = standardRoot(s.holders);
  if (BigInt(root) !== BigInt(s.root)) bad("SNAPSHOT_ROOT", `the leaves build root ${root}, and the file says ${s.root}. Every holder's proof would fail against one of them`);
  for (const h of s.holders) if (!proofVerifies(root, standardLeaf(h.address, h.balance), h.proof)) bad("SNAPSHOT_PROOF", `${h.address}'s proof doesn't verify against the root, so it couldn't deposit`);
  checkOtherLp(s.otherLp, seen);
  return root;
}

// ---- LP credits, re-derived from the chain

/** Arc's shared Uniswap V3 position manager, which minted every KAIRO pool position (docs/migrate/M1_1_REPORT.md). */
export const ARC_V3_POSITION_MANAGER = getAddress("0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377");
export const NPM_ABI = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);
export const LP_POOL_ABI = parseAbi(["function token0() view returns (address)", "function token1() view returns (address)", "function fee() view returns (uint24)", "function protocolFees() view returns (uint128 token0, uint128 token1)"]);

/** What the chain says about one credited position at the snapshot block. Null where the read failed. */
export interface LpReading {
  owner: Address | null;
  inPool: boolean;
  /** The old token its owner would get back by the manager's own decreaseLiquidity and collect, read-only from the owner. */
  value: bigint | null;
  /** Why the valuation reverted, when it did (R9-23). */
  failure?: string;
}

/**
 * M1.10 R9-23: the manager's own exit for one position, as one multicall's legs, read-only from its owner. collect pays to recipient 0,
 * which Uniswap V3's NonfungiblePositionManager reads as itself (NonfungiblePositionManager.sol collect: recipient == address(0) ?
 * address(this)), so no transfer goes to the owner. A position sent to an address the quote token refuses (a USDC-blocklisted one) can't
 * make the valuation revert for good. migrate-snapshot values it the same way.
 */
export function positionValueCalls(tokenId: bigint, liquidity: bigint): Hex[] {
  const calls: Hex[] = [];
  if (liquidity > 0n) calls.push(encodeFunctionData({ abi: NPM_ABI, functionName: "decreaseLiquidity", args: [{ tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline: maxUint256 }] }));
  calls.push(encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [{ tokenId, recipient: ZERO_ADDRESS, amount0Max: maxUint128, amount1Max: maxUint128 }] }));
  return calls;
}

/**
 * True when an eth_call failed because the call itself reverted, and not because the endpoint failed. Only a revert makes a position
 * unvaluable: an endpoint error must stop the run, or a 503 would pass as an unvaluable position the snapshot also failed to read.
 */
export function isRevert(error: unknown): boolean {
  for (let e = error as { name?: unknown; code?: unknown; details?: unknown; shortMessage?: unknown; message?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 10; e = e.cause as typeof e, depth++) {
    if (e.name === "ExecutionRevertedError" || e.name === "ContractFunctionRevertedError" || e.code === 3) return true;
    const text = [e.details, e.shortMessage].filter((t) => typeof t === "string").join(" ").toLowerCase();
    if (/execution reverted|\breverted\b|invalid opcode|out of gas/.test(text) && !/rate limit|too many requests|timeout|timed out/.test(text)) return true;
    if (e.cause === e) break;
  }
  return false;
}

/**
 * Round 8 review of T15: a credit moves old tokens from the pool's excluded side into a leaf, and the supply check can't see that move,
 * because both sides of it are in the file. So with "include", nothing about a credit is taken from the file: the pool must be the
 * migration's own sourcePool, on Arc the manager must be the shared one, and every credited position must belong to its owner at the
 * snapshot block, sit in that pool, and give back exactly the credited amount through the manager's own collect.
 */
export function checkLpSource(lp: OtherLp, a: { chainId: number; sourcePool: Address }): void {
  if (lp.pool !== getAddress(a.sourcePool)) bad("SNAPSHOT_LP_CHAIN", `the credits come from ${lp.pool}, and the migration's sourcePool() is ${a.sourcePool}. Only that pool is excluded for this`);
  if (a.chainId === 5042 && lp.positionManager !== ARC_V3_POSITION_MANAGER) bad("SNAPSHOT_LP_CHAIN", `the positions are read from ${lp.positionManager}, not Arc's position manager ${ARC_V3_POSITION_MANAGER}. Another contract could report any amount`);
}

export function checkLpAgainstChain(lp: OtherLp, a: { chainId: number; sourcePool: Address; readings: ReadonlyMap<bigint, LpReading>; unvaluable?: ReadonlyArray<{ tokenId: bigint; owner: Address }> }): number {
  if (lp.decision !== "include") return 0;
  checkLpSource(lp, a);
  // R9-23: a position the snapshot couldn't value counts 0, and passes only if this read can't value it either. Any other position this
  // read can't value is refused, and one the snapshot calls unvaluable that this read values is refused too.
  const unvaluable = new Set((a.unvaluable ?? []).map((u) => u.tokenId));
  const valueProblem = (p: { tokenId: bigint; kairo: bigint }, r: LpReading, whose: string): string | null => {
    if (r.value === null) return unvaluable.has(p.tokenId) ? null : `position ${p.tokenId}${whose} couldn't be valued by the position manager's own collect at the snapshot block, and the snapshot doesn't list it as unvaluable${r.failure ? `: ${r.failure}` : ""}`;
    if (unvaluable.has(p.tokenId)) return `position ${p.tokenId}${whose} is listed as unvaluable in the snapshot, and this read values it at ${r.value} raw`;
    return r.value === p.kairo ? null : `position ${p.tokenId}${whose} gives back ${r.value} raw at the snapshot block, and the snapshot ${whose ? "lists" : "credits"} ${p.kairo}`;
  };
  const seen = new Set<bigint>();
  let checked = 0;
  for (const p of lp.positions) {
    if (!p.credited) continue;
    if (seen.has(p.tokenId)) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} is credited twice`);
    seen.add(p.tokenId);
    const r = a.readings.get(p.tokenId);
    if (!r) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} wasn't read`);
    if (r!.owner === null) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} has no owner at the snapshot block: it doesn't exist there`);
    if (r!.owner !== p.owner) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} belongs to ${r!.owner} at the snapshot block, and the snapshot credits ${p.owner}`);
    if (!r!.inPool) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} isn't in ${lp.pool}`);
    const credited = valueProblem(p, r!, "");
    if (credited) bad("SNAPSHOT_LP_CHAIN", credited);
    checked++;
  }
  // Round 3, M-1: the excluded owners' positions are held to the chain the same way, since the pool's account counts them.
  for (const p of lp.excludedOwnerPositions) {
    const r = a.readings.get(p.tokenId);
    if (!r || r.owner === null) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} (an excluded owner's) has no owner at the snapshot block, or wasn't read`);
    if (r!.owner !== p.owner) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} belongs to ${r!.owner} at the snapshot block, and the snapshot lists it as excluded ${p.owner}'s`);
    if (!r!.inPool) bad("SNAPSHOT_LP_CHAIN", `position ${p.tokenId} isn't in ${lp.pool}`);
    const excluded = valueProblem(p, r!, " (an excluded owner's)");
    if (excluded) bad("SNAPSHOT_LP_CHAIN", excluded);
    checked++;
  }
  for (const id of unvaluable) if (!lp.positions.some((p) => p.tokenId === id && p.credited) && !lp.excludedOwnerPositions.some((p) => p.tokenId === id)) bad("SNAPSHOT_LP_CHAIN", `position ${id} is listed as unvaluable, and isn't a position this check read`);
  return checked;
}

/** migrate-snapshot's rounding allowance for the pool's account (lib.ts POOL_DUST_RAW). */
export const POOL_DUST_RAW = 10n ** 12n;
/**
 * Round 3, M-1: the pool's whole balance at the snapshot block is the listed positions (credited and excluded owners', each held to
 * the chain) plus its protocol fees, within rounding. A position dropped from the file leaves its KAIRO unexplained here, where the
 * supply check can't see it (the pool's excluded row would absorb it). A figure the operator stated by hand passes only if it is
 * exactly this one, and is returned so it is printed.
 */
export function checkPoolAccount(lp: Pick<OtherLp, "positions" | "excludedOwnerPositions" | "statedByHand"> & { deadDirect?: bigint }, a: { poolBalance: bigint; protocolFees: bigint }, unvaluable: readonly bigint[] = []): { positionsTotal: bigint; unexplained: bigint; stated: boolean } {
  // The dead-address ruling: dEaD's direct positions count as excluded, so they are explained, never unexplained.
  const positionsTotal = [...lp.positions, ...lp.excludedOwnerPositions].reduce((s, p) => s + p.kairo, 0n) + (lp.deadDirect ?? 0n);
  const unexplained = a.poolBalance - positionsTotal - a.protocolFees;
  if (unexplained < 0n) bad("SNAPSHOT_LP_CHAIN", `the listed positions (${positionsTotal}) and protocol fees (${a.protocolFees}) come to more than the pool holds (${a.poolBalance})`);
  if (unexplained <= POOL_DUST_RAW) return { positionsTotal, unexplained, stated: false };
  if (lp.statedByHand === unexplained) return { positionsTotal, unexplained, stated: true };
  // R10-07: the figure is KAIRO sent straight to the pool plus the KAIRO of every unvaluable position (listed at 0, credited 0). Those
  // are named, because a figure that includes them is not a direct transfer, and acknowledging it needs an owner ruling first.
  const uv = unvaluable.length === 0 ? "" : ` It includes the KAIRO of the unvaluable positions ${[...unvaluable].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)).join(", ")}, listed at 0 and credited 0: their LP gets nothing unless the owner rules otherwise, and that ruling comes before any figure is stated by hand.`;
  return bad("SNAPSHOT_LP_CHAIN", `POOL_UNEXPLAINED: the pool holds ${unexplained} raw beyond every listed position and its protocol fees${lp.statedByHand === null ? "" : `, and the snapshot stated ${lp.statedByHand} by hand`}. It is KAIRO sent straight to the pool plus any position the snapshot couldn't value; a position left out of the file, and its owner, would be missing too.${uv}`);
}

/** The chain's totalSupply at the snapshot block must be the recorded one. */
export function checkSupply(recorded: bigint, chain: bigint, block: bigint): void {
  if (recorded !== chain) bad("SNAPSHOT_SUPPLY", `the snapshot records totalSupply ${recorded}, and the chain says ${chain} at block ${block}`);
}

/** Each leaf is the holder's balanceOf at the snapshot block, plus its LP credit when the decision was include. */
export function checkBalances(holders: Snapshot["holders"], onChain: ReadonlyMap<Address, bigint>, credits: ReadonlyMap<Address, bigint>, block: bigint): void {
  const wrong = holders.filter((h) => onChain.get(h.address) === undefined || h.balance !== onChain.get(h.address)! + (credits.get(h.address) ?? 0n));
  if (wrong.length === 0) return;
  const shown = wrong.slice(0, 5).map((h) => `${h.address} leaf ${h.balance}, balanceOf ${onChain.get(h.address)}${credits.has(h.address) ? ` + credit ${credits.get(h.address)}` : ""}`);
  bad("SNAPSHOT_BALANCE", `${wrong.length} leaves aren't the chain's balance at block ${block}: ${shown.join("; ")}${wrong.length > 5 ? "; ..." : ""}`);
}

/**
 * Tools audit round 2, M-1: each exclusion is its address's balanceOf at the snapshot block. The LP pool's row is its balanceOf less
 * every LP credit, because the snapshot moves that KAIRO from the pool to the credited owners' leaves.
 */
export function checkExcluded(excluded: Snapshot["excluded"], onChain: ReadonlyMap<Address, bigint>, lp: Pick<OtherLp, "pool" | "credits">, block: bigint): void {
  const credited = [...lp.credits.values()].reduce((a, b) => a + b, 0n);
  const expected = (a: Address) => {
    const b = onChain.get(a);
    return b === undefined ? undefined : a === lp.pool ? b - credited : b;
  };
  const wrong = excluded.filter((e) => expected(e.address) !== e.balance);
  if (wrong.length === 0) return;
  const shown = wrong.slice(0, 5).map((e) => `${e.address} excluded with ${e.balance}, balanceOf ${onChain.get(e.address)}${e.address === lp.pool && credited > 0n ? ` less LP credits ${credited}` : ""}`);
  bad("SNAPSHOT_EXCLUDED", `${wrong.length} exclusions aren't the chain's balance at block ${block}: ${shown.join("; ")}${wrong.length > 5 ? "; ..." : ""}`);
}

const ZERO_ADDRESS = getAddress("0x0000000000000000000000000000000000000000");
/** KAIRO on Arc, the token O13 rules on. */
export const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");

// ---- the URI

export const MAX_URI_BYTES = 512;
/** Printable ASCII with no space, so nothing can look like something else, and one of the two schemes the PRD publishes to. */
export function checkUri(uri: string): void {
  if (uri.length === 0) bad("URI", "the URI is empty");
  if (!/^[\x21-\x7e]+$/.test(uri)) bad("URI", `the URI has a space, a control character or a non-ASCII character, so it could look like another: ${JSON.stringify(uri)}`);
  if (uri.length > MAX_URI_BYTES) bad("URI", `the URI is ${uri.length} bytes, and the limit is ${MAX_URI_BYTES}`);
  if (!/^(ipfs:\/\/|https:\/\/)./.test(uri)) bad("URI", `the URI must use the ipfs or the https scheme, with something after it, and this one starts ${JSON.stringify(uri.split(":")[0])}`);
}
export const uriKeccak = (uri: string): Hex => keccak256(toBytes(uri));

// ---- the transaction

export function openDepositsData(root: Hex, snapshotBlock: bigint, uri: string): Hex {
  return encodeFunctionData({ abi: OPEN_ABI, functionName: "openDeposits", args: [root, snapshotBlock, uri] }).toLowerCase() as Hex;
}

/** The Safe calls openDeposits on the migration, and nothing else: a CALL, no value, no refund, the next nonce, these exact bytes. */
export function checkOpenCall(tx: SafeTx, expected: { migration: Address; root: Hex; snapshotBlock: bigint; uri: string; safeNonce: bigint }): void {
  if (getAddress(tx.to) !== getAddress(expected.migration)) bad("NOT_THE_MIGRATION", `the transaction calls ${tx.to}, and the migration is ${expected.migration}`);
  if (tx.operation !== 0) bad("DELEGATECALL", `operation ${tx.operation}: only a CALL (0) runs openDeposits as the Safe, and a DELEGATECALL would run the migration's code in the Safe`);
  if (tx.value !== 0n) bad("NONZERO_VALUE", `value ${tx.value}: on Arc native value is USDC, and openDeposits takes none`);
  const refund = refundProblem(tx);
  if (refund) bad("REFUND_FIELDS", refund);
  // M1.10 R9-09 sets safeTxGas from the fork's measurement for the sale batch and the launch only. openDeposits is outside that change
  // and keeps 0, so a different value is a different transaction from the one checked here, not a better one.
  if (tx.safeTxGas !== 0n) bad("SAFE_TX_GAS", `safeTxGas ${tx.safeTxGas}: openDeposits is signed with safeTxGas 0. M1.10 (R9-09) gives a measured safeTxGas to the sale batch and the launch only, so this file isn't the transaction checked here`);
  if (tx.nonce !== null && tx.nonce !== expected.safeNonce) bad("STALE_NONCE", `the file's nonce is ${tx.nonce}, and the Safe's is ${expected.safeNonce}`);
  let args: readonly [Hex, bigint, string];
  try {
    const decoded = decodeFunctionData({ abi: OPEN_ABI, data: tx.data });
    if (decoded.functionName !== "openDeposits") throw new Error("not openDeposits");
    args = decoded.args as readonly [Hex, bigint, string];
  } catch {
    return bad("NOT_OPEN_DEPOSITS", "the calldata isn't openDeposits(bytes32,uint64,string)");
  }
  if (BigInt(args[0]) !== BigInt(expected.root)) bad("CALLDATA_ROOT", `the calldata posts root ${args[0]}, and the snapshot's rebuilt root is ${expected.root}`);
  if (args[1] !== expected.snapshotBlock) bad("CALLDATA_BLOCK", `the calldata posts snapshot block ${args[1]}, and the snapshot is at ${expected.snapshotBlock}`);
  if (args[2] !== expected.uri) bad("CALLDATA_URI", `the calldata posts URI ${JSON.stringify(args[2])}, and --uri is ${JSON.stringify(expected.uri)}`);
  if (tx.data.toLowerCase() !== openDepositsData(expected.root, expected.snapshotBlock, expected.uri)) bad("NON_CANONICAL_CALLDATA", "the calldata decodes to the right values but isn't their canonical encoding, so the bytes signed aren't the bytes checked");
}

export interface OpenedEvent {
  root: Hex;
  snapshotBlock: bigint;
  uri: string;
  depositEnd: bigint;
}

/** What the fork must show after the Safe's real execTransaction ran it. */
export function checkOpened(a: { events: readonly OpenedEvent[]; phase: number; merkleRoot: Hex; snapshotBlock: bigint; snapshotUri: string; depositEnd: bigint; minedTimestamp: bigint; depositDuration: bigint }, want: { root: Hex; snapshotBlock: bigint; uri: string }): void {
  if (a.events.length !== 1) throw new OpenSimFailed("SIM_EVENT", `the migration emitted ${a.events.length} DepositsOpened events`);
  const e = a.events[0];
  if (BigInt(e.root) !== BigInt(want.root) || e.snapshotBlock !== want.snapshotBlock || e.uri !== want.uri) throw new OpenSimFailed("SIM_EVENT", `DepositsOpened posted (${e.root}, ${e.snapshotBlock}, ${JSON.stringify(e.uri)}), not the checked values`);
  if (a.phase !== 1) throw new OpenSimFailed("SIM_STATE", `the migration is in phase ${a.phase} afterwards, not Open (1)`);
  if (BigInt(a.merkleRoot) !== BigInt(want.root) || a.snapshotBlock !== want.snapshotBlock || a.snapshotUri !== want.uri) throw new OpenSimFailed("SIM_STATE", "merkleRoot, snapshotBlock or snapshotUri read back differs from what was checked");
  if (a.depositEnd !== a.minedTimestamp + a.depositDuration || e.depositEnd !== a.depositEnd) throw new OpenSimFailed("SIM_STATE", `depositEnd ${a.depositEnd} (event ${e.depositEnd}) isn't the block's time ${a.minedTimestamp} + depositDuration ${a.depositDuration}`);
}

export const utc = (seconds: bigint) => `${new Date(Number(seconds) * 1000).toISOString().replace(".000Z", "Z")} (${seconds})`;
