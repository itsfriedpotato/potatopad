/**
 * Is the contract at --migration the audited ArgusMigration, deployed the way R-13 deploys it? A wrong address that answers the
 * right getters gets a clean plan otherwise, and the plan approves every new token to it.
 *
 * Two checks, and the second is the one that binds. The runtime code alone can't: storage comes from init code, so a stranger can
 * deploy the exact runtime through hand-written init code that writes owner = the Safe, phase = Withdrawn and deposited[attacker] =
 * everything. So the deployment transaction must be a plain contract creation whose input is the pinned creation code plus
 * constructor arguments. Then the storage came from the real constructor, and from there only the owner can move the phase. A
 * genuine copy a stranger deploys naming the Safe as owner stays in Created.
 *
 * The deploy script's `new ArgusMigration` from its broadcaster is that shape (script/DeployArgusMigration.s.sol:108). Record its
 * transaction hash at runbook step 3.
 *
 * Immutables are masked in the runtime because each deployment's differ. Every reference of one immutable must hold the same value.
 * solc's CBOR metadata is masked in both, because it records the build's paths. `scripts/pin-migration-code.ts` regenerates the pin.
 */
import { bytesToHex, decodeAbiParameters, getAddress, hexToBytes, keccak256, TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import pin from "./argus-migration.pin.json" with { type: "json" };

interface Range {
  start: number;
  length: number;
}
export const MIGRATION_PIN = pin as { sourceSha256: string; runtimeBytes: number; maskedKeccak: Hex; immutableRanges: Range[]; immutableGroups: Range[][]; creationBytes: number; creationMaskedKeccak: Hex; creationMetadata: Range };

/** Zeroes the immutables and removes solc's CBOR metadata, whose length is the code's last two bytes. */
/** Bytes of a hex string, or null if it isn't hex. Plain Uint8Array, no Node Buffer, so a browser page can import this file (DD5). */
function bytesOf(code: Hex): Uint8Array | null {
  try {
    return hexToBytes(code);
  } catch {
    return null;
  }
}

export function maskRuntime(code: Hex, ranges: readonly Range[]): Hex {
  const bytes = bytesOf(code);
  if (bytes === null) return "0x";
  for (const { start, length } of ranges) {
    if (start + length > bytes.length) return "0x";
    bytes.fill(0, start, start + length);
  }
  if (bytes.length < 2) return "0x";
  const metadata = ((bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1]) + 2;
  if (metadata > bytes.length) return "0x";
  return bytesToHex(bytes.subarray(0, bytes.length - metadata));
}

export function maskCreation(code: Hex, metadata: Range): Hex {
  const bytes = bytesOf(code);
  if (bytes === null) return "0x";
  if (metadata.start + metadata.length > bytes.length) return "0x";
  bytes.fill(0, metadata.start, metadata.start + metadata.length);
  return bytesToHex(bytes);
}

export function isPinnedMigration(code: Hex | undefined): boolean {
  if (!code || (code.length - 2) / 2 !== MIGRATION_PIN.runtimeBytes) return false;
  if (keccak256(maskRuntime(code, MIGRATION_PIN.immutableRanges)) !== MIGRATION_PIN.maskedKeccak) return false;
  const bytes = bytesOf(code);
  if (bytes === null) return false;
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
  return MIGRATION_PIN.immutableGroups.every((group) => group.every((r) => same(bytes.subarray(r.start, r.start + r.length), bytes.subarray(group[0].start, group[0].start + group[0].length))));
}

/** What each tool states when it refuses. */
export const notPinned = (address: string) => `${address} isn't the audited ArgusMigration: its runtime code doesn't match the pin (source sha256 ${MIGRATION_PIN.sourceSha256}). Check --migration`;

export const CONSTRUCTOR_ARGS = [
  { type: "address", name: "oldToken" },
  { type: "address", name: "quoteToken" },
  { type: "address", name: "sourcePool" },
  { type: "address", name: "portal" },
  { type: "address", name: "initialOwner" },
  { type: "uint64", name: "depositDuration" },
  { type: "uint64", name: "claimDuration" },
  { type: "uint16", name: "latePenaltyBps" },
  { type: "uint64", name: "cancelGrace" },
] as const;
const CONSTRUCTOR_BYTES = CONSTRUCTOR_ARGS.length * 32;

export interface Deployment {
  status: "success" | "reverted";
  /** The transaction's target: null for a plain contract creation. */
  to: Address | null;
  input: Hex;
  contractAddress: Address | null | undefined;
}

/** The reason this isn't the real deployment of `migration`, or null if it is. */
export function deploymentProblem(d: Deployment, migration: Address): string | null {
  if (d.status !== "success") return "the deployment transaction reverted";
  if (d.to !== null) return `the deployment transaction was sent to ${d.to}, and R-13's script sends a plain contract creation`;
  if (!d.contractAddress || getAddress(d.contractAddress) !== getAddress(migration)) return `the deployment transaction created ${d.contractAddress}, not ${migration}`;
  const bytes = (d.input.length - 2) / 2;
  if (bytes !== MIGRATION_PIN.creationBytes + CONSTRUCTOR_BYTES) return `the deployment's input is ${bytes} bytes, and the pinned creation code plus arguments is ${MIGRATION_PIN.creationBytes + CONSTRUCTOR_BYTES}`;
  const creation = d.input.slice(0, 2 + MIGRATION_PIN.creationBytes * 2) as Hex;
  if (keccak256(maskCreation(creation, MIGRATION_PIN.creationMetadata)) !== MIGRATION_PIN.creationMaskedKeccak) return "the deployment's init code isn't the pinned creation code, so its storage can't be trusted";
  return null;
}

/** Decodes the deployment's constructor arguments. Only call this once deploymentProblem says null. */
export function deploymentArgs(input: Hex) {
  const [oldToken, quoteToken, sourcePool, portal, initialOwner, depositDuration, claimDuration, latePenaltyBps, cancelGrace] = decodeAbiParameters(CONSTRUCTOR_ARGS, `0x${input.slice(2 + MIGRATION_PIN.creationBytes * 2)}`);
  return { oldToken, quoteToken, sourcePool, portal, initialOwner, depositDuration, claimDuration, latePenaltyBps, cancelGrace };
}

/** Reads the deployment and returns why it isn't this migration's, or null. A hash the endpoint doesn't know is a reason; a failing endpoint throws. */
export async function readDeploymentProblem(client: PublicClient, hash: Hex, migration: Address, head: bigint): Promise<string | null> {
  try {
    const [receipt, tx] = [await withRetry(() => client.getTransactionReceipt({ hash })), await withRetry(() => client.getTransaction({ hash }))];
    if (receipt.blockNumber > head) return `the deployment's block ${receipt.blockNumber} is past the plan's block ${head}`;
    return deploymentProblem({ status: receipt.status, to: tx.to, input: tx.input, contractAddress: receipt.contractAddress }, migration);
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError || error instanceof TransactionNotFoundError) return `the endpoint has no mined transaction ${hash}`;
    throw error;
  }
}
