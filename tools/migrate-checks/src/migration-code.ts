/**
 * Is the contract at --migration the audited ArgusMigration? A wrong address that answers the right getters gets a clean plan
 * otherwise, and the plan approves every new token to it. Compares the runtime code to src/argus-migration.pin.json, with the
 * immutables zeroed, because each deployment's differ, and the compiler's metadata tail removed, because it records the build's paths.
 * The immutables are read separately by the tools.
 *
 * A genuine ArgusMigration a stranger deploys naming the Safe as owner is still stuck in Created: only the owner can move it on.
 * `scripts/pin-migration-code.ts` regenerates the pin. The unit test holds it to the build.
 */
import { keccak256, type Hex } from "viem";
import pin from "./argus-migration.pin.json" with { type: "json" };

export const MIGRATION_PIN = pin as { sourceSha256: string; runtimeBytes: number; maskedKeccak: Hex; immutableRanges: Array<{ start: number; length: number }> };

/** Zeroes the immutables and removes solc's CBOR metadata, whose length is the code's last two bytes. */
export function maskRuntime(code: Hex, ranges: ReadonlyArray<{ start: number; length: number }>): Hex {
  const bytes = Buffer.from(code.slice(2), "hex");
  for (const { start, length } of ranges) {
    if (start + length > bytes.length) return "0x";
    bytes.fill(0, start, start + length);
  }
  if (bytes.length < 2) return "0x";
  const metadata = bytes.readUInt16BE(bytes.length - 2) + 2;
  if (metadata > bytes.length) return "0x";
  return `0x${bytes.subarray(0, bytes.length - metadata).toString("hex")}`;
}

export function isPinnedMigration(code: Hex | undefined): boolean {
  if (!code || (code.length - 2) / 2 !== MIGRATION_PIN.runtimeBytes) return false;
  return keccak256(maskRuntime(code, MIGRATION_PIN.immutableRanges)) === MIGRATION_PIN.maskedKeccak;
}

/** What each tool states when it refuses. */
export const notPinned = (address: string) => `${address} isn't the audited ArgusMigration: its runtime code doesn't match the pin (source sha256 ${MIGRATION_PIN.sourceSha256}). Check --migration`;
