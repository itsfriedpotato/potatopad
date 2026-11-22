import { getAddress, isAddress, type Address } from "viem";

/**
 * R10-25: the typed address, or why it isn't one. viem's getAddress doesn't check a mixed-case checksum, so the "wrong checksum" sentence
 * was unreachable; the strict check makes it reachable. All lower case (no checksum to get wrong) is accepted.
 * Moved here from views/ContractHolder.tsx (which re-exports it) so the address check field uses the same parse.
 */
export function parseHolderAddress(raw: string): { ok: true; holder: Address } | { ok: false; problem: string } {
  const t = raw.trim();
  if (!isAddress(t, { strict: false })) return { ok: false, problem: "That isn't an address." };
  if (!isAddress(t, { strict: true })) return { ok: false, problem: "That address has a wrong checksum: copy it again, or type it all in lower case." };
  return { ok: true, holder: getAddress(t) };
}
