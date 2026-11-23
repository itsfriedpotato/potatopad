/**
 * The inputs the resolver (lib/view.ts) needs beyond the raw reads, each from v1's own function. Pure, so they are unit-tested and the
 * hooks only pass state through.
 */
import type { Address } from "viem";
import { lateLimit } from "./eligibility";
import type { MigrationState, WalletState } from "./reads";
import { checkSnapshotFile, lookupEntry, type Eligibility, type SnapshotFile, type Verdict } from "./safety";
import { PHASE } from "./abi";
import { stageOf } from "./stage";
import type { LateState, SnapshotState, ViewInput } from "./view";

/** The resolver's verdict input from verifyMigration's result. null: not checked yet. */
export function verdictKind(v: Verdict | null): ViewInput["verdict"] {
  if (v === null) return "checking";
  if (v.ok) return "ok";
  return v.ownerOnly ? "ownerOnly" : "hard";
}

/**
 * The verdict the page keeps after a check. A transient failure (the RPC could not be asked) replaces nothing: a good verdict, the
 * owner-only one and a refusal each stand until a check that did answer, and before any answer the page is still "checking". Every
 * send runs the check again and refuses on a transient failure, so nothing is sent on a kept verdict.
 */
export function nextVerdict(prev: Verdict | null, v: Verdict): Verdict | null {
  return !v.ok && v.transient ? prev : v;
}

/** May the page read the migration's state at all? Only with a good verdict or the owner-only one (v1's `readable`). */
export const isReadable = (v: Verdict | null) => !!v && (v.ok || !!v.ownerOnly);

/** The file-level verdict on the snapshot text, or null while there is no text or no migration to hold it to. */
export function snapshotFileOf(m: Pick<MigrationState, "chainId" | "merkleRoot" | "snapshotBlock" | "oldToken"> | null, text: string | null): SnapshotFile | null {
  if (!m || text === null) return null;
  return checkSnapshotFile(text, { chainId: m.chainId, merkleRoot: m.merkleRoot, snapshotBlock: m.snapshotBlock, oldToken: m.oldToken });
}

/** The resolver's snapshot input. A fetch error wins, as in v1's holderPanel: with it there is no file to judge. */
export function snapshotStateOf(file: SnapshotFile | null, fetchError: string | null): SnapshotState {
  if (fetchError) return { kind: "error", text: fetchError };
  if (!file) return { kind: "loading" };
  return file.kind === "refused" ? { kind: "refused", reason: file.reason } : { kind: "ok" };
}

/** One address's entry, only from a file that passed the whole-file check. null while there is no such file or no address. */
export function eligibilityOf(file: SnapshotFile | null, m: Pick<MigrationState, "merkleRoot"> | null, subject: Address | null): Eligibility | null {
  if (!file || !m || !subject) return null;
  if (file.kind === "refused") return file;
  return lookupEntry(file, m.merkleRoot, subject);
}

/**
 * How many balance-check files the page downloads for this migration: one per on-chain root, from the moment deposits close. While the
 * pool migrates they only decide whether a wallet's limit is already 0 (lib/view.ts C5); once claims open they carry the claim. Before
 * deposits close, and once the migration is cancelled or burned, none is asked for.
 */
export function checkpointCount(m: Pick<MigrationState, "phase" | "now" | "depositEnd" | "burnAt" | "eligibilityRoots"> | null): number {
  if (!m) return 0;
  return m.phase === PHASE.Claiming || stageOf(m) === "migrating" ? m.eligibilityRoots.length : 0;
}

/**
 * The balance-check state for one address, in v1's order (Holder.tsx LateClaim): no balance check on chain yet, then the files couldn't
 * be loaded, then still loading, then v1's lateLimit over the loaded files (which may refuse them). `already` is D + LD, the contract's
 * own rule for what counts against the limit.
 */
export function lateStateOf(a: { m: MigrationState | null; migration: Address; subject: Address | null; w: Pick<WalletState, "deposited" | "lateDeposited"> | null; eligibility: Eligibility | null; checkpoints: readonly string[] | null; checkpointError: string | null }): LateState {
  const { m, w } = a;
  if (!m || !w || !a.subject || a.eligibility?.kind !== "eligible") return { kind: "loading" };
  if (m.eligibilityRoots.length === 0) return { kind: "no-checkpoint" };
  if (a.checkpointError) return { kind: "error" };
  if (!a.checkpoints) return { kind: "loading" };
  return lateLimit(a.checkpoints, { chainId: m.chainId, migration: a.migration, oldToken: m.oldToken, merkleRoot: m.merkleRoot, snapshotBlock: m.snapshotBlock, roots: m.eligibilityRoots }, a.subject, a.eligibility.snapshotBalance, w.deposited + w.lateDeposited);
}
