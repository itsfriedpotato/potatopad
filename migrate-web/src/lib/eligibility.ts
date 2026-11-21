/**
 * HH3 (M, 2026-11-20; PRD v2.1), Review 10's C1: the late claim's limit, from the balance checkpoints the Safe uploaded.
 *
 * Each checkpoint's proofs are published beside the snapshot, as checkpoint-<index>.json next to VITE_SNAPSHOT_URL's proofs.json (the
 * proofs.json `tools/migrate-snapshot checkpoint` writes). Like the snapshot, nothing in a file is trusted: each is held to the migration's
 * own on-chain root and block at its index (tools/migrate-checks/src/eligibility.ts, the same code the Safe's signers run), its root must
 * rebuild from every leaf, and the wallet's leaf must verify. The limit is the contract's: min(snapshot balance, every checkpoint amount),
 * less everything already deposited, floored at 0.
 */
import { getAddress, type Address, type Hex } from "viem";
import { checkCheckpointAgainstChain, checkpointEntry, lateAvailable, lateLimitOf, parseCheckpoint } from "@tools/eligibility.js";
import { plainText } from "./text";

/** HH3: shown instead of a late claim until the first checkpoint is uploaded. */
export const NO_CHECKPOINT_YET = "Late claims open after the team publishes the pre-sale balance check.";
/** HH3: shown on the deposit page and in the warnings, from the announcement's own words. */
export const KEEP_KAIRO_WARNING = "Keep your KAIRO in your snapshot wallet until the migration sale. Moving or selling it before then lowers what you can late-claim.";
/** Tools audit round 1, L-5 (AR-15): what lowers an LP's quota. */
export const KEEP_LP_WARNING = "If you hold KAIRO in a Uniswap V3 position: removing liquidity, collecting fees or moving the position between the withdrawal of deposits and the migration sale counts that position as 0 for late claims, and its KAIRO amount moves with the price.";

/** Where checkpoint `index`'s proofs are published: beside the snapshot's proofs.json. */
export function checkpointUrl(snapshotUrl: string, index: number): string {
  const cut = snapshotUrl.lastIndexOf("/");
  return `${cut === -1 ? "" : snapshotUrl.slice(0, cut + 1)}checkpoint-${index}.json`;
}

export interface LateLimitFacts {
  chainId: number;
  migration: Address;
  oldToken: Address;
  merkleRoot: Hex;
  snapshotBlock: bigint;
  roots: ReadonlyArray<{ root: Hex; checkpointBlock: bigint }>;
}

export type LateLimit =
  | { kind: "no-checkpoint" }
  | { kind: "refused"; reason: string }
  | { kind: "ok"; limit: bigint; available: bigint; capped: boolean; eligibility: Array<{ amount: bigint; proof: Hex[] }> };

/** The wallet's limit from every checkpoint file, one per on-chain root, in index order. */
export function lateLimit(texts: ReadonlyArray<string>, f: LateLimitFacts, wallet: Address, snapshotBalance: bigint, alreadyDeposited: bigint): LateLimit {
  if (f.roots.length === 0) return { kind: "no-checkpoint" };
  if (texts.length !== f.roots.length) return { kind: "refused", reason: `the migration has ${f.roots.length} balance checks and ${texts.length} were loaded` };
  const eligibility: Array<{ amount: bigint; proof: Hex[] }> = [];
  for (let i = 0; i < f.roots.length; i++) {
    try {
      const c = parseCheckpoint(texts[i]);
      if (c.rootIndex !== BigInt(i)) return { kind: "refused", reason: `checkpoint-${i}.json is for balance check ${c.rootIndex}, not ${i}` };
      checkCheckpointAgainstChain(c, { chainId: f.chainId, migration: f.migration, oldToken: f.oldToken, merkleRoot: f.merkleRoot, snapshotBlock: f.snapshotBlock, onChain: f.roots[i] });
      const e = checkpointEntry(c, getAddress(wallet));
      // Every snapshot address has a leaf (zero allowed), so a missing one means the file isn't the published one.
      if (e === null) return { kind: "refused", reason: `checkpoint-${i}.json has no entry for this wallet, and every snapshot address has one. The file isn't the published balance check` };
      eligibility.push(e);
    } catch (error) {
      return { kind: "refused", reason: `balance check ${i} isn't valid: ${plainText(error instanceof Error ? error.message : String(error), 200)}` };
    }
  }
  const limit = lateLimitOf(snapshotBalance, eligibility.map((e) => e.amount));
  return { kind: "ok", limit, available: lateAvailable(limit, alreadyDeposited), capped: limit < snapshotBalance, eligibility };
}

/** The one sentence beside the limit. */
export function limitSentence(capped: boolean, symbol: string): string {
  return capped
    ? `That is the ${symbol} this wallet still held at the migration sale (plus anything it deposited), which is less than its snapshot balance: a late claim can't use ${symbol} bought back after the sale.`
    : `That is your snapshot balance: this wallet still held it at the migration sale. It counts what you already deposited.`;
}
