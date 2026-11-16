/**
 * PRD v1.9 §9.2: what must hold before the page offers any action. Every check here reuses the tools' own modules
 * (tools/migrate-checks/src), imported, not copied: the code pin, the Portal and Safe pins, the deployment check, the
 * snapshot parser and the Merkle leaf and proof.
 */
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { ARC_OWNER_SAFE, ARC_PORTAL, contractProblem, migrationProblem, portalPinProblem, safePinProblem } from "@tools/migration-checks.js";
import { deploymentArgs, isPinnedMigration, notPinned } from "@tools/migration-code.js";
import { parseSnapshot, proofVerifies, standardLeaf, standardRoot, type Snapshot } from "@tools/open-check-lib.js";
import { plainText } from "./text";
import { safeMessage } from "@tools/lib.js";
import { MIGRATION_ABI } from "./abi";
import { ARC_CHAIN_ID } from "./arc";

/**
 * ok: every check passed. ownerOnly (page audit round 3, M-1): the contract itself is the audited, pinned one, and only its owner, a
 * pending owner or the line's Safe failed; claim, refund and cancelStale stay offered, with a warning, because none gives the owner
 * anything, while deposit and late claim are refused. transient: a read failed, so a good verdict already on screen stands.
 */
export type Verdict = { ok: true } | { ok: false; reason: string; transient?: boolean; ownerOnly?: boolean };
const no = (reason: string): Verdict => ({ ok: false, reason });

/** The wallet must be on Arc. Checked before every send too (viem's writeContract also asserts the chain). */
export function chainProblem(walletChainId: number | undefined, rpcChainId: number): string | null {
  if (rpcChainId !== ARC_CHAIN_ID) return `the configured RPC answers chain ${rpcChainId}, not Arc (${ARC_CHAIN_ID}). Nothing is offered.`;
  if (walletChainId === undefined) return null;
  if (walletChainId !== ARC_CHAIN_ID) return `your wallet is on chain ${walletChainId}. Switch it to Arc (chain ${ARC_CHAIN_ID}); nothing is offered on another chain.`;
  return null;
}

export interface MigrationReads {
  chainId: number;
  code: Hex | undefined;
  portal: Address;
  owner: Address;
  pendingOwner: Address;
}

/** The pure part of the migration check: pinned code, the pinned Portal, the pinned owner Safe, no pending owner. */
export function migrationPinProblem(migration: Address, r: MigrationReads): string | null {
  if (r.chainId !== ARC_CHAIN_ID) return `the RPC answers chain ${r.chainId}, not Arc`;
  if (!isPinnedMigration(r.code)) return notPinned(migration);
  const portal = portalPinProblem(getAddress(r.portal), ARC_PORTAL);
  if (portal) return portal;
  const safe = safePinProblem(getAddress(r.owner), ARC_OWNER_SAFE);
  if (safe) return `the migration's owner isn't the pinned Safe: ${safe}`;
  if (BigInt(r.pendingOwner) !== 0n) return `PENDING_OWNER: ${r.pendingOwner} could accept ownership of this migration and withdraw the deposits to itself`;
  return null;
}

/**
 * Reads and checks the configured migration, always with the tools' full deployment check: provenance from the pinned creation
 * code, and on Arc every immutable against R-13's pins and V3's bounds. The runtime check alone can't bind storage (page audit
 * round 1, M-1), so a deployment hash is required.
 */
export async function verifyMigration(client: PublicClient, migration: Address, deployTx: Hex): Promise<Verdict> {
  try {
    const chainId = await client.getChainId();
    if (chainId !== ARC_CHAIN_ID) return no(`the RPC answers chain ${chainId}, not Arc`);
    const block = await client.getBlockNumber();
    // The contract itself: hard. A lookup miss on the deployment (a lagging RPC backend) is transient, not a verdict (round 3, L-2).
    const contract = await contractProblem({ client, chainId, block, migration, deployTx });
    if (contract) return /has no mined transaction/.test(contract) ? { ok: false, transient: true, reason: contract } : no(contract);
    // Round 4, L-2: a deployment whose initial owner wasn't the pinned Safe was never this migration: refuse it outright.
    const input = (await client.getTransaction({ hash: deployTx })).input;
    const initialOwner = getAddress(deploymentArgs(input).initialOwner);
    if (initialOwner !== ARC_OWNER_SAFE) return no(`SAFE_NOT_PINNED: this deployment's initial owner is ${initialOwner}, not the pinned owner Safe ${ARC_OWNER_SAFE}. It was never the migration`);
    // Then the owner, any pending owner and the line's Safe: owner-only, so the proof-free actions stay offered (round 3, M-1).
    const owner = await migrationProblem({ client, chainId, block, migration, deployTx, safe: ARC_OWNER_SAFE, portal: ARC_PORTAL });
    if (owner) return { ok: false, ownerOnly: true, reason: owner };
    return { ok: true };
  } catch (error) {
    return { ok: false, transient: true, reason: `the migration couldn't be read: ${safeMessage(error)}` };
  }
}

export interface ChainSnapshotFacts {
  chainId: number;
  merkleRoot: Hex;
  snapshotBlock: bigint;
  oldToken: Address;
}

export type Eligibility =
  | { kind: "refused"; reason: string }
  | { kind: "not-in-snapshot" }
  | { kind: "eligible"; snapshotBalance: bigint; proof: Hex[] };

/**
 * The connected wallet's entry in proofs.json, held to the contract's own on-chain root. A tampered file can't produce a
 * deposit: its root, block and token must be the contract's, and the wallet's leaf and proof must verify against the root
 * read from the chain, not the one in the file.
 */
export function checkEligibility(text: string, chain: ChainSnapshotFacts, wallet: Address): Eligibility {
  if (BigInt(chain.merkleRoot) === 0n) return { kind: "refused", reason: "the migration has no snapshot root yet: deposits haven't opened" };
  let s: Snapshot;
  try {
    s = parseSnapshot(text);
  } catch (error) {
    // The parser quotes the file's own values: shown filtered and capped, so a tampered file can't write the page's message (L-1).
    return { kind: "refused", reason: `the snapshot file isn't valid: ${plainText((error instanceof Error ? error.message : String(error)).replace(/https?:\/\/\S+|[a-z0-9-]+\.[a-z]{2,}\/?\S*/gi, "<link>"), 160)}` };
  }
  if (s.chainId !== chain.chainId) return { kind: "refused", reason: `the snapshot file is for chain ${s.chainId}, not ${chain.chainId}` };
  if (getAddress(s.token) !== getAddress(chain.oldToken)) return { kind: "refused", reason: `the snapshot file is for token ${s.token}, and the migration's old token is ${chain.oldToken}` };
  if (s.snapshotBlock !== chain.snapshotBlock) return { kind: "refused", reason: `the snapshot file is for block ${s.snapshotBlock}, and the migration's snapshot block is ${chain.snapshotBlock}` };
  if (BigInt(s.root) !== BigInt(chain.merkleRoot)) return { kind: "refused", reason: "the snapshot file's root isn't the migration's on-chain root, so the file isn't the published snapshot. Nothing is offered" };
  // M-2: the root string alone doesn't prove the file is whole. Rebuild it from every leaf, so a deleted or zeroed entry can't turn a
  // real holder away as "not in the snapshot".
  if (s.holders.some((h) => h.balance === 0n)) return { kind: "refused", reason: "the snapshot file has a zero-balance entry, which the snapshot tool never writes, so the file was changed. Nothing is offered" };
  if (BigInt(standardRoot(s.holders)) !== BigInt(chain.merkleRoot)) return { kind: "refused", reason: "the snapshot file's entries don't rebuild the migration's on-chain root, so the file isn't the whole published snapshot. Nothing is offered, and 'not in the snapshot' can't be told from it" };
  const me = getAddress(wallet);
  const entries = s.holders.filter((h) => getAddress(h.address) === me);
  if (entries.length === 0) return { kind: "not-in-snapshot" };
  if (entries.length > 1) return { kind: "refused", reason: "the snapshot file lists this wallet twice" };
  const [entry] = entries;
  if (!proofVerifies(chain.merkleRoot, standardLeaf(me, entry.balance), entry.proof)) {
    return { kind: "refused", reason: "this wallet's balance and proof in the snapshot file don't verify against the migration's on-chain root, so the file was changed. Nothing is offered" };
  }
  return { kind: "eligible", snapshotBalance: entry.balance, proof: entry.proof };
}
