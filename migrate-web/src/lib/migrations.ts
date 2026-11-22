/**
 * The migrations this build lists. Migration 1 is v1's three keys (VITE_MIGRATION_ADDRESS, VITE_MIGRATION_DEPLOY_TX, VITE_SNAPSHOT_URL),
 * so a build with one migration is configured exactly as before. VITE_MIGRATIONS_EXTRA optionally adds more, as a JSON list of
 * { "address", "deployTx", "snapshotUrl", "usdcMigrated"?, "ticker"? }. Every entry gets the same validation, and a bad one stops the page.
 *
 * Listing a migration proves nothing about it: each one is verified on its own (hooks/useMigration.ts, verifyMigration) before anything
 * of it is read or shown. The tools' pins currently accept only KAIRO migrations; this list does not assume one token.
 */
import { getAddress, isAddress, parseUnits, type Address, type Hex } from "viem";

export interface MigrationEntry {
  address: Address;
  /** Required (page audit round 1, M-1): the provenance and immutables check needs the deployment transaction. */
  deployTx: Hex;
  snapshotUrl: string;
  /**
   * The USDC that migrated as the operator typed it (VITE_USDC_MIGRATED), in USDC's 6 decimals, or null. Optional, and only a fallback:
   * the page reads the figure from the chain (lib/sale.ts) and shows that one whenever it finds it. With neither, the page says
   * "Migrated" in the step and leaves the Details row out.
   */
  usdcMigrated: bigint | null;
  /**
   * The old token's ticker as the build pins it (VITE_OLD_TOKEN_TICKER, or "ticker" in the extra list), or null. It is the only name
   * a page that can't verify its migration may show (lib/pinned.ts): it comes from the build, never from the contract.
   */
  ticker: string | null;
}

export const USDC_DECIMALS = 6;

/** A decimal USDC amount such as "22976.28" (digits, at most 6 decimals), as raw units. Absent or empty is null. */
export function usdcMigratedFrom(name: string, v: unknown): bigint | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new Error(`${name} must be a decimal amount written as a string, like "22976.28"`);
  const t = v.trim();
  if (t === "") return null;
  if (!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(t)) throw new Error(`${name} must be a plain decimal USDC amount like 22976.28 (digits, at most 6 decimals)`);
  return parseUnits(t, USDC_DECIMALS);
}

/** Letters and digits only, 1 to 16: nothing that could be markup, a space, a "$" of its own or a look-alike control character. */
const TICKER = /^[A-Za-z0-9]{1,16}$/;

/** The pinned ticker, such as "KAIRO" (no "$": the page adds it). Absent or empty is null. Anything else stops the page. */
export function tickerFrom(name: string, v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new Error(`${name} must be a ticker written as a string, like "KAIRO"`);
  const t = v.trim();
  if (t === "") return null;
  if (!TICKER.test(t)) throw new Error(`${name} must be a plain ticker like KAIRO (letters and digits only, at most 16, no $)`);
  return t;
}

/** One entry's values, checked as v1 checks the single keys: strict checksum, a 32-byte hash, a snapshot location. */
export function migrationEntry(name: string, o: { address: unknown; deployTx: unknown; snapshotUrl: unknown; usdcMigrated?: unknown; ticker?: unknown }): MigrationEntry {
  if (typeof o.address !== "string" || !isAddress(o.address.trim(), { strict: true })) throw new Error(`${name}: address isn't an address with a valid checksum`);
  if (typeof o.deployTx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(o.deployTx.trim())) throw new Error(`${name}: deployTx isn't a transaction hash`);
  if (typeof o.snapshotUrl !== "string" || o.snapshotUrl.trim() === "") throw new Error(`${name}: snapshotUrl is not set`);
  return { address: getAddress(o.address.trim()), deployTx: o.deployTx.trim().toLowerCase() as Hex, snapshotUrl: o.snapshotUrl.trim(), usdcMigrated: usdcMigratedFrom(`${name}: usdcMigrated`, o.usdcMigrated), ticker: tickerFrom(`${name}: ticker`, o.ticker) };
}

const ENTRY_KEYS = ["address", "deployTx", "snapshotUrl", "usdcMigrated", "ticker"];

/** VITE_MIGRATIONS_EXTRA: absent or empty is no further migration; otherwise a JSON list, each entry checked. */
export function extraMigrations(text: string | undefined): MigrationEntry[] {
  const t = text?.trim();
  if (!t) return [];
  let list: unknown;
  try {
    list = JSON.parse(t);
  } catch {
    throw new Error("VITE_MIGRATIONS_EXTRA isn't JSON");
  }
  if (!Array.isArray(list)) throw new Error("VITE_MIGRATIONS_EXTRA must be a JSON list");
  return list.map((item, i) => {
    const name = `VITE_MIGRATIONS_EXTRA[${i}]`;
    if (typeof item !== "object" || item === null || Array.isArray(item)) throw new Error(`${name} isn't an object`);
    const stray = Object.keys(item).filter((k) => !ENTRY_KEYS.includes(k));
    if (stray.length > 0) throw new Error(`${name} has a setting this page doesn't know: ${stray[0].slice(0, 32)}`);
    return migrationEntry(name, item as { address: unknown; deployTx: unknown; snapshotUrl: unknown; usdcMigrated?: unknown; ticker?: unknown });
  });
}

/** Migration 1 first, then the extra list. The same address twice stops the page. */
export function migrationList(first: MigrationEntry, extraText: string | undefined): MigrationEntry[] {
  const all = [first, ...extraMigrations(extraText)];
  const seen = new Set<string>();
  for (const e of all) {
    const key = e.address.toLowerCase();
    if (seen.has(key)) throw new Error(`the migration ${e.address} is listed twice (VITE_MIGRATION_ADDRESS and VITE_MIGRATIONS_EXTRA)`);
    seen.add(key);
  }
  return all;
}
